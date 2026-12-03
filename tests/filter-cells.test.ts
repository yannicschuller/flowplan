// The values a record created through a filtered view gets (#828,
// lib/filter-cells.ts): only "and" conditions, one value per property,
// nothing computed, read-only, dated, relative or negated.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cellsFromFilters } from "../lib/filter-cells";
import { matchesFilterGroup, effectiveFilterGroup } from "../lib/database-filters";
import { THIS_RECORD } from "../lib/this-record";
import type { Field, Filter, FilterGroup, FilterNode, View } from "../lib/types";

const fields: Field[] = [
  { id: "title", name: "Title", type: "text" },
  { id: "status", name: "Status", type: "select", options: ["Todo", "Doing", "Done"] },
  { id: "tags", name: "Tags", type: "multiselect", options: ["A", "B", "C"] },
  { id: "who", name: "Assignee", type: "person" },
  { id: "team", name: "Team", type: "person", multiPerson: true },
  { id: "proj", name: "Project", type: "relation", relationPage: "p" },
  { id: "parent", name: "Parent", type: "relation", relationPage: "self", parent: true },
  { id: "done", name: "Done", type: "checkbox" },
  { id: "url", name: "Link", type: "url" },
  { id: "mail", name: "Mail", type: "email" },
  { id: "tel", name: "Phone", type: "phone" },
  { id: "note", name: "Note", type: "text" },
  { id: "n", name: "Points", type: "number" },
  { id: "due", name: "Due", type: "date" },
  { id: "calc", name: "Formula", type: "formula", formula: "1" },
  { id: "roll", name: "Rollup", type: "rollup" },
  { id: "made", name: "Created", type: "created_at" },
  { id: "by", name: "Created by", type: "created_by" },
  { id: "ai", name: "Summary", type: "text", ai: { prompt: "{Title}" } },
  { id: "list", name: "Checklist", type: "checklist" },
];
const c = (field: string, op: Filter["op"], value = "", extra: Partial<Filter> = {}): FilterNode => ({ kind: "condition", field, op, value, ...extra });
const group = (join: "and" | "or", ...rules: FilterNode[]): FilterGroup => ({ kind: "group", join, rules });
const view = (filterGroup: FilterGroup): Pick<View, "filters" | "filterGroup"> => ({ filters: [], filterGroup });
const cells = (g: FilterGroup, skip: string[] = []) => cellsFromFilters(fields, view(g), skip);

test("each property type gets the value its condition asks for", () => {
  const g = group(
    "and",
    c("status", "eq", "Doing"),
    c("tags", "eq", "A"),
    c("who", "eq", "u1"),
    c("team", "any_of", "", { values: ["u2"] }),
    c("proj", "all_of", "", { values: ["r1", "r2"] }),
    c("parent", "contains", "r9"),
    c("done", "checked"),
    c("url", "eq", "https://example.test"),
    c("mail", "eq", "a@example.test"),
    c("tel", "eq", "+49 1"),
    c("note", "eq", "hello"),
    c("n", "eq", "3.5"),
  );
  const out = cells(g);
  assert.deepEqual(out, {
    status: "Doing",
    tags: ["A"],
    who: "u1",
    team: ["u2"],
    proj: ["r1", "r2"],
    parent: ["r9"],
    done: true,
    url: "https://example.test",
    mail: "a@example.test",
    tel: "+49 1",
    note: "hello",
    n: 3.5,
  });
  // The record made with these values is shown by the view.
  assert.ok(matchesFilterGroup(out, g, fields));
  assert.deepEqual(cells(group("and", c("done", "unchecked"))), { done: false });
  // Select options as the property spells them; an unknown option is no value.
  assert.deepEqual(cells(group("and", c("status", "eq", "done"), c("tags", "eq", "b"))), { status: "Done", tags: ["B"] });
  assert.deepEqual(cells(group("and", c("status", "eq", "Gone"), c("tags", "all_of", "", { values: ["A", "Gone"] }))), {});
  assert.deepEqual(cells(group("and", c("status", "any_of", "", { values: ["Todo"] }))), { status: "Todo" });
});

test("only conditions joined with and; nothing under or", () => {
  const g = group(
    "and",
    c("status", "eq", "Todo"),
    group("and", c("who", "eq", "u1"), group("and", c("tags", "eq", "C"))),
    group("or", c("note", "eq", "x"), c("n", "eq", "1")),
  );
  assert.deepEqual(cells(g), { status: "Todo", who: "u1", tags: ["C"] });
  assert.deepEqual(cells(group("or", c("status", "eq", "Todo"), c("who", "eq", "u1"))), {});
  // A group with a single rule asks for it whatever its join.
  assert.deepEqual(cells(group("or", c("status", "eq", "Todo"))), { status: "Todo" });
  assert.deepEqual(cells(group("and", group("or", c("who", "eq", "u1"), group("and")))), { who: "u1" });
  // The old flat list counts as "and".
  assert.deepEqual(cellsFromFilters(fields, { filters: [{ field: "status", op: "eq", value: "Done" }] }), { status: "Done" });
  assert.equal(effectiveFilterGroup({ filters: [] }).rules.length, 0);
  assert.deepEqual(cellsFromFilters(fields, { filters: [] }), {});
});

test("two different values for one property are ambiguous; list conditions add up", () => {
  assert.deepEqual(cells(group("and", c("status", "eq", "Todo"), c("status", "eq", "Done"))), {});
  assert.deepEqual(cells(group("and", c("status", "eq", "Todo"), c("status", "eq", "todo"))), { status: "Todo" });
  assert.deepEqual(cells(group("and", c("n", "eq", "2"), c("n", "eq", "2.0"))), { n: 2 });
  assert.deepEqual(cells(group("and", c("note", "eq", "a"), c("note", "eq", "b"))), {});
  assert.deepEqual(cells(group("and", c("tags", "eq", "A"), c("tags", "eq", "B"))), { tags: ["A", "B"] });
  // "Is one of" with several values says nothing certain.
  assert.deepEqual(cells(group("and", c("tags", "any_of", "", { values: ["A", "B"] }), c("status", "any_of", "", { values: ["Todo", "Done"] }))), {});
  // One person or one parent only.
  assert.deepEqual(cells(group("and", c("who", "eq", "u1"), c("who", "eq", "u2"))), {});
  assert.deepEqual(cells(group("and", c("who", "all_of", "", { values: ["u1", "u2"] }))), {});
  assert.deepEqual(cells(group("and", c("team", "eq", "u1"), c("team", "eq", "u2"))), { team: ["u1", "u2"] });
  assert.deepEqual(cells(group("and", c("parent", "eq", "r1"), c("parent", "eq", "r2"))), {});
});

test("skipped: dates, relative and range conditions, negations, empties, computed, AI, read-only", () => {
  const g = group(
    "and",
    c("due", "eq", "2026-10-01"),
    c("due", "in_relative", "this_week", { timeZone: "Europe/Berlin" }),
    c("n", "between", "1", { to: "5" }),
    c("n", "gt", "1"),
    c("status", "neq", "Done"),
    c("tags", "none_of", "", { values: ["A"] }),
    c("who", "empty"),
    c("proj", "notempty"),
    c("note", "contains", "x"),
    c("note", "starts_with", "x"),
    c("url", "eq", ""),
    c("calc", "eq", "1"),
    c("roll", "eq", "1"),
    c("made", "eq", "2026-10-01"),
    c("by", "eq", "u1"),
    c("ai", "eq", "x"),
    c("list", "complete"),
    c("gone", "eq", "x"),
    c("n", "eq", "many"),
    c("proj", "eq", THIS_RECORD),
  );
  assert.deepEqual(cells(g), {});
  // Properties the person may not change or does not see.
  assert.deepEqual(cells(group("and", c("status", "eq", "Todo"), c("who", "eq", "u1")), ["who"]), { status: "Todo" });
});
