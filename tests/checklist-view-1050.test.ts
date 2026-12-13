// The "Checkliste" view (#1050, modules/database-model/checklist-view.ts): which databases get
// it, grouping by a select property, the done records folded at the end,
// the "+ Hinzufügen" line's values, the bulk actions on done records and
// who may tick.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canTick,
  checklistBulkCommands,
  checklistCanAdd,
  checklistConfig,
  checklistFoldedByDefault,
  checklistNewRecord,
  checklistRule,
  checklistSections,
  doneFoldKey,
  groupFoldKeyOf,
  isTicked,
  offersChecklist,
  tickValue,
} from "../modules/database-model/checklist-view";
import { view as viewSchema } from "../modules/databases/database-schema";
import { VIEW_LAYOUTS, setViewInput } from "../modules/mcp/mcp-structure";
import { feedbackArea } from "../modules/app-shell/feedback";
import { ROWS_BULK_MAX } from "../modules/shared/bulk-limits";
import type { Field, Row, View } from "../modules/shared/types";

const fields: Field[] = [
  { id: "title", name: "Item", type: "text" },
  { id: "done", name: "Done", type: "checkbox" },
  { id: "aisle", name: "Aisle", type: "select", options: ["Produce", "Dairy", "Bakery"] },
  { id: "location", name: "Location", type: "select", options: ["Home", "Chalet"] },
  { id: "qty", name: "Quantity", type: "text" },
  { id: "tags", name: "Tags", type: "multiselect", options: ["a", "b"] },
];
const row = (id: string, cells: Row["cells"], extra: Partial<Row> = {}): Row => ({
  id,
  page_id: "db",
  cells: { title: id, ...cells },
  position: 0,
  created_at: "2026-12-01 10:00:00",
  updated_at: "2026-12-01 10:00:00",
  created_by: "u",
  updated_by: "u",
  version: 1,
  ...extra,
});
const view = (extra: Partial<View> = {}): View => ({ id: "list", name: "Groceries", type: "checklist", filters: [], sorts: [], ...extra });
const rule = checklistRule(fields)!;

test("only task databases get a checklist: a done checkbox or a status with a done option", () => {
  assert.deepEqual({ field: rule.field.id, done: rule.done, open: rule.open }, { field: "done", done: true, open: false });
  const status: Field[] = [
    { id: "title", name: "Task", type: "text" },
    { id: "status", name: "Status", type: "select", options: ["Next", "Waiting", "Done", "Cancelled"] },
  ];
  const byStatus = checklistRule(status, { done: { field: "status", values: ["Done", "Cancelled"] } })!;
  assert.equal(byStatus.done, "Done");
  assert.equal(byStatus.open, "Next");
  assert.equal(tickValue(byStatus, true), "Done");
  assert.equal(tickValue(byStatus, false), "Next");
  // Every done option counts as ticked.
  assert.equal(isTicked(byStatus, { cells: { status: "Cancelled" } }), true);
  assert.equal(isTicked(byStatus, { cells: { status: "Waiting" } }), false);
  assert.equal(offersChecklist([{ id: "title", name: "Name", type: "text" }, { id: "n", name: "Notes", type: "text" }]), false);
  assert.equal(offersChecklist(fields), true);
  assert.equal(checklistRule([{ id: "title", name: "Name", type: "text" }]), null);
});

test("groups follow the select's option order, records without a value last, empty options unless hidden", () => {
  const rows = [row("milk", { aisle: "Dairy" }), row("bread", { aisle: "Bakery" }), row("pen", {}), row("apples", { aisle: "Produce" }), row("cheese", { aisle: "Dairy" })];
  const { sections, grouped } = checklistSections(rows, fields, view({ groupBy: "aisle" }), rule, { t: (_de, en) => en });
  assert.equal(grouped, true);
  assert.deepEqual(sections.map((s) => s.label), ["Produce", "Dairy", "Bakery", "No group"]);
  assert.deepEqual(sections[1].open.map((r) => r.id), ["milk", "cheese"]);
  assert.equal(sections[3].value, null);
  // An option without records shows (to add to it) unless the view hides empty groups.
  const few = [row("milk", { aisle: "Dairy" })];
  assert.deepEqual(checklistSections(few, fields, view({ groupBy: "aisle" }), rule).sections.map((s) => s.key).length, 3);
  const hidden = checklistSections(few, fields, view({ groupBy: "aisle", groupSettings: { hideEmpty: true, sort: "manual", collapsed: [] } }), rule);
  assert.deepEqual(hidden.sections.map((s) => s.label), ["Dairy"]);
  // Only a select groups a checklist; anything else is one list.
  const byTags = checklistSections(rows, fields, view({ groupBy: "tags" }), rule);
  assert.equal(byTags.grouped, false);
  assert.equal(byTags.sections.length, 1);
  assert.equal(byTags.sections[0].open.length, 5);
});

test("done records fold at the end of their group or of the view, in the view's order", () => {
  const rows = [
    row("a", { aisle: "Dairy", done: true }),
    row("b", { aisle: "Dairy" }),
    row("c", { aisle: "Produce", done: true }),
    row("d", { aisle: "Dairy", done: true }),
    row("e", { aisle: "Produce" }),
  ];
  const perGroup = checklistSections(rows, fields, view({ groupBy: "aisle" }), rule);
  const dairy = perGroup.sections.find((s) => s.label === "Dairy")!;
  assert.deepEqual(dairy.open.map((r) => r.id), ["b"]);
  assert.deepEqual(dairy.done.map((r) => r.id), ["a", "d"]);
  assert.deepEqual(perGroup.done, []);
  const atEnd = checklistSections(rows, fields, view({ groupBy: "aisle", checklist: { completed: "end" } }), rule);
  assert.ok(atEnd.sections.every((s) => s.done.length === 0));
  assert.deepEqual(atEnd.done.map((r) => r.id), ["a", "c", "d"]);
  // Not grouped: one list, done ones apart.
  const plain = checklistSections(rows, fields, view(), rule);
  assert.deepEqual(plain.sections[0].open.map((r) => r.id), ["b", "e"]);
  assert.deepEqual(plain.sections[0].done.map((r) => r.id), ["a", "c", "d"]);
  // Unticking moves a record back up: it is open again where the view puts it.
  const unticked = rows.map((r) => (r.id === "a" ? { ...r, cells: { ...r.cells, done: false } } : r));
  assert.deepEqual(checklistSections(unticked, fields, view(), rule).sections[0].open.map((r) => r.id), ["a", "b", "e"]);
  // Fold state: done parts folded until opened, groups open until folded.
  assert.equal(checklistFoldedByDefault(doneFoldKey("x")), true);
  assert.equal(checklistFoldedByDefault(groupFoldKeyOf("x")), false);
});

test("the settings live in the view: defaults, schema, at most three small properties", () => {
  assert.deepEqual(checklistConfig(view()), { meta: [], completed: "group" });
  assert.deepEqual(checklistConfig(view({ checklist: { meta: ["qty"] } })), { meta: ["qty"], completed: "group" });
  assert.equal(viewSchema.safeParse(view({ groupBy: "aisle", checklist: { meta: ["qty", "aisle"], completed: "end" } })).success, true);
  assert.equal(viewSchema.safeParse(view({ checklist: { meta: ["a", "b", "c", "d"] } })).success, false);
  assert.equal(viewSchema.safeParse({ ...view(), checklist: { completed: "middle" } }).success, false);
  // The view type everywhere view types are listed: MCP set_view and feedback areas.
  assert.ok(VIEW_LAYOUTS.includes("checklist"));
  assert.equal(setViewInput.safeParse({ databaseId: "8f1d5a52-6b0e-4a39-9d4c-3c2a1f0b7e11", type: "checklist", groupBy: "Aisle", settings: { checklist: { meta: ["Quantity"], completed: "end" } } }).success, true);
  assert.equal(feedbackArea({ screen: "page", pageKind: "database", viewType: "checklist" }), "database (checklist view)");
});

test("+ Add: the title, the group's value and the values the view's filters ask for", () => {
  const filtered = view({
    groupBy: "aisle",
    filters: [{ field: "location", op: "eq", value: "Chalet" }],
  });
  const added = checklistNewRecord(fields, filtered, "  Butter ", { value: "Dairy" });
  assert.deepEqual(added.cells, { title: "Butter", aisle: "Dairy" });
  assert.deepEqual(added.filterCells, { location: "Chalet" });
  // "No group": no value for the group property.
  assert.deepEqual(checklistNewRecord(fields, filtered, "Pen", { value: null }).cells, { title: "Pen" });
  // The group wins over a filter on the same property.
  const onAisle = view({ groupBy: "aisle", filters: [{ field: "aisle", op: "eq", value: "Dairy" }] });
  assert.deepEqual(checklistNewRecord(fields, onAisle, "Milk", { value: "Bakery" }), { cells: { title: "Milk", aisle: "Bakery" }, filterCells: {} });
  // A filter on a property this person may not change is left to the server's defaults.
  assert.deepEqual(checklistNewRecord(fields, filtered, "Butter", { value: "Dairy" }, ["location"]).filterCells, {});
  // Not grouped: only the title (and the filters).
  assert.deepEqual(checklistNewRecord(fields, view({ filters: [{ field: "location", op: "eq", value: "Home" }] }), "Soap", null), {
    cells: { title: "Soap" },
    filterCells: { location: "Home" },
  });
  // A date or number title needs the record's own editor.
  assert.equal(checklistCanAdd(fields), true);
  assert.equal(checklistCanAdd([{ id: "when", name: "When", type: "date" }, ...fields.slice(1)]), false);
});

test("ticking needs edit rights on the database, the record and the done property", () => {
  const r = row("milk", {});
  assert.equal(canTick(r, { editable: true }, rule), true);
  assert.equal(canTick(r, { editable: false }, rule), false);
  assert.equal(canTick({ ...r, role: "viewer" }, { editable: true }, rule), false);
  assert.equal(canTick(r, { editable: true, readOnlyFields: ["done"] }, rule), false);
  assert.equal(canTick(r, { editable: true, readOnlyFields: ["qty"] }, rule), true);
});

test("bulk actions on done records: rows.bulk online, one queued change each offline, only what this person may change", () => {
  const done = [row("a", { done: true }, { version: 3 }), row("b", { done: true }, { version: 5, role: "viewer" }), row("c", { done: true }, { version: 7 })];
  const online = { editable: true, online: true };
  assert.deepEqual(checklistBulkCommands("reopen", done, rule, online), [
    { action: "rows.bulk", operation: "update", rows: [{ id: "a", version: 3 }, { id: "c", version: 7 }], cells: { done: false } },
  ]);
  assert.deepEqual(checklistBulkCommands("delete", done, rule, online), [
    { action: "rows.bulk", operation: "delete", rows: [{ id: "a", version: 3 }, { id: "c", version: 7 }] },
  ]);
  // Offline: rows.bulk is not queued; each change waits in the offline queue.
  assert.deepEqual(checklistBulkCommands("reopen", done, rule, { ...online, online: false }), [
    { action: "row.update", rowId: "a", version: 3, cells: { done: false } },
    { action: "row.update", rowId: "c", version: 7, cells: { done: false } },
  ]);
  assert.deepEqual(checklistBulkCommands("delete", done, rule, { ...online, online: false }), [
    { action: "row.delete", rowId: "a" },
    { action: "row.delete", rowId: "c" },
  ]);
  // A status: "Mark all as open" sets its first open option.
  const status: Field[] = [{ id: "title", name: "Task", type: "text" }, { id: "status", name: "Status", type: "select", options: ["Open", "Done"] }];
  const statusRule = checklistRule(status)!;
  assert.deepEqual(checklistBulkCommands("reopen", [row("x", { status: "Done" })], statusRule, online)[0].cells, { status: "Open" });
  // Viewers get nothing; a read-only done property still lets records be deleted, not reopened.
  assert.deepEqual(checklistBulkCommands("delete", done, rule, { editable: false, online: true }), []);
  assert.deepEqual(checklistBulkCommands("reopen", done, rule, { editable: true, online: true, readOnlyFields: ["done"] }), []);
  assert.equal(checklistBulkCommands("delete", done, rule, { editable: true, online: true, readOnlyFields: ["done"] }).length, 1);
  // Large lists in batches the server takes at once.
  const many = Array.from({ length: ROWS_BULK_MAX + 3 }, (_, i) => row(`r${i}`, { done: true }));
  const batches = checklistBulkCommands("delete", many, rule, online);
  assert.deepEqual(batches.map((b) => {
    assert.ok(Array.isArray(b.rows));
    return b.rows.length;
  }), [ROWS_BULK_MAX, 3]);
});
