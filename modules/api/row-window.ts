// A large database's records in windows (#383, above the threshold of
// modules/databases/row-delta.ts): GET /api/pages/{id}/rows?view=…&q=…&offset=…&limit=…
// gives a window of what the view shows – filter, sorts, saved order and
// the search run on the server through modules/databases/database-query.ts, which gives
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
//     modules/databases/content-column.ts – only of the records the person sees).
// Records and cells hidden from the person never leave: the records come
// through visibleRows()/hiddenFieldsFor(), the properties are the visible
// ones, and only those may be named as CSV columns.
import { HttpError } from "@/modules/platform/http-error";
import { readableDatabase, viewQuery } from "@/modules/databases/view-rows";
import { all, sql } from "@/modules/platform/db";
import { rows as allRows } from "@/modules/databases/database-row";
import { queryDatabaseRows, type DatabaseQuery } from "@/modules/databases/database-query";
import { presentRows, rowsCursor, slimRow } from "@/modules/databases/row-delta";
import { calculationFor, columnSummary, type ColumnSummary } from "@/modules/databases/database-summary";
import { databaseCsv, type CsvContext } from "@/modules/databases/database-csv";
import { relatedForView } from "@/modules/database-model/related-data";
import { pageFiles } from "@/modules/document-model/page-covers";
import { hiddenFileIds } from "@/modules/databases/row-files";
import { ct } from "@/modules/platform/content-locale";
import { ROWS_BULK_MAX } from "@/modules/shared/bulk-limits";
import { headerNames } from "@/modules/database-model/table-database";
import { contentMarkdown } from "@/modules/databases/content-column";
import type { Field, Identity, Page, Role, Row, View } from "@/modules/shared/types";

// The largest window; the views ask for WINDOW_STEP at a time.
export const WINDOW_MAX = 1000;
// Records per chunk of the CSV export.
const CSV_CHUNK = 2000;

export type WindowRequest = {
  view?: string;
  query?: string;
  // The search only in this property (#1171).
  searchIn?: string;
  offset?: number;
  limit?: number;
  // Every record (slim), for the views that need them all.
  all?: boolean;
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
  rows: ReturnType<typeof slimRow>[];
  cursor: string;
};
// The footer's calculations over every record of the view (`summaries=1`),
// asked for after the window: they need every record, often computed –
// 50,000 records with a formula and a rollup took 1.5 s, and the first
// window waited for them (now 12 ms without).
export type RowSummaries = { total: number; summaries: Record<string, ColumnSummary | null>; cursor: string };

// Whether the footer shows a calculation for this property: its own, or
// the sum of a number column by default (columnSummary()).
const summarised = (view: View, field: Field) => {
  const choice = calculationFor(view.calculations, field.id);
  return choice ? choice !== "none" : ["number", "formula", "rollup"].includes(field.type);
};

export async function windowRows(user: Identity, pageId: string, request: WindowRequest): Promise<RowWindow | RowSummaries | { ids: { id: string; version: number }[]; total: number; cursor: string }> {
  const access = await readableDatabase(user, pageId);
  const { page, role, fields } = access;
  // Read before the records: a change after it comes again with the next window.
  const cursor = await rowsCursor(user, page, role);
  const slim = (rows: Row[]) => rows.map((r) => slimRow(r, role));
  if (request.row) {
    const shown = await presentRows(user, page, await storedRows(page.id, [request.row]), { only: true });
    return { total: shown.length, offset: 0, rows: slim(shown), cursor };
  }
  if (request.all) {
    const shown = await presentRows(user, page, await allRows(page.id));
    return { total: shown.length, offset: 0, rows: slim(shown), cursor };
  }
  const { view, options } = await viewQuery(user, access, request);
  if (request.ids) {
    // One more than a bulk action takes: the view then says it is too many.
    const found = await queryDatabaseRows(user, page, fields, view, { ...options, limit: ROWS_BULK_MAX + 1, stored: true });
    return { ids: found.rows.map((r) => ({ id: r.id, version: r.version })), total: found.total, cursor };
  }
  if (request.summaries) return await viewSummaries(user, page, role, access.stored.version, fields, view, cursor, options);
  const offset = Math.max(0, Math.floor(request.offset || 0));
  const limit = Math.min(WINDOW_MAX, Math.max(1, Math.floor(request.limit || 200)));
  const found = await queryDatabaseRows(user, page, fields, view, { ...options, offset, limit, stored: true });
  return { total: found.total, offset, rows: slim(await presentRows(user, page, found.rows, { only: true })), cursor };
}

// Kept per reader, view and state of the records (the cursor moves with
// every change this reader may see), for a minute at most: formulas with
// now() change without one. A few views of a few databases at a time.
const SUMMARIES_KEPT = 64;
const SUMMARIES_TTL = 60_000;
const keptSummaries = new Map<string, { at: number; value: RowSummaries }>();
async function viewSummaries(
  user: Identity,
  page: Page,
  role: Role | null,
  version: number,
  fields: Field[],
  view: View,
  cursor: string,
  options: DatabaseQuery,
): Promise<RowSummaries> {
  const totalled = view.type === "table" ? fields.filter((f) => summarised(view, f)) : [];
  // A rollup sums up records of related databases: their changes count too
  // (one level; deeper ones wait for the minute).
  const related = totalled.some((f) => f.type === "rollup" || f.type === "formula")
    ? [...new Set(fields.flatMap((f) => (f.type === "relation" && f.relationPage && f.relationPage !== page.id ? [f.relationPage] : [])))].sort()
    : [];
  const seqs = related.length ? await all<{ page_id: string; seq: number; reset: number }>(`SELECT page_id,seq,reset FROM row_seq WHERE page_id IN ${sql.jsonValues()}`, JSON.stringify(related)) : [];
  const key = JSON.stringify([page.id, user.id, role, version, cursor, view, options.query, options.searchIn ?? "", fields.map((f) => f.id), seqs.map((r) => `${r.page_id}:${r.seq}:${r.reset}`).sort()]);
  const kept = keptSummaries.get(key);
  if (kept && Date.now() - kept.at < SUMMARIES_TTL) return kept.value;
  // Only the cells the footer sums up, computed where they must be.
  const found = await queryDatabaseRows(user, page, fields, view, { ...options, cells: totalled.map((f) => f.id), computeOnly: totalled.map((f) => f.id), ...(!totalled.length && { countOnly: true }) });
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
// Records by id in this order, with their stored cells (visibility is
// checked again by presentRows()). Whole rows go into the API response:
// raw, so no column is left out.
async function storedRows(pageId: string, ids: string[]) {
  const byId = new Map<string, Row>(
    (await all<Omit<Row, "cells"> & { cells: string }>(`SELECT * FROM rows WHERE page_id=? AND id IN (${ids.map(() => "?").join(",")})`, pageId, ...ids)).map((r) => [r.id, { ...r, cells: JSON.parse(r.cells) }]),
  );
  return ids.flatMap((rid) => (byId.has(rid) ? [byId.get(rid)!] : []));
}

// The CSV export of what the view shows (`columns`: the view's columns in
// its order, as the browser shows them – only visible properties count),
// in chunks: the header, then the records CSV_CHUNK at a time.
export async function windowCsv(user: Identity, pageId: string, request: { view?: string; query?: string; searchIn?: string; columns?: string[]; content?: boolean }) {
  const access = await readableDatabase(user, pageId);
  const { page, fields } = access;
  const { view, options } = await viewQuery(user, access, request);
  const byId = new Map(fields.map((f) => [f.id, f]));
  const wanted = (request.columns?.length ? request.columns : fields.map((f) => f.id)).flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
  if (!wanted.length) throw new HttpError(400, "Keine Spalten.");
  const found = await queryDatabaseRows(user, page, fields, view, options);
  const { related, relatedSchemas } = await relatedForView(user, page);
  const ctx: CsvContext = {
    members: options.labels.members,
    related,
    relatedSchemas: { ...relatedSchemas, [page.id]: fields },
    files: (await pageFiles(page.id, await hiddenFileIds(user, page))).map((f) => ({ url: f.url, name: f.name })),
    sprints: options.labels.sprints,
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
    return { name: contentName, values: records.map((r) => contentMarkdown(sources.get(r.id) || "", note)) };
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
