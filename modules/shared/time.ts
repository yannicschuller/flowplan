// Times of scheduled meetings (#953): a meeting starts at a local time in
// its time zone (start_local "2026-12-10T10:00", time_zone "Europe/Berlin")
// and lasts duration minutes. A series (modules/shared/recurrence.ts rule: daily,
// weekly, monthly, yearly with an interval, until or count, skipped days)
// keeps the local time across clock changes: 10:00 in Berlin stays 10:00
// in winter and summer. Pure – no database (tests/scheduling-ics.test.ts).
import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";
import { occurrenceDates, parseRecurrence, recurrenceSchema, type Recurrence } from "./recurrence";
import { validZone } from "./date-values";

export type MeetingTime = { start_local: string; time_zone: string; duration_min: number; rrule: Recurrence | null };

export const LOCAL_TIME = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/;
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
export function parseRule(raw: Parameters<typeof parseRecurrence>[0]): Recurrence | null {
  if (!raw) return null;
  try {
    if (!z.util.isObject(raw)) return parseRecurrence(raw);
    const parsed = recurrenceSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

// Starts (ms) of the occurrences that overlap [fromMs, toMs), at most `limit`.
export function occurrenceStarts(m: MeetingTime, fromMs: number, toMs: number, limit = 400): number[] {
  const first = localToMs(m.start_local, m.time_zone);
  const length = m.duration_min * MINUTE;
  const overlaps = (start: number) => start < toMs && start + length > fromMs;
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
  const length = m.duration_min * MINUTE;
  if (!m.rrule) return first + length;
  if (!m.rrule.until && !m.rrule.count) return null;
  const startDate = m.start_local.slice(0, 10);
  const dates = occurrenceDates(startDate, m.rrule, startDate, m.rrule.until ?? "9999-12-31", m.rrule.count ?? 5000, "UTC");
  const last = dates.length ? localToMs(`${dates[dates.length - 1]}T${m.start_local.slice(11, 16)}`, m.time_zone) : first;
  return Math.max(first, last) + length;
}
// The occurrence running at `now`, or the next one (null: none left).
export function nextOccurrence(m: MeetingTime, now: number, horizonDays = 800): number | null {
  const length = m.duration_min * MINUTE;
  for (let from = now, i = 0; i < Math.ceil(horizonDays / 30); i++, from += 30 * 86_400_000) {
    const starts = occurrenceStarts(m, from, from + 30 * 86_400_000, 50).filter((s) => s + length > now);
    if (starts.length) return starts[0];
  }
  return null;
}
export const runningAt = (m: MeetingTime, start: number | null, now: number) => start !== null && start <= now && now < start + m.duration_min * MINUTE;
// Whether `start` is one of the series' occurrences.
export function isOccurrence(m: MeetingTime, start: number) {
  return occurrenceStarts(m, start, start + 1, 5).includes(start);
}
