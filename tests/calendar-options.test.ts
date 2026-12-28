import { test } from "node:test";
import assert from "node:assert/strict";
import {
  calendarDays,
  calendarSchema,
  calendarWeekStart,
  isWeekend,
  weekdayLabels,
} from "../lib/database-calendar";
import { LOCALES } from "../lib/i18n";

test("weeks start on Monday or Sunday and weekends can be hidden", () => {
  // 2026-09-25 is a Friday.
  const monday = calendarDays("2026-09-25", "week", "UTC");
  assert.equal(monday[0].date, "2026-09-21");
  const sunday = calendarDays("2026-09-25", "week", "UTC", "sunday");
  assert.equal(sunday[0].date, "2026-09-20");
  assert.equal(sunday.length, 7);
  // A Sunday anchor starts its own week when weeks begin on Sunday.
  assert.equal(
    calendarDays("2026-09-27", "week", "UTC", "sunday")[0].date,
    "2026-09-27",
  );
  assert.equal(
    calendarDays("2026-09-01", "month", "UTC", "sunday")[0].date,
    "2026-08-30",
  );
  assert.deepEqual(weekdayLabels({ weekStart: "sunday" }), [
    "So",
    "Mo",
    "Di",
    "Mi",
    "Do",
    "Fr",
    "Sa",
  ]);
  assert.deepEqual(weekdayLabels({ showWeekends: false }), [
    "Mo",
    "Di",
    "Mi",
    "Do",
    "Fr",
  ]);
  // In the reader's language.
  assert.deepEqual(weekdayLabels({}, "en"), ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
  assert.deepEqual(weekdayLabels({ weekStart: "sunday", showWeekends: false }, "en"), ["Mon", "Tue", "Wed", "Thu", "Fri"]);
  // Without a choice in the view, weeks start on the reader's first day:
  // Sunday in US English, Monday elsewhere; a choice in the view wins.
  assert.deepEqual(weekdayLabels({}, "en-US"), ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]);
  assert.deepEqual(weekdayLabels({ weekStart: "monday" }, "en-US"), ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
  assert.equal(calendarWeekStart({}, "en-US"), "sunday");
  assert.equal(calendarWeekStart({}, "en"), "monday");
  assert.equal(calendarWeekStart({}, "de"), "monday");
  assert.equal(calendarWeekStart({ weekStart: "sunday" }, "de"), "sunday");
  assert.equal(isWeekend("2026-09-26"), true);
  assert.equal(isWeekend("2026-09-25"), false);
  assert.throws(() =>
    calendarSchema.parse({
      mode: "month",
      timeZone: "UTC",
      weekStart: "friday",
    }),
  );
});

test("weekday names of the month are short in every language (#1573)", () => {
  assert.deepEqual(weekdayLabels({ weekStart: "monday" }, "pt"), ["seg", "ter", "qua", "qui", "sex", "sáb", "dom"]);
  assert.deepEqual(weekdayLabels({ weekStart: "monday" }, "fr"), ["lun", "mar", "mer", "jeu", "ven", "sam", "dim"]);
  for (const locale of LOCALES) for (const name of weekdayLabels({}, locale)) assert.ok(name.length <= 5, `${locale}: ${name}`);
});

test("the week overview is a week for whoever does not know it (#1900)", async () => {
  const { calendarLayout, overviewDays, withLayout } = await import("../lib/database-calendar");
  const month = calendarSchema.parse({ mode: "month", timeZone: "UTC" });
  assert.deepEqual(month, { mode: "month", timeZone: "UTC" }, "nothing is added to a view that switches nothing on");
  const overview = withLayout(month, "overview");
  assert.deepEqual(calendarSchema.parse(overview), { mode: "week", overview: true, timeZone: "UTC" });
  assert.equal(calendarLayout(overview), "overview");
  assert.deepEqual(withLayout(overview, "week"), { mode: "week", timeZone: "UTC" });
  // Left over beside another mode it means nothing.
  assert.equal(calendarLayout({ mode: "day", overview: true }), "day");
  // Seven days from the view's first day; a phone gets the next week's first.
  const dates = (weekStart: "monday" | "sunday", weekends: boolean, next: boolean) => overviewDays("2031-03-12", "UTC", weekStart, { weekends, next }).map((d) => d.date.slice(8));
  assert.deepEqual(dates("monday", true, false), ["10", "11", "12", "13", "14", "15", "16"]);
  assert.deepEqual(dates("sunday", true, true), ["09", "10", "11", "12", "13", "14", "15", "16"]);
  assert.deepEqual(dates("monday", false, true), ["10", "11", "12", "13", "14", "17"]);
  assert.deepEqual(dates("sunday", false, true), ["10", "11", "12", "13", "14", "17"]);
});
