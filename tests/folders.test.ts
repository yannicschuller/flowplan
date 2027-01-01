// Folders in the page tree (#1658, lib/folders.ts): who may see, upload,
// rename, move, copy and delete files by the rights in both folders, the
// listing (order, filter, windows, pages below), what a move changes for
// pages that show the file, clean-up jobs that must never touch a folder's
// files, share links and publications, exports, API and MCP.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FolderListing, MoveCheck } from "../lib/folders";
import type { Identity } from "../lib/types";

const dir = mkdtempSync(join(tmpdir(), "flowplan-folders-"));
process.env.FLOWPLAN_DATA_DIR = dir;
process.env.APP_URL = "https://flowplan.example.test";
const { all, one, run, id } = await import("../lib/db");
const { migrateFolders } = await import("../lib/db");
const { command, bootstrap, pageData } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { listFolder, nameInFolder } = await import("../lib/folders");
const { freeFileName } = await import("../lib/folder-names");
const { mediaLibrary } = await import("../lib/media-library");
const { readableFile } = await import("../lib/file-access");
const { hashPendingFiles } = await import("../lib/file-hashes");
const { duplicateGroups } = await import("../lib/file-duplicates");
const { acceptUpload } = await import("../lib/upload-request");
const { publicFile, publicPage } = await import("../lib/publication");
const { publicFolder, publicFolderQuery, publicFolderState } = await import("../lib/folder-share");
const { folderExportHtml } = await import("../lib/folder-export");
const { fileTools } = await import("../lib/mcp-files");
const { htmlState } = await import("../lib/document-server");
const { drainSearchIndex, searchWorkspace } = await import("../lib/search-index");
const { setWorkspaceModules } = await import("../lib/workspace-modules");
const { transaction } = await import("../lib/db");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}-${uid}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, disabled: 0, created_at: "", groups: [], isAdmin: false };
}
const owner = await user("Owner"),
  editor = await user("Editor"),
  viewer = await user("Viewer"),
  stranger = await user("Stranger");
const wid = await createWorkspace(owner.id, "Folders");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const otherWid = await createWorkspace(owner.id, "Other");
const team = (await bootstrap(owner, wid)).spaces[0].id;
const otherSpace = (await bootstrap(owner, otherWid)).spaces[0].id;
const privateSpace = ((await command(owner, { action: "space.create", workspaceId: wid, name: "Privat", private: true })) as { id: string }).id;
type Extra = { spaceId?: string; kind?: string; parentId?: string; workspaceId?: string; as?: Identity };
const page = async (title: string, { spaceId = team, kind = "folder", parentId, workspaceId = wid, as = owner }: Extra = {}) =>
  ((await command(as, { action: "page.create", workspaceId, spaceId, title, kind, ...(parentId ? { parentId } : {}) })) as { id: string }).id;

const uploads = join(dir, "uploads");
mkdirSync(uploads, { recursive: true });
const fields = (map: Record<string, string>) => ({ get: (k: string) => map[k], has: (k: string) => k in map });
const upload = async (as: Identity, pageId: string, name: string, content = `content of ${name}`, extra: Record<string, string> = {}, type = "text/plain") => {
  const path = join(uploads, `incoming-${randomUUID()}`);
  writeFileSync(path, content);
  return (await acceptUpload(as, fields({ pageId, ...extra }), { name, type, path, size: Buffer.byteLength(content), head: Buffer.from(content).subarray(0, 64) })) as { id: string; url: string; name: string };
};
const names = async (as: Identity, pageId: string, query = {}) => (await listFolder(as, pageId, query)).files.map((f) => f.name);
const readable = async (as: Identity, fid: string) => await readableFile(as, fid).then(() => true, () => false);
const setHtml = async (pageId: string, html: string) => await run("UPDATE documents SET html=?,state=? WHERE page_id=?", html, htmlState(html), pageId);
const move = async (as: Identity, fileIds: string[], targetId: string) => (await command(as, { action: "file.move", fileIds, targetId })) as { files: { id: string; name: string; url: string }[] };
const check = async (as: Identity, fileIds: string[], targetId: string) => (await command(as, { action: "file.moveCheck", fileIds, targetId })) as MoveCheck;

test("schema 218: existing files are no folder entries, running it twice changes nothing", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE files(id TEXT PRIMARY KEY,page_id TEXT,name TEXT,mime TEXT,size INTEGER,created_at TEXT,deleted_at TEXT); INSERT INTO files(id,page_id,name) VALUES('a','p','alt.pdf')");
  migrateFolders(db);
  migrateFolders(db);
  assert.equal((db.prepare("SELECT in_folder FROM files WHERE id='a'").get() as { in_folder: number }).in_folder, 0);
});

test("names in a folder are unique, however large the number gets", async () => {
  const taken = new Set(["scan.pdf", "scan (2).pdf", "readme"]);
  const free = (name: string) => freeFileName(name, async (n) => taken.has(n.toLowerCase()));
  assert.equal(await free("Scan.pdf"), "Scan (3).pdf");
  assert.equal(await free("README"), "README (2)");
  assert.equal(await free("neu.pdf"), "neu.pdf");
});

test("uploads go into the folder under a free name; a cover is no entry", async () => {
  const folder = await page("Rechnungen");
  const first = await upload(editor, folder, "Januar.txt");
  // The same bytes and name again: a file of its own, not a reuse.
  const second = await upload(editor, folder, "Januar.txt");
  assert.notEqual(first.id, second.id);
  assert.equal(second.name, "Januar (2).txt");
  const png = "\x89PNG\r\n\x1a\n";
  await upload(editor, folder, "cover.png", png, { purpose: "cover" }, "image/png").catch(() => null);
  assert.deepEqual(await names(viewer, folder), ["Januar (2).txt", "Januar.txt"]);
  // Reading only: nothing goes in, nobody outside sees anything.
  await assert.rejects(upload(viewer, folder, "x.txt"), /Berechtigung/);
  await assert.rejects(listFolder(stranger, folder), /nicht gefunden|Berechtigung/);
  assert.equal(await readable(stranger, first.id), false);
  const listing = await listFolder(viewer, folder);
  assert.equal(listing.canEdit, false);
  assert.equal(listing.blocked, "read-only");
  assert.deepEqual(listing.people, [{ id: editor.id, name: "Editor" }]);
  assert.equal((await listFolder(editor, folder)).canEdit, true);
});

test("the listing sorts, filters and pages on the server; pages below come once, without the trash", async () => {
  const folder = await page("Listing");
  const sub = await page("Unterordner", { parentId: folder });
  await page("Notiz", { parentId: folder, kind: "document" });
  await command(owner, { action: "page.delete", pageId: await page("Gelöscht", { parentId: folder, kind: "document" }) });
  await upload(owner, sub, "drin.txt");
  const b = await upload(owner, folder, "b.txt", "bb");
  const a = await upload(editor, folder, "A.txt", "a much longer text");
  const c = await upload(owner, folder, "c.txt", "ccc");
  await run("UPDATE files SET created_at='2024-01-01 00:00:00',mime='application/pdf' WHERE id=?", c.id);
  await run("UPDATE files SET created_at='2024-02-01 00:00:00' WHERE id=?", b.id);
  await run("UPDATE files SET created_at='2024-03-01 00:00:00' WHERE id=?", a.id);
  assert.deepEqual(await names(viewer, folder), ["A.txt", "b.txt", "c.txt"]);
  assert.deepEqual(await names(viewer, folder, { sort: "date", dir: "desc" }), ["A.txt", "b.txt", "c.txt"]);
  assert.deepEqual(await names(viewer, folder, { sort: "size" }), ["b.txt", "c.txt", "A.txt"]);
  assert.deepEqual(await names(viewer, folder, { sort: "kind" }), ["c.txt", "A.txt", "b.txt"]);
  assert.deepEqual(await names(viewer, folder, { sort: "person" }), ["A.txt", "b.txt", "c.txt"]);
  assert.deepEqual(await names(viewer, folder, { kind: "pdf" }), ["c.txt"]);
  assert.deepEqual(await names(viewer, folder, { person: editor.id }), ["A.txt"]);
  assert.deepEqual(await names(viewer, folder, { q: "B." }), ["b.txt"]);
  const first = await listFolder(viewer, folder, { limit: 2 });
  assert.equal(first.total, 3);
  assert.deepEqual(first.pages.map((p) => [p.title, p.files]), [["Unterordner", 1], ["Notiz", undefined]]);
  const next = await listFolder(viewer, folder, { limit: 2, offset: 2 });
  assert.deepEqual([next.files.map((f) => f.name), next.pages], [["c.txt"], []]);
  // The whole folder is no page content of its own.
  const content = (await pageData(viewer, folder)) as { page: { kind: string } };
  assert.equal(content.page.kind, "folder");
});

test("the order by name, date and size uses its index", async () => {
  for (const [order, index] of [["lower(f.name),f.id", "files_folder_name"], ["f.created_at,f.id", "files_folder_date"], ["f.size,f.id", "files_folder_size"], ["f.mime,lower(f.name),f.id", "files_folder_kind"]]) {
    const plan = await all<{ detail: string }>(`EXPLAIN QUERY PLAN SELECT f.id FROM files f WHERE f.page_id=? AND f.in_folder=1 AND f.deleted_at IS NULL ORDER BY ${order} LIMIT 100`, "x").catch(() => null);
    // SQLite only; PostgreSQL has the same indexes.
    if (plan && !process.env.FLOWPLAN_DATABASE_URL) {
      assert.ok(plan.some((p) => p.detail.includes(index)), `${order}: ${plan.map((p) => p.detail)}`);
      assert.ok(!plan.some((p) => p.detail.includes("TEMP B-TREE")), order);
    }
  }
});

test("moving needs the edit right in both folders, keeps the address and lets the target decide who reads", async () => {
  const from = await page("Quelle"),
    secret = await page("Vertraulich", { spaceId: privateSpace });
  const file = await upload(owner, from, "vertrag.txt");
  await upload(owner, secret, "vertrag.txt", "another one");
  assert.equal(await readable(viewer, file.id), true);
  // The editor may edit the source only, the viewer neither.
  await assert.rejects(move(editor, [file.id], secret), /nicht gefunden|Berechtigung/);
  await assert.rejects(move(viewer, [file.id], from), /Berechtigung/);
  const question = await check(owner, [file.id], secret);
  assert.deepEqual(question.renamed, [{ id: file.id, from: "vertrag.txt", to: "vertrag (2).txt" }]);
  assert.equal(question.lose, 2);
  assert.equal(question.gain, 0);
  assert.equal((await one<{ page_id: string }>("SELECT page_id FROM files WHERE id=?", file.id))!.page_id, from, "the question moves nothing");
  const moved = await move(owner, [file.id], secret);
  assert.deepEqual(moved.files, [{ id: file.id, name: "vertrag (2).txt", url: `/api/files/${file.id}` }]);
  assert.equal(await readable(owner, file.id), true);
  assert.equal(await readable(viewer, file.id), false);
  assert.equal(await readable(editor, file.id), false);
  // A file the editor cannot see is missing for them, whatever they name.
  await assert.rejects(move(editor, [file.id], from), /fehlt/);
  await assert.rejects(command(editor, { action: "file.copy", fileIds: [file.id], targetId: from }), /fehlt|Berechtigung/);
  assert.deepEqual(await names(owner, from), []);
});

test("all or none, only files of folders, only within the workspace, never into a locked folder or a document", async () => {
  const from = await page("A"),
    to = await page("B"),
    doc = await page("Text", { kind: "document" }),
    foreign = await page("Fremd", { spaceId: otherSpace, workspaceId: otherWid });
  const file = await upload(owner, from, "eins.txt");
  const inDoc = await upload(owner, doc, "bild.txt");
  await assert.rejects(move(owner, [file.id, inDoc.id], to), /Nur Dateien aus Ordnern/);
  assert.deepEqual(await names(owner, from), ["eins.txt"]);
  await assert.rejects(move(owner, [file.id], doc), /nur in Ordner/);
  await assert.rejects(move(owner, [file.id], foreign), /innerhalb des Arbeitsbereichs/);
  await run("UPDATE pages SET locked=1 WHERE id=?", to);
  await assert.rejects(move(owner, [file.id], to), /schreibgeschützt/);
  assert.equal((await listFolder(owner, to)).blocked, "locked");
  await run("UPDATE pages SET locked=0 WHERE id=?", to);
  await run("UPDATE pages SET locked=1 WHERE id=?", from);
  await assert.rejects(move(owner, [file.id], to), /schreibgeschützt/);
  await run("UPDATE pages SET locked=0 WHERE id=?", from);
  // Moved within the same folder: nothing happens.
  assert.deepEqual((await move(owner, [file.id], from)).files, []);
});

test("a document that shows a moved file goes on showing it to its readers; an address written by hand opens nothing", async () => {
  const from = await page("Bilder"),
    secret = await page("Intern", { spaceId: privateSpace }),
    shows = await page("Bericht", { kind: "document" }),
    byHand = await page("Abschrift", { kind: "document" });
  const file = await upload(owner, from, "plan.txt");
  await command(owner, { action: "media.toPage", fileId: file.id, pageId: shows });
  await setHtml(byHand, `<p><a href="/api/files/${file.id}">plan</a></p>`);
  const question = await check(owner, [file.id], secret);
  assert.deepEqual(question.keeps.map((p) => p.id), [shows]);
  assert.deepEqual(question.loses.map((p) => p.id), [byHand]);
  await move(owner, [file.id], secret);
  assert.equal(await readable(viewer, file.id), true, "shown in Bericht");
  await setHtml(shows, "<p>weg</p>");
  assert.equal(await readable(viewer, file.id), false, "no longer shown anywhere the viewer reads");
});

test("the question before a move names no page the person may not read", async () => {
  const from = await page("Offen"),
    to = await page("Ziel"),
    secret = await page("Streng geheim", { spaceId: privateSpace, kind: "document" });
  const file = await upload(editor, from, "plan.txt");
  await command(owner, { action: "media.toPage", fileId: file.id, pageId: secret });
  const question = await check(editor, [file.id], to);
  assert.deepEqual([question.keeps, question.keepsHidden], [[], 1]);
});

test("a copy is a file of its own, also from a document", async () => {
  const doc = await page("Anhang", { kind: "document" }),
    to = await page("Kopien");
  const original = await upload(owner, doc, "liste.txt", "the bytes");
  const { files } = (await command(editor, { action: "file.copy", fileIds: [original.id], targetId: to })) as { files: { id: string; from: string }[] };
  assert.notEqual(files[0].id, original.id);
  assert.equal(files[0].from, original.id);
  assert.equal(readFileSync(join(uploads, files[0].id), "utf8"), "the bytes");
  await assert.rejects(command(viewer, { action: "file.copy", fileIds: [original.id], targetId: to }), /Berechtigung/);
  assert.deepEqual(await names(owner, to), ["liste.txt"]);
});

test("a file as a record in a database (#2099): it stays in its folder, the record's readers see it, nobody else", async () => {
  const folder = await page("Privatablage", { spaceId: privateSpace });
  const scan = await upload(owner, folder, "Beleg Mai.txt");
  const db = await page("Belege", { kind: "database" });
  const toRecord = (as: Identity) => command(as, { action: "media.toRecord", fileId: scan.id, pageId: db, createFileField: true }) as Promise<{ id: string; record: { rowId: string; fileField: string } }>;
  // Not a file the person cannot read, not into a database they may not change.
  await assert.rejects(toRecord(editor), /nicht gefunden|Berechtigung|fehlt/);
  const open = await page("Für alle");
  const read = await upload(owner, open, "gelesen.txt");
  await assert.rejects(command(viewer, { action: "media.toRecord", fileId: read.id, pageId: db, createFileField: true }), /Berechtigung/);
  assert.equal(await readable(viewer, scan.id), false);

  const made = await toRecord(owner);
  assert.equal(made.id, scan.id);
  const cells = JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", made.record.rowId))!.cells);
  assert.deepEqual(cells[made.record.fileField], [`/api/files/${scan.id}`]);
  // One file, still the folder's.
  assert.deepEqual(await all("SELECT id,page_id,in_folder FROM files WHERE name='Beleg Mai.txt'"), [{ id: scan.id, page_id: folder, in_folder: 1 }]);
  assert.deepEqual(await names(owner, folder), ["Beleg Mai.txt"]);
  // Through the record the database's readers see it, the folder they don't.
  assert.equal(await readable(viewer, scan.id), true);
  await assert.rejects(listFolder(viewer, folder), /nicht gefunden|Berechtigung/);
  assert.equal(await readable(stranger, scan.id), false);
  // Taken out of the record, the file is the folder's alone again.
  const { version } = (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", made.record.rowId))!;
  await command(owner, { action: "row.update", pageId: db, rowId: made.record.rowId, version, cells: { [made.record.fileField]: [] } });
  assert.equal(await readable(viewer, scan.id), false);
});

test("rename: a taken name is refused, another folder's name is fine", async () => {
  const folder = await page("Namen");
  const a = await upload(owner, folder, "a.txt");
  await upload(owner, folder, "b.txt");
  await assert.rejects(command(editor, { action: "file.rename", fileId: a.id, name: "B" }), /schon eine Datei/);
  await command(editor, { action: "file.rename", fileId: a.id, name: "c" });
  assert.deepEqual(await names(owner, folder), ["b.txt", "c.txt"]);
  await assert.rejects(command(viewer, { action: "file.rename", fileId: a.id, name: "d" }), /./);
  assert.equal(await transaction(async () => await nameInFolder(folder, "c.txt", a.id)), "c.txt", "its own name is free for itself");
});

test("nothing cleans a folder's files up: not unused, not reused, not merged away", async () => {
  const folder = await page("Archiv"),
    second = await page("Archiv 2"),
    doc = await page("Kopie im Text", { kind: "document" });
  const kept = await upload(owner, folder, "gleich.txt", "the same bytes");
  const inDoc = await upload(owner, doc, "gleich.txt", "the same bytes");
  assert.notEqual(inDoc.id, kept.id, "an upload elsewhere is no reuse of the folder's file");
  while (await hashPendingFiles(50)) {}
  const library = await mediaLibrary(owner, wid, { usage: "unused" });
  assert.ok(!library.items.some((f) => f.id === kept.id));
  await command(owner, { action: "files.deleteUnused", workspaceId: wid });
  assert.deepEqual(await names(owner, folder), ["gleich.txt"]);
  await assert.rejects(command(owner, { action: "file.delete", fileIds: [kept.id], unusedOnly: true }), /./);
  await command(owner, { action: "file.restore", fileId: inDoc.id }).catch(() => null);
  const group = (await duplicateGroups(owner, wid)).exact.find((g) => g.files.some((f) => f.id === kept.id))!;
  assert.equal(group.keepId, kept.id);
  await assert.rejects(command(owner, { action: "files.merge", fileIds: [kept.id, inDoc.id], keepId: inDoc.id }), /in einem Ordner/);
  const twin = await upload(owner, second, "gleich.txt", "the same bytes");
  while (await hashPendingFiles(50)) {}
  assert.equal((await duplicateGroups(owner, wid)).exact.find((g) => g.files.some((f) => f.id === kept.id))!.blocked, "folders");
  await assert.rejects(command(owner, { action: "files.merge", fileIds: [kept.id, twin.id] }), /bleiben dort/);
  await command(owner, { action: "files.merge", fileIds: [kept.id, inDoc.id] });
  assert.deepEqual(await names(owner, folder), ["gleich.txt"]);
  const item = (await mediaLibrary(owner, wid, { query: "gleich" })).items.find((f) => f.id === kept.id)!;
  assert.deepEqual([item.folder, item.pageTitle], [true, "Archiv"]);
});

test("delete and restore a file; deleting the folder keeps files that are shown elsewhere", async () => {
  const folder = await page("Weg damit"),
    doc = await page("Bleibt", { kind: "document" });
  const shown = await upload(owner, folder, "gezeigt.txt"),
    alone = await upload(owner, folder, "allein.txt");
  await command(editor, { action: "file.delete", fileIds: [alone.id] });
  assert.deepEqual(await names(owner, folder), ["gezeigt.txt"]);
  await upload(owner, folder, "allein.txt", "a new one");
  await command(editor, { action: "file.restore", fileId: alone.id });
  assert.deepEqual(await names(owner, folder), ["allein (2).txt", "allein.txt", "gezeigt.txt"]);
  await command(owner, { action: "media.toPage", fileId: shown.id, pageId: doc });
  await command(owner, { action: "page.delete", pageId: folder });
  assert.equal(await readable(viewer, alone.id), false, "in the trash with its folder");
  await command(owner, { action: "page.restore", pageId: folder });
  assert.equal((await names(owner, folder)).length, 3);
  await command(owner, { action: "page.delete", pageId: folder });
  await command(owner, { action: "page.purge", pageId: folder });
  assert.equal(existsSync(join(uploads, alone.id)), false);
  assert.equal(existsSync(join(uploads, shown.id)), true);
  const row = (await one<{ page_id: string; in_folder: number }>("SELECT page_id,in_folder FROM files WHERE id=?", shown.id))!;
  assert.deepEqual([row.page_id, Number(row.in_folder)], [doc, 0]);
  assert.equal(await readable(viewer, shown.id), true);
});

test("duplicating a folder copies its files and the folders below", async () => {
  const folder = await page("Vorlagen"),
    sub = await page("Unter", { parentId: folder });
  const file = await upload(owner, folder, "brief.txt");
  await upload(owner, sub, "tief.txt");
  const copy = (await command(owner, { action: "page.duplicate", pageId: folder })) as { id: string };
  const listing = await listFolder(owner, copy.id);
  assert.deepEqual(listing.files.map((f) => f.name), ["brief.txt"]);
  assert.notEqual(listing.files[0].id, file.id);
  assert.equal(listing.pages[0].files, 1);
});

test("a shared folder is read-only, shows no names of people and opens only its own files", async () => {
  const folder = await page("Öffentlich"),
    other = await page("Nicht öffentlich");
  const file = await upload(owner, folder, "flyer.txt");
  const secret = await upload(owner, other, "intern.txt");
  const { token } = (await command(owner, { action: "share.create", pageId: folder, role: "editor", name: "Gäste" })) as { token: string };
  const shared = await publicPage(token);
  assert.notEqual(shared.role, "editor");
  const listing = await publicFolder(token, shared.page, publicFolderState());
  assert.deepEqual(listing.files.map((f) => f.name), ["flyer.txt"]);
  assert.ok(!JSON.stringify(listing).includes("Owner"));
  assert.equal(listing.files[0].url, `/api/share/${token}/files/${file.id}`);
  assert.ok(await publicFile(token, file.id));
  await assert.rejects(publicFile(token, secret.id), /./);
  assert.equal((await check(owner, [secret.id], folder)).public, true);
  await move(owner, [file.id], other);
  await assert.rejects(publicFile(token, file.id), /./, "moved away: no longer behind the link");
});

test("the public view's state in the address", () => {
  assert.deepEqual(publicFolderState({ sort: "person", dir: "x", view: "tiles", part: "-3" }), { sort: "name", dir: "asc", view: "tiles", part: 1 });
  assert.equal(publicFolderQuery(publicFolderState({ sort: "size", part: "4" }), { part: 1 }), "?sort=size");
});

test("exports list the files, names are escaped", async () => {
  const folder = await page("Export");
  await run("UPDATE files SET name='<b>&.txt' WHERE id=?", (await upload(owner, folder, "x.txt")).id);
  const html = await folderExportHtml(folder, "leer");
  assert.match(html, /&lt;b&gt;&amp;\.txt/);
  assert.ok(!html.includes("<b>"));
});

test("templates decline folders; switched off, a folder stays readable and takes nothing new", async () => {
  const folder = await page("Aus");
  const file = await upload(owner, folder, "da.txt");
  const target = await page("Ziel aus");
  await assert.rejects(command(owner, { action: "template.save", pageId: folder, name: "x" }), /Ordner lassen sich nicht als Vorlage/);
  await setWorkspaceModules(owner, { workspaceId: wid, turnOff: ["folders"] });
  const listing = await listFolder(owner, folder);
  assert.deepEqual([listing.files.length, listing.blocked], [1, "off"]);
  await assert.rejects(upload(owner, folder, "neu.txt"), /ausgeschaltet/);
  await assert.rejects(move(owner, [file.id], target), /ausgeschaltet/);
  await assert.rejects(page("Neu"), /ausgeschaltet/);
  await setWorkspaceModules(owner, { workspaceId: wid, turnOn: ["folders"] });
});

test("the search finds a file by name in its new folder", async () => {
  // What the tests before left to index: a search itself takes only part of a
  // large backlog, for as long as its time lasts.
  await drainSearchIndex();
  const from = await page("Suche A"),
    to = await page("Suche B");
  const file = await upload(owner, from, "Zwetschgenkuchen.txt");
  await move(owner, [file.id], to);
  const hits = async (as: Identity) => (await searchWorkspace(as, wid, "Zwetschgenkuchen", { kind: "file" })) as { id: string; title: string }[];
  assert.deepEqual((await hits(viewer)).map((h) => h.id), [to]);
  const secret = await page("Suche C", { spaceId: privateSpace });
  await move(owner, [file.id], secret);
  assert.deepEqual(await hits(viewer), []);
  assert.equal((await hits(owner)).length, 1);
});

test("MCP: list, move and copy", async () => {
  const from = await page("MCP A"),
    to = await page("MCP B");
  const file = await upload(owner, from, "eins.txt");
  const tool = (name: string) => fileTools.find((t) => t.name === name)!;
  assert.equal(tool("list_folder").write, false);
  const listing = (await tool("list_folder").run(editor, { pageId: from } as never)) as FolderListing;
  assert.deepEqual(listing.files.map((f) => f.id), [file.id]);
  await tool("copy_files").run(editor, { fileIds: [file.id], targetId: to } as never);
  await tool("move_files").run(editor, { fileIds: [file.id], targetId: to } as never);
  assert.deepEqual(await names(viewer, to), ["eins (2).txt", "eins.txt"]);
  await assert.rejects((async () => await tool("move_files").run(viewer, { fileIds: [file.id], targetId: from } as never))(), /Berechtigung/);
});

test("the content archive brings folders back with their files", async () => {
  const { exportArchive, importArchive } = await import("../lib/archive");
  const source = await createWorkspace(owner.id, "Quelle"),
    destination = await createWorkspace(owner.id, "Ziel");
  const space = (await bootstrap(owner, source)).spaces[0].id;
  const folder = await page("Akten", { workspaceId: source, spaceId: space });
  const file = await upload(owner, folder, "akte.txt", "archived");
  await run("UPDATE files SET created_at='2024-05-06 07:08:09' WHERE id=?", file.id);
  await importArchive(owner, destination, await exportArchive(owner, source));
  const copy = (await one<{ id: string }>("SELECT id FROM pages WHERE workspace_id=? AND kind='folder'", destination))!;
  const { files } = await listFolder(owner, copy.id);
  assert.deepEqual(files.map((f) => [f.name, f.createdAt]), [["akte.txt", "2024-05-06 07:08:09"]]);
  assert.notEqual(files[0].id, file.id);
  assert.equal(readFileSync(join(uploads, files[0].id), "utf8"), "archived");
});

test("the Markdown ZIP carries the folder's files", async () => {
  const { exportMarkdown, readMarkdownExport } = await import("../lib/markdown-export");
  const folder = await page("Zip");
  await upload(owner, folder, "inhalt.txt", "in the zip");
  const out = (await exportMarkdown(owner, { pageId: folder, format: "zip", includeSubpages: true })) as { bytes: Buffer };
  const entries = await readMarkdownExport(out.bytes);
  const found = [...entries].find(([name]) => name.endsWith("inhalt.txt"));
  assert.ok(found, [...entries.keys()].join(", "));
  assert.equal(found[1].toString("utf8"), "in the zip");
});
