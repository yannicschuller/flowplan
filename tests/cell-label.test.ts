import { test } from "node:test";
import assert from "node:assert/strict";
import { cellLabel, rollupNames } from "../modules/database-model/cell-label";
import { formatFieldDate, formatFieldNumber } from "../modules/database-model/field-format";
import type { Field } from "../modules/shared/types";

// The timeline's labels beside a bar (modules/databases/ui/database-timeline.tsx via
// database-view's valueText): a person property showed the raw user id
// ("FINISHING Gæt Landet · POST · cea38fa8-…") instead of the name.
const anna = "cea38fa8-8e61-4144-aa88-90f1d0c0ffee";
const ben = "1b0c0c4e-3f6e-4b44-9d43-2c2f1a6a7b10";
const members = [
  { id: anna, name: "Anna Schmidt" },
  { id: ben, name: "Ben Ito" },
];
const field = (f: Partial<Field> & Pick<Field, "id" | "type">): Field => ({ name: f.id, ...f });

test("people by name, never their ids", () => {
  const assignee = field({ id: "who", type: "person" });
  assert.equal(cellLabel(assignee, anna, { members }), "Anna Schmidt");
  assert.equal(cellLabel(assignee, [anna, ben], { members }), "Anna Schmidt, Ben Ito");
  assert.equal(cellLabel(assignee, "no-longer-a-member", { members }), "", "an unknown id is left out, not shown");
  assert.equal(cellLabel(field({ id: "by", type: "created_by" }), ben, { members }), "Ben Ito");
  assert.equal(cellLabel(field({ id: "ed", type: "updated_by" }), anna, { members }), "Anna Schmidt");
  assert.doesNotMatch(cellLabel(assignee, anna), /cea38fa8/, "without members still no id");
});

test("related records by title, sprints and files by name", () => {
  const rel = field({ id: "rel", type: "relation", relationPage: "db2" });
  const related = { db2: [{ id: "r1", cells: { title: "Druckerei" } }, { id: "r2", cells: { title: "" } }] };
  assert.equal(cellLabel(rel, ["r1", "r2", "gone"], { related }), "Druckerei, Untitled, Not available");
  assert.equal(cellLabel(field({ id: "sp", type: "sprint" }), "s1", { sprints: [{ id: "s1", name: "Sprint 4" }] }), "Sprint 4");
  assert.equal(cellLabel(field({ id: "f", type: "files" }), ["/api/files/abc"], { files: [{ url: "/api/files/abc", name: "plan.pdf" }] }), "plan.pdf");
});

test("an export without the sprints' names keeps what a rollup lists", () => {
  const fields = [field({ id: "rel", type: "relation", relationPage: "db2" })],
    rollup = field({ id: "ro", type: "rollup", relationField: "rel", rollupField: "sp", rollup: "original" } as Partial<Field> & Pick<Field, "id" | "type">),
    schemas = { db2: [field({ id: "title", type: "text" }), field({ id: "sp", type: "sprint" })] };
  assert.equal(rollupNames(rollup, ["s1"], { fields, schemas }), null);
  assert.equal(rollupNames(rollup, ["s1"], { fields, schemas, sprints: [{ id: "s1", name: "Sprint 4" }] }), "Sprint 4");
});

test("selects as their labels, dates and numbers formatted, checkboxes named", () => {
  assert.equal(cellLabel(field({ id: "phase", type: "select", options: ["POST", "PRE"] }), "POST"), "POST");
  assert.equal(cellLabel(field({ id: "tags", type: "multiselect" }), ["A", "B"]), "A, B");
  const day = field({ id: "d", type: "date" });
  assert.equal(cellLabel(day, "2026-12-24", { zone: "UTC" }), formatFieldDate("2026-12-24", day, "UTC"));
  assert.equal(cellLabel(day, "2026-12-24", { zone: "UTC" }), "2026-12-24");
  assert.equal(cellLabel(day, "2026-12-24T18:30Z", { zone: "Asia/Tokyo" }), "2026-12-25 03:30");
  const amount = field({ id: "n", type: "number", unit: "kg" });
  assert.equal(cellLabel(amount, 1234.5), formatFieldNumber(1234.5, amount));
  assert.match(cellLabel(amount, 1234.5), /kg/);
  assert.equal(cellLabel(field({ id: "done", name: "Fertig", type: "checkbox" }), true), "✓ Fertig");
  assert.equal(cellLabel(field({ id: "done", type: "checkbox" }), false), "");
  assert.equal(cellLabel(field({ id: "x", type: "text" }), "eine\nZeile"), "eine Zeile");
  assert.equal(cellLabel(field({ id: "x", type: "text" }), null), "");
});
