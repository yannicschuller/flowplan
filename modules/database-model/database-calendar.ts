import { isCellText } from "./empty-value";
import type { CalendarConfig } from "@/modules/shared/calendar-schema";
export { calendarSchema, type CalendarConfig } from "@/modules/shared/calendar-schema";
import { z } from "zod";
import { localeTag, shortWeekdays, textLocale, weekStart, type Locale } from "@/modules/i18n/i18n";
import {
  Temporal,
  validZone,
  validDateValue,
  isTimed,
  instantOf,
  localToInstant,
  hasOffset,
} from "@/modules/shared/date-values";
import type { ClockHours } from "@/modules/shared/clock-pref";
import { COMPUTED_SCHEDULE_MESSAGE, scheduleFields, schedulePatch } from "./database-timeline";
import type { Field, Row, View } from "@/modules/shared/types";

export const isWeekend = (date: string) =>
  Temporal.PlainDate.from(date).dayOfWeek >= 6;
// Weekday labels in display order, in the reader's language.
export function weekdayLabels(
  config: Pick<CalendarConfig, "weekStart" | "showWeekends">,
  locale: Locale = "de",
) {
  // Monday … Sunday (5 January 2026 was a Monday).
  const labels =
    locale === "de"
      ? ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"]
      : textLocale(locale) === "en"
        ? ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
        : shortWeekdays(localeTag(locale));
  const days = calendarWeekStart(config, locale) === "sunday" ? [6, 0, 1, 2, 3, 4, 5] : [0, 1, 2, 3, 4, 5, 6];
  return days.filter((d) => config.showWeekends !== false || d < 5).map((d) => labels[d]);
}
// The view's first day of the week, or the reader's when the view has none.
export const calendarWeekStart = (config: Pick<CalendarConfig, "weekStart">, locale: Locale = "de") =>
  config.weekStart ?? weekStart(locale);
export const calendarChangeSchema = z.discriminatedUnion("operation", [
  z.object({
    operation: z.literal("set-range"),
    start: z.string().max(80),
    end: z.string().max(80),
    timeZone: z.string().max(100),
  }),
  z.object({
    operation: z.literal("move-calendar"),
    days: z.number().int().min(-366000).max(366000),
    timeZone: z.string().max(100),
  }),
  z.object({
    operation: z.enum(["move-time", "resize-time-start", "resize-time-end"]),
    at: z.string().max(80),
    timeZone: z.string().max(100),
  }),
]);
export type CalendarChange = z.infer<typeof calendarChangeSchema>;
export type CalendarRange = {
  timed: boolean;
  start: string;
  end: string;
  startMs: number;
  endMs: number;
  implicitEnd: boolean;
};
// Dates as nearly every record has them: "2026-10-06", "2026-10-06T08:00" and
// "2026-10-06T08:00:00Z" of the years 1000 to 9999. calendarRange reads these
// without Temporal, since a calendar app's poll places every record of the
// database. Other offsets, fractions of a second, other years and days that
// do not exist are read through Temporal.
const PLAIN_DATE = /^([1-9]\d{3})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(?:T([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?(Z)?)?$/;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// `at`: the written date and time taken as UTC.
function plainDate(value: Row["cells"][string]) {
  const m = isCellText(value) ? PLAIN_DATE.exec(value) : null;
  if (!m) return null;
  const at = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
  // 30 February would roll over into March.
  return new Date(at).getUTCDate() === +m[3] ? { at, timed: !!m[4], utc: !!m[7] } : null;
}
// Per valid zone its offset from UTC at the start of a UTC day. Both levels
// start over when full: a zone's name and a record's day are user input.
const zoneOffsets = new Map<string, Map<number, number>>();
function offsetsOf(zone: string) {
  let offsets = zoneOffsets.get(zone);
  if (!offsets && validZone(zone)) {
    if (zoneOffsets.size >= 64) zoneOffsets.clear();
    zoneOffsets.set(zone, (offsets = new Map()));
  }
  return offsets;
}
function plainInstant({ at, utc }: { at: number; utc: boolean }, zone: string) {
  const offsets = offsetsOf(zone);
  if (!offsets || utc) return offsets && at;
  const offsetAt = (day: number) => {
    let offset = offsets.get(day);
    if (offset === undefined) {
      offset = Temporal.Instant.fromEpochMilliseconds(day).toZonedDateTimeISO(zone).offsetNanoseconds / 1e6;
      if (offsets.size >= 4096) offsets.clear();
      offsets.set(day, offset);
    }
    return offset;
  };
  // The clocks change within a day of it: the time can be missing or occur
  // twice, which Temporal decides.
  const day = Math.floor(at / DAY) * DAY, offset = offsetAt(day);
  return [day - DAY, day + DAY, day + 2 * DAY].every((d) => offsetAt(d) === offset) ? at - offset : undefined;
}
const instantText = (ms: number) => new Date(ms).toISOString().replace(".000Z", "Z");
// The range of plain dates; undefined: read it through Temporal.
function plainRange(a: Row["cells"][string], b: Row["cells"][string], zone: string): CalendarRange | null | undefined {
  const first = plainDate(a), last = b ? plainDate(b) : first;
  if (!first || !last) return undefined;
  if (first.timed !== last.timed) return null;
  if (!first.timed)
    return last.at < first.at ? null : { timed: false, start: String(a), end: String(b || a), startMs: 0, endMs: 0, implicitEnd: !b };
  const startMs = plainInstant(first, zone);
  if (startMs === undefined) return undefined;
  const endMs = b ? plainInstant(last, zone) : startMs + HOUR;
  if (endMs === undefined) return undefined;
  return startMs >= endMs ? null : { timed: true, start: instantText(startMs), end: instantText(endMs), startMs, endMs, implicitEnd: !b };
}
export function calendarRange(
  row: Pick<Row, "cells">,
  fields: Field[],
  view: View,
  zone: string,
): CalendarRange | null {
  const { start, end, invalidEnd } = scheduleFields(fields, view),
    a = row.cells[start?.id || ""],
    b = row.cells[end?.id || ""];
  if (!start || invalidEnd) return null;
  const plain = plainRange(a, b, zone);
  if (plain !== undefined) return plain;
  if (!validDateValue(a) || (b && !validDateValue(b))) return null;
  try {
    if (isTimed(a)) {
      if (b && !isTimed(b)) return null;
      const first = instantOf(a, zone),
        last = b ? instantOf(String(b), zone) : first.add({ hours: 1 });
      if (Temporal.Instant.compare(first, last) >= 0) return null;
      return {
        timed: true,
        start: first.toString(),
        end: last.toString(),
        startMs: first.epochMilliseconds,
        endMs: last.epochMilliseconds,
        implicitEnd: !b,
      };
    }
    if (b && isTimed(b)) return null;
    const last = b ? String(b) : a;
    if (last < a) return null;
    return {
      timed: false,
      start: a,
      end: last,
      startMs: 0,
      endMs: 0,
      implicitEnd: !b,
    };
  } catch {
    return null;
  }
}
export function calendarPatch(
  row: Pick<Row, "cells">,
  fields: Field[],
  view: View,
  change: CalendarChange,
) {
  const { start, end, invalidEnd, computed } = scheduleFields(fields, view),
    zone = change.timeZone;
  if (!start || invalidEnd)
    throw new Error(
      "Gültige, unterschiedliche Datumsfelder für Beginn und Ende auswählen.",
    );
  // Placed by a formula (#1385): its value is computed.
  if (computed) throw new Error(COMPUTED_SCHEDULE_MESSAGE);
  if (!validZone(zone)) throw new Error("Ungültige Zeitzone.");
  // The caller may use a personal display zone in a read-only linked view.
  // scheduleRow still checks the captured view version and source write rights.
  const checked = (a: string, b: string) => {
    if (!validDateValue(a) || (b && !validDateValue(b)))
      throw new Error("Bitte gültige Datumswerte eingeben.");
    if (!end && b)
      throw new Error(
        "Für einen Zeitraum ein separates Enddatumsfeld auswählen.",
      );
    const cells = { [start.id]: a, ...(!!end && { [end.id]: b }) };
    if (!calendarRange({ cells }, fields, view, zone))
      throw new Error(
        "Beginn und Ende müssen beide ganztägig oder mit Uhrzeit sein. Das Ende muss nach dem Beginn liegen.",
      );
    return cells;
  };
  if (change.operation === "set-range") {
    const normalize = (v: string) =>
      isTimed(v) ? instantOf(v, zone).toString() : v;
    return checked(
      normalize(change.start),
      change.end ? normalize(change.end) : "",
    );
  }
  const range = calendarRange(row, fields, view, zone);
  if (!range) throw new Error("Zuerst einen gültigen Zeitraum festlegen.");
  if (change.operation === "move-calendar" && !range.timed)
    return schedulePatch(row, fields, view, {
      operation: "move",
      days: change.days,
    });
  if (!range.timed) throw new Error("Dieser Termin hat keine Uhrzeit.");
  let first = Temporal.Instant.from(range.start),
    last = Temporal.Instant.from(range.end);
  if (change.operation === "move-calendar") {
    const target = first
      .toZonedDateTimeISO(zone)
      .toPlainDateTime()
      .add({ days: change.days });
    first = Temporal.Instant.from(localToInstant(target.toString(), zone));
    last = first.add({ milliseconds: range.endMs - range.startMs });
  } else {
    if (!validDateValue(change.at) || !hasOffset(change.at))
      throw new Error(
        "Ein eindeutiger Zeitpunkt mit Zeitzonenoffset ist erforderlich.",
      );
    const at = instantOf(change.at, zone);
    if (change.operation === "move-time") {
      first = at;
      last = at.add({ milliseconds: range.endMs - range.startMs });
    } else {
      if (!end)
        throw new Error("Für Größenänderungen ein Enddatumsfeld auswählen.");
      if (change.operation === "resize-time-start") first = at;
      else last = at;
    }
  }
  return checked(
    first.toString(),
    range.implicitEnd &&
      (change.operation === "move-calendar" || change.operation === "move-time")
      ? ""
      : last.toString(),
  );
}
export function calendarDays(
  anchor: string,
  mode: CalendarConfig["mode"],
  zone: string,
  weekStart: CalendarConfig["weekStart"] = "monday",
) {
  let first = Temporal.PlainDate.from(anchor);
  if (mode === "month") first = first.with({ day: 1 });
  if (mode !== "day")
    first = first.subtract({
      days: weekStart === "sunday" ? first.dayOfWeek % 7 : first.dayOfWeek - 1,
    });
  return Array.from(
    { length: mode === "month" ? 42 : mode === "week" ? 7 : 1 },
    (_, i) => {
      const date = first.add({ days: i }),
        start = date.toZonedDateTime(zone),
        end = date.add({ days: 1 }).toZonedDateTime(zone);
      return {
        date: date.toString(),
        start: start.epochMilliseconds,
        end: end.epochMilliseconds,
        minutes: (end.epochMilliseconds - start.epochMilliseconds) / 60000,
      };
    },
  );
}
export type CalendarDay = Awaited<ReturnType<typeof calendarDays>>[number];
export function rangeOnDay(range: CalendarRange, day: CalendarDay) {
  return range.timed
    ? range.startMs < day.end && range.endMs > day.start
    : range.start <= day.date && range.end >= day.date;
}
export type CalendarSegment = {
  row: Row;
  range: CalendarRange;
  start: number;
  end: number;
  column: number;
  columns: number;
};
export function daySegments(
  rows: Row[],
  fields: Field[],
  view: View,
  zone: string,
  day: CalendarDay,
  ranges?: Map<string, CalendarRange | null>,
) {
  const segments: CalendarSegment[] = [];
  for (const row of rows) {
    const range = ranges
      ? ranges.get(row.id)
      : calendarRange(row, fields, view, zone);
    if (range?.timed && rangeOnDay(range, day))
      segments.push({
        row,
        range,
        start: Math.max(range.startMs, day.start),
        end: Math.min(range.endMs, day.end),
        column: 0,
        columns: 1,
      });
  }
  segments.sort(
    (a, b) =>
      a.start - b.start || b.end - a.end || a.row.id.localeCompare(b.row.id),
  );
  let group: CalendarSegment[] = [],
    ends: number[] = [];
  const finish = () => {
    for (const item of group) item.columns = ends.length;
    group = [];
    ends = [];
  };
  for (const item of segments) {
    // Account for a minimum 20-minute hit area in the overlap layout too.
    if (ends.length && ends.every((end) => end <= item.start)) finish();
    const free = ends.findIndex((end) => end <= item.start);
    item.column = free < 0 ? ends.length : free;
    ends[item.column] = Math.max(item.end, item.start + 20 * 60000);
    group.push(item);
  }
  finish();
  return segments;
}

// The instant in the calendar's zone, on the same 24-hour clock as date cells.
// Upstream follows the start property's time format or the reader's clock
// (#714, #1276); this UI always shows 24 hours, so `_timeFormat` and
// `_hours` are not read.
export function calendarClock(
  at: string | Temporal.Instant,
  zone: string,
  _timeFormat?: Field["timeFormat"],
  _hours?: ClockHours,
) {
  const time = (isCellText(at) ? Temporal.Instant.from(at) : at).toZonedDateTimeISO(zone).toPlainTime();
  const minutes = String(time.minute).padStart(2, "0");
  return `${String(time.hour).padStart(2, "0")}:${minutes}`;
}
