// Values of an import a property cannot hold – text in a number, a day that
// does not exist, "maybe" for a checkbox. rows.import refuses them, unless
// it is told to leave them out (`skipUnreadable`); the import of a CSV or
// Excel file (components/import-mapping.tsx) names them first and asks. The
// same check on both sides. Client-safe and pure.
import { validDateValue } from "./date-values";
import { numberCell } from "./field-format";
import type { Field } from "./types";

export function importedValueFits(f: Field, value: unknown): boolean {
  if (f.type === "number")
    try {
      numberCell(f, value);
      return true;
    } catch {
      return false;
    }
  if (f.type === "checkbox") return typeof value === "boolean";
  if (f.type === "date") return value === null || value === "" || validDateValue(value);
  return true;
}
// Such a property without a value, as an empty cell of a file gives it.
export const emptyImported = (f: Field) => (f.type === "number" ? null : f.type === "checkbox" ? false : "");

// How many of them an answer or a question names.
export const UNREAD_SHOWN = 20;
// `index`: of the record among the ones given.
export type UnreadValue = { index: number; field: string; name: string; value: string };
export type UnreadValues = { count: number; values: UnreadValue[] };
export const unreadValue = (index: number, f: Field, value: unknown): UnreadValue => ({
  index,
  field: f.id,
  name: f.name,
  value: String(typeof value === "string" ? value : JSON.stringify(value)).slice(0, 80),
});
export function unreadValues(fields: readonly Field[], records: readonly Record<string, unknown>[]): UnreadValues {
  const checked = fields.filter((f) => f.type === "number" || f.type === "date" || f.type === "checkbox");
  const found: UnreadValues = { count: 0, values: [] };
  if (checked.length)
    records.forEach((cells, i) => {
      for (const f of checked) {
        const value = cells[f.id];
        if (value === undefined || importedValueFits(f, value)) continue;
        if (found.count++ < UNREAD_SHOWN) found.values.push(unreadValue(i, f, value));
      }
    });
  return found;
}
