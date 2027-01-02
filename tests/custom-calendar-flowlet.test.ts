// The arithmetic of the official Flowlet "Custom calendar"
// (official-flowlets/custom-calendar/calendar.js): day numbers to dates and
// back, the rows of a month and dates as text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInThisContext } from "node:vm";

type Fields = { year: number; month: number; day: number };
type Calendar = { lanes: number; wrap: boolean; week: string[]; months: { name: string; days: number; offset: number }[]; length: number; first: number };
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
  shown(c: Calendar, year: number): { number: number; era: string; key?: number; name: string };
  yearOf(c: Calendar, number: number, key?: number): number | null;
  anchor(raw: unknown, key: number): { zero: number; first: number } | null;
  heading(c: Calendar, at: { year: number; month?: number }): string;
  format(c: Calendar, n: number): string;
  short(c: Calendar, n: number): string;
  third(c: Calendar, n: number): string;
  brief(raw: unknown): { before: string; format: unknown[] };
  period(c: Calendar, start: number, end: number, one?: (c: Calendar, n: number) => string): string;
  parts(c: Calendar, n: number): { year: number; era: string; month: number; dayOfMonth: number; week: number; weekday: number };
  resolve(c: Calendar, values: Record<string, unknown>, linked: string[]): { start: number | null; wrong?: boolean };
  shifts(a: Calendar, b: Calendar, n: number, m?: number): boolean;
  lanes(events: Range[], from: number, to: number, apart?: boolean): (Range & { lane: number })[];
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
  // Names on several lines: what lasts one day stands below the longer ones.
  const apart = C.lanes([{ id: "b", start: 3, end: 3 }, { id: "d", start: 3, end: 3 }, { id: "a", start: 1, end: 2 }, { id: "c", start: 2, end: 9 }, { id: "e", start: 12, end: 12 }], 0, 9, true);
  assert.deepEqual(apart.map((e) => [e.id, e.lane]), [["a", 0], ["c", 1], ["b", 2], ["d", 3]]);
});

test("the short date: without the year until somebody writes it their own way", () => {
  const long = { format: [{ p: "weekdayNumber", a: "-ten of " }, { p: "week", s: "th", a: ", " }, { p: "month", a: ". " }, { p: "year", a: " " }, { p: "era", a: ", " }, { p: "yearName" }], era: "A.A.", first: 2764, years: [{ y: 2764, n: "Year of The Elemental" }] };
  const own = C.make(raw(10, [40, 40], long))!;
  assert.equal(C.format(own, 14), "5-ten of 2nd, M1. 2764 A.A., Year of The Elemental");
  assert.equal(C.short(own, 14), "5-ten of 2nd, M1");
  assert.equal(C.period(own, 14, 15, C.short), "5-ten of 2nd, M1 – 6-ten of 2nd, M1");
  const shorter = C.make(raw(10, [40, 40], { ...long, short: { before: "", format: long.format.slice(0, 2) } }))!;
  assert.equal(C.short(shorter, 14), "5-ten of 2nd,");
  // The third one is written its own way, whatever the second does.
  const three = C.make(raw(10, [40, 40], { ...long, short: { before: "", format: [{ p: "month" }] }, third: { before: "Year ", format: [{ p: "year" }] } }))!;
  assert.deepEqual([C.short(three, 14), C.third(three, 14), C.third(own, 14)], ["M1", "Year 2764", "5-ten of 2nd, M1"]);
  assert.equal(C.make(raw(7, [30], { third: { format: [] } })), null);
  assert.equal(C.short(C.make(raw(7, [30], { format: [{ p: "year" }] }))!, 0), "1", "a date of the year alone stays as it is");
  assert.equal(C.make(raw(7, [30], { short: { format: [] } })), null);
  assert.equal(C.make(raw(7, [30], { short: null })), null);
});

test("how many events a day shows: 3, 5 or 10", () => {
  assert.deepEqual([undefined, 5, 10, 7, "5"].map((show) => C.make(raw(7, [30], { show }))!.lanes), [3, 5, 10, 3, 3]);
  assert.deepEqual([undefined, true, 1].map((wrap) => C.make(raw(7, [30], { wrap }))!.wrap), [false, true, false]);
});

// The history of a world with a stretch of time its people know nothing of.
const eras = [
  { k: 1, n: "B.R.", from: "", to: 1 },
  { k: 2, n: "1st A.A.", from: 1, to: 1041 },
  { k: 3, n: "T.L.E.", from: 1, to: 2506 },
  { k: 4, n: "A.A.", from: 1042, to: "" },
];
const history = (more: object = {}) => raw(10, [40, 40], { eras, zero: 4, format: [{ p: "month", a: ", " }, { p: "year", a: " " }, { p: "era" }], ...more });

test("eras: every one counts its own years, also backwards, one after the other", () => {
  const c = C.make(history())!;
  const at = (number: number, key: number) => C.yearOf(c, number, key)!;
  const text = (year: number) => C.format(c, C.toNumber(c, { year, month: 0, day: 1 })!);
  // Day 0 stays the first day of year 1, counted back from today's era.
  assert.equal(at(2764, 4), 2764);
  assert.equal(at(1042, 4) - 1, at(2506, 3));
  assert.equal(at(1, 3) - 1, at(1041, 2));
  assert.equal(at(1, 2) - 1, at(1, 1));
  assert.equal(at(1, 1) - at(4867, 1), 4866);
  assert.deepEqual([at(4867, 1), at(1, 1), at(1005, 2), at(1712, 3), at(1042, 4)].map(text), ["M1, 4867 B.R.", "M1, 1 B.R.", "M1, 1005 1st A.A.", "M1, 1712 T.L.E.", "M1, 1042 A.A."]);
  // Years an era does not have.
  assert.deepEqual([C.yearOf(c, 1042, 2), C.yearOf(c, 0, 3), C.yearOf(c, 2507, 3), C.yearOf(c, 1041, 4), C.yearOf(c, 0, 1), C.yearOf(c, 1, 9)], [null, null, null, null, null, null]);
  for (let year = at(5000, 1); year < at(3000, 4); year += 7) {
    const y = C.shown(c, year);
    assert.equal(C.yearOf(c, y.number, y.key), year);
  }
});

test("eras: the same calendar whichever of them day 0 is told in", () => {
  const c = C.make(history())!;
  for (const { k } of eras) {
    const other = C.make(history(C.anchor(history(), k)!))!;
    for (const n of [-900000, -90000, -1, 0, 1, 83360, 200000]) {
      assert.equal(C.format(other, n), C.format(c, n));
      assert.equal(C.shifts(c, other, n), false);
    }
  }
  // An era put in between: later dates stay, earlier ones move.
  const before = C.make(history({ eras: undefined, zero: undefined }))!;
  assert.equal(C.shifts(before, c, 2764 * 80), false);
  assert.equal(C.shifts(before, c, 500 * 80), true);
});

test("eras: names of years belong to one of them, and what is missing is told", () => {
  const c = C.make(history({ years: [{ y: 851, n: "Pantheon", e: 3 }, { y: 2764, n: "Elemental" }] }))!;
  const name = (number: number, key: number) => C.shown(c, C.yearOf(c, number, key)!).name;
  assert.deepEqual([name(851, 3), name(851, 2), name(2764, 4)], ["Pantheon", "", "Elemental"]);
  const wrong = (list: unknown, more: object = {}) => C.problem(history({ eras: list, ...more }));
  assert.equal(wrong(eras), null);
  assert.deepEqual(wrong([]), ["broken"]);
  assert.deepEqual(wrong(eras, { zero: 9 }), ["broken"]);
  assert.deepEqual(wrong([eras[3], eras[0]]), ["eraTo", 0]);
  assert.deepEqual(wrong([eras[1], { ...eras[3], from: "" }]), ["eraFrom", 1]);
  assert.deepEqual(wrong([{ ...eras[3], n: " " }]), ["era", 0]);
  assert.deepEqual(wrong([{ ...eras[3], from: "" }]), ["eraFrom", 0]);
  assert.deepEqual(C.problem(raw(7, [30], { years: [{ y: 5, n: "A", e: 1 }, { y: 5, n: "B", e: 2 }, { y: 5, n: "C", e: 2 }] })), ["yearTwice", 2]);
});

test("a heading is written like a date, without the day", () => {
  const head = (format: object[], year = 2764, more: object = {}) => {
    const c = C.make(raw(10, [40], { before: "on ", years: [{ y: 2764, n: "Year of the Elemental" }], format, ...more }))!;
    return [C.heading(c, { year, month: 0 }), C.heading(c, { year })];
  };
  const day = [{ p: "weekdayNumber", a: "-ten of " }, { p: "week", s: "th", a: ", " }, { p: "month", a: ", " }];
  assert.deepEqual(head([...day, { p: "yearName" }]), ["M1, Year of the Elemental", "Year of the Elemental"]);
  assert.deepEqual(head([...day, { p: "yearName" }], 3), ["M1, 3", "3"]);
  assert.deepEqual(head([...day, { p: "year", a: " the " }, { p: "yearName" }], 3), ["M1, 3", "3"]);
  assert.deepEqual(head([{ p: "month", a: " " }, { p: "day", s: "th", a: ", year " }, { p: "year" }]), ["on M1 2764", "2764"]);
  assert.deepEqual(head([{ p: "year", a: "/" }, { p: "monthNumber", a: "/" }, { p: "day" }]), ["on 2764/1", "on 2764"]);
  assert.deepEqual(head([{ p: "day" }]), ["M1, 2764", "2764"]);
  assert.deepEqual(head([{ p: "month" }], 2764, { eras, zero: 4 }), ["on M1, 2764 A.A.", "2764 A.A."]);
});

test("a date typed into a record counts, whichever numbers it has", () => {
  const all = [["year", "month", "dayOfMonth"], ["year", "month", "week", "weekday"], ["year", "month", "dayOfMonth", "week", "weekday"]];
  for (const c of [tendays, uneven])
    for (const linked of all)
      for (const n of [-700, -1, 0, 5, 39, 40, 64, 66, 1234]) {
        const values = { day: n, ...C.parts(c, n) };
        // Nothing typed: the day number says it, also with empty numbers.
        assert.deepEqual(C.resolve(c, values, linked), { start: n });
        assert.deepEqual(C.resolve(c, { day: n, year: null }, linked), { start: n });
        // A whole other date, for a record with a day and one without.
        for (const m of [-90, 0, 31, 77, 2000]) {
          assert.equal(C.resolve(c, { ...values, ...C.parts(c, m) }, linked).start, m);
          assert.equal(C.resolve(c, { day: null, ...C.parts(c, m) }, linked).start, m);
        }
      }
  const at = { day: 22, ...C.parts(tendays, 22) };
  assert.deepEqual([at.week, at.weekday, at.month], [3, 3, 1]);
  assert.equal(C.resolve(tendays, { ...at, week: 4 }, all[1]).start, 32);
  assert.equal(C.resolve(tendays, { ...at, month: 2 }, all[1]).start, 62);
  assert.equal(C.resolve(tendays, { ...at, year: 2 }, ["year"]).start, 622);
  // With a day of the month, week and weekday only show.
  assert.equal(C.resolve(tendays, { ...at, week: 4 }, all[2]).start, 22);
  // Not there: the old date stays.
  assert.deepEqual(C.resolve(tendays, { ...at, month: 16 }, all[0]), { start: 22, wrong: true });
  assert.deepEqual(C.resolve(tendays, { ...at, dayOfMonth: 41 }, all[0]), { start: 22, wrong: true });
  assert.deepEqual(C.resolve(tendays, { ...at, weekday: 11 }, all[1]), { start: 22, wrong: true });
  assert.deepEqual(C.resolve(tendays, { ...at, month: 1.5 }, all[0]), { start: 22, wrong: true });
  // Not complete yet.
  assert.deepEqual(C.resolve(tendays, { year: 3, month: 2 }, all[0]), { start: null });
});

test("a date typed into a record: eras by their names", () => {
  const c = C.make(raw(10, [40, 40], { eras: [{ k: 1, n: "B.R.", from: "", to: 1 }, { k: 2, n: "1st A.A.", from: 1, to: 1041 }, { k: 3, n: "T.L.E.", from: 1, to: 2506 }, { k: 4, n: "A.A.", from: 1042, to: "" }], zero: 4, first: 2709 }))!;
  const linked = ["year", "era", "month", "dayOfMonth"];
  const today = { day: 0, ...C.parts(c, 0) };
  assert.deepEqual([today.year, today.era], [2709, "A.A."]);
  const lost = C.resolve(c, { ...today, year: 1712, era: "t.l.e. " }, linked).start!;
  assert.deepEqual([C.parts(c, lost).year, C.parts(c, lost).era], [1712, "T.L.E."]);
  assert.deepEqual(C.resolve(c, { ...today, era: "1st A.A." }, linked), { start: 0, wrong: true });
  assert.deepEqual(C.resolve(c, { ...today, era: "Nobody's" }, linked), { start: 0, wrong: true });
  // Without an era: the one the event is in, or the latest with this year.
  assert.equal(C.parts(c, C.resolve(c, { day: lost, year: 5, month: 1, dayOfMonth: 1 }, linked).start!).era, "T.L.E.");
  assert.equal(C.parts(c, C.resolve(c, { year: 5, month: 1, dayOfMonth: 1 }, linked).start!).era, "T.L.E.");
  assert.equal(C.parts(c, C.resolve(c, { year: 3000, month: 1, dayOfMonth: 1 }, linked).start!).era, "A.A.");
});
