import { test } from "node:test";
import assert from "node:assert/strict";
import {
  calendarDays,
  calendarSchema,
  calendarWeekStart,
  isWeekend,
  weekdayLabels,
} from "../modules/database-model/database-calendar";
import { LOCALES } from "../modules/i18n/i18n";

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
