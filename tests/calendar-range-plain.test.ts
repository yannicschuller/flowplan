// calendarRange (modules/database-model/database-calendar.ts) reads plain
// dates without Temporal: a calendar app's poll places every record of the
// database. Its answers stay exactly those of the reading through Temporal,
// kept here as the reference.
import { test } from "node:test";
import assert from "node:assert/strict";
import { calendarRange } from "../modules/database-model/database-calendar";
import { Temporal, instantOf, isTimed, validDateValue } from "../modules/shared/date-values";
import type { Field, Row, View } from "../modules/shared/types";

const fields: Field[] = [
  { id: "start", name: "Start", type: "date" },
  { id: "end", name: "End", type: "date" },
];
const view: View = { id: "cal", name: "Calendar", type: "calendar", dateField: "start", endDateField: "end", filters: [], sorts: [] };
type Value = Row["cells"][string];

function throughTemporal(a: Value, b: Value, zone: string) {
  if (!validDateValue(a) || (b && !validDateValue(b))) return null;
  try {
    if (isTimed(a)) {
      if (b && !isTimed(b)) return null;
      const first = instantOf(a, zone),
        last = b ? instantOf(String(b), zone) : first.add({ hours: 1 });
      if (Temporal.Instant.compare(first, last) >= 0) return null;
      return { timed: true, start: first.toString(), end: last.toString(), startMs: first.epochMilliseconds, endMs: last.epochMilliseconds, implicitEnd: !b };
    }
    if (b && isTimed(b)) return null;
    const last = b ? String(b) : a;
    return last < a ? null : { timed: false, start: a, end: last, startMs: 0, endMs: 0, implicitEnd: !b };
  } catch {
    return null;
  }
}
const same = (a: Value, b: Value, zone: string) =>
  assert.deepEqual(calendarRange({ cells: { start: a, end: b } }, fields, view, zone), throughTemporal(a, b, zone), JSON.stringify([a, b, zone]));

// A repeatable sequence, so a failure can be run again.
let seed = 20261227;
const random = (n: number) => {
  seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
  return Math.floor((seed / 0x80000000) * n);
};
const two = (n: number) => String(n).padStart(2, "0");
const iso = (ms: number) => new Date(ms).toISOString();

test("plain dates are placed without Temporal", (t) => {
  // Warm: the zone is checked and its offsets are read once.
  const values: [Value, Value][] = [["2026-10-06", ""], ["2026-10-06", "2026-10-08"], ["2026-10-06T08:00Z", "2026-10-06T09:00:00Z"], ["2026-10-06T08:00", undefined]];
  for (const [a, b] of values) same(a, b, "Europe/Berlin");
  const calls = [t.mock.method(Temporal.PlainDate, "from"), t.mock.method(Temporal.PlainDateTime, "from"), t.mock.method(Temporal.Instant, "from"), t.mock.method(Temporal.Instant, "fromEpochMilliseconds")];
  for (const [a, b] of values) assert.ok(calendarRange({ cells: { start: a, end: b } }, fields, view, "Europe/Berlin"));
  assert.deepEqual(calls.map((c) => c.mock.callCount()), [0, 0, 0, 0]);
});

test("every form of a date, an end and a zone gives the answer of Temporal", () => {
  const values: Value[] = [
    "", null, undefined, 0, 5, true, false, [], ["2026-10-06"], " ", "x",
    "2026-10-06", "2026-10-06T08:00", "2026-10-06T08:00Z", "2026-10-06T08:00:30Z", "2026-10-06T08:00:30",
    "2026-10-06T08:00:00.500Z", "2026-10-06T08:00:00.000Z", "2026-10-06T08:00:00.5", "2026-10-06T08:00:00.0000Z",
    "2026-10-06T08:00+02:00", "2026-10-06T08:00-00:00", "2026-10-06T08:00+23:59", "2026-10-06T08:00+24:00", "2026-10-06T08:00+25:00", "2026-10-06T08:00+0200",
    "2026-10-06T08:00z", "2026-10-06t08:00Z", "2026-10-06 08:00", "2026-10-06T8:00", "2026-10-06T24:00", "2026-10-06T08:60", "2026-10-06T08:00:60Z",
    "2026-10-06\n", "2026-10-06T08:00Z\n", " 2026-10-06", "2026-1-6", "２０２６-10-06",
    "2026-13-01", "2026-00-10", "2026-10-00", "2026-10-32", "2026-02-29", "2026-02-30", "2026-04-31", "2024-02-29", "2100-02-29", "2000-02-29", "2026-02-29T08:00Z", "2026-13-01T08:00Z",
    "0000-01-01", "0001-01-01", "0050-06-01", "0099-12-31", "0999-12-31", "1000-01-01", "9999-12-31", "10000-01-01", "+002026-10-06", "-000001-01-01",
    "0050-06-01T08:00Z", "0099-06-01T08:00", "0999-12-31T23:30Z", "1000-01-01T00:00Z", "1000-01-01T00:00", "9999-12-31T23:30Z", "9999-12-31T23:30", "9999-12-31T23:59:59Z",
  ];
  const ends: Value[] = ["", null, 5, ["2026-10-06"], "x", "2026-10-06", "2026-10-07", "2026-02-30", "2026-10-06T08:00", "2026-10-06T08:00:01Z", "2026-10-06T10:00+02:00", "9999-12-31T23:59:59Z"];
  for (const zone of ["Europe/Berlin", "America/New_York", "Mars/Olympus", "+02:00"])
    for (const value of values)
      for (const other of ends) {
        same(value, other, zone);
        same(other, value, zone);
      }
  for (const zone of ["UTC", "europe/berlin", "Asia/Kolkata", "Etc/GMT+12", "", "x".repeat(101), "Europe/Berlin\n"]) for (const value of values) same(value, "", zone);
  assert.equal(calendarRange({ cells: { start: "9999-12-31T23:30Z" } }, fields, view, "UTC")!.end, "+010000-01-01T00:30:00Z");
});

test("local times around clock changes, skipped days and old offsets give the answer of Temporal", () => {
  const around: [string, string[]][] = [
    ["Europe/Berlin", ["2026-03-29", "2026-10-25", "1945-05-24", "1893-04-01", "2050-03-27"]],
    ["America/New_York", ["2026-03-08", "2026-11-01", "1883-11-18"]],
    ["Australia/Lord_Howe", ["2026-04-05", "2026-10-04"]],
    ["Africa/Casablanca", ["2026-02-15", "2026-03-22"]],
    ["Pacific/Apia", ["2011-12-29", "2011-12-30", "2011-12-31", "1892-07-04"]],
    ["America/St_Johns", ["2006-04-02", "2026-11-01"]],
    ["Asia/Tehran", ["2022-03-22", "2022-09-22"]],
    ["Africa/Monrovia", ["1972-01-07"]],
  ];
  for (const [zone, days] of around)
    for (const day of days)
      for (let minute = -1.5 * 1440; minute < 2.5 * 1440; minute += 30) {
        const at = iso(Date.parse(`${day}T00:00:00Z`) + minute * 60_000);
        same(at.slice(0, 16), undefined, zone);
        same(at.slice(0, 19), iso(Date.parse(at) + 3_600_000).slice(0, 16), zone);
      }
});

test("30,000 random dates in many zones give the answer of Temporal", () => {
  const zones = ["Europe/Berlin", "UTC", "America/New_York", "America/Sao_Paulo", "Asia/Kolkata", "Asia/Kathmandu", "Asia/Tokyo", "Australia/Lord_Howe", "Pacific/Apia", "Pacific/Chatham", "Africa/Casablanca", "Europe/Dublin", "Antarctica/Troll"];
  const value = (near?: string) => {
    // Mostly the years people plan in; some anywhere in the calendar.
    const year = near ? near.slice(0, 4) : String(random(10) ? 1990 + random(60) : random(9999)).padStart(4, "0");
    const month = near && random(20) ? near.slice(5, 7) : two(1 + random(random(50) ? 12 : 13));
    const day = near && random(4) ? near.slice(8, 10) : two(1 + random(31));
    const date = `${year}-${month}-${day}`;
    if (!random(4)) return date;
    const time = `${date}T${two(random(24))}:${two(random(60))}`;
    return time + ["", "", "Z", "Z", ":00Z", `:${two(random(60))}`, "+01:00", ":00.250Z"][random(8)];
  };
  let placed = 0, dates = 0;
  for (let i = 0; i < 18_000; i++) {
    const zone = zones[random(zones.length)], a = value(), b = random(3) ? value(a) : "";
    same(a, b, zone);
    dates += b ? 2 : 1;
    if (calendarRange({ cells: { start: a, end: b } }, fields, view, zone)) placed++;
  }
  assert.ok(dates >= 29_500 && placed > 5_000, `${dates} dates, ${placed} of the ranges are events`);
});
