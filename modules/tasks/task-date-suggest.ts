// A date typed at the end of a task's line (#996): "Bericht morgen",
// "Angebot Fr 14 Uhr", "Call in 3 days", "Review 2026-12-24", "Müll
// rausbringen jeden Montag" – the same words as "Aufgabe hinzufügen" in My
// tasks (modules/database-model/capture-parse.ts tokens(), repeats modules/tasks/task-repeat-parse.ts,
// #973/#978), in German, English and French. The editor offers what it
// finds as a chip at the caret (modules/tasks/ui/task-date-suggest.tsx); taking
// it sets the task's due date (and repeat) and takes the words out of the
// text. Small and without the editor (its state only): it runs on every
// keystroke in a task.
//
// A task's due date is a day (modules/document-model/task-repeat.ts): a time typed with it
// ("Fr 14 Uhr") goes with the words, the task keeps the day.
import { tokens } from "@/modules/database-model/capture-parse";
import { findRepeatPhrase } from "./task-repeat-parse";
import { firstTaskDue, formatTaskRepeat, type TaskRepeat } from "@/modules/document-model/task-repeat";
import { localToday } from "@/modules/document-model/task-due";
import { PluginKey, type EditorState } from "@tiptap/pm/state";

export type TaskDateHit = {
  // Where the words start in the text (the spaces before them included):
  // the text up to here is the task's new line.
  start: number;
  // The words as typed ("bis morgen 14 Uhr", "jeden Montag").
  raw: string;
  // The due date it sets (a repeat without a date: its first day).
  due: string;
  // The repeat rule it sets (modules/document-model/task-repeat.ts), or null.
  repeat: string | null;
  rule: TaskRepeat | null;
  // A time typed with the date (shown, not stored).
  time?: string;
};

// The longest line looked at: the words have to be at its end anyway.
const LOOK_BACK = 400;

// The date (and repeat) at the very end of `text` – the task's line up to
// the caret, with inline nodes as one character each – or null. Nothing when
// the text ends with a space (the date was not the last thing typed) or when
// nothing but the date is there (the line would be empty).
export function trailingTaskDate(text: string, context: { today: string; locale?: string; zone?: string; now?: number }): TaskDateHit | null {
  if (!text || /\s$/.test(text)) return null;
  const offset = Math.max(0, text.length - LOOK_BACK);
  let rest = text.slice(offset);
  let due: string | null = null,
    time: string | undefined,
    rule: TaskRepeat | null = null;
  // A date and a repeat may follow each other ("morgen täglich").
  for (let round = 0; round < 2; round++) {
    let found = false;
    if (!rule) {
      const phrase = findRepeatPhrase(rest);
      if (phrase && phrase.end === rest.length && (phrase.start === 0 || /\s/.test(rest[phrase.start - 1]))) {
        rule = phrase.rule;
        rest = rest.slice(0, phrase.start).trimEnd();
        found = true;
      }
    }
    if (!due) {
      const date = tokens(rest, { today: context.today, locale: context.locale, zone: context.zone, now: context.now }).find((t) => t.kind === "date" && !t.timeOnly && t.end === rest.length);
      const value = date?.value instanceof Object && "date" in date.value ? date.value : undefined;
      if (date && value?.date) {
        due = value.date;
        time = value.time;
        rest = rest.slice(0, date.start).trimEnd();
        found = true;
      }
    }
    if (!found || !rest) break;
  }
  if (!due && !rule) return null;
  // Only the date in the line: it stays the task's text.
  if (!rest.trim()) return null;
  const start = offset + rest.length;
  return {
    start,
    raw: text.slice(start).trim(),
    due: due || firstTaskDue(rule!, context.today),
    repeat: rule ? formatTaskRepeat(rule) : null,
    rule,
    ...(!!time && { time }),
  };
}

// ---- In the editor (modules/tasks/ui/task-date-suggest.tsx) ----

export type TaskDateSuggestion = { from: number; to: number; taskPos: number; hit: TaskDateHit };
export type TaskDateDismissed = { from: number; raw: string } | null;
export const taskDateKey = new PluginKey<TaskDateDismissed>("taskDateSuggest");

// The suggestion at the caret, or null. `zone`: "in 2 Stunden" (#1266)
// counts from now in this device's zone.
export function taskDateAt(state: EditorState, locale: string, today = localToday(), zone = Intl.DateTimeFormat().resolvedOptions().timeZone): TaskDateSuggestion | null {
  const { selection } = state;
  if (!selection.empty) return null;
  const $from = selection.$from;
  const line = $from.parent;
  // The task's own line: its first paragraph, the caret at its end.
  if (line.type.name !== "paragraph" || $from.depth < 2) return null;
  if ($from.node(-1).type.name !== "taskItem" || $from.index(-1) !== 0) return null;
  if ($from.parentOffset !== line.content.size) return null;
  // Inline nodes (mentions, chips) as one character each, as their positions.
  const hit = trailingTaskDate(line.textBetween(0, $from.parentOffset, undefined, "\ufffc"), { today, locale, zone });
  if (!hit) return null;
  const from = $from.start() + hit.start,
    to = $from.pos;
  // Not in code or a link.
  const blocked = (marks: readonly { type: { name: string; spec: { code?: boolean } } }[]) => marks.some((m) => m.type.spec.code || m.type.name === "link");
  if (blocked(state.storedMarks || $from.marks())) return null;
  let inside = false;
  state.doc.nodesBetween(from, to, (node) => {
    if (blocked(node.marks)) inside = true;
  });
  if (inside) return null;
  const dismissed = taskDateKey.getState(state);
  if (dismissed && dismissed.from === from && dismissed.raw === hit.raw) return null;
  return { from, to, taskPos: $from.before(-1), hit };
}

