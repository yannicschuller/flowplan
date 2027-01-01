// A large database's records in windows (#383, above the threshold of
// lib/row-delta.ts): GET /api/pages/{id}/rows?view=…&q=…&offset=…&limit=…
// gives a window of what the view shows – filter, sorts, saved order and
// the search run on the server through lib/database-query.ts, which gives
// exactly what queryRows() over every visible record gives. The table and
// list views scroll through such windows; the other views, and views
// grouped by a property, load every record (`all=1`, slim as well).
//
// What needs every record of the view is answered here, never by the
// browser from its window:
//   - the number of records and the footer's calculations (`summaries=1`,
//     columnSummary() over all of them, asked for after the window),
//   - "select all" (`select=ids`: the ids and versions of all of them),
//   - the CSV export (`format=csv`, written in chunks; with `content=1` a
//     last column with each record's content as Markdown, #1096,
//     lib/content-column.ts – only of the records the person sees).
// Records and cells hidden from the person never leave: the records come
// through visibleRows()/hiddenFieldsFor(), the properties are the visible
// ones, and only those may be named as CSV columns.
import { HttpError } from "./auth";
import { all, one, sql } from "./db";
import { database, rows as allRows } from "./api";
import { requirePage, pageRole } from "./permissions";
import { requireUnlocked } from "./journal-extras";
import { underProtection } from "./protected-pages";
import { offThread } from "./worker-pool";
import { isEncryptedPage } from "./e2ee-server";
import { visibleFields } from "./field-access";
import { comparesComputed, queryDatabaseRows, type DatabaseQuery } from "./database-query";
import { presentRows, rowsCursor, slimRow, visibleRowCount } from "./row-delta";
import { hiddenRowIds } from "./row-access";
import { calculationFor, columnSummary, type ColumnSummary } from "./database-summary";
import { databaseCsv, type CsvContext } from "./database-csv";
import { mapAsync } from "./each-async";
import { relatedForView } from "./related-data";
import { pageFiles } from "./page-covers";
import { hiddenFileIds } from "./row-files";
import { workspaceMembers } from "./bootstrap-pages";
import { ct } from "./content-locale";
import { ROWS_BULK_MAX } from "./bulk-limits";
import { headerNames } from "./table-database";
import { contentMarkdown } from "./content-column";
import type { Field, Identity, Page, Role, Row, View } from "./types";
import { labelsFor } from "./link-labels-server";
import { withRecordValues } from "./record-values-server";

// The largest window; the views ask for WINDOW_STEP at a time.
export const WINDOW_MAX = 1000;
// The largest part of every record (`all=1` with a `limit`): the app shows
// how far it is.
export const ALL_PART_MAX = 10_000;
// Records per chunk of the CSV export.
const CSV_CHUNK = 2000;

export type WindowRequest = {
  view?: string;
  query?: string;
  // The search only in this property (#1171).
  searchIn?: string;
  offset?: number;
  limit?: number;
  // Every record (slim), for the views that need them all. With a `limit`
  // in parts: each answer names the next one (`next`, sent as `after`). A
  // record that changes between two parts is in the delta since the first
  // part's cursor.
  all?: boolean;
  after?: string;
  // Only the ids and versions of the view's records ("select all"), up to
  // one more than a bulk action takes.
  ids?: boolean;
  // One record by id (a record opened outside the loaded window).
  row?: string;
  // Only the footer's calculations over every record of the view.
  summaries?: boolean;
};
export type RowWindow = {
  total: number;
  offset: number;
  rows: Record<string, unknown>[];
  cursor: string;
  next?: string;
};
// The footer's calculations over every record of the view (`summaries=1`),
// asked for after the window: they need every record, often computed –
// 50,000 records with a formula and a rollup took 1.5 s, and the first
// window waited for them (now 12 ms without).
export type RowSummaries = { total: number; summaries: Record<string, ColumnSummary | null>; cursor: string };

// A database this person may open, with the properties they see (also
// lib/relation-matching.ts).
export async function readableDatabase(user: Identity, pageId: string) {
  const page = await requirePage(user, pageId);
  if (page.kind !== "database") throw new HttpError(400, "Keine Datenbank.");
  await requireUnlocked(user, page);
  if (await isEncryptedPage(page)) throw new HttpError(400, "Verschlüsselte Datenbanken laden ihre Einträge im Browser.");
  const role = await pageRole(user, page);
  if (!role) throw new HttpError(404, "Seite nicht gefunden.");
  const stored = await database(page.id);
  return { page, role, stored, fields: await visibleFields(user, page, stored.fields) };
}
function viewOf(views: View[], id: string | undefined) {
  const view = views.find((v) => v.id === id);
  if (!view) throw new HttpError(404, "Ansicht nicht gefunden.");
  return view;
}
// Names of people and sprints, as the view sorts and searches by them.
async function labels(user: Identity, page: Page, sprints: unknown) {
  const guest = !!(await one("SELECT 1 FROM workspace_guests WHERE workspace_id=? AND user_id=?", page.workspace_id, user.id));
  const { members } = await workspaceMembers(user, page.workspace_id, guest);
  return { members, guest, sprints: Array.isArray(sprints) ? (sprints as { id: string; name: string }[]) : undefined };
}
// Whether the footer shows a calculation for this property: its own, or
// the sum of a number column by default (columnSummary()).
const summarised = (view: View, field: Field) => {
  const choice = calculationFor(view.calculations, field.id);
  return choice ? choice !== "none" : ["number", "formula", "rollup"].includes(field.type);
};

export async function windowRows(user: Identity, pageId: string, request: WindowRequest): Promise<RowWindow | RowSummaries | { ids: { id: string; version: number }[]; total: number; cursor: string }> {
  const { page, role, stored, fields } = await readableDatabase(user, pageId);
  // Read before the records: a change after it comes again with the next window.
  const cursor = await rowsCursor(user, page, role);
  const slim = (rows: Row[]) => rows.map((r) => slimRow(r as Row & Record<string, unknown>, role));
  if (request.row) {
    const shown = await presentRows(user, page, await storedRows(page.id, [request.row]), { only: true });
    return { total: shown.length, offset: 0, rows: slim(shown), cursor };
  }
  if (request.all && request.limit) {
    const limit = Math.min(ALL_PART_MAX, Math.floor(request.limit));
    const hidden = await hiddenRowIds(user, page);
    const records = await recordsAfter(page.id, hidden, request.after, limit);
    const last = records.length === limit ? records[limit - 1] : undefined;
    const shown = await presentRows(user, page, records, { only: true });
    return { total: await visibleRowCount(page.id, hidden), offset: 0, rows: slim(shown), cursor, ...(last ? { next: `${last.position}~${last.id}` } : {}) };
  }
  if (request.all) {
    const shown = await presentRows(user, page, await allRows(page.id));
    return { total: shown.length, offset: 0, rows: slim(shown), cursor };
  }
  const view = viewOf(stored.views, request.view);
  const query = (request.query || "").slice(0, 200);
  const names = await labels(user, page, stored.settings?.sprints);
  const options = { query, searchIn: request.searchIn, role, labels: { members: names.members, sprints: names.sprints } };
  const offset = Math.max(0, Math.floor(request.offset || 0));
  const limit = Math.min(WINDOW_MAX, Math.max(1, Math.floor(request.limit || 200)));
  if (!request.summaries && comparesComputed(fields, view, query)) {
    const order = await keptOrder(user, page, role, stored.version, fields, view, cursor, options, !request.ids && !offset);
    if (request.ids) return { ids: order.slice(0, ROWS_BULK_MAX + 1), total: order.length, cursor };
    const records = await storedRows(page.id, order.slice(offset, offset + limit).map((r) => r.id));
    return { total: order.length, offset, rows: slim(await presentRows(user, page, records, { only: true })), cursor };
  }
  if (request.ids) {
    // One more than a bulk action takes: the view then says it is too many.
    const found = await queryDatabaseRows(user, page, fields, view, { ...options, limit: ROWS_BULK_MAX + 1, stored: true });
    return { ids: found.rows.map((r) => ({ id: r.id, version: r.version })), total: found.total, cursor };
  }
  if (request.summaries) return await viewSummaries(user, page, role, stored.version, fields, view, cursor, options);
  const found = await queryDatabaseRows(user, page, fields, view, { ...options, offset, limit, stored: true });
  return { total: found.total, offset, rows: slim(await presentRows(user, page, found.rows, { only: true })), cursor };
}

// What a result over all of a view's records is kept under: the reader,
// the view and the state of the records (the cursor moves with every
// change this reader may see). `related`: a rollup sums up records of
// related databases, so their changes count too (one level; deeper ones
// wait until the result is worked out again).
async function stateKey(user: Identity, page: Page, role: Role | null, version: unknown, fields: Field[], view: View, cursor: string, options: DatabaseQuery, related: boolean) {
  const pages = related ? [...new Set(fields.flatMap((f) => (f.type === "relation" && f.relationPage && f.relationPage !== page.id ? [f.relationPage] : [])))].sort() : [];
  const seqs = pages.length ? await all<{ page_id: string; seq: number; reset: number }>(`SELECT page_id,seq,reset FROM row_seq WHERE page_id IN ${sql.jsonValues()}`, JSON.stringify(pages)) : [];
  return JSON.stringify([page.id, user.id, role, version, cursor, view, options.query, options.searchIn ?? "", fields.map((f) => f.id), seqs.map((r) => `${r.page_id}:${r.seq}:${r.reset}`).sort()]);
}
// The records of a view that is filtered, sorted or searched by computed
// cells: every window of it would compute and compare all of them again.
// Worked out with the first window, in a worker thread when one is free,
// and kept for the windows after it, the further parts of a refresh and
// "select all"; the first window of the next load works it out anew. Only
// ids and versions, a few lists for a minute; each window's records are
// read, and the rights to them checked, when it is asked for.
type Order = { id: string; version: number }[];
const ORDERS_KEPT = 8;
const ORDER_TTL = 60_000;
// By reader, view and search: a list of another state replaces the last.
const orders = new Map<string, { state: string; order: Promise<Order>; timer?: NodeJS.Timeout }>();
function dropOrder(name: string) {
  clearTimeout(orders.get(name)?.timer);
  orders.delete(name);
}
async function keptOrder(user: Identity, page: Page, role: Role | null, version: unknown, fields: Field[], view: View, cursor: string, options: DatabaseQuery, anew: boolean): Promise<Order> {
  const name = JSON.stringify([page.id, user.id, view.id, options.query, options.searchIn ?? ""]);
  const state = await stateKey(user, page, role, version, fields, view, cursor, options, true);
  const kept = orders.get(name);
  if (!anew && kept?.state === state) return await kept.order;
  const args = [user, page.id, view.id, options.query, options.searchIn] as Parameters<typeof viewOrder>;
  // A protected space is unlocked on this thread (lib/page-open.ts).
  const order = (await underProtection(page.id)) ? viewOrder(...args) : offThread("view.order", args, () => viewOrder(...args), { ifFree: true });
  const entry: { state: string; order: Promise<Order>; timer?: NodeJS.Timeout } = { state, order };
  dropOrder(name);
  orders.set(name, entry);
  while (orders.size > ORDERS_KEPT) dropOrder(orders.keys().next().value!);
  const drop = () => {
    if (orders.get(name) === entry) dropOrder(name);
  };
  order.then(() => {
    if (orders.get(name) !== entry) return;
    entry.timer = setTimeout(drop, ORDER_TTL);
    entry.timer.unref();
  }, drop);
  return await order;
}

// Formulas with now() change without a change of the records: a minute at
// most. A few views of a few databases at a time.
const SUMMARIES_KEPT = 64;
const SUMMARIES_TTL = 60_000;
const keptSummaries = new Map<string, { at: number; value: RowSummaries }>();
async function viewSummaries(
  user: Identity,
  page: Page,
  role: Role | null,
  version: unknown,
  fields: Field[],
  view: View,
  cursor: string,
  options: DatabaseQuery,
): Promise<RowSummaries> {
  const totalled = view.type === "table" ? fields.filter((f) => summarised(view, f)) : [];
  const key = await stateKey(user, page, role, version, fields, view, cursor, options, totalled.some((f) => f.type === "rollup" || f.type === "formula"));
  const kept = keptSummaries.get(key);
  if (kept && Date.now() - kept.at < SUMMARIES_TTL) return kept.value;
  // Only the cells the footer sums up, computed where they must be.
  const found = await queryDatabaseRows(user, page, fields, view, { ...options, cells: totalled.map((f) => f.id), computeOnly: totalled.map((f) => f.id), ...(totalled.length ? {} : { countOnly: true }) });
  const value: RowSummaries = {
    total: found.total,
    summaries: Object.fromEntries(totalled.map((f) => [f.id, columnSummary(f, found.rows, calculationFor(view.calculations, f.id))])),
    cursor,
  };
  keptSummaries.delete(key);
  keptSummaries.set(key, { at: Date.now(), value });
  while (keptSummaries.size > SUMMARIES_KEPT) keptSummaries.delete(keptSummaries.keys().next().value!);
  return value;
}
// The ids of the records a view shows, in its order, filtered and searched
// on the server (the server-side PDF of a view, #1205, lib/export-content.ts).
export async function viewRowIds(user: Identity, pageId: string, viewId: string, query = ""): Promise<string[]> {
  return (await viewOrder(user, pageId, viewId, query)).map((r) => r.id);
}
// The same with their versions; also a job of the worker threads
// (lib/worker-jobs.ts).
export async function viewOrder(user: Identity, pageId: string, viewId: string, query = "", searchIn?: string): Promise<Order> {
  const { page, role, stored, fields } = await readableDatabase(user, pageId);
  const view = viewOf(stored.views, viewId);
  const names = await labels(user, page, stored.settings?.sprints);
  const found = await queryDatabaseRows(user, page, fields, view, { query: query.slice(0, 200), searchIn, role, labels: { members: names.members, sprints: names.sprints }, stored: true });
  return found.rows.map((r) => ({ id: r.id, version: r.version }));
}
// A database's records in their order, from the one after `after`
// ("position~id"), without the `hidden` ones: the next part's start names one.
async function recordsAfter(pageId: string, hidden: Set<string>, after: string | undefined, limit: number) {
  const [, position, id] = /^(-?[\d.]+(?:e[+-]?\d+)?)~([\w-]{1,64})$/.exec(after ?? "") ?? [];
  if (after !== undefined && (!id || !Number.isFinite(Number(position)))) throw new HttpError(400, "Ungültiger Cursor.");
  return (
    await all<Row & { cells: string }>(
      `SELECT * FROM rows WHERE page_id=?${id ? " AND position>=? AND (position>? OR id>?)" : ""}${hidden.size ? ` AND id NOT IN ${sql.jsonValues()}` : ""} ORDER BY position,id LIMIT ?`,
      pageId,
      ...(id ? [Number(position), Number(position), id] : []),
      ...(hidden.size ? [JSON.stringify([...hidden])] : []),
      limit,
    )
  ).map((r) => ({ ...r, cells: JSON.parse(r.cells) as Row["cells"] }));
}
// Records by id in this order, with their stored cells (visibility is
// checked again by presentRows()).
async function storedRows(pageId: string, ids: string[]) {
  if (!ids.length) return [];
  const byId = new Map(
    (await all<Row & { cells: string }>(`SELECT * FROM rows WHERE page_id=? AND id IN (${ids.map(() => "?").join(",")})`, pageId, ...ids)).map((r) => [r.id, { ...r, cells: JSON.parse(r.cells) as Row["cells"] }]),
  );
  return ids.flatMap((rid) => (byId.has(rid) ? [byId.get(rid)!] : []));
}

// The CSV export of what the view shows (`columns`: the view's columns in
// its order, as the browser shows them – only visible properties count),
// in chunks: the header, then the records CSV_CHUNK at a time.
export async function windowCsv(user: Identity, pageId: string, request: { view?: string; query?: string; searchIn?: string; columns?: string[]; content?: boolean }) {
  const { page, role, stored, fields } = await readableDatabase(user, pageId);
  const view = viewOf(stored.views, request.view);
  const query = (request.query || "").slice(0, 200);
  const names = await labels(user, page, stored.settings?.sprints);
  const byId = new Map(fields.map((f) => [f.id, f]));
  const wanted = (request.columns?.length ? request.columns : fields.map((f) => f.id)).flatMap((id) => (byId.has(id) && byId.get(id)!.type !== "button" ? [byId.get(id)!] : []));
  if (!wanted.length) throw new HttpError(400, "Keine Spalten.");
  const found = await queryDatabaseRows(user, page, fields, view, { query, searchIn: request.searchIn, role, labels: { members: names.members, sprints: names.sprints } });
  const { related, relatedSchemas } = await relatedForView(user, page);
  const ctx: CsvContext = {
    members: names.members,
    related,
    relatedSchemas: { ...relatedSchemas, [page.id]: fields },
    files: (await pageFiles(page.id, await hiddenFileIds(user, page))).map((f) => ({ url: f.url, name: f.name })),
    sprints: names.sprints,
    untitled: ct("Ohne Titel", "Untitled"),
    unavailable: ct("Nicht verfügbar", "Not available"),
  };
  // The content column, named unlike the properties ("Inhalt 2").
  const contentName = request.content
    ? headerNames([...wanted.map((f) => ({ text: f.name })), { text: ct("Inhalt", "Content") }], wanted.length + 1)[wanted.length]
    : "";
  const note = ct("[… gekürzt]", "[… truncated]");
  // The content of these records (the record document, else the legacy text).
  const contents = async (records: readonly Row[]) => {
    if (!request.content) return undefined;
    const sources = new Map(
      (
        await all<{ id: string; source: string | null }>(
          `SELECT r.id,COALESCE(d.html,r.content,'') AS source FROM rows r LEFT JOIN row_documents d ON d.row_id=r.id WHERE r.page_id=? AND r.id IN ${sql.jsonValues()}`,
          page.id,
          JSON.stringify(records.map((r) => r.id)),
        )
      ).map((r) => [r.id, r.source || ""]),
    );
    return { name: contentName, values: await mapAsync(records, async (r) => contentMarkdown(await withRecordValues(user, await labelsFor(user, sources.get(r.id) || "")), note)) };
  };
  const header = databaseCsv(wanted, fields, [], ctx, request.content ? { name: contentName, values: [] } : undefined);
  const rows = found.rows;
  return {
    name: `${page.title || ct("Ohne Titel", "Untitled")}.csv`,
    total: found.total,
    async *chunks(): AsyncGenerator<string> {
      if (!rows.length) {
        yield header;
        return;
      }
      for (let i = 0; i < rows.length; i += CSV_CHUNK) {
        const part = rows.slice(i, i + CSV_CHUNK);
        const text = databaseCsv(wanted, fields, part, ctx, await contents(part));
        yield i === 0 ? text : text.slice(header.length);
      }
    },
  };
}
