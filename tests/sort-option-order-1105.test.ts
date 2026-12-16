// Sorting by a select or multi-select (#1105): by the options' order (the
// board's columns) or alphabetically (`by: "name"`), the data step that
// keeps sorts from before alphabetical, moving options in the property
// editor, and the sort's `by` through the API.
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity, Row, View } from "../modules/shared/types";
import { queryRows, rowComparator } from "../modules/database-model/database";
import { compareOptionValues, dropIndex, moveOption, optionKey, optionPositions } from "../modules/database-model/option-order";
import { keepNameOrder, sortByOf } from "../modules/database-model/sort-by";
import { sortByColumn } from "../modules/databases/column-fit";
import { view as viewSchema } from "../modules/databases/database-schema";

const status: Field = { id: "status", name: "Status", type: "select", options: ["Backlog", "In Arbeit", "Review", "Erledigt"] };
const tags: Field = { id: "tags", name: "Tags", type: "multiselect", options: ["Zeta", "Alpha", "Mitte"] };
const plain: Field = { id: "plain", name: "Ohne Optionen", type: "select" };
const fields: Field[] = [{ id: "title", name: "Name", type: "text" }, status, tags, plain];

let n = 0;
const row = (cells: Row["cells"]): Row =>
  ({ id: `r${++n}`, page_id: "db", cells: { title: `R${n}`, ...cells }, position: n, created_at: "", updated_at: "", created_by: "", updated_by: "", version: 1 });
const sorted = (rows: Row[], sorts: View["sorts"], list = fields) =>
  queryRows(rows, list, { id: "v", name: "", type: "table", filters: [], sorts } satisfies View).map((r) => r.id);
const values = (rows: Row[], ids: string[], field: string) => ids.map((id) => rows.find((r) => r.id === id)!.cells[field]);

test("a select sorts by its options' order, descending reversed, empty last, unknown after known", () => {
  const rows = [
    row({ status: "Erledigt" }),
    row({ status: "Backlog" }),
    row({ status: "" }),
    row({ status: "Zombie" }),
    row({ status: "Review" }),
    row({}),
    row({ status: "Alt" }),
    row({ status: "In Arbeit" }),
  ];
  assert.deepEqual(values(rows, sorted(rows, [{ field: "status", direction: "asc" }]), "status"), [
    "Backlog",
    "In Arbeit",
    "Review",
    "Erledigt",
    "Alt",
    "Zombie",
    "",
    undefined,
  ]);
  // Descending: the options reversed; values that are no option still
  // after them (alphabetical in the direction), empty still last (#551).
  assert.deepEqual(values(rows, sorted(rows, [{ field: "status", direction: "desc" }]), "status"), [
    "Erledigt",
    "Review",
    "In Arbeit",
    "Backlog",
    "Zombie",
    "Alt",
    "",
    undefined,
  ]);
  // `by: "name"`: alphabetical as before #1105.
  assert.deepEqual(values(rows, sorted(rows, [{ field: "status", direction: "asc", by: "name" }]), "status"), [
    "Alt",
    "Backlog",
    "Erledigt",
    "In Arbeit",
    "Review",
    "Zombie",
    "",
    undefined,
  ]);
  // `by: "options"` is the same as no `by`.
  assert.deepEqual(sorted(rows, [{ field: "status", direction: "asc", by: "options" }]), sorted(rows, [{ field: "status", direction: "asc" }]));
});

test("a multi-select sorts by its best option, then the next; unknown values after known ones", () => {
  const rows = [
    row({ tags: ["Mitte"] }),
    row({ tags: ["Alpha", "Mitte"] }),
    row({ tags: ["Zeta", "Unbekannt"] }),
    row({ tags: [] }),
    row({ tags: ["Mitte", "Zeta"] }),
    row({ tags: ["Zeta"] }),
    row({ tags: ["Nur fremd"] }),
    row({ tags: ["Zeta", "Alpha"] }),
  ];
  // Positions: Zeta 0, Alpha 1, Mitte 2.
  assert.deepEqual(values(rows, sorted(rows, [{ field: "tags", direction: "asc" }]), "tags"), [
    ["Zeta"],
    ["Zeta", "Alpha"],
    ["Mitte", "Zeta"],
    ["Zeta", "Unbekannt"],
    ["Alpha", "Mitte"],
    ["Mitte"],
    ["Nur fremd"],
    [],
  ]);
  assert.deepEqual(values(rows, sorted(rows, [{ field: "tags", direction: "desc" }]), "tags"), [
    ["Mitte"],
    ["Alpha", "Mitte"],
    ["Zeta", "Unbekannt"],
    ["Mitte", "Zeta"],
    ["Zeta", "Alpha"],
    ["Zeta"],
    ["Nur fremd"],
    [],
  ]);
  // Alphabetical by the text the cell shows, as before.
  assert.deepEqual(values(rows, sorted(rows, [{ field: "tags", direction: "asc", by: "name" }]), "tags").slice(0, 3), [
    ["Alpha", "Mitte"],
    ["Mitte"],
    ["Mitte", "Zeta"],
  ]);
  // Tag-backed multi-selects: their options are the workspace's tags in
  // their order, and sort by it.
  const tagField: Field = { id: "t", name: "T", type: "multiselect", tagOptions: true, options: ["b", "a"] };
  const tagRows = [row({ t: ["a"] }), row({ t: ["b"] })];
  assert.deepEqual(values(tagRows, sorted(tagRows, [{ field: "t", direction: "asc" }], [tagField]), "t"), [["b"], ["a"]]);
});

test("a select without options, and other properties, sort as before", () => {
  const rows = [row({ plain: "b" }), row({ plain: "a10" }), row({ plain: "a9" })];
  assert.deepEqual(values(rows, sorted(rows, [{ field: "plain", direction: "asc" }]), "plain"), ["a9", "a10", "b"]);
  // Several sorts: the option order first, then the title.
  const more = [row({ status: "Review", title: "b" }), row({ status: "Backlog", title: "z" }), row({ status: "Review", title: "a" })];
  assert.deepEqual(
    values(more, sorted(more, [{ field: "status", direction: "asc" }, { field: "title", direction: "asc" }]), "title"),
    ["z", "a", "b"],
  );
});

test("the comparator gives the same order with and without a population (rank cache)", () => {
  const rows = [row({ status: "Review" }), row({ status: "Backlog" }), row({ status: "x" }), row({})];
  const view = { sorts: [{ field: "status", direction: "asc" as const }], rowOrder: [] };
  const a = [...rows].sort(rowComparator(fields, view)).map((r) => r.id);
  const b = [...rows].sort(rowComparator(fields, view, {}, {}, {}, rows, new Map())).map((r) => r.id);
  assert.deepEqual(a, b);
  assert.equal(compareOptionValues(status, "Backlog", "Erledigt"), -3);
  assert.ok(compareOptionValues(status, "Backlog", "Erledigt", "desc") > 0);
  assert.ok(compareOptionValues(status, "Fremd", "Backlog", "desc") > 0);
  assert.deepEqual(optionKey(optionPositions(tags), ["Mitte", "x", "Zeta"]), { tier: 0, known: [0, 2], unknown: ["x"] });
});

test("moving an option: drag targets and keyboard steps", () => {
  const o = ["A", "B", "C", "D"];
  assert.deepEqual(moveOption(o, 0, 2), ["B", "C", "A", "D"]);
  assert.deepEqual(moveOption(o, 3, 0), ["D", "A", "B", "C"]);
  assert.equal(moveOption(o, 0, -1), null);
  assert.equal(moveOption(o, 3, 4), null);
  assert.equal(moveOption(o, 5, 0), null);
  // A drop after C of A: A lands where C was.
  assert.deepEqual(moveOption(o, 0, dropIndex(0, 2, "after")), ["B", "C", "A", "D"]);
  assert.deepEqual(moveOption(o, 3, dropIndex(3, 1, "before")), ["A", "D", "B", "C"]);
  assert.equal(moveOption(o, 1, dropIndex(1, 2, "before")), null);
});

test("sorts from before keep the names' order; the column menu and the schema keep `by`", () => {
  const views = [
    { sorts: [{ field: "status", direction: "asc" as const }, { field: "title", direction: "desc" as const }] },
    { sorts: [{ field: "tags", direction: "desc" as const, by: "options" as const }] },
    { sorts: [] },
  ];
  const next = keepNameOrder(views, fields)!;
  assert.deepEqual(next[0].sorts, [{ field: "status", direction: "asc", by: "name" }, { field: "title", direction: "desc" }]);
  assert.equal(next[1], views[1]);
  assert.equal(keepNameOrder(next, fields), null);
  assert.equal(sortByOf({}), "options");
  assert.equal(sortByOf({ by: "name" }), "name");
  // "Sort ascending" in a column's menu keeps an alphabetical select so.
  assert.deepEqual(sortByColumn([{ field: "status", direction: "asc", by: "name" }], "status", "desc"), [{ field: "status", direction: "desc", by: "name" }]);
  assert.deepEqual(sortByColumn([], "status", "asc"), [{ field: "status", direction: "asc" }]);
  const parsed = viewSchema.parse({ id: "v", name: "V", type: "table", filters: [], sorts: [{ field: "status", direction: "asc", by: "name" }] });
  assert.deepEqual(parsed.sorts, [{ field: "status", direction: "asc", by: "name" }]);
  assert.throws(() => viewSchema.parse({ id: "v", name: "V", type: "table", filters: [], sorts: [{ field: "status", direction: "asc", by: "x" }] }));
});

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-sort-option-order-"));
const { id, run, one } = await import("../modules/platform/db");
const { command, database, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { openApiDocument } = await import("../modules/api/openapi");
async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("owner"),
  viewer = await user("viewer"),
  wid = await createWorkspace(owner.id, "Sorting"),
  boot = await bootstrap(owner, wid);
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const act = <Input extends { action: string }>(body: Input, who = owner): Promise<any> => command(who, body);
const newDatabase = async (title: string) =>
  z.string().parse((await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, title, kind: "database", databaseKind: "empty" })).id);

test("data step sort-by-name-204: views and linked databases from before keep their alphabetical sorts", async () => {
  const { dataSteps, SORT_BY_NAME_STEP } = await import("../modules/api/data-steps");
  const db = await newDatabase("Von früher");
  const oldViews: View[] = [
    { id: "a", name: "A", type: "table", filters: [], sorts: [{ field: "status", direction: "asc" }, { field: "title", direction: "asc" }] } satisfies View,
    { id: "b", name: "B", type: "board", filters: [], sorts: [] } satisfies View,
  ];
  await run("UPDATE databases SET fields=?,views=? WHERE page_id=?", JSON.stringify(fields), JSON.stringify(oldViews), db);
  // Broken JSON is left alone.
  const broken = await newDatabase("Kaputt");
  await run("UPDATE databases SET views=? WHERE page_id=?", "nope", broken);
  // A linked database in a document, sorted by the source's select.
  const doc = z.string().parse((await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, title: "Mit Ansicht", kind: "document" })).id);
  const linkedViews = JSON.stringify([{ id: "l", name: "L", type: "table", filters: [], sorts: [{ field: "tags", direction: "desc" }] }]);
  const attr = linkedViews.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  await run(
    "UPDATE documents SET html=?,state=NULL WHERE page_id=?",
    `<p>Vorher</p><div data-linked-database="${crypto.randomUUID()}" data-linked-source="${db}" data-linked-views="${attr}" data-linked-version="1"></div>`,
    doc,
  );
  const version = Number((await one<{ version: number }>("SELECT version FROM databases WHERE page_id=?", db))!.version);
  const step = dataSteps().find((s) => s.name === SORT_BY_NAME_STEP)!;
  await step.run();
  const stored = await database(db);
  assert.deepEqual(stored.views[0].sorts, [{ field: "status", direction: "asc", by: "name" }, { field: "title", direction: "asc" }]);
  assert.deepEqual(stored.views[1].sorts, []);
  assert.equal(Number((await one<{ version: number }>("SELECT version FROM databases WHERE page_id=?", db))!.version), version + 1);
  assert.equal((await one<{ views: string }>("SELECT views FROM databases WHERE page_id=?", broken))!.views, "nope");
  const html = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", doc))!.html;
  const views = JSON.parse(html.match(/data-linked-views="([^"]*)"/)![1].replace(/&quot;/g, '"').replace(/&amp;/g, "&"));
  assert.deepEqual(views[0].sorts, [{ field: "tags", direction: "desc", by: "name" }]);
  assert.ok(html.includes("<p>Vorher</p>"));
  // Again: nothing changes.
  await step.run();
  assert.equal(Number((await one<{ version: number }>("SELECT version FROM databases WHERE page_id=?", db))!.version), version + 1);
});

test("the sort order is chosen per sort and kept (database.update), only by editors", async () => {
  const db = await newDatabase("Umschalten");
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(fields), db);
  const save = async (sorts: View["sorts"], who = owner) => {
    const d = await database(db);
    return act({ action: "database.update", pageId: db, version: d.version, fields: d.fields, views: d.views.map((v, i) => (i ? v : { ...v, sorts })) }, who);
  };
  await save([{ field: "status", direction: "asc", by: "name" }]);
  assert.deepEqual((await database(db)).views[0].sorts, [{ field: "status", direction: "asc", by: "name" }]);
  await save([{ field: "status", direction: "asc", by: "options" }]);
  assert.deepEqual((await database(db)).views[0].sorts, [{ field: "status", direction: "asc", by: "options" }]);
  await assert.rejects(save([{ field: "status", direction: "asc", by: "name" }], viewer));
  assert.equal((await database(db)).views[0].sorts[0].by, "options");
});

test("the options' new order is saved with the property and the view follows it", async () => {
  const db = await newDatabase("Reihenfolge");
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(fields), db);
  for (const value of ["Review", "Backlog", "Erledigt"]) await act({ action: "row.create", pageId: db, cells: { status: value } });
  const d = await database(db);
  const reordered = d.fields.map((f) => (f.id === "status" ? { ...f, options: moveOption(f.options!, 3, 0)! } : f));
  // A viewer may not change the order.
  await assert.rejects(act({ action: "database.update", pageId: db, version: d.version, fields: reordered, views: d.views }, viewer));
  await act({ action: "database.update", pageId: db, version: d.version, fields: reordered, views: d.views });
  const after = await database(db);
  assert.deepEqual(after.fields.find((f) => f.id === "status")!.options, ["Erledigt", "Backlog", "In Arbeit", "Review"]);
  // The colours stay with their options (#242).
  const colors = after.fields.find((f) => f.id === "status")!.optionColors || {};
  const beforeColors = d.fields.find((f) => f.id === "status")!.optionColors || {};
  for (const [option, color] of Object.entries(beforeColors)) assert.equal(colors[option], color);
  const rows = (await one<{ n: number }>("SELECT count(*) AS n FROM rows WHERE page_id=?", db))!.n;
  assert.equal(Number(rows), 3);
  const { queryDatabaseRows } = await import("../modules/databases/database-query");
  const page = (await one<any>("SELECT * FROM pages WHERE id=?", db))!;
  const { rows: shown } = await queryDatabaseRows(owner, page, after.fields, { sorts: [{ field: "status", direction: "asc" }], filters: [] });
  assert.deepEqual(shown.map((r) => r.cells.status), ["Erledigt", "Backlog", "Review"]);
  const { rows: byName } = await queryDatabaseRows(owner, page, after.fields, { sorts: [{ field: "status", direction: "asc", by: "name" }], filters: [] });
  assert.deepEqual(byName.map((r) => r.cells.status), ["Backlog", "Erledigt", "Review"]);
});

test("the API describes the sort's `by`", () => {
  assert.match(JSON.stringify(openApiDocument()), /\(#1105\)/);
});
