// Versions of a file (#1659, modules/file-versions/file-versions.ts): replaced under the same
// address, who may do it and see the list, what is derived from the content
// (tag, placeholder, text, annotations, attribution), restoring, limits and
// the round, storage, two at once, share links, offline, backups, migration.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { deflateSync } from "node:zlib";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { onPostgres } from "./helpers/backend";
import type { JsonMembers } from "../modules/shared/json-value";
import type { Identity } from "../modules/shared/types";
import type { sameNames } from "../modules/folders/folder-same-names";
import { hasStatus, rejectionMessage } from "./helpers/rejection";

const dir = mkdtempSync(join(tmpdir(), "flowplan-versions-"));
process.env.FLOWPLAN_DATA_DIR = dir;
process.env.APP_URL = "https://flowplan.example.test";
const { all, one, run, id, migrateFileVersions, transaction } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const versions = await import("../modules/file-versions/file-versions");
const { sameFileKind, versionName } = await import("../modules/files/file-kinds");
const { acceptUpload, checkUploadStart } = await import("../modules/databases/upload-request");
const { readableFile } = await import("../modules/files/file-access");
const { fileResponse } = await import("../modules/files/file-response");
const { readFileInk, saveFileInk, readVersionInk } = await import("../modules/pdf/ink-store");
const { extractPendingFileTexts } = await import("../modules/files/file-text");
const { saveInstanceSettings } = await import("../modules/instance/instance-settings");
const { uploadBytes, setWorkspaceQuota } = await import("../modules/admin/instance-ops");
const { workspaceBytes } = await import("../modules/instance/workspace-quota");
const { userBytes } = await import("../modules/admin/user-limits");
const { offlineChanges } = await import("../modules/offline/offline-changes");
const { publicFile } = await import("../modules/publishing/publication");
const { fileNameState } = await import("../modules/databases/file-rename-server");
const { htmlState } = await import("../modules/document-model/document-server");
const { exportArchive } = await import("../modules/import-export/archive");

async function user(name: string, isAdmin = false): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}-${uid}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, disabled: 0, created_at: "", groups: [], isAdmin };
}
const owner = await user("Owner"),
  editor = await user("Editor"),
  viewer = await user("Viewer"),
  stranger = await user("Stranger");
const wid = await createWorkspace(owner.id, "Versions");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const team = (await bootstrap(owner, wid)).spaces[0].id;
const page = async (title: string, kind = "folder") => ((await command(owner, { action: "page.create", workspaceId: wid, spaceId: team, title, kind })) as { id: string }).id;

const uploads = join(dir, "uploads");
mkdirSync(uploads, { recursive: true });
const fields = (map: Record<string, string>) => ({ get: (k: string) => map[k], has: (k: string) => k in map });
const storedUpload = z.looseObject({ id: z.string(), url: z.string(), name: z.string(), mime: z.string().optional(), size: z.number().optional(), version: z.number().optional(), unchanged: z.boolean().optional(), placeholder: z.object({ w: z.number(), h: z.number(), hash: z.string().optional() }).optional() });
const send = async (as: Identity, map: Record<string, string>, name: string, content: string | Buffer, type = "text/plain") => {
  const path = join(uploads, `incoming-${randomUUID()}`);
  const bytes = Buffer.from(content);
  writeFileSync(path, bytes);
  return storedUpload.parse(await acceptUpload(as, fields(map), { name, type, path, size: bytes.length, head: bytes.subarray(0, 64) }));
};
const upload = async (as: Identity, pageId: string, name: string, content: string | Buffer, type?: string) => await send(as, { pageId }, name, content, type);
const replace = async (as: Identity, fileId: string, name: string, content: string | Buffer, type?: string, extra: Record<string, string> = {}) => await send(as, { purpose: "version", fileId, ...extra }, name, content, type);
const get = async (as: Identity, fileId: string, query = "", headers: Record<string, string> = {}) => {
  const req = new Request(`https://flowplan.example.test/api/files/${fileId}${query}`, { headers });
  return await fileResponse(req, await versions.requestedFile(req, as, fileId));
};
const text = async (as: Identity, fileId: string, query = "") => await (await get(as, fileId, query)).text();
const list = async (as: Identity, fileId: string) => (await versions.listFileVersions(as, fileId)).versions;
const refused = (status: number, pattern: RegExp) => (cause: Error) => hasStatus(cause, status) && pattern.test(rejectionMessage(cause));
const settings = async (patch: Record<string, unknown>) => await saveInstanceSettings(patch as never);
const keys = () => readdirSync(uploads).filter((n) => /^[0-9a-f-]{36}$/.test(n));

const PDF = (note: string) => `%PDF-1.4\n% ${note}\n`;
function png(width: number, height: number, value = 0) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    let crc = 0xffffffff;
    for (const b of body) crc = crcTable[(crc ^ b) & 255] ^ (crc >>> 8);
    const out = Buffer.alloc(8 + body.length);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 4 + body.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, value)]);
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.concat(Array(height).fill(row)))), chunk("IEND", Buffer.alloc(0))]);
}
const ink = { format: "flowplan-ink", version: 1, unit: "pt", pages: { "1": [{ id: "s", type: "pen", color: "#ff0000", width: 2, points: [10, 10, 0.5, 20, 20, 0.5] }] } };
const inkDoc = async () => {
  const { parseInk } = await import("../modules/shared/ink/model");
  return parseInk(JSON.stringify(ink));
};

test("schema 219: existing files keep their content, running it twice changes nothing", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE files(id TEXT PRIMARY KEY,page_id TEXT,name TEXT,mime TEXT,size INTEGER,created_at TEXT);
    CREATE TABLE pending_file_deletions(id TEXT PRIMARY KEY);
    CREATE TABLE offline_changes(page_id TEXT NOT NULL,row_id TEXT NOT NULL DEFAULT '',at INTEGER NOT NULL,PRIMARY KEY(page_id,row_id));
    INSERT INTO files(id,page_id,name) VALUES('a','p','alt.pdf')`);
  migrateFileVersions(db);
  migrateFileVersions(db);
  assert.deepEqual({ ...(db.prepare("SELECT content_key,version,content_at FROM files").get() as object) }, { content_key: null, version: 1, content_at: null });
  db.exec("INSERT INTO file_versions(id,file_id,version,content_key,name,mime,created_at,replaced_at) VALUES('v','a',1,'a','alt.pdf','x','2026-01-01',1); UPDATE files SET content_key='k',version=2");
  assert.equal((db.prepare("SELECT COUNT(*) n FROM offline_changes").get() as { n: number }).n, 1);
  db.exec("PRAGMA foreign_keys=ON; DELETE FROM files");
  assert.deepEqual((db.prepare("SELECT id FROM pending_file_deletions ORDER BY id").all() as { id: string }[]).map((r) => r.id), ["a", "k"]);
  db.close();
});

test("a new version: the same address, the old content in the list, the time and person of each", async () => {
  const folder = await page("Berichte");
  const file = await upload(owner, folder, "Bericht.txt", "eins");
  const first = await get(viewer, file.id);
  const tag = first.headers.get("etag")!;
  assert.equal(await first.text(), "eins");
  const next = await replace(editor, file.id, "bericht-final.txt", "zwei!");
  assert.equal(next.id, file.id);
  assert.equal(next.url, `/api/files/${file.id}`);
  assert.equal(next.version, 2);
  assert.equal(next.name, "Bericht.txt", "the stored name stays");
  // Same address: asked with the old tag, a reader gets the new content.
  const again = await get(viewer, file.id, "", { "if-none-match": tag });
  assert.equal(again.status, 200);
  assert.equal(await again.text(), "zwei!");
  assert.match(again.headers.get("cache-control")!, /no-cache/);
  assert.equal((await get(viewer, file.id, "", { "if-none-match": again.headers.get("etag")! })).status, 304);
  const rows = await list(owner, file.id);
  assert.deepEqual(
    rows.map((v) => [v.version, v.size, v.createdBy?.name, !!v.id]),
    [
      [2, 5, "Editor", false],
      [1, 4, "Owner", true],
    ],
  );
  assert.equal(await text(owner, file.id, `?fileVersion=${rows[1].id}`), "eins");
  const row = await one<{ created_by: string; content_at: number }>("SELECT created_by,content_at FROM files WHERE id=?", file.id);
  assert.equal(row?.created_by, editor.id);
  assert.ok(row!.content_at > 0);
  // The same bytes again: nothing to keep.
  const same = await replace(editor, file.id, "Bericht.txt", "zwei!");
  assert.equal(same.unchanged, true);
  assert.equal((await list(owner, file.id)).length, 2);
  assert.deepEqual(readdirSync(uploads).filter((n) => n.startsWith("incoming-")).length <= 1, true);
});

test("rights: readers and share links get the current content only, never the list", async () => {
  const folder = await page("Rechte");
  const file = await upload(owner, folder, "Plan.txt", "alt");
  await replace(owner, file.id, "Plan.txt", "neu");
  const old = (await list(owner, file.id))[1].id!;
  await assert.rejects(versions.listFileVersions(viewer, file.id), refused(403, /Berechtigung/));
  await assert.rejects(versions.listFileVersions(stranger, file.id), refused(404, /./));
  await assert.rejects(text(viewer, file.id, `?fileVersion=${old}`), refused(404, /Version/));
  await assert.rejects(text(stranger, file.id, `?fileVersion=${old}`), (e: { status?: number }) => e.status === 403 || e.status === 404);
  await assert.rejects(replace(viewer, file.id, "Plan.txt", "x"), refused(403, /Berechtigung/));
  await assert.rejects(versions.restoreFileVersion(viewer, file.id, old), refused(403, /./));
  await assert.rejects(versions.deleteFileVersion(viewer, file.id, old), refused(403, /./));
  await assert.rejects(replace({ ...editor, apiScope: "read" } as Identity, file.id, "Plan.txt", "x"), refused(403, /./));
  // An earlier content has no address of its own.
  const { content_key } = (await one<{ content_key: string }>("SELECT content_key FROM file_versions WHERE id=?", old))!;
  assert.equal(content_key, file.id);
  const current = (await one<{ content_key: string }>("SELECT content_key FROM files WHERE id=?", file.id))!.content_key;
  await assert.rejects(readableFile(owner, current), refused(404, /./));
  // The version of another file.
  const other = await upload(owner, folder, "Anders.txt", "anders");
  await assert.rejects(text(owner, other.id, `?fileVersion=${old}`), refused(404, /./));
  // A share link.
  const { token } = (await command(owner, { action: "share.create", pageId: folder, role: "viewer", name: "Gäste" })) as { token: string };
  {
    const shared = await publicFile(token, file.id);
    const req = new Request(`https://flowplan.example.test/api/share/${token}/files/${file.id}?fileVersion=${old}`);
    assert.equal(await (await fileResponse(req, shared)).text(), "neu");
  }
  assert.deepEqual({ ...(await fileNameState(viewer, file.id)) }, { id: file.id, name: "Plan.txt", mime: "text/plain", canRename: false, blocked: "read-only", canVersion: false });
  assert.equal((await fileNameState(editor, file.id)).canVersion, true);
  // Locked: the list stays for those who could edit, changes wait.
  await run("UPDATE pages SET locked=1 WHERE id=?", folder);
  await assert.rejects(replace(owner, file.id, "Plan.txt", "x"), refused(409, /schreibgeschützt/));
  await assert.rejects(versions.restoreFileVersion(owner, file.id, old), refused(409, /schreibgeschützt/));
  assert.equal((await list(editor, file.id)).length, 2);
  await assert.rejects(versions.listFileVersions(viewer, file.id), refused(409, /schreibgeschützt/));
});

test("the kind stays: a PDF for a PDF, any picture for a picture, never something else", async () => {
  const pdf = { name: "a.pdf", mime: "application/pdf" };
  assert.equal(sameFileKind(pdf, { name: "b.png", mime: "image/png" }), false);
  assert.equal(sameFileKind({ name: "a.png", mime: "image/png" }, { name: "b.jpg", mime: "image/jpeg" }), true);
  assert.equal(sameFileKind({ name: "a.docx", mime: "x" }, { name: "b.odt", mime: "y" }), true);
  assert.equal(sameFileKind({ name: "a.docx", mime: "x" }, { name: "b.xlsx", mime: "y" }), false);
  assert.equal(sameFileKind({ name: "a.png", mime: "image/png" }, { name: "a.png", mime: "application/octet-stream" }), false);
  assert.equal(sameFileKind({ name: "a.png", mime: "application/octet-stream" }, { name: "a.png", mime: "image/png" }), true);
  assert.equal(sameFileKind({ name: "ohne", mime: "application/octet-stream" }, pdf), false);
  assert.equal(versionName("Plan.png", "foto.jpg"), "Plan.jpg");
  assert.equal(versionName("Plan.jpeg", "foto.JPG"), "Plan.jpeg");
  const folder = await page("Arten");
  const file = await upload(owner, folder, "Vertrag.pdf", PDF("1"), "application/pdf");
  await assert.rejects(replace(owner, file.id, "Vertrag.png", png(2, 2), "image/png"), refused(409, /dieselbe Art/));
  // Claims to be a PDF, is not one.
  await assert.rejects(replace(owner, file.id, "Vertrag.pdf", "<html>", "application/pdf"), refused(409, /dieselbe Art/));
  assert.equal(await text(owner, file.id), PDF("1"));
  assert.equal((await list(owner, file.id)).length, 1);
  // A picture of another format: the name follows it, unique in the folder.
  const picture = await upload(owner, folder, "Bild.jpg", Buffer.from([0xff, 0xd8, 0xff, 0xd9]), "image/jpeg");
  await upload(owner, folder, "Bild.png", png(2, 2), "image/png");
  const next = await replace(owner, picture.id, "neu.png", png(3, 5), "image/png");
  assert.equal(next.name, "Bild (2).png");
  assert.equal(next.mime, "image/png");
  assert.match((await one<{ former_names: string }>("SELECT former_names FROM files WHERE id=?", picture.id))!.former_names, /Bild\.jpg/);
});

test("pictures: size and blurred picture are those of the new content", async () => {
  const folder = await page("Bilder");
  const file = await upload(owner, folder, "Logo.png", png(4, 4), "image/png");
  const before = (await one<{ width: number; thumbhash: string }>("SELECT width,thumbhash FROM files WHERE id=?", file.id))!;
  const next = await replace(owner, file.id, "Logo.png", png(12, 6, 200), "image/png");
  assert.deepEqual([next.placeholder?.w, next.placeholder?.h], [12, 6]);
  const after = (await one<{ width: number; thumbhash: string }>("SELECT width,thumbhash FROM files WHERE id=?", file.id))!;
  assert.notEqual(after.thumbhash, before.thumbhash);
  // Computed late from the old content: not stored over the new one's.
  const { storePlaceholder } = await import("../modules/files/image-placeholders");
  await storePlaceholder(file.id, { width: 1, height: 1, hash: "x" }, file.id);
  assert.equal((await one<{ width: number }>("SELECT width FROM files WHERE id=?", file.id))!.width, 12);
});

test("annotations stay with the version they were made on and come back with it", async () => {
  const folder = await page("Anmerkungen");
  const file = await upload(owner, folder, "Formular.pdf", PDF("leer"), "application/pdf");
  const doc = await inkDoc();
  await saveFileInk(owner, file.id, { base: 0, doc, fileVersion: 1 });
  await saveFileInk(editor, file.id, { base: 1, doc });
  await run("INSERT INTO file_credits(file_id,provider,author,author_url,source_url,created_at) VALUES(?,?,?,?,?,?)", file.id, "p", "Autorin", "", "", 1);
  // All rubbed out again: nothing to warn about.
  await saveFileInk(owner, file.id, { base: 2, doc: { ...doc, pages: {} } });
  assert.equal((await list(owner, file.id))[0].annotated, false);
  await saveFileInk(owner, file.id, { base: 3, doc });
  assert.equal((await list(owner, file.id))[0].annotated, true);
  await replace(owner, file.id, "Formular.pdf", PDF("neu"), "application/pdf");
  const fresh = await readFileInk(owner, file.id);
  assert.equal(fresh.version, 0);
  assert.equal(fresh.fileVersion, 2);
  assert.equal(await one("SELECT 1 FROM file_credits WHERE file_id=?", file.id), undefined);
  const [current, old] = await list(owner, file.id);
  assert.deepEqual([current.annotated, old.annotated], [false, true]);
  assert.equal((await readVersionInk(owner, file.id, old.id!)).version, 4);
  await assert.rejects(readVersionInk(viewer, file.id, old.id!), refused(404, /./));
  // Drawn on the old content while it was replaced: refused, not misplaced.
  await assert.rejects(saveFileInk(owner, file.id, { base: 0, doc, fileVersion: 1 }), refused(409, /neue Version/));
  await assert.rejects(saveFileInk(owner, file.id, { base: 4, doc }), refused(409, /neue Version/));
  await saveFileInk(owner, file.id, { base: 0, doc, fileVersion: 2 });
  const back = await versions.restoreFileVersion(editor, file.id, old.id!, 2);
  assert.equal(back.version, 3);
  assert.equal(await text(owner, file.id), PDF("leer"));
  assert.equal((await readFileInk(owner, file.id)).version, 4);
  assert.equal((await all("SELECT 1 FROM file_ink_versions WHERE file_id=?", file.id)).length, 4);
  assert.equal((await one<{ author: string }>("SELECT author FROM file_credits WHERE file_id=?", file.id))?.author, "Autorin");
  // Nothing lost: both earlier ones are there, each with its annotations.
  assert.deepEqual((await list(owner, file.id)).map((v) => [v.version, v.annotated]), [
    [3, true],
    [2, true],
    [1, true],
  ]);
});

test("restoring and deleting: a new version each time, the current one is never deleted", async () => {
  const folder = await page("Zurück");
  const file = await upload(owner, folder, "a.txt", "1");
  await replace(owner, file.id, "a.txt", "22");
  const one1 = (await list(owner, file.id))[1].id!;
  await assert.rejects(versions.restoreFileVersion(owner, file.id, one1, 1), refused(409, /inzwischen/));
  await versions.restoreFileVersion(owner, file.id, one1, 2);
  assert.equal(await text(owner, file.id), "1");
  assert.deepEqual((await list(owner, file.id)).map((v) => v.version), [3, 2, 1]);
  await versions.deleteFileVersion(owner, file.id, one1);
  // The restored content is a copy of its own.
  assert.equal(await text(owner, file.id), "1");
  assert.ok(!existsSync(join(uploads, file.id)), "the first content is gone from the disk");
  await assert.rejects(versions.restoreFileVersion(owner, file.id, one1), refused(404, /Version/));
  assert.deepEqual((await list(owner, file.id)).map((v) => v.version), [3, 2]);
});

test("two at once: both contents are kept; an expected version refuses the later one", async () => {
  const folder = await page("Gleichzeitig");
  const file = await upload(owner, folder, "a.txt", "0");
  await Promise.all([replace(owner, file.id, "a.txt", "von Owner"), replace(editor, file.id, "a.txt", "von Editor")]);
  const rows = await list(owner, file.id);
  assert.deepEqual(rows.map((v) => v.version), [3, 2, 1]);
  assert.deepEqual([await text(owner, file.id), await text(owner, file.id, `?fileVersion=${rows[1].id}`)].sort(), ["von Editor", "von Owner"]);
  const results = await Promise.allSettled([
    replace(owner, file.id, "a.txt", "A", undefined, { expectedVersion: "3" }),
    replace(editor, file.id, "a.txt", "B", undefined, { expectedVersion: "3" }),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
  const before = keys().length;
  await assert.rejects(replace(editor, file.id, "a.txt", "C", undefined, { expectedVersion: "3" }), refused(409, /inzwischen/));
  assert.equal(keys().length, before, "a refused content leaves nothing behind");
});

test("the saves of one editing session are one version", async () => {
  const folder = await page("Sitzung");
  const file = await upload(owner, folder, "a.txt", "0");
  const save = async (content: string, session: string | null) => {
    const path = join(uploads, `incoming-${randomUUID()}`);
    writeFileSync(path, content);
    return await versions.replaceFileContent(owner, file.id, { path, name: "a.txt", mime: "text/plain", size: content.length }, { session });
  };
  await save("s1", "sitzung-1");
  await save("s1+", "sitzung-1");
  const last = await save("s1++", "sitzung-1");
  assert.equal(last.version, 4, "each save has a version of its own to compare with");
  assert.deepEqual((await list(owner, file.id)).map((v) => [v.version, v.size]), [
    [4, 4],
    [1, 1],
  ]);
  await save("s2", "sitzung-2");
  assert.deepEqual((await list(owner, file.id)).map((v) => v.version), [5, 4, 1]);
});

test("limits: at most so many, none when off, the round by number and age", async () => {
  const folder = await page("Grenzen");
  const file = await upload(owner, folder, "a.txt", "0");
  await settings({ fileVersionsMax: 2, fileVersionsDays: 30 });
  for (const n of ["11", "222", "3333"]) await replace(owner, file.id, "a.txt", n);
  assert.deepEqual((await list(owner, file.id)).map((v) => v.version), [4, 3, 2]);
  await versions.pruneFileVersions();
  assert.ok(!existsSync(join(uploads, file.id)));
  // Counted from when it was replaced, not from its upload.
  const now = Date.now();
  await run("UPDATE file_versions SET created_at='2020-01-01 00:00:00' WHERE file_id=?", file.id);
  assert.equal(await versions.pruneFileVersions(now), 0);
  await run("UPDATE file_versions SET replaced_at=? WHERE file_id=? AND version=2", now - 31 * 86_400_000, file.id);
  assert.equal(await versions.pruneFileVersions(now), 1);
  await settings({ fileVersionsDays: 0 });
  await run("UPDATE file_versions SET replaced_at=1 WHERE file_id=?", file.id);
  assert.equal(await versions.pruneFileVersions(now), 0);
  await settings({ fileVersionsMax: 0 });
  assert.ok((await versions.pruneFileVersions(now)) >= 1);
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) n FROM file_versions"))?.n, 0);
  assert.equal(await text(owner, file.id), "3333");
  await replace(owner, file.id, "a.txt", "ohne");
  assert.equal((await list(owner, file.id)).length, 1);
  await settings({ fileVersionsMax: 20, fileVersionsDays: 90 });
});

test("storage: versions count for the workspace, the person and the instance; a full one refuses", async () => {
  const folder = await page("Speicher");
  const [before, mine, instance] = [await workspaceBytes(wid), await userBytes(editor.id), await uploadBytes()];
  const file = await upload(owner, folder, "a.txt", "x".repeat(100));
  await replace(editor, file.id, "a.txt", "y".repeat(50));
  await replace(owner, file.id, "a.txt", "z".repeat(10));
  assert.equal((await workspaceBytes(wid)) - before, 160);
  assert.equal((await userBytes(editor.id)) - mine, 50);
  assert.equal((await uploadBytes()) - instance, 160);
  await setWorkspaceQuota(wid, 1);
  const big = "b".repeat(1024 * 1024);
  await assert.rejects(replace(owner, file.id, "a.txt", big), refused(413, /Speicherkontingent/));
  await assert.rejects(checkUploadStart(owner, fields({ purpose: "version", fileId: file.id }), { size: big.length, type: "text/plain" }), refused(413, /Speicherkontingent/));
  assert.equal(await text(owner, file.id), "z".repeat(10));
  await setWorkspaceQuota(wid, null);
});

test("documents and Files properties: every page that shows the file is renewed, the text read anew", async () => {
  const document = await page("Notiz", "document");
  const file = await upload(owner, document, "Liste.docx", "PK alt", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  const other = await page("Andere", "document");
  for (const p of [document, other]) await run("UPDATE documents SET html=?,state=? WHERE page_id=?", `<p><a href="/api/files/${file.id}">Liste.docx</a></p>`, htmlState(`<p><a href="/api/files/${file.id}">Liste.docx</a></p>`), p);
  await Promise.allSettled([run("INSERT INTO file_links(file_id,page_id,created_by,created_at) VALUES(?,?,?,?)", file.id, other, owner.id, 1)]);
  await run("INSERT INTO file_texts(file_id,text,status) VALUES(?,?,?)", file.id, "alter Text", "ok");
  await run("DELETE FROM search_dirty");
  const since = Date.now() - 1;
  const html = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", document))!.html;
  await replace(editor, file.id, "Liste.docx", "PK neu", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  assert.equal((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", document))!.html, html, "no document changes");
  assert.equal(await one("SELECT 1 FROM file_texts WHERE file_id=?", file.id), undefined);
  const dirty = (await all<{ page_id: string; row_id: string }>("SELECT page_id,row_id FROM search_dirty")).map((r) => `${r.page_id}/${r.row_id}`);
  for (const wanted of [`${document}/f:${file.id}`, `${document}/`, `${other}/`]) assert.ok(dirty.includes(wanted), wanted);
  while (await extractPendingFileTexts()) {}
  assert.ok(await one("SELECT 1 FROM file_texts WHERE file_id=?", file.id));
  // The offline copy hears of it, readers included.
  const changes = await offlineChanges(viewer, wid, since, Date.now(), 0);
  assert.ok(changes.files.includes(file.id));
  assert.ok(changes.changed.includes(document));
  assert.ok((await offlineChanges(viewer, wid, null)).files.includes(file.id));
  assert.ok(!(await offlineChanges(viewer, wid, Date.now() + 1000, Date.now(), 0)).files.includes(file.id));
});

test("declined: chat, encrypted spaces, notebooks, clips and a comment's attachment", async () => {
  const document = await page("Teile", "document");
  const clip = await upload(owner, document, "clip.txt", "clip");
  await run("INSERT INTO video_clips(file_id,seconds,source,transcript,created_by,created_at) VALUES(?,?,?,?,?,?)", clip.id, 3, "camera", "none", owner.id, 1);
  await assert.rejects(replace(owner, clip.id, "clip.txt", "neu"), refused(409, /Aufnahme/));
  assert.equal((await fileNameState(owner, clip.id)).canVersion, false);
  const notebook = await page("Heft", "notebook");
  const sheet = await upload(owner, notebook, "Skript.pdf", PDF("x"), "application/pdf");
  await assert.rejects(replace(owner, sheet.id, "Skript.pdf", PDF("y"), "application/pdf"), refused(409, /Notizbuch/));
  const attached = await send(owner, { pageId: document, purpose: "comment" }, "beleg.txt", "beleg");
  await run("INSERT INTO comments(id,page_id,author_id,body,rich_body) VALUES(?,?,?,?,?)", id(), document, owner.id, "x", JSON.stringify({ type: "doc", src: `/api/files/${attached.id}` }));
  await assert.rejects(replace(owner, attached.id, "beleg.txt", "neu"), refused(409, /Kommentar/));
  await run("DELETE FROM comments WHERE page_id=?", document);
  const fid = id();
  await Promise.allSettled([run("INSERT INTO files(id,page_id,chat_channel_id,name,mime,size,created_by) VALUES(?,NULL,?,?,?,?,?)", fid, "channel", "chat.txt", "text/plain", 1, owner.id)]);
  if (await one("SELECT 1 FROM files WHERE id=?", fid)) await assert.rejects(versions.requireVersionChange(owner, fid), refused(409, /Chat/));
});

test("the trash and deleting for good take the versions along; a copy starts without", async () => {
  const folder = await page("Papierkorb"),
    target = await page("Ziel");
  const file = await upload(owner, folder, "a.txt", "eins");
  await replace(owner, file.id, "a.txt", "zwei");
  const stored = [file.id, (await one<{ content_key: string }>("SELECT content_key FROM files WHERE id=?", file.id))!.content_key];
  // A copy has the current content; moved, a file keeps its versions.
  const copied = (await command(owner, { action: "file.copy", fileIds: [file.id], targetId: target })) as { files: { id: string }[] };
  assert.equal(await text(owner, copied.files[0].id), "zwei");
  assert.equal((await list(owner, copied.files[0].id)).length, 1);
  await command(owner, { action: "file.move", fileIds: [file.id], targetId: target });
  assert.equal((await list(owner, file.id)).length, 2);
  await command(owner, { action: "file.delete", fileId: file.id, fileIds: [file.id] });
  await assert.rejects(replace(owner, file.id, "a.txt", "drei"), refused(404, /./));
  for (const key of stored) assert.ok(existsSync(join(uploads, key)));
  await command(owner, { action: "file.purge", fileId: file.id });
  for (const key of stored) assert.ok(!existsSync(join(uploads, key)), key);
  assert.equal(await one("SELECT 1 FROM file_versions WHERE file_id=?", file.id), undefined);
});

test("same names in a folder: asked before the upload", async () => {
  const folder = await page("Namen");
  const file = await upload(owner, folder, "Plan.PDF", PDF("1"), "application/pdf");
  const result = (await command(editor, { action: "folder.sameNames", pageId: folder, names: ["plan.pdf", "neu.txt"] })) as Awaited<ReturnType<typeof sameNames>>;
  assert.deepEqual(result.files, [{ name: "plan.pdf", file: { id: file.id, name: "Plan.PDF", mime: "application/pdf", version: 1, annotated: false, replaceable: true } }]);
  assert.deepEqual(result.limits, { max: 20, days: 90 });
  await assert.rejects(command(viewer, { action: "folder.sameNames", pageId: folder, names: ["plan.pdf"] }));
});

test("the archive holds the current content, readable after a new version", async () => {
  const folder = await page("Archiv");
  const file = await upload(owner, folder, "a.txt", "erste Fassung");
  await replace(owner, file.id, "a.txt", "zweite Fassung");
  const archive = await exportArchive(owner, wid);
  assert.ok(archive);
  const { all: rows, STORED_CONTENTS } = await import("../modules/platform/db");
  const contents = (await rows<{ id: string }>(`SELECT id FROM ${STORED_CONTENTS} c`)).map((r) => r.id);
  // Backups take the uploads folder: every content on disk is known, none is missing.
  const own = (await one<{ content_key: string }>("SELECT content_key FROM files WHERE id=?", file.id))!.content_key;
  assert.ok(contents.includes(file.id) && contents.includes(own));
  assert.equal(readFileSync(join(uploads, file.id), "utf8"), "erste Fassung");
  assert.equal(readFileSync(join(uploads, own), "utf8"), "zweite Fassung");
});

test("MCP and the API's file names: a new version, the list, restoring; a mark that changes with the content", async () => {
  const { fileTools } = await import("../modules/mcp/mcp-files");
  const { fileNamesFor } = await import("../modules/document-model/file-live-names-server");
  const versionList = z.object({ versions: z.array(z.looseObject({ id: z.string().nullable(), url: z.string() })) });
  const stored = z.looseObject({ id: z.string(), name: z.string(), version: z.number() });
  const tool = async (as: Identity, name: string, args: JsonMembers) => await fileTools.find((t) => t.name === name)!.run(as, args as never);
  const folder = await page("MCP");
  const file = await upload(owner, folder, "a.txt", "eins");
  assert.deepEqual((await fileNamesFor(viewer, [file.id])).files, []);
  const next = stored.parse(await tool(owner, "upload_file_version", { fileId: file.id, content: Buffer.from("zwei").toString("base64") }));
  assert.deepEqual([next.id, next.version, next.name], [file.id, 2, "a.txt"]);
  const [mark] = (await fileNamesFor(viewer, [file.id])).files;
  assert.match(mark.content!, /^[0-9a-f]{12}$/);
  const { versions: rows } = versionList.parse(await tool(owner, "list_file_versions", { fileId: file.id }));
  assert.equal(rows[1].url, `/api/files/${file.id}?fileVersion=${rows[1].id}`);
  await assert.rejects(tool(viewer, "list_file_versions", { fileId: file.id }), refused(403, /./));
  await assert.rejects(tool(owner, "upload_file_version", { fileId: file.id, content: "eA==", expectedVersion: 1 }), refused(409, /inzwischen/));
  await tool(owner, "restore_file_version", { fileId: file.id, versionId: rows[1].id });
  assert.equal(await text(viewer, file.id), "eins");
  assert.notEqual((await fileNamesFor(viewer, [file.id])).files[0].content, mark.content);
});

test("a failure inside the change leaves the file as it was", async () => {
  const folder = await page("Fehler");
  const file = await upload(owner, folder, "a.txt", "alt");
  const before = keys().length;
  if (onPostgres) {
    await run("CREATE FUNCTION versions_fail_fn() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN RAISE EXCEPTION 'kaputt'; END $f$");
    await run("CREATE TRIGGER versions_fail BEFORE UPDATE OF content_key ON files FOR EACH ROW EXECUTE FUNCTION versions_fail_fn()");
  } else {
    await run("CREATE TRIGGER versions_fail BEFORE UPDATE OF content_key ON files BEGIN SELECT RAISE(ABORT,'kaputt'); END"); // sqlite-only
  }
  try {
    await assert.rejects(replace(owner, file.id, "a.txt", "neu"));
  } finally {
    if (onPostgres) {
      await run("DROP TRIGGER versions_fail ON files");
      await run("DROP FUNCTION versions_fail_fn()");
    } else await run("DROP TRIGGER versions_fail"); // sqlite-only
  }
  assert.equal(await text(owner, file.id), "alt");
  assert.equal((await list(owner, file.id)).length, 1);
  assert.equal(keys().length, before);
  await transaction(async () => {});
});

test("the question before an upload: who is asked, what the answers do, the upload's form", async () => {
  const { filesToAsk, versionTargets } = await import("../modules/shared/same-names");
  const { filePageUploads } = await import("../modules/files/file-page-uploads");
  const there = (fid: string, name: string, replaceable = true) => ({ name, file: { id: fid, name, mime: "application/pdf", annotated: false, replaceable } });
  const files = [
    { name: "neu.pdf", type: "application/pdf" },
    { name: "a.pdf", type: "application/pdf" },
    { name: "a.pdf", type: "application/pdf" },
    { name: "b.pdf", type: "image/png" },
    { name: "c.pdf", type: "" },
  ];
  const asked = filesToAsk(files, [there("A", "a.pdf"), there("B", "b.pdf"), there("C", "c.pdf")], sameFileKind);
  // The second a.pdf comes beside the first; a picture does not become a PDF.
  assert.deepEqual(asked.map((f) => [f.index, f.fileId, f.replaceable]), [[1, "A", true], [3, "B", false], [4, "C", true]]);
  assert.deepEqual(versionTargets(files.length, asked, ["version", "version", "both"]), [null, "A", null, null, null]);
  const sent: Record<string, unknown>[] = [];
  const replaced: string[] = [];
  await new Promise<void>((done) => {
    const queue = filePageUploads({
      send: (form) => {
        sent.push(Object.fromEntries([...form.entries()].filter(([k]) => k !== "file")));
        return { done: Promise.resolve(form.get("purpose") ? { id: "A", url: "/api/files/A", name: "a.pdf", version: 2 } : {}), cancel() {} };
      },
      onChange: () => {},
      onVersion: (file) => replaced.push(file.id),
      onIdle: () => done(),
    });
    queue.add([new File(["x"], "neu.pdf"), new File(["y"], "a.pdf")], { spaceId: "s", parentId: null, folder: "F" }, [null, "A"]);
  });
  assert.deepEqual(sent, [{ pageId: "F" }, { purpose: "version", fileId: "A" }]);
  assert.deepEqual(replaced, ["A"]);
});

test("addresses below a version keep it", async () => {
  const { fileSubAddress } = await import("../modules/shared/file-address");
  const { officeImageUrl } = await import("../modules/files/office-files");
  const { sheetPreviewUrl } = await import("../modules/files/sheet-files");
  const { OWN_FILE } = await import("../modules/files/file-image-group");
  const version = randomUUID();
  const src = `/api/files/${version}?fileVersion=${version}`;
  assert.equal(fileSubAddress(src, "/ink"), `/api/files/${version}/ink?fileVersion=${version}`);
  assert.equal(officeImageUrl(src, "a b"), `/api/files/${version}/office/image?name=a%20b&fileVersion=${version}`);
  assert.equal(sheetPreviewUrl(`/api/files/${version}`, 2), `/api/files/${version}/sheet?sheet=2`);
  assert.ok(OWN_FILE.test(src) && OWN_FILE.test(`/api/files/${version}`));
  assert.ok(!OWN_FILE.test(`${src}&x=1`) && !OWN_FILE.test(`/api/share/abc/files/${version}?fileVersion=${version}`));
});
