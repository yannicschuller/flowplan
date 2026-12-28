import { numberCell } from "@/modules/database-model/field-format";
import {
  fileIdOf,
  fileRefSchema,
  fileUrls,
  MAX_CELL_FILES,
} from "@/modules/database-model/file-cells";
import { isMultiPerson, MAX_PEOPLE, ONE_PERSON_MESSAGE, personCell, personIds } from "@/modules/database-model/person-values";
import { newTimeRefused, NO_TIME_MESSAGE, validDateValue } from "@/modules/shared/date-values";
import { z } from "zod";
import { one } from "@/modules/platform/db";
import { requirePage } from "@/modules/workspaces/permissions";
import { rowRoleResolver } from "@/modules/record-access/row-access";
import { HttpError } from "@/modules/platform/http-error";
import { assertFieldsWritable } from "@/modules/record-access/field-access";
import { parseAliases } from "@/modules/document-model/page-aliases";
import { clearedRequired, requiredMessage } from "@/modules/database-model/field-required";
import type { Identity, Field, Page, Row } from "@/modules/shared/types";
import { databaseSettings } from "./database-settings-store";
import { isTagField, tagCell } from "./tag-fields";

const computed = [
  "formula",
  "rollup",
  "created_at",
  "updated_at",
  "created_by",
  "updated_by",
  "id",
  "progress",
  "time",
  "sla",
  "last_contact",
  "next_step",
];
export const isComputedField = (f: Pick<Field, "type">) => computed.includes(f.type);
export const unknownProperty = (key: string) => `Unbekannte Eigenschaft: ${key.slice(0, 100)}`;
// The first property is the records' title (#463): typed in the record's
// heading, the table's first column, the links to the record. It cannot
// become an ID or another value Flowplan fills in itself (created/changed
// at/by, progress, time) – it could no longer be typed, and the record
// dialog's title would refuse every change. A formula or rollup may be the
// title: a title derived from other properties is a feature of its own.
// A title that already is a blocked type (saved before this check) may stay.
export const TITLE_BLOCKED_TYPES = computed.filter((type) => type !== "formula" && type !== "rollup");
export function assertEditableTitle(next: Field[], before: Field[]) {
  const title = next[0];
  if (!title || !TITLE_BLOCKED_TYPES.includes(title.type)) return;
  if (before[0]?.id === title.id && before[0].type === title.type) return;
  throw new HttpError(
    400,
    "Die erste Eigenschaft ist der Titel und kann keine ID oder automatisch gefüllte Eigenschaft sein.",
  );
}
// Date properties without time (#327): a write that would add a time to
// one of them is refused; `before` are the stored cells (a value that
// already has a time may keep it).
export function assertNoNewTimes(fields: Field[], cells: Row["cells"], before: Row["cells"] = {}) {
  for (const f of fields)
    // An object such as { start, end } is no date: it was kept as it came
    // and shown as "[object Object]".
    if (f.type === "date" && (z.util.isObject(cells[f.id]) || Array.isArray(cells[f.id]))) throw new HttpError(400, `${f.name}: Ungültiges Datum.`);
  for (const f of fields)
    if (f.id in cells && newTimeRefused(f, cells[f.id], before[f.id]))
      throw new HttpError(400, `${f.name}: ${NO_TIME_MESSAGE}`);
}
// The dates of a new record: a text such as "2026-12-27", empty or none.
export function assertDates(fields: Field[], cells: Row["cells"]) {
  for (const f of fields)
    if (f.type === "date" && cells[f.id] !== undefined && cells[f.id] !== null && cells[f.id] !== "" && !validDateValue(cells[f.id]))
      throw new HttpError(400, `${f.name}: Ungültiges Datum.`);
}
const cellPatch = z.record(z.string(), z.unknown());
// `before`: the record's cells as stored, when it exists – links to
// records hidden from this person that it already has may stay.
export async function validateCellPatch(
  user: Identity,
  page: Page,
  fields: Field[],
  input: Parameters<typeof cellPatch.parse>[0],
  before?: Row["cells"],
) {
  const patch = cellPatch.parse(input),
    result: Row["cells"] = {};
  if (!Object.keys(patch).length)
    throw new HttpError(400, "Mindestens eine Eigenschaft wählen.");
  // Properties this person may not change (modules/record-access/field-access.ts).
  await assertFieldsWritable(user, page, fields, Object.keys(patch));
  for (const [key, value] of Object.entries(patch))
    // Every refusal names the property (#1563).
    try {
      await checkCell(key, value);
    } catch (e) {
      const name = fields.find((f) => f.id === key)?.name;
      if (e instanceof z.ZodError) throw new HttpError(400, `${name}: Ungültiger Wert.`);
      if (name !== undefined && e instanceof HttpError && e.status === 400) throw new HttpError(400, `${name}: ${e.message}`);
      throw e;
    }
  async function checkCell(key: string, value: (typeof patch)[string]) {
    const f = fields.find((f) => f.id === key);
    if (!f) throw new HttpError(400, unknownProperty(key));
    if (isComputedField(f)) throw new HttpError(400, "Eigenschaft kann nicht bearbeitet werden.");
    if (f.type === "number") {
      let number: number | null;
      try {
        number = numberCell(f, value);
      } catch (e) {
        if (!(e instanceof Error)) throw e;
        throw new HttpError(400, e.message);
      }
      result[key] = number;
    } else if (f.type === "checkbox") result[key] = z.boolean().parse(value);
    else if (isTagField(f))
      // The workspace's tags; new names create tags when allowed (#79).
      result[key] = await tagCell(user, page, f, z.array(z.string().max(1000)).max(100).parse(value));
    else if (f.type === "multiselect") {
      const values = z.array(z.string()).max(100).parse(value);
      if (values.some((v) => !f.options?.includes(v)))
        throw new HttpError(400, "Unbekannte Auswahl.");
      result[key] = [...new Set(values)];
    } else if (f.type === "person") {
      // One id or a list (#535): with "Mehrere Personen" a list of members,
      // else one – a list with one person is taken as that person.
      const ids = personIds(z.union([z.string().max(100), z.array(z.string().max(100)).max(MAX_PEOPLE)]).parse(value));
      if (!isMultiPerson(f) && ids.length > 1)
        throw new HttpError(400, ONE_PERSON_MESSAGE);
      for (const uid of ids)
        if (!(await one("SELECT user_id FROM members WHERE workspace_id=? AND user_id=?", page.workspace_id, uid)))
          throw new HttpError(400, "Mitglied fehlt.");
      result[key] = personCell(f, ids);
    } else if (f.type === "aliases") result[key] = parseAliases(value);
    else if (f.type === "checklist")
      result[key] = z
        .array(z.object({ text: z.string().max(500), done: z.boolean() }))
        .max(100)
        .parse(value);
    else if (f.type === "files") {
      const urls = z
        .union([
          z.literal(""),
          fileRefSchema,
          z.array(fileRefSchema).max(MAX_CELL_FILES),
        ])
        .parse(value);
      const list = [...new Set(fileUrls(urls))];
      for (const url of list) {
        const fid = fileIdOf(url);
        if (
          fid &&
          !(await one("SELECT id FROM files WHERE id=? AND page_id=?", fid, page.id))
        )
          throw new HttpError(400, "Datei gehört nicht zu dieser Datenbank.");
      }
      result[key] = list;
    } else if (f.type === "relation") {
      const ids = z.array(z.string().uuid()).max(500).parse(value);
      if (f.parent && ids.length > 1)
        throw new HttpError(400, "Ein Eintrag hat höchstens einen übergeordneten Eintrag.");
      if (!f.relationPage && ids.length)
        throw new HttpError(400, "Relationsziel fehlt.");
      if (f.relationPage) {
        const target = await requirePage(user, f.relationPage);
        // Only records this person may read (modules/record-access/row-access.ts): a link
        // shows the linked record's title wherever the record is shown.
        const readable = await rowRoleResolver(user, target);
        const stored = before?.[key];
        const kept = new Set(Array.isArray(stored) ? stored : []);
        for (const rid of ids) {
          const row = await one<{ id: string; access: string; created_by: string | null }>(
            "SELECT id,access,created_by FROM rows WHERE id=? AND page_id=?",
            rid,
            f.relationPage,
          );
          if (!row || (!readable(row) && !kept.has(rid)))
            throw new HttpError(400, "Verknüpfter Eintrag fehlt.");
        }
      }
      result[key] = [...new Set(ids)];
    } else {
      const text = z.string().max(10000).parse(value);
      if (f.type === "select" && text && !f.options?.includes(text))
        throw new HttpError(400, "Unbekannte Auswahl.");
      if (f.type === "sprint" && text && !(await databaseSettings(page.id)).sprints?.some((s) => s.id === text))
        throw new HttpError(400, "Unbekannter Sprint.");
      if (f.type === "date" && text && !validDateValue(text))
        throw new HttpError(400, "Ungültiges Datum.");
      // A date property without time (#327): no new time; a stored value
      // with a time may keep, move or lose it.
      if (newTimeRefused(f, text, before?.[key]))
        throw new HttpError(400, NO_TIME_MESSAGE);
      result[key] = text;
    }
  }
  if (JSON.stringify(result).length > 200000)
    throw new HttpError(413, "Änderung zu groß.");
  // A required property keeps its value (#443) – on an existing record.
  if (before) assertRequiredKept(fields, result, before);
  return result;
}
// The values a filtered view asks a new record for (#828, modules/database-model/filter-cells.ts),
// each checked like a change by this person (validateCellPatch: write
// rights, options, members of the workspace, related records they may
// read); a value that does not pass is left out instead of refusing the
// record.
export async function validFilterCells(
  user: Identity,
  page: Page,
  fields: Field[],
  candidate: Row["cells"],
) {
  const out: Row["cells"] = {};
  for (const [key, value] of Object.entries(candidate).slice(0, 100))
    try {
      Object.assign(out, await validateCellPatch(user, page, fields, { [key]: value }));
    } catch (e) {
      // Not this person's to set: the record is made without it.
      if (!(e instanceof HttpError) && !(e instanceof z.ZodError)) throw e;
    }
  return out;
}
// Clearing a required property (#443, modules/database-model/field-required.ts) is refused; a
// value that was already empty may stay so. `before`: the stored cells.
export function assertRequiredKept(fields: Field[], patch: Row["cells"], before: Row["cells"]) {
  const cleared = clearedRequired(fields, patch, before);
  if (cleared) throw new HttpError(400, requiredMessage(cleared));
}
