// The values of a removed property leave the records with it. A property's
// read rule (modules/record-access/field-access.ts) is part of the property: once it is gone,
// a value left in rows.cells would be a cell of no property that nobody's
// rule hides – readers, the search and public links would see it. So
// database.update drops the removed properties' keys from the records,
// record templates, records in the trash and form drafts in the same
// transaction, after keeping the database as it was as a version (owners
// restore it, modules/databases/database-operations.ts databaseSnapshot). "Rückgängig"
// (modules/app-shell/undo.ts) brings the values back from that version
// (restoreRemovedValues). The data step removed-property-values
// (modules/api/data-steps.ts) drops what earlier versions left behind.
import { z } from "zod";
import { all, run, sql } from "@/modules/platform/db";
import { versionHtml } from "@/modules/document-model/version-payload";
import { storedObject } from "@/modules/shared/stored-object";
import type { Field } from "@/modules/shared/types";

type Cells = z.infer<typeof storedObject>;
const BATCH = 1000;

// Stored JSON text as the schema reads it; undefined when it is not JSON or
// does not fit.
function parsedJson<T>(text: string, schema: z.ZodType<T>): T | undefined {
  try {
    return schema.safeParse(JSON.parse(text)).data;
  } catch {
    return undefined;
  }
}
// A record's cells stored as JSON text; null when they are not an object.
const cellsOf = (text: string): Cells | null => parsedJson(text, storedObject) ?? null;
// Cells as a record in the trash or a version holds them: JSON text or the object.
const heldCells = z.union([z.string(), storedObject]);
// Deletes the keys `drop` names; whether one was there.
function dropKeys(cells: Cells, drop: (key: string) => boolean) {
  let changed = false;
  for (const key of Object.keys(cells))
    if (drop(key)) {
      delete cells[key];
      changed = true;
    }
  return changed;
}
// Records that may hold a value of these properties (a pre-filter on the
// stored JSON; the keys are checked after parsing). Ids JSON would escape
// read every record.
const PLAIN_ID = /^[A-Za-z0-9_-]+$/;
const prefiltered = (ids: string[]) => ids.length > 0 && ids.length <= 50 && ids.every((id) => PLAIN_ID.test(id));
const likeAny = (ids: string[]) => (prefiltered(ids) ? ` AND (${ids.map(() => "cells LIKE ?").join(" OR ")})` : "");
const likeParams = (ids: string[]) => (prefiltered(ids) ? ids.map((id) => `%"${id}":%`) : []);

// Whether a record of the database holds a value of one of these properties.
export async function holdsValues(pageId: string, ids: string[]) {
  if (!ids.length) return false;
  for (const r of await all<{ cells: string }>(`SELECT cells FROM rows WHERE page_id=?${likeAny(ids)}`, pageId, ...likeParams(ids))) {
    const cells = cellsOf(r.cells);
    if (cells && ids.some((id) => Object.hasOwn(cells, id))) return true;
  }
  return false;
}

// A record in the trash: its cells, the rest of it kept as stored.
const trashPayload = z.looseObject({ row: z.looseObject({ cells: heldCells }) });

// Drops the cells whose key `drop` names from a database's records, record
// templates, records in the trash and form drafts. `candidates`: the keys
// it drops, when known (only records that mention one are read).
// The records keep their version and "edited" time: nobody changed a
// value they could see.
export async function dropCells(pageId: string, drop: (key: string) => boolean, candidates?: string[]) {
  if (candidates && !candidates.length) return 0;
  const filter = candidates ? likeAny(candidates) : "",
    params = candidates ? likeParams(candidates) : [];
  let records = 0;
  for (const table of ["rows", "row_templates"] as const)
    for (const r of await all<{ id: string; cells: string }>(`SELECT id,cells FROM ${table} WHERE page_id=?${filter}`, pageId, ...params)) {
      const cells = cellsOf(r.cells);
      if (!cells || !dropKeys(cells, drop)) continue;
      await run(`UPDATE ${table} SET cells=? WHERE id=?`, JSON.stringify(cells), r.id);
      if (table === "rows") records++;
    }
  for (const d of await all<{ user_id: string; cells: string }>(`SELECT user_id,cells FROM form_drafts WHERE page_id=?${filter}`, pageId, ...params)) {
    const cells = cellsOf(d.cells);
    if (cells && dropKeys(cells, drop))
      await run("UPDATE form_drafts SET cells=? WHERE page_id=? AND user_id=?", JSON.stringify(cells), pageId, d.user_id);
  }
  for (const t of await all<{ id: string; payload: string }>("SELECT id,payload FROM row_trash WHERE page_id=?", pageId)) {
    const payload = parsedJson(t.payload, trashPayload);
    if (!payload) continue;
    const text = z.string().safeParse(payload.row.cells);
    const cells = text.success ? cellsOf(text.data) : storedObject.safeParse(payload.row.cells).data;
    if (!cells || !dropKeys(cells, drop)) continue;
    payload.row.cells = text.success ? JSON.stringify(cells) : cells;
    await run("UPDATE row_trash SET payload=? WHERE id=?", JSON.stringify(payload), t.id);
  }
  return records;
}

// What a property's values depend on to be read as before: its type, its
// rules and what it points to.
const readingOf = (f: { type?: z.JSONType | Field["type"]; access?: z.JSONType | Field["access"]; relationPage?: z.JSONType }) => JSON.stringify([f.type ?? null, f.access ?? null, f.relationPage ?? null]);
// A version of the database as restoreRemovedValues reads it: a property
// or record that does not parse is skipped, not the version.
const versionData = z.looseObject({
  database: z.looseObject({ fields: z.array(z.unknown()).optional() }).optional(),
  // Read apart: a version whose records do not parse still settles the
  // properties it defines, with no values.
  rows: z.unknown().optional(),
});
const versionField = z.looseObject({ id: z.string(), type: z.json().optional(), access: z.json().optional(), relationPage: z.json().optional() });
const versionRow = z.looseObject({ id: z.string(), cells: heldCells });

// A version as text; empty when its stored bytes do not unpack (the next
// version is read instead).
function storedVersionText(version: Parameters<typeof versionHtml>[0]) {
  try {
    return versionHtml(version);
  } catch {
    return "";
  }
}

// "Rückgängig" after removing properties (modules/app-shell/undo.ts): the properties of
// `after` that `before` does not have get their values back from the
// latest versions of the database that hold them – only where a property
// comes back as it was (type, read and write rules, related database) and
// only in records that have no value for it now.
export async function restoreRemovedValues(pageId: string, before: Field[], after: Field[]) {
  const had = new Set(before.map((f) => f.id));
  const pending = new Map(after.filter((f) => !had.has(f.id)).map((f) => [f.id, f]));
  if (!pending.size) return 0;
  let restored = 0;
  for (const version of await all<{ html: string | null; html_gzip: Uint8Array | null }>(
    "SELECT html,html_gzip FROM snapshots WHERE page_id=? ORDER BY created_at DESC,seq DESC LIMIT 5",
    pageId,
  )) {
    if (!pending.size) break;
    const data = parsedJson(storedVersionText(version), versionData);
    if (!data) continue;
    const fields = (data.database?.fields ?? []).flatMap((o) => versionField.safeParse(o).data ?? []);
    const found = [...pending.values()].filter((f) => {
      const old = fields.find((o) => o.id === f.id);
      return !!old && readingOf(old) === readingOf(f);
    });
    if (!found.length) continue;
    for (const f of found) pending.delete(f.id);
    const values = new Map<string, Cells>();
    for (const row of z.array(z.unknown()).safeParse(data.rows).data ?? []) {
      const r = versionRow.safeParse(row).data;
      if (!r) continue;
      const text = z.string().safeParse(r.cells);
      const cells = text.success ? cellsOf(text.data) : storedObject.safeParse(r.cells).data;
      if (!cells) continue;
      const kept: Cells = {};
      for (const f of found) if (Object.hasOwn(cells, f.id)) kept[f.id] = cells[f.id];
      if (Object.keys(kept).length) values.set(r.id, kept);
    }
    const ids = [...values.keys()];
    for (let i = 0; i < ids.length; i += BATCH)
      for (const r of await all<{ id: string; cells: string }>(
        `SELECT id,cells FROM rows WHERE page_id=? AND id IN ${sql.jsonValues()}`,
        pageId,
        JSON.stringify(ids.slice(i, i + BATCH)),
      )) {
        const cells = cellsOf(r.cells) ?? {};
        let changed = false;
        for (const [key, value] of Object.entries(values.get(r.id) || {}))
          if (!Object.hasOwn(cells, key)) {
            cells[key] = value;
            changed = true;
          }
        if (!changed) continue;
        await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify(cells), r.id);
        restored++;
      }
  }
  return restored;
}
