// The times an appointment type offers (#1655), worked out from its
// availability alone: per local day in the type's time zone, across clock
// changes – 9 to 17 stays 9 to 17, a range over the skipped hour is an hour
// shorter, one over the repeated hour an hour longer. What is taken is left
// out in ./free.ts. Pure (tests/appointments-slots.test.ts).
import { Temporal } from "@js-temporal/polyfill";
import { localToMs } from "@/modules/shared/time";
import type { TimeRange, TypeConfig } from "./config";
import { holidayOn } from "./holidays";
import { WEEKDAYS } from "./shared";

const MINUTE = 60_000;
export type Span = [number, number];

// How often an appointment may begin: every half hour, short ones back to back.
export const stepOf = (duration: number) => Math.min(duration, 30);
export const dayOf = (ms: number, zone: string) => Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(zone).toPlainDate();
export const dayStart = (date: Temporal.PlainDate, zone: string) => date.toZonedDateTime({ timeZone: zone }).epochMilliseconds;

// The ranges of one day: the single day's own ones instead of the
// weekday's, none on a public holiday that was not opened again. Everything that opens or blocks whole days is decided here.
export function rangesOf(c: Pick<TypeConfig, "weekly" | "exceptions" | "holidays">, date: Temporal.PlainDate): TimeRange[] {
  const key = date.toString();
  const own = c.exceptions.find((e) => e.date === key)?.ranges;
  if (own) return own;
  if (c.holidays && !c.holidays.open.includes(key) && holidayOn(c.holidays, key)) return [];
  return c.weekly[WEEKDAYS[date.dayOfWeek - 1]] ?? [];
}

// Every start in [from, to) the availability allows: not sooner than the
// notice after `asked`, not further ahead than the horizon.
export function offeredStarts(c: TypeConfig, from: number, to: number, now: number, asked = now): number[] {
  const zone = c.timeZone;
  const length = c.duration * MINUTE;
  const step = stepOf(c.duration) * MINUTE;
  const earliest = Math.max(from, now + 1, asked + c.notice * MINUTE);
  const last = dayOf(now, zone).add({ days: c.horizon });
  const out: number[] = [];
  let day = dayOf(earliest, zone);
  const until = dayOf(to, zone);
  for (; Temporal.PlainDate.compare(day, until) <= 0 && Temporal.PlainDate.compare(day, last) <= 0; day = day.add({ days: 1 }))
    for (const [open, close] of rangesOf(c, day)) {
      const end = close === "24:00" ? dayStart(day.add({ days: 1 }), zone) : localToMs(`${day.toString()}T${close}`, zone);
      for (let start = localToMs(`${day.toString()}T${open}`, zone); start + length <= end; start += step) if (start >= earliest && start < to) out.push(start);
    }
  return out;
}

// A time with its buffers is free when nothing taken touches it.
export const clear = (taken: readonly Span[], start: number, end: number) => !taken.some(([s, e]) => s < end && e > start);
