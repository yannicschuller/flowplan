// When a display is on and which playlist it shows (#1473,
// docs/specs/displays.md §3 `power` and `playlist.until`). Pure: a plan, a
// zone and a moment in, the evaluated state and the moment it changes out.
//
// - Times are wall-clock times ("07:00") in the display's zone. A window
//   belongs to the weekday it starts on (1 Monday … 7 Sunday); one that ends
//   at or before its start runs into the next day ("22:00"–"06:00"), and the
//   same time twice is a whole day.
// - Daylight saving: a time that does not exist (02:30 when the clocks go
//   forward) is the same distance after the jump, one that exists twice is
//   the first – "compatible" in Temporal, as calendars do it.
// - No power windows: always on. No playlist window due: the default one.
import { z } from "zod";
import { Temporal } from "@js-temporal/polyfill";

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const days = z
  .array(z.number().int().min(1).max(7))
  .min(1)
  .max(7)
  .transform((list) => [...new Set(list)].sort((a, b) => a - b));
export const displayWindow = z.object({ days, from: time, to: time }).strict();
export const displaySchedule = z
  .object({
    // When the display is on; empty: always.
    power: z.array(displayWindow).max(14).default([]),
    // Playlists by time of day: items name one by its id (slot); the first
    // one due in this order that has items wins over the default playlist.
    slots: z
      .array(displayWindow.extend({ id: z.string().regex(/^[\w-]{1,40}$/), name: z.string().trim().min(1).max(60) }).strict())
      .max(10)
      .default([])
      .refine((slots) => new Set(slots.map((s) => s.id)).size === slots.length),
  })
  .strict();
export type DisplayWindow = z.infer<typeof displayWindow>;
export type DisplaySchedule = z.infer<typeof displaySchedule>;
export const EMPTY_SCHEDULE: DisplaySchedule = { power: [], slots: [] };

type Range = { start: number; end: number };

// The window's ranges around `now`: from the day before (it may still run)
// to eight days ahead (its next weekday).
function ranges(window: DisplayWindow, zone: string, now: number): Range[] {
  const today = Temporal.Instant.fromEpochMilliseconds(now).toZonedDateTimeISO(zone).toPlainDate();
  const at = (day: Temporal.PlainDate, clock: string) => day.toZonedDateTime({ timeZone: zone, plainTime: Temporal.PlainTime.from(clock) }).epochMilliseconds;
  const found: Range[] = [];
  for (let offset = -1; offset <= 8; offset++) {
    const day = today.add({ days: offset });
    if (!window.days.includes(day.dayOfWeek)) continue;
    const start = at(day, window.from);
    const end = at(window.to > window.from ? day : day.add({ days: 1 }), window.to);
    if (end > start) found.push({ start, end });
  }
  return found;
}
const within = (list: Range[], at: number) => list.some((r) => at >= r.start && at < r.end);

// `value` at `now` and the first later moment at which it differs (null:
// not within the next week).
type Followed<T> = { value: T; until: number | null };
function follow<T>(all: Range[], now: number, value: (at: number) => T): Followed<T> {
  const current = value(now);
  const edges = [...new Set(all.flatMap((r) => [r.start, r.end]))].filter((at) => at > now).sort((a, b) => a - b);
  for (const at of edges) if (value(at) !== current) return { value: current, until: at };
  return { value: current, until: null };
}

export type Power = { on: boolean; until: number | null };
export function powerAt(schedule: DisplaySchedule, zone: string, now: number): Power {
  if (!schedule.power.length) return { on: true, until: null };
  const all = schedule.power.flatMap((w) => ranges(w, zone, now));
  const { value, until } = follow(all, now, (at) => within(all, at));
  return { on: value, until };
}

// Which playlist is due: a slot's id, or "" for the default one. `filled`:
// the slots that have items; an empty one never replaces the default.
export type DueSlot = { slot: string; until: number | null };
export function slotAt(schedule: DisplaySchedule, zone: string, now: number, filled: ReadonlySet<string>): DueSlot {
  const slots = schedule.slots.filter((s) => filled.has(s.id)).map((s) => ({ id: s.id, ranges: ranges(s, zone, now) }));
  const { value, until } = follow(slots.flatMap((s) => s.ranges), now, (at) => slots.find((s) => within(s.ranges, at))?.id ?? "");
  return { slot: value, until };
}
