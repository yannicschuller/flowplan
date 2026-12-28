import { isCellText } from "@/modules/database-model/empty-value";
import { numberCell } from "@/modules/database-model/field-format";
import { ROWS_BULK_MAX } from "@/modules/shared/bulk-limits";
import { personCell, personIds } from "@/modules/database-model/person-values";
import { dateOnly, isTimed, validDateValue } from "@/modules/shared/date-values";
import { z } from "zod";
import { createHash } from "node:crypto";
import { one, run, id, nowText, sql } from "@/modules/platform/db";
import { requirePage } from "@/modules/workspaces/permissions";
import { rowRoleResolver } from "@/modules/record-access/row-access";
import { HttpError } from "@/modules/platform/http-error";
import { replaceRowDocument } from "@/modules/document-model/row-document";
import { colorOptions } from "@/modules/database-model/option-colors";
import type { CommandRunner } from "@/modules/platform/command-runner";
import type { Identity, Field, Row } from "@/modules/shared/types";
import { IMPORT_NEW_OPTIONS_LIMIT } from "./import-batches";
import { maintainRowOrders } from "./row-order-maintain";
import { trashRow } from "./row-trash";
import { assertRequiredKept, validateCellPatch } from "./cell-patch";
export { TITLE_BLOCKED_TYPES, assertDates, assertEditableTitle, assertNoNewTimes, assertRequiredKept, validFilterCells, validateCellPatch } from "./cell-patch";
// Most new options one import may add to select properties (per call; the
// browser checks a whole file that goes in batches, modules/databases/import-batches.ts).
export { IMPORT_NEW_OPTIONS_LIMIT };
const OPTIONS_MAX = 1000;
const fold = (v: string) => v.normalize("NFKC").trim().toLocaleLowerCase();

// Imported records (rows.import): values of select and multi-select
// properties that are not options yet become options, as typing a new value
// in a cell does; a value that differs from an option only in letter case
// takes the option's spelling. Changes `rows` in place and returns the
// updated properties and the names added per property (empty: nothing
// new). Tag-backed properties are left alone (they create tags, #79).
export function addImportedOptions(fields: Field[], rows: Row["cells"][]) {
  const added = new Map<string, string[]>();
  const next = fields.map((f) => {
    if ((f.type !== "select" && f.type !== "multiselect") || isTagField(f)) return f;
    const options = [...(f.options || [])];
    const known = new Map(options.map((o) => [fold(o), o]));
    const take = (value: Row["cells"][string]) => {
      if (!isCellText(value)) return value;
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
// (modules/databases/import-mapping.ts) proposes them – a new id, a name no property has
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
export function importNewFields(fields: Field[], input: Parameters<typeof newFieldsSchema.parse>[0]): Field[] {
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
    ...(f.type === "id" && !!f.prefix && { prefix: f.prefix }),
  }));
}

// Imported records (rows.import): numbers, checkboxes and dates must fit
// their property as in validateCellPatch; empty values may be null. Options
// missing from a select property are added first (addImportedOptions).
// Dates with a time for a property without time keep only their day (in
// `zone`, the importing person's time zone).
export function validateImportedCells(fields: Field[], cells: Row["cells"], zone?: string) {
  for (const f of fields) {
    const value = cells[f.id];
    if (value === undefined) continue;
    const fits =
      f.type === "number"
        ? value === null || (() => {
            try {
              numberCell(f, value);
              return true;
            } catch {
              return false;
            }
          })()
        : f.type === "checkbox"
          ? value === true || value === false
          : f.type === "date"
            ? value === null || value === "" || validDateValue(value)
            : true;
    if (!fits) {
      const shown = isCellText(value) ? value : JSON.stringify(value);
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
export async function bulkRows(
  user: Identity,
  pageId: string,
  input: Parameters<CommandRunner>[1],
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
        z.object({
          id: z.string().uuid(),
          version: z.number().int().min(1),
          // The document's fingerprint a duplicate answered with: the undo
          // of that duplicate deletes a copy only while its text is unchanged
          // (writing the text does not raise the version).
          document: z.string().max(64).optional(),
        }),
      )
      .min(1)
      .max(ROWS_BULK_MAX)
      .parse(input.rows);
  if (new Set(selected.map((r) => r.id)).size !== selected.length)
    throw new HttpError(400, "Doppelte Einträge in der Auswahl.");
  const access = await rowRoleResolver(user, page);
  const source = await mapAsync(selected, async (selection) => {
    // The undo of a duplicate (a delete with the text's fingerprint) locks
    // the record's text, then the record, until the commit: a text or cell
    // edit committed meanwhile is either seen by the check (409) or waits
    // until the record is in the trash, never lost from its payload. The
    // order is that of syncRowDocument (text, then record).
    const guarded = operation === "delete" && selection.document !== undefined;
    const text = guarded ? await one<{ html: string }>(`SELECT html FROM row_documents WHERE row_id=?${sql.forUpdate()}`, selection.id) : null;
    const row = await one<Row & { cells: string }>(
      `SELECT * FROM rows WHERE id=? AND page_id=?${guarded ? sql.forUpdate() : ""}`,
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
    if (
      row.version !== selection.version ||
      (guarded && fingerprint(text?.html ?? row.content ?? "") !== selection.document)
    )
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
  const patch =
    operation === "update"
      ? (await validateCellPatch(user, page, fields, input.cells))
      : null;
  const snapshotId = await databaseSnapshot(user, page),
    mapping = new Map(source.map((r) => [r.id, id()]));
  // Required properties (#443): none of the records loses its value.
  if (patch) for (const row of source) assertRequiredKept(fields, patch, JSON.parse(row.cells));
  for (const row of source) {
    if (operation === "update") {
      const cells = { ...JSON.parse(row.cells), ...patch };
      if (JSON.stringify(cells).length > 200000)
        throw new HttpError(413, "Datensatz zu groß.");
      const written = await run(
        "UPDATE rows SET cells=?,updated_at=?,updated_by=?,version=version+1 WHERE id=?",
        JSON.stringify(cells), nowText(),
        user.id,
        row.id,
      );
      // Deleted while this waited for the record (PostgreSQL, e.g. the undo
      // of a duplicate holding it): the whole batch is refused, not answered
      // as saved.
      if (!written.changes) throw new HttpError(404, "Datensatz fehlt.");
      await rowChanged(user, page, row.id, JSON.parse(row.cells), cells, fields);
    } else if (operation === "delete") {
      await trashRow(user, page, row.id);
    } else {
      const cells = JSON.parse(row.cells);
      for (const f of fields)
        if (f.type === "relation" && Array.isArray(cells[f.id]))
          cells[f.id] = cells[f.id].map(
            (rid: string) => mapping.get(rid) || rid,
          );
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
      const { html, ids } = rekeyInkBlocks(original, newDrawBlockId);
      await replaceRowDocument(rid, html, user.id);
      if (ids.size) await copyRecordInk({ page: pageId, row: row.id }, { page: pageId, row: rid }, ids, user.id);
    }
  }
  await run("UPDATE pages SET updated_at=? WHERE id=?", nowText(), pageId);
  if (operation !== "update")
    await maintainRowOrders(pageId, operation === "duplicate" ? mapping : undefined);
  const copies =
    operation === "duplicate"
      ? await mapAsync([...mapping.values()], async (rid) => ({ id: rid, document: await documentFingerprint({ id: rid, content: "" }) }))
      : [];
  return {
    count: source.length,
    snapshotId,
    ...(operation === "duplicate" && { ids: copies.map((copy) => copy.id), copies }),
  };
}
// The record's text as stored (its document, else the older column), hashed.
async function documentFingerprint(row: { id: string; content?: string | null }) {
  return fingerprint(String((await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", row.id))?.html ?? row.content ?? ""));
}
const fingerprint = (html: string) => createHash("sha256").update(html).digest("hex").slice(0, 32);
import { rowChanged } from "./record-hooks";
import { autoDatabaseSnapshot, databaseSnapshot, databaseVersionJson } from "./database-snapshot";

export { autoDatabaseSnapshot, databaseSnapshot, databaseVersionJson };
import { isTagField } from "./tag-fields";
import { mapAsync } from "@/modules/shared/each-async";
import { copyRecordInk, rekeyInkBlocks } from "@/modules/document-model/page-ink-surfaces";
import { newDrawBlockId } from "@/modules/document-model/draw-block-node";
import { withRowActivity } from "@/modules/platform/row-activity-context";
