// The values of a removed property leave the records with it. A property's
// read rule (lib/field-access.ts) is part of the property: once it is gone,
// a value left in rows.cells would be a cell of no property that nobody's
// rule hides – readers, the search and public links would see it. So
// database.update drops the removed properties' keys from the records,
// record templates, records in the trash and form drafts in the same
// transaction, after keeping the database as it was as a version (owners
// restore it, lib/database-operations.ts databaseSnapshot). "Rückgängig"
// (lib/undo.ts) brings the values back from that version
// (restoreRemovedValues). The data step removed-property-values
// (lib/data-steps.ts) drops what earlier versions left behind.
import { all, run, sql } from "./db";
import { versionHtml } from "./version-payload";
import { reconnectPairs } from "./relation-sync";
import type { Field, Identity } from "./types";

type Cells = Record<string, unknown>;
const BATCH = 1000;

const cellsOf = (raw: unknown): Cells | null => {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Cells) : null;
};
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
    let payload: { row?: { cells?: unknown } };
    try {
      payload = JSON.parse(t.payload);
    } catch {
      continue;
    }
    const raw = payload?.row?.cells;
    const cells = cellsOf(raw);
    if (!cells || !dropKeys(cells, drop)) continue;
    payload.row!.cells = typeof raw === "string" ? JSON.stringify(cells) : cells;
    await run("UPDATE row_trash SET payload=? WHERE id=?", JSON.stringify(payload), t.id);
  }
  return records;
}

// What a property's values depend on to be read as before: its type, its
// rules and what it points to.
const shape = (f: Partial<Field>) => JSON.stringify([f.type ?? null, f.access ?? null, f.relationPage ?? null]);

// "Rückgängig" after removing properties (lib/undo.ts): the properties of
// `after` that `before` does not have get their values back from the
// latest versions of the database that hold them – only where a property
// comes back as it was (type, read and write rules, related database) and
// only in records that have no value for it now.
export async function restoreRemovedValues(pageId: string, before: Field[], after: Field[], user: Identity) {
  const had = new Set(before.map((f) => f.id));
  const pending = new Map(after.filter((f) => !had.has(f.id)).map((f) => [f.id, f]));
  if (!pending.size) return 0;
  let restored = 0;
  const pairs: { saved: unknown; fields: Set<string> }[] = [];
  for (const version of await all<{ html: string | null; html_gzip: Uint8Array | null }>(
    "SELECT html,html_gzip FROM snapshots WHERE page_id=? ORDER BY created_at DESC,seq DESC LIMIT 5",
    pageId,
  )) {
    if (!pending.size) break;
    let data: { database?: { fields?: Partial<Field>[] }; rows?: { id?: unknown; cells?: unknown }[]; relationPairs?: unknown };
    try {
      data = JSON.parse(versionHtml(version));
    } catch {
      continue;
    }
    const fields = Array.isArray(data?.database?.fields) ? data.database.fields : [];
    const found = [...pending.values()].filter((f) => {
      const old = fields.find((o) => o?.id === f.id);
      return !!old && shape(old) === shape(f);
    });
    if (!found.length) continue;
    for (const f of found) pending.delete(f.id);
    pairs.push({ saved: data.relationPairs, fields: new Set(found.map((f) => f.id)) });
    const values = new Map<string, Cells>();
    for (const r of Array.isArray(data.rows) ? data.rows : []) {
      const cells = cellsOf(r?.cells);
      if (!cells || typeof r.id !== "string") continue;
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
  // Two-way relations follow each other again.
  for (const { saved, fields } of pairs) await reconnectPairs(user, pageId, saved, fields);
  return restored;
}
