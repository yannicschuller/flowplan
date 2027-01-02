import { test } from "node:test";
import assert from "node:assert/strict";
import { cellLabel, linkedTitle, namedTitle } from "../lib/cell-label";
import { databaseGroups } from "../lib/database-groups";
import { recordNames } from "../lib/rollup-records";
import { formatFieldDate, formatFieldNumber } from "../lib/field-format";
import type { Field, Row } from "../lib/types";

// The timeline's labels beside a bar (components/database-timeline.tsx via
// database-view's valueText): a person property showed the raw user id
// ("FINISHING Gæt Landet · POST · cea38fa8-…") instead of the name.
const anna = "cea38fa8-8e61-4144-aa88-90f1d0c0ffee";
const ben = "1b0c0c4e-3f6e-4b44-9d43-2c2f1a6a7b10";
const members = [
  { id: anna, name: "Anna Schmidt" },
  { id: ben, name: "Ben Ito" },
];
const field = (f: Partial<Field> & Pick<Field, "id" | "type">): Field => ({ name: f.id, ...f }) as Field;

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

test("a linked record titled by a person is called by the name wherever it is named (#2081)", () => {
  const rel = field({ id: "rel", type: "relation", relationPage: "team" });
  const team = [field({ id: "who", type: "person" }), field({ id: "mail", type: "email" })];
  const related = { team: [{ id: "r1", cells: { who: anna } }, { id: "r2", cells: { who: [ben] } }, { id: "r3", cells: {} }] as unknown as Row[] };
  const ctx = { fields: [rel], related, schemas: { team }, members };
  assert.equal(cellLabel(rel, ["r1", "r2", "r3"], ctx), "Anna Schmidt, Ben Ito, Untitled");
  // The choices of a picker, a filter's words, a board's columns.
  assert.equal(linkedTitle(related.team[0], "team", ctx), "Anna Schmidt");
  const id = "0f0e0d0c-0b0a-4908-8706-050403020100";
  const one = { ...ctx, related: { team: [{ id, cells: { who: anna } } as unknown as Row] } };
  assert.equal(recordNames("rel", one, (_de, en) => en)(id), "Anna Schmidt");
  const rows = [{ id: "a", cells: { rel: ["r1"] } }] as unknown as Row[];
  assert.deepEqual(databaseGroups(rows, rel, related, members, (_de, en) => en, ctx).filter((g) => g.rows.length).map((g) => g.label), ["Anna Schmidt"]);
  // A title that is a linked record, and one that links to itself.
  const calls = [field({ id: "title", type: "relation", relationPage: "team" })];
  assert.equal(linkedTitle({ cells: { title: ["r1"] } }, "calls", { ...ctx, schemas: { team, calls } }), "Anna Schmidt");
  const loop = [field({ id: "title", type: "relation", relationPage: "loop" })];
  const self = { id: "l", cells: { title: ["l"] } };
  assert.equal(typeof linkedTitle(self, "loop", { related: { loop: [self] as unknown as Row[] }, schemas: { loop } }), "string");
});

test("a title in a file: people by name, dates and numbers as stored", () => {
  const who = [field({ id: "title", type: "person" })];
  assert.equal(namedTitle({ title: anna }, who, { members }), "Anna Schmidt");
  assert.equal(namedTitle({ title: anna }, who), "", "without members no id");
  assert.equal(namedTitle({ title: "2026-12-01" }, [field({ id: "title", type: "date" })]), "2026-12-01");
  assert.equal(namedTitle({ title: "Angebot" }, undefined), "Angebot");
});

test("selects as their labels, dates and numbers formatted, checkboxes named", () => {
  assert.equal(cellLabel(field({ id: "phase", type: "select", options: ["POST", "PRE"] }), "POST"), "POST");
  assert.equal(cellLabel(field({ id: "tags", type: "multiselect" }), ["A", "B"]), "A, B");
  const day = field({ id: "d", type: "date" });
  assert.equal(cellLabel(day, "2026-12-24", { zone: "UTC" }), formatFieldDate("2026-12-24", day, "UTC"));
  assert.notEqual(cellLabel(day, "2026-12-24", { zone: "UTC" }), "2026-12-24");
  const amount = field({ id: "n", type: "number", unit: "kg" });
  assert.equal(cellLabel(amount, 1234.5), formatFieldNumber(1234.5, amount));
  assert.match(cellLabel(amount, 1234.5), /kg/);
  assert.equal(cellLabel(field({ id: "done", name: "Fertig", type: "checkbox" }), true), "✓ Fertig");
  assert.equal(cellLabel(field({ id: "done", type: "checkbox" }), false), "");
  assert.equal(cellLabel(field({ id: "x", type: "text" }), "eine\nZeile"), "eine Zeile");
  assert.equal(cellLabel(field({ id: "x", type: "text" }), null), "");
});
