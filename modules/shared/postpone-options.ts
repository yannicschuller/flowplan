// "Verschieben nach …" in My tasks (#1031): the person chooses which
// postpone options the menu offers, each with its own time – like the
// snooze list of a mail app. Settings → Darstellung & Sprache → Editor →
// "Aufgaben verschieben" (modules/settings/ui/user/postpone-settings.tsx).
// Stored per person on the server, for every workspace and device
// (users.postpone_options: a JSON list of the options, NULL = the
// defaults), delivered with the bootstrap as `postponeOptions` and changed
// with the command `profile.postponeOptions`.
//
// The options, in the menu's order (each can be switched on or off):
//   laterToday      – now + 1, 2, 3, 4 or 6 hours, rounded up to the
//                     quarter hour; hidden once that is no longer today.
//   thisEvening     – today at a time (18:00); hidden from that time on.
//   tomorrow        – tomorrow (09:00).                    On by default.
//   tomorrowEvening – tomorrow at a time (18:00).
//   laterThisWeek   – in 2 to 5 days (09:00); hidden when that is after
//                     this week's Sunday.
//   weekend         – the next Saturday or Sunday (Saturday 09:00).
//   nextWeek        – a weekday of next week (Monday 09:00). On by default.
//   inAWeek         – in 7 days, the task keeps its time.  On by default.
// The menu adds "Heute" (when the task is not due today) at the top and
// "Datum wählen …" and "Ohne Datum" (when it has a date) at the bottom; an
// option that would change nothing is left out, as the group a task already
// stands in was before.
//
// Time or date only: a task in a document has a day only, as does a record
// whose date property has no time ("Mit Uhrzeit" off) – only the date
// changes. Otherwise:
//   - "Später heute", "Heute Abend" and "Morgen Abend" are about the time:
//     they always set it (and are not offered where no time can be kept);
//   - "Morgen", "Später diese Woche", "Wochenende" and "Nächste Woche" set
//     their time only when the task already has one – an all-day task
//     stays all-day;
//   - "Heute" and "In einer Woche" keep the task's own time.
// Times are wall times in the person's time zone (this device's). A record
// whose date is an instant ("…Z") gets an instant again, any other a wall
// time ("2026-12-11T09:00"), so the day it is grouped under is the day it
// was moved to. A time that does not exist on that day (the hour skipped
// when the clocks go forward) moves on by that hour, as calendars do.
//
// Pure: no database, no browser – the server validates with it, the menu
// and tests/postpone-options-1031.test.ts compute with it.
import type { JsonValue } from "@/modules/shared/json-value";
import { displayTime, displayWeekdayDate } from "@/modules/shared/display-date";
import { z } from "zod";
import { Temporal } from "@js-temporal/polyfill";

export const POSTPONE_KINDS = ["laterToday", "thisEvening", "tomorrow", "tomorrowEvening", "laterThisWeek", "weekend", "nextWeek", "inAWeek"] as const;
export type PostponeKind = (typeof POSTPONE_KINDS)[number];
export const LATER_TODAY_HOURS = [1, 2, 3, 4, 6] as const;
export const LATER_THIS_WEEK_DAYS = [2, 3, 4, 5] as const;
// ISO weekdays: 1 Monday … 7 Sunday.
export const WEEKEND_DAYS = [6, 7] as const;

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const time = z.string().regex(TIME);
const weekday = z.number().int().min(1).max(7);
const optionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("laterToday"), on: z.boolean(), hours: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(6)]) }),
  z.object({ kind: z.literal("thisEvening"), on: z.boolean(), time }),
  z.object({ kind: z.literal("tomorrow"), on: z.boolean(), time }),
  z.object({ kind: z.literal("tomorrowEvening"), on: z.boolean(), time }),
  z.object({ kind: z.literal("laterThisWeek"), on: z.boolean(), days: z.union([z.literal(2), z.literal(3), z.literal(4), z.literal(5)]), time }),
  z.object({ kind: z.literal("weekend"), on: z.boolean(), day: z.union([z.literal(6), z.literal(7)]), time }),
  z.object({ kind: z.literal("nextWeek"), on: z.boolean(), day: weekday, time }),
  z.object({ kind: z.literal("inAWeek"), on: z.boolean() }),
]);
export type PostponeOption = z.infer<typeof optionSchema>;
// The command's input: the whole list, each option at most once (missing
// ones keep their default); null goes back to the defaults.
export const postponeOptionsSchema = z
  .array(optionSchema)
  .max(POSTPONE_KINDS.length)
  .refine((list) => new Set(list.map((o) => o.kind)).size === list.length, { message: "Jede Option nur einmal." })
  .nullable();

export const DEFAULT_POSTPONE_OPTIONS: readonly PostponeOption[] = [
  { kind: "laterToday", on: false, hours: 3 },
  { kind: "thisEvening", on: false, time: "18:00" },
  { kind: "tomorrow", on: true, time: "09:00" },
  { kind: "tomorrowEvening", on: false, time: "18:00" },
  { kind: "laterThisWeek", on: false, days: 2, time: "09:00" },
  { kind: "weekend", on: false, day: 6, time: "09:00" },
  { kind: "nextWeek", on: true, day: 1, time: "09:00" },
  { kind: "inAWeek", on: true },
];

// What a stored value (a JSON text or a list) means: every option once, in
// the fixed order; an option missing or not readable has its default.
export function postponeOptionsOf(value: JsonValue | readonly PostponeOption[] | undefined): PostponeOption[] {
  let list: unknown = value;
  const text = z.string().safeParse(value);
  if (text.success) {
    try {
      list = JSON.parse(text.data);
    } catch {
      return postponeOptionsOf([]);
    }
  }
  const given = new Map<string, PostponeOption>();
  if (Array.isArray(list))
    for (const entry of list) {
      const parsed = optionSchema.safeParse(entry);
      if (parsed.success && !given.has(parsed.data.kind)) given.set(parsed.data.kind, parsed.data);
    }
  return DEFAULT_POSTPONE_OPTIONS.map((option) => given.get(option.kind) ?? { ...option });
}
// Whether the list is the defaults (stored as NULL).
export const isDefaultPostponeOptions = (list: readonly PostponeOption[]) => JSON.stringify(postponeOptionsOf(list)) === JSON.stringify(DEFAULT_POSTPONE_OPTIONS);
// The list with one option replaced.
export const withPostponeOption = (list: readonly PostponeOption[], option: PostponeOption): PostponeOption[] =>
  postponeOptionsOf(list).map((o) => (o.kind === option.kind ? option : o));

// ---- Where an option moves a task ----

// A task or record as the menu sees it: its due day, the date value with a
// time of day (records, #1028; null without one) and whether its date can
// hold a time at all.
export type PostponeItem = { due: string | null; dueAt?: string | null; canTime: boolean };
// The new date: a day and, with a time, the wall time in the person's zone.
export type PostponeTarget = { day: string; time: string | null };
export type PostponeNow = { at: number; zone: string };
export type PostponeChoice = { key: PostponeKind | "today"; target: PostponeTarget; value: string };

const pad = (n: number) => String(n).padStart(2, "0");
const addDays = (day: string, days: number) => Temporal.PlainDate.from(day).add({ days }).toString();
const isoWeekday = (day: string) => Temporal.PlainDate.from(day).dayOfWeek;
const hasOffset = (value: string) => /(?:Z|[+-]\d{2}:\d{2})$/.test(value);
function zoned(now: PostponeNow) {
  return Temporal.Instant.fromEpochMilliseconds(now.at).toZonedDateTimeISO(now.zone);
}
// Today in the person's zone.
export const postponeToday = (now: PostponeNow) => zoned(now).toPlainDate().toString();
// The instant of a wall time in `zone` (a skipped time moves on, a repeated
// one takes the first).
export function wallInstant(day: string, at: string, zone: string): Temporal.Instant {
  return Temporal.PlainDateTime.from(`${day}T${at}`).toZonedDateTime(zone, { disambiguation: "compatible" }).toInstant();
}
// The task's own time of day ("09:30") in `zone`, or null.
export function itemTime(item: PostponeItem, zone: string): string | null {
  const value = item.dueAt;
  if (!value || !value.includes("T")) return null;
  try {
    if (!hasOffset(value)) return /T(\d{2}:\d{2})/.exec(value)?.[1] ?? null;
    const local = Temporal.Instant.from(value).toZonedDateTimeISO(zone);
    return `${pad(local.hour)}:${pad(local.minute)}`;
  } catch {
    return null;
  }
}
// The task's own day in `zone` (an instant can fall on another day there).
function itemDay(item: PostponeItem, zone: string): string | null {
  const value = item.dueAt;
  if (value && hasOffset(value)) {
    try {
      return Temporal.Instant.from(value).toZonedDateTimeISO(zone).toPlainDate().toString();
    } catch {}
  }
  return item.due;
}

const TIME_BASED = new Set<PostponeKind>(["laterToday", "thisEvening", "tomorrowEvening"]);
// Where `option` moves `item` now, or null: not offered for it (a time-based
// option for a task without times) or not now (it would lie in the past,
// "Später heute" no longer today, "Später diese Woche" past Sunday).
export function postponeTarget(option: PostponeOption, item: PostponeItem, now: PostponeNow): PostponeTarget | null {
  if (TIME_BASED.has(option.kind) && !item.canTime) return null;
  const here = zoned(now);
  const today = here.toPlainDate().toString();
  const own = item.canTime ? itemTime(item, now.zone) : null;
  // A time that has to lie ahead of now.
  const ahead = (target: PostponeTarget) => !target.time || wallInstant(target.day, target.time, now.zone).epochMilliseconds > now.at;
  let target: PostponeTarget;
  switch (option.kind) {
    case "laterToday": {
      const later = here.add({ hours: option.hours });
      let minutes = later.hour * 60 + later.minute + (later.second || later.millisecond ? 1 : 0);
      minutes = Math.ceil(minutes / 15) * 15;
      if (later.toPlainDate().toString() !== today || minutes >= 1440) return null;
      target = { day: today, time: `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}` };
      break;
    }
    case "thisEvening":
      target = { day: today, time: option.time };
      break;
    case "tomorrowEvening":
      target = { day: addDays(today, 1), time: option.time };
      break;
    case "tomorrow":
      target = { day: addDays(today, 1), time: own ? option.time : null };
      break;
    case "laterThisWeek":
      if (isoWeekday(today) + option.days > 7) return null;
      target = { day: addDays(today, option.days), time: own ? option.time : null };
      break;
    case "weekend": {
      const step = (option.day - isoWeekday(today) + 7) % 7 || 7;
      target = { day: addDays(today, step), time: own ? option.time : null };
      break;
    }
    case "nextWeek": {
      const monday = addDays(today, 8 - isoWeekday(today));
      target = { day: addDays(monday, option.day - 1), time: own ? option.time : null };
      break;
    }
    case "inAWeek":
      target = { day: addDays(today, 7), time: own };
      break;
  }
  return ahead(target) ? target : null;
}
// The value to write for `target`: the day alone, else a wall time – or an
// instant when the task's date is one.
export function postponeValue(target: PostponeTarget, item: PostponeItem, zone: string): string {
  if (!target.time || !item.canTime) return target.day;
  if (item.dueAt && hasOffset(item.dueAt)) return wallInstant(target.day, target.time, zone).toString();
  return `${target.day}T${target.time}`;
}
// The value for `day` with the task's own time of day in `zone`, as "Heute"
// keeps it: dragging to another due group, the day buttons of a selection.
export const valueOnDay = (day: string, item: PostponeItem, zone: string) => postponeValue({ day, time: itemTime(item, zone) }, item, zone);
// Whether `target` is where the task is already.
function unchanged(target: PostponeTarget, item: PostponeItem, zone: string) {
  if (!item.due) return false;
  const own = item.canTime ? itemTime(item, zone) : null;
  return itemDay(item, zone) === target.day && (own ?? null) === (target.time ?? null);
}

// The menu's choices for `item` now: "Heute" when it is not due today, then
// the options switched on that apply now and change something.
export function postponeChoices(options: readonly PostponeOption[], item: PostponeItem, now: PostponeNow): PostponeChoice[] {
  const today = postponeToday(now);
  const out: PostponeChoice[] = [];
  if (itemDay(item, now.zone) !== today) {
    const own = item.canTime ? itemTime(item, now.zone) : null;
    const target = { day: today, time: own };
    out.push({ key: "today", target, value: postponeValue(target, item, now.zone) });
  }
  for (const option of postponeOptionsOf(options)) {
    if (!option.on) continue;
    const target = postponeTarget(option, item, now);
    if (!target || unchanged(target, item, now.zone)) continue;
    out.push({ key: option.kind, target, value: postponeValue(target, item, now.zone) });
  }
  return out;
}

// ---- Texts ----

type T = (de: string, en: string) => string;
// The name of an option in the menu and the settings.
export function postponeName(key: PostponeKind | "today", t: T): string {
  switch (key) {
    case "today":
      return t("Heute", "Today");
    case "laterToday":
      return t("Später heute", "Later today");
    case "thisEvening":
      return t("Heute Abend", "This evening");
    case "tomorrow":
      return t("Morgen", "Tomorrow");
    case "tomorrowEvening":
      return t("Morgen Abend", "Tomorrow evening");
    case "laterThisWeek":
      return t("Später diese Woche", "Later this week");
    case "weekend":
      return t("Wochenende", "Weekend");
    case "nextWeek":
      return t("Nächste Woche", "Next week");
    case "inAWeek":
      return t("In einer Woche", "In a week");
  }
}
// The target at the right of a choice: the time alone today, else the
// weekday – with the date from a week on – and the time if there is one
// ("Fri, 09:00", "2026-12-21 (Mon)"). Keep the old options argument
// for existing callers, independent of the device's clock.
export function formatPostponeTarget(target: PostponeTarget, today: string, tag: string | undefined, _timeOptions?: Intl.DateTimeFormatOptions): string {
  const [h, m] = (target.time ?? "00:00").split(":").map(Number);
  const time = target.time ? displayTime(Date.UTC(2000, 0, 1, h, m), "UTC") : "";
  if (target.day === today && time) return time;
  const days = Temporal.PlainDate.from(today).until(Temporal.PlainDate.from(target.day)).days;
  const at = Date.parse(`${target.day}T00:00:00Z`);
  const date = days >= 7 ? displayWeekdayDate(at, tag, "short", "UTC") : new Intl.DateTimeFormat(tag, { weekday: "short", timeZone: "UTC" }).format(at);
  return time ? `${date}, ${time}` : date;
}

// ---- Several tasks at once, and "Datum wählen …" ----

// The value `key` gives `item` – for each task of a selection (#971), with
// its own time rule. Where the option does not apply to it (a time-based
// one for a task without times) it gets the day of `fallback`, the target
// of the task the menu was opened for.
export function postponeValueFor(key: PostponeKind | "today", options: readonly PostponeOption[], item: PostponeItem, now: PostponeNow, fallback: PostponeTarget): string {
  if (key === "today") return postponeValue({ day: postponeToday(now), time: item.canTime ? itemTime(item, now.zone) : null }, item, now.zone);
  const option = postponeOptionsOf(options).find((o) => o.kind === key)!;
  const target = postponeTarget(option, item, now) ?? { day: fallback.day, time: null };
  return postponeValue(target, item, now.zone);
}
// A date value as a target in `zone` ("2026-12-11", "2026-12-11T09:00",
// "2026-12-11T08:00:00Z"), or null for anything else.
export function targetOfValue(value: string, zone: string): PostponeTarget | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return { day: value, time: null };
  try {
    if (!hasOffset(value)) {
      const wall = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(value);
      return wall ? { day: wall[1], time: wall[2] } : null;
    }
    const local = Temporal.Instant.from(value).toZonedDateTimeISO(zone);
    return { day: local.toPlainDate().toString(), time: `${pad(local.hour)}:${pad(local.minute)}` };
  } catch {
    return null;
  }
}
