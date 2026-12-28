// The browser's side of uploading a whole folder (#1660): reading a tree
// (modules/folders/tree-files.ts), the hash that recognises a file (modules/folders/file-sha256.ts),
// what the plan leaves out and asks, and the upload with its cancel, its
// pause and going on (modules/folders/tree-upload.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { fileSha256, sha256Stream } from "../modules/folders/file-sha256";
import { hasFolders } from "../modules/files/dropped-files";
import { pickedTree, readTree, TreeTooLarge } from "../modules/folders/tree-files";
import { Interrupted, planTree, treeBytes, treeJob, uploadTree, type SentFile, type TreeProgress, type TreeSender } from "../modules/folders/tree-upload";
import { skipped, versionTargets } from "../modules/shared/same-names";
import { UploadCancelled } from "../modules/ui/upload-progress";
import type { TreeCheck } from "../modules/folders/folder-tree";

const sha = (content: string) => createHash("sha256").update(content).digest("hex");
const picked = (files: Record<string, string>) =>
  pickedTree(
    Object.entries(files).map(([path, content]) => {
      const file = new File([content], path.split("/").pop()!, { type: "text/plain" });
      Object.defineProperty(file, "webkitRelativePath", { value: path });
      return file;
    }),
  );
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (condition: () => boolean) => {
  for (let i = 0; i < 400 && !condition(); i++) await tick(5);
  assert.ok(condition(), "timed out");
};

test("SHA-256 piece by piece is the same as at once", async () => {
  for (const length of [0, 1, 55, 56, 63, 64, 65, 119, 128, 1000]) {
    const bytes = new Uint8Array(length).map((_, i) => (i * 7) & 255);
    for (const step of [1, 13, 64, 5000]) {
      const hash = sha256Stream();
      for (let i = 0; i < length; i += step) hash.update(bytes.subarray(i, i + step));
      assert.equal(hash.hex(), createHash("sha256").update(bytes).digest("hex"), `${length}/${step}`);
    }
  }
  assert.equal(await fileSha256(new File(["hallo"], "a")), sha("hallo"));
  const large = new Uint8Array(33 * 1024 * 1024).fill(5);
  assert.equal(await fileSha256(new Blob([large])), createHash("sha256").update(large).digest("hex"));
});

test("a tree is read with cleaned paths, without the system's files", async () => {
  const items = picked({ "Fotos/a.jpg": "a", "Fotos/.DS_Store": "x", "Fotos/2026/b.jpg": "b", "Fotos/2026/Thumbs.db": "x", "Fotos/__MACOSX/._a": "x", "Fotos/Brief.pages/Index.zip": "p", "Fotos/Brief.pages/Data/1": "p", "Fotos/ 2026 /c.jpg": "c" });
  assert.ok(hasFolders(items));
  const tree = await readTree(items);
  assert.deepEqual(tree.folders, ["Fotos", "Fotos/2026"]);
  assert.deepEqual(tree.files.map((f) => [f.path, f.name, f.size]).sort(), [["Fotos", "Brief.pages.zip", null], ["Fotos", "a.jpg", 1], ["Fotos/2026", "b.jpg", 1], ["Fotos/2026", "c.jpg", 1]]);
  assert.equal(tree.system, 3);
  assert.ok((await tree.files.find((f) => f.name === "Brief.pages.zip")!.load()).size > 100);
  assert.ok(!hasFolders(picked({ "Brief.pages/Index.zip": "p" })) && !hasFolders([{ file: new File([], "a") }]));
});

test("what cannot be read or lies too deep is named; too much is refused", async () => {
  const deep = await readTree(picked({ [`${Array(22).fill("t").join("/")}/a.txt`]: "a" }));
  assert.equal(deep.deep.length, 1);
  // Nothing of it can be taken: no chain of empty folders either.
  assert.deepEqual(deep.folders, []);
  const partly = await readTree(picked({ "a/b/c/d/x.txt": "x", "a/y.txt": "y" }), { limits: { depth: 3, folders: 9, files: 9 } });
  assert.deepEqual([partly.folders, partly.deep], [["a"], ["a/b/c/d"]]);
  const broken = await readTree([
    {
      folder: {
        isFile: false,
        isDirectory: true,
        name: "X",
        createReader: () => {
          let sent = false;
          return { readEntries: (done) => (sent ? done([]) : ((sent = true), done([{ isFile: true, isDirectory: false, name: "weg.txt", file: (_ok, failed) => failed?.(new DOMException("gone", "NotFoundError")) }]))) };
        },
      },
    },
  ]);
  assert.deepEqual(broken.unreadable, ["X/weg.txt"]);
  await assert.rejects(readTree(picked({ "a/1": "", "a/2": "", "a/3": "" }), { limits: { depth: 5, folders: 5, files: 2 } }), TreeTooLarge);
  await assert.rejects(readTree(picked({ "a/1": "" }), { signal: AbortSignal.abort() }));
});

const limits: TreeCheck["limits"] = { maxFileBytes: 10, freeBytes: null, folders: 2000, files: 20000, depth: 20, versions: { max: 5, days: 0 } };
// A server that has these folders and files.
function server(folders: Record<string, { blocked?: boolean; files?: Record<string, { content: string; copies?: string[] }> }>) {
  const calls: Record<string, unknown>[] = [];
  const has = new Map(Object.entries(folders));
  const command = async <T,>(body: Record<string, unknown>): Promise<T> => {
    calls.push(body);
    const paths = body.paths as string[];
    if (body.action === "folder.createTree") {
      return { folders: paths.map((path) => ({ path, id: `id:${path}`, created: true })) } as T;
    }
    return {
      folders: paths.filter((p) => has.has(p)).map((path) => ({ path, id: `id:${path}`, blocked: !!has.get(path)!.blocked })),
      files: (body.files as { path: string; name: string }[]).flatMap(({ path, name }) => {
        const file = has.get(path)?.files?.[name];
        return file ? [{ path, name, file: { id: `file:${path}/${name}`, name, mime: "text/plain", size: file.content.length, annotated: false }, hashes: [sha(file.content)], copies: (file.copies ?? []).map(sha) }] : [];
      }),
      limits,
    } as T;
  };
  return { command, calls };
}
const target = { spaceId: "s", parentId: "p" };

test("the plan: what is there is left out by its content, other contents are asked about", async () => {
  const { command } = server({ A: { files: { "gleich.txt": { content: "eins" }, "anders.txt": { content: "alt!" }, "kopie.txt": { content: "x", copies: ["zwei"] } } }, "A/Zu": { blocked: true } });
  const tree = await readTree(picked({ "A/gleich.txt": "eins", "A/anders.txt": "neu!", "A/kopie.txt": "zwei", "A/neu.txt": "n", "A/gross.txt": "x".repeat(11), "A/Zu/Unten/x.txt": "x", "A/B/anders.txt": "b" }));
  const plan = await planTree(tree, target, command);
  assert.equal(plan.arrived, 2);
  assert.deepEqual(plan.newFolders, ["A/B"]);
  assert.deepEqual(plan.files.map((f) => `${f.path}/${f.name}`).sort(), ["A/B/anders.txt", "A/neu.txt"]);
  assert.deepEqual(plan.asked.map((a) => a.file.name), ["anders.txt"]);
  assert.deepEqual([plan.tooLarge, plan.blocked], [["A/gross.txt"], ["A/Zu"]]);
  assert.deepEqual(treeJob(plan, ["version"]).files.map((f) => f.version).filter(Boolean), ["file:A/anders.txt"]);
  assert.equal(treeJob(plan, ["both"]).files.length, 3);
  assert.equal(treeJob(plan, ["skip"]).files.length, 2);
  assert.deepEqual(treeBytes(plan, ["version"]), { sent: 6, stored: 6 });
  assert.deepEqual(treeBytes({ ...plan, limits: { ...limits, versions: { max: 0, days: 0 } } }, ["version"]), { sent: 6, stored: 2 });
  assert.deepEqual(treeBytes(plan, ["skip"]), { sent: 2, stored: 2 });
});

// A sender whose requests the test answers.
function sender() {
  const requests: { name: string; folder: string; version: string | null; key: string; cancelled: boolean; ok(): void; fail(error: Error): void }[] = [];
  let most = 0;
  const open = () => requests.filter((r) => !settled.has(r)).length;
  const settled = new Set<unknown>();
  const send: TreeSender = (form, { key }) => {
    let resolve!: (value: SentFile) => void, reject!: (error: Error) => void;
    const done = new Promise<SentFile>((a, b) => ([resolve, reject] = [a, b]));
    const request = {
      name: (form.get("file") as File).name,
      folder: String(form.get("pageId") ?? ""),
      version: form.get("fileId") as string | null,
      key,
      cancelled: false,
      ok() {
        settled.add(request);
        resolve({ id: "x", url: "/x", name: "x" });
      },
      fail(error: Error) {
        settled.add(request);
        reject(error);
      },
    };
    requests.push(request);
    most = Math.max(most, open());
    return {
      done,
      cancel() {
        request.cancelled = true;
        request.fail(new UploadCancelled());
      },
    };
  };
  return { send, requests, open: () => requests.filter((r) => !settled.has(r)), most: () => most };
}
async function start(files: Record<string, string>, options: { retryMs?: number[]; command?: ReturnType<typeof server>["command"] } = {}) {
  const { command, calls } = server({});
  const plan = await planTree(await readTree(picked(files)), target, command);
  const s = sender();
  let last!: TreeProgress;
  const stored: string[] = [];
  const upload = uploadTree(plan, treeJob(plan, []), { command: options.command ?? command, send: s.send, onChange: (p) => (last = p), onStored: (id) => stored.push(id), retryMs: options.retryMs ?? [] });
  return { ...s, upload, calls, stored, progress: () => last };
}

test("folders first in one call, then a few files at a time", async () => {
  const u = await start(Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`A/${i % 2 ? "B/" : ""}${i}.txt`, "x"])));
  await until(() => u.open().length === 3);
  assert.deepEqual(u.calls.filter((c) => c.action === "folder.createTree").map((c) => c.paths), [["A", "A/B"]]);
  while (u.progress().state === "running") {
    u.open()[0]?.ok();
    await tick();
  }
  assert.equal(u.most(), 3);
  assert.deepEqual([u.progress().state, u.progress().done, u.progress().files, u.progress().folders], ["done", 8, 8, 2]);
  assert.deepEqual([...new Set(u.stored)].sort(), ["id:A", "id:A/B"]);
});

test("cancel stops at once and starts nothing more", async () => {
  const u = await start({ "A/1": "x", "A/2": "x", "A/3": "x", "A/4": "x", "A/5": "x" });
  await until(() => u.open().length === 3);
  u.requests[0].ok();
  await until(() => u.requests.length === 4);
  u.upload.cancel();
  await tick(20);
  assert.equal(u.requests.length, 4);
  assert.equal(u.requests.filter((r) => r.cancelled).length, 3);
  assert.deepEqual([u.progress().state, u.progress().done], ["cancelled", 1]);
});

test("without a connection it waits and goes on with the same keys", async () => {
  const u = await start({ "A/1": "x", "A/2": "x", "A/3": "x", "A/4": "x" });
  await until(() => u.open().length === 3);
  const keys = new Map(u.requests.map((r) => [r.name, r.key]));
  u.open()[0].fail(new Interrupted());
  await until(() => u.progress().state === "paused");
  assert.equal(u.progress().reason, "");
  assert.equal(u.open().length, 0);
  u.upload.resume();
  await until(() => u.open().length === 3);
  for (const request of u.open()) if (keys.has(request.name)) assert.equal(request.key, keys.get(request.name));
  while (u.progress().state === "running") {
    u.open()[0]?.ok();
    await tick();
  }
  assert.deepEqual([u.progress().state, u.progress().done, u.progress().failed.length], ["done", 4, 0]);
  // By itself after a moment.
  const own = await start({ "A/1": "x" }, { retryMs: [10] });
  await until(() => own.open().length === 1);
  own.open()[0].fail(new Interrupted());
  await until(() => own.open().length === 1);
  own.open()[0].ok();
  await until(() => own.progress().state === "done");
});

test("a refused file does not stop the others; the same refusal again and again does", async () => {
  const u = await start(Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`A/${i}`, "x"])));
  await until(() => u.open().length === 3);
  u.open()[0].fail(new Error("Typ"));
  await until(() => u.requests.length === 4);
  u.open()[0].ok();
  await until(() => u.requests.length === 5);
  for (let i = 0; i < 3; i++) {
    u.open()[0].fail(new Error("Voll"));
    await tick(5);
  }
  await until(() => u.progress().state === "paused");
  assert.equal(u.progress().reason, "Voll");
  assert.equal(u.progress().failed.length, 4);
  // Once more, everything that was refused included, as new requests.
  const before = new Set(u.requests.map((r) => r.key));
  u.upload.retry();
  await until(() => u.open().length === 3);
  while (u.progress().state === "running") {
    u.open()[0]?.ok();
    await tick();
  }
  assert.deepEqual([u.progress().done, u.progress().failed.length], [9, 0]);
  assert.ok(u.requests.some((r) => !before.has(r.key)));
});

test("folders that cannot be made: the reason, nothing is sent", async () => {
  const u = await start({ "A/1": "x" }, { command: (async () => Promise.reject(new Error("Gesperrt"))) as never });
  await until(() => u.progress().state === "paused");
  assert.equal(u.progress().reason, "Gesperrt");
  assert.equal(u.requests.length, 0);
  u.upload.cancel();
  assert.equal(u.progress().state, "cancelled");
});

test("two trees share the places", async () => {
  const a = await start({ "A/1": "x", "A/2": "x", "A/3": "x", "A/4": "x" });
  await until(() => a.open().length === 3);
  const b = await start({ "B/1": "x" });
  await tick(20);
  assert.equal(b.requests.length, 0);
  a.upload.cancel();
  await until(() => b.open().length === 1);
  b.open()[0].ok();
  await until(() => b.progress().state === "done");
});

test("skipping a name in the small upload", () => {
  const asked = [0, 2].map((index) => ({ index, name: `${index}`, fileId: `f${index}`, annotated: false, replaceable: true }));
  assert.deepEqual([...skipped(asked, ["skip", "version"])], [0]);
  assert.deepEqual(versionTargets(3, asked, ["skip", "version"]), [null, null, "f2"]);
});
