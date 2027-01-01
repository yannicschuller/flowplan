// The shared date picker's arithmetic (#1137, lib/date-grid.ts): the weeks
// of a month for both week starts, moving the focused day by keyboard
// within min/max, ranges, and the day part of a field's value.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addDays,
  addMonths,
  clampDay,
  columnOf,
  nextEntryDay,
  dayPart,
  daysInMonth,
  endOfWeek,
  inBounds,
  isDay,
  monthWeeks,
  moveFocus,
  pickRange,
  rangePart,
  startOfWeek,
  isoWeekdayOrder,
  weekdayOrder,
  withDayPart,
} from "../lib/date-grid";
import { monthGrid as journalMonth } from "../lib/journal-nav";
import { monthGrid as sidebarMonth } from "../lib/sidebar-month";

test("days: valid calendar days only, arithmetic across months and years", () => {
  assert.equal(isDay("2026-02-28"), true);
  assert.equal(isDay("2028-02-29"), true);
  assert.equal(isDay("2026-02-29"), false);
  assert.equal(isDay("2026-13-01"), false);
  assert.equal(isDay("2026-1-01"), false);
  assert.equal(isDay(null), false);
  assert.equal(daysInMonth("2026-02"), 28);
  assert.equal(daysInMonth("2028-02"), 29);
  assert.equal(daysInMonth("2026-12"), 31);
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  // The same day of the month, or the target month's last day.
  assert.equal(addMonths("2026-01-31", 1), "2026-02-28");
  assert.equal(addMonths("2028-01-31", 1), "2028-02-29");
  assert.equal(addMonths("2026-12-15", 1), "2027-01-15");
  assert.equal(addMonths("2026-01-15", -1), "2025-12-15");
  assert.equal(addMonths("2026-03-31", -12), "2025-03-31");
});

test("weeks of a month: full rows of seven, starting on Monday or Sunday", () => {
  // December 2026 starts on a Tuesday and ends on a Thursday.
  const monday = monthWeeks("2026-12", "monday");
  assert.equal(monday.length, 5);
  assert.ok(monday.every((week) => week.length === 7));
  assert.deepEqual(monday[0][0], { day: "2026-11-30", outside: true });
  assert.deepEqual(monday[0][1], { day: "2026-12-01", outside: false });
  assert.deepEqual(monday[4][6], { day: "2027-01-03", outside: true });
  const sunday = monthWeeks("2026-12", "sunday");
  assert.deepEqual(sunday[0][0], { day: "2026-11-29", outside: true });
  assert.deepEqual(sunday[0][2], { day: "2026-12-01", outside: false });
  assert.deepEqual(sunday.at(-1)!.at(-1), { day: "2027-01-02", outside: true });
  // February 2027 starts on a Monday: four exact weeks with Monday first.
  const february = monthWeeks("2027-02", "monday");
  assert.equal(february.length, 4);
  assert.ok(february.flat().every((cell) => !cell.outside));
  // A month spread over six weeks (August 2026 with Sunday first).
  assert.equal(monthWeeks("2026-08", "sunday").length, 6);
  // Each month's days exactly once.
  for (const month of ["2026-01", "2026-02", "2026-06", "2028-02"])
    for (const start of ["monday", "sunday"] as const) {
      const inside = monthWeeks(month, start).flat().filter((cell) => !cell.outside);
      assert.equal(inside.length, daysInMonth(month));
      assert.equal(columnOf(monthWeeks(month, start)[0].find((c) => !c.outside)!.day, start), monthWeeks(month, start)[0].findIndex((c) => !c.outside));
    }
  assert.deepEqual(weekdayOrder("monday"), [1, 2, 3, 4, 5, 6, 0]);
  assert.deepEqual(weekdayOrder("sunday"), [0, 1, 2, 3, 4, 5, 6]);
  // The weekday buttons of a repeat rule count Monday as 1 (#2060).
  assert.deepEqual(isoWeekdayOrder("monday"), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(isoWeekdayOrder("sunday"), [7, 1, 2, 3, 4, 5, 6]);
});

test("the journal's and the sidebar's month grids are the shared weeks with gaps", () => {
  const shared = monthWeeks("2026-12", "sunday").map((week) => week.map((c) => (c.outside ? null : c.day)));
  assert.deepEqual(journalMonth("2026-12", "sunday"), shared);
  assert.deepEqual(sidebarMonth(2026, 12, "sunday").weeks, shared);
  assert.equal(journalMonth("2026-12")[0][0], null);
  assert.equal(journalMonth("2026-12")[0][1], "2026-12-01");
});

test("week start and end follow the first weekday", () => {
  // 2026-12-16 is a Wednesday.
  assert.equal(startOfWeek("2026-12-16", "monday"), "2026-12-14");
  assert.equal(endOfWeek("2026-12-16", "monday"), "2026-12-20");
  assert.equal(startOfWeek("2026-12-16", "sunday"), "2026-12-13");
  assert.equal(endOfWeek("2026-12-16", "sunday"), "2026-12-19");
  // A Sunday is the last day with Monday first, the first with Sunday first.
  assert.equal(startOfWeek("2026-12-20", "monday"), "2026-12-14");
  assert.equal(startOfWeek("2026-12-20", "sunday"), "2026-12-20");
});

test("keyboard moves: arrows, Page Up/Down (Shift for a year), Home/End, within min/max", () => {
  const move = (day: string, key: string, extra: Partial<Parameters<typeof moveFocus>[2]> = {}) => moveFocus(day, key, { weekStart: "monday", ...extra });
  assert.equal(move("2026-12-16", "ArrowLeft"), "2026-12-15");
  assert.equal(move("2026-12-16", "ArrowRight"), "2026-12-17");
  assert.equal(move("2026-12-16", "ArrowUp"), "2026-12-09");
  assert.equal(move("2026-12-30", "ArrowDown"), "2027-01-06");
  assert.equal(move("2026-12-01", "ArrowLeft"), "2026-11-30");
  assert.equal(move("2027-01-31", "PageDown"), "2027-02-28");
  assert.equal(move("2026-03-31", "PageUp"), "2026-02-28");
  assert.equal(move("2028-02-29", "PageDown", { shift: true }), "2029-02-28");
  assert.equal(move("2026-12-16", "PageUp", { shift: true }), "2025-12-16");
  assert.equal(move("2026-12-16", "Home"), "2026-12-14");
  assert.equal(move("2026-12-16", "End"), "2026-12-20");
  assert.equal(move("2026-12-16", "Home", { weekStart: "sunday" }), "2026-12-13");
  assert.equal(move("2026-12-16", "End", { weekStart: "sunday" }), "2026-12-19");
  // Other keys are not the grid's.
  assert.equal(move("2026-12-16", "Enter"), null);
  assert.equal(move("2026-12-16", "a"), null);
  // Bounds: the move stops at min and max.
  assert.equal(move("2026-12-10", "ArrowLeft", { min: "2026-12-10" }), "2026-12-10");
  assert.equal(move("2026-12-12", "ArrowUp", { min: "2026-12-10" }), "2026-12-10");
  assert.equal(move("2026-12-20", "PageDown", { max: "2027-01-05" }), "2027-01-05");
  assert.equal(move("2026-12-20", "End", { max: "2026-12-18" }), "2026-12-18");
  assert.equal(clampDay("2026-01-01", "2026-02-01", "2026-03-01"), "2026-02-01");
  assert.equal(clampDay("2026-04-01", "2026-02-01", "2026-03-01"), "2026-03-01");
  assert.equal(clampDay("2026-02-15", null, null), "2026-02-15");
  assert.equal(inBounds("2026-02-15", "2026-02-15", "2026-02-15"), true);
  assert.equal(inBounds("2026-02-14", "2026-02-15"), false);
  assert.equal(inBounds("2026-02-16", undefined, "2026-02-15"), false);
});

test("ranges: two clicks, swapped when the end comes first, a third starts anew", () => {
  let range = pickRange(null, "2026-12-10");
  assert.deepEqual(range, { from: "2026-12-10", to: null });
  range = pickRange(range, "2026-12-14");
  assert.deepEqual(range, { from: "2026-12-10", to: "2026-12-14" });
  assert.deepEqual(pickRange(range, "2026-12-01"), { from: "2026-12-01", to: null });
  assert.deepEqual(pickRange({ from: "2026-12-10" }, "2026-12-03"), { from: "2026-12-03", to: "2026-12-10" });
  assert.deepEqual(pickRange({ from: "2026-12-10" }, "2026-12-10"), { from: "2026-12-10", to: "2026-12-10" });
  const r = { from: "2026-12-10", to: "2026-12-14" };
  assert.equal(rangePart("2026-12-10", r), "start");
  assert.equal(rangePart("2026-12-12", r), "middle");
  assert.equal(rangePart("2026-12-14", r), "end");
  assert.equal(rangePart("2026-12-15", r), null);
  assert.equal(rangePart("2026-12-10", { from: "2026-12-10" }), "single");
  assert.equal(rangePart("2026-12-11", { from: "2026-12-10" }), null);
  assert.equal(rangePart("2026-12-10", { from: "2026-12-10", to: "2026-12-10" }), "single");
  assert.equal(rangePart("2026-12-10", null), null);
});

test("a field's day part; a new day keeps the time", () => {
  assert.equal(dayPart("2026-12-16"), "2026-12-16");
  assert.equal(dayPart("2026-12-16T09:30"), "2026-12-16");
  assert.equal(dayPart(""), "");
  assert.equal(dayPart("soon"), "");
  assert.equal(withDayPart("2026-12-16T09:30", "2026-12-24"), "2026-12-24T09:30");
  assert.equal(withDayPart("2026-12-16", "2026-12-24"), "2026-12-24");
  assert.equal(withDayPart("", "2026-12-24"), "2026-12-24");
});

test("the year overview: arrows go from entry to entry, weeks to the side", () => {
  const days = ["2026-01-05", "2026-01-06", "2026-01-20", "2026-03-02"];
  assert.equal(nextEntryDay("ArrowDown", "2026-01-06", days), "2026-01-20");
  assert.equal(nextEntryDay("ArrowUp", "2026-01-20", days), "2026-01-06");
  assert.equal(nextEntryDay("ArrowRight", "2026-01-05", days), "2026-01-20", "a week on, or the first entry after it");
  assert.equal(nextEntryDay("ArrowLeft", "2026-01-20", days), "2026-01-06");
  assert.equal(nextEntryDay("ArrowLeft", "2026-01-05", days), "2026-01-05", "the first stays");
  assert.equal(nextEntryDay("ArrowRight", "2026-03-02", days), "2026-03-02", "the last stays");
  assert.equal(nextEntryDay("Home", "2026-01-20", days), "2026-01-05");
  assert.equal(nextEntryDay("End", "2026-01-20", days), "2026-03-02");
  assert.equal(nextEntryDay("Enter", "2026-01-20", days), null);
  assert.equal(nextEntryDay("ArrowDown", "2026-01-20", []), null);
});
