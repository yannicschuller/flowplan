// Descriptions of properties and views, and cells wrapped per column (#2136).
import { test } from "node:test";
import assert from "node:assert/strict";
import { field as fieldSchema, view as viewSchema } from "../lib/database-schema";
import { DESCRIPTION_MAX, withoutDescriptions } from "../lib/field-descriptions";
import { withWrap, wrapsColumn } from "../lib/wrap-columns";
import type { Field } from "../lib/types";

const base = { id: "table", name: "Table", type: "table" as const, filters: [], sorts: [] };

test("a column follows the table until it has a setting of its own", () => {
  assert.equal(wrapsColumn({}, "a"), false);
  assert.equal(wrapsColumn({ wrapCells: true }, "a"), true);
  assert.equal(wrapsColumn({ wrapCells: true, wrapFields: { a: false } }, "a"), false);
  assert.equal(wrapsColumn({ wrapFields: { a: true } }, "a"), true);
  assert.equal(wrapsColumn({ wrapFields: { a: true } }, "b"), false);
  // No property of the object itself.
  assert.equal(wrapsColumn({ wrapFields: {} }, "toString"), false);
});

test("setting a column back to the table's setting removes its entry", () => {
  assert.deepEqual(withWrap({}, "a", true), { a: true });
  assert.equal(withWrap({ wrapFields: { a: true } }, "a", false), undefined);
  assert.deepEqual(withWrap({ wrapCells: true, wrapFields: { b: false } }, "a", false), { a: false, b: false });
  assert.deepEqual(withWrap({ wrapCells: true, wrapFields: { a: false, b: false } }, "a", true), { b: false });
});

test("the schemas keep both settings and refuse what does not fit", () => {
  const view = viewSchema.parse({ ...base, description: "For the team", wrapFields: { notes: true } });
  assert.deepEqual([view.description, view.wrapFields], ["For the team", { notes: true }]);
  assert.equal(fieldSchema.parse({ id: "a", name: "A", type: "text", description: "What for" }).description, "What for");
  const long = "x".repeat(DESCRIPTION_MAX + 1);
  assert.equal(viewSchema.safeParse({ ...base, description: long }).success, false);
  assert.equal(fieldSchema.safeParse({ id: "a", name: "A", type: "text", description: long }).success, false);
  assert.equal(viewSchema.safeParse({ ...base, wrapFields: { notes: "yes" } }).success, false);
});

test("people outside get properties without their descriptions", () => {
  const fields: Field[] = [{ id: "a", name: "A", type: "text", description: "Internal note" }, { id: "b", name: "B", type: "text" }];
  assert.deepEqual(withoutDescriptions(fields), [{ id: "a", name: "A", type: "text" }, { id: "b", name: "B", type: "text" }]);
});
