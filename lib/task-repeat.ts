// Recurring tasks in documents (#810): a task item may carry a repeat rule
// (the attribute `repeat`, data-repeat in the HTML). Ticking it off marks
// this one done and puts the next occurrence right after it – the same text
// with the next due date (lib/task-repeat-node.ts; in the editor
// lib/task-repeat-plugin.ts, from My tasks and the widgets lib/doc-tasks.ts
// changeDocTask). The rule moves on to the new task, so unticking and
// ticking the old one again adds nothing.
//
// The rule is the one of repeating records (lib/recurrence.ts repeatSchema:
// daily, weekly on chosen days, monthly, yearly, every N …) plus `done`:
// counted from the day it was ticked off ("nach Erledigung") instead of
// from its due date (fixed schedule). Days are plain calendar days
// (YYYY-MM-DD) – a task's due date has no time, so neither time zones nor
// clock changes move it. Client-safe and small: no Temporal, no zod (it
// runs in the editor bundle).
//
// Stored as a short text: "<freq>/<interval>[/d=1,3][/m=31][/done]",
// e.g. "weekly/1/d=1,2,3,4,5" (every weekday) or "monthly/1/m=31/done".
// `d` are ISO weekdays (1 = Monday) of a weekly rule, `m` the day of the
// month of a monthly or yearly rule (31: the last day, shorter months are
// clamped – 31 Jan → 28 Feb → 31 Mar).
export const TASK_REPEAT_FREQS = ["daily", "weekly", "monthly", "yearly"] as const;
export type TaskRepeatFreq = (typeof TASK_REPEAT_FREQS)[number];
export type TaskRepeat = { freq: TaskRepeatFreq; interval: number; weekdays?: number[]; day?: number; done?: boolean };

const isFreq = (value: unknown): value is TaskRepeatFreq => (TASK_REPEAT_FREQS as readonly string[]).includes(value as string);

// A checked, normalised rule (null when it is none).
export function normalizeTaskRepeat(rule: Partial<TaskRepeat> | null | undefined): TaskRepeat | null {
  if (!rule || !isFreq(rule.freq)) return null;
  const interval = Number.isInteger(rule.interval) && rule.interval! >= 1 && rule.interval! <= 99 ? rule.interval! : 1;
  const out: TaskRepeat = { freq: rule.freq, interval };
  if (rule.freq === "weekly" && Array.isArray(rule.weekdays)) {
    const days = [...new Set(rule.weekdays.filter((d) => Number.isInteger(d) && d >= 1 && d <= 7))].sort((a, b) => a - b);
    if (days.length) out.weekdays = days;
  }
  if ((rule.freq === "monthly" || rule.freq === "yearly") && Number.isInteger(rule.day) && rule.day! >= 1 && rule.day! <= 31) out.day = rule.day;
  if (rule.done) out.done = true;
  return out;
}
export function formatTaskRepeat(rule: TaskRepeat): string {
  const parts: string[] = [rule.freq, String(rule.interval)];
  if (rule.weekdays?.length) parts.push(`d=${rule.weekdays.join(",")}`);
  if (rule.day) parts.push(`m=${rule.day}`);
  if (rule.done) parts.push("done");
  return parts.join("/");
}
export function parseTaskRepeat(raw: unknown): TaskRepeat | null {
  if (typeof raw !== "string" || raw.length > 60) return null;
  const [freq, interval, ...rest] = raw.split("/");
  if (!isFreq(freq) || !/^\d{1,2}$/.test(interval || "")) return null;
  const rule: Partial<TaskRepeat> = { freq, interval: Number(interval) };
  for (const part of rest) {
    if (part === "done") rule.done = true;
    else if (/^d=[1-7](,[1-7]){0,6}$/.test(part)) rule.weekdays = part.slice(2).split(",").map(Number);
    else if (/^m=\d{1,2}$/.test(part)) rule.day = Number(part.slice(2));
    else return null;
  }
  return normalizeTaskRepeat(rule);
}
// The stored text of a rule given in any form (text or object), or null.
export function taskRepeatValue(value: unknown): string | null {
  const rule = typeof value === "string" ? parseTaskRepeat(value) : normalizeTaskRepeat(value as Partial<TaskRepeat> | null);
  return rule ? formatTaskRepeat(rule) : null;
}

/* ---------- Dates (YYYY-MM-DD, as UTC days) ---------- */

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const asDate = (day: string) => new Date(`${day}T00:00:00Z`);
const asDay = (date: Date) => date.toISOString().slice(0, 10);
const addDays = (day: string, n: number) => {
  const d = asDate(day);
  d.setUTCDate(d.getUTCDate() + n);
  return asDay(d);
};
// ISO weekday, 1 = Monday.
const isoDay = (day: string) => asDate(day).getUTCDay() || 7;
const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
// `months` on, on `day` (clamped to the month's length).
function addMonths(day: string, months: number, wanted?: number) {
  const [y, m, d] = day.split("-").map(Number);
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12),
    month = (index % 12) + 1;
  const date = Math.min(wanted ?? d, daysIn(year, month));
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(date).padStart(2, "0")}`;
}

// The occurrence after `date` – the same steps as lib/recurrence.ts
// nextOccurrence for repeating records (tests/task-repeat.test.ts checks
// they agree).
export function nextRepeatDay(date: string, rule: TaskRepeat): string {
  const interval = rule.interval || 1;
  if (rule.freq === "daily") return addDays(date, interval);
  if (rule.freq === "weekly") {
    const days = rule.weekdays || [];
    if (!days.length) return addDays(date, 7 * interval);
    const today = isoDay(date);
    const later = days.find((w) => w > today);
    if (later) return addDays(date, later - today);
    const monday = addDays(date, 1 - today + 7 * interval);
    return addDays(monday, days[0] - 1);
  }
  return addMonths(date, rule.freq === "monthly" ? interval : 12 * interval, rule.day);
}
// The due date of the next task once this one is ticked off on `today`:
// from its due date (fixed schedule), or from today with `done`. A task
// without a due date counts from today.
export function nextTaskDue(rule: TaskRepeat, due: string | null | undefined, today: string): string {
  const base = !rule.done && typeof due === "string" && DAY.test(due) ? due : today;
  return nextRepeatDay(base, rule);
}
// The first due date of a new recurring task without one: today when it is
// one of the rule's days, else the next one ("jeden Montag" written on a
// Wednesday is due next Monday).
export function firstTaskDue(rule: TaskRepeat, today: string): string {
  if (rule.freq === "weekly" && rule.weekdays?.length && !rule.weekdays.includes(isoDay(today))) return nextRepeatDay(today, { ...rule, interval: 1 });
  if (rule.freq === "monthly" && rule.day) {
    const [y, m, d] = today.split("-").map(Number);
    const day = Math.min(rule.day, daysIn(y, m));
    return day >= d ? `${today.slice(0, 8)}${String(day).padStart(2, "0")}` : addMonths(today, 1, rule.day);
  }
  return today;
}

/* ---------- Text ---------- */

type T = (de: string, en: string) => string;
// i18n-table: 1 – [German, English] the weekdays on small buttons
export const REPEAT_WEEKDAYS: [string, string][] = [
  ["Mo", "Mo"],
  ["Di", "Tu"],
  ["Mi", "We"],
  ["Do", "Th"],
  ["Fr", "Fr"],
  ["Sa", "Sa"],
  ["So", "Su"],
];
// i18n-table: 1 – [German, English] weekday names, Monday first
export const WEEKDAY_NAMES: [string, string][] = [
  ["Montag", "Monday"],
  ["Dienstag", "Tuesday"],
  ["Mittwoch", "Wednesday"],
  ["Donnerstag", "Thursday"],
  ["Freitag", "Friday"],
  ["Samstag", "Saturday"],
  ["Sonntag", "Sunday"],
];
// i18n-table: 1 – [German, English] several weekdays in a sentence
const WEEKDAYS_LISTED: [string, string][] = [
  ["Mo", "Mon"],
  ["Di", "Tue"],
  ["Mi", "Wed"],
  ["Do", "Thu"],
  ["Fr", "Fri"],
  ["Sa", "Sat"],
  ["So", "Sun"],
];
// The word after "alle [n]" / "every [n]" where the interval is typed.
export function repeatUnit(freq: TaskRepeatFreq, n: number, t: T): string {
  const one = n === 1;
  if (freq === "daily") return one ? t("Tag", "day") : t("Tage", "days");
  if (freq === "weekly") return one ? t("Woche", "week") : t("Wochen", "weeks");
  if (freq === "monthly") return one ? t("Monat", "month") : t("Monate", "months");
  return one ? t("Jahr", "year") : t("Jahre", "years");
}
const isWorkweek = (days: number[] | undefined) => days?.length === 5 && days.every((d, i) => d === i + 1);
// "Jeden Montag", "Jeden Mo, Mi", "Werktags", "Monatlich am letzten Tag · nach Erledigung".
export function taskRepeatText(rule: TaskRepeat, t: T): string {
  const n = rule.interval;
  let text: string;
  if (rule.freq === "daily") text = n === 1 ? t("Täglich", "Daily") : t(`Alle ${n} Tage`, `Every ${n} days`);
  else if (rule.freq === "weekly") {
    const days = rule.weekdays || [];
    if (n === 1 && isWorkweek(days)) text = t("Werktags", "Every weekday");
    else {
      const names = days.map((d) => t(...(days.length === 1 ? WEEKDAY_NAMES : WEEKDAYS_LISTED)[d - 1])).join(", ");
      text =
        n === 1
          ? names ? t(`Jeden ${names}`, `Every ${names}`) : t("Wöchentlich", "Weekly")
          : names ? t(`Alle ${n} Wochen: ${names}`, `Every ${n} weeks: ${names}`) : t(`Alle ${n} Wochen`, `Every ${n} weeks`);
    }
  } else if (rule.freq === "monthly") {
    const base = n === 1 ? t("Monatlich", "Monthly") : t(`Alle ${n} Monate`, `Every ${n} months`);
    text = rule.day === 31 ? t(`${base} am letzten Tag`, `${base} on the last day`) : rule.day ? t(`${base} am ${rule.day}.`, `${base} on day ${rule.day}`) : base;
  } else text = n === 1 ? t("Jährlich", "Yearly") : t(`Alle ${n} Jahre`, `Every ${n} years`);
  return rule.done ? t(`${text} · nach Erledigung`, `${text} · after completion`) : text;
}
