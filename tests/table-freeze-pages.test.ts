// A table view's frozen columns (#1172, "Spalte fixieren") and pages
// (#1173, "Seiten"): the order and positions the table draws, the page
// arithmetic, the settings as the view schema, database.update, MCP and the
// API document take them – and the windows of a large database, where every
// page carries the footer's calculations.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity, View } from "../modules/shared/types";
import { frozenFirst, frozenIds, toggleFrozen } from "../modules/databases/frozen-columns";
import { clampPage, pageCount, pageRange, pageSizeOf } from "../modules/databases/table-pages";
import { pinnedColumnLefts, stickyLeft, tableWidth } from "../modules/databases/pinned-column";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-table-freeze-pages-"));
const { run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap, database, pageData } = await import("../modules/api/api");
const { view: viewSchema } = await import("../modules/databases/database-schema");
const { openApiDocument } = await import("../modules/api/openapi");
const { windowRows } = await import("../modules/api/row-window");
const { setView } = await import("../modules/mcp/mcp-structure");

const ids = ["title", "a", "b", "c", "d"];

test("unset, the first visible column is frozen; a list freezes exactly its visible columns", () => {
  assert.deepEqual(frozenIds({}, ids), ["title"]);
  assert.deepEqual(frozenIds({}, []), []);
  assert.deepEqual(frozenIds({ frozenFields: [] }, ids), []);
  // In the order shown, hidden or deleted ones left out.
  assert.deepEqual(frozenIds({ frozenFields: ["c", "gone", "a"] }, ids), ["a", "c"]);
  const cols = ids.map((x) => ({ id: x }));
  assert.deepEqual(frozenFirst(cols, ["a", "c"]).map((f) => f.id), ["a", "c", "title", "b", "d"]);
  assert.deepEqual(frozenFirst(cols, []).map((f) => f.id), ids);
});

test("freezing moves a column to the end of the frozen ones, unfreezing to the start of the rest", () => {
  // Hidden "h" keeps its place in the stored order.
  const order = ["title", "a", "h", "b", "c"];
  const visible = ["title", "a", "b", "c"];
  let next = toggleFrozen({}, "c", visible, order);
  assert.deepEqual(next.frozenFields, ["title", "c"]);
  assert.deepEqual(next.fieldOrder, ["title", "c", "h", "a", "b"]);
  const shown = (o: string[]) => o.filter((x) => visible.includes(x));
  assert.deepEqual(frozenFirst(shown(next.fieldOrder).map((x) => ({ id: x })), frozenIds(next, shown(next.fieldOrder))).map((f) => f.id), ["title", "c", "a", "b"]);
  // The title unfrozen: the other frozen column comes first.
  next = toggleFrozen(next, "title", shown(next.fieldOrder), next.fieldOrder);
  assert.deepEqual(next.frozenFields, ["c"]);
  assert.deepEqual(shown(next.fieldOrder), ["c", "title", "a", "b"]);
  // The last one unfrozen: none (not the default again).
  next = toggleFrozen(next, "c", shown(next.fieldOrder), next.fieldOrder);
  assert.deepEqual(next.frozenFields, []);
  assert.deepEqual(frozenIds(next, visible), []);
  // A frozen column hidden in the view stays in the list.
  assert.deepEqual(toggleFrozen({ frozenFields: ["title", "h"] }, "a", visible, order).frozenFields, ["title", "h", "a"]);
});

test("frozen columns stick next to each other; only the first is capped on phones", () => {
  assert.deepEqual(pinnedColumnLefts([280, 120, 90], true), [
    "var(--pinned-column-left, var(--selection-column, 76px))",
    "calc(var(--pinned-column-left, var(--selection-column, 76px)) + min(280px, var(--pinned-column-max, 280px)))",
    "calc(var(--pinned-column-left, var(--selection-column, 76px)) + min(280px, var(--pinned-column-max, 280px)) + 120px)",
  ]);
  assert.deepEqual(pinnedColumnLefts([200, 100], false), [0, "calc(min(200px, var(--pinned-column-max, 200px)))"]);
  // Written as --sticky-left: a length, also for the first column of a read-only table.
  assert.deepEqual(pinnedColumnLefts([200, 100], false).map(stickyLeft), ["0px", "calc(min(200px, var(--pinned-column-max, 200px)))"]);
  // Nothing frozen: no column is capped.
  assert.equal(tableWidth([280, 180], false, false), "calc(460px)");
  assert.equal(tableWidth([280, 180], false), "calc(180px + min(280px, var(--pinned-column-max, 280px)))");
});

test("pages: count, range and the page kept inside the pages there are", () => {
  assert.equal(pageSizeOf({ type: "table", pageSize: 50 }), 50);
  assert.equal(pageSizeOf({ type: "table" }), null);
  assert.equal(pageSizeOf({ type: "list", pageSize: 50 }), null);
  // A size no view may store (an older or edited record): read as none.
  const odd: Pick<View, "type" | "pageSize"> = { type: "table" };
  Reflect.set(odd, "pageSize", 30);
  assert.equal(pageSizeOf(odd), null);
  assert.equal(pageCount(65904, 50), 1319);
  assert.equal(pageCount(0, 50), 1);
  assert.deepEqual(pageRange(0, 65904, 50), { from: 1, to: 50 });
  assert.deepEqual(pageRange(1318, 65904, 50), { from: 65901, to: 65904 });
  assert.deepEqual(pageRange(0, 0, 20), { from: 0, to: 0 });
  assert.equal(clampPage(5, 120, 50), 2);
  assert.equal(clampPage(-1, 120, 50), 0);
  assert.equal(clampPage(Number.NaN, 120, 50), 0);
});

test("the view schema takes frozenFields and pageSize and refuses other values", () => {
  const base: View = { id: "v", name: "Table", type: "table", filters: [], sorts: [] };
  for (const good of [{ frozenFields: [] }, { frozenFields: ["title", "a"] }, ...[20, 50, 100, 200].map((pageSize) => ({ pageSize }))])
    assert.equal(viewSchema.safeParse({ ...base, ...good }).success, true, JSON.stringify(good));
  for (const bad of [{ frozenFields: ["a", "a"] }, { frozenFields: "a" }, { frozenFields: [""] }, { pageSize: 30 }, { pageSize: "50" }, { pageSize: null }])
    assert.equal(viewSchema.safeParse({ ...base, ...bad }).success, false, JSON.stringify(bad));
  const properties = z.object({ frozenFields: z.object({ type: z.string() }), pageSize: z.json() });
  const props = z.object({
    components: z.object({ schemas: z.object({ View: z.object({ properties }) }) }),
  }).parse(openApiDocument()).components.schemas.View.properties;
  assert.equal(props.frozenFields?.type, "array");
  assert.ok(props.pageSize, "pageSize in the API document");
});

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}

test("stored with the view, seen by everyone, set by MCP; the calculations of a large table in pages cover every page", async () => {
  const owner = await user("owner"),
    viewer = await user("viewer"),
    wid = await createWorkspace(owner.id, "Freeze and pages"),
    space = (await bootstrap(owner, wid)).spaces[0].id;
  await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
  const pageId = z.object({ id: z.string() }).parse(await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title: "Orders", kind: "database" })).id;
  const before = await database(pageId);
  const fields: Field[] = [before.fields[0], { id: "ticket", name: "Ticket", type: "text" }, { id: "amount", name: "Amount", type: "number" }];
  const table = before.views.find((v) => v.type === "table")!;
  await command(owner, {
    action: "database.update",
    pageId,
    version: before.version,
    fields,
    views: before.views.map((v) => (v.id === table.id ? { ...v, frozenFields: ["ticket", fields[0].id], pageSize: 20 } : v)),
  });
  const seen = z.object({ database: z.object({ views: z.array(viewSchema) }) }).parse(await pageData(viewer, pageId));
  const stored = seen.database.views.find((v) => v.id === table.id)!;
  assert.deepEqual(stored.frozenFields, ["ticket", fields[0].id]);
  assert.equal(stored.pageSize, 20);

  for (let i = 1; i <= 45; i++) await command(owner, { action: "row.create", pageId, cells: { [fields[0].id]: `Order ${i}`, ticket: `T-${i}`, amount: i } });
  const rowWindow = (result: Awaited<ReturnType<typeof windowRows>>) => {
    assert.ok("rows" in result);
    return result;
  };
  const first = rowWindow(await windowRows(owner, pageId, { view: table.id, offset: 0, limit: 20 }));
  const third = rowWindow(await windowRows(owner, pageId, { view: table.id, offset: 40, limit: 20 }));
  assert.equal(third.total, 45);
  assert.equal(third.rows.length, 5);
  // The footer covers every page: one request of its own, whatever page.
  assert.ok(!("summaries" in first));
  const footer = await windowRows(owner, pageId, { view: table.id, summaries: true });
  assert.ok("summaries" in footer);
  assert.match(JSON.stringify(footer.summaries.amount), new RegExp(`\\b${(45 * 46) / 2}\\b`));

  // MCP: by name, null back to the default, the page size and back.
  const viewOf = (result: Awaited<ReturnType<typeof setView>>) => {
    assert.ok("view" in result);
    return result.view;
  };
  let answer = viewOf(await setView(owner, { databaseId: pageId, view: table.id, settings: { frozenColumns: ["Amount", "Ticket"], pageSize: 100 } }));
  assert.deepEqual(answer.settings?.frozenColumns, ["Amount", "Ticket"]);
  assert.equal(answer.settings?.pageSize, 100);
  assert.deepEqual((await database(pageId)).views.find((v) => v.id === table.id)?.frozenFields, ["amount", "ticket"]);
  answer = viewOf(await setView(owner, { databaseId: pageId, view: table.id, settings: { frozenColumns: null, pageSize: null } }));
  assert.equal(answer.settings?.frozenColumns, undefined);
  assert.equal(answer.settings?.pageSize, undefined);
  const after = (await database(pageId)).views.find((v) => v.id === table.id)!;
  assert.equal(after.frozenFields, undefined);
  assert.equal(after.pageSize, undefined);
  // Only tables.
  const board = (await database(pageId)).views.find((v) => v.type !== "table");
  if (board) await assert.rejects(setView(owner, { databaseId: pageId, view: board.id, settings: { pageSize: 50 } }));
});
