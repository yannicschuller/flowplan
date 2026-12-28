// A text property that becomes a select or multi-select (#1410): its
// distinct values become the options, so the board's columns are real
// options and a card can move between them. Shared by the property dialog
// (it shows the options before saving, from the records it has loaded) and
// database.update (all records, in the same transaction, lib/select-conversion-server.ts).
import { csvListSplitter } from "./cell-text";
import { isFormattedText, toPlain } from "./inline-markdown";
import { isTagField } from "./page-properties";
import { cleanOptionName, foldOption } from "./option-search";
import type { Field } from "./types";

// The most options a property has (lib/database-schema.ts). A column with
// more distinct values keeps its most frequent ones; the other values stay
// in their records as they were.
export const CONVERTED_OPTIONS_MAX = 1000;
// An option is at most 100 characters long: a longer value is no category
// and stays in its record as it was.
const OPTION_LENGTH = 100;
// The types whose values are text or numbers, and people and linked records,
// whose names become the options (0.17.1; their ids used to).
const SOURCE_TYPES = new Set(["text", "url", "email", "phone", "number", "person", "relation"]);

// Letter case and accents aside, as a new option is compared (#423).
export { foldOption };

// Whether a change from `before` to `after` turns values into options.
export function convertsToOptions(before: Pick<Field, "type"> | undefined, after: Pick<Field, "type" | "tagOptions">): boolean {
  return !!before && SOURCE_TYPES.has(before.type) && (after.type === "select" || after.type === "multiselect") && !isTagField(after);
}

// The plain text of a stored value of `before` (formatted text keeps its
// Markdown, #126).
export function plainValue(value: unknown, before: Field, fields: Field[]): string | null {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value !== "string") return null;
  return isFormattedText(before, fields) ? toPlain(value) : value;
}

// The values of one cell as options would name them: a multi-select splits
// at commas the way a pasted or imported multi value is split (a known
// option with a comma stays whole).
export function cellParts(value: string, multi: boolean, split: (text: string) => string[]): string[] {
  const parts = multi ? split(value) : [value];
  return parts.map(cleanOptionName).filter((p) => p && p.length <= OPTION_LENGTH);
}

// The options of the converted property: the ones already chosen (from the
// dialog), then the distinct values in order of first appearance, letter
// case and accents aside – at most CONVERTED_OPTIONS_MAX, the most frequent
// ones when there are more.
export function optionsFromValues(values: readonly string[], multi: boolean, existing: readonly string[] = []) {
  const split = csvListSplitter([...existing]);
  const known = new Map(existing.filter((o) => o.trim()).map((o) => [foldOption(o), o]));
  const found = new Map<string, { name: string; count: number; first: number }>();
  let index = 0;
  for (const value of values)
    for (const part of cellParts(value, multi, split)) {
      const key = foldOption(part);
      if (known.has(key)) continue;
      const hit = found.get(key);
      if (hit) hit.count++;
      else found.set(key, { name: part, count: 1, first: index++ });
    }
  const room = Math.max(0, CONVERTED_OPTIONS_MAX - known.size);
  let chosen = [...found.values()];
  const capped = chosen.length > room;
  if (capped) chosen = chosen.sort((a, b) => b.count - a.count || a.first - b.first).slice(0, room).sort((a, b) => a.first - b.first);
  const options = [...known.values(), ...chosen.map((c) => c.name)];
  return { options, capped };
}

// A stored value as the converted property holds it: the option's spelling
// for a select, a list of options for a multi-select. A value that names no
// option stays as it was (`changed` false).
export function convertCell(
  value: unknown,
  multi: boolean,
  canonical: ReadonlyMap<string, string>,
  split: (text: string) => string[],
  plain: (value: unknown) => string | null,
): { value: unknown; changed: boolean } {
  const text = plain(value);
  if (text === null || !text.trim()) return { value, changed: false };
  if (!multi) {
    const hit = canonical.get(foldOption(text));
    return hit !== undefined && hit !== value ? { value: hit, changed: true } : { value, changed: false };
  }
  const parts = cellParts(text, true, split).map((p) => canonical.get(foldOption(p)));
  if (!parts.length || parts.some((p) => p === undefined)) return { value, changed: false };
  return { value: [...new Set(parts as string[])], changed: true };
}
