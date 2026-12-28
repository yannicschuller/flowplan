// Moving a record's due date in My tasks (#1776): where the date is one end
// of a calendar or timeline view's range, the other end comes along, so the
// range keeps its length. Client-safe.
import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";
import { rangeEndOf } from "@/modules/shared/done-rule";
import { dueDay, dueMinutes } from "@/modules/database-model/task-order";
import type { Field, Row, View } from "@/modules/shared/types";

const DAY = 864e5;
type Cell = Row["cells"][string];
const isText = (value: Cell): value is string => z.util.getParsedType(value) === "string";
const day = (value: string) => Date.parse(`${value.slice(0, 10)}T00:00:00Z`);
const zoned = (value: string) => /(?:Z|[+-]\d{2}:\d{2})$/.test(value);
const timed = (value: string) => value.includes("T");
const instant = (value: string) => Date.parse(zoned(value) ? value : `${value}Z`);

// The other date property of the range `field` belongs to: its end, or the
// start of the range it ends.
export function rangeOther(views: readonly View[] | undefined, field: Field, fields: Field[], start?: Field): Field | undefined {
  if (start && start.id !== field.id) return start;
  const end = rangeEndOf(views, field.id, fields);
  if (end) return end;
  return fields.find((f) => f.type === "date" && f.id !== field.id && rangeEndOf(views, f.id, fields)?.id === field.id);
}

// The cells a new due date writes. `other` is the range's other end with
// its value now; without a date both are emptied. Between times of day the
// move is exact, else by whole days (a time on the other end stays). With
// the reader's `zone`, instants moved to the same time on another day are
// moved by days as well: 9:00 stays 9:00 on both ends when the clocks change
// in between.
export function dueCells(field: string, before: Cell, due: string | null, other?: { field: string; value: Cell } | null, zone?: string) {
  const cells = { [field]: due ?? "" };
  if (!other || !isText(other.value) || !other.value) return cells;
  if (!due) return { ...cells, [other.field]: "" };
  if (!isText(before) || !before) return cells;
  const value = other.value;
  const dayOf = (v: string) => day(zone ? dueDay(v, zone) : v);
  const days = Math.round((dayOf(due) - dayOf(before)) / DAY);
  if (zone && [before, due, value].every((v) => timed(v) && zoned(v)) && dueMinutes(before, zone, dueDay(before, zone)) === dueMinutes(due, zone, dueDay(due, zone))) {
    try {
      return { ...cells, [other.field]: Temporal.Instant.from(value).toZonedDateTimeISO(zone).add({ days }).toInstant().toString() };
    } catch {}
  }
  if (timed(before) && timed(due) && timed(value) && zoned(before) === zoned(due)) {
    const moved = instant(value) + instant(due) - instant(before);
    if (!Number.isFinite(moved)) return cells;
    const text = new Date(moved).toISOString();
    return { ...cells, [other.field]: zoned(value) ? text.replace(".000Z", "Z") : text.slice(0, value.length) };
  }
  const moved = day(value) + days * DAY;
  if (!Number.isFinite(moved)) return cells;
  return { ...cells, [other.field]: new Date(moved).toISOString().slice(0, 10) + value.slice(10) };
}
