// The search of a database's records (#1170, #1171): an index of the text
// of every cell, so a search in 65,000 records reads the records that
// contain the text instead of computing and reading all of them.
//
// What the view's search finds is defined by queryRows() (modules/database-model/database.ts):
// the text of each computed cell, lower case, the names of the people,
// related records and sprints it shows, and the record's text. This module
// answers the same question for modules/databases/database-query.ts:
//
//   - cell_search holds, per record, the text of each cell as the search
//     reads it (lower case; formatted text as plain text; created and
//     edited, their people and the ticket number from the record's
//     columns; formulas computed) and the property each belongs to. A cell
//     of no property is there under its key, as the search reads it too.
//     The trigram index finds the records whose text contains the query;
//     which cells contain it – of the properties the reader may search –
//     is then checked here. Encrypted databases are never indexed (their
//     records reach the server as ciphertext).
//   - Formulas are kept computed when their value depends on the record
//     alone: no now() or today(), no rollup or subtask progress, no
//     property computed with a reference prop() can't name. Rollups,
//     progress and such formulas are computed per search (as before) –
//     "In Suche einbeziehen" off leaves them out.
//   - Names (people, related records, sprints) depend on other data: they
//     are looked up per search – only when one of the names contains the
//     text – from the property's cells.
//   - The record's text (its preview) comes from row_previews per search,
//     only of records that have one.
//   - Who sees what is decided as before: the caller's properties (hidden
//     ones are left out here) and the records' permissions (modules/databases/database-
//     query.ts applies them to what this finds).
//
// Current: a database's state entry (row_id '') holds the change counter
// of its records (row_seq, modules/databases/row-delta.ts) the entries are current to and
// a key per property (what its text depends on: type, formatted, prefix,
// formula and the keys of what it reads). Before a search the records
// changed since (row_changes) are written anew – all of them when a key
// changed; the first search of a database builds its entries (the search
// worker builds those of large databases ahead, keepCellSearch()).
import { z } from "zod";
import { all, inTransaction, one, run, sql, transaction } from "@/modules/platform/db";
import { cellLabels, computedCells, type QueryLabels } from "@/modules/database-model/database";
import { cellText } from "@/modules/shared/cell-text";
import { isFormattedText, toPlain } from "@/modules/shared/inline-markdown";
import { formulaReferences, hasClockFormulas } from "@/modules/shared/formula";
import { ticketId } from "@/modules/database-model/ticket-ids";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { recordPreviews } from "./record-previews";
import { readerThread } from "@/modules/platform/db-driver/context";
import { removeCellSearch } from "@/modules/platform/search-store";
import { storedFieldsSchema } from "@/modules/shared/stored-fields";
import { anyNumber, storedObject } from "@/modules/shared/stored-object";
import { parsedJson } from "@/modules/shared/json-value";
import type { Field, Page, Row } from "@/modules/shared/types";

type Related = { related: Record<string, Row[]>; relatedSchemas: Record<string, Field[]> };
// Per property what its text depends on; null: not kept (computed per search).
export type FieldKeys = Record<string, string | null>;
const storedState = z.object({ seq: z.number(), fields: z.record(z.string(), z.string().nullable()) });
type State = z.infer<typeof storedState>;
const stateSeq = z.object({ seq: parsedJson.optional() });

// Records read and written at a time while building.
const BATCH = 1000;
// Entries per INSERT statement.
const INSERT_ROWS = 200;
// The search worker builds the entries of databases with at least this many
// records ahead of their first search.
export const CELL_SEARCH_AHEAD_ROWS = 2000;
// Properties whose value comes from other records.
const FROM_OTHERS = new Set<Field["type"]>(["rollup", "progress"]);
const SAFE_ID = /^[A-Za-z0-9_-]{1,200}$/;
const sqlite = () => sql.name === "sqlite";

// ---- What a property's text depends on ----

// The key of each property's text, given the properties as the caller has
// them: the same key at writing and at searching means the same text.
export function fieldKeys(fields: Field[]) {
  const out: FieldKeys = {};
  const byId = new Map(fields.map((f) => [f.id, f]));
  // computedCells() names the properties by name, then by id (the later wins).
  const named = new Map<string, Field>();
  for (const f of fields) named.set(f.name, f);
  for (const f of fields) named.set(f.id, f);
  const keyOf = (field: Field, trail: Set<string>): string | null => {
    if (Object.hasOwn(out, field.id)) return out[field.id];
    if (trail.has(field.id)) return null;
    let key: string | null;
    if (FROM_OTHERS.has(field.type)) key = null;
    else if (field.type === "formula") {
      const source = field.formula || "";
      const refs = formulaReferences(source);
      if (!refs) key = JSON.stringify(["formula", source]);
      else if (refs.dynamic || hasClockFormulas([field])) key = null;
      else {
        const next = new Set(trail).add(field.id);
        const read: [string, string][] = [...new Set(refs.names)].sort().map((name) => {
          const target = named.get(name);
          return [name, target ? `${target.id}:${keyOf(target, next)}` : "missing"];
        });
        key = read.some(([, k]) => k !== "missing" && k.endsWith(":null")) ? null : JSON.stringify(["formula", source, read]);
      }
    } else if (field.type === "id") key = JSON.stringify(["id", field.prefix || ""]);
    else if (field.type === "text") key = JSON.stringify(["text", isFormattedText(field, fields)]);
    else key = JSON.stringify([field.type]);
    if (!trail.size) out[field.id] = key;
    return key;
  };
  for (const f of byId.values()) out[f.id] = keyOf(f, new Set());
  return out;
}
// The entries of one record: [field_id, text] for every cell with a text.
type StoredRow = Pick<Row, "id" | "page_id" | "number" | "created_at" | "updated_at" | "created_by" | "updated_by"> & { cells: string };
// A record's stored cells; anything but an object reads as no cells.
const cellsObject = storedObject.catch({});
function storedCells(text: string) {
  try {
    return cellsObject.parse(JSON.parse(text || "{}"));
  } catch {
    return cellsObject.parse(null);
  }
}
// The value of a property that is one of the record's columns, or null when it is none.
function columnOf(row: StoredRow, type: Field["type"]) {
  switch (type) {
    case "created_at":
    case "updated_at":
    case "created_by":
    case "updated_by":
      return { value: row[type] };
    default:
      return null;
  }
}
// A cell's text; a number that is not finite reads as #ERROR.
function searchText<T>(value: T) {
  const number = anyNumber.safeParse(value);
  return cellText(number.success && !Number.isFinite(number.data) ? "#ERROR" : value);
}
function rowEntries(row: StoredRow, fields: Field[], keys: FieldKeys): [string, string][] {
  const cells = storedCells(row.cells);
  const out: [string, string][] = [];
  const add = (id: string, text: string) => {
    if (text) out.push([id, text.toLowerCase()]);
  };
  const byId = new Map(fields.map((f) => [f.id, f]));
  const formulas = fields.some((f) => f.type === "formula" && keys[f.id] !== null);
  const computed = formulas ? computedCells({ ...row, cells }, fields) : null;
  for (const f of fields) {
    if (keys[f.id] === null) continue;
    const column = columnOf(row, f.type);
    let text: string;
    if (f.type === "formula") text = searchText(computed?.[f.id]);
    else if (f.type === "id") text = searchText(ticketId(f, row.number));
    else if (column) text = searchText(column.value);
    else text = searchText(Object.hasOwn(cells, f.id) ? cells[f.id] : undefined);
    add(f.id, isFormattedText(f, fields) ? toPlain(text) : text);
  }
  // Cells of no property, as the search reads them.
  for (const [key, value] of Object.entries(cells)) if (!byId.has(key) && key) add(key, cellText(value));
  return out;
}

// ---- Storage ----

// The texts of a record's cells are joined by SEP; a text's own SEP (or
// NUL) reads as U+0002. A query with one of these characters is left to
// queryRows() (searchCells() returns null), so this changes no answer.
const SEP = "\u0001";
const NUL = "\u0000";
const STAND_IN = "\u0002";
const reserved = (text: string) => text.includes(NUL) || text.includes(SEP) || text.includes(STAND_IN);
const clean = (text: string) => text.replaceAll(NUL, STAND_IN).replaceAll(SEP, STAND_IN);
type Entry = [pageId: string, rowId: string, fields: string, text: string];
const entryOf = (pageId: string, rowId: string, cells: [string, string][]): Entry => [pageId, rowId, JSON.stringify(cells.map(([id]) => id)), cells.map(([, text]) => clean(text)).join(SEP)];

async function readState(pageId: string): Promise<State | null> {
  const row = sqlite()
    ? await one<{ text: string }>("SELECT c3 AS text FROM cell_search_content WHERE c0=? AND c1=''", pageId) // sqlite-only
    : await one<{ text: string }>("SELECT text FROM cell_search WHERE page_id=? AND row_id=''", pageId);
  if (!row) return null;
  try {
    return storedState.safeParse(JSON.parse(row.text)).data ?? null;
  } catch {
    return null;
  }
}
async function writeState(pageId: string, state: State) {
  await removeRows(pageId, [""]);
  await insertEntries([[pageId, "", "", JSON.stringify(state)]]);
}
async function insertEntries(entries: Entry[]) {
  for (let i = 0; i < entries.length; i += INSERT_ROWS) {
    const part = entries.slice(i, i + INSERT_ROWS);
    await run(`INSERT INTO cell_search(page_id,row_id,fields,text) VALUES ${part.map(() => "(?,?,?,?)").join(",")}`, ...part.flat());
  }
}
async function removeRows(pageId: string, rowIds: string[]) {
  for (let i = 0; i < rowIds.length; i += 500) {
    const ids = JSON.stringify(rowIds.slice(i, i + 500));
    if (sqlite())
      // Through the content table and its index (modules/platform/db.ts migrateCellSearch).
      await run(`DELETE FROM cell_search WHERE rowid IN (SELECT id FROM cell_search_content WHERE c0=? AND c1 IN ${sql.jsonValues()})`, pageId, ids); // sqlite-only
    else await run(`DELETE FROM cell_search WHERE page_id=? AND row_id IN ${sql.jsonValues()}`, pageId, ids);
  }
}

const ROW_COLUMNS = "id,page_id,cells,number,created_at,updated_at,created_by,updated_by";
// The records of a database in batches, `fn` per batch (their ids by the
// index of the database's records, not through every record's key).
async function eachBatch(pageId: string, fn: (rows: StoredRow[]) => Promise<void>) {
  const ids = (await all<{ id: string }>("SELECT id FROM rows WHERE page_id=?", pageId)).map((r) => r.id);
  for (let i = 0; i < ids.length; i += BATCH)
    await fn(await all<StoredRow>(`SELECT ${ROW_COLUMNS} FROM rows WHERE page_id=? AND id IN ${sql.jsonValues()}`, pageId, JSON.stringify(ids.slice(i, i + BATCH))));
}
const entriesOf = (rows: StoredRow[], fields: Field[], keys: FieldKeys) =>
  rows.flatMap((r) => {
    const cells = rowEntries(r, fields, keys);
    return cells.length ? [entryOf(r.page_id, r.id, cells)] : [];
  });

// ---- Keeping it current ----

const runtime: typeof globalThis & { flowplanCellSearch?: Map<string, Promise<FieldKeys | null>> } = globalThis;
const running = (runtime.flowplanCellSearch ??= new Map());
// Brings the entries of a database up to date; its stored properties' keys,
// or null when it is not indexed (not a database, encrypted). One run per
// database at a time in this process (another one waits for it).
export function syncCellSearch(pageId: string): Promise<FieldKeys | null> {
  // A worker thread reads only (modules/platform/worker-pool.ts): the entries count when
  // they are current already, else the search runs as before.
  if (readerThread()) return currentKeys(pageId);
  // Inside a caller's transaction: its own run (another one would not see
  // its writes before the commit).
  if (inTransaction()) return sync(pageId);
  const current = running.get(pageId);
  if (current) return current;
  const next = sync(pageId).finally(() => running.delete(pageId));
  running.set(pageId, next);
  return next;
}
async function sync(pageId: string): Promise<FieldKeys | null> {
  const page = await one<Page>("SELECT * FROM pages WHERE id=?", pageId);
  const stored = page?.kind === "database" ? await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pageId) : null;
  // Never the cells of an encrypted database (modules/auth/e2ee-server.ts).
  if (!page || !stored || (await isEncryptedPage(page))) {
    // Also when its state no longer parses: the entries go either way.
    await removeCellSearch([pageId]);
    return null;
  }
  const fields = storedFieldsSchema.parse(JSON.parse(stored.fields || "[]"));
  const keys = fieldKeys(fields);
  // Read before the records: a change after it is written again next time.
  const seq = Number((await one<{ seq: number }>("SELECT seq FROM row_seq WHERE page_id=?", pageId))?.seq || 0);
  const state = await readState(pageId);
  // A changed property (type, formula, prefix …), a new or a removed one (its
  // cells then count as cells of no property): every record anew.
  const changedFields = !!state && [...new Set([...Object.keys(keys), ...Object.keys(state.fields)])].some((id) => keys[id] !== state.fields[id]);
  if (!state || state.seq > seq || changedFields) {
    // Built from the start, a batch of records per transaction.
    await removeCellSearch([pageId]);
    await eachBatch(pageId, (rows) => transaction(() => insertEntries(entriesOf(rows, fields, keys))));
    await transaction(() => writeState(pageId, { seq, fields: keys }));
    return keys;
  }
  if (state.seq === seq) return keys;
  await transaction(async () => {
    if (state.seq < seq) {
      const changed = (await all<{ row_id: string }>("SELECT row_id FROM row_changes WHERE page_id=? AND seq>?", pageId, state.seq)).map((r) => r.row_id);
      for (let i = 0; i < changed.length; i += BATCH) {
        const ids = changed.slice(i, i + BATCH);
        await removeRows(pageId, ids);
        const rows = await all<StoredRow>(`SELECT ${ROW_COLUMNS} FROM rows WHERE page_id=? AND id IN ${sql.jsonValues()}`, pageId, JSON.stringify(ids));
        await insertEntries(entriesOf(rows, fields, keys));
      }
    }
    await writeState(pageId, { seq, fields: keys });
  });
  return keys;
}

// The keys of a database whose entries are current, without writing.
async function currentKeys(pageId: string): Promise<FieldKeys | null> {
  const page = await one<Page>("SELECT * FROM pages WHERE id=?", pageId);
  const stored = page?.kind === "database" ? await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pageId) : null;
  if (!page || !stored || (await isEncryptedPage(page))) return null;
  const keys = fieldKeys(storedFieldsSchema.parse(JSON.parse(stored.fields || "[]")));
  const seq = Number((await one<{ seq: number }>("SELECT seq FROM row_seq WHERE page_id=?", pageId))?.seq || 0);
  const state = await readState(pageId);
  if (!state || state.seq !== seq) return null;
  const ids = new Set([...Object.keys(keys), ...Object.keys(state.fields)]);
  return [...ids].every((id) => keys[id] === state.fields[id]) ? keys : null;
}

// The search worker (modules/search/search-index.ts startSearchWorker): the entries
// of databases searched before, and of large ones, kept up to date ahead
// of their next search; those of databases that are gone removed.
// At most `budgetMs` of work per call.
let lastSweep = 0;
const SWEEP_MS = 30 * 60_000;
export async function keepCellSearch(budgetMs = 2000) {
  const start = Date.now();
  const indexed = await indexedPages();
  if (Date.now() - lastSweep > SWEEP_MS) {
    lastSweep = Date.now();
    const alive = new Set(
      (await all<{ id: string }>(`SELECT id FROM pages WHERE kind='database' AND id IN ${sql.jsonValues()}`, JSON.stringify([...indexed.keys()]))).map((p) => p.id),
    );
    const gone = [...indexed.keys()].filter((id) => !alive.has(id));
    if (gone.length) await removeCellSearch(gone);
  }
  const counters = await all<{ page_id: string; seq: number; n: number }>(
    "SELECT s.page_id,s.seq,(SELECT count(*) FROM rows r WHERE r.page_id=s.page_id) AS n FROM row_seq s JOIN pages p ON p.id=s.page_id WHERE p.kind='database' AND p.deleted_at IS NULL",
  );
  for (const c of counters) {
    if (Date.now() - start > budgetMs) return;
    const at = indexed.get(c.page_id);
    if (at === undefined ? Number(c.n) >= CELL_SEARCH_AHEAD_ROWS : at < Number(c.seq)) await syncCellSearch(c.page_id);
  }
}
// The databases with entries and the change counter they are current to.
async function indexedPages() {
  const states = sqlite()
    ? await all<{ page_id: string; text: string }>("SELECT c0 AS page_id,c3 AS text FROM cell_search_content WHERE c1=''") // sqlite-only
    : await all<{ page_id: string; text: string }>("SELECT page_id,text FROM cell_search WHERE row_id=''");
  const out = new Map<string, number>();
  for (const s of states)
    try {
      out.set(s.page_id, Number(stateSeq.parse(JSON.parse(s.text)).seq) || 0);
    } catch {
      out.set(s.page_id, -1);
    }
  return out;
}

// ---- Searching ----

export type CellSearchHits = {
  // Records that contain the text in a searched cell, a name or their text
  // (also records the reader may not see: the caller applies their
  // permissions).
  ids: Set<string>;
  // Properties whose text is not kept (rollups, progress, formulas with
  // now() …): the caller computes them for the records not found yet.
  computed: Field[];
};
// The records of the database whose search texts contain `query` (as
// queryRows() finds them), given the caller's properties (`fields`, the
// visible ones) and the cells hidden from the reader. null: not answered
// here (an encrypted database, a query with a NUL) – queryRows() decides.
export async function searchCells(
  page: Page,
  fields: Field[],
  hidden: Set<string>,
  query: string,
  options: { labels?: QueryLabels; related?: () => Promise<Related> } = {},
): Promise<CellSearchHits | null> {
  const q = query.toLowerCase();
  if (!q || reserved(q)) return null;
  const stored = await syncCellSearch(page.id);
  if (!stored) return null;
  const labels = options.labels || {};
  const scope = labels.searchIn || "";
  const shown = fields.filter((f) => !hidden.has(f.id));
  const searched = scope ? shown.filter((f) => f.id === scope) : shown.filter((f) => f.searchable !== false);
  const ids = new Set<string>();
  if (scope && !searched.length) return { ids, computed: [] };
  const keys = fieldKeys(fields);
  // Entries that count: the searched properties whose text is kept as it
  // reads for this caller, and (searching everything) cells of no property.
  const kept = new Set(searched.filter((f) => keys[f.id] !== null && keys[f.id] === stored[f.id]).map((f) => f.id));
  const computed = searched.filter((f) => !kept.has(f.id));
  const callers = new Set(fields.map((f) => f.id));
  const counts = (fieldId: string) => kept.has(fieldId) || (!scope && !Object.hasOwn(stored, fieldId) && !callers.has(fieldId) && !hidden.has(fieldId));
  for (const hit of await matchingEntries(page.id, q)) {
    let names: string[];
    try {
      names = z.array(z.string()).parse(JSON.parse(hit.fields));
    } catch {
      // A damaged entry: the search over the records answers instead.
      return null;
    }
    const texts = hit.text.split(SEP);
    // Every entry holds one text per name; anything else is damaged too.
    if (names.length !== texts.length) return null;
    if (names.some((id, i) => counts(id) && texts[i]?.includes(q))) ids.add(hit.row_id);
  }
  // Names: people, related records, sprints – only where one contains it.
  const related = searched.some((f) => f.type === "relation") && options.related ? await options.related() : { related: {}, relatedSchemas: {} };
  const { labelOf } = cellLabels(fields, related.related, related.relatedSchemas, labels);
  for (const f of searched) {
    const names = labelNames(f, labels, related);
    if (!names) continue;
    // Without a comma the text lies within one name.
    if (!q.includes(",") && !names.some((n) => n.toLowerCase().includes(q))) continue;
    const memo = new Map<string, boolean>();
    for (const r of await cellValues(page.id, f)) {
      if (r.v === null || ids.has(r.id)) continue;
      let found = memo.get(r.v);
      if (found === undefined) {
        let value: unknown;
        try {
          value = f.type === "created_by" || f.type === "updated_by" ? r.v : JSON.parse(r.v);
        } catch {
          value = undefined;
        }
        found = !!labelOf(f.id, value)?.toLowerCase().includes(q);
        memo.set(r.v, found);
      }
      if (found) ids.add(r.id);
    }
  }
  // The record's text (searching everything).
  if (!scope) {
    const withText = await all<{ id: string; content: string | null }>(
      "SELECT r.id,r.content FROM rows r WHERE r.page_id=? AND (COALESCE(r.content,'')<>'' OR EXISTS(SELECT 1 FROM row_documents d WHERE d.row_id=r.id))",
      page.id,
    );
    const open = withText.filter((r) => !ids.has(r.id));
    if (open.length) {
      const { previews } = await recordPreviews(page.id, open, { only: true });
      for (const r of open) if (previews.get(r.id)?.text.toLowerCase().includes(q)) ids.add(r.id);
    }
  }
  return { ids, computed };
}
// The names a property's cells show (labelOf() in modules/database-model/database.ts), or null
// when it shows none.
function labelNames(field: Field, labels: QueryLabels, related: Related): string[] | null {
  if (field.type === "relation") {
    const page = field.relationPage || "";
    const key = related.relatedSchemas[page]?.[0]?.id || "title";
    return (related.related[page] || []).map((r) => toPlain(cellText(r.cells[key])));
  }
  if ((field.type === "person" || field.type === "created_by" || field.type === "updated_by") && labels.members) return labels.members.map((m) => m.name);
  if (field.type === "sprint" && labels.sprints) return labels.sprints.map((s) => s.name);
  return null;
}
// A property's cell of every record: its JSON text (the person's id for
// created and edited by).
async function cellValues(pageId: string, field: Field): Promise<{ id: string; v: string | null }[]> {
  if (field.type === "created_by" || field.type === "updated_by")
    return await all<{ id: string; v: string | null }>(`SELECT id,${field.type} AS v FROM rows WHERE page_id=?`, pageId);
  if (SAFE_ID.test(field.id))
    return await all<{ id: string; v: string | null }>(
      sqlite() ? `SELECT id,cells->'$."${field.id}"' AS v FROM rows WHERE page_id=?` : `SELECT id,(cells::json->'${field.id}')::text AS v FROM rows WHERE page_id=?`,
      pageId,
    );
  return (await all<{ id: string; cells: string }>("SELECT id,cells FROM rows WHERE page_id=?", pageId)).map((r) => {
    const v = storedCells(r.cells)[field.id];
    return { id: r.id, v: v === undefined ? null : JSON.stringify(v) };
  });
}
// The entries of a database whose text contains the lower-case text.
async function matchingEntries(pageId: string, q: string): Promise<{ row_id: string; fields: string; text: string }[]> {
  const long = [...q].length >= 3;
  if (sqlite())
    return long
      ? await all("SELECT row_id,fields,text FROM cell_search WHERE cell_search MATCH ? AND page_id=? AND row_id<>''", `"${q.replace(/"/g, '""')}"`, pageId)
      : await all("SELECT c1 AS row_id,c2 AS fields,c3 AS text FROM cell_search_content WHERE c0=? AND c1<>'' AND instr(c3,?)>0", pageId, q); // sqlite-only
  // LIKE (case-sensitive here: both are lower case) uses the trigram index.
  return long
    ? await all("SELECT row_id,fields,text FROM cell_search WHERE page_id=? AND row_id<>'' AND text LIKE ? ESCAPE '\\'", pageId, `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`)
    : await all("SELECT row_id,fields,text FROM cell_search WHERE page_id=? AND row_id<>'' AND strpos(text,?)>0", pageId, q);
}
