// Property values an API token sends for new or imported records (#1563):
// checked like every edit (validateCellPatch) instead of being stored as
// they are – an unknown property, a value that does not fit or a computed
// property refuses the call with 400 and names the property. row.update and
// rows.bulk always check.
//
// Only for API tokens. The app itself also sends what it knew when a change
// was made – a property deleted or an option removed since then, a record
// made offline on an older version. Refusing that would lose the record or
// hold up its queue, so signed-in people's row.create and rows.import keep
// taking it.
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { all } from "@/modules/platform/db";
import { isComputedField, unknownProperty, validateCellPatch } from "./cell-patch";
import { assertFieldsWritable } from "@/modules/record-access/field-access";
import { aliasList } from "@/modules/shared/aliases";
import { personIds } from "@/modules/database-model/person-values";
import { isTagField } from "@/modules/shared/tag-field";
import { isCellNumber, isCellText } from "@/modules/database-model/empty-value";
import type { CommandRunner } from "@/modules/platform/command-runner";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";

type CellValue = Row["cells"][string];
type CommandBody = Parameters<CommandRunner>[1];
const LISTS = ["multiselect", "relation", "files"];
const PLAIN = ["text", "url", "email", "phone", "select"];
const empty = (value: CellValue) => value === undefined || value === null || value === "";

// What scripts and AI clients write differently but unmistakably: one value
// for a list, a number typed as text. Shared with the MCP tools.
export function looseCellValue(f: Field, value: CellValue): CellValue {
  if (f.type === "aliases" && isCellText(value)) return aliasList(value);
  if (LISTS.includes(f.type) && isCellText(value)) return value ? [value] : [];
  if (f.type === "number" && isCellText(value) && value.trim() && !Number.isNaN(Number(value))) return Number(value);
  if (PLAIN.includes(f.type) && isCellNumber(value)) return String(value);
  return value;
}

function knownField(fields: Field[], key: string) {
  const f = fields.find((f) => f.id === key);
  if (!f) throw new HttpError(400, unknownProperty(key));
  return f;
}

// The cells of one new record (row.create). Empty values stay as they are:
// they get the property's default.
export async function checkedNewCells(user: Identity, page: Page, fields: Field[], cells: Row["cells"]) {
  await assertFieldsWritable(user, page, fields, Object.keys(cells));
  const out = { ...cells };
  const patch: Row["cells"] = {};
  for (const [key, value] of Object.entries(cells)) {
    const f = knownField(fields, key);
    if (isComputedField(f) || !empty(value)) patch[key] = looseCellValue(f, value);
  }
  if (Object.keys(patch).length) Object.assign(out, await validateCellPatch(user, page, fields, patch));
  return out;
}

// The rows of rows.import, changed in place. The import's own rules stay:
// numbers, checkboxes and dates are checked by validateImportedCells, new
// options and tags are added, ticket numbers read, and `matched` relations
// hold values of another property (relationMatch).
export async function checkImportedRows(user: Identity, page: Page, fields: Field[], rows: Row["cells"][], matched: ReadonlySet<string>) {
  await assertFieldsWritable(user, page, fields, new Set(rows.flatMap((cells) => Object.keys(cells))));
  const refused = (f: Field) => new HttpError(400, `${f.name}: Ungültiger Wert.`);
  const people = new Map<Field, Set<string>>();
  const links = new Map<Field, Set<string>>();
  const collect = (map: Map<Field, Set<string>>, f: Field, ids: CellValue[]) => {
    const set = map.get(f) ?? new Set<string>();
    map.set(f, set);
    for (const id of ids) {
      if (!isCellText(id)) throw refused(f);
      set.add(id);
    }
  };
  for (const cells of rows)
    for (const [key, raw] of Object.entries(cells)) {
      const f = knownField(fields, key);
      if (f.type === "id" || matched.has(key)) continue;
      if (isComputedField(f)) throw new HttpError(400, `${f.name}: Eigenschaft kann nicht bearbeitet werden.`);
      if (["number", "checkbox", "date"].includes(f.type) || isTagField(f) || empty(raw)) continue;
      const value = (cells[key] = looseCellValue(f, raw));
      if (f.type === "select") {
        if (!isCellText(value)) throw refused(f);
      } else if (f.type === "multiselect") {
        if (!z.array(z.string()).max(100).safeParse(value).success) throw refused(f);
      } else if (f.type === "person") {
        if (!isCellText(value) && !Array.isArray(value)) throw refused(f);
        collect(people, f, Array.isArray(value) ? value : personIds(value));
      } else if (f.type === "relation") {
        if (!Array.isArray(value)) throw refused(f);
        if (f.parent && value.length > 1) throw new HttpError(400, `${f.name}: Ein Eintrag hat höchstens einen übergeordneten Eintrag.`);
        collect(links, f, value);
      } else cells[key] = (await validateCellPatch(user, page, fields, { [key]: value }))[key];
    }
  // People and linked records of all rows at once.
  if (people.size) {
    const members = new Set((await all<{ user_id: string }>("SELECT user_id FROM members WHERE workspace_id=?", page.workspace_id)).map((m) => m.user_id));
    for (const [f, ids] of people) for (const id of ids) if (id && !members.has(id)) throw new HttpError(400, `${f.name}: Mitglied fehlt.`);
  }
  for (const [f, set] of links) {
    const ids = [...set];
    for (let i = 0; i < ids.length; i += 500) await validateCellPatch(user, page, [{ ...f, parent: undefined }], { [f.id]: ids.slice(i, i + 500) });
  }
}
export const relationMatchKeys = (value: CommandBody[string]) => new Set(z.util.isObject(value) || Array.isArray(value) ? Object.keys(value) : []);

// row.create and rows.import of an API token in an embedded view
// (modules/databases/linked-databases.ts), which runs them inside its own transaction.
export async function checkedMutation(user: Identity, page: Page, fields: Field[], mutation: CommandBody) {
  if (!user.apiScope) return mutation;
  if (mutation.action === "row.create" && mutation.cells)
    return { ...mutation, cells: await checkedNewCells(user, page, fields, z.record(z.string(), z.unknown()).parse(mutation.cells)) };
  if (mutation.action === "rows.import")
    await checkImportedRows(user, page, fields, z.array(z.record(z.string(), z.unknown())).max(5000).parse(mutation.rows), relationMatchKeys(mutation.relationMatch));
  return mutation;
}
