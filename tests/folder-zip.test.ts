// A folder as a ZIP (#1660, modules/folders/zip-stream.ts, modules/folders/folder-zip.ts): read back
// with a second implementation (Python's zipfile), names every system can
// write, ZIP64, only what the person or the link may read, a file that goes
// meanwhile, cancelling, and how many run at once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import type { ZipStreamEntry } from "../modules/folders/zip-stream";

const dir = mkdtempSync(join(tmpdir(), "flowplan-folder-zip-"));
process.env.FLOWPLAN_DATA_DIR = dir;
process.env.APP_URL = "https://flowplan.example.test";
const { one, run, id } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { acceptUpload } = await import("../modules/databases/upload-request");
const { zipStream } = await import("../modules/folders/zip-stream");
const { zipNames, zipSafeName } = await import("../modules/folders/folder-paths");
const { folderZip, publicFolderZip, selectionIds, takeZipSlots } = await import("../modules/folders/folder-zip");
const { withContentLocale } = await import("../modules/platform/content-locale");
const { sessionUnlockKey } = await import("../modules/auth/auth");

const python = (() => {
  try {
    execFileSync("python3", ["-I", "-c", "import zipfile"]);
    return true;
  } catch {
    return false;
  }
})();
type Read = { name: string; size: number; date: number[]; text: string; utc: number | null; dir: boolean }[];
let zips = 0;
// Read with Python: testzip() checks every CRC, the names come decoded.
function readZip(bytes: Buffer): Read {
  const file = join(dir, `out-${zips++}.zip`);
  writeFileSync(file, bytes);
  const script = `
import json,struct,sys,zipfile
z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None
out=[]
for i in z.infolist():
    e=i.extra;utc=None
    while len(e)>=4:
        t,n=struct.unpack('<HH',e[:4])
        if t==0x5455: utc=struct.unpack('<i',e[5:9])[0]
        e=e[4+n:]
    out.append(dict(name=i.filename,size=i.file_size,date=list(i.date_time),text=z.read(i)[:200].decode('utf8','replace'),utc=utc,dir=i.is_dir()))
print(json.dumps(out))`;
  return JSON.parse(execFileSync("python3", ["-I", "-c", script, file], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })) as Read;
}
const collect = async (entries: ZipStreamEntry[], options = {}) => {
  const parts: Uint8Array[] = [];
  for await (const part of zipStream(entries, options)) parts.push(part);
  return Buffer.concat(parts);
};
const file = (path: string, text: string, date = new Date("2026-03-04T05:06:08Z")): ZipStreamEntry => ({ path, date, size: Buffer.byteLength(text), content: [Buffer.from(text)] });

test("the format: folders, UTF-8 names, dates, empty files; an empty ZIP", { skip: !python }, async () => {
  const read = readZip(await collect([{ path: "Büro", date: new Date("2026-03-04T05:06:08Z"), folder: true }, file("Büro/übersicht 🎉.txt", "hallo"), file("leer", ""), file("alt.txt", "x", new Date("1970-01-01T00:00:00Z"))]));
  assert.deepEqual(read.map((e) => [e.name, e.size, e.dir]), [["Büro/", 0, true], ["Büro/übersicht 🎉.txt", 5, false], ["leer", 0, false], ["alt.txt", 1, false]]);
  assert.equal(read[1].utc, Date.parse("2026-03-04T05:06:08Z") / 1000);
  const local = new Date("2026-03-04T05:06:08Z");
  assert.deepEqual(read[1].date, [local.getFullYear(), local.getMonth() + 1, local.getDate(), local.getHours(), local.getMinutes(), local.getSeconds()]);
  assert.deepEqual(read[3].date.slice(0, 3), [1980, 1, 1]);
  assert.deepEqual(readZip(await collect([])), []);
});

test("ZIP64: large files, offsets and many entries", { skip: !python }, async () => {
  // The limits lowered, so every 64-bit field is used.
  const small = readZip(await collect([file("a.txt", "x".repeat(50)), file("b.txt", "kurz"), { path: "c", date: new Date(), folder: true }], { limit32: 40, limit16: 2 }));
  assert.deepEqual(small.map((e) => [e.name, e.size]), [["a.txt", 50], ["b.txt", 4], ["c/", 0]]);
  const many = readZip(await collect(Array.from({ length: 70_000 }, (_, i) => ({ path: `f${i}`, date: new Date(), folder: true as const }))));
  assert.equal(many.length, 70_000);
});

test("a content that ends early or runs over fails the ZIP", async () => {
  await assert.rejects(collect([{ path: "a", date: new Date(), size: 9, content: [Buffer.from("kurz")] }]), /ended early/);
});

test("names every system can write", () => {
  const cases: [string, string][] = [
    ["Bericht.pdf", "Bericht.pdf"],
    ["../../etc/passwd", ".._.._etc_passwd"],
    ["C:\\x.txt", "C__x.txt"],
    ["a:b*c?d\"e<f>g|h", "a_b_c_d_e_f_g_h"],
    ["CON", "_CON"],
    ["nul.txt", "_nul.txt"],
    ["com1.tar.gz", "_com1.tar.gz"],
    ["console.txt", "console.txt"],
    ["Ende. . ", "Ende"],
    ["..", "Ersatz"],
    ["", "Ersatz"],
    ["foto\u202egpj.exe", "fotogpj.exe"],
    ["Bu\u0308ro", "Büro"],
  ];
  for (const [name, safe] of cases) assert.equal(zipSafeName(name, "Ersatz"), safe, name);
  const long = zipSafeName(`${"ü".repeat(300)}.pdf`, "x");
  assert.ok(Buffer.byteLength(long) <= 240 && long.endsWith("ü.pdf"));
  const free = zipNames();
  assert.deepEqual([free("A.txt", "x"), free("a.txt", "x"), free("A.TXT", "x"), free("a", "x"), free("A", "x")], ["A.txt", "a (2).txt", "A (3).TXT", "a", "A (2)"]);
});

test("the ids of a selection", () => {
  assert.equal(selectionIds(null), null);
  const one = randomUUID();
  assert.deepEqual(selectionIds(`${one},${one.slice(0, 13)}`), [one, one.slice(0, 13)]);
  for (const bad of ["", "x", "%", one.slice(0, 8), "'; drop"]) assert.throws(() => selectionIds(bad), /Auswahl/, bad);
  assert.throws(() => selectionIds(Array.from({ length: 501 }, () => randomUUID()).join(",")), /Höchstens 500/);
});

// ---- Folders ----

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}-${uid}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, disabled: 0, created_at: "", groups: [], isAdmin: false, unlockKey: sessionUnlockKey(uid) } as Identity;
}
const owner = await user("Owner"),
  viewer = await user("Viewer"),
  guest = await user("Gast"),
  stranger = await user("Stranger");
const wid = await createWorkspace(owner.id, "Zip");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const team = (await bootstrap(owner, wid)).spaces[0].id;
const page = async (title: string, parentId?: string, kind = "folder") =>
  ((await command(owner, { action: "page.create", workspaceId: wid, spaceId: team, title, kind, parentId })) as { id: string }).id;
const uploads = join(dir, "uploads");
mkdirSync(uploads, { recursive: true });
const uploadFields = (map: Record<string, string>) => ({ get: (k: string) => map[k], has: (k: string) => k in map });
const upload = async (pageId: string, name: string, content: string, extra: Record<string, string> = {}) => {
  const path = join(uploads, `incoming-${randomUUID()}`);
  writeFileSync(path, content);
  return ((await acceptUpload(owner, uploadFields({ pageId, ...extra }), { name, type: "text/plain", path, size: Buffer.byteLength(content), head: Buffer.from(content).subarray(0, 64) })) as { id: string }).id;
};
const request = (query = "", init: RequestInit = {}) => new Request(`https://flowplan.example.test/zip${query}`, init);
const bytesOf = async (response: Response) => Buffer.from(await response.arrayBuffer());
const names = async (response: Response) => readZip(await bytesOf(response)).map((e) => e.name);
// Files of the upload folder this process has open (Linux).
const openFiles = () => {
  try {
    return readdirSync("/proc/self/fd").filter((fd) => {
      try {
        return readlinkSync(`/proc/self/fd/${fd}`).startsWith(uploads);
      } catch {
        return false;
      }
    }).length;
  } catch {
    return 0;
  }
};

const root = await page("Projekt: Süd");
const sub = await page("Pläne", root);
const deep = await page("2026", sub);
await page("PLÄNE", root);
const doc = await page("Notiz", root, "document");
const readme = await upload(root, "Lies mich.txt", "wurzel");
const plan = await upload(sub, "Plan.txt", "alt");
await upload(sub, "Plan.txt", "neu", { purpose: "version", fileId: plan });
await upload(deep, "tief.txt", "tief");
await page("Leer", root);

test("a folder with its subfolders, current versions only", { skip: !python }, async () => {
  const response = await folderZip(request(), viewer, root);
  assert.equal(response.headers.get("content-type"), "application/zip");
  assert.equal(decodeURIComponent(/filename\*=UTF-8''(.+)$/.exec(response.headers.get("content-disposition")!)![1]), "Projekt_ Süd.zip");
  const read = readZip(await bytesOf(response));
  assert.deepEqual(read.map((e) => e.name).sort(), ["Leer/", "Lies mich.txt", "PLÄNE (2)/", "Pläne/", "Pläne/2026/", "Pläne/2026/tief.txt", "Pläne/Plan.txt"].sort());
  assert.equal(read.find((e) => e.name === "Pläne/Plan.txt")!.text, "neu");
  assert.ok(Math.abs(read.find((e) => e.name === "Lies mich.txt")!.utc! - Date.now() / 1000) < 120);
  // What the app asks first: the document is left out, and that is said.
  assert.deepEqual(await (await folderZip(request("?info=1"), viewer, root)).json(), { name: "Projekt_ Süd.zip", files: 3, folders: 4, bytes: 13, otherPages: 1, lockedFolders: 0 });
  assert.equal(openFiles(), 0);
});

test("a selection: only what is in this folder", { skip: !python }, async () => {
  const query = (...ids: string[]) => `?ids=${ids.join(",")}`;
  assert.deepEqual(await names(await folderZip(request(query(readme, sub)), viewer, root)), ["Lies mich.txt", "Pläne/", "Pläne/Plan.txt", "Pläne/2026/", "Pläne/2026/tief.txt"]);
  assert.deepEqual(await names(await folderZip(request(query(readme.slice(0, 13))), viewer, root)), ["Lies mich.txt"]);
  // A file of a subfolder or of another place is no part of this folder.
  await assert.rejects(folderZip(request(query(plan)), viewer, root), /keine Dateien/);
  await assert.rejects(folderZip(request(query(doc)), viewer, root), /keine Dateien/);
});

test("rights: strangers get nothing, subfolders one may not read are left out", { skip: !python }, async () => {
  await assert.rejects(folderZip(request(), stranger, root), /nicht gefunden|Berechtigung/);
  await assert.rejects(folderZip(request(), viewer, doc), /kein Ordner|Ordner/);
  // A guest reads only what was shared with them, and what is below it.
  await run("INSERT INTO members VALUES(?,?,?)", wid, guest.id, "viewer");
  await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, guest.id);
  await run("INSERT INTO grants(resource_id,user_id,group_id,role,resource_kind,workspace_id) VALUES(?,?,?,?,?,?)", sub, guest.id, "", "viewer", "page", wid);
  await assert.rejects(folderZip(request(), guest, root));
  assert.deepEqual(await names(await folderZip(request(), guest, sub)), ["Plan.txt", "2026/", "2026/tief.txt"]);
});

test("a protected folder that is not open stays out and is counted", { skip: !python }, async () => {
  const top = await page("Schutz");
  const secret = await page("Geheim", top);
  await upload(top, "offen.txt", "offen");
  await upload(secret, "geheim.txt", "geheim");
  await command(owner, { action: "protection.set", spaceId: team, password: "lang genug 123" });
  await command(owner, { action: "protection.page", pageId: secret, protected: true });
  await command(owner, { action: "protection.lock" });
  assert.deepEqual(await names(await folderZip(request(), owner, top)), ["offen.txt"]);
  assert.equal((await (await folderZip(request("?info=1"), owner, top)).json()).lockedFolders, 1);
  await assert.rejects(folderZip(request(), owner, secret));
  await command(owner, { action: "protection.unlock", spaceId: team, password: "lang genug 123" });
  assert.deepEqual(await names(await folderZip(request(), owner, top)), ["offen.txt", "Geheim/", "Geheim/geheim.txt"]);
  // An API token never.
  assert.deepEqual(await names(await folderZip(request(), { ...owner, apiScope: "read" } as Identity, top)), ["offen.txt"]);
});

test("a file that goes during the download is left out and named", { skip: !python }, async () => {
  const folder = await page("Flüchtig");
  const files: string[] = [];
  for (const name of ["a.txt", "b.txt", "c.txt"]) files.push(await upload(folder, name, `Inhalt ${name}`));
  const response = await withContentLocale("en", () => folderZip(request(), viewer, folder));
  const reader = response.body!.getReader();
  const parts = [(await reader.read()).value!];
  await command(owner, { action: "file.trash", pageId: folder, fileId: files[1] }).catch(async () => await run("UPDATE files SET deleted_at=CURRENT_TIMESTAMP WHERE id=?", files[1]));
  await run("UPDATE files SET page_id=? WHERE id=?", root, files[2]);
  for (let next = await reader.read(); !next.done; next = await reader.read()) parts.push(next.value);
  const read = readZip(Buffer.concat(parts));
  assert.deepEqual(read.map((e) => e.name), ["a.txt", "Missing files.txt"]);
  assert.match(read[1].text, /b\.txt\r\nc\.txt/);
  await run("DELETE FROM files WHERE id=?", files[2]);
});

test("cancelled: the file is closed and the place is free again; a third at once waits", async (t) => {
  const folder = await page("Groß");
  await upload(folder, "gross.txt", "x".repeat(3_000_000));
  const start = async (signal?: AbortSignal) => {
    const response = await folderZip(request("", { signal }), viewer, folder);
    const reader = response.body!.getReader();
    await reader.read();
    await reader.read();
    return reader;
  };
  const abort = new AbortController();
  const first = await start(),
    second = await start(abort.signal);
  await assert.rejects(folderZip(request(), viewer, folder), (e: { status?: number; message: string }) => e.status === 429 && /schon Downloads/.test(e.message));
  await assert.rejects(folderZip(request("?info=1"), viewer, folder), /schon Downloads/);
  // Another person is not held up; a HEAD holds nothing.
  await (await folderZip(request(), owner, folder)).body!.cancel();
  await first.cancel();
  abort.abort();
  await t.waitFor(() => assert.equal(openFiles(), 0));
  await second.cancel();
  for (let i = 0; i < 4; i++) await folderZip(request("", { method: "HEAD" }), viewer, folder);
  assert.equal((await bytesOf(await folderZip(request(), viewer, folder))).length > 3_000_000, true);
  assert.equal((await folderZip(request("?info=1"), viewer, folder)).status, 200);
});

test("slots are given back once", () => {
  const free = takeZipSlots([["k", 1, "voll"]]);
  assert.throws(() => takeZipSlots([["k", 1, "voll"]]), /voll/);
  free();
  free();
  takeZipSlots([["k", 1, "voll"]])();
});

test("an empty folder says so", async () => {
  await assert.rejects(folderZip(request(), viewer, await page("Nichts")), /keine Dateien/);
});

test("a shared folder: what the link shows, one at a time per visitor", { skip: !python }, async () => {
  const { token } = (await command(owner, { action: "share.create", pageId: sub, role: "viewer", name: "Link" })) as { token: string };
  const from = (address: string) => request("", { headers: { "x-forwarded-for": address } });
  // A link shows the folder alone, a publication the pages below as well.
  assert.deepEqual(await names(await publicFolderZip(from("192.0.2.1"), token, sub)), ["Plan.txt"]);
  await assert.rejects(publicFolderZip(from("192.0.2.1"), token, deep), /nicht veröffentlicht/);
  await command(owner, { action: "page.publish", pageId: sub, enabled: true, includeChildren: true });
  const site = (await one<{ public_token: string }>("SELECT public_token FROM pages WHERE id=?", sub))!.public_token;
  assert.deepEqual(await names(await publicFolderZip(from("192.0.2.1"), site, sub)), ["Plan.txt", "2026/", "2026/tief.txt"]);
  assert.deepEqual(await names(await publicFolderZip(from("192.0.2.1"), site, deep)), ["tief.txt"]);
  // Not the folder above, no other token, nothing after the end date or
  // without the password.
  await assert.rejects(publicFolderZip(from("192.0.2.1"), site, root), /nicht veröffentlicht/);
  await assert.rejects(publicFolderZip(from("192.0.2.1"), randomUUID(), sub));
  await run("UPDATE share_links SET expires_at=1 WHERE token=?", token);
  await assert.rejects(publicFolderZip(from("192.0.2.1"), token, sub));
  await run("UPDATE share_links SET expires_at=NULL,password_hash='x' WHERE token=?", token);
  await assert.rejects(publicFolderZip(from("192.0.2.1"), token, sub));
  await run("UPDATE share_links SET password_hash=NULL WHERE token=?", token);
  // One at a time, and not without end.
  const running = await publicFolderZip(from("192.0.2.2"), site, sub);
  await assert.rejects(publicFolderZip(from("192.0.2.2"), site, sub), /laufen schon Downloads/);
  await (await publicFolderZip(from("192.0.2.3"), site, sub)).body!.cancel();
  await running.body!.cancel();
  let refused = 0;
  for (let i = 0; i < 25; i++)
    await publicFolderZip(from("192.0.2.1"), site, deep).then(
      (r) => r.body!.cancel(),
      (e: { status?: number }) => {
        assert.equal(e.status, 429);
        refused++;
      },
    );
  assert.ok(refused >= 5);
});
