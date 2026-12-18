// Re-importing a file into a database by a key column (#1175): the import
// mode "Bestehende aktualisieren (nach Schlüsselspalte)" of the CSV and
// Excel import (modules/databases/ui/import-mapping.tsx). One property is the key –
// an order number, an e-mail address –: a row of the file whose key matches
// exactly one record updates that record's mapped properties, a row without
// a match becomes a new record (unless "Neue hinzufügen" is off). Nothing is
// guessed: a key the file has more than once, or that several records of
// the database have, skips its rows and the preview names it. Client-safe
// and pure; the server (modules/databases/import-update.ts, rows.import `match`) reads
// the keys the same way.
import { cellText } from "@/modules/shared/cell-text";
import { isFormattedText, toPlain } from "@/modules/shared/inline-markdown";
import { storedObject } from "@/modules/shared/stored-object";
import type { Field, FieldType } from "@/modules/shared/types";

// The properties that can be the key: one value per record, typed by hand
// or by the file. Not lists (multi-select, people, relations, files),
// checkboxes (two values) or what Flowplan computes.
export const IMPORT_KEY_TYPES: readonly FieldType[] = ["text", "number", "url", "email", "phone", "select", "date"];
export const isKeyField = (field: Pick<Field, "type">) => IMPORT_KEY_TYPES.includes(field.type);

// A key as compared: the text of the value without formatting, Unicode
// normalised, runs of white space as one space, trimmed. Letter case
// counts ("A-12" and "a-12" are two keys). "" is no key.
export function importKey<T>(value: T, field?: Pick<Field, "id" | "type">, fields: Pick<Field, "id">[] = []): string {
  if (value === null || value === undefined || Array.isArray(value) || storedObject.safeParse(value).success) return "";
  const text = isFormattedText(field, fields) ? toPlain(String(value)) : cellText(value);
  return text.normalize("NFKC").replace(/\s+/g, " ").trim();
}

// The file's rows by their key: rows without a key, and keys more than one
// row has (every one of those rows is skipped – which one is meant cannot
// be told); `unique` are the indexes of the rows that go to the server.
export type FileKeys = { keys: string[]; unique: number[]; noKey: number[]; duplicates: { key: string; rows: number[] }[] };
export function fileKeys(keys: readonly string[]): FileKeys {
  const seen = new Map<string, number[]>();
  const noKey: number[] = [];
  keys.forEach((key, i) => {
    if (!key) noKey.push(i);
    else {
      const rows = seen.get(key);
      if (rows) rows.push(i);
      else seen.set(key, [i]);
    }
  });
  const duplicates: FileKeys["duplicates"] = [];
  const unique: number[] = [];
  for (const [key, rows] of seen) {
    if (rows.length > 1) duplicates.push({ key, rows });
    else unique.push(rows[0]);
  }
  unique.sort((a, b) => a - b);
  return { keys: [...keys], unique, noKey, duplicates };
}

// What the server answers for the file's unique keys (rows.import.match):
// per key one record the person may change (`matched`), one record they may
// only read (`readOnly`), several records (`ambiguous`, with the first keys)
// or none (`missing`).
export type MatchAnswer = { matched: number; readOnly: number; ambiguous: number; missing: number; ambiguousKeys: string[] };

// The preview before the import, and the result after it: rows of the file.
const SKIP_REASONS = ["duplicateInFile", "duplicateInDatabase", "noKey", "readOnly", "notAdded"] as const;
export type ImportSummary = {
  updated: number;
  added: number;
  // Of the updated ones: the records whose mapped values were already so.
  unchanged?: number;
  skipped: Record<(typeof SKIP_REASONS)[number], number>;
};
export const skippedTotal = (s: ImportSummary) => Object.values(s.skipped).reduce((a, b) => a + b, 0);

export function importPreview(file: FileKeys, answer: MatchAnswer, addMissing: boolean): ImportSummary {
  return {
    updated: answer.matched,
    added: addMissing ? answer.missing : 0,
    skipped: {
      duplicateInFile: file.duplicates.reduce((n, d) => n + d.rows.length, 0),
      duplicateInDatabase: answer.ambiguous,
      noKey: file.noKey.length,
      readOnly: answer.readOnly,
      notAdded: addMissing ? 0 : answer.missing,
    },
  };
}

// The cells an update writes: the mapped properties of the row. "Leere
// Zellen leeren" off (the default): a property whose cell in the file is
// empty keeps its value – it is left out, by the file's text (an empty
// checkbox cell reads as false, a value). The key stays (it matched).
export function updateCells<T>(cells: Record<string, T>, raw: Record<string, string>, fields: readonly Pick<Field, "id" | "name">[], keyId: string, clearEmpty: boolean) {
  if (clearEmpty) return cells;
  const out = { ...cells };
  for (const f of fields) if (f.id !== keyId && f.id in out && !(raw[f.name] ?? "").trim()) delete out[f.id];
  return out;
}

// The summaries of several batches added up.
export function addSummaries(into: ImportSummary, part: Partial<ImportSummary> | undefined) {
  if (!part) return into;
  into.updated += part.updated ?? 0;
  into.added += part.added ?? 0;
  into.unchanged = (into.unchanged ?? 0) + (part.unchanged ?? 0);
  for (const key of SKIP_REASONS) into.skipped[key] += part.skipped?.[key] ?? 0;
  return into;
}
export const emptySummary = (): ImportSummary => ({ updated: 0, added: 0, unchanged: 0, skipped: { duplicateInFile: 0, duplicateInDatabase: 0, noKey: 0, readOnly: 0, notAdded: 0 } });

// Relations matched by another property of the target database (#1268): a
// relation column of the file can find its records by an e-mail address, a
// user name or a number instead of by their title. The properties that can
// identify a record: one value per record, compared as importKey compares
// keys (the ticket number as "PRJ-17" or 17).
export const RELATION_MATCH_TYPES: readonly FieldType[] = ["text", "number", "url", "email", "phone", "select", "id"];
export const isRelationMatchField = (field: Pick<Field, "type">) => RELATION_MATCH_TYPES.includes(field.type);
// What the values of one relation column found (rows.import.relations, and
// per relation property in rows.import's answer): how many values found
// exactly one record, and the values that found none or several (the first
// 20 of each, with their counts). Those leave their link empty.
export type RelationMatchAnswer = { matched: number; missing: number; ambiguous: number; missingValues: string[]; ambiguousValues: string[] };
