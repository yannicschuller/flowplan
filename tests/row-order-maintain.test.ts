// The manual orders of a database's views after records are deleted, restored
// or duplicated (modules/databases/row-order-maintain.ts): kept as before,
// but without loading the records – a delete in a database of 50,000 records
// used to read and parse all of them, also when no view has a manual order.
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity, Page, View } from "../modules/shared/types";
import { onPostgres } from "./helpers/backend";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-order-maintain-"));
// Counts the SQL statements (modules/platform/runtime-metrics.ts).
process.env.FLOWPLAN_METRICS_LOOP = "1";
const { all, id, one, run } = await import("../modules/platform/db");
const { command, bootstrap, database, rows } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { maintainRowOrders } = await import("../modules/databases/row-order-maintain");
const { queryDatabaseRows } = await import("../modules/databases/database-query");
const { startRuntimeMetrics } = await import("../modules/platform/runtime-metrics");
startRuntimeMetrics();

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "owner", "owner@example.test");
const owner: Identity = { id: uid, name: "owner", email: "owner@example.test", isAdmin: false, groups: [], disabled: 0, created_at: "" };
const wid = await createWorkspace(owner.id, "Manual orders"),
  boot = await bootstrap(owner, wid);
const act = async <Input extends { action: string }>(input: Input): Promise<any> => await command(owner, input);
const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "status", name: "Status", type: "select", options: ["Todo", "Done"] },
];
const view = (name: string, extra: Partial<View> = {}): View => ({ id: name, name, type: "table", filters: [], sorts: [], ...extra });

// A database with the records A–E at the positions 0–4.
async function fixture(views: (ids: string[]) => View[], positions = [0, 1, 2, 3, 4]) {
  const page = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, title: "Records", kind: "database" })).id;
  await act({ action: "database.update", pageId: page, version: (await database(page)).version, fields, views: [view("table")] });
  const ids: string[] = [];
  for (const [i, title] of ["A", "B", "C", "D", "E"].entries()) {
    const row = createdResult(await act({ action: "row.create", pageId: page, cells: { title, status: "Todo" } })).id;
    await run("UPDATE rows SET position=? WHERE id=?", positions[i], row);
    ids.push(row);
  }
  await run("UPDATE databases SET views=? WHERE page_id=?", JSON.stringify(views(ids)), page);
  return { page, ids };
}
const saved = async (page: string) => (await one<{ views: string; version: number }>("SELECT views,version FROM databases WHERE page_id=?", page))!;
const viewsOf = async (page: string): Promise<View[]> => JSON.parse((await saved(page)).views);
const bulk = async (page: string, operation: "delete" | "duplicate", ids: string[]) => {
  const versions = new Map((await rows(page)).map((r) => [r.id, r.version]));
  return await act({ action: "rows.bulk", pageId: page, operation, rows: ids.map((row) => ({ id: row, version: versions.get(row) })) });
};
const copiesOf = async (page: string, before: string[]) =>
  (await all<{ id: string }>("SELECT id FROM rows WHERE page_id=? ORDER BY position,id", page)).map((r) => r.id).filter((r) => !before.includes(r));

const metrics: typeof globalThis & { flowplanRuntimeMetrics?: { sqlCount: number } } = globalThis;
// Statements are counted on SQLite only (modules/platform/db.ts).
const statements = () => metrics.flowplanRuntimeMetrics?.sqlCount ?? 0;
const expected = (count: number) => ({ statements: onPostgres ? 0 : count, cells: 0 });
// How many statements `work` runs, and how many records' cells it parses.
async function cost(work: () => Promise<void>) {
  const parse = mock.method(JSON, "parse"),
    before = statements();
  await work();
  const cells = parse.mock.calls.filter((call) => String(call.arguments[0]).startsWith('{"title":')).length;
  parse.mock.restore();
  return { statements: statements() - before, cells };
}

test("without a manual order the records are not read and nothing is saved", async () => {
  const { page, ids } = await fixture(() => [view("table"), view("board", { type: "board", groupBy: "status" })]);
  const before = await saved(page);
  assert.deepEqual(await cost(() => maintainRowOrders(page)), expected(1));
  assert.deepEqual(await cost(() => maintainRowOrders(page, new Map([[ids[0], ids[1]]]))), expected(1));
  await act({ action: "row.delete", pageId: page, rowId: ids[1] });
  await act({ action: "row.trash.restore", trashId: ids[1] });
  await bulk(page, "duplicate", [ids[2]]);
  await bulk(page, "delete", [ids[3]]);
  assert.deepEqual(await saved(page), before);
});

test("with a manual order only ids and positions are read, never the cells", async () => {
  const { page, ids } = await fixture(([a, b, c, d, e]) => [view("table", { rowOrder: [c, a, b, d, e] })]);
  assert.deepEqual(await cost(() => maintainRowOrders(page)), expected(2));
  assert.deepEqual((await viewsOf(page))[0].rowOrder, [ids[2], ids[0], ids[1], ids[3], ids[4]]);
});

test("a missing database is refused as before", async () => {
  await assert.rejects(async () => await maintainRowOrders(id()), { status: 400 });
});

test("an empty manual order becomes the full order when a record is duplicated, and stays empty on a delete", async () => {
  const { page, ids } = await fixture(() => [view("table", { rowOrder: [] })]);
  const [a, b, c, d, e] = ids;
  await act({ action: "row.delete", pageId: page, rowId: e });
  assert.deepEqual((await viewsOf(page))[0].rowOrder, []);
  await bulk(page, "duplicate", [b]);
  const [copy] = await copiesOf(page, ids);
  assert.deepEqual((await viewsOf(page))[0].rowOrder, [a, b, copy, c, d]);
});

test("orders of groups alone follow deletes and duplicates; an emptied group goes", async () => {
  const { page, ids } = await fixture(([a, b, c]) => [
    view("board", { type: "board", groupBy: "status", groupRowOrder: { '"Todo"': [c, a], '"Done"': [b] } }),
  ]);
  const [a, b, c] = ids;
  await bulk(page, "duplicate", [a]);
  const [copy] = await copiesOf(page, ids);
  assert.deepEqual((await viewsOf(page))[0].groupRowOrder, { '"Todo"': [c, a, copy], '"Done"': [b] });
  await act({ action: "row.delete", pageId: page, rowId: b });
  await act({ action: "row.delete", pageId: page, rowId: c });
  const [board] = await viewsOf(page);
  assert.deepEqual(board.groupRowOrder, { '"Todo"': [a, copy] });
  assert.ok(!("rowOrder" in board));
});

test("a view with both orders keeps both, a view without any is left alone", async () => {
  const { page, ids } = await fixture(([a, b, c]) => [
    view("plain"),
    view("board", { type: "board", groupBy: "status", rowOrder: [c, b], groupRowOrder: { '"Todo"': [b, a] } }),
  ]);
  const [a, b, c, d, e] = ids;
  const { version } = await saved(page);
  await bulk(page, "duplicate", [b, d]);
  const copies = await copiesOf(page, ids);
  let [plain, board] = await viewsOf(page);
  // Records outside the saved order follow at their position, each copy behind its original.
  assert.deepEqual(board.rowOrder, [c, b, copies[0], a, d, copies[1], e]);
  assert.deepEqual(board.groupRowOrder, { '"Todo"': [b, copies[0], a] });
  assert.deepEqual(plain, view("plain"));
  await bulk(page, "delete", [b, e]);
  [plain, board] = await viewsOf(page);
  assert.deepEqual(board.rowOrder, [c, copies[0], a, d, copies[1]]);
  assert.deepEqual(board.groupRowOrder, { '"Todo"': [copies[0], a] });
  assert.deepEqual(plain, view("plain"));
  assert.equal((await saved(page)).version, version + 2);
});

test("records at the same position keep the order of their ids", async () => {
  const { page, ids } = await fixture(([a]) => [view("table", { rowOrder: [a] })], [7, 3, 3, 3, 3]);
  const [a, ...tied] = ids;
  await bulk(page, "duplicate", [a]);
  const [copy] = await copiesOf(page, ids);
  assert.deepEqual((await viewsOf(page))[0].rowOrder, [a, copy, ...tied.sort()]);
});

test("a deleted record leaves the orders of every view and a restored one shows at the end", async () => {
  const { page, ids } = await fixture(([a, b, c, d, e]) => [
    view("table", { rowOrder: [e, d, c, b, a] }),
    view("list", { type: "list", rowOrder: [b, a, c, d, e] }),
  ]);
  const [a, b, c, d, e] = ids;
  await act({ action: "row.delete", pageId: page, rowId: b });
  assert.deepEqual((await viewsOf(page)).map((v) => v.rowOrder), [[e, d, c, a], [a, c, d, e]]);
  const { version } = await saved(page);
  await act({ action: "row.trash.restore", trashId: b });
  assert.deepEqual((await viewsOf(page)).map((v) => v.rowOrder), [[e, d, c, a], [a, c, d, e]]);
  assert.equal((await saved(page)).version, version);
  const shownPage = (await one<Page>("SELECT * FROM pages WHERE id=?", page))!;
  const shown = await Promise.all((await viewsOf(page)).map(async (v) => (await queryDatabaseRows(owner, shownPage, fields, v)).rows.map((r) => r.id)));
  assert.deepEqual(shown, [[e, d, c, a, b], [a, c, d, e, b]]);
});

test("ids of records that are gone leave the order, also when this delete was not theirs", async () => {
  const gone = id();
  const { page, ids } = await fixture(([a, b, c, d, e]) => [
    view("table", { rowOrder: [gone, c, a, b, d, e], groupRowOrder: { '"Todo"': [gone], '"Done"': [gone, d] } }),
  ]);
  const [a, b, c, d, e] = ids;
  await run("UPDATE rows SET access='private' WHERE id=?", d);
  await act({ action: "row.delete", pageId: page, rowId: e });
  const [table] = await viewsOf(page);
  // A record only some may open is still there and keeps its place.
  assert.deepEqual(table.rowOrder, [c, a, b, d]);
  assert.deepEqual(table.groupRowOrder, { '"Done"': [d] });
});

test("moving a record to another database takes it out of the manual order it leaves", async () => {
  const { page, ids } = await fixture(([a, b, c, d, e]) => [view("table", { rowOrder: [e, b, a, c, d] })]);
  const target = await fixture(([a, b]) => [view("table", { rowOrder: [b, a] })]);
  const [a, b, c, d, e] = ids;
  await act({ action: "rows.transfer", pageId: page, rowIds: [b], targetPageId: target.page, mode: "move" });
  assert.deepEqual((await viewsOf(page))[0].rowOrder, [e, a, c, d]);
  assert.deepEqual((await viewsOf(target.page))[0].rowOrder, [target.ids[1], target.ids[0]]);
});
