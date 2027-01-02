// The arithmetic of an invented calendar, without any drawing: day numbers
// to dates and back, the rows of a month, dates as text. Day 0 is the first
// day of the first month of the calendar's first year; days before it are
// negative. Weeks run on across months and years, every year is as long as
// the other. A calendar as the block's state keeps it:
//   { week: [name], start, months: [{ n: name, d: days }], first, era,
//     before, format: [{ p: piece, s: style, a: text after it }],
//     years: [{ y: year, n: name, e: its era's k }],
//     eras: [{ k, n: name, from: year, to: year }], zero: k,
//     short: { before, format }, third: { before, format }, show: events per day, wrap: true }
// short, third: more ways of writing a date (without one brief() makes it).
// start: the weekday of day 0 (index into week), first: the first year.
// With eras (in the order of time) every one counts its own years, from
// `from` to `to`, backwards when `from` is the higher one. The first may
// leave `from` out (it counts down to `to`), the last `to`. Day 0 is then
// in the year `first` of the era `zero`. In here a year is always the plain
// count that goes on through all eras; shown() and yearOf() convert it.
(function () {
  "use strict";
  const LIMITS = { week: 40, months: 60, days: 200, format: 12, years: 500, eras: 40, year: 1000000, day: 1000000000 };
  const PIECES = ["day", "weekday", "weekdayNumber", "week", "month", "monthNumber", "year", "yearName", "era"];
  // "1", "1st" or "1.": part of the calendar, so everybody reads the same date.
  const NUMBERS = ["day", "weekdayNumber", "week", "monthNumber", "year"];
  const STYLES = ["plain", "th", "dot"];
  // How many events a day of the month shows.
  const SHOWN = [3, 5, 10];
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
    for (const way of [raw.short, raw.third])
      if (way !== undefined && (!Array.isArray(way?.format) || !whole(way.format.length, 1, LIMITS.format) || way.format.some((f) => !PIECES.includes(f?.p)))) return ["format"];
    // Names of years came later: a calendar may have none.
    const named = raw.years ?? [];
    if (!Array.isArray(named) || named.length > LIMITS.years) return ["broken"];
    for (const [i, y] of named.entries()) {
      if (!whole(y?.y, -LIMITS.year, LIMITS.year)) return ["namedYear", i];
      if (typeof y.n !== "string" || !y.n.trim()) return ["yearName", i];
      if (named.findIndex((x) => x.y === y.y && x.e === y.e) < i) return ["yearTwice", i];
    }
    return raw.eras === undefined ? null : erasProblem(raw);
  }
  function erasProblem({ eras, zero }) {
    if (!Array.isArray(eras) || !whole(eras.length, 1, LIMITS.eras) || !eras.some((e) => e?.k === zero)) return ["broken"];
    for (const [i, e] of eras.entries()) {
      const open = (v) => v === "" || v === null || v === undefined;
      if (typeof e?.n !== "string" || !e.n.trim()) return ["era", i];
      if (eras.findIndex((x) => x.k === e.k) < i) return ["broken"];
      if (!whole(e.from, -LIMITS.year, LIMITS.year) && !(open(e.from) && i === 0 && eras.length > 1)) return ["eraFrom", i];
      if (!whole(e.to, -LIMITS.year, LIMITS.year) && !(open(e.to) && i === eras.length - 1)) return ["eraTo", i];
    }
    return null;
  }
  // The eras with the plain count of their first and last year (begin, end;
  // the first and the last era have none on their outer side) and `at`, the
  // plain count of a year they would call 0.
  function line({ eras, zero, first }) {
    const list = eras.map((e) => {
      const from = Number.isInteger(e.from) ? e.from : null;
      const to = Number.isInteger(e.to) ? e.to : null;
      return { key: e.k, name: e.n.trim().slice(0, 60), from, to, way: from === null || (to !== null && from > to) ? -1 : 1 };
    });
    const base = list.findIndex((e) => e.key === zero);
    list[base].at = first - list[base].way * first;
    const begin = (e) => e.at + e.way * e.from;
    const end = (e) => e.at + e.way * e.to;
    for (let i = base + 1; i < list.length; i++) list[i].at = end(list[i - 1]) + 1 - list[i].way * list[i].from;
    for (let i = base - 1; i >= 0; i--) list[i].at = begin(list[i + 1]) - 1 - list[i].way * list[i].to;
    list.forEach((e, i) => {
      e.begin = i ? begin(e) : -Infinity;
      e.end = i < list.length - 1 ? end(e) : Infinity;
    });
    return list;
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
      ...way(raw),
      short: way(raw.short ?? brief(raw)),
      third: way(raw.third ?? brief(raw)),
      lanes: SHOWN.includes(raw.show) ? raw.show : SHOWN[0],
      wrap: raw.wrap === true,
      eras: raw.eras ? line(raw) : null,
      years: new Map((raw.years ?? []).map((y) => [nameKey(y.y, raw.eras ? (y.e ?? raw.zero) : undefined), y.n.trim().slice(0, 60)])),
    };
  }
  const way = ({ before, format }) => ({ before: text(before, 40), format: format.map((f) => ({ piece: f.p, style: STYLES.includes(f.s) ? f.s : "plain", after: text(f.a, 40) })) });
  // The short way of writing a date until somebody makes their own: the same
  // without the year, its name and its era.
  function brief({ before, format }) {
    const kept = format.filter((f) => !["year", "yearName", "era"].includes(f.p));
    const pieces = structuredClone(kept.length ? kept : format);
    // The text that led to the year goes with it.
    if (kept.length && kept.at(-1) !== format.at(-1)) pieces.at(-1).a = "";
    return { before: kept[0] === format[0] ? before : "", format: pieces };
  }
  const nameKey = (year, era) => (era === undefined ? String(year) : `${era}:${year}`);
  // A year as people write it: its number, its era ("" without one), its name.
  function shown(c, year) {
    const e = c.eras?.find((x) => year <= x.end);
    const number = e ? (year - e.at) * e.way : year;
    return { number, era: e ? e.name : c.era, key: e?.key, name: c.years.get(nameKey(number, e?.key)) ?? "" };
  }
  // The plain count of year `number` of an era; null when it has none.
  function yearOf(c, number, key) {
    if (!whole(number, -2 * LIMITS.year, 2 * LIMITS.year)) return null;
    if (!c.eras) return number;
    const e = c.eras.find((x) => x.key === key);
    const year = e ? e.at + e.way * number : NaN;
    return year >= e?.begin && year <= e.end ? year : null;
  }
  // The same calendar with day 0 told in the years of another era.
  function anchor(raw, key) {
    const c = make(raw);
    const e = c?.eras?.find((x) => x.key === key);
    return e ? { zero: key, first: (raw.first - e.at) * e.way } : null;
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
    return written(c, toDate(c, n), PIECES);
  }
  const short = (c, n) => written(c, toDate(c, n), PIECES, c.short);
  const third = (c, n) => written(c, toDate(c, n), PIECES, c.third);
  // The pieces of a date that are wanted, with the texts between them.
  function written(c, d, wanted, as = c) {
    const y = shown(c, d.year);
    const values = { day: d.day, weekday: c.week[d.weekday], weekdayNumber: d.weekday + 1, week: d.week, month: c.months[d.month]?.name, monthNumber: d.month + 1, year: y.number, yearName: y.name, era: y.era };
    // A year without a name leaves its piece out. The text that leads to a
    // piece left out at the end goes as well ("2709 the …").
    const pieces = as.format.filter((f) => wanted.includes(f.piece) && (f.piece !== "yearName" || y.name));
    const cut = pieces.at(-1) !== as.format.at(-1);
    return ((pieces[0] === as.format[0] ? as.before : "") + pieces.map(({ piece, style, after }, i) => (NUMBERS.includes(piece) ? numeral(values[piece], style) : values[piece]) + (cut && i === pieces.length - 1 ? "" : after)).join("")).trim();
  }
  // A year or a month as a heading: written like a date, without its day.
  // What dates leave out and a heading needs is added.
  function heading(c, { year, month }) {
    const has = (...pieces) => c.format.some((f) => pieces.includes(f.piece));
    const y = shown(c, year);
    const wanted = ["year", "yearName", "era", ...(month === undefined ? [] : ["month", "monthNumber"])];
    let text = written(c, { year, month }, wanted);
    if (month !== undefined && !has("month", "monthNumber")) text = [c.months[month].name, text].filter(Boolean).join(", ");
    if (!has("year") && !(has("yearName") && y.name)) text = [text, y.number].filter((x) => x !== "").join(text && month !== undefined ? ", " : " ");
    if (c.eras?.length > 1 && !has("era")) text += ` ${y.era}`;
    return text;
  }
  const period = (c, start, end, one = format) => (end > start ? `${one(c, start)} – ${one(c, end)}` : one(c, start));

  // A date as numbers a table can hold (and the name of the era): what the
  // record's optional properties get. Months and weekdays count from 1 there.
  function parts(c, n) {
    const d = toDate(c, n);
    const y = shown(c, d.year);
    return { year: y.number, era: y.era, month: d.month + 1, dayOfMonth: d.day, week: d.week, weekday: d.weekday + 1 };
  }
  // The day of a record: its day number, unless somebody typed another date
  // into its numbers. `linked`: the ones it has; empty ones count as not
  // changed. With a day of the month, week and weekday are only shown.
  // `wrong`: the typed date does not exist, the old one stays.
  function resolve(c, v, linked) {
    const old = read(v.day);
    const was = old === null ? null : parts(c, old);
    const byDay = linked.includes("dayOfMonth");
    const typed = {};
    for (const k of linked) {
      if (byDay && (k === "week" || k === "weekday")) continue;
      const value = k === "era" ? text(v.era, 200).trim() : v[k];
      if (k === "era" ? value : typeof value === "number") typed[k] = value;
    }
    const same = (k) => (k === "era" ? typed.era.toLowerCase() === was.era.toLowerCase() : typed[k] === was[k]);
    const changed = Object.keys(typed).filter((k) => !was || !same(k));
    if (!changed.length || (changed.length === 1 && changed[0] === "era" && !c.eras)) return { start: old };
    const d = { ...was, ...typed };
    const enough = d.year !== undefined && d.month !== undefined && (d.dayOfMonth !== undefined || (d.week !== undefined && d.weekday !== undefined));
    if (!enough) return { start: old };
    // Without an era, the latest one that has this year.
    const eras = c.eras?.filter((e) => (d.era ? e.name.toLowerCase() === d.era.toLowerCase() : yearOf(c, d.year, e.key) !== null));
    const at = { year: yearOf(c, d.year, eras?.at(-1)?.key), month: d.month - 1 };
    const byWeek = !byDay && (linked.includes("week") || linked.includes("weekday")) && d.week !== undefined && d.weekday !== undefined;
    // In another month the weekday and week stay, as far as it has them.
    const day = at.year === null ? null : byWeek ? dayAt(c, { ...at, week: d.week, weekday: d.weekday - 1 }, !changed.some((k) => k === "week" || k === "weekday")) : d.dayOfMonth;
    const start = at.year === null || day === null ? null : toNumber(c, { ...at, day });
    return start === null ? { start: old, wrong: true } : { start };
  }

  // Whether day n of one calendar has another date (or weekday) than day m,
  // by default the same number, of the other.
  function shifts(a, b, n, m = n) {
    const x = toDate(a, n);
    const y = toDate(b, m);
    const [s, u] = [shown(a, x.year), shown(b, y.year)];
    return s.number !== u.number || (!!a.eras && !!b.eras && s.key !== u.key) || x.month !== y.month || x.day !== y.day || x.weekday !== y.weekday || a.week.length !== b.week.length;
  }

  // The events { start, end } that touch the days from…to, each on a lane of
  // its own as long as it lasts, so that a long one runs on in one line.
  // `apart`: those of one day stand below the longer ones, so they may be of
  // any height.
  function lanes(events, from, to, apart = false) {
    if (apart) {
      const long = lanes(events.filter((e) => e.end > e.start), from, to);
      const next = new Map();
      const single = events.filter((e) => e.end <= e.start && e.start >= from && e.start <= to);
      return [...long, ...single.map((e) => {
        const lane = next.get(e.start) ?? Math.max(0, ...long.filter((x) => x.start <= e.start && x.end >= e.start).map((x) => x.lane + 1));
        next.set(e.start, lane + 1);
        return { ...e, lane };
      })];
    }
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

  globalThis.calendar = { LIMITS, PIECES, NUMBERS, STYLES, SHOWN, problem, make, read, weekday, toDate, toNumber, firstOf, addMonths, rows, byWeek, dayAt, numeral, shown, yearOf, anchor, brief, format, short, third, heading, period, parts, resolve, shifts, lanes };
})();
