// The property type "button" ("Knopf", #2087): every record shows a button;
// pressing it starts the automations and workflows that have the button as
// their trigger, for that one record (lib/record-button-server.ts).
//
// It never has a value: a write to it is refused like one to a computed
// property (lib/database-operations.ts), and what stores cells as they came
// (an import, a record made offline) leaves it out (withoutButtonCells).
// So it is no column of an export, no filter, sort, group or sum
// (withoutButtons), and readers without an account never see it
// (lib/field-access.ts). Who may press it: whoever could change the property
// of that record – the property's "Bearbeiten" permission.
// Client-safe; tests/record-button.test.ts.
import type { Field } from "./types";

export const BUTTON_LABEL_MAX = 40;
export const isButton = (field: Pick<Field, "type"> | undefined) => field?.type === "button";
// What the button says: its own label, else the property's name.
export const buttonLabel = (field: Pick<Field, "name" | "buttonLabel">) => field.buttonLabel?.trim() || field.name;
export const withoutButtons = <F extends Pick<Field, "type">>(fields: readonly F[]): F[] => fields.filter((f) => f.type !== "button");
// Cells without one of a button (the same object when there is none).
export function withoutButtonCells<T extends Record<string, unknown>>(fields: readonly Pick<Field, "id" | "type">[], cells: T): T {
  const extra = fields.filter((f) => f.type === "button" && f.id in cells);
  if (!extra.length) return cells;
  const out = { ...cells };
  for (const f of extra) delete out[f.id];
  return out;
}

// What a press did (command row.button).
export type PressResult = {
  // Automations whose conditions held, and workflows started.
  ran: number;
  workflows: number;
  // Whether an active automation or workflow has the button as its trigger.
  used: boolean;
  // The record after it, when it changed.
  record?: { id: string; version: number; updated_at: string; cells: Record<string, unknown> };
  rowVersion?: number;
};
export type PressOutcome = "done" | "conditions" | "unused";
export const pressOutcome = (result: Pick<PressResult, "ran" | "workflows" | "used">): PressOutcome =>
  result.ran + result.workflows > 0 ? "done" : result.used ? "conditions" : "unused";
