// Native memory (#1054): the bookkeeping of what grew it (modules/platform/native-memory.ts)
// – per background job, duty round and worker-thread job, the largest of
// the last day, bounded – and the file texts' PDF and OCR work in a
// short-lived child process (modules/files/file-text-child.ts) instead of the server
// process, with a stand-in child here.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
import { within } from "./helpers/within";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-native-memory-"));
const native = await import("../modules/platform/native-memory");
const { trackJob } = await import("../modules/platform/background-jobs");
const { leaderDuty } = await import("../modules/platform/cluster/leader");
const { run, one, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { extractPendingFileTexts } = await import("../modules/files/file-text");
const child = await import("../modules/files/file-text-child");
const { setUpSharp } = await import("../modules/platform/sharp-module");

const MB = 1024 * 1024;
// A stand-in for process.memoryUsage(): native memory is rss − heapTotal − external.
let rss = 500 * MB;
const sample = () => ({ rss, heapTotal: 100 * MB, external: 20 * MB });
const grow = (mb: number) => async () => {
  rss += mb * MB;
  await new Promise((r) => setImmediate(r));
};

test("measured work that grew native memory is kept with its kind, time and growth", async () => {
  native.resetNativeGrowth(sample);
  await native.measureNative("job.import.zip", grow(300));
  // Below the threshold: noise, not kept.
  await native.measureNative("duty.reminders", grow(1));
  const [entry, ...rest] = native.ownNativeGrowth();
  assert.equal(rest.length, 0);
  assert.equal(entry.kind, "job.import.zip");
  assert.equal(entry.growth, 300 * MB);
  assert.equal(entry.before, 380 * MB);
  assert.equal(entry.after, 680 * MB);
  assert.equal(entry.kept, null, "what stayed is read a minute later");
  assert.equal(entry.overlapped, false);
  assert.equal(entry.process, 0);
  assert.ok(entry.ms >= 0 && Date.now() - entry.at < 5_000);
});

test("the list is bounded: the ten largest of the last 24 hours", () => {
  native.resetNativeGrowth(sample);
  const now = Date.now();
  for (let i = 1; i <= 15; i++) native.noteNativeGrowth({ kind: `duty.d${i}`, at: now - i * 1000, ms: 5, before: 0, after: i * 10 * MB, growth: i * 10 * MB, overlapped: false }, now);
  native.noteNativeGrowth({ kind: "duty.old", at: now - native.NATIVE_KEEP_MS - 1, ms: 5, before: 0, after: 900 * MB, growth: 900 * MB, overlapped: false }, now);
  const kept = native.ownNativeGrowth(now);
  assert.equal(kept.length, native.NATIVE_KEEP);
  assert.deepEqual(
    kept.map((e) => e.kind),
    [15, 14, 13, 12, 11, 10, 9, 8, 7, 6].map((i) => `duty.d${i}`),
  );
  assert.ok(!kept.some((e) => e.kind === "duty.old"), "older than a day: gone");
  // A day later: dropped on reading.
  assert.equal(native.ownNativeGrowth(now + native.NATIVE_KEEP_MS).length, 0);
});

test("kinds are fixed codes; work at the same time is marked, nested work counts with the outer", async () => {
  native.resetNativeGrowth(sample);
  assert.equal(native.nativeKind("Job.Import/Ünterlagen 2024.zip"), "job.import-nterlagen-2024.zip");
  assert.equal(native.nativeKind(""), "other");
  let release!: () => void;
  const slow = native.measureNative("job.export", async () => {
    rss += 50 * MB;
    await new Promise<void>((r) => (release = r));
  });
  await native.measureNative("duty.file-text", grow(40));
  release();
  await slow;
  const byKind = new Map(native.ownNativeGrowth().map((e) => [e.kind, e]));
  assert.equal(byKind.get("job.export")!.overlapped, true);
  assert.equal(byKind.get("duty.file-text")!.overlapped, true);

  native.resetNativeGrowth(sample);
  await native.measureNative("job.export", () => native.measureNative("thread.export.markdown", grow(30)));
  assert.deepEqual(
    native.ownNativeGrowth().map((e) => [e.kind, e.growth / MB, e.overlapped]),
    [["job.export", 30, false]],
  );
});

test("what stayed is read a minute after the work ended", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  native.resetNativeGrowth(sample);
  await native.measureNative("duty.file-text", grow(200));
  rss -= 150 * MB; // given back meanwhile
  t.mock.timers.tick(native.NATIVE_SETTLE_MS);
  assert.equal(native.ownNativeGrowth()[0].kept, 50 * MB);
});

test("background jobs, duty rounds and their errors are measured", async () => {
  native.resetNativeGrowth(sample);
  const user = { id: id() };
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", user.id, user.id, "n", "n@example.test");
  assert.equal(await trackJob(user, "import", "Meine Unterlagen.zip", async () => (await grow(120)(), 7), "zip"), 7);
  await leaderDuty("file-text", grow(80));
  await assert.rejects(
    trackJob(user, "archive", "Flowplan", async () => {
      rss += 60 * MB;
      throw new Error("kaputt");
    }),
    /kaputt/,
  );
  const kinds = native.ownNativeGrowth().map((e) => [e.kind, e.growth / MB]);
  assert.deepEqual(kinds, [
    ["job.import.zip", 120],
    ["duty.file-text", 80],
    ["job.archive", 60],
  ]);
  assert.ok(!JSON.stringify(native.ownNativeGrowth()).includes("Unterlagen"), "no label or file name");
  // Outside a group of processes nobody else is asked.
  assert.equal((await native.nativeGrowthTop()).length, 3);
});

test("sharp is set up without its cache and with one thread", () => {
  const calls: unknown[] = [];
  setUpSharp({ cache: ((v: unknown) => calls.push(["cache", v])) as never, concurrency: ((v: unknown) => calls.push(["concurrency", v])) as never });
  assert.deepEqual(calls, [
    ["cache", false],
    ["concurrency", 1],
  ]);
});

// A stand-in for modules/platform/workers/file-text-child.mjs: answers with its pid, so
// the test sees where the work ran, and ends after its idle time.
const scripts = mkdtempSync(join(tmpdir(), "flowplan-native-child-"));
const stub = join(scripts, "child.mjs");
writeFileSync(
  stub,
  `let idle;
const arm = () => { clearTimeout(idle); idle = setTimeout(() => process.exit(0), 300); };
process.on("disconnect", () => process.exit(0));
process.on("message", (job) => {
  const value = job.kind === "image" ? "Bild aus Prozess " + process.pid + " " + (job.ocr ? job.ocr.languages.join("+") : "")
    : { text: "PDF aus Prozess " + process.pid + " seite " + job.maxPages, status: "ok" };
  process.send({ id: job.id, value });
  arm();
});
process.send({ ready: true, pid: process.pid });
arm();
`,
);
after(() => child.useFileTextChildScript());

test("the file texts' PDF and OCR work runs in a child process that ends when done", async () => {
  child.useFileTextChildScript(stub);
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "c", "c@example.test");
  const owner: Identity = { id: uid, name: "c", email: "c@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
  const wid = await createWorkspace(owner.id, "Kind");
  const page = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: (await bootstrap(owner, wid)).spaces[0].id, title: "Ablage" })).id;
  const dir = join(process.env.FLOWPLAN_DATA_DIR!, "uploads");
  mkdirSync(dir, { recursive: true });
  const attach = async (name: string, mime: string, data: Buffer) => {
    const fid = id();
    writeFileSync(join(dir, fid), data);
    await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fid, page, name, mime, data.length, owner.id);
    return fid;
  };
  const photo = await attach("foto.png", "image/png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]));
  const pdf = await attach("brief.pdf", "application/pdf", Buffer.from("%PDF-1.4 stand-in"));
  while (await extractPendingFileTexts());
  const textOf = async (fid: string) => (await one<{ text: string; status: string }>("SELECT text,status FROM file_texts WHERE file_id=?", fid))!;
  const picture = await textOf(photo);
  const document = await textOf(pdf);
  const pid = Number(/Prozess (\d+)/.exec(picture.text)?.[1]);
  assert.ok(pid > 0 && pid !== process.pid, "recognised in another process");
  assert.match(picture.text, /deu\+eng/, "with this process's languages");
  assert.equal(picture.status, "ocr");
  assert.match(document.text, new RegExp(`PDF aus Prozess ${pid} seite 20`));
  assert.equal(document.status, "ok");
  assert.equal(child.fileTextChildState().started, 1, "one child for both");
  // Done: the child ends on its own and its memory goes with it.
  await within(child.fileTextChildEnded(), 5000, "the idle child ended");
  assert.equal(child.fileTextChildState().running, false);
});

test("a child over its time is ended; without a child script the work stays here", async () => {
  const hang = join(scripts, "hang.mjs");
  writeFileSync(hang, `process.on("message", () => {}); process.on("disconnect", () => process.exit(0));\n`);
  child.useFileTextChildScript(hang);
  await assert.rejects(child.fileTextInChild({ kind: "pdf", path: "/nowhere", ocr: null, maxPages: 1, ms: 10 }, 200), /timeout/);
  assert.equal(child.fileTextChildState().running, false);
  child.useFileTextChildScript(join(scripts, "missing.mjs"));
  assert.equal(await child.fileTextInChild({ kind: "pdf", path: "/nowhere", ocr: null, maxPages: 1, ms: 10 }, 200), null);
});
