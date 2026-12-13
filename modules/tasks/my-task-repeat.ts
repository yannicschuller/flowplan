// Repeating tasks set from My tasks (#978): "Wiederholen …" in a task's
// menu (modules/tasks/ui/my-task-repeat-dialog.tsx) sets, changes or removes the
// rule – of a task in a document as the editor's date picker does
// (modules/editor-kit/task-due-picker.ts, #810: task.update `repeat`), of a record as its
// "Wiederkehrende Aufgabe" does (modules/databases/ui/record-repeat.tsx: row.repeat on
// its due date property). Client-safe: no Temporal, no zod.
//
// A record's rule (modules/shared/recurrence.ts repeatSchema) has no "nach
// Erledigung": its next record always counts from its date.
import { firstTaskDue, nextTaskDue, normalizeTaskRepeat, type TaskRepeat } from "@/modules/document-model/task-repeat";

// The choices of the dialog's first select, as in the editor's picker.
export const REPEAT_CHOICES = ["", "daily", "weekdays", "weekly", "monthly", "yearly"] as const;
export type RepeatChoice = (typeof REPEAT_CHOICES)[number];

const isWorkweek = (rule: TaskRepeat) => rule.freq === "weekly" && rule.interval === 1 && rule.weekdays?.join() === "1,2,3,4,5";
// The choice a rule shows as ("" for none).
export function repeatChoice(rule: TaskRepeat | null): RepeatChoice {
  if (!rule) return "";
  return isWorkweek(rule) ? "weekdays" : rule.freq;
}
// The day of the month a monthly or yearly rule keeps: the due date's (or
// today's) day.
const dayOf = (due: string | null | undefined, today: string) => Number((due || today).slice(8, 10));
// The rule for a newly chosen frequency; `previous` keeps "nach Erledigung"
// (and the interval, days and day of the month while the frequency stays).
export function ruleForChoice(choice: RepeatChoice, previous: TaskRepeat | null, due: string | null | undefined, today: string): TaskRepeat | null {
  if (!choice) return null;
  const done = previous?.done || undefined;
  if (choice === "weekdays") return normalizeTaskRepeat({ freq: "weekly", interval: 1, weekdays: [1, 2, 3, 4, 5], done });
  const same = !!previous && repeatChoice(previous) === choice;
  const interval = same ? previous!.interval : 1;
  if (choice === "weekly") return normalizeTaskRepeat({ freq: "weekly", interval, weekdays: same ? previous!.weekdays : undefined, done });
  const day = choice === "monthly" || choice === "yearly" ? (same && previous!.day) || dayOf(due, today) : undefined;
  return normalizeTaskRepeat({ freq: choice, interval, day, done });
}
// A weekday (1 = Monday) switched on or off in a weekly rule.
export function toggleWeekday(rule: TaskRepeat, day: number): TaskRepeat {
  const days = rule.weekdays || [];
  return normalizeTaskRepeat({ ...rule, weekdays: days.includes(day) ? days.filter((d) => d !== day) : [...days, day] })!;
}
// An interval typed in: 1–99.
export const clampInterval = (value: string | number) => Math.min(99, Math.max(1, Math.round(Number(value) || 1)));

// The due date the next one gets once this one is done; null when it
// counts from the day it is ticked off (not known yet).
export function nextFollows(rule: TaskRepeat, due: string | null | undefined, today: string): string | null {
  return rule.done ? null : nextTaskDue(rule, due, today);
}
// The due date a task has with its rule: its own, else its first one (the
// server gives it the same, modules/tasks/doc-tasks.ts changeDocTask).
export const firstDueOf = (rule: TaskRepeat, due: string | null | undefined, today: string) => due || firstTaskDue(rule, today);

/* ---------- Records (modules/shared/recurrence.ts repeatSchema) ---------- */

export type RecordRepeatRule = { freq: TaskRepeat["freq"]; interval?: number; weekdays?: number[]; day?: number; field: string; timeZone?: string };
// A record's rule in the form of a task's (for its 🔁 and the dialog).
export function recordRepeatAsTask(rule: Pick<RecordRepeatRule, "freq" | "interval" | "weekdays" | "day"> | null | undefined): TaskRepeat | null {
  if (!rule) return null;
  return normalizeTaskRepeat({ freq: rule.freq, interval: rule.interval ?? 1, weekdays: rule.weekdays, day: rule.day });
}
// The payload of row.repeat for a task's rule on the date property `field`
// (without "nach Erledigung", which records do not know), in the person's
// time zone.
export function recordRuleOf(rule: TaskRepeat | null, field: string, timeZone?: string): RecordRepeatRule | null {
  if (!rule) return null;
  const out: RecordRepeatRule = { freq: rule.freq, interval: rule.interval, field };
  if (rule.freq === "weekly" && rule.weekdays?.length) out.weekdays = rule.weekdays;
  if ((rule.freq === "monthly" || rule.freq === "yearly") && rule.day) out.day = rule.day;
  if (timeZone) out.timeZone = timeZone;
  return out;
}

// Whether "Wiederholen …" shows for an entry: a document task the person
// may change (undefined from older servers counts as yes, the server still
// checks); a record only when the server says so (modules/tasks/cross-records.ts
// `repeatEditable`: may change it, sees its due date property and the
// property of its rule) and it has a version to write with.
export function repeatEditable(entry: { kind: "task" | "record"; editable?: boolean; repeatEditable?: boolean; version?: number; repeatField?: string | null; dueField?: string | null }): boolean {
  if (entry.kind === "task") return entry.editable !== false;
  return entry.repeatEditable === true && entry.version !== undefined && !!(entry.repeatField || entry.dueField);
}
