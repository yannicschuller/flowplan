// Re-importing a file by a key column (#1175, lib/import-keys.ts) on the
// server: rows.import with `match` updates the record whose key property
// has the row's key, and rows.import.match previews it for the keys of a
// whole file. The records are matched as the person sees them: records
// hidden from them do not count, read-only ones are skipped. A key that
// several records have, or that a call has more than once, matches nothing
// (its rows are skipped and counted), so nothing is guessed.
import { z } from "zod";
import { HttpError } from "./auth";
import { rowChanged } from "./automations";
import { withBatchFacts } from "./batch-facts";
import { all, nowText, run, sql } from "./db";
import { assertRequiredKept } from "./database-operations";
import { ruledFields } from "./field-access";
import { importKey, isKeyField, type ImportSummary, type MatchAnswer } from "./import-keys";
import { rowRoleResolver } from "./row-access";
import { withRowActivity } from "./row-activity-context";
import { tagCells } from "./tag-fields";
import type { Field, Identity, Page } from "./types";

export const importMatchInput = z.object({
  fieldId: z.string().min(1).max(100),
  // Rows without a match become new records (the default) or are skipped.
  addMissing: z.boolean().optional(),
});
export type ImportMatch = z.infer<typeof importMatchInput>;

// The key property: one the import may fill and compare by.
export function keyField(fields: readonly Field[], fieldId: string) {
  const field = fields.find((f) => f.id === fieldId);
  if (!field || !isKeyField(field))
    throw new HttpError(400, "Die Schlüsselspalte muss eine Text-, Zahl-, Datums-, Auswahl-, URL-, E-Mail- oder Telefon-Eigenschaft sein.");
  return field;
}

type Candidate = { id: string; writable: boolean };
// The database's records by key, as the person sees them (one query of the
// key's values, not of every record's cells).
async function recordsByKey(user: Identity, page: Page, fields: Field[], field: Field) {
  const resolve = await rowRoleResolver(user, page);
  const rows = await all<{ id: string; access: string; created_by: string | null; k: unknown }>(
    `SELECT id,access,created_by,${sql.jsonKey("cells")} AS k FROM rows WHERE page_id=?`,
    field.id,
    page.id,
  );
  const byKey = new Map<string, Candidate[]>();
  for (const row of rows) {
    const role = resolve(row);
    if (!role) continue;
    const key = importKey(row.k, field, fields);
    if (!key) continue;
    const list = byKey.get(key);
    const candidate = { id: row.id, writable: role !== "viewer" };
    if (list) list.push(candidate);
    else byKey.set(key, [candidate]);
  }
  return byKey;
}

// rows.import.match: what the file's keys would do. `keys` as the app
// reads them (importKey); a key given twice counts once.
export async function previewImportMatch(user: Identity, page: Page, fields: Field[], fieldId: string, keys: readonly (string | number)[]): Promise<MatchAnswer> {
  const field = keyField(fields, fieldId);
  const byKey = await recordsByKey(user, page, fields, field);
  const answer: MatchAnswer = { matched: 0, readOnly: 0, ambiguous: 0, missing: 0, ambiguousKeys: [] };
  for (const key of new Set(keys.map((k) => importKey(k)).filter(Boolean))) {
    const found = byKey.get(key);
    if (!found) answer.missing++;
    else if (found.length > 1) {
      answer.ambiguous++;
      if (answer.ambiguousKeys.length < 10) answer.ambiguousKeys.push(key);
    } else if (found[0].writable) answer.matched++;
    else answer.readOnly++;
  }
  return answer;
}

// Which record each row of a call updates: `update` (the record's id),
// `add`, or skipped with its reason.
export type RowPlan = { kind: "update"; id: string } | { kind: "add" } | { kind: "skip"; reason: keyof ImportSummary["skipped"] };
export async function planImportMatch(user: Identity, page: Page, fields: Field[], match: ImportMatch, rows: readonly Record<string, unknown>[]): Promise<RowPlan[]> {
  const field = keyField(fields, match.fieldId);
  const byKey = await recordsByKey(user, page, fields, field);
  const keys = rows.map((cells) => importKey(cells[field.id], field, fields));
  const count = new Map<string, number>();
  for (const key of keys) if (key) count.set(key, (count.get(key) ?? 0) + 1);
  return keys.map((key): RowPlan => {
    if (!key) return { kind: "skip", reason: "noKey" };
    if (count.get(key)! > 1) return { kind: "skip", reason: "duplicateInFile" };
    const found = byKey.get(key);
    if (!found) return match.addMissing === false ? { kind: "skip", reason: "notAdded" } : { kind: "add" };
    if (found.length > 1) return { kind: "skip", reason: "duplicateInDatabase" };
    return found[0].writable ? { kind: "update", id: found[0].id } : { kind: "skip", reason: "readOnly" };
  });
}

// The updates of one call: the row's cells over the record's (the cells a
// row has are written – an empty value clears, a property without a cell
// keeps its value), with the checks of an edit – tags, required properties,
// size – and the record's rules and workflows when something changed. One
// "imported" entry per changed record in its activity. Returns how many
// changed and how many were already so, and which records changed (the
// per-row report of rows.import, #1263).
// The key itself is not written: it matched, the record keeps its spelling.
export async function applyImportUpdates(user: Identity, page: Page, fields: Field[], keyId: string, updates: readonly { id: string; cells: Record<string, unknown> }[]) {
  return await withBatchFacts(() => updateRecords(user, page, fields, keyId, updates));
}
async function updateRecords(user: Identity, page: Page, fields: Field[], keyId: string, updates: readonly { id: string; cells: Record<string, unknown> }[]) {
  let updated = 0,
    unchanged = 0;
  const changed = new Set<string>();
  const stored = new Map<string, string>();
  const ruled = await ruledFields(user, page, fields);
  for (let i = 0; i < updates.length; i += 500) {
    const ids = updates.slice(i, i + 500).map((u) => u.id);
    for (const row of await all<{ id: string; cells: string }>(`SELECT id,cells FROM rows WHERE page_id=? AND id IN ${sql.jsonValues()}`, page.id, JSON.stringify(ids)))
      stored.set(row.id, row.cells);
  }
  for (const update of updates) {
    const raw = stored.get(update.id);
    if (raw === undefined) continue;
    const before = JSON.parse(raw) as Record<string, unknown>;
    const { [keyId]: _key, ...given } = update.cells;
    void _key;
    const patch = await tagCells(user, page, fields, given, false);
    assertRequiredKept(ruled, patch, before);
    const after = { ...before, ...patch };
    if (JSON.stringify(after) === raw || Object.keys(patch).every((k) => JSON.stringify(patch[k]) === JSON.stringify(before[k]))) {
      unchanged++;
      continue;
    }
    const text = JSON.stringify(after);
    if (text.length > 200000) throw new HttpError(413, "Datensatz zu groß.");
    await withRowActivity({ k: "import" }, () =>
      run("UPDATE rows SET cells=?,updated_at=?,updated_by=?,version=version+1 WHERE id=? AND page_id=?", text, nowText(), user.id, update.id, page.id),
    );
    await rowChanged(user, page, update.id, before, after, fields);
    changed.add(update.id);
    updated++;
  }
  return { updated, unchanged, changed };
}
