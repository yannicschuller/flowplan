// Reminders of tasks in My tasks (#973). Pure, for the server and the
// browser:
//
//   - the shorthand of "Aufgabe hinzufügen …": a "!" standing on its own
//     reminds at the task's due time ("Meeting morgen 09:00 !"), "!30m",
//     "!1h", "!1d" that long before it. Only as a word of its own – "Hallo!",
//     "a!b" or a "!" in an address never count – and only together with a
//     date (else the "!" stays text). "!!", "!1" or "!hoch" stay the
//     priority of quick capture (modules/database-model/capture-parse.ts).
//   - the choices of a task row's bell: at the due time, 10 minutes, 1 hour
//     or 1 day before.
//
// A due date without a time counts from 09:00 – the time the reminder
// dialog suggests (modules/notifications/ui/page-reminder.tsx, "Morgen, 9:00") and that
// all-day date reminders use (modules/database-model/date-reminder-options.ts ALL_DAY_HOUR).
// The reminder itself is an ordinary reminder of the page or record
// (modules/notifications/page-reminders.ts, "Meine Erinnerungen") with the task's text as
// its note – that is how a row finds its own.

import { tokens } from "@/modules/database-model/capture-parse";

// As ALL_DAY_HOUR there (not imported: that module pulls in Temporal).
export const DEFAULT_REMINDER_TIME = "09:00";
// The bell's choices: minutes before the due time.
export const BELL_OFFSETS = [0, 10, 60, 1440] as const;
// At most a week before.
export const MAX_REMINDER_OFFSET = 7 * 1440;

export type ReminderToken = { offset: number; start: number; end: number; raw: string };

const TOKEN = /(^|\s)!(?:(\d{1,4})(m|h|d))?(?=$|\s)/giu;
const UNIT = { m: 1, h: 60, d: 1440 } as const;

// The first reminder token of the text, or null.
export function reminderToken(text: string): ReminderToken | null {
  TOKEN.lastIndex = 0;
  for (let m = TOKEN.exec(text); m; m = TOKEN.exec(text)) {
    const amount = m[2] ? Number(m[2]) : 0;
    const unit = m[3]?.toLowerCase();
    const offset = amount * (unit === "m" || unit === "h" || unit === "d" ? UNIT[unit] : 0);
    if (offset > MAX_REMINDER_OFFSET) continue;
    const start = m.index + m[1].length;
    return { offset, start, end: start + m[0].length - m[1].length, raw: m[0].slice(m[1].length) };
  }
  return null;
}

// The text without the token (spaces joined).
export function withoutReminder(text: string, token: ReminderToken) {
  return `${text.slice(0, token.start)} ${text.slice(token.end)}`.replace(/\s+/g, " ").trim();
}

// The moment as local wall time "YYYY-MM-DDTHH:MM": the due date (with its
// time, else 09:00) minus `offset` minutes. Null without a valid date.
export function reminderWallTime(due: string | null | undefined, offset: number): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(due || "");
  if (!m) return null;
  const [hh, mm] = m[4] ? [Number(m[4]), Number(m[5])] : DEFAULT_REMINDER_TIME.split(":").map(Number);
  const base = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), hh, mm);
  const at = new Date(base - offset * 60_000);
  if (Number.isNaN(at.getTime())) return null;
  return at.toISOString().slice(0, 16);
}

// The same moment as a Date in this browser's zone (the bell, the preview).
// A date stored as an instant ("…Z") is that moment; whole days before it
// keep the time of day when the clocks change in between.
export function reminderLocalDate(due: string | null | undefined, offset: number): Date | null {
  if (due && /T.*(?:Z|[+-]\d{2}:\d{2})$/.test(due)) {
    const at = new Date(due);
    if (Number.isNaN(at.getTime())) return null;
    if (offset % 1440 === 0) at.setDate(at.getDate() - offset / 1440);
    else at.setTime(at.getTime() - offset * 60_000);
    return at;
  }
  const wall = reminderWallTime(due, offset);
  if (!wall) return null;
  const [d, t] = wall.split("T");
  const [y, mo, da] = d.split("-").map(Number);
  const [h, mi] = t.split(":").map(Number);
  return new Date(y, mo - 1, da, h, mi, 0, 0);
}

// Is this reminder the task row's own? Its note is the task's text as My
// tasks shows it.
export const isTaskReminder = (reminder: { note: string }, text: string) => reminder.note.trim() === text.trim();

// #1132: the reminder of a record's own bell in My tasks – one of the record
// that belongs to no task in its document (`task`, modules/notifications/page-reminders.ts).
// A task's reminder in the record's document lights the task's bell only.
export const recordReminder = <R extends { pageId: string; rowId: string | null; task?: boolean }>(reminders: readonly R[], record: { pageId: string; rowId: string }) =>
  reminders.find((r) => r.pageId === record.pageId && r.rowId === record.rowId && !r.task);

// "Aufgabe hinzufügen …" (#973): the reminder the text asks for – its
// moment as local wall time and the text without the token – or null (no
// token, or no date to count from: then the "!" stays text). `due`: a date
// picked next to the field, it wins over one in the text.
export function quickReminder(text: string, context: { today: string; locale?: string; due?: string | null; zone?: string; now?: number }): { text: string; wall: string; offset: number } | null {
  const token = reminderToken(text);
  if (!token) return null;
  const rest = withoutReminder(text, token);
  const found = tokens(rest, { today: context.today, locale: context.locale, zone: context.zone, now: context.now }).find((t) => t.kind === "date");
  const value = found?.value instanceof Object && "date" in found.value ? found.value : null;
  const date = context.due || value?.date;
  if (!date) return null;
  const time = value?.time && (!context.due || context.due === value.date) ? value.time : undefined;
  const wall = reminderWallTime(time ? `${date}T${time}` : date, token.offset);
  return wall ? { text: rest, wall, offset: token.offset } : null;
}
