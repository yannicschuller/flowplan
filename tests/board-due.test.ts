// The board of My tasks (#564, lib/board-due.ts): the date a card gets when
// it is moved to another column.
import { test } from "node:test";
import assert from "node:assert/strict";
import { canDrag, columnOf, dropDue, moveTargets, shiftDay, takesDrop, DROP_TARGETS } from "../lib/board-due";
import { groupByDue } from "../lib/due-groups";

const today = "2026-11-26";

test("each column's date", () => {
  assert.equal(dropDue("Heute", "2026-11-20", today), today);
  assert.equal(dropDue("Heute", null, today), today);
  // "Nächste 7 Tage": tomorrow.
  assert.equal(dropDue("Nächste 7 Tage", null, today), "2026-11-27");
  assert.equal(dropDue("Nächste 7 Tage", today, today), "2026-11-27");
  assert.equal(dropDue("Nächste 7 Tage", "2027-01-15", today), "2026-11-27");
  // "Später": the first day after the next 7 days.
  assert.equal(dropDue("Später", today, today), "2026-12-04");
  assert.equal(dropDue("Später", null, today), "2026-12-04");
  assert.equal(dropDue("Ohne Datum", "2026-11-20", today), null);
});

test("the same column, Überfällig and Erledigt change nothing", () => {
  assert.equal(dropDue("Nächste 7 Tage", "2026-11-30", today), undefined, "already within the next 7 days: kept");
  assert.equal(dropDue("Später", "2027-03-01", today), undefined, "already later: kept");
  assert.equal(dropDue("Heute", today, today), undefined);
  assert.equal(dropDue("Ohne Datum", null, today), undefined);
  assert.equal(dropDue("Überfällig", today, today), undefined);
  assert.equal(dropDue("Erledigt", today, today), undefined);
  assert.equal(dropDue("Unbekannt", today, today), undefined);
  assert.deepEqual(DROP_TARGETS, ["Heute", "Nächste 7 Tage", "Später", "Ohne Datum"]);
});

test("a dropped card lands in the column it was dropped on, as the list groups it", () => {
  for (const due of [null, "2026-11-01", today, "2026-11-29", "2027-05-01"])
    for (const column of DROP_TARGETS) {
      const next = dropDue(column, due, today);
      const after = next === undefined ? due : next;
      assert.equal(columnOf(after, today), column, `${due} → ${column}`);
      // The same grouping as the list's (lib/due-groups.ts).
      assert.equal(groupByDue([{ checked: false, due: after }], today)[0][0], column);
    }
});

test("days across months and years", () => {
  assert.equal(shiftDay("2026-12-31", 1), "2027-01-01");
  assert.equal(shiftDay("2028-02-28", 1), "2028-02-29");
  assert.equal(dropDue("Später", null, "2026-12-28"), "2027-01-05");
});

// #864: the list moves its rows by the same rules.
test("“Verschieben nach …” offers every drop target but the own column", () => {
  assert.deepEqual(moveTargets("2026-11-20", today), ["Heute", "Nächste 7 Tage", "Später", "Ohne Datum"], "overdue: all four");
  assert.deepEqual(moveTargets(today, today), ["Nächste 7 Tage", "Später", "Ohne Datum"]);
  assert.deepEqual(moveTargets("2026-11-30", today), ["Heute", "Später", "Ohne Datum"]);
  assert.deepEqual(moveTargets("2027-03-01", today), ["Heute", "Nächste 7 Tage", "Ohne Datum"]);
  assert.deepEqual(moveTargets(null, today), ["Heute", "Nächste 7 Tage", "Später"]);
  // Each choice changes the date.
  for (const due of [null, "2026-11-01", today, "2026-11-29", "2027-05-01"])
    for (const column of moveTargets(due, today)) assert.notEqual(dropDue(column, due, today), undefined, `${due} → ${column}`);
});

test("a drop is taken only where it changes the date", () => {
  assert.equal(takesDrop("Ohne Datum", today, today), true);
  assert.equal(takesDrop("Später", today, today), true);
  // Within its own group: nothing to reorder, no target.
  assert.equal(takesDrop("Heute", today, today), false);
  assert.equal(takesDrop("Nächste 7 Tage", "2026-11-28", today), false);
  assert.equal(takesDrop("Ohne Datum", null, today), false);
  // Neither "Überfällig" nor "Erledigt" (ticking off is the checkbox).
  assert.equal(takesDrop("Überfällig", today, today), false);
  assert.equal(takesDrop("Erledigt", today, today), false);
});

test("only open, movable rows that are not being changed can be dragged", () => {
  assert.equal(canDrag({ movable: true, checked: false, busy: false }), true);
  assert.equal(canDrag({ movable: false, checked: false, busy: false }), false, "a record without a due date property");
  assert.equal(canDrag({ movable: true, checked: true, busy: false }), false);
  assert.equal(canDrag({ movable: true, checked: false, busy: true }), false);
});
