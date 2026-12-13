// Several selected pages into a database at once (#926): one plan for the
// confirmation (pages.toRecordsPlan) and one conversion (pages.toRecords)
// that checks every page like page.toRecord, skips and reports the pages
// that cannot go (rights, locked, kind, a file without a Files property)
// and converts the others in the same transaction; and the bulk move of a
// selection dropped beside a page (pages.bulk with targetId and placement).
import { test } from "node:test";
import { z } from "zod";
import { createdResult } from "./helpers/created-result";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity, Row } from "../modules/shared/types";

const dir = mkdtempSync(join(tmpdir(), "flowplan-to-records-"));
process.env.FLOWPLAN_DATA_DIR = dir;
process.env.FLOWPLAN_OCR = "0";
const { id, one, run } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const F = await import("../modules/databases/file-pages");

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const anna = await person("anna"),
  ben = await person("ben");
const wid = await createWorkspace(anna.id, "Bulk records");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "viewer");
const sid = (await bootstrap(anna, wid)).spaces[0].id;
function assertReply<S extends z.ZodObject>(result: Awaited<ReturnType<typeof command>>, schema: S): asserts result is z.input<S> {
  schema.parse(result);
}
const act = async <Input extends { action: string }>(user: Identity, b: Input) => command(user, { workspaceId: wid, ...b });
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const status = (code: number, text?: RegExp) => (e: { status: number; message: string }) => e.status === code && (!text || text.test(e.message));
const database = async (title: string, files: string[] = []) => {
  const db = createdResult(await act(anna, { action: "page.create", spaceId: sid, title, kind: "database", databaseKind: "empty" })).id;
  const fields: Field[] = [{ id: "title", name: "Name", type: "text" }, ...files.map((name, i) => ({ id: `files${i}`, name, type: "files" as const }))];
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(fields), db);
  return db;
};
const page = async (title: string, kind = "document", parentId?: string) =>
  createdResult(await act(anna, { action: "page.create", spaceId: sid, title, kind, ...(!!parentId && { parentId }) })).id;
const filePage = async (name: string) => {
  const place = await F.filePagePlace(anna, { spaceId: sid });
  const fileId = id();
  const made = await F.createFilePage(anna, place, { id: fileId, name, mime: "image/png", content: png });
  return { pageId: made.pageId, fileId };
};
const cellsOf = async (rid: string): Promise<Row["cells"]> => JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rid))!.cells);
const state = async (pageId: string) =>
  (await one<{ deleted_at: string | null; parent_id: string | null; parent_row_id: string | null }>("SELECT deleted_at,parent_id,parent_row_id FROM pages WHERE id=?", pageId))!;
const planSchema = z.object({
  pages: z.array(z.object({ id: z.string(), title: z.string(), mode: z.string(), subpages: z.number(), grants: z.number(), published: z.boolean() })),
  refused: z.array(z.object({ id: z.string(), title: z.string().nullable(), status: z.number(), reason: z.string() })),
  databases: z.array(z.object({ id: z.string(), fileFields: z.array(z.object({ id: z.string() })).optional() })),
});
const movedSchema = z.object({
  id: z.string(),
  records: z.array(z.object({ pageId: z.string(), rowId: z.string(), mode: z.string() })),
  skipped: z.array(z.object({ pageId: z.string(), status: z.number(), reason: z.string() })),
});

test("mixed kinds: one plan sums up every page and names the ones that cannot go; the move converts the rest", async () => {
  const db = await database("Library", ["Attachments"]);
  const doc = await page("Meeting notes");
  const below = await page("Agenda", "document", doc);
  await run("INSERT INTO grants(resource_id,user_id,role) VALUES(?,?,?)", doc, ben.id, "commenter");
  const { pageId: file, fileId } = await filePage("Scan.png");
  const board = await page("Roadmap", "whiteboard");
  await run("UPDATE pages SET public_token=? WHERE id=?", id(), board);
  const locked = await page("Frozen");
  await run("UPDATE pages SET locked=1 WHERE id=?", locked);
  const other = await database("Another database");
  const ids = [doc, file, board, locked, other];

  const plan = await act(anna, { action: "pages.toRecordsPlan", pageIds: ids });
  assertReply(plan, planSchema);
  assert.deepEqual(
    plan.pages.map((p) => [p.title, p.mode]),
    [
      ["Meeting notes", "document"],
      ["Scan", "file"],
      ["Roadmap", "subpage"],
    ],
  );
  assert.equal(plan.pages[0].subpages, 1);
  assert.equal(plan.pages[0].grants, 1);
  assert.equal(plan.pages[2].published, true);
  assert.deepEqual(
    plan.refused.map((r) => [r.title, r.status]),
    [
      ["Frozen", 409],
      ["Another database", 400],
    ],
  );
  // A file page is among them: the databases say where its file can go.
  assert.deepEqual(plan.databases.find((d) => d.id === db)?.fileFields?.map((f) => f.id), ["files0"]);
  // The plan changes nothing and leaves no trace in the activity log.
  assert.equal((await state(doc)).deleted_at, null);
  assert.equal(await one("SELECT 1 FROM audit WHERE actor_id=? AND action='pages.toRecordsPlan'", anna.id), undefined);

  const moved = await act(anna, { action: "pages.toRecords", pageIds: ids, databaseId: db });
  assertReply(moved, movedSchema);
  assert.equal(moved.id, db);
  assert.deepEqual(
    moved.records.map((r) => [r.pageId, r.mode]),
    [
      [doc, "document"],
      [file, "file"],
      [board, "subpage"],
    ],
  );
  assert.deepEqual(
    moved.skipped.map((s) => [s.pageId, s.status]),
    [
      [locked, 409],
      [other, 400],
    ],
  );
  const [docRecord, fileRecord, boardRecord] = moved.records.map((r) => r.rowId);
  // The document is a record now; its sub-page below it, its page in the trash, its sharing ended.
  assert.equal((await cellsOf(docRecord)).title, "Meeting notes");
  assert.ok((await state(doc)).deleted_at);
  assert.deepEqual({ ...(await state(below)), deleted_at: null }, { deleted_at: null, parent_id: db, parent_row_id: docRecord });
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) n FROM grants WHERE resource_id=?", doc))!.n, 0);
  // The file page's file is in the Files property.
  assert.deepEqual((await cellsOf(fileRecord)).files0, [`/api/files/${fileId}`]);
  assert.equal((await one<{ page_id: string }>("SELECT page_id FROM files WHERE id=?", fileId))!.page_id, db);
  // The whiteboard stays a page below its record; its publication ended.
  assert.deepEqual(await state(board), { deleted_at: null, parent_id: db, parent_row_id: boardRecord });
  assert.equal((await one<{ public_token: string | null }>("SELECT public_token FROM pages WHERE id=?", board))!.public_token, null);
  // The skipped pages are as they were.
  assert.equal((await state(locked)).deleted_at, null);
  assert.equal((await state(other)).parent_id, null);
});

test("rights per page: pages without edit rights are skipped, the others move", async () => {
  const db = await database("Team tasks");
  const mine = await page("Ben may edit");
  const notMine = await page("Ben may only read");
  // Ben edits the space, but this one page he only reads.
  await run("UPDATE members SET role='editor' WHERE workspace_id=? AND user_id=?", wid, ben.id);
  await run("INSERT INTO grants(resource_id,user_id,role,resource_kind,workspace_id) VALUES(?,?,?,?,?)", notMine, ben.id, "viewer", "page", wid);
  const plan = await act(ben, { action: "pages.toRecordsPlan", pageIds: [mine, notMine] });
  assertReply(plan, planSchema);
  assert.deepEqual(plan.pages.map((p) => p.id), [mine]);
  assert.deepEqual(plan.refused.map((r) => [r.id, r.status, r.title]), [[notMine, 403, "Ben may only read"]]);
  const moved = await act(ben, { action: "pages.toRecords", pageIds: [mine, notMine], databaseId: db });
  assertReply(moved, movedSchema);
  assert.deepEqual(moved.records.map((r) => r.pageId), [mine]);
  assert.deepEqual(moved.skipped.map((s) => [s.pageId, s.status]), [[notMine, 403]]);
  assert.ok((await state(mine)).deleted_at);
  assert.equal((await state(notMine)).deleted_at, null);
});

test("a database the person may not write to refuses the whole move", async () => {
  const db = await database("Read only");
  const mine = await page("Ben's page");
  await run("INSERT INTO grants(resource_id,user_id,role,resource_kind,workspace_id) VALUES(?,?,?,?,?)", db, ben.id, "viewer", "page", wid);
  await assert.rejects(act(ben, { action: "pages.toRecords", pageIds: [mine], databaseId: db }), status(403));
  assert.equal((await state(mine)).deleted_at, null);
});

test("a file page without a Files property is rolled back alone; the other pages move", async () => {
  const db = await database("No files here");
  const doc = await page("Plain text");
  const { pageId: file, fileId } = await filePage("Receipt.png");
  const moved = await act(anna, { action: "pages.toRecords", pageIds: [file, doc], databaseId: db });
  assertReply(moved, movedSchema);
  assert.deepEqual(moved.records.map((r) => r.pageId), [doc]);
  assert.deepEqual(moved.skipped.map((s) => [s.pageId, s.status]), [[file, 409]]);
  // Nothing of the skipped page changed: its file still belongs to it.
  assert.equal((await state(file)).deleted_at, null);
  assert.equal((await one<{ page_id: string }>("SELECT page_id FROM files WHERE id=?", fileId))!.page_id, file);
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) n FROM rows WHERE page_id=?", db))!.n, 1);
  // With "add a Files property" it goes too.
  const again = await act(anna, { action: "pages.toRecords", pageIds: [file], databaseId: db, createFileField: true });
  assertReply(again, movedSchema);
  assert.deepEqual(again.records.map((r) => [r.pageId, r.mode]), [[file, "file"]]);
});

test("a page below another selected one becomes a record too", async () => {
  const db = await database("Nested");
  const parent = await page("Chapter");
  const child = await page("Section", "document", parent);
  const moved = await act(anna, { action: "pages.toRecords", pageIds: [parent, child], databaseId: db });
  assertReply(moved, movedSchema);
  assert.equal(moved.records.length, 2);
  assert.ok((await state(parent)).deleted_at);
  assert.ok((await state(child)).deleted_at);
});

test("at most PAGES_BULK_MAX pages at once", async () => {
  const db = await database("Many");
  const many = Array.from({ length: 1001 }, () => id());
  await assert.rejects(act(anna, { action: "pages.toRecords", pageIds: many, databaseId: db }), status(400, /Höchstens 1000/));
  await assert.rejects(act(anna, { action: "pages.toRecordsPlan", pageIds: many }), status(400, /Höchstens 1000/));
});

test("pages.bulk moves a selection beside a page: the first before it, the others after each other", async () => {
  const anchor = await page("Anchor");
  const a = await page("A");
  const b = await page("B");
  await act(anna, { action: "pages.bulk", operation: "move", pageIds: [a, b], targetId: anchor, placement: "before" });
  const order = (await bootstrap(anna, wid)).pages
    .filter((p) => [anchor, a, b].includes(p.id))
    .sort((x, y) => x.position - y.position)
    .map((p) => p.title);
  assert.deepEqual(order, ["A", "B", "Anchor"]);
});
