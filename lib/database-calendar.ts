import { z } from "zod";
import { localeTag, shortWeekdays, textLocale, weekStart, type Locale } from "./i18n";
import {
  Temporal,
  validZone,
  validDateValue,
  isTimed,
  instantOf,
  localToInstant,
  hasOffset,
} from "./date-values";
import { clockText, propertyClock } from "./clock-date";
import type { ClockHours } from "./clock-pref";
import { COMPUTED_SCHEDULE_MESSAGE, scheduleFields, schedulePatch } from "./database-timeline";
import type { Field, Row, View } from "./types";

export const calendarSchema = z.object({
  mode: z.enum(["month", "week", "day"]),
  timeZone: z.string().max(100).refine(validZone, "Ungültige Zeitzone."),
  // First column of weeks (default: the reader's, Sunday in the US, else
  // Monday) and whether Sat/Sun are shown.
  weekStart: z.enum(["monday", "sunday"]).optional(),
  showWeekends: z.boolean().optional(),
  // The week overview (#1900): the week's days as cells listing their
  // entries, without an hour grid. Kept beside mode "week", so a client or
  // server that does not know it shows the week.
  overview: z.boolean().optional(),
  // Calendar weeks numbered (#1904, lib/calendar-week.ts); off by default.
  weekNumbers: z.boolean().optional(),
  // "Farbe nach" (#2093): a select property whose options colour the entries
  // (barColor in lib/timeline-groups.ts, as in the timeline); off by default.
  colorField: z.string().max(200).optional(),
});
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
export type CalendarConfig = z.infer<typeof calendarSchema>;
// What the choice "Kalender: Ansicht" offers.
export type CalendarLayout = CalendarConfig["mode"] | "overview";
export const calendarLayout = (config: Pick<CalendarConfig, "mode" | "overview">): CalendarLayout => (config.mode === "week" && config.overview ? "overview" : config.mode);
export function withLayout<T extends Pick<CalendarConfig, "mode" | "overview">>(config: T, layout: CalendarLayout): T {
  const { overview: _, ...rest } = config;
  return (layout === "overview" ? { ...rest, mode: "week", overview: true } : { ...rest, mode: layout }) as T;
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
// The moment of a valid date value with a time, in ms. With an offset the
// zone does not matter, so nothing is asked of the slower calendar arithmetic.
const moment = (value: string, zone: string) => (hasOffset(value) ? Date.parse(value) : instantOf(value, zone).epochMilliseconds);
// As Temporal writes an instant: without ".000".
const momentText = (ms: number) => new Date(ms).toISOString().replace(/\.?0+Z$/, "Z");
export function calendarRange(
  row: Pick<Row, "cells">,
  fields: Field[],
  view: View,
  zone: string,
): CalendarRange | null {
  const { start, end, invalidEnd } = scheduleFields(fields, view),
    a = row.cells[start?.id || ""],
    b = row.cells[end?.id || ""];
  if (!start || invalidEnd || !validDateValue(a) || (b && !validDateValue(b)))
    return null;
  try {
    if (isTimed(a)) {
      if (b && !isTimed(b)) return null;
      if (!validZone(zone)) return null;
      const first = moment(a, zone),
        last = b ? moment(String(b), zone) : first + 3600000;
      if (first >= last) return null;
      return {
        timed: true,
        start: momentText(first),
        end: momentText(last),
        startMs: first,
        endMs: last,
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
// The periods of all records by id. A record's is worked out once per state of
// its values: a new list after a change, a search or a drag reads the others.
const workedOut = new WeakMap<object, { by: string; range: CalendarRange | null }>();
export function calendarRanges(rows: Pick<Row, "id" | "cells">[], fields: Field[], view: View, zone: string) {
  const { start, end, invalidEnd } = scheduleFields(fields, view);
  const by = JSON.stringify([start?.id, end?.id, !!invalidEnd, zone]);
  return new Map(
    rows.map((row) => {
      const known = workedOut.get(row.cells);
      if (known?.by === by) return [row.id, known.range];
      const range = calendarRange(row, fields, view, zone);
      workedOut.set(row.cells, { by, range });
      return [row.id, range];
    }),
  );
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
    const cells = { [start.id]: a, ...(end ? { [end.id]: b } : {}) };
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
// The cells of the week overview (#1900): the week's days, without
// weekends where they are hidden; `next`: and the first day shown of the
// week after (a phone's two columns have an eighth cell).
export function overviewDays(anchor: string, zone: string, weekStart: CalendarConfig["weekStart"], options: { weekends: boolean; next: boolean }) {
  const shown = (days: CalendarDay[]) => days.filter((day) => options.weekends || !isWeekend(day.date));
  const week = shown(calendarDays(anchor, "week", zone, weekStart));
  if (!options.next) return week;
  const after = Temporal.PlainDate.from(anchor).add({ days: 7 }).toString();
  return [...week, ...shown(calendarDays(after, "week", zone, weekStart)).slice(0, 1)];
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

// The clock time of an instant in the calendar's zone, as the start
// property shows times (#714): "14:30", or "2:30 PM" with timeFormat "12";
// without one the reader's clock (#1276, lib/clock-date.ts propertyClock).
export function calendarClock(
  at: string | Temporal.Instant,
  zone: string,
  timeFormat?: Field["timeFormat"],
  hours?: ClockHours,
) {
  const time = (typeof at === "string" ? Temporal.Instant.from(at) : at).toZonedDateTimeISO(zone).toPlainTime();
  return clockText(time.hour, time.minute, propertyClock(timeFormat, hours));
}
