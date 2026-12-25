// Rollups, and formulas over them, in workflows (#1726): the values the
// database view shows, worked out from the linked records the runner may
// read; "#ACCESS" only for a database they may not read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { Field, Page, Row } from "../modules/shared/types";
import type { JsonMembers } from "../modules/shared/json-value";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-wf-rollups-"));
const { drainWorkflows } = await import("../modules/workflows/queue");
const { recordValue } = await import("../modules/workflows/nodes/data");
const { relatedData, relatedForRows } = await import("../modules/database-model/related-data");
const { computedCells } = await import("../modules/database-model/database");
const { rows, database } = await import("../modules/api/api");
const { one, run } = await import("../modules/platform/db");
const S = await import("./helpers/workflow-setup");
const { act, owner, editor, node, chain, workflow, runsOf, outputOf, manual, cells, makeDatabase } = S;

const vat = await makeDatabase("VAT", [
  { id: "title", name: "Title", type: "text" },
  { id: "rate", name: "Rate", type: "number" },
]);
const items = await makeDatabase("Items", [
  { id: "title", name: "Title", type: "text" },
  { id: "price", name: "Price", type: "number" },
  { id: "vat", name: "VAT", type: "relation", relationPage: vat },
  { id: "rate", name: "Rate", type: "rollup", relationField: "vat", rollupField: "rate", aggregate: "sum" },
  { id: "gross", name: "Gross", type: "formula", formula: "Price + Rate" },
]);
const invoiceFields: Field[] = [
  { id: "title", name: "Title", type: "text" },
  { id: "close", name: "Close", type: "checkbox" },
  { id: "items", name: "Items", type: "relation", relationPage: items },
  { id: "total", name: "Total", type: "rollup", relationField: "items", rollupField: "price", aggregate: "sum" },
  { id: "gross", name: "Gross", type: "rollup", relationField: "items", rollupField: "gross", aggregate: "sum" },
  { id: "count", name: "Items linked", type: "rollup", relationField: "items", aggregate: "count" },
  { id: "double", name: "Double", type: "formula", formula: "Total * 2" },
  { id: "snapshot", name: "Snapshot", type: "number" },
  { id: "note", name: "Note", type: "text" },
];
const invoices = await makeDatabase("Invoices", invoiceFields);
const created = z.object({ id: z.string() });
const create = async (pageId: string, values: JsonMembers) => created.parse(await act({ action: "row.create", pageId, cells: values })).id;
const seven = await create(vat, { title: "Seven", rate: 7 });
const a = await create(items, { title: "A", price: 40, vat: [seven] }),
  b = await create(items, { title: "B", price: 60 });
await create(items, { title: "Not linked", price: 1000 });
const first = await create(invoices, { title: "First", items: [a, b] }),
  small = await create(invoices, { title: "Small", items: [a] }),
  empty = await create(invoices, { title: "Empty" });
const update = async (rowId: string, values: JsonMembers) => {
  const row = (await one<Row>("SELECT * FROM rows WHERE id=?", rowId))!;
  return await act({ action: "row.update", pageId: row.page_id, rowId, version: row.version, cells: { ...(await cells(rowId)), ...values } });
};
const pageOf = async (id: string) => (await one<Page>("SELECT * FROM pages WHERE id=?", id))!;

test("a changed record: its rollups and formulas over them, copied into a number", async () => {
  const t = node("trigger.record.changed", { database: invoices, fields: ["close"] });
  const copy = node("action.record.update", { record: `{{${t.id}.record.id}}`, values: { snapshot: `{{${t.id}.record.fields.total}}` } });
  const { pageId } = await workflow("Snapshot", chain(t, copy));
  await update(first, { close: true });
  await drainWorkflows();
  const r = (await runsOf(pageId)).at(-1)!;
  assert.equal(r.status, "succeeded", r.error || "");
  assert.equal((await cells(first)).snapshot, 100);
  const shown = (await outputOf(r.id, copy.id)).record.fields;
  assert.deepEqual([shown.total, shown.count, shown.double], [100, 2, 200]);
  // The dry run on the same record.
  await act({ action: "workflow.test", pageId, mode: "dry", data: { kind: "record", rowId: first } });
  await drainWorkflows();
  const dry = (await runsOf(pageId)).at(-1)!;
  assert.equal(dry.mode, "dry");
  assert.equal(dry.status, "succeeded", dry.error || "");
  assert.equal((await outputOf(dry.id, copy.id)).wouldUpdate.cells.snapshot, 100);
  await act({ action: "workflow.pause", pageId });
});

test("find records: conditions, sort and values of rollups", async () => {
  const t = node("trigger.manual", { inputs: [] }, "Start");
  const find = node("action.record.find", { database: invoices, filter: { kind: "group", join: "and", rules: [{ kind: "condition", left: "total", op: "gt", value: "10" }] }, sort: { field: "total", direction: "asc" }, limit: 10 });
  const { pageId } = await workflow("Find", chain(t, find));
  await manual(pageId);
  await drainWorkflows();
  const r = (await runsOf(pageId)).at(-1)!;
  assert.equal(r.status, "succeeded", r.error || "");
  const out = z.object({ records: z.array(z.object({ id: z.string(), fields: z.object({ total: z.json().optional() }) })) }).parse(await outputOf(r.id, find.id));
  assert.deepEqual(out.records.map((x) => x.id), [small, first]);
  assert.deepEqual(out.records.map((x) => x.fields.total), [40, 100]);
});

test("over further databases, the same as the database view; nothing linked is 0", async () => {
  // A: 40 + 7; B has no VAT, its rollup is empty and counts as 0.
  assert.equal((await recordValue(owner, small))!.fields.gross, 47);
  assert.equal((await recordValue(owner, first))!.fields.gross, 107);
  assert.equal((await recordValue(owner, empty))!.fields.count, 0);
  const page = await pageOf(invoices);
  const fields = (await database(invoices)).fields,
    all = await rows(invoices);
  const whole = await relatedData(owner, page),
    some = await relatedForRows(owner, page, fields, all);
  for (const row of all) assert.deepEqual(computedCells(row, fields, some.related, some.relatedSchemas), computedCells(row, fields, whole.related, whole.relatedSchemas));
  assert.equal(some.related[items].length, 2, "only the linked records are read");
});

test("what the runner may not read stays closed: a hidden property, a private record, a private database", async () => {
  const d = await database(items);
  const hide = async (access?: Field["access"]) => {
    const now = await database(items);
    await act({ action: "database.update", pageId: items, version: now.version, fields: now.fields.map((f) => (f.id === "price" ? { ...f, access } : f)), views: d.views });
  };
  await hide({ read: "owners" });
  assert.notEqual((await recordValue(editor, first))?.fields.total, 100);
  assert.equal((await recordValue(owner, first))!.fields.total, 100);
  await hide(undefined);
  assert.equal((await recordValue(editor, first))!.fields.total, 100);
  await run("UPDATE rows SET access='private' WHERE id=?", b);
  assert.equal((await recordValue(editor, first))!.fields.total, 40, "as in the view of this person");
  await run("UPDATE rows SET access='inherit' WHERE id=?", b);
  // The items in a private space of the owner's.
  const secret = created.parse(await act({ action: "space.create", workspaceId: S.wid, name: "Private" })).id;
  await run("UPDATE spaces SET visibility='private' WHERE id=?", secret);
  await run("UPDATE pages SET space_id=? WHERE id=?", secret, items);
  assert.equal((await recordValue(editor, first))!.fields.total, undefined, "left out");
  assert.equal((await recordValue(null, first))!.fields.total, "#ACCESS");
  assert.equal((await recordValue(owner, first))!.fields.total, 100);
  await run("UPDATE pages SET space_id=? WHERE id=?", S.space, items);
});

test("find records does not probe a rollup hidden from the runner", async () => {
  const set = async (access?: Field["access"]) => {
    const now = await database(invoices);
    await act({ action: "database.update", pageId: invoices, version: now.version, fields: now.fields.map((f) => (f.id === "total" ? { ...f, access } : f)), views: now.views });
  };
  const t = node("trigger.manual", { inputs: [] }, "Start");
  const find = node("action.record.find", { database: invoices, filter: { kind: "group", join: "and", rules: [{ kind: "condition", left: "total", op: "gt", value: "10" }] }, limit: 10 });
  const { pageId } = await workflow("Probe", chain(t, find), editor);
  await manual(pageId, {}, editor);
  await drainWorkflows();
  assert.equal((await outputOf((await runsOf(pageId)).at(-1)!.id, find.id)).count, 2);
  await set({ read: "owners" });
  await manual(pageId, {}, editor);
  await drainWorkflows();
  assert.equal((await outputOf((await runsOf(pageId)).at(-1)!.id, find.id)).count, 0);
  await set(undefined);
});

test("a relation of a database to itself in a circle ends", async () => {
  const tasks = await makeDatabase("Circle", [{ id: "title", name: "Title", type: "text" }, { id: "n", name: "N", type: "number" }]);
  const now = await database(tasks);
  await act({
    action: "database.update",
    pageId: tasks,
    version: now.version,
    fields: [...now.fields, { id: "next", name: "Next", type: "relation", relationPage: tasks }, { id: "sum", name: "Sum", type: "rollup", relationField: "next", rollupField: "n", aggregate: "sum" }],
    views: now.views,
  });
  const x = await create(tasks, { title: "X", n: 1 }),
    y = await create(tasks, { title: "Y", n: 2, next: [x] });
  await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify({ title: "X", n: 1, next: [y] }), x);
  assert.equal((await recordValue(owner, x))!.fields.sum, 2);
  assert.equal((await recordValue(owner, y))!.fields.sum, 1);
});

test("a database rule's condition on a rollup", async () => {
  await act({
    action: "database.settings",
    pageId: invoices,
    settings: { automations: [{ id: "big", name: "Big", trigger: { type: "changed", field: "close" }, conditions: [{ field: "total", op: "gt", value: "50" }], actions: [{ type: "set", field: "note", value: "big" }] }] },
  });
  await update(small, { close: true });
  await update(first, { close: false });
  assert.equal((await cells(small)).note ?? "", "");
  assert.equal((await cells(first)).note, "big");
});
