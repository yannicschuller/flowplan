// Working time for SLA targets (#1264): a database's business hours – the
// weekdays, a time span per day ("09:00"–"17:00", "24:00" for midnight at
// the end) in one time zone – minus its holidays. Pure and client-safe: the
// server computes deadlines with it, the record's traffic light counts the
// time left down with the same functions.
//
// Every day's window is built from the local date and times in the zone
// (Temporal, "compatible" disambiguation), so the clock changes of daylight
// saving time are taken as they are: a working day from 09:00 to 17:00 has
// eight hours on the day the clocks change too, a window that spans the
// change (e.g. 00:00–24:00) one hour less or more.
import { Temporal } from "@js-temporal/polyfill";

export type WorkCalendar = {
  // ISO weekdays, 1 = Monday … 7 = Sunday.
  days: readonly number[];
  from: string;
  to: string;
  timeZone: string;
  // Local dates ("2026-12-25") without working time.
  holidays: readonly string[];
};

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
// The longest a computation looks ahead or back, in days (a calendar that
// never works ends there instead of looping).
const MAX_DAYS = 3 * 366;
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$|^24:00$/;

export const validWorkTime = (value: string) => TIME.test(value);
function validZone(zone: string) {
  try {
    Temporal.Now.instant().toZonedDateTimeISO(zone);
    return true;
  } catch {
    return false;
  }
}
// Whether the calendar has any working time at all.
export function hasWorkingTime(cal: WorkCalendar) {
  return cal.days.some((d) => d >= 1 && d <= 7) && validWorkTime(cal.from) && validWorkTime(cal.to) && cal.from < cal.to && validZone(cal.timeZone);
}

const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
// The moment of a local date and minute of the day in the zone (24:00 is
// the next day's midnight).
function at(date: Temporal.PlainDate, minutes: number, zone: string) {
  const day = minutes >= 24 * 60 ? date.add({ days: 1 }) : date;
  const m = minutes % (24 * 60);
  return day
    .toZonedDateTime({ timeZone: zone, plainTime: new Temporal.PlainTime(Math.floor(m / 60), m % 60) })
    .epochMilliseconds;
}

// A calendar's windows by day (days since 1970-01-01 of the local date),
// computed once: a table of records asks for the same days again and again.
type Prepared = { days: Set<number>; holidays: Set<string>; from: number; to: number; zone: string; windows: Map<number, [number, number] | null> };
const prepared = new Map<string, Prepared | null>();
function prepare(cal: WorkCalendar): Prepared | null {
  const key = JSON.stringify([cal.days, cal.from, cal.to, cal.timeZone, cal.holidays]);
  if (prepared.has(key)) return prepared.get(key)!;
  const p = hasWorkingTime(cal)
    ? { days: new Set(cal.days), holidays: new Set(cal.holidays), from: minutesOf(cal.from), to: minutesOf(cal.to), zone: cal.timeZone, windows: new Map() }
    : null;
  if (prepared.size > 50) prepared.clear();
  prepared.set(key, p);
  return p;
}
const EPOCH = Temporal.PlainDate.from("1970-01-01");
const dayNumber = (date: Temporal.PlainDate) => date.since(EPOCH).days;
const dateOf = (n: number) => EPOCH.add({ days: n });
// The working window of a local date: [start, end) in epoch ms, or null.
function windowOf(p: Prepared, n: number): [number, number] | null {
  if (p.windows.has(n)) return p.windows.get(n)!;
  const date = dateOf(n);
  let w: [number, number] | null = null;
  if (p.days.has(date.dayOfWeek) && !p.holidays.has(date.toString())) {
    const start = at(date, p.from, p.zone),
      end = at(date, p.to, p.zone);
    if (end > start) w = [start, end];
  }
  if (p.windows.size > 20_000) p.windows.clear();
  p.windows.set(n, w);
  return w;
}
// The local day a moment falls on.
const localDay = (ms: number, zone: string) => dayNumber(Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(zone).toPlainDate());
// Days whose windows all start after `ms` can end a walk: a window starts
// no earlier than the day's local midnight, which is at most 14 hours
// before the same date at 00:00 UTC.
const surelyAfter = (n: number, ms: number) => n * 86_400_000 - 14 * 3_600_000 >= ms;

// The working time between two moments, in ms (0 when `to` is not after
// `from`). A calendar without working time counts the plain time.
export function workingMs(cal: WorkCalendar, from: number, to: number): number {
  if (!(to > from)) return 0;
  const p = prepare(cal);
  if (!p) return to - from;
  let total = 0;
  for (let n = localDay(from, p.zone), i = 0; i < MAX_DAYS * 20 && !surelyAfter(n, to); n++, i++) {
    const w = windowOf(p, n);
    if (w) total += Math.max(0, Math.min(w[1], to) - Math.max(w[0], from));
  }
  return total;
}

// The moment at which `ms` of working time have passed after `from`: the
// deadline of a target. 0 ms is `from` itself. Null when the calendar has
// no working time within the next three years.
export function addWorkingMs(cal: WorkCalendar, from: number, ms: number): number | null {
  if (!(ms > 0)) return from;
  const p = prepare(cal);
  if (!p) return from + ms;
  let left = ms;
  for (let n = localDay(from, p.zone), i = 0; i < MAX_DAYS; n++, i++) {
    const w = windowOf(p, n);
    if (w && w[1] > from) {
      const start = Math.max(w[0], from);
      const room = w[1] - start;
      if (left <= room) return start + left;
      left -= room;
    }
  }
  return null;
}

// Whether a moment lies within working time.
export function isWorkingTime(cal: WorkCalendar, ms: number) {
  const p = prepare(cal);
  if (!p) return true;
  const w = windowOf(p, localDay(ms, p.zone));
  return !!w && ms >= w[0] && ms < w[1];
}

// "3 h 20 min", "45 min", "2 d 4 h" – working time for people: a day is a
// working day of the calendar's length (8 h for 09:00–17:00), so "2 d"
// means two working days.
export function formatWorkTime(ms: number, cal: WorkCalendar | null, t: (de: string, en: string) => string) {
  const minutes = Math.max(0, Math.round(Math.abs(ms) / MINUTE));
  const dayMinutes = cal && hasWorkingTime(cal) ? minutesOf(cal.to) - minutesOf(cal.from) : 24 * 60;
  const d = Math.floor(minutes / dayMinutes),
    rest = minutes - d * dayMinutes,
    h = Math.floor(rest / 60),
    m = rest % 60;
  const parts: string[] = [];
  if (d) parts.push(t(`${d} T`, `${d} d`));
  if (h) parts.push(`${h} h`);
  if (m && !d) parts.push(`${m} min`);
  return parts.join(" ") || "0 min";
}
