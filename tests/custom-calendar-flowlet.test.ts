// The arithmetic of the official Flowlet "Custom calendar"
// (official-flowlets/custom-calendar/calendar.js): day numbers to dates and
// back, the rows of a month and dates as text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInThisContext } from "node:vm";

type Fields = { year: number; month: number; day: number };
type Calendar = { week: string[]; months: { name: string; days: number; offset: number }[]; length: number; first: number };
type Range = { id: string; start: number; end: number };
type Module = {
  problem(raw: unknown): [string, number?] | null;
  make(raw: unknown): Calendar | null;
  read(value: unknown): number | null;
  toDate(c: Calendar, n: number): Fields & { weekday: number; week: number };
  toNumber(c: Calendar, date: Fields): number | null;
  addMonths(c: Calendar, at: { year: number; month: number }, by: number): { year: number; month: number };
  rows(c: Calendar, at: { year: number; month: number }): (number | null)[][];
  byWeek(c: Calendar): boolean;
  dayAt(c: Calendar, at: { year: number; month: number; weekday: number; week: number }, near?: boolean): number | null;
  numeral(n: number, style: string): string;
  format(c: Calendar, n: number): string;
  period(c: Calendar, start: number, end: number): string;
  shifts(a: Calendar, b: Calendar, n: number): boolean;
  lanes(events: Range[], from: number, to: number): (Range & { lane: number })[];
};
runInThisContext(readFileSync(new URL("../official-flowlets/custom-calendar/calendar.js", import.meta.url), "utf8"));
const C = (globalThis as unknown as { calendar: Module }).calendar;

const names = (n: number, text: string) => Array.from({ length: n }, (_, i) => `${text}${i + 1}`);
const raw = (week: number, days: number[], more: object = {}) => ({ week: names(week, "W"), start: 0, months: days.map((d, i) => ({ n: `M${i + 1}`, d })), first: 1, era: "", before: "", format: [{ p: "day" }], ...more });
const tendays = C.make(
  raw(10, Array(15).fill(40), {
    months: names(15, "M").map((n, i) => ({ n: i ? n : "Tethmarifrin", d: 40 })),
    format: [{ p: "weekdayNumber", a: "-ten of " }, { p: "week", s: "th", a: ", " }, { p: "month" }],
  }),
)!;
// Uneven months, weeks that do not fit into them, another first year and weekday.
const uneven = C.make(raw(7, [31, 1, 28, 5], { start: 3, first: 1492, era: "DR" }))!;

test("the calendar of the request: weeks of 10, months of 40, 15 months", () => {
  assert.equal(tendays.length, 600);
  assert.equal(C.format(tendays, 0), "1-ten of 1st, Tethmarifrin");
  assert.equal(C.format(tendays, 22), "3-ten of 3rd, Tethmarifrin");
  assert.equal(C.format(tendays, 40), "1-ten of 1st, M2");
  assert.deepEqual(C.toDate(tendays, 599), { year: 1, month: 14, day: 40, weekday: 9, week: 4 });
  assert.deepEqual(C.toDate(tendays, 600), { year: 2, month: 0, day: 1, weekday: 0, week: 1 });
});

test("every day has one date and comes back from it, also before day 0", () => {
  for (const c of [tendays, uneven, C.make(raw(1, [3, 1]))!, C.make(raw(10, [1]))!]) {
    let before = C.toDate(c, -3 * c.length - 1);
    for (let n = -3 * c.length; n <= 3 * c.length; n++) {
      const d = C.toDate(c, n);
      assert.equal(C.toNumber(c, d), n);
      assert.equal(d.weekday, (before.weekday + 1) % c.week.length);
      // The day after: the next one, or the first of the next month.
      const next = before.day < c.months[before.month].days ? { year: before.year, month: before.month, day: before.day + 1 } : { ...C.addMonths(c, before, 1), day: 1 };
      assert.deepEqual({ year: d.year, month: d.month, day: d.day }, next);
      before = d;
    }
  }
});

test("month borders of uneven months, the first year and negative days", () => {
  const at = (n: number) => {
    const { year, month, day } = C.toDate(uneven, n);
    return [year, month, day];
  };
  assert.deepEqual([at(0), at(30), at(31), at(32), at(59), at(60), at(64), at(65)], [[1492, 0, 1], [1492, 0, 31], [1492, 1, 1], [1492, 2, 1], [1492, 2, 28], [1492, 3, 1], [1492, 3, 5], [1493, 0, 1]]);
  assert.deepEqual([at(-1), at(-5), at(-6), at(-65), at(-66)], [[1491, 3, 5], [1491, 3, 1], [1491, 2, 28], [1491, 0, 1], [1490, 3, 5]]);
  assert.equal(C.toDate(uneven, 0).weekday, 3);
  assert.equal(C.toDate(uneven, -4).weekday, 6);
});

test("dates the calendar does not have are none", () => {
  assert.equal(C.toNumber(uneven, { year: 1492, month: 1, day: 2 }), null);
  assert.equal(C.toNumber(uneven, { year: 1492, month: 4, day: 1 }), null);
  assert.equal(C.toNumber(uneven, { year: 1492, month: 0, day: 0 }), null);
  assert.equal(C.toNumber(uneven, { year: 1.5, month: 0, day: 1 }), null);
  assert.equal(C.toNumber(uneven, { year: "" as unknown as number, month: 0, day: 1 }), null);
  assert.deepEqual([3, 3.9, -0.5, "3", null, NaN, Infinity, 2e9].map(C.read), [3, 3, -1, null, null, null, null, null]);
});

test("the rows of a month: every day once, below its weekday", () => {
  assert.deepEqual(C.rows(uneven, { year: 1492, month: 1 }), [[null, null, null, null, null, null, 31].map((n, i) => (i === C.toDate(uneven, 31).weekday ? 31 : null))]);
  for (const c of [tendays, uneven, C.make(raw(1, [3, 1]))!, C.make(raw(10, [3, 25]))!])
    for (let month = 0; month < c.months.length; month++) {
      const rows = C.rows(c, { year: c.first - 1, month });
      const days = rows.flat().filter((n) => n !== null);
      assert.equal(days.length, c.months[month].days);
      assert.deepEqual(days, [...days].sort((a, b) => a - b));
      rows.forEach((row, i) => {
        assert.equal(row.length, c.week.length);
        assert.ok(row.some((n) => n !== null));
        row.forEach((n, column) => {
          if (n === null) return;
          assert.equal(C.toDate(c, n).weekday, column);
          assert.equal(C.toDate(c, n).week, i + 1);
        });
      });
    }
  assert.equal(C.rows(tendays, { year: 1, month: 0 }).length, 4);
  assert.equal(C.rows(C.make(raw(1, [3]))!, { year: 1, month: 0 }).length, 3);
});

test("months back and forth across years", () => {
  assert.deepEqual(C.addMonths(uneven, { year: 1492, month: 3 }, 1), { year: 1493, month: 0 });
  assert.deepEqual(C.addMonths(uneven, { year: 1, month: 0 }, -1), { year: 0, month: 3 });
  assert.deepEqual(C.addMonths(uneven, { year: 0, month: 0 }, -9), { year: -3, month: 3 });
});

test("dates as text: pieces, numerals, the text between them", () => {
  const c = C.make(raw(7, [31, 28], { first: 1492, era: "DR", before: "on ", format: [{ p: "weekday", a: ", " }, { p: "day", s: "th", a: " of " }, { p: "month", a: " (" }, { p: "monthNumber", s: "dot", a: ") " }, { p: "year", a: " " }, { p: "era" }] }))!;
  assert.equal(C.format(c, 32), "on W5, 2nd of M2 (2.) 1492 DR");
  assert.equal(C.period(c, 0, 0), "on W1, 1st of M1 (1.) 1492 DR");
  assert.match(C.period(c, 0, 1), / – /);
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111].map((n) => C.numeral(n, "th")), ["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "23rd", "101st", "111th"]);
});

test("names of years: in the date, and nothing left over without one", () => {
  const named = (format: object[]) => C.make(raw(10, [40], { first: 2708, years: [{ y: 2709, n: " Year of Screams " }], format }))!;
  const end = named([{ p: "month", a: ", " }, { p: "year", a: " the " }, { p: "yearName", a: "!" }]);
  assert.equal(C.format(end, 40), "M1, 2709 the Year of Screams!");
  assert.equal(C.format(end, 0), "M1, 2708");
  const middle = named([{ p: "month", a: ", " }, { p: "yearName", a: ", " }, { p: "year" }]);
  assert.deepEqual([C.format(middle, 40), C.format(middle, 0)], ["M1, Year of Screams, 2709", "M1, 2708"]);
  assert.equal(C.format(named([{ p: "yearName" }]), 0), "");
  const wrong = (years: unknown) => C.problem(raw(7, [30], { years }));
  assert.equal(wrong([]), null);
  assert.deepEqual([wrong("x"), wrong([{ y: "", n: "A" }]), wrong([{ y: 1, n: " " }]), wrong([{ y: 1, n: "A" }, { y: 1, n: "B" }]), wrong([null])], [["broken"], ["namedYear", 0], ["yearName", 0], ["yearTwice", 1], ["namedYear", 0]]);
});

test("a date by weekday and week: every day has one, the others do not exist", () => {
  assert.equal(C.byWeek(tendays), true);
  assert.equal(C.byWeek(uneven), false);
  assert.equal(C.dayAt(tendays, { year: 2764, month: 0, weekday: 7, week: 3 }), 28);
  for (const c of [tendays, uneven, C.make(raw(10, [3, 25]))!])
    for (let n = -c.length; n < 2 * c.length; n++) {
      const d = C.toDate(c, n);
      assert.equal(C.dayAt(c, d), d.day);
      assert.equal(C.dayAt(c, d, true), d.day);
    }
  // The holiday of one day: only its own weekday, but near any other.
  const holiday = C.toDate(uneven, 31);
  assert.equal(C.dayAt(uneven, { ...holiday, weekday: (holiday.weekday + 1) % 7 }), null);
  assert.equal(C.dayAt(uneven, { ...holiday, weekday: (holiday.weekday + 1) % 7, week: 4 }, true), 1);
  assert.equal(C.dayAt(tendays, { year: 1, month: 0, weekday: 0, week: 5 }), null);
  assert.equal(C.dayAt(tendays, { year: 1, month: 0, weekday: 0, week: 5 }, true), 31);
  assert.equal(C.dayAt(tendays, { year: "" as unknown as number, month: 0, weekday: 0, week: 1 }, true), null);
});

test("what an unusable calendar is missing", () => {
  assert.equal(C.problem(raw(7, [30])), null);
  assert.equal(C.make(undefined), null);
  assert.deepEqual(C.problem(raw(0, [30])), ["week"]);
  assert.deepEqual(C.problem(raw(7, [])), ["months"]);
  assert.deepEqual(C.problem(raw(7, [30, 0])), ["days", 1]);
  assert.deepEqual(C.problem(raw(7, [30, 2.5])), ["days", 1]);
  assert.deepEqual(C.problem(raw(2, [30], { week: ["A", " "] })), ["weekday", 1]);
  assert.deepEqual(C.problem(raw(7, [30], { first: "" })), ["first"]);
  assert.deepEqual(C.problem(raw(7, [30], { format: [{ p: "constructor" }] })), ["format"]);
});

test("a longer month shifts what comes after it, not what was before", () => {
  const longer = C.make(raw(7, [31, 2, 28, 5], { start: 3, first: 1492 }))!;
  assert.equal(C.shifts(uneven, longer, 31), false);
  assert.equal(C.shifts(uneven, longer, 32), true);
  assert.equal(C.shifts(uneven, longer, -1), false);
  assert.equal(C.shifts(uneven, C.make(raw(7, [31, 1, 28, 5], { start: 4, first: 1492 }))!, 0), true);
});

test("events that overlap get lanes of their own", () => {
  const found = C.lanes([{ id: "b", start: 3, end: 3 }, { id: "a", start: 1, end: 5 }, { id: "c", start: 4, end: 9 }, { id: "x", start: 20, end: 21 }], 0, 9);
  assert.deepEqual(found.map((e) => [e.id, e.lane]), [["a", 0], ["b", 1], ["c", 1]]);
});
