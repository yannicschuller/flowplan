// "Zeiterfassung-Knopf zeigen" (#963): a table, list, board or gallery can
// put ▶️/⏹️ on every record for one time property (View.timerField,
// components/row-timer.tsx). Client-safe.
import type { Field, View } from "./types";

export const TIMER_VIEWS: readonly View["type"][] = ["table", "list", "board", "gallery"];

// The time property the view's button tracks; none when the view has no
// button, the layout has none or the property is gone, hidden or no
// longer a time property.
export function viewTimerField(view: Pick<View, "type" | "timerField">, fields: Field[]) {
  if (!TIMER_VIEWS.includes(view.type) || !view.timerField) return undefined;
  return fields.find((f) => f.id === view.timerField && f.type === "time");
}

// Whether a record shows the button: only for people who may change the
// record and the time property – the rules of time.start (lib/time-tracking.ts).
export function timerButtonShown(input: { editable: boolean; locked?: boolean; rowRole?: string | null; readOnlyFields?: string[]; fieldId: string }) {
  return input.editable && !input.locked && input.rowRole !== "viewer" && !(input.readOnlyFields || []).includes(input.fieldId);
}
