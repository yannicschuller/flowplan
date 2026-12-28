// Relations matched by another property of the target database (#1268,
// modules/databases/import-keys.ts RELATION_MATCH_TYPES) on the server: rows.import with
// `relationMatch` ({ relation property id: property id of its target
// database }) reads the cells of those relation properties as values of
// that property – an e-mail address, a user name, "PRJ-17" – and links the
// one record that has each; rows.import.relations previews it for the
// values of a file. Compared as the update by a key column compares keys
// (importKey: text without formatting, white space trimmed, letter case
// counting) – e-mail addresses without "mailto:" and in any letter case
// (#1268: LDAP and the old system spell them differently). Only records and properties the person may read count; a
// value that finds no record or several leaves its link out, and nothing is
// ever created in the target database.
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { all, one, sql } from "@/modules/platform/db";
import { visibleFields } from "@/modules/database-model/visible-fields";
import { importKey, isRelationMatchField, type RelationMatchAnswer } from "./import-keys";
import { journalLocked } from "@/modules/workspaces/page-lock-check";
import { requirePage } from "@/modules/workspaces/permissions";
import { rowRoleResolver } from "@/modules/record-access/row-access";
import { ticketId } from "@/modules/database-model/ticket-ids";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";
import { storedFieldsSchema } from "@/modules/shared/stored-fields";
import { isCellText } from "@/modules/database-model/empty-value";

// A cell of the imported file.
type Cell = Row["cells"][string];

export const relationMatchInput = z
  .record(z.string().min(1).max(100), z.string().min(1).max(100))
  .refine((o) => Object.keys(o).length <= 50, "Höchstens 50 Relationen.");
export type RelationMatch = z.infer<typeof relationMatchInput>;

// How many values a preview or an answer names of each kind.
const NAMED = 20;

// An e-mail address as compared: without "mailto:", in lower case.
export const emailKey = (text: string) => text.replace(/^mailto:/i, "").trim().toLowerCase();

export type RelationMatcher = {
  field: Field;
  // A cell of the file as its values (a text split at commas – a value
  // with a comma that a record has stays whole –, a list as it is).
  values: (cell: Cell) => string[];
  // The ids of the readable records that have the value.
  find: (value: string) => string[];
};

// The matcher of one relation property: its target database must be one the
// person may read (403/404 otherwise), the property one of it they may see
// and that can identify a record.
export async function relationMatcher(user: Identity, page: Page, fields: readonly Field[], fieldId: string, propertyId: string): Promise<RelationMatcher> {
  const field = fields.find((f) => f.id === fieldId);
  if (!field || field.type !== "relation" || !field.relationPage) throw new HttpError(400, "Abgleich nur für Relationen.");
  const target = await requirePage(user, field.relationPage);
  if (target.kind !== "database" || target.workspace_id !== page.workspace_id) throw new HttpError(400, "Relation muss auf eine Datenbank im Arbeitsbereich zeigen.");
  if (await journalLocked(user, target)) throw new HttpError(403, "Die verknüpfte Datenbank ist schreibgeschützt.");
  const raw = await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", target.id);
  const targetFields = await visibleFields(user, target, raw ? storedFieldsSchema.parse(JSON.parse(raw.fields)) : []);
  const property = targetFields.find((f) => f.id === propertyId);
  if (!property || !isRelationMatchField(property))
    throw new HttpError(400, "Die Abgleich-Eigenschaft muss eine Text-, Zahl-, Auswahl-, URL-, E-Mail-, Telefon- oder Ticketnummer-Eigenschaft sein.");
  // E-mail addresses ignore letter case and a leading "mailto:" (LDAP and
  // other systems spell them differently); everything else compares as a key.
  const key = (value: Cell) => (property.type === "email" ? emailKey(importKey(value)) : importKey(value));
  const resolve = await rowRoleResolver(user, target);
  const rows = await all<{ id: string; access: string; created_by: string | null; number: number | null; k: unknown }>(
    `SELECT id,access,created_by,number,${sql.jsonKey("cells")} AS k FROM rows WHERE page_id=?`,
    property.id,
    target.id,
  );
  const byKey = new Map<string, string[]>();
  const add = (key: string, rowId: string) => {
    if (!key) return;
    const list = byKey.get(key);
    if (!list) byKey.set(key, [rowId]);
    else if (!list.includes(rowId)) list.push(rowId);
  };
  for (const row of rows) {
    if (!resolve(row)) continue;
    if (property.type === "id") {
      // A ticket number as shown ("PRJ-17") or as its number alone.
      add(importKey(ticketId(property, row.number)), row.id);
      add(row.number ? String(row.number) : "", row.id);
    } else add(property.type === "email" ? emailKey(importKey(row.k, property, targetFields)) : importKey(row.k, property, targetFields), row.id);
  }
  // A text cell splits at commas, as the import splits relation cells
  // (csvListSplitter) – but a value with a comma that a record has stays
  // whole, and its letter case counts.
  let span = 1;
  for (const key of byKey.keys()) span = Math.max(span, key.split(",").length);
  const split = (text: string) => {
    const parts = text.split(",");
    const values: string[] = [];
    for (let i = 0; i < parts.length; ) {
      let end = i + 1;
      for (let j = Math.min(parts.length, i + span); j > end; j--)
        if (byKey.has(key(parts.slice(i, j).join(",")))) {
          end = j;
          break;
        }
      values.push(parts.slice(i, end).join(","));
      i = end;
    }
    return values;
  };
  return {
    field,
    values: (cell) => {
      const list = Array.isArray(cell)
        ? cell.map((v) => key(v))
        : isCellText(cell)
          ? split(cell).map((v) => key(v))
          : [key(cell)];
      return [...new Set(list.filter(Boolean))];
    },
    find: (value) => byKey.get(key(value)) ?? [],
  };
}

const emptyAnswer = (): RelationMatchAnswer => ({ matched: 0, missing: 0, ambiguous: 0, missingValues: [], ambiguousValues: [] });
// Counts each value once.
function tally(answer: RelationMatchAnswer, seen: Set<string>, value: string, found: number) {
  if (seen.has(value)) return;
  seen.add(value);
  if (found === 1) answer.matched++;
  else if (!found) {
    answer.missing++;
    if (answer.missingValues.length < NAMED) answer.missingValues.push(value);
  } else {
    answer.ambiguous++;
    if (answer.ambiguousValues.length < NAMED) answer.ambiguousValues.push(value);
  }
}

// rows.import.relations: what the cells of a file's relation column would
// link – each value once.
export async function previewRelationMatch(user: Identity, page: Page, fields: readonly Field[], fieldId: string, propertyId: string, cells: readonly Cell[]) {
  const matcher = await relationMatcher(user, page, fields, fieldId, propertyId);
  const answer = emptyAnswer();
  const seen = new Set<string>();
  for (const cell of cells) for (const value of matcher.values(cell)) tally(answer, seen, value, matcher.find(value).length);
  return answer;
}

// rows.import with `relationMatch`: the cells of those relation properties
// become the ids of the records found (in place, in `rows`); values without
// exactly one record are left out (a parent relation keeps the first one
// found). Returns what was found per relation property.
export async function applyRelationMatch(user: Identity, page: Page, fields: readonly Field[], match: RelationMatch, rows: Row["cells"][]) {
  const answers: Record<string, RelationMatchAnswer> = {};
  for (const [fieldId, propertyId] of Object.entries(match)) {
    const matcher = await relationMatcher(user, page, fields, fieldId, propertyId);
    const answer = (answers[fieldId] = emptyAnswer());
    const seen = new Set<string>();
    for (const cells of rows) {
      if (!(fieldId in cells)) continue;
      const ids: string[] = [];
      for (const value of matcher.values(cells[fieldId])) {
        const found = matcher.find(value);
        tally(answer, seen, value, found.length);
        if (found.length === 1 && !ids.includes(found[0])) ids.push(found[0]);
      }
      cells[fieldId] = matcher.field.parent ? ids.slice(0, 1) : ids;
    }
  }
  return answers;
}
