// Databases on phones (#992): which properties the cards and the quick-add
// sheet show, the direction lock and outcome of swipes, what a swipe to the
// right changes, the record pager, the "Tabelle" switch per view and the
// active filters as chips (lib/database-phone.ts). Also: the view setting
// "Auf dem Handy zeigen" is optional and bounded in the view schema.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PHONE_CARD_MAX,
  addDays,
  draftTime,
  filterChipText,
  filterSentence,
  minuteChoices,
  quickDates,
  twelveHours,
  withDay,
  withTime,
  filterChips,
  groupFoldKey,
  groupFoldsView,
  pagerPosition,
  phoneCardFields,
  phoneTableViews,
  quickAddCells,
  quickAddFields,
  showsPhoneTable,
  swipeAxis,
  swipeOutcome,
  swipeRightChange,
  withPhoneTable,
  withoutFilterChip,
} from "../lib/database-phone";
import { view as viewSchema } from "../lib/database-schema";
import type { Field, FilterGroup } from "../lib/types";

const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "notes", name: "Notizen", type: "text" },
  { id: "tags", name: "Schlagwörter", type: "multiselect", options: ["a", "b"] },
  { id: "done", name: "Erledigt", type: "checkbox" },
  { id: "owner", name: "Person", type: "person" },
  { id: "due", name: "Fällig", type: "date" },
  { id: "kind", name: "Art", type: "select", options: ["x", "y"] },
  { id: "status", name: "Status", type: "select", options: ["Offen", "In Arbeit", "Erledigt"] },
  { id: "total", name: "Summe", type: "formula", formula: "1" },
];
const full = { cells: { title: "A", tags: ["a"], done: true, owner: "u1", due: "2026-12-01", kind: "x", status: "Offen" } };

test("cards pick status, date, person and checkbox in that order", () => {
  const picked = phoneCardFields({}, fields, [], [full]).map((f) => f.id);
  assert.deepEqual(picked, ["status", "due", "owner", "done"]);
  assert.equal(picked.length, PHONE_CARD_MAX);
});

test("the automatic choice skips hidden properties and those empty in every record", () => {
  const rows = [{ cells: { title: "A", tags: ["a"], owner: "u1", status: "" } }, { cells: { title: "B", done: false } }];
  // status is empty, due has no value, done is unticked everywhere (empty for a checkbox), owner hidden.
  assert.deepEqual(phoneCardFields({}, fields, ["owner"], rows).map((f) => f.id), ["tags"]);
});

test("a status select goes before another select, wherever it stands", () => {
  const picked = phoneCardFields({}, fields, ["due", "owner", "done", "tags"], [full]).map((f) => f.id);
  assert.deepEqual(picked, ["status"]);
});

test("the view's own choice wins: existing properties, no title, no repeats, at most four", () => {
  assert.deepEqual(
    phoneCardFields({ phoneFields: ["title", "notes", "gone", "notes", "kind", "due", "owner", "tags"] }, fields, [], []).map((f) => f.id),
    ["notes", "kind", "due", "owner"],
  );
  // An empty choice shows the title alone.
  assert.deepEqual(phoneCardFields({ phoneFields: [] }, fields, [], [full]), []);
});

test("quick add offers the most important properties that can be typed", () => {
  // No records yet: nothing is skipped as empty; at most three.
  assert.deepEqual(quickAddFields({}, fields, []).map((f) => f.id), ["status", "due", "owner"]);
  // Read-only for this person and computed ones are left out.
  assert.deepEqual(quickAddFields({}, fields, [], ["status"]).map((f) => f.id), ["kind", "due", "owner"]);
  assert.deepEqual(quickAddFields({ phoneFields: ["total", "notes"] }, fields, []).map((f) => f.id), ["notes"]);
});

test("quick-add cells: the trimmed title and only values that are set", () => {
  assert.deepEqual(quickAddCells(fields, "  Brot kaufen ", { status: "Offen", due: "", owner: null, total: 3, nope: 1, done: false }), {
    title: "Brot kaufen",
    status: "Offen",
  });
  assert.deepEqual(quickAddCells(fields, "   ", { tags: ["a"] }), { tags: ["a"] });
});

test("the direction lock: undecided within the slop, sideways only when clearly so", () => {
  assert.equal(swipeAxis(4, 3), null);
  assert.equal(swipeAxis(30, 5), "x");
  assert.equal(swipeAxis(-30, 5), "x");
  assert.equal(swipeAxis(5, 30), "y");
  // Diagonal counts as a scroll: a card never acts during a vertical scroll.
  assert.equal(swipeAxis(20, 19), "y");
});

test("a swipe acts beyond the threshold, or as a fast flick from half of it", () => {
  assert.equal(swipeOutcome(130, 360), "primary");
  assert.equal(swipeOutcome(-130, 360), "reveal");
  assert.equal(swipeOutcome(60, 360), "none");
  assert.equal(swipeOutcome(70, 360, 1), "primary");
  assert.equal(swipeOutcome(-70, 360, -1), "reveal");
  assert.equal(swipeOutcome(30, 360, 2), "none");
});

test("a swipe to the right ticks the checkbox, or unticks it", () => {
  const card = phoneCardFields({}, fields, [], [full]);
  assert.deepEqual(swipeRightChange(fields, card, { cells: {} }), { field: fields[3], value: true, kind: "complete" });
  assert.deepEqual(swipeRightChange(fields, card, { cells: { done: true } }), { field: fields[3], value: false, kind: "reopen" });
});

test("without a checkbox a swipe to the right sets the next status, after the last the first", () => {
  const noBox = fields.filter((f) => f.type !== "checkbox");
  const card = phoneCardFields({}, noBox, [], [full]);
  assert.deepEqual(swipeRightChange(noBox, card, { cells: { status: "Offen" } })?.value, "In Arbeit");
  assert.deepEqual(swipeRightChange(noBox, card, { cells: { status: "Erledigt" } })?.value, "Offen");
  assert.deepEqual(swipeRightChange(noBox, card, { cells: {} })?.value, "Offen");
  // A status this person may not change: nothing to do.
  assert.equal(swipeRightChange(noBox, card, { cells: {} }, undefined, ["status", "kind"]), null);
  assert.equal(swipeRightChange([fields[0], fields[1]], [], { cells: {} }), null);
});

test("the pager: position, total and neighbours in the view's order", () => {
  assert.deepEqual(pagerPosition(["a", "b", "c"], "b"), { index: 1, total: 3, previous: "a", next: "c" });
  assert.deepEqual(pagerPosition(["a", "b", "a"], "a"), { index: 0, total: 2, previous: null, next: "b" });
  assert.equal(pagerPosition(["a"], "z"), null);
});

test("'Tabelle' is remembered per view; '*' shows every view as a table", () => {
  assert.deepEqual(phoneTableViews(null), []);
  assert.deepEqual(phoneTableViews("{bad"), []);
  assert.deepEqual(phoneTableViews('["v1",3,"v2"]'), ["v1", "v2"]);
  assert.equal(showsPhoneTable(["v1"], "v1"), true);
  assert.equal(showsPhoneTable(["v1"], "v2"), false);
  assert.equal(showsPhoneTable(["*"], "v2"), true);
  assert.deepEqual(withPhoneTable(["v1"], "v2", true), ["v1", "v2"]);
  assert.deepEqual(withPhoneTable(["v1", "v2"], "v1", false), ["v2"]);
});

test("group folds are stored under the view with keys of at most 100 characters", () => {
  assert.equal(groupFoldsView("abc"), "groups:abc");
  assert.equal(groupFoldKey('"Offen"'), '"Offen"');
  const long = groupFoldKey("x".repeat(500));
  assert.ok(long.length <= 100);
  assert.notEqual(long, groupFoldKey("x".repeat(499) + "y"));
});

test("active filters as chips: top-level conditions, removable one by one", () => {
  const group: FilterGroup = {
    kind: "group",
    join: "and",
    rules: [
      { kind: "condition", field: "status", op: "eq", value: "Offen" },
      { kind: "group", join: "or", rules: [] },
      { kind: "condition", field: "owner", op: "neq", value: "u1" },
      { kind: "condition", field: "due", op: "empty", value: "" },
    ],
  };
  const chips = filterChips(group);
  assert.deepEqual(chips.map((c) => c.index), [0, 2, 3]);
  const t = (de: string) => de;
  assert.deepEqual(
    chips.map((c) => filterChipText(c, fields, t, [{ id: "u1", name: "Ana" }])),
    ["Status: Offen", "Person ≠ Ana", "Fällig: leer"],
  );
  assert.deepEqual(withoutFilterChip(group, 2).rules.length, 3);
  assert.equal(withoutFilterChip(group, 2).rules.some((r) => r.kind === "condition" && r.field === "owner"), false);
});

test("the view schema takes 'Auf dem Handy zeigen' as an optional list of at most four", () => {
  const base = { id: "v", name: "Tabelle", type: "table", filters: [], sorts: [] };
  assert.equal(viewSchema.safeParse(base).success, true);
  assert.equal(viewSchema.safeParse({ ...base, phoneFields: ["a", "b"] }).success, true);
  assert.equal(viewSchema.safeParse({ ...base, phoneFields: ["a", "b", "c", "d", "e"] }).success, false);
  assert.equal(viewSchema.safeParse({ ...base, phoneFields: [""] }).success, false);
});

test("filter conditions as sentences for the phone's filter sheet", () => {
  const group: FilterGroup = {
    kind: "group",
    join: "and",
    rules: [
      { kind: "condition", field: "status", op: "neq", value: "Erledigt" },
      { kind: "condition", field: "owner", op: "any_of", value: "", values: ["u1", "u2"] },
      { kind: "condition", field: "due", op: "empty", value: "" },
      { kind: "condition", field: "due", op: "in_relative", value: "this_week" },
    ],
  };
  const chips = filterChips(group);
  const de = (d: string) => d;
  const en = (_: string, e: string) => e;
  const people = [{ id: "u1", name: "Ana" }, { id: "u2", name: "Ben" }];
  assert.deepEqual(
    chips.map((c) => filterSentence(c, fields, de, people)),
    ["Status ist nicht Erledigt", "Person ist eines von Ana, Ben", "Fällig ist leer", filterChipText(chips[3], fields, de, people)],
  );
  assert.equal(filterSentence(chips[0], fields, en), "Status is not Erledigt");
  // A condition still without a value reads as unfinished, not as "is ".
  assert.equal(filterSentence({ index: 0, field: "status", condition: { kind: "condition", field: "status", op: "eq", value: "" } }, fields, de), "Status ist …");
});

test("the date sheet: quick choices, days across months, the time kept", () => {
  // Tuesday, 8 December 2026.
  assert.deepEqual(quickDates("2026-12-08"), { today: "2026-12-08", tomorrow: "2026-12-09", nextWeek: "2026-12-14" });
  assert.equal(quickDates("2026-12-08", "sunday").nextWeek, "2026-12-13");
  // On the first day of a week, "next week" is a week later, not today.
  assert.equal(quickDates("2026-12-14").nextWeek, "2026-12-21");
  assert.equal(quickDates("2026-12-13", "sunday").nextWeek, "2026-12-20");
  assert.equal(quickDates("2026-12-31").tomorrow, "2027-01-01");
  assert.equal(addDays("2028-02-28", 1), "2028-02-29");
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  assert.equal(withDay("2026-12-08T14:30", "2026-12-24"), "2026-12-24T14:30");
  assert.equal(withDay("2026-12-08", "2026-12-24"), "2026-12-24");
  assert.equal(withDay("", "2026-12-24"), "2026-12-24");
  assert.deepEqual(draftTime("2026-12-08T09:05"), { hour: 9, minute: 5 });
  assert.equal(draftTime("2026-12-08"), null);
  assert.equal(withTime("2026-12-08", "2026-01-01", 9, 0), "2026-12-08T09:00");
  assert.equal(withTime("2026-12-08T09:00", "2026-01-01", 21, 7), "2026-12-08T21:07");
  // Without a date yet: today's.
  assert.equal(withTime("", "2026-01-01", 9, 30), "2026-01-01T09:30");
});

test("the date sheet reads the property's clock, then the person's, then the language's", () => {
  assert.equal(twelveHours("24", 12, true), false);
  assert.equal(twelveHours("12", 24, false), true);
  assert.equal(twelveHours(undefined, 12, false), true);
  assert.equal(twelveHours(undefined, 24, true), false);
  assert.equal(twelveHours(undefined, null, true), true);
  assert.equal(twelveHours(undefined, null, false), false);
  assert.deepEqual(minuteChoices(), [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55]);
  assert.deepEqual(minuteChoices(7).slice(0, 4), [0, 5, 7, 10]);
  assert.equal(minuteChoices(15).length, 12);
});

test("a condition still without a value gets no chip; valueless ones do", async () => {
  const { filterChips } = await import("../lib/database-phone");
  const chips = filterChips({
    kind: "group",
    join: "and",
    rules: [
      { kind: "condition", field: "title", op: "contains", value: "" },
      { kind: "condition", field: "status", op: "is", value: "Offen" },
      { kind: "condition", field: "due", op: "empty", value: "" },
    ],
  } as never);
  assert.deepEqual(chips.map((c) => c.index), [1, 2]);
});
