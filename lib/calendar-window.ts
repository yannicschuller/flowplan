// Which stored records a calendar may show on some days (the app's widgets,
// lib/mobile-widgets.ts, and displays, lib/displays/render/records.ts), as
// the condition `within` of lib/database-query.ts.
import { sql } from "./db";
import { Temporal } from "./date-values";
import { scheduleFields } from "./database-timeline";
import type { Field, View } from "./types";

const shift = (date: string, days: number) => Temporal.PlainDate.from(date).add({ days }).toString();

// Records a calendar may show on the days `first`…`last`: a start or end
// within two days of them (a timed entry's day depends on the time zone,
// one without an end lasts an hour), a range around them, or a repeating
// one (unless `repeating` is false). Only for stored date properties (a
// formula's date is computed). The exact check stays with the caller.
export function calendarWindow(fields: Field[], view: View, days: { first: string; last: string }, { repeating = true } = {}) {
  const { start, end } = scheduleFields(fields, view);
  if (!start || start.type !== "date" || (end && end.type !== "date")) return undefined;
  const from = shift(days.first, -2),
    // Below the day after: "2026-05-03T10:00Z" < "2026-05-04".
    until = shift(days.last, 3);
  const s = sql.jsonKey("cells"),
    e = sql.jsonKey("cells"),
    or = repeating ? "recurrence<>'' OR " : "";
  return end
    ? { sql: `${or}(${s}<? AND COALESCE(NULLIF(${e},''),${s})>=?)`, params: [start.id, until, end.id, start.id, from] }
    : { sql: `${or}(${s}<? AND ${s}>=?)`, params: [start.id, until, start.id, from] };
}
