// The arithmetic of an invented calendar, without any drawing: day numbers
// to dates and back, the rows of a month, dates as text. Day 0 is the first
// day of the first month of the calendar's first year; days before it are
// negative. Weeks run on across months and years, every year is as long as
// the other. A calendar as the block's state keeps it:
//   { week: [name], start, months: [{ n: name, d: days }], first, era,
//     before, format: [{ p: piece, s: style, a: text after it }],
//     years: [{ y: year, n: name }] }
// start: the weekday of day 0 (index into week), first: the first year.
(function () {
  "use strict";
  const LIMITS = { week: 40, months: 60, days: 200, format: 12, years: 300, year: 1000000, day: 1000000000 };
  const PIECES = ["day", "weekday", "weekdayNumber", "week", "month", "monthNumber", "year", "yearName", "era"];
  // "1", "1st" or "1.": part of the calendar, so everybody reads the same date.
  const NUMBERS = ["day", "weekdayNumber", "week", "monthNumber", "year"];
  const STYLES = ["plain", "th", "dot"];
  const mod = (a, b) => ((a % b) + b) % b;
  const whole = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
  const text = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");

  // What is wrong with a calendar: [code, place] of the first problem, or null.
  function problem(raw) {
    if (!raw || !Array.isArray(raw.week) || !Array.isArray(raw.months) || !Array.isArray(raw.format)) return ["broken"];
    if (!whole(raw.week.length, 1, LIMITS.week)) return ["week"];
    if (!whole(raw.months.length, 1, LIMITS.months)) return ["months"];
    const empty = raw.week.findIndex((n) => typeof n !== "string" || !n.trim());
    if (empty >= 0) return ["weekday", empty];
    for (const [i, m] of raw.months.entries()) {
      if (!m || typeof m.n !== "string" || !m.n.trim()) return ["month", i];
      if (!whole(m.d, 1, LIMITS.days)) return ["days", i];
    }
    if (!whole(raw.first, -LIMITS.year, LIMITS.year)) return ["first"];
    if (!whole(raw.start, 0, raw.week.length - 1)) return ["start"];
    if (!whole(raw.format.length, 1, LIMITS.format) || raw.format.some((f) => !PIECES.includes(f?.p))) return ["format"];
    // Names of years came later: a calendar may have none.
    const named = raw.years ?? [];
    if (!Array.isArray(named) || named.length > LIMITS.years) return ["broken"];
    for (const [i, y] of named.entries()) {
      if (!whole(y?.y, -LIMITS.year, LIMITS.year)) return ["namedYear", i];
      if (typeof y.n !== "string" || !y.n.trim()) return ["yearName", i];
      if (named.findIndex((x) => x.y === y.y) < i) return ["yearTwice", i];
    }
    return null;
  }
  // A calendar to reckon with, or null when the stored one is unusable.
  function make(raw) {
    if (problem(raw)) return null;
    const months = raw.months.map((m) => ({ name: m.n.trim().slice(0, 60), days: m.d }));
    let length = 0;
    for (const m of months) {
      m.offset = length;
      length += m.days;
    }
    return {
      week: raw.week.map((n) => n.trim().slice(0, 60)),
      months,
      length,
      first: raw.first,
      start: raw.start,
      era: text(raw.era, 60).trim(),
      before: text(raw.before, 40),
      format: raw.format.map((f) => ({ piece: f.p, style: STYLES.includes(f.s) ? f.s : "plain", after: text(f.a, 40) })),
      years: new Map((raw.years ?? []).map((y) => [y.y, y.n.trim().slice(0, 60)])),
    };
  }

  // The day number of a record's value; null when it has none.
  const read = (v) => (typeof v === "number" && Math.abs(v) <= LIMITS.day ? Math.floor(v) : null);
  const weekday = (c, n) => mod(n + c.start, c.week.length);
  // Months and weekdays count from 0, days and weeks of the month from 1.
  function toDate(c, n) {
    const years = Math.floor(n / c.length);
    const rest = n - years * c.length;
    let month = c.months.length - 1;
    while (c.months[month].offset > rest) month--;
    const day = rest - c.months[month].offset + 1;
    const lead = weekday(c, n - day + 1);
    return { year: c.first + years, month, day, weekday: weekday(c, n), week: Math.floor((lead + day - 1) / c.week.length) + 1 };
  }
  // null when the calendar does not have this date.
  function toNumber(c, { year, month, day }) {
    if (!whole(year, -2 * LIMITS.year, 2 * LIMITS.year) || !c.months[month] || !whole(day, 1, c.months[month].days)) return null;
    const n = (year - c.first) * c.length + c.months[month].offset + day - 1;
    return Math.abs(n) <= LIMITS.day ? n : null;
  }
  const firstOf = (c, { year, month }) => (year - c.first) * c.length + c.months[month].offset;
  function addMonths(c, { year, month }, by) {
    const at = year * c.months.length + month + by;
    return { year: Math.floor(at / c.months.length), month: mod(at, c.months.length) };
  }
  // The rows of a month: day numbers, null for the places before and after it.
  function rows(c, at) {
    const first = firstOf(c, at);
    const days = c.months[at.month].days;
    const lead = weekday(c, first);
    const width = c.week.length;
    return Array.from({ length: Math.ceil((lead + days) / width) }, (_, row) =>
      Array.from({ length: width }, (_, column) => {
        const day = row * width + column - lead;
        return day >= 0 && day < days ? first + day : null;
      }),
    );
  }

  // Whether dates are given by weekday and week ("2-ten of 3rd"): where they
  // are written with the week and without the day of the month.
  const byWeek = (c) => c.format.some((f) => f.piece === "week") && !c.format.some((f) => f.piece === "day");
  // The day of the month on a weekday (from 0) of a week (from 1); null when
  // the month has none there. With `near`, the closest day of that week, or
  // of the last week the month has.
  function dayAt(c, { year, month, weekday: column, week }, near = false) {
    if (!whole(year, -2 * LIMITS.year, 2 * LIMITS.year) || !c.months[month]) return null;
    const grid = rows(c, { year, month });
    const row = grid[(near ? Math.min(week, grid.length) : week) - 1] ?? [];
    let n = row[column] ?? null;
    if (n === null && near) n = row.filter((x) => x !== null).sort((a, b) => Math.abs(weekday(c, a) - column) - Math.abs(weekday(c, b) - column))[0];
    return n === null ? null : n - firstOf(c, { year, month }) + 1;
  }

  function numeral(n, style) {
    if (style === "dot") return `${n}.`;
    if (style !== "th") return String(n);
    const last = Math.abs(n) % 100;
    return n + (last > 10 && last < 14 ? "th" : { 1: "st", 2: "nd", 3: "rd" }[last % 10] || "th");
  }
  function format(c, n) {
    const d = toDate(c, n);
    const values = { day: d.day, weekday: c.week[d.weekday], weekdayNumber: d.weekday + 1, week: d.week, month: c.months[d.month].name, monthNumber: d.month + 1, year: d.year, yearName: c.years.get(d.year) ?? "", era: c.era };
    // A year without a name leaves its piece out, at the end also the text
    // that leads to it ("2709 the …").
    const pieces = c.format.filter((f) => f.piece !== "yearName" || values.yearName);
    const cut = c.format.at(-1).piece === "yearName" && !values.yearName;
    return (c.before + pieces.map(({ piece, style, after }, i) => (NUMBERS.includes(piece) ? numeral(values[piece], style) : values[piece]) + (cut && i === pieces.length - 1 ? "" : after)).join("")).trim();
  }
  const period = (c, start, end) => (end > start ? `${format(c, start)} – ${format(c, end)}` : format(c, start));

  // Whether a day number gets another date (or weekday) in the other calendar.
  function shifts(a, b, n) {
    const x = toDate(a, n);
    const y = toDate(b, n);
    return x.year !== y.year || x.month !== y.month || x.day !== y.day || x.weekday !== y.weekday || a.week.length !== b.week.length;
  }

  // The events { start, end } that touch the days from…to, each on a lane of
  // its own as long as it lasts, so that a long one runs on in one line.
  function lanes(events, from, to) {
    const ends = [];
    return events
      .filter((e) => e.start <= to && e.end >= from)
      .sort((a, b) => a.start - b.start || b.end - a.end)
      .map((e) => {
        let lane = ends.findIndex((end) => end < e.start);
        if (lane < 0) lane = ends.length;
        ends[lane] = e.end;
        return { ...e, lane };
      });
  }

  globalThis.calendar = { LIMITS, PIECES, NUMBERS, STYLES, problem, make, read, weekday, toDate, toNumber, firstOf, addMonths, rows, byWeek, dayAt, numeral, format, period, shifts, lanes };
})();
