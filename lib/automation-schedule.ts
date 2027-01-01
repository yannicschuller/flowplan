// When a scheduled automation is due (lib/automations.ts): the latest
// scheduled time that has passed, but not one from before the rule was set
// up. Missed runs (server down) are not made up one by one; the latest one
// runs once. Client-safe.
import { Temporal } from "./date-values";
import type { ScheduleTrigger } from "./database-settings-schema";

export type Slot = { key: string; date: string; time: string; at: number };
// Every `interval` hours at `minute` (#2119): schedules of workflows only,
// the rules of a database know no hours.
export type HourlyTrigger = { freq: "hourly"; interval: number; minute: number; timeZone: string };

const HOUR = 3_600_000;
// The hours are real ones, counted in UTC, so a clock change neither
// repeats nor skips a slot; the minute is the local one (zones with half
// hours). Every UTC hour holds exactly one slot. The first is the next such
// minute from `since` on, the others follow every `interval` hours. The key
// starts with the local time, so keys sort together with those of the other
// rhythms, and ends with the UTC time, as an hour repeated in autumn needs.
function latestHour(trigger: HourlyTrigger, zone: string, sinceMs: number, now: number): Slot | null {
  const at = (hour: number) => {
    const offset = Temporal.Instant.fromEpochMilliseconds(hour * HOUR).toZonedDateTimeISO(zone).offsetNanoseconds / 60e9;
    return hour * HOUR + ((((trigger.minute - Math.round(offset)) % 60) + 60) % 60) * 60_000;
  };
  let first = Math.floor(sinceMs / HOUR);
  if (at(first) < sinceMs) first++;
  let last = Math.floor(now / HOUR);
  if (at(last) > now) last--;
  if (last < first) return null;
  const n = trigger.interval || 1;
  const time = at(last - ((last - first) % n));
  const [date, clock] = Temporal.Instant.fromEpochMilliseconds(time).toZonedDateTimeISO(zone).toPlainDateTime().toString({ smallestUnit: "minute" }).split("T");
  return { key: `${date}T${clock}/${new Date(time).toISOString().slice(0, 16)}Z`, date, time: clock, at: time };
}
// The moment of an hourly slot's key; null for a key of another rhythm.
export function hourlySlotTime(key: string): number | null {
  const utc = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}\/(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z)$/.exec(key)?.[1];
  return utc ? Date.parse(utc) : null;
}

export function latestSlot(trigger: ScheduleTrigger | HourlyTrigger, since: string, now: number): Slot | null {
  let zone: string;
  try {
    zone = Temporal.Instant.fromEpochMilliseconds(0).toZonedDateTimeISO(trigger.timeZone).timeZoneId;
  } catch {
    return null;
  }
  const sinceMs = Date.parse(since);
  if (!Number.isFinite(sinceMs) || sinceMs > now) return null;
  if (trigger.freq === "hourly") return latestHour(trigger, zone, sinceMs, now);
  const local = (ms: number) => Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(zone).toPlainDate();
  const start = local(sinceMs),
    today = local(now);
  const [hour, minute] = trigger.time.split(":").map(Number);
  const at = (date: Temporal.PlainDate) => date.toPlainDateTime({ hour, minute }).toZonedDateTime(zone).epochMilliseconds;
  const n = trigger.interval || 1;
  // The k-th scheduled day after the start (k = 0: the first period).
  let day: (k: number) => Temporal.PlainDate;
  let k: number;
  if (trigger.freq === "daily") {
    day = (i) => start.add({ days: i * n });
    k = Math.floor(start.until(today, { largestUnit: "days" }).days / n);
  } else if (trigger.freq === "weekly") {
    const monday = start.subtract({ days: start.dayOfWeek - 1 });
    day = (i) => monday.add({ weeks: i * n, days: trigger.weekday - 1 });
    k = Math.floor(monday.until(today, { largestUnit: "days" }).days / 7 / n);
  } else {
    const first = start.with({ day: 1 });
    day = (i) => {
      const month = first.add({ months: i * n });
      return month.with({ day: Math.min(trigger.day, month.daysInMonth) });
    };
    k = Math.floor((today.year * 12 + today.month - (start.year * 12 + start.month)) / n);
  }
  // At most two steps back: the slot of this period may still be ahead.
  for (let i = k + 1; i >= Math.max(0, k - 2); i--) {
    const date = day(i),
      time = at(date);
    if (time > now) continue;
    if (time < sinceMs) return null;
    return { key: `${date.toString()}T${trigger.time}`, date: date.toString(), time: trigger.time, at: time };
  }
  return null;
}
