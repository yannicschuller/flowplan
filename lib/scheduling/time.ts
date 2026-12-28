// Times of scheduled meetings (#953): a meeting starts at a local time in
// its time zone (start_local "2026-12-10T10:00", time_zone "Europe/Berlin")
// and lasts duration minutes. A series (lib/recurrence.ts rule: daily,
// weekly, monthly, yearly with an interval, until or count, skipped days)
// keeps the local time across clock changes: 10:00 in Berlin stays 10:00
// in winter and summer. A whole-day meeting (all_day, #1901) starts at 00:00
// and ends at the next midnight there, also on days with 23 or 25 hours.
// Pure – no database (tests/scheduling-ics.test.ts).
import { Temporal } from "@js-temporal/polyfill";
import { occurrenceDates, recurrenceSchema, type Recurrence } from "../recurrence";
import { validZone } from "../date-values";

export type MeetingTime = { start_local: string; time_zone: string; duration_min: number; rrule: Recurrence | null; all_day?: boolean | number };

export const LOCAL_TIME = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/;
export const MAX_DURATION_MIN = 24 * 60;
const MINUTE = 60_000;

// "2026-12-10T10:00" in `zone` as epoch milliseconds. A time that does not
// exist (the hour skipped in spring) moves on, one that exists twice takes
// the first – as calendar apps do.
export function localToMs(local: string, zone: string) {
  return Temporal.PlainDateTime.from(local).toZonedDateTime(zone, { disambiguation: "compatible" }).epochMilliseconds;
}
export function msToLocal(ms: number, zone: string) {
  return Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(zone).toPlainDateTime().toString({ smallestUnit: "minute" });
}
export const validLocal = (value: string) => {
  if (!LOCAL_TIME.test(value)) return false;
  try {
    Temporal.PlainDateTime.from(value);
    return true;
  } catch {
    return false;
  }
};
export { validZone };
export function parseRule(raw: unknown): Recurrence | null {
  if (!raw) return null;
  try {
    const parsed = recurrenceSchema.safeParse(typeof raw === "string" ? JSON.parse(raw) : raw);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

// The end (ms) of the occurrence that starts at `start`.
export function occurrenceEnd(m: Pick<MeetingTime, "time_zone" | "duration_min" | "all_day">, start: number) {
  if (!m.all_day) return start + m.duration_min * MINUTE;
  const day = Temporal.Instant.fromEpochMilliseconds(start).toZonedDateTimeISO(m.time_zone).toPlainDate();
  return day.add({ days: Math.max(1, Math.round(m.duration_min / MAX_DURATION_MIN)) }).toZonedDateTime(m.time_zone).epochMilliseconds;
}

// Starts (ms) of the occurrences that overlap [fromMs, toMs), at most `limit`.
export function occurrenceStarts(m: MeetingTime, fromMs: number, toMs: number, limit = 400): number[] {
  const first = localToMs(m.start_local, m.time_zone);
  const length = m.duration_min * MINUTE;
  const overlaps = (start: number) => start < toMs && occurrenceEnd(m, start) > fromMs;
  if (!m.rrule) return overlaps(first) ? [first] : [];
  const time = m.start_local.slice(11, 16);
  const day = (ms: number) => Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(m.time_zone).toPlainDate();
  const from = day(Math.max(first, fromMs - length)).subtract({ days: 1 }).toString();
  const to = day(Math.max(first, toMs)).add({ days: 1 }).toString();
  const out: number[] = [];
  if (overlaps(first)) out.push(first);
  for (const date of occurrenceDates(m.start_local.slice(0, 10), m.rrule, from, to, limit + 2, "UTC")) {
    const start = localToMs(`${date}T${time}`, m.time_zone);
    if (start > first && overlaps(start)) out.push(start);
    if (out.length >= limit) break;
  }
  return out;
}
// The end of the last occurrence; null for a series without an end.
export function seriesEndMs(m: MeetingTime): number | null {
  const first = localToMs(m.start_local, m.time_zone);
  if (!m.rrule) return occurrenceEnd(m, first);
  if (!m.rrule.until && !m.rrule.count) return null;
  const startDate = m.start_local.slice(0, 10);
  const dates = occurrenceDates(startDate, m.rrule, startDate, m.rrule.until ?? "9999-12-31", m.rrule.count ?? 5000, "UTC");
  const last = dates.length ? localToMs(`${dates[dates.length - 1]}T${m.start_local.slice(11, 16)}`, m.time_zone) : first;
  return occurrenceEnd(m, Math.max(first, last));
}
// The occurrence running at `now`, or the next one (null: none left).
export function nextOccurrence(m: MeetingTime, now: number, horizonDays = 800): number | null {
  for (let from = now, i = 0; i < Math.ceil(horizonDays / 30); i++, from += 30 * 86_400_000) {
    const starts = occurrenceStarts(m, from, from + 30 * 86_400_000, 50).filter((s) => occurrenceEnd(m, s) > now);
    if (starts.length) return starts[0];
  }
  return null;
}
export const runningAt = (m: MeetingTime, start: number | null, now: number) => start !== null && start <= now && now < occurrenceEnd(m, start);
// Whether `start` is one of the series' occurrences.
export function isOccurrence(m: MeetingTime, start: number) {
  return occurrenceStarts(m, start, start + 1, 5).includes(start);
}
