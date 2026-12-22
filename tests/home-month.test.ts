import { test } from "node:test";
import assert from "node:assert/strict";
import { dayComplete, dayCounts, fitMonth, isMonth, monthDays, monthOfDay, shownDay, stepMonth } from "../modules/home/home-month";
import { monthGrid } from "../modules/shared/sidebar-month";

// The Agenda widget's "Month" display (#1495, modules/home/home-month.ts): the days
// of a month, paging, the marks and how much of a month an answer carries.
// Fixed dates only: nothing depends on today.

test("a month's days, leap years and paging across years", () => {
  assert.equal(monthDays("2026-10").length, 31);
  assert.equal(monthDays("2026-10")[0], "2026-10-01");
  assert.equal(monthDays("2026-10").at(-1), "2026-10-31");
  assert.equal(monthDays("2026-02").length, 28);
  assert.equal(monthDays("2028-02").length, 29);
  assert.equal(monthDays("2026-04").length, 30);
  assert.equal(stepMonth("2026-12", 1), "2027-01");
  assert.equal(stepMonth("2026-01", -1), "2025-12");
  assert.equal(stepMonth("2026-10", 0), "2026-10");
  assert.equal(stepMonth("2026-10", -22), "2024-12");
  assert.equal(monthOfDay("2026-10-15"), "2026-10");
  assert.ok(isMonth("2026-10"));
  for (const bad of ["2026-13", "2026-00", "2026-1", "26-10", 2026, null]) assert.ok(!isMonth(bad), String(bad));
});

test("the grid: weeks from Monday or Sunday, every day of the month once", () => {
  // October 2026 begins on a Thursday.
  const monday = monthGrid(2026, 10, "monday").weeks;
  assert.deepEqual(monday[0], [null, null, null, "2026-10-01", "2026-10-02", "2026-10-03", "2026-10-04"]);
  assert.equal(monday.length, 5);
  const sunday = monthGrid(2026, 10, "sunday").weeks;
  assert.deepEqual(sunday[0], [null, null, null, null, "2026-10-01", "2026-10-02", "2026-10-03"]);
  for (const weeks of [monday, sunday]) assert.deepEqual(weeks.flat().filter(Boolean), monthDays("2026-10"));
  // February 2027 starts on a Monday and fills four weeks exactly.
  assert.equal(monthGrid(2027, 2, "monday").weeks.length, 4);
});

test("the day below the grid: the one picked in the month, else today, else none", () => {
  assert.equal(shownDay("2026-10", null, "2026-10-15"), "2026-10-15");
  assert.equal(shownDay("2026-10", "2026-10-03", "2026-10-15"), "2026-10-03");
  // Picked in another month: this month shows today, or nothing.
  assert.equal(shownDay("2026-10", "2026-11-03", "2026-10-15"), "2026-10-15");
  assert.equal(shownDay("2026-11", null, "2026-10-15"), null);
  assert.equal(shownDay("2026-11", "2026-11-03", "2026-10-15"), "2026-11-03");
});

test("marks count every entry; an answer that is cut says which days are incomplete", () => {
  const items = [
    { day: "2026-10-01", title: "a" },
    { day: "2026-10-01", title: "b" },
    { day: "2026-10-02", title: "c" },
    { day: "2026-10-20", title: "d".repeat(200) },
    { day: "not a day", title: "e" },
  ];
  assert.deepEqual(dayCounts(items), { "2026-10-01": 2, "2026-10-02": 1, "2026-10-20": 1 });
  const all = fitMonth(items, 10_000, 100);
  assert.equal(all.items.length, 5);
  assert.equal(all.total, 5);
  // Two entries at most: the first day complete, the second not.
  const two = fitMonth(items, 10_000, 2);
  assert.deepEqual(two.items.map((i) => i.title), ["a", "b"]);
  assert.deepEqual(two.counts, all.counts);
  assert.ok(dayComplete("2026-10-01", two.items, two.counts));
  assert.ok(!dayComplete("2026-10-02", two.items, two.counts));
  // Cut by size: the long entry does not fit, its day is incomplete.
  const small = fitMonth(items, 150, 100);
  assert.deepEqual(small.items.map((i) => i.title), ["a", "b", "c"]);
  assert.ok(!dayComplete("2026-10-20", small.items, small.counts));
  // A day without entries is complete.
  assert.ok(dayComplete("2026-10-09", small.items, small.counts));
});
