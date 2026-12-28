// A property that changes its type keeps the values the new type can hold,
// written its way: "12,5" becomes the number 12.5, a choice a list with one
// choice, a list the text "A, B". What does not fit stays in the record as
// it was – nothing is dropped, and changing the type back shows it again.
// People, records, files and sprints stay ids (no name could be read back).
// Text that becomes options: modules/database-model/select-conversion.ts (#1410). Pure; the
// records of a database: modules/databases/type-conversion-server.ts.
import { aliasList } from "@/modules/shared/aliases";
import { cellText } from "@/modules/shared/cell-text";
import { validDateValue } from "@/modules/shared/date-values";
import { escapeInline, isFormattedText, toPlain } from "@/modules/shared/inline-markdown";
import { numberDraft, parseNumberInput, type DecimalSeparator } from "@/modules/database-model/number-input";
import { dateFrom } from "./page-record-values";
import { isTagField } from "@/modules/shared/tag-field";
import { parseCheckbox, readNumber } from "@/modules/database-model/table-database";
import { isCellNumber, isCellText } from "@/modules/database-model/empty-value";
import type { Field, FieldType, Row } from "@/modules/shared/types";

const TEXTLIKE = new Set<FieldType>(["text", "url", "email", "phone"]);
// Types whose stored value says the same as text.
const SAYS_TEXT = new Set<FieldType>(["number", "select", "multiselect", "aliases", "date"]);

type CellValue = Row["cells"][string];
export type TypeChange = { before: Field; after: Field; formatted: { before: boolean; after: boolean } };

// The properties whose values this step rewrites.
export function typeChanges(before: Field[], after: Field[]): TypeChange[] {
  return after.flatMap((next) => {
    const old = before.find((f) => f.id === next.id);
    if (!old || old.type === next.type || isTagField(next)) return [];
    return [{ before: old, after: next, formatted: { before: isFormattedText(old, before), after: isFormattedText(next, after) } }];
  });
}

// The value as the new type stores it; `value` itself when it stays.
// `decimal`: the separator of the person's language, for "1.234".
export function convertStored(value: CellValue, change: TypeChange, decimal: DecimalSeparator): CellValue {
  if (value === undefined || value === null || value === "") return value;
  const from = change.before.type,
    to = change.after.type;
  if (TEXTLIKE.has(to)) {
    if (isCellText(value) || !SAYS_TEXT.has(from)) return from === "checkbox" && (value === true || value === false) && to === "text" ? (value ? "✓" : "") : value;
    const text = isCellNumber(value) ? numberDraft(value, decimal) : cellText(value);
    return change.formatted.after ? escapeInline(text) : text;
  }
  if (from === "select" && to === "multiselect") return isCellText(value) ? [value] : value;
  // Several choices stay together: one of them alone would lose the others.
  if (from === "multiselect" && to === "select") return Array.isArray(value) && value.length < 2 ? (value[0] ?? "") : value;
  if (to === "aliases") return TEXTLIKE.has(from) && isCellText(value) ? aliasList(read(value, change)) : value;
  if (!isCellText(value) || !(TEXTLIKE.has(from) || from === "select")) return value;
  const text = read(value, change);
  if (to === "number") return parseNumberInput(text, decimal) ?? readNumber(text) ?? value;
  if (to === "date") return validDateValue(text.trim()) ? text.trim() : (dateFrom(text) ?? value);
  if (to === "checkbox") return parseCheckbox(text) ?? value;
  return value;
}
const read = (value: string, change: TypeChange) => (change.formatted.before ? toPlain(value) : value);
