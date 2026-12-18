// The due date "Aufgabe hinzufügen …" in My tasks reads from the text
// (#1024), for the chip below the field – before saving, the way task.add
// reads it (modules/tasks/personal-tasks.ts): the reminder token ("!", "!1h", #973)
// and the repeat ("jeden Montag", #978) leave the text first, then the
// first date of quick capture's shorthand (modules/database-model/capture-parse.ts tokens:
// "morgen", "Freitag", "12.3.", "tomorrow 3pm" …) is the due date; without
// one, a repeat starts on its first day (modules/document-model/task-repeat.ts firstTaskDue).
// Pure, for the browser and the tests.
import { parseCapture, tokens } from "@/modules/database-model/capture-parse";
import { findRepeatPhrase, repeatInText } from "./task-repeat-parse";
import { firstTaskDue, formatTaskRepeat, type TaskRepeat } from "@/modules/document-model/task-repeat";
import { quickReminder, reminderToken, withoutReminder } from "./task-reminder-parse";

// `zone` (and `now`): "in 2 Stunden" (#1266) counts from now there.
export type DraftContext = { today: string; locale?: string; zone?: string; now?: number };
export type DraftDue = { date: string; time: string | null; fromRepeat: boolean };

export function draftDue(draft: string, context: DraftContext): DraftDue | null {
  const token = reminderToken(draft);
  const { text, rule } = repeatInText(token ? withoutReminder(draft, token) : draft);
  const found = tokens(text, { today: context.today, locale: context.locale, zone: context.zone, now: context.now }).find((t) => t.kind === "date");
  const value = found?.value instanceof Object && "date" in found.value ? found.value : null;
  if (value?.date) return { date: value.date, time: value.time || null, fromRepeat: false };
  if (rule) return { date: firstTaskDue(rule, context.today), time: null, fromRepeat: true };
  return null;
}

// ---- The whole draft (flowplan#1042) ----
//
// What the mobile apps' capture sheet shows under the title before saving
// (POST /api/mobile/capture/parse, modules/mobile/mobile-capture.ts): the 📅, 🔁 and
// 🔔 chips of "Aufgabe hinzufügen …", read exactly as above and as the save
// reads them again (modules/mobile/mobile-widget-actions.ts with `parse`), and the
// title without that shorthand. Values, not labels: the app words them in
// its own languages.
export type CaptureDraftChip =
  | { kind: "date" | "repeat" | "reminder"; raw: string }
  // With the sheet's target (flowplan#1034, modules/mobile/mobile-capture.ts
  // captureParse): what goes into its properties, `label` the option, the
  // person's name or the record's title, `field` the property's name (none
  // for a task's assignee in a document). Older apps skip kinds they do not know.
  // "heading" (#1122): the heading of a document the task goes under.
  | { kind: "tag" | "person" | "priority" | "relation" | "heading"; raw: string; label: string; field?: string };
export type CaptureDraft = {
  title: string;
  due: DraftDue | null;
  // The rule as stored (modules/document-model/task-repeat.ts formatTaskRepeat) and its parts.
  repeat: (TaskRepeat & { rule: string }) | null;
  // Local wall time "YYYY-MM-DDTHH:MM" and the minutes before the due time.
  reminder: { at: string; offset: number } | null;
  chips: CaptureDraftChip[];
};

// The text the rest of the shorthand is read in: without the reminder token
// and the repeat, as captureWithShorthand reads it (modules/tasks/personal-tasks.ts).
export function draftShorthandText(draft: string, context: DraftContext) {
  const wanted = quickReminder(draft, context);
  return repeatInText(wanted ? wanted.text : draft).text;
}

export function captureDraft(draft: string, context: DraftContext): CaptureDraft {
  const token = reminderToken(draft);
  const wanted = quickReminder(draft, context);
  const { text, rule } = repeatInText(wanted ? wanted.text : draft);
  const phrase = rule ? findRepeatPhrase(wanted ? wanted.text : draft) : null;
  const due = draftDue(draft, context);
  const dateToken = tokens(text, { today: context.today, locale: context.locale, zone: context.zone, now: context.now }).find((t) => t.kind === "date");
  const parsed = parseCapture(text, { today: context.today, locale: context.locale, zone: context.zone, now: context.now, task: true });
  const chips: CaptureDraftChip[] = [];
  if (due) chips.push({ kind: "date", raw: due.fromRepeat ? phrase?.raw || "" : dateToken?.raw || "" });
  if (rule) chips.push({ kind: "repeat", raw: phrase?.raw || "" });
  if (wanted && token) chips.push({ kind: "reminder", raw: token.raw });
  return {
    title: parsed.title || text.split("\n")[0].trim().slice(0, 300),
    due,
    repeat: rule ? { ...rule, rule: formatTaskRepeat(rule) } : null,
    reminder: wanted ? { at: wanted.wall, offset: wanted.offset } : null,
    chips,
  };
}
