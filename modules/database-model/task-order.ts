// The order of open tasks in the widgets of the mobile apps (the overview's
// summary, modules/mobile/mobile-devices.ts, and the interactive "Tasks" widget,
// modules/mobile/mobile-widgets.ts) and the start page's "Meine Aufgaben"
// (modules/home/home-widgets.ts): overdue first – the oldest first –, then due
// today, then upcoming by date, then those without a date. Equal dates go
// by the time of day (#1028, below), then by priority (high first, where tasks have one), then by their place: the
// page (by title), the record and the position in the document, or the
// position in the database view.
//
// #1028: within one day, the entries without a time of day come first – as
// all-day events above the timed ones in the calendars (modules/mobile/mobile-
// widgets.ts sortEvents) – then those with a time, by their start in the
// person's time zone (dueMinutes); then the order above.
import { isCellText } from "./empty-value";
import type { Field, Row } from "@/modules/shared/types";

export type OrderedTask = {
  due: string | null;
  // 0 is the most urgent; null: no priority.
  priority?: number | null;
  // Where the task stands: page title, page, record, position.
  page?: string;
  pageId?: string;
  rowId?: string | null;
  index?: number;
  // #1028: when on its day it starts – minutes after midnight in the
  // person's time zone (dueMinutes); null or missing: no time of day.
  time?: number | null;
};

const WALL = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d(?:\.\d{1,3})?)?$/;
const ZONED = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;
const dayNumber = (day: string) => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) / 864e5;
const clocks = new Map<string, Intl.DateTimeFormat>();
function clockIn(zone: string) {
  let format = clocks.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    clocks.set(zone, format);
  }
  return format;
}

// #1028: the start of a date value with a time of day (a date property's
// "2026-12-10T09:30", or an instant such as "2026-12-10T08:30:00Z") as
// minutes after the midnight of `day` (by default the value's own day) in
// `zone`, the person's time zone: a wall time without an offset counts as
// written, an instant is read in the zone. Null for a day without a time
// or anything that is not a date value. An instant that falls on the day
// before or after in the zone counts below 0 or from 1440 on, so it still
// sorts by when it happens.
export function dueMinutes(value: Row["cells"][string], zone: string, day?: string): number | null {
  if (!isCellText(value)) return null;
  const wall = WALL.exec(value);
  if (wall) return (dayNumber(wall[1]) - dayNumber(day ?? wall[1])) * 1440 + Number(wall[2]) * 60 + Number(wall[3]);
  const local = localClock(value, zone);
  return local && (dayNumber(local.day) - dayNumber(day ?? value.slice(0, 10))) * 1440 + local.minutes;
}
// The day a date value falls on for the person: an instant's in `zone`, any
// other value's as written. What the due groups, filters and counts of
// records go by (modules/tasks/cross-records.ts, modules/mobile/mobile-widgets.ts).
export const dueDay = (value: string, zone: string): string => localClock(value, zone)?.day ?? value.slice(0, 10);

// An instant's day and minutes after midnight in `zone`.
function localClock(value: string, zone: string): { day: string; minutes: number } | null {
  if (!ZONED.test(value)) return null;
  const at = Date.parse(value);
  if (Number.isNaN(at)) return null;
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = clockIn(zone).formatToParts(at);
  } catch {
    parts = clockIn("UTC").formatToParts(at);
  }
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return { day: `${part("year")}-${part("month")}-${part("day")}`, minutes: Number(part("hour")) * 60 + Number(part("minute")) };
}

// Within one day: without a time first, then by the time (#1028).
export function compareTimes(a: number | null | undefined, b: number | null | undefined) {
  const ta = a ?? null,
    tb = b ?? null;
  if (ta === tb) return 0;
  if (ta === null) return -1;
  if (tb === null) return 1;
  return ta - tb;
}

// 0 overdue, 1 today, 2 upcoming, 3 without a date.
export function dueGroup(due: string | null, today: string) {
  if (!due) return 3;
  return due < today ? 0 : due === today ? 1 : 2;
}

const collator = new Intl.Collator("de", { sensitivity: "base", numeric: true });

export function compareTasks(today: string) {
  return (a: OrderedTask, b: OrderedTask) => {
    const group = dueGroup(a.due, today) - dueGroup(b.due, today);
    if (group) return group;
    if (a.due && b.due && a.due !== b.due) return a.due < b.due ? -1 : 1;
    if (a.due && b.due) {
      const time = compareTimes(a.time, b.time);
      if (time) return time;
    }
    const pa = a.priority ?? Number.POSITIVE_INFINITY,
      pb = b.priority ?? Number.POSITIVE_INFINITY;
    if (pa !== pb) return pa < pb ? -1 : 1;
    return (
      collator.compare(a.page ?? "", b.page ?? "") ||
      (a.pageId ?? "").localeCompare(b.pageId ?? "") ||
      (a.rowId ?? "").localeCompare(b.rowId ?? "") ||
      (a.index ?? 0) - (b.index ?? 0)
    );
  };
}

// Sorted copy; tasks equal in every respect keep their order (stable sort).
export function sortTasks<T extends OrderedTask>(tasks: readonly T[], today: string): T[] {
  return [...tasks].sort(compareTasks(today));
}

// A database's priority: a select property called "Priority" (German
// "Priorität", French "Priorité", or "Prio"). Its options rank by their
// words where they say it (urgent, high, medium, low), otherwise by their
// order – the first option the most urgent, as the templates list them.
const PRIORITY_NAME = /^(priorit(y|ät|é|e|aet)|prio)$/i;
const LEVELS: [RegExp, number][] = [
  [/^(urgent|dringend|critical|kritisch|critique|sofort|asap|p0)(?![\p{L}\p{N}])/iu, 0],
  [/^(high|hoch|haute|élevée|elevee|wichtig|p1)(?![\p{L}\p{N}])/iu, 1],
  [/^(medium|mittel|moyenne|normal|normale|p2)(?![\p{L}\p{N}])/iu, 2],
  [/^(low|niedrig|basse|faible|gering|p3)(?![\p{L}\p{N}])/iu, 3],
];
const level = (option: string) => {
  const word = option.trim().replace(/^[^\p{L}\p{N}]+/u, "");
  for (const [pattern, rank] of LEVELS) if (pattern.test(word)) return rank;
  return null;
};

export function priorityField(fields: readonly Field[]) {
  return fields.find((field) => field.type === "select" && PRIORITY_NAME.test(field.name.trim()));
}

export function priorityRank(field: Field | undefined, value: Row["cells"][string]): number | null {
  if (!field) return null;
  const chosen = Array.isArray(value) ? value[0] : value;
  if (!isCellText(chosen) || !chosen) return null;
  const options = field.options ?? [];
  if (options.some((option) => level(option) !== null)) return level(chosen);
  const index = options.indexOf(chosen);
  return index >= 0 ? index : null;
}
