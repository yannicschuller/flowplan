// Pages of every kind into a database, and files dropped on a database view
// (#905): a file page's file goes into a Files property (chosen, the only
// one, or a new one), a whiteboard becomes a record's sub-page, a database
// is refused; dropped files become records with the default template
// (lib/page-to-record.ts, lib/file-records.ts, lib/upload-request.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Field, Identity } from "../lib/types";

const dir = mkdtempSync(join(tmpdir(), "flowplan-to-record-"));
process.env.FLOWPLAN_DATA_DIR = dir;
process.env.FLOWPLAN_OCR = "0";
const { id, one, run } = await import("../lib/db");
const { command, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { withContentLocale } = await import("../lib/content-locale");
const F = await import("../lib/file-pages");
const { pageToRecordPlan, soleFileId } = await import("../lib/page-to-record");
const { acceptUpload, checkUploadFields } = await import("../lib/upload-request");
const { uploadPath } = await import("../lib/storage");
const { htmlState } = await import("../lib/document-server");

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as unknown as Identity;
}
const en = <T>(fn: () => Promise<T>) => withContentLocale("en", fn);
const anna = await person("anna"),
  ben = await person("ben");
const wid = await createWorkspace(anna.id, "Kinds");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "viewer");
const sid = (await bootstrap(anna, wid)).spaces[0].id;
const act = async (user: Identity, b: Record<string, unknown>) => (await command(user, { workspaceId: wid, ...b })) as Record<string, unknown>;
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const status = (code: number, text?: RegExp) => (e: { status: number; message: string }) => e.status === code && (!text || text.test(e.message));
const database = async (title: string, files: string[] = []) => {
  const db = String((await act(anna, { action: "page.create", spaceId: sid, title, kind: "database", databaseKind: "empty" })).id);
  const fields: Field[] = [{ id: "title", name: "Name", type: "text" }, ...files.map((name, i) => ({ id: `files${i}`, name, type: "files" as const }))];
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(fields), db);
  return db;
};
const fieldsOf = async (db: string) => JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", db))!.fields) as Field[];
const cellsOf = async (rid: string) => JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rid))!.cells) as Record<string, unknown>;
const filePage = async (name = "Holiday photo.png") => {
  const place = await F.filePagePlace(anna, { spaceId: sid });
  const fileId = id();
  const made = await F.createFilePage(anna, place, { id: fileId, name, mime: "image/png", content: png });
  return { pageId: made.pageId, fileId };
};
const deleted = async (pageId: string) => !!(await one<{ deleted_at: string | null }>("SELECT deleted_at FROM pages WHERE id=?", pageId))!.deleted_at;

test("a file page is told apart from a document: its file block and empty lines only", async () => {
  const { pageId, fileId } = await filePage();
  const html = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html;
  assert.equal(soleFileId(html), fileId);
  assert.equal(soleFileId(`${html}<p>A caption</p>`), null);
  assert.equal(soleFileId(`<p>Text</p>`), null);
  const pdf = F.filePageHtml({ url: `/api/files/${fileId}`, name: "a.pdf", mime: "application/pdf" });
  assert.equal(soleFileId(pdf), fileId);
  const zip = F.filePageHtml({ url: `/api/files/${fileId}`, name: "a.zip", mime: "application/zip" });
  assert.equal(soleFileId(zip), fileId);
  const plan = await pageToRecordPlan(anna, pageId);
  assert.equal(plan.mode, "file");
  assert.equal(plan.file?.name, "Holiday photo.png");
});

test("a file page goes into the only Files property: same file, now the database's; links, comments and favourites follow", async () => {
  const db = await database("Photos", ["Pictures"]);
  const { pageId, fileId } = await filePage();
  await run("UPDATE pages SET icon=? WHERE id=?", "🏖️", pageId);
  const other = String((await act(anna, { action: "page.create", spaceId: sid, title: "Index", kind: "document" })).id);
  const link = `<p>See <a href="/#page=${pageId}">the photo</a>.</p>`;
  await run("UPDATE documents SET html=?,state=? WHERE page_id=?", link, htmlState(link), other);
  await act(anna, { action: "comment.create", pageId, body: "Nice light" });
  await run("INSERT INTO favorites(user_id,page_id) VALUES(?,?)", anna.id, pageId);
  await run("INSERT INTO grants(resource_id,user_id,role) VALUES(?,?,?)", pageId, ben.id, "editor");
  const plan = await pageToRecordPlan(anna, pageId);
  const target = plan.databases.find((d) => d.id === db) as unknown as { fileFields: { id: string }[]; canAddFileField: boolean };
  assert.deepEqual(target.fileFields.map((f) => f.id), ["files0"]);
  assert.equal(target.canAddFileField, true);

  const moved = await act(anna, { action: "page.toRecord", pageId, databaseId: db });
  const rid = String(moved.rowId);
  const cells = await cellsOf(rid);
  assert.equal(cells.title, "Holiday photo");
  assert.deepEqual(cells.files0, [`/api/files/${fileId}`]);
  assert.equal((await one<{ icon: string }>("SELECT icon FROM rows WHERE id=?", rid))!.icon, "🏖️");
  // The same file and bytes, owned by the database now.
  assert.equal((await one<{ page_id: string }>("SELECT page_id FROM files WHERE id=?", fileId))!.page_id, db);
  assert.ok(existsSync(uploadPath(fileId)));
  // The record's text shows the same picture too (#930, tests/file-page-record-document.test.ts).
  assert.match(String((await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", rid))?.html ?? ""), new RegExp(`<img[^>]+src="/api/files/${fileId}"`));
  assert.equal((await one<{ row_id: string }>("SELECT row_id FROM comments WHERE body='Nice light'"))!.row_id, rid);
  assert.ok(await one("SELECT 1 FROM row_favorites WHERE user_id=? AND row_id=?", anna.id, rid));
  assert.match(String((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", other))!.html), new RegExp(`href="/#page=${db}&amp;row=${rid}"`));
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) n FROM grants WHERE resource_id=?", pageId))!.n, 0);
  assert.ok(await deleted(pageId));
});

test("without a Files property the move asks for one; createFileField adds it, with the right to change properties", async () => {
  const db = await database("Scans");
  const { pageId, fileId } = await filePage("Receipt.png");
  const plan = await pageToRecordPlan(anna, pageId);
  const target = plan.databases.find((d) => d.id === db) as unknown as { fileFields: unknown[]; canAddFileField: boolean };
  assert.deepEqual(target.fileFields, []);
  assert.equal(target.canAddFileField, true);
  await assert.rejects(en(() => act(anna, { action: "page.toRecord", pageId, databaseId: db })), status(409));
  assert.equal(await deleted(pageId), false);
  // A full database cannot take another property: explained, nothing moved.
  const full: Field[] = [{ id: "title", name: "Name", type: "text" }, ...Array.from({ length: 79 }, (_, i) => ({ id: `t${i}`, name: `T${i}`, type: "text" as const }))];
  const crowded = await database("Crowded");
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(full), crowded);
  assert.equal(((await pageToRecordPlan(anna, pageId)).databases.find((d) => d.id === crowded) as unknown as { canAddFileField: boolean }).canAddFileField, false);
  await assert.rejects(act(anna, { action: "page.toRecord", pageId, databaseId: crowded, createFileField: true }), status(403));
  assert.equal(await deleted(pageId), false);

  const moved = await en(() => act(anna, { action: "page.toRecord", pageId, databaseId: db, createFileField: true }));
  const added = (await fieldsOf(db)).find((f) => f.type === "files")!;
  assert.equal(added.name, "Files");
  assert.deepEqual((await cellsOf(String(moved.rowId)))[added.id], [`/api/files/${fileId}`]);
});

test("with several Files properties the person chooses; an unknown or other property is refused", async () => {
  const db = await database("Library", ["Covers", "Attachments"]);
  const { pageId, fileId } = await filePage("Manual.png");
  await assert.rejects(act(anna, { action: "page.toRecord", pageId, databaseId: db }), status(400, /Wähle/));
  await assert.rejects(act(anna, { action: "page.toRecord", pageId, databaseId: db, fileField: "title" }), status(400));
  const moved = await act(anna, { action: "page.toRecord", pageId, databaseId: db, fileField: "files1" });
  const cells = await cellsOf(String(moved.rowId));
  assert.deepEqual(cells.files1, [`/api/files/${fileId}`]);
  assert.equal(cells.files0, undefined);
});

test("rights: only who may edit the page and write the database moves it", async () => {
  const db = await database("Shared", ["Files"]);
  const { pageId } = await filePage("Plan.png");
  await assert.rejects(act(ben, { action: "page.toRecord", pageId, databaseId: db }));
  // Ben may edit the page, but not write the database.
  await run("INSERT INTO grants(resource_id,user_id,role) VALUES(?,?,?)", pageId, ben.id, "editor");
  await assert.rejects(act(ben, { action: "page.toRecord", pageId, databaseId: db }));
  assert.equal(await deleted(pageId), false);
});

test("a whiteboard becomes a sub-page of a new record with its title and icon; its sharing ends", async () => {
  const db = await database("Projects");
  const other = String((await act(anna, { action: "space.create", name: "Elsewhere" })).id);
  const board = String((await act(anna, { action: "page.create", spaceId: other, title: "Roadmap", kind: "whiteboard" })).id);
  const below = String((await act(anna, { action: "page.create", spaceId: other, parentId: board, title: "Notes", kind: "document" })).id);
  await run("INSERT INTO grants(resource_id,user_id,role) VALUES(?,?,?)", board, ben.id, "commenter");
  await run("INSERT INTO favorites(user_id,page_id) VALUES(?,?)", anna.id, board);
  const plan = await pageToRecordPlan(anna, board);
  assert.equal(plan.mode, "subpage");
  const moved = await act(anna, { action: "page.toRecord", pageId: board, databaseId: db });
  const rid = String(moved.rowId);
  assert.equal(moved.pageId, board);
  assert.equal((await cellsOf(rid)).title, "Roadmap");
  assert.equal((await one<{ icon: string }>("SELECT icon FROM rows WHERE id=?", rid))!.icon, "whiteboard");
  const now = (await one<{ parent_id: string; parent_row_id: string; space_id: string; deleted_at: string | null; kind: string }>(
    "SELECT parent_id,parent_row_id,space_id,deleted_at,kind FROM pages WHERE id=?",
    board,
  ))!;
  assert.deepEqual(now, { parent_id: db, parent_row_id: rid, space_id: sid, deleted_at: null, kind: "whiteboard" });
  // Its own sub-page comes along into the database's space and keeps what was shared.
  assert.equal((await one<{ space_id: string; parent_id: string }>("SELECT space_id,parent_id FROM pages WHERE id=?", below))!.space_id, sid);
  assert.equal((await one<{ role: string }>("SELECT role FROM grants WHERE resource_id=? AND user_id=?", below, ben.id))?.role, "commenter");
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) n FROM grants WHERE resource_id=?", board))!.n, 0);
  // The page is still a page: its favourite stays.
  assert.ok(await one("SELECT 1 FROM favorites WHERE user_id=? AND page_id=?", anna.id, board));
});

test("databases, journal days and synced blocks are refused with a clear message", async () => {
  const db = await database("Target");
  const source = await database("Source");
  await assert.rejects(en(() => act(anna, { action: "page.toRecord", pageId: source, databaseId: db })), status(400, /Datenbank lässt sich nicht in eine Datenbank/));
  assert.equal(await deleted(source), false);
});

// ---- Files dropped on a database view: POST /api/upload, purpose "record" ----

const fields = (map: Record<string, string>) => ({ get: (k: string) => map[k], has: (k: string) => k in map });
const temp = (bytes: Buffer) => {
  mkdirSync(join(dir, "uploads"), { recursive: true });
  const path = join(dir, "uploads", `incoming-${randomUUID()}`);
  writeFileSync(path, bytes);
  return path;
};
const dropped = (user: Identity, db: string, name: string, extra: Record<string, string> = {}) => {
  const path = temp(png);
  return acceptUpload(user, fields({ purpose: "record", pageId: db, ...extra }), { name, type: "image/png", path, size: png.length, head: png.subarray(0, 64) }) as Promise<{
    id: string;
    url: string;
    record: { pageId: string; rowId: string; fileField: string };
  }>;
};

test("dropped files become records: the name without extension, the file in the Files property, the default template", async () => {
  const db = await database("Gallery", ["Image"]);
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify([...(await fieldsOf(db)), { id: "status", name: "Status", type: "select", options: ["New", "Done"] }]), db);
  const source = String((await act(anna, { action: "row.create", pageId: db, templateId: null, cells: { title: "Template", status: "New" } })).id);
  const template = String((await act(anna, { action: "row.template.save", pageId: db, rowId: source, name: "Fresh" })).id);
  await act(anna, { action: "row.template.default", pageId: db, templateId: template, enabled: true });
  const one1 = await dropped(anna, db, "Beach at dusk.png");
  const two = await dropped(anna, db, "Harbour.jpeg.png");
  for (const [made, title] of [[one1, "Beach at dusk"], [two, "Harbour.jpeg"]] as const) {
    const cells = await cellsOf(made.record.rowId);
    assert.equal(cells.title, title);
    assert.deepEqual(cells.files0, [made.url]);
    assert.equal(cells.status, "New");
    assert.equal((await one<{ page_id: string }>("SELECT page_id FROM files WHERE id=?", made.id))!.page_id, db);
    assert.equal(made.record.fileField, "files0");
  }
});

test("dropped files without a Files property: refused before the file, or one property made once for all", async () => {
  const db = await database("Inbox");
  await assert.rejects(checkUploadFields(anna, fields({ purpose: "record", pageId: db })), status(409));
  const first = await en(() => dropped(anna, db, "a.png", { createFileField: "1" }));
  const second = await en(() => dropped(anna, db, "b.png", { createFileField: "1" }));
  assert.equal((await fieldsOf(db)).filter((f) => f.type === "files").length, 1);
  assert.equal(first.record.fileField, second.record.fileField);
  // Several Files properties: the drop names one.
  const two = await database("Two", ["A", "B"]);
  await assert.rejects(checkUploadFields(anna, fields({ purpose: "record", pageId: two })), status(400));
  assert.equal((await dropped(anna, two, "c.png", { fileField: "files1" })).record.fileField, "files1");
});

test("dropped files: rights are those of creating records; a refused record leaves no file", async () => {
  const db = await database("Closed", ["Files"]);
  await assert.rejects(checkUploadFields(ben, fields({ purpose: "record", pageId: db })), status(403));
  await assert.rejects(dropped(ben, db, "x.png"), status(403));
  // Not a database.
  const doc = String((await act(anna, { action: "page.create", spaceId: sid, title: "Doc", kind: "document" })).id);
  await assert.rejects(dropped(anna, doc, "x.png"), status(400));
  // The record is refused inside the transaction (a title only owners may
  // write, Cleo is an editor): no file stays behind.
  const cleo = await person("cleo");
  await run("INSERT INTO members VALUES(?,?,?)", wid, cleo.id, "editor");
  const files = async () => (await one<{ n: number }>("SELECT COUNT(*) n FROM files WHERE page_id=?", db))!.n;
  const before = await files();
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify([{ id: "title", name: "Name", type: "text", access: { write: "owners" } }, { id: "files0", name: "Files", type: "files" }]), db);
  await assert.rejects(dropped(cleo, db, "y.png"), status(403));
  assert.equal(await files(), before);
});

test("versions that hold only their text move along; those of a database stay behind", async () => {
  const db = await database("Notes");
  const pageId = String((await act(anna, { action: "page.create", spaceId: sid, title: "Minutes", kind: "document" })).id);
  const add = (state: Uint8Array | null, html: string | null) => run("INSERT INTO snapshots(id,page_id,state,html,title,created_by) VALUES(?,?,?,?,?,?)", id(), pageId, state, html, "Minutes", anna.id);
  await add(htmlState("<p>first</p>"), "<p>first</p>");
  await add(null, "<p>second</p>");
  await add(null, null);
  const moved = await act(anna, { action: "page.toRecord", pageId, databaseId: db });
  const { all } = await import("../lib/db");
  const kept = await all<{ html: string; state: Uint8Array }>("SELECT html,state FROM row_snapshots WHERE row_id=? ORDER BY html", String(moved.rowId));
  assert.deepEqual(kept.map((v) => v.html), ["<p>first</p>", "<p>second</p>"]);
  assert.ok(kept.every((v) => v.state.length > 0));
});
