// The due date "Aufgabe hinzufügen …" in My tasks reads from the text
// (#1024), for the chip below the field – before saving, the way task.add
// reads it (lib/personal-tasks.ts): the reminder token ("!", "!1h", #973)
// and the repeat ("jeden Montag", #978) leave the text first, then the
// first date of quick capture's shorthand (lib/capture-parse.ts tokens:
// "morgen", "Freitag", "12.3.", "tomorrow 3pm" …) is the due date; without
// one, a repeat starts on its first day (lib/task-repeat.ts firstTaskDue).
// Pure, for the browser and the tests.
import { tokens } from "./capture-parse";
import { repeatInText } from "./task-repeat-parse";
import { firstTaskDue } from "./task-repeat";
import { reminderToken, withoutReminder } from "./task-reminder-parse";

export type DraftDue = { date: string; time: string | null; fromRepeat: boolean };

export function draftDue(draft: string, context: { today: string; locale?: string }): DraftDue | null {
  const token = reminderToken(draft);
  const { text, rule } = repeatInText(token ? withoutReminder(draft, token) : draft);
  const found = tokens(text, { today: context.today, locale: context.locale }).find((t) => t.kind === "date");
  const value = found && typeof found.value === "object" && found.value && "date" in found.value ? (found.value as { date: string; time?: string }) : null;
  if (value?.date) return { date: value.date, time: value.time || null, fromRepeat: false };
  if (rule) return { date: firstTaskDue(rule, context.today), time: null, fromRepeat: true };
  return null;
}
