// Which stored records a calendar may show on some days (the app's widgets,
// modules/mobile/mobile-widgets.ts, and displays, modules/displays/render/records.ts), as
// the condition `within` of modules/databases/database-query.ts.
import { sql } from "@/modules/platform/db";
import { Temporal } from "@/modules/shared/date-values";
import { scheduleFields } from "./database-timeline";
import type { Field, View } from "@/modules/shared/types";

const shift = (date: string, days: number) => Temporal.PlainDate.from(date).add({ days }).toString();

// Records a calendar may show on the days `first`…`last`: a start or end
// within two days of them (a timed entry's day depends on the time zone,
// one without an end lasts an hour), a range around them, or a repeating
// one. Only for stored date properties (a formula's date is computed).
// The exact check stays with the caller.
export function calendarWindow(fields: Field[], view: View, days: { first: string; last: string }) {
  const { start, end } = scheduleFields(fields, view);
  if (!start || start.type !== "date" || (end && end.type !== "date")) return undefined;
  const from = shift(days.first, -2),
    // Below the day after: "2026-05-03T10:00Z" < "2026-05-04".
    until = shift(days.last, 3);
  const s = sql.jsonKey("cells"),
    e = sql.jsonKey("cells");
  return end
    ? { sql: `recurrence<>'' OR (${s}<? AND COALESCE(NULLIF(${e},''),${s})>=?)`, params: [start.id, until, end.id, start.id, from] }
    : { sql: `recurrence<>'' OR (${s}<? AND ${s}>=?)`, params: [start.id, until, start.id, from] };
}
