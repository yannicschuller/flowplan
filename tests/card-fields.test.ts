// Issue #130: board and gallery cards show every visible property that has a
// value; empty ones and skipped ones take no slot.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cardFields, cardRows, listFields } from "../lib/card-fields";
import type { Field } from "../lib/types";

const f = (id: string, type: Field["type"] = "text"): Field => ({ id, name: id, type });
const fields = [f("title"), f("empty"), f("due", "date"), f("a"), f("b"), f("count", "number"), f("done", "checkbox"), f("tags", "multiselect"), f("c")];

test("empty properties and the footer date take no slot", () => {
  const cells = { title: "Card", empty: " ", due: "2026-11-06", a: "A", b: "B", count: 0, done: false, tags: [], c: "C" };
  assert.deepEqual(
    cardFields(fields, cells, ["title", "due"]).map((x) => x.id),
    ["a", "b", "count", "done", "c"],
  );
});

// #1823: a checkbox the view shows is on every card, ticked or not; a
// list's line leaves out what is not ticked.
test("an unticked checkbox shows on cards, not in a list", () => {
  const list = [f("done", "checkbox"), f("note")];
  assert.deepEqual(cardFields(list, { note: "N" }).map((x) => x.id), ["done", "note"]);
  assert.deepEqual(cardFields(list, { note: "N", done: false }, [], { unticked: false }).map((x) => x.id), ["note"]);
  assert.deepEqual(cardFields(list, { note: "N", done: true }, [], { unticked: false }).map((x) => x.id), ["done", "note"]);
});

test("cards show every property with a value", () => {
  const cells = { title: "Card", empty: "x", due: "2026-11-06", a: "A", b: "B", count: 3, done: true, tags: ["x"], c: "C" };
  assert.equal(cardFields(fields, cells, ["title"]).length, 8);
  assert.deepEqual(cardFields(fields, cells, [undefined]).map((x) => x.id)[0], "title");
});

// #1014: fixed lines in a fixed order – related records, people, dates,
// the rest – whatever order the view lists the properties in.
test("card lines: relations, people, dates, then the rest; empty kinds take none", () => {
  const list = [f("note"), f("due", "date"), f("team", "person"), f("project", "relation"), f("by", "created_by"), f("made", "created_at"), f("tags", "multiselect")];
  assert.deepEqual(
    cardRows(list).map((row) => [row.kind, row.fields.map((x) => x.id)]),
    [
      ["relation", ["project"]],
      ["people", ["team", "by"]],
      ["date", ["due", "made"]],
      ["other", ["note", "tags"]],
    ],
  );
  assert.deepEqual(cardRows([f("note")]).map((row) => row.kind), ["other"]);
  assert.deepEqual(cardRows([]), []);
});

test("a list's line keeps the properties placed before the title before it (#2074)", () => {
  const list = (order: string[]) => order.map((id) => ({ id, name: id, type: "text" as const }));
  const cells = { title: "T", icon: "I", note: "N", empty: "" };
  const ids = (order: string[]) => {
    const { before, after } = listFields(list(order), cells, "title");
    return [before.map((f) => f.id), after.map((f) => f.id)];
  };
  assert.deepEqual(ids(["icon", "title", "empty", "note"]), [["icon"], ["note"]]);
  assert.deepEqual(ids(["title", "icon", "note"]), [[], ["icon", "note"]]);
  assert.deepEqual(ids(["empty", "title"]), [[], []]);
  assert.deepEqual(ids(["icon", "note"]), [[], ["icon", "note"]], "without the title nothing is before it");
});
