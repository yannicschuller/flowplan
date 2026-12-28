// Calendar weeks (#1904, lib/calendar-week.ts) around the ends of years,
// for weeks from Monday (ISO 8601), Sunday (as in the US) and Saturday.
import { test } from "node:test";
import assert from "node:assert/strict";
import { weekNumber, type WeekFirstDay } from "../lib/calendar-week";
import { addDays } from "../lib/date-grid";

const weeks = (first: WeekFirstDay, days: Record<string, [number, number]>) => {
  for (const [day, [year, week]] of Object.entries(days)) assert.deepEqual(weekNumber(day, first), { year, week }, `${first} ${day}`);
};

test("from Monday: ISO 8601, with a week 53", () => {
  weeks("monday", {
    "2020-12-27": [2020, 52],
    "2020-12-28": [2020, 53],
    "2020-12-31": [2020, 53],
    "2021-01-01": [2020, 53],
    "2021-01-03": [2020, 53],
    "2021-01-04": [2021, 1],
    "2024-12-29": [2024, 52],
    "2024-12-30": [2025, 1],
    "2026-12-27": [2026, 52],
    "2026-12-28": [2026, 53],
    "2027-01-01": [2026, 53],
    "2027-01-03": [2026, 53],
    "2027-01-04": [2027, 1],
  });
});

test("from Sunday: the week with 1 January is week 1", () => {
  weeks("sunday", {
    "2020-12-26": [2020, 52],
    "2020-12-27": [2021, 1],
    "2020-12-28": [2021, 1],
    "2021-01-01": [2021, 1],
    "2021-01-02": [2021, 1],
    "2021-01-03": [2021, 2],
    "2021-01-04": [2021, 2],
    "2024-12-28": [2024, 52],
    "2024-12-29": [2025, 1],
    "2026-12-26": [2026, 52],
    "2026-12-27": [2027, 1],
    "2026-12-28": [2027, 1],
    "2027-01-02": [2027, 1],
    "2027-01-04": [2027, 2],
  });
});

test("from Saturday: the same rule as from Sunday", () => {
  weeks("saturday", {
    "2020-12-25": [2020, 52],
    "2020-12-26": [2021, 1],
    "2021-01-01": [2021, 1],
    "2021-01-02": [2021, 2],
    "2021-01-04": [2021, 2],
    "2024-12-27": [2024, 52],
    "2024-12-29": [2025, 1],
    "2026-12-28": [2027, 1],
    "2027-01-01": [2027, 1],
    "2027-01-02": [2027, 2],
    "2027-01-04": [2027, 2],
  });
});

test("every week has one number, and the next one the next", () => {
  for (const [first, start] of [["monday", "2019-12-30"], ["sunday", "2019-12-29"], ["saturday", "2019-12-28"]] as const) {
    let last = 0;
    for (let day: string = start, n = 0; n < 12 * 53; day = addDays(day, 7), n++) {
      const { week } = weekNumber(day, first);
      for (let i = 1; i < 7; i++) assert.equal(weekNumber(addDays(day, i), first).week, week, `${first} ${day} + ${i}`);
      assert.ok(week === last + 1 || (week === 1 && last >= 52) || !last, `${first} ${day}: ${last} → ${week}`);
      last = week;
    }
  }
});
