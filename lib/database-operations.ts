import { PAGE_FILE } from "./page-file";
import { numberCell } from "./field-format";
import { ROWS_BULK_MAX } from "./bulk-limits";
import {
  fileIdOf,
  fileRefSchema,
  fileUrls,
  MAX_CELL_FILES,
} from "./file-cells";
import { maintainRowOrders } from "./row-order-server";
import { trashRow } from "./row-trash";
import { isMultiPerson, MAX_PEOPLE, ONE_PERSON_MESSAGE, personCell, personIds } from "./person-values";
import { dateOnly, isTimed, newTimeRefused, NO_TIME_MESSAGE, validDateValue } from "./date-values";
import { z } from "zod";
import { all, one, run, id, nowText } from "./db";
import { packVersion } from "./version-payload";
import { requirePage } from "./permissions";
import { rowGrants, rowRoleResolver } from "./row-access";
import { parentField } from "./subtasks";
import { HttpError } from "./auth";
import { assertFieldsWritable, ruledFields } from "./field-access";
import { mapRecordValues, recordValueHtml } from "./record-value-node";
import { replaceRowDocument } from "./row-documents";
import { relationPairs } from "./relation-sync";
import { parseAliases } from "./page-aliases";
import { colorOptions } from "./option-colors";
import { clearedRequired, requiredMessage } from "./field-required";
import type { Identity, Field, Page, Row } from "./types";
import { IMPORT_NEW_OPTIONS_LIMIT } from "./import-batches";
import { emptyImported, importedValueFits } from "./import-unread";
import { emptyLike } from "./empty-value";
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
  "button",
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
// Most new options one import may add to select properties (per call; the
// browser checks a whole file that goes in batches, lib/import-batches.ts).
export { IMPORT_NEW_OPTIONS_LIMIT };
const OPTIONS_MAX = 1000;
const fold = (v: string) => v.normalize("NFKC").trim().toLocaleLowerCase();

// Imported records (rows.import): values of select and multi-select
// properties that are not options yet become options, as typing a new value
// in a cell does; a value that differs from an option only in letter case
// takes the option's spelling. Changes `rows` in place and returns the
// updated properties and the names added per property (empty: nothing
// new). Tag-backed properties are left alone (they create tags, #79).
export function addImportedOptions(fields: Field[], rows: Record<string, unknown>[]) {
  const added = new Map<string, string[]>();
  const next = fields.map((f) => {
    if ((f.type !== "select" && f.type !== "multiselect") || isTagField(f)) return f;
    const options = [...(f.options || [])];
    const known = new Map(options.map((o) => [fold(o), o]));
    const take = (value: unknown) => {
      if (typeof value !== "string") return value;
      const name = value.trim();
      if (!name) return value;
      const hit = known.get(fold(name));
      if (hit) return hit;
      const short = name.slice(0, 100);
      known.set(fold(short), short);
      options.push(short);
      added.set(f.id, [...(added.get(f.id) || []), short]);
      return short;
    };
    for (const cells of rows) {
      if (!(f.id in cells)) continue;
      const value = cells[f.id];
      cells[f.id] = Array.isArray(value) ? [...new Set(value.map(take))] : take(value);
    }
    return added.has(f.id) ? { ...f, options } : f;
  });
  const total = [...added.values()].reduce((n, names) => n + names.length, 0);
  if (total > IMPORT_NEW_OPTIONS_LIMIT)
    throw new HttpError(
      400,
      `Der Import würde ${total} neue Auswahl-Optionen erstellen (höchstens ${IMPORT_NEW_OPTIONS_LIMIT}). Passt die Spalte zur Eigenschaft?`,
    );
  for (const f of next)
    if (added.has(f.id) && (f.options?.length || 0) > OPTIONS_MAX)
      throw new HttpError(400, `„${f.name}“ hätte mehr als ${OPTIONS_MAX} Optionen.`);
  // New options get the next colour in turn (#242).
  colorOptions(next.filter((f) => added.has(f.id)), fields);
  return { fields: next, added: fields.filter((f) => added.has(f.id)).map((f) => ({ id: f.id, name: f.name, options: added.get(f.id)! })) };
}

// New properties of an import (rows.import `newFields`, #779): the columns
// of a CSV or Excel sheet that no property took, as the mapping step
// (lib/import-mapping.ts) proposes them – a new id, a name no property has
// (letter case and spaces aside), and a type the import can fill. The
// caller checks that the person may change the database's properties.
// A ticket number property (#1087) may have a prefix; its column's values
// become the records' numbers (rows.import `ticketFloor`).
const NEW_FIELD_TYPES = ["text", "number", "date", "checkbox", "url", "id"] as const;
const newFieldsSchema = z
  .array(
    z
      .object({
        id: z.uuid(),
        name: z.string().trim().min(1).max(200),
        type: z.enum(NEW_FIELD_TYPES),
        prefix: z.string().regex(/^[A-Z][A-Z0-9]{0,9}$/).optional(),
      })
      .strict(),
  )
  .max(80);
const foldField = (name: string) => name.replace(/\s+/g, " ").trim().toLocaleLowerCase();
export function importNewFields(fields: Field[], input: unknown): Field[] {
  if (input === undefined || input === null) return [];
  const added = newFieldsSchema.parse(input);
  const ids = new Set(fields.map((f) => f.id));
  const names = new Set(fields.map((f) => foldField(f.name)));
  for (const f of added) {
    if (ids.has(f.id)) throw new HttpError(400, "Doppelte Eigenschaft oder Ansicht.");
    if (names.has(foldField(f.name))) throw new HttpError(400, `Die Eigenschaft „${f.name}“ gibt es schon.`);
    ids.add(f.id);
    names.add(foldField(f.name));
  }
  if (fields.length + added.length > 80) throw new HttpError(400, "Zu viele Eigenschaften.");
  if ([...fields, ...added].filter((f) => f.type === "id").length > 1) throw new HttpError(400, "Eine Datenbank hat höchstens eine ID-Eigenschaft.");
  return added.map((f) => ({
    id: f.id,
    name: f.name.replace(/\s+/g, " "),
    type: f.type,
    ...(f.type === "id" && f.prefix ? { prefix: f.prefix } : {}),
  }));
}

// Imported records (rows.import): numbers, checkboxes and dates must fit
// their property as in validateCellPatch; empty values may be null. Options
// missing from a select property are added first (addImportedOptions).
// Dates with a time for a property without time keep only their day (in
// `zone`, the importing person's time zone).
export function validateImportedCells(fields: Field[], cells: Record<string, unknown>, zone?: string, skip?: (field: Field, value: unknown) => void) {
  for (const f of fields) {
    const value = cells[f.id];
    if (value === undefined) continue;
    if (!importedValueFits(f, value)) {
      // Left out instead of refused (rows.import `skipUnreadable`).
      if (skip) {
        skip(f, value);
        cells[f.id] = emptyImported(f);
        continue;
      }
      const shown = typeof value === "string" ? value : JSON.stringify(value);
      throw new HttpError(400, `„${String(shown).slice(0, 80)}“ passt nicht in die Eigenschaft „${f.name}“.`);
    }
    // A date property without time (#327) takes the day of an imported
    // date with a time.
    if (f.type === "date" && f.noTime && isTimed(value)) cells[f.id] = dateOnly(value, zone);
    // People in the property's shape (#535): a list with "Mehrere
    // Personen", else the first one.
    if (f.type === "person" && value !== null) cells[f.id] = personCell(f, personIds(value));
  }
}
// Date properties without time (#327): a write that would add a time to
// one of them is refused; `before` are the stored cells (a value that
// already has a time may keep it).
export function assertNoNewTimes(fields: Field[], cells: Record<string, unknown>, before: Record<string, unknown> = {}) {
  for (const f of fields)
    // An object such as { start, end } is no date: it was kept as it came
    // and shown as "[object Object]".
    if (f.type === "date" && cells[f.id] !== null && typeof cells[f.id] === "object") throw new HttpError(400, `${f.name}: Ungültiges Datum.`);
  for (const f of fields)
    if (f.id in cells && newTimeRefused(f, cells[f.id], before[f.id]))
      throw new HttpError(400, `${f.name}: ${NO_TIME_MESSAGE}`);
}
// The dates of a new record: a text such as "2026-12-27", empty or none.
export function assertDates(fields: Field[], cells: Record<string, unknown>) {
  for (const f of fields)
    if (f.type === "date" && cells[f.id] !== undefined && cells[f.id] !== null && cells[f.id] !== "" && !validDateValue(cells[f.id]))
      throw new HttpError(400, `${f.name}: Ungültiges Datum.`);
}
// `before`: the record's cells as stored, when it exists – links to
// records hidden from this person that it already has may stay.
export async function validateCellPatch(
  user: Identity,
  page: Page,
  fields: Field[],
  input: unknown,
  before?: Record<string, unknown>,
) {
  const patch = z.record(z.string(), z.unknown()).parse(input),
    result: Record<string, unknown> = {};
  if (!Object.keys(patch).length)
    throw new HttpError(400, "Mindestens eine Eigenschaft wählen.");
  // Properties this person may not change (lib/field-access.ts).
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
  async function checkCell(key: string, value: unknown) {
    const f = fields.find((f) => f.id === key);
    if (!f) throw new HttpError(400, unknownProperty(key));
    if (isComputedField(f)) throw new HttpError(400, "Eigenschaft kann nicht bearbeitet werden.");
    if (f.type === "number") {
      let number: number | null;
      try {
        number = numberCell(f, value);
      } catch (e) {
        throw new HttpError(400, (e as Error).message);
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
          !(await one(`SELECT id FROM files WHERE id=? AND ${PAGE_FILE}`, fid, page.id, page.id))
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
        // Only records this person may read (lib/row-access.ts): a link
        // shows the linked record's title wherever the record is shown.
        const readable = await rowRoleResolver(user, target);
        const kept = new Set(Array.isArray(before?.[key]) ? (before[key] as unknown[]) : []);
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
  if (before) assertRequiredKept(await ruledFields(user, page, fields), result, before);
  return result;
}
// The values a filtered view asks a new record for (#828, lib/filter-cells.ts),
// each checked like a change by this person (validateCellPatch: write
// rights, options, members of the workspace, related records they may
// read); a value that does not pass is left out instead of refusing the
// record.
export async function validFilterCells(
  user: Identity,
  page: Page,
  fields: Field[],
  candidate: Record<string, unknown>,
) {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(candidate).slice(0, 100))
    try {
      Object.assign(out, await validateCellPatch(user, page, fields, { [key]: value }));
    } catch (e) {
      // Not this person's to set: the record is made without it.
      if (!(e instanceof HttpError) && !(e instanceof z.ZodError)) throw e;
    }
  return out;
}
// Clearing a required property (#443, lib/field-required.ts) is refused; a
// value that was already empty may stay so. `before`: the stored cells;
// `fields`: with the rules that count for the person (ruledFields).
export function assertRequiredKept(fields: Field[], patch: Record<string, unknown>, before: Record<string, unknown>) {
  const cleared = clearedRequired(fields, patch, before);
  if (cleared) throw new HttpError(400, requiredMessage(cleared));
}
// Automatic database version at the start of an editing session: the first
// edit after 10 quiet minutes keeps the previous state. Whether it kept one.
export async function autoDatabaseSnapshot(user: Identity, page: Page) {
  const recent = await one(
    `SELECT 1 WHERE EXISTS(SELECT 1 FROM snapshots WHERE page_id=? AND created_at>?)
       OR EXISTS(SELECT 1 FROM pages WHERE id=? AND updated_at>?)
       OR EXISTS(SELECT 1 FROM rows WHERE page_id=? AND updated_at>?)`,
    page.id, nowText(Date.now() - 600_000),
    page.id, nowText(Date.now() - 600_000),
    page.id, nowText(Date.now() - 600_000),
  );
  if (!recent) await databaseSnapshot(user, page);
  return !recent;
}
export async function databaseSnapshot(user: Identity, page: Page) {
  const json = await databaseVersionJson(page.id);
  // Stored compressed (schema 195, lib/version-payload.ts).
  const { html_gzip, html_bytes } = await packVersion(json);
  const snapshotId = id();
  await run(
    "INSERT INTO snapshots(id,page_id,html,html_gzip,html_bytes,title,created_by) VALUES(?,?,NULL,?,?,?,?)",
    snapshotId,
    page.id,
    html_gzip,
    html_bytes,
    page.title,
    user.id,
  );
  return snapshotId;
}
// The JSON of a version of the database. The records' cells are stored as
// JSON (always written with JSON.stringify) and go into it as they are:
// parsing and writing them again took about half the time of a version of
// 70,000 records.
export async function databaseVersionJson(pageId: string) {
  const db = await one<{ fields: string; views: string; record_layout: string }>(
    "SELECT fields,views,record_layout FROM databases WHERE page_id=?",
    pageId,
  );
  // Asked for a page that is no database (rows.linkCheck on a document).
  if (!db) throw new HttpError(404, "Datenbank nicht gefunden.");
  const rows: string[] = [];
  for (const r of await all<Row & { cells: string }>(
    "SELECT * FROM rows WHERE page_id=? ORDER BY position",
    pageId,
  )) {
    const { cells, ...rest } = r;
    const own = r.access && r.access !== "inherit" ? { grants: await rowGrants(r.id) } : {};
    const text = typeof cells === "string" && cells.startsWith("{") && cells.endsWith("}") ? cells : JSON.stringify(JSON.parse(cells));
    rows.push(`${JSON.stringify({ ...rest, ...own }).slice(0, -1)},"cells":${text}}`);
  }
  const head = JSON.stringify({
    database: {
      fields: JSON.parse(db.fields),
      views: JSON.parse(db.views),
      recordLayout: JSON.parse(db.record_layout || "{}"),
    },
    relationPairs: await relationPairs(pageId),
  });
  const tail = JSON.stringify({
    comments: await all("SELECT * FROM comments WHERE page_id=?", pageId),
    inlineThreads: await exportInlineComments(pageId),
    rowTemplates: (await all<{
      id: string;
      name: string;
      cells: string;
      html: string;
      is_default: number;
    }>(
      "SELECT id,name,cells,html,is_default FROM row_templates WHERE page_id=?",
      pageId,
    )).map((t) => ({ ...t, cells: JSON.parse(t.cells) })),
    formConfig: JSON.parse(
      String(
        (await one("SELECT config FROM forms WHERE page_id=?", pageId))?.config ||
          "{}",
      ),
    ),
    // The settings that name options, restored with them (#173).
    ...(await versionSettings(pageId)),
  });
  return `${head.slice(0, -1)},"rows":[${rows.join(",")}],${tail.slice(1)}`;
}
// With the versions after the change: an automation may have raised them
// once more.
async function withVersions(rows: { id: string; cells: Record<string, unknown> }[]) {
  const versions = new Map(
    (await all<{ id: string; version: number }>(`SELECT id,version FROM rows WHERE id IN (${rows.map(() => "?").join(",")})`, ...rows.map((r) => r.id))).map((r) => [r.id, Number(r.version)]),
  );
  return rows.map((r) => ({ id: r.id, version: versions.get(r.id)!, cells: r.cells }));
}
export async function bulkRows(
  user: Identity,
  pageId: string,
  input: Record<string, unknown>,
) {
  const page = await requirePage(user, pageId, true);
  if (page.locked) throw new HttpError(409, "Datenbank ist schreibgeschützt.");
  if (page.kind !== "database") throw new HttpError(400, "Keine Datenbank.");
  // Up to ROWS_BULK_MAX records in one go (#675), with a message that says so.
  if (Array.isArray(input.rows) && input.rows.length > ROWS_BULK_MAX)
    throw new HttpError(400, "Höchstens 500 Einträge auf einmal.");
  const operation = z
      .enum(["update", "duplicate", "delete"])
      .parse(input.operation),
    selected = z
      .array(
        z.object({ id: z.string().uuid(), version: z.number().int().min(1) }),
      )
      .min(1)
      .max(ROWS_BULK_MAX)
      .parse(input.rows);
  // "Als Untereintrag duplizieren" (#1939): each copy below its original.
  const below = operation === "duplicate" && z.boolean().optional().parse(input.asSubRecord) === true;
  if (new Set(selected.map((r) => r.id)).size !== selected.length)
    throw new HttpError(400, "Doppelte Einträge in der Auswahl.");
  const access = await rowRoleResolver(user, page);
  const source = await mapAsync(selected, async (selection) => {
    const row = await one<Row & { cells: string }>(
      "SELECT * FROM rows WHERE id=? AND page_id=?",
      selection.id,
      pageId,
    );
    const role = row && access(row);
    if (!row || !role) throw new HttpError(404, "Eintrag nicht gefunden.");
    if (operation !== "duplicate" && role === "viewer")
      throw new HttpError(
        403,
        "Mindestens ein ausgewählter Eintrag ist für dich schreibgeschützt.",
      );
    if (row.version !== selection.version)
      throw new HttpError(
        409,
        "Mindestens ein ausgewählter Eintrag wurde geändert. Bitte Auswahl erneuern.",
      );
    return row;
  });
  const db = (await one<{ fields: string }>(
      "SELECT fields FROM databases WHERE page_id=?",
      pageId,
    ))!,
    fields: Field[] = JSON.parse(db.fields);
  const parent = below ? parentField(fields) : undefined;
  if (below) {
    if (!parent) throw new HttpError(400, "Diese Datenbank hat keine Eigenschaft „Übergeordneter Eintrag“.");
    await assertFieldsWritable(user, page, fields, [parent.id]);
  }
  const patch =
    operation === "update"
      ? (await validateCellPatch(user, page, fields, input.cells))
      : null;
  // Several records at once: a version of the database to go back to. One
  // record – Delete and Duplicate in its menu – as row.update and row.delete
  // do it: a version per editing session, the record itself is in the trash.
  const snapshotId = source.length > 1 ? await databaseSnapshot(user, page) : void (await autoDatabaseSnapshot(user, page)),
    mapping = new Map(source.map((r) => [r.id, id()]));
  // Required properties (#443): none of the records loses its value.
  if (patch) {
    const ruled = await ruledFields(user, page, fields);
    for (const row of source) assertRequiredKept(ruled, patch, JSON.parse(row.cells));
  }
  // What the changed properties held, for "Rückgängig" (lib/undo.ts): the
  // browser does not have every record of a large database.
  const previous: { id: string; cells: Record<string, unknown> }[] = [];
  for (const row of source) {
    if (operation === "update") {
      const cells = { ...JSON.parse(row.cells), ...patch };
      if (JSON.stringify(cells).length > 200000)
        throw new HttpError(413, "Eintrag zu groß.");
      await run(
        "UPDATE rows SET cells=?,updated_at=?,updated_by=?,version=version+1 WHERE id=?",
        JSON.stringify(cells), nowText(),
        user.id,
        row.id,
      );
      const before = JSON.parse(row.cells);
      await rowChanged(user, page, row.id, before, cells, fields);
      previous.push({ id: row.id, cells: Object.fromEntries(Object.keys(patch!).map((f) => [f, before[f] ?? emptyLike(patch![f])])) });
    } else if (operation === "delete") {
      await trashRow(user, page, row.id);
    } else {
      const cells = JSON.parse(row.cells);
      for (const f of fields)
        if (f.type === "relation" && Array.isArray(cells[f.id]))
          cells[f.id] = cells[f.id].map(
            (rid: string) => mapping.get(rid) || rid,
          );
      if (parent) cells[parent.id] = [row.id];
      const rid = mapping.get(row.id)!;
      // "Dupliziert von …" in the copy's activity (#1091).
      await withRowActivity({ k: "duplicate", from: row.id }, () => run(
        "INSERT INTO rows(id,page_id,cells,position,created_by,updated_by,icon,cover,recurrence,access,repeat) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
        rid,
        pageId,
        JSON.stringify(cells),
        row.position + 0.5,
        user.id,
        user.id,
        row.icon || "",
        row.cover || "",
        row.recurrence || "",
        row.access || "inherit",
        row.repeat || "",
      ));
      // Copies keep the record permissions of their original.
      await run(
        "INSERT INTO row_grants(row_id,user_id,group_id,role) SELECT ?,user_id,group_id,role FROM row_grants WHERE row_id=?",
        rid,
        row.id,
      );
      const original = String(
        (await one("SELECT html FROM row_documents WHERE row_id=?", row.id))?.html ||
          row.content ||
          "",
      );
      // Its drawing blocks (#812) get ids of their own with a copy of the ink.
      const { html: rekeyed, ids } = rekeyInkBlocks(original, newDrawBlockId);
      // Its own values in the text (#2006) are the copy's; those of another
      // record duplicated along are that copy's, as relations are.
      const html = mapRecordValues(rekeyed, (ref) => {
        const copy = ref && mapping.get(ref.rowId);
        return copy ? recordValueHtml({ ...ref, pageId, rowId: copy }) : null;
      });
      await replaceRowDocument(rid, html, user.id);
      if (ids.size) await copyRecordInk({ page: pageId, row: row.id }, { page: pageId, row: rid }, ids, user.id);
    }
  }
  await run("UPDATE pages SET updated_at=? WHERE id=?", nowText(), pageId);
  if (operation !== "update")
    await maintainRowOrders(pageId, operation === "duplicate" ? mapping : undefined);
  return {
    count: source.length,
    ...(snapshotId ? { snapshotId } : {}),
    ...(operation === "duplicate" ? { ids: [...mapping.values()] } : {}),
    ...(operation === "update" ? { previous: await withVersions(previous) } : {}),
  };
}
import { exportInlineComments } from "./inline-comment-archive";
import { rowChanged } from "./automations";
import { databaseSettings } from "./database-settings";
import { versionSettings } from "./database-version-settings";
import { isTagField, tagCell } from "./tag-fields";
import { mapAsync } from "./each-async";
import { copyRecordInk, rekeyInkBlocks } from "./page-ink-store";
import { newDrawBlockId } from "./draw-block-node";
import { withRowActivity } from "./row-activity-context";
