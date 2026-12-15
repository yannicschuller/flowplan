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
//   - the number of records and the footer's calculations (`summaries`,
//     columnSummary() over all of them, with the first window),
//   - "select all" (`select=ids`: the ids and versions of all of them),
//   - the CSV export (`format=csv`, written in chunks; with `content=1` a
//     last column with each record's content as Markdown, #1096,
//     modules/databases/content-column.ts – only of the records the person sees).
// Records and cells hidden from the person never leave: the records come
// through visibleRows()/hiddenFieldsFor(), the properties are the visible
// ones, and only those may be named as CSV columns.
import { HttpError } from "@/modules/platform/http-error";
import { and, eq } from "drizzle-orm";
import { all, sql } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { workspaceGuestsTable } from "@/modules/platform/db-schema/workspace-guests";
import { database, rows as allRows } from "@/modules/databases/database-row";
import { requirePage, pageRole } from "@/modules/workspaces/permissions";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { visibleFields } from "@/modules/record-access/visible-fields";
import { queryDatabaseRows } from "@/modules/databases/database-query";
import { presentRows, rowsCursor, slimRow } from "@/modules/databases/row-delta";
import { calculationFor, columnSummary, type ColumnSummary } from "@/modules/databases/database-summary";
import { databaseCsv, type CsvContext } from "@/modules/databases/database-csv";
import { relatedForView } from "@/modules/database-model/related-data";
import { pageFiles } from "@/modules/document-model/page-covers";
import { hiddenFileIds } from "@/modules/databases/row-files";
import { workspaceMembers } from "@/modules/workspaces/bootstrap-pages";
import { ct } from "@/modules/platform/content-locale";
import { ROWS_BULK_MAX } from "@/modules/shared/bulk-limits";
import { headerNames } from "@/modules/database-model/table-database";
import { contentMarkdown } from "@/modules/databases/content-column";
import type { Field, Identity, Row, View } from "@/modules/shared/types";

// The largest window; the views ask for WINDOW_STEP at a time.
export const WINDOW_MAX = 1000;
// Records per chunk of the CSV export.
const CSV_CHUNK = 2000;

export type WindowRequest = {
  view?: string;
  query?: string;
  offset?: number;
  limit?: number;
  // Every record (slim), for the views that need them all.
  all?: boolean;
  // Only the ids and versions of the view's records ("select all"), up to
  // one more than a bulk action takes.
  ids?: boolean;
  // One record by id (a record opened outside the loaded window).
  row?: string;
};
export type RowWindow = {
  total: number;
  offset: number;
  rows: ReturnType<typeof slimRow>[];
  cursor: string;
  // With the first window: the footer's calculations over every record.
  summaries?: Record<string, ColumnSummary | null>;
};

async function readable(user: Identity, pageId: string) {
  const page = await requirePage(user, pageId);
  if (page.kind !== "database") throw new HttpError(400, "Keine Datenbank.");
  await requireUnlocked(user, page);
  if (await isEncryptedPage(page)) throw new HttpError(400, "Verschlüsselte Datenbanken laden ihre Einträge im Browser.");
  const role = await pageRole(user, page);
  if (!role) throw new HttpError(404, "Seite nicht gefunden.");
  const stored = await database(page.id);
  return { page, role, stored, fields: await visibleFields(user, page, stored.fields) };
}
// A window and its CSV export search the same view using the same display names.
async function viewQuery(user: Identity, { page, stored, role }: Awaited<ReturnType<typeof readable>>, request: WindowRequest) {
  const view = stored.views.find((v) => v.id === request.view);
  if (!view) throw new HttpError(404, "Ansicht nicht gefunden.");
  const query = (request.query || "").slice(0, 200);
  const wg = workspaceGuestsTable;
  const guest = (await orm.select({ user_id: wg.user_id }).from(wg).where(and(eq(wg.workspace_id, page.workspace_id), eq(wg.user_id, user.id))).limit(1)).length > 0;
  const { members } = await workspaceMembers(user, page.workspace_id, guest);
  const sprints = stored.settings?.sprints;
  const labels = { members, sprints: Array.isArray(sprints) ? sprints : undefined };
  return { view, options: { query, role, labels } };
}
// Whether the footer shows a calculation for this property: its own, or
// the sum of a number column by default (columnSummary()).
const summarised = (view: View, field: Field) => {
  const choice = calculationFor(view.calculations, field.id);
  return choice ? choice !== "none" : ["number", "formula", "rollup"].includes(field.type);
};

export async function windowRows(user: Identity, pageId: string, request: WindowRequest): Promise<RowWindow | { ids: { id: string; version: number }[]; total: number; cursor: string }> {
  const access = await readable(user, pageId);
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
  const offset = Math.max(0, Math.floor(request.offset || 0));
  const limit = Math.min(WINDOW_MAX, Math.max(1, Math.floor(request.limit || 200)));
  const footer = offset === 0 && view.type === "table" && fields.some((f) => summarised(view, f));
  if (!footer) {
    const found = await queryDatabaseRows(user, page, fields, view, { ...options, offset, limit, stored: true });
    return { total: found.total, offset, rows: slim(await presentRows(user, page, found.rows, { only: true })), cursor };
  }
  // The footer needs every record of the view – only the cells it sums up
  // where they need no computing; the window is a slice of them, sent with
  // its stored cells.
  const totalled = fields.filter((f) => summarised(view, f));
  const found = await queryDatabaseRows(user, page, fields, view, { ...options, cells: totalled.map((f) => f.id) });
  const summaries = Object.fromEntries(totalled.map((f) => [f.id, columnSummary(f, found.rows, calculationFor(view.calculations, f.id))]));
  const ids = found.rows.slice(offset, offset + limit).map((r) => r.id);
  const records = ids.length ? await storedRows(page.id, ids) : [];
  return { total: found.total, offset, rows: slim(await presentRows(user, page, records, { only: true })), cursor, summaries };
}
// The ids of the records a view shows, in its order, filtered and searched
// on the server (the server-side PDF of a view, #1205, modules/import-export/export-content.ts).
export async function viewRowIds(user: Identity, pageId: string, viewId: string, query = ""): Promise<string[]> {
  const access = await readable(user, pageId);
  const { view, options } = await viewQuery(user, access, { view: viewId, query });
  const found = await queryDatabaseRows(user, access.page, access.fields, view, { ...options, stored: true });
  return found.rows.map((r) => r.id);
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
export async function windowCsv(user: Identity, pageId: string, request: { view?: string; query?: string; columns?: string[]; content?: boolean }) {
  const access = await readable(user, pageId);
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
