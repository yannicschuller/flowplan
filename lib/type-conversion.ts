// A property that changes its type keeps the values the new type can hold,
// written its way: "12,5" becomes the number 12.5, a choice a list with one
// choice, a list the text "A, B". What does not fit stays in the record as
// it was – nothing is dropped, and changing the type back shows it again.
// People and linked records become their names in whatever is written; for
// other types, and for files and sprints, the ids stay.
// Text that becomes options: lib/select-conversion.ts (#1410). Pure; the
// records of a database: lib/type-conversion-server.ts.
import { aliasList } from "./aliases";
import { cellText } from "./cell-text";
import { validDateValue } from "./date-values";
import { isFormattedText, toPlain } from "./inline-markdown";
import { numberDraft, parseNumberInput, type DecimalSeparator } from "./number-input";
import { dateFrom } from "./page-record-values";
import { isTagField } from "./page-properties";
import { parseCheckbox, readNumber } from "./table-database";
import type { Field, FieldType } from "./types";

const TEXTLIKE = new Set<FieldType>(["text", "url", "email", "phone"]);
// Types whose stored value says the same as text.
const SAYS_TEXT = new Set<FieldType>(["number", "select", "multiselect", "aliases", "date"]);

export type TypeChange = { before: Field; after: Field; formatted: boolean };

// The properties whose values this step rewrites.
export function typeChanges(before: Field[], after: Field[]): TypeChange[] {
  return after.flatMap((next) => {
    const old = before.find((f) => f.id === next.id);
    if (!old || old.type === next.type || isTagField(next)) return [];
    return [{ before: old, after: next, formatted: isFormattedText(old, before) }];
  });
}

// People and links that become something written: their ids are given as
// names, also where a name does not fit (a number, a date) – like "ca. 5" it
// stays readable there. Types that hold ids themselves, or only yes and no,
// show nothing of it and keep the ids, so changing back shows them again.
export const NAMED_TYPES: readonly FieldType[] = ["text", "select", "multiselect", "number", "date", "url", "email", "phone"];
const linked = (type: FieldType) => type === "person" || type === "relation";
export const becomesNames = (change: { before: Pick<Field, "type">; after: Pick<Field, "type"> }) => linked(change.before.type) && NAMED_TYPES.includes(change.after.type);
// …and those whose people or links are no longer shown.
export const hidesLinks = (change: { before: Pick<Field, "type">; after: Pick<Field, "type"> }) =>
  linked(change.before.type) && change.before.type !== change.after.type && !becomesNames(change);
const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// The ids in such a value (anything else is text already).
export const namedIds = (value: unknown) => (Array.isArray(value) ? value : [value]).filter((v): v is string => typeof v === "string" && ID.test(v));

// The value as the new type stores it; `value` itself when it stays. Text
// comes out plain: lib/formatted-text.ts escapes it where it is formatted.
// `nameOf`: how a person or linked record is called.
// `decimal`: the separator of the person's language, for "1.234".
export function convertStored(value: unknown, change: TypeChange, decimal: DecimalSeparator, nameOf?: (id: string) => string): unknown {
  if (value === undefined || value === null || value === "") return value;
  const from = change.before.type,
    to = change.after.type;
  if (nameOf && becomesNames(change)) {
    if (!namedIds(value).length) return typeof value === "string" ? value : "";
    return (Array.isArray(value) ? value : [value]).map((v) => (namedIds(v).length ? nameOf(v) : String(v ?? ""))).filter(Boolean).join(", ");
  }
  if (TEXTLIKE.has(to)) {
    if (typeof value === "string" || !SAYS_TEXT.has(from)) return from === "checkbox" && typeof value === "boolean" && to === "text" ? (value ? "✓" : "") : value;
    return typeof value === "number" ? numberDraft(value, decimal) : cellText(value);
  }
  if (from === "select" && to === "multiselect") return typeof value === "string" ? [value] : value;
  // Several choices stay together: one of them alone would lose the others.
  if (from === "multiselect" && to === "select") return Array.isArray(value) && value.length < 2 ? (value[0] ?? "") : value;
  if (to === "aliases") return TEXTLIKE.has(from) && typeof value === "string" ? aliasList(read(value, change)) : value;
  if (typeof value !== "string" || !(TEXTLIKE.has(from) || from === "select")) return value;
  const text = read(value, change);
  if (to === "number") return parseNumberInput(text, decimal) ?? readNumber(text) ?? value;
  if (to === "date") return validDateValue(text.trim()) ? text.trim() : (dateFrom(text) ?? value);
  if (to === "checkbox") return parseCheckbox(text) ?? value;
  return value;
}
const read = (value: string, change: TypeChange) => (change.formatted ? toPlain(value) : value);
