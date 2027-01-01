// What the calendar works out of its entries (lib/database-calendar.ts
// calendarRanges, components/calendar-entries.ts): each period once, also
// when it is drawn again, and the same as before.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { act, mount, pass } from "./helpers/react-page";
import type { Field, Row, View } from "../lib/types";

const { calendarDays, calendarRange, calendarRanges, rangeOnDay } = await import("../lib/database-calendar");
const { Temporal } = await import("../lib/date-values");
const { entriesByDay } = await import("../components/calendar-entries");
const { default: DatabaseCalendar } = await import("../components/database-calendar");

const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "start", name: "Beginn", type: "date" },
  { id: "end", name: "Ende", type: "date" },
];
const view = { id: "v", name: "Kalender", type: "calendar", filters: [], sorts: [], dateField: "start", endDateField: "end", calendar: { mode: "week", timeZone: "Europe/Berlin", weekStart: "monday" } } as View;
const row = (id: string, cells: Record<string, unknown>) => ({ id, version: 1, position: 0, cells: { title: id, ...cells } }) as unknown as Row;
const week = (from = "2026-10-19") => calendarDays(from, "week", "Europe/Berlin");

test("a timed period is what Temporal makes of it", () => {
  for (const [a, b] of [
    ["2026-10-25T00:30:00Z", "2026-10-25T01:30:00Z"],
    ["2026-10-20T10:00+02:00", ""],
    ["2026-10-20T10:00:00.120+05:30", "2026-10-20T12:00:00.100Z"],
    ["2026-10-20T10:00", "2026-10-20T11:15:30"],
    ["0099-02-28T00:10:00+02:00", "0099-03-01T00:00:00Z"],
  ]) {
    const instant = (v: string) => (/(Z|[+-]\d\d:\d\d)$/.test(v) ? Temporal.Instant.from(v) : Temporal.PlainDateTime.from(v).toZonedDateTime("Europe/Berlin").toInstant());
    const first = instant(a),
      last = b ? instant(b) : first.add({ hours: 1 });
    assert.deepEqual(calendarRange({ cells: { start: a, end: b } }, fields, view, "Europe/Berlin"), {
      timed: true,
      start: first.toString(),
      end: last.toString(),
      startMs: first.epochMilliseconds,
      endMs: last.epochMilliseconds,
      implicitEnd: !b,
    });
  }
  // None: it ends before it starts, half of it has no time, a time the
  // clocks skip, an unknown zone.
  const none = (cells: Record<string, unknown>, zone = "Europe/Berlin") => assert.equal(calendarRange({ cells }, fields, view, zone), null);
  none({ start: "2026-10-20T10:00:00Z", end: "2026-10-20T10:00:00Z" });
  none({ start: "2026-10-20T10:00:00Z", end: "2026-10-21" });
  none({ start: "2026-03-29T02:30" });
  none({ start: "2026-10-20T10:00:00Z" }, "Nowhere/City");
});

test("the periods of records that did not change are read, not worked out again", () => {
  const rows = [row("a", { start: "2026-10-20T08:00:00Z" }), row("b", { start: "2026-10-20" }), row("c", {})];
  const before = calendarRanges(rows, fields, view, "Europe/Berlin");
  // A new list with new records around the same values, one of them moved.
  const after = calendarRanges([{ ...rows[0] }, row("b", { start: "2026-10-21" }), { ...rows[2] }], fields, view, "Europe/Berlin");
  assert.equal(after.get("a"), before.get("a"));
  assert.equal(after.get("b")!.start, "2026-10-21");
  assert.equal(after.get("c"), null);
  // Another property or zone is another period.
  assert.equal(calendarRanges(rows, fields, { ...view, dateField: "end" }, "Europe/Berlin").get("a"), null);
  assert.notEqual(calendarRanges(rows, fields, view, "Asia/Tokyo").get("a"), before.get("a"));
});

test("each day lists the entries that are on it, in their order", () => {
  const rows = [
    row("over midnight", { start: "2026-10-20T20:00:00Z", end: "2026-10-21T01:00:00Z" }),
    row("until midnight", { start: "2026-10-20T20:00:00Z", end: "2026-10-20T22:00:00Z" }),
    row("whole week and more", { start: "2026-10-01", end: "2026-11-30" }),
    row("friday to monday", { start: "2026-10-23", end: "2026-10-26" }),
    row("weekend", { start: "2026-10-24", end: "2026-10-25" }),
    row("before", { start: "2026-10-18", end: "2026-10-18" }),
    row("after", { start: "2026-10-26T00:00:00Z" }),
    row("repeated hour", { start: "2026-10-25T00:30:00Z", end: "2026-10-25T01:30:00Z" }),
    row("none", {}),
  ];
  const ranges = calendarRanges(rows, fields, view, "Europe/Berlin");
  for (const days of [week(), calendarDays("2026-10-19", "month", "Europe/Berlin"), calendarDays("2026-10-20", "day", "Europe/Berlin"), calendarDays("2026-10-19", "month", "Europe/Berlin").filter((d) => Temporal.PlainDate.from(d.date).dayOfWeek < 6)]) {
    const byDay = entriesByDay(rows, ranges, days);
    for (const day of days)
      assert.deepEqual(
        byDay.get(day.date)!.map((r) => r.id),
        rows.filter((r) => ranges.get(r.id) && rangeOnDay(ranges.get(r.id)!, day)).map((r) => r.id),
        day.date,
      );
  }
});

test("a week of timed entries reads each record's dates a few times, not once per day and render", async () => {
  let reads = 0;
  const counted = (id: string, cells: Record<string, unknown>) =>
    ({
      ...row(id, {}),
      cells: new Proxy({ title: id, ...cells } as Record<string, unknown>, {
        get: (target, key) => {
          if (key === "start") reads++;
          return target[key as string];
        },
      }),
    }) as Row;
  const rows = Array.from({ length: 40 }, (_, i) => counted(`Eintrag ${i}`, { start: `2026-10-${19 + (i % 7)}T0${i % 10}:00:00Z` }));
  const props = { rows, fields, view, version: 1, pageId: "p", editable: true, viewEditable: true, onOpen() {}, onCreate: async () => {}, onSchedule: async () => {}, onView: async () => {}, overview: undefined };
  const page = mount();
  const draw = (more: object = {}) => page.draw(createElement(DatabaseCalendar as never, { ...props, ...more } as never));
  await draw();
  // To the week of the entries.
  const date = page.host.querySelector<HTMLInputElement>('input[type="date"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(date, "2026-10-20");
    date.dispatchEvent(new Event("input", { bubbles: true }));
  });
  assert.equal(page.host.querySelectorAll(".calendar-time-event").length, 40);
  assert.match(page.host.querySelector(".calendar-time-body")!.getAttribute("title")!, /^Eintrag \d+: 1?\d+\. Okt\. 2026, \d\d:00 \(UTC\+0[12]:00\) bis /);
  // The same records drawn again, as on each step of a drag.
  reads = 0;
  await draw({ onOpen() {} });
  assert.ok(reads <= rows.length, `${reads} reads of ${rows.length} records' dates in one render`);
  await page.end();
});

test("records without a date are drawn a hundred at a time", async () => {
  const rows = Array.from({ length: 230 }, (_, i) => row(`Ohne ${i}`, {}));
  const page = mount();
  await page.draw(
    createElement(DatabaseCalendar as never, { rows, fields, view, version: 1, pageId: "p", editable: true, viewEditable: true, onOpen() {}, onCreate: async () => {}, onSchedule: async () => {}, onView: async () => {} } as never),
  );
  const drawn = () => page.host.querySelectorAll(".calendar-unscheduled").length;
  const more = () => page.host.querySelector<HTMLButtonElement>(".undated > .more-rows");
  assert.equal(drawn(), 100);
  assert.match(more()!.textContent!, /100.*130/);
  // The keyboard goes on with the first record that came.
  more()!.focus();
  await act(async () => more()!.click());
  await pass(60);
  assert.equal(drawn(), 200);
  assert.equal(document.activeElement?.textContent, "Ohne 100");
  await act(async () => more()!.click());
  assert.equal(drawn(), 230);
  assert.equal(more(), null);
  await page.end();
});
