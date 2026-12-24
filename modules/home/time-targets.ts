// "Worauf buchen?" of the start page's "Fokus & Zeit" widget (#966): the
// records a person may track time on, as up to three one-click suggestions
// – what is scheduled right now, what is planned next today, what they
// tracked recently – and a search over them.
//
// A record counts only where the timer would start (modules/timetracking/time-tracking.ts):
// a database of this workspace with a "time" property the person may see
// and write, the database editable for them (not locked, not behind a
// journal PIN, not in an end-to-end encrypted space, not archived) and the
// record itself writable (record permissions, modules/record-access/row-access.ts).
import { and, desc, eq, inArray, isNull, like } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { cellText } from "@/modules/shared/cell-text";
import { ct } from "@/modules/platform/content-locale";
import { databaseSettings } from "@/modules/databases/database-settings-store";
import { doneRule, isDone } from "@/modules/database-model/database-settings-schema";
import { unwritableFieldIds } from "@/modules/record-access/field-access";
import { visibleFields } from "@/modules/database-model/visible-fields";
import { pageAccess, rank, recentTimers, sourceEvents, url, type WidgetEvent } from "@/modules/mobile/mobile-widgets";
import { archivedPageIds } from "@/modules/document-model/page-archive";
import { rowRoleResolver } from "@/modules/record-access/row-access";
import { searchWorkspace } from "@/modules/search/search-index";
import type { Field, Identity, Page, Role, Row, View } from "@/modules/shared/types";

export type TimeTarget = {
  pageId: string;
  rowId: string;
  fieldId: string;
  title: string;
  database: string;
  url: string;
  // Why it is offered: scheduled now, planned next today, tracked recently,
  // or found by the search.
  reason: "now" | "next" | "recent" | "search";
  // A timed entry's start (ms), for "10:30".
  startMs?: number | null;
};
export const MAX_SUGGESTIONS = 3;
// A point in time without an end (a due time) counts as "now" this long.
const NOW_WINDOW_MS = 30 * 60_000;
// Databases looked at for the suggestions, the most recently changed first.
const MAX_DATABASES = 25;

const clip = (text: string, max: number) => {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
};
const untitled = () => ct("Ohne Titel", "Untitled");

type Trackable = {
  page: Page;
  fieldId: string;
  fields: Field[];
  title: Field | undefined;
  views: View[];
  writable: (row: { id: string; access?: string; created_by?: string | null }) => boolean;
};

// The database as a place to track time on, or null.
export async function trackableDatabase(user: Identity, pageId: string, archived?: Set<string>): Promise<Trackable | null> {
  const access = await pageAccess(user, pageId);
  if (!access || access.page.kind !== "database" || access.locked || access.encrypted || access.page.locked) return null;
  if (rank[access.role] < 2 || archived?.has(pageId)) return null;
  const [raw] = await orm.select({ fields: databasesTable.fields, views: databasesTable.views }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1);
  const fields: Field[] = JSON.parse(raw?.fields || "[]");
  const shown = await visibleFields(user, access.page, fields);
  const unwritable = await unwritableFieldIds(user, access.page, fields);
  const time = shown.find((f) => f.type === "time" && !unwritable.has(f.id));
  if (!time) return null;
  const resolve = await rowRoleResolver(user, access.page, access.role);
  const title = fields[0] && shown.includes(fields[0]) ? fields[0] : undefined;
  return {
    page: access.page,
    fieldId: time.id,
    fields,
    title,
    views: JSON.parse(raw?.views || "[]"),
    writable: (row) => {
      const role: Role | null = resolve(row);
      return !!role && rank[role] >= 2;
    },
  };
}

// The workspace's databases with a time property the person may track on.
export async function trackableDatabases(user: Identity, workspaceId: string, max = MAX_DATABASES): Promise<Trackable[]> {
  const archived = await archivedPageIds(workspaceId);
  const out: Trackable[] = [];
  for (const { page_id } of await orm
    .select({ page_id: databasesTable.page_id })
    .from(databasesTable)
    .innerJoin(pagesTable, eq(pagesTable.id, databasesTable.page_id))
    .where(and(eq(pagesTable.workspace_id, workspaceId), isNull(pagesTable.deleted_at), like(databasesTable.fields, '%"type":"time"%')))
    .orderBy(desc(pagesTable.updated_at))
    .limit(200)) {
    const db = await trackableDatabase(user, page_id, archived);
    if (db) out.push(db);
    if (out.length >= max) break;
  }
  return out;
}

// What a record needs for the permission check and its title.
const ROW = { id: rowsTable.id, access: rowsTable.access, created_by: rowsTable.created_by, cells: rowsTable.cells };

type Candidate = Omit<TimeTarget, "reason" | "startMs"> & { startMs: number | null; endMs: number | null; timed: boolean };

// The suggestions, in order: scheduled now (latest start first), planned
// next today (earliest first, timed before all-day), tracked recently –
// each record once, never the one whose timer runs, at most `max`.
export function rankTimeSuggestions(input: {
  events: Candidate[];
  recent: Omit<TimeTarget, "reason">[];
  now: number;
  running?: { rowId: string } | null;
  max?: number;
}): TimeTarget[] {
  const { now, max = MAX_SUGGESTIONS } = input;
  const current = input.events
    .filter((e) => e.timed && e.startMs !== null && e.startMs <= now && now < Math.max(e.endMs ?? e.startMs, e.startMs + (e.endMs && e.endMs > e.startMs ? 0 : NOW_WINDOW_MS)))
    .sort((a, b) => b.startMs! - a.startMs!);
  const next = [
    ...input.events.filter((e) => e.timed && e.startMs !== null && e.startMs > now).sort((a, b) => a.startMs! - b.startMs!),
    ...input.events.filter((e) => !e.timed).sort((a, b) => a.title.localeCompare(b.title)),
  ];
  const out: TimeTarget[] = [];
  const seen = new Set<string>(input.running ? [input.running.rowId] : []);
  const add = (t: Omit<TimeTarget, "reason">, reason: TimeTarget["reason"]) => {
    if (out.length >= max || seen.has(t.rowId)) return;
    seen.add(t.rowId);
    out.push({ pageId: t.pageId, rowId: t.rowId, fieldId: t.fieldId, title: t.title, database: t.database, url: t.url, reason, ...(t.startMs != null && { startMs: t.startMs }) });
  };
  for (const e of current) add(e, "now");
  for (const e of next) add(e, "next");
  for (const r of input.recent) add(r, "recent");
  return out;
}

// Up to three suggestions for the widget, for this person and workspace.
export async function timeSuggestions(
  user: Identity,
  workspaceId: string,
  options: { today: string; zone: string; now: number; running?: { rowId: string } | null },
): Promise<TimeTarget[]> {
  const databases = await trackableDatabases(user, workspaceId);
  const byId = new Map(databases.map((d) => [d.page.id, d]));
  const events: Candidate[] = [];
  for (const db of databases) {
    // A calendar or timeline view first: its date and end date properties.
    const view = db.views.find((v) => v.type === "calendar" || v.type === "timeline");
    let today: WidgetEvent[];
    try {
      today = await sourceEvents(user, { pageId: db.page.id, viewId: view?.id }, [options.today], options.zone);
    } catch {
      continue;
    }
    if (!today.length) continue;
    const rows = await orm
      .select(ROW)
      .from(rowsTable)
      .where(and(eq(rowsTable.page_id, db.page.id), inArray(rowsTable.id, today.map((e) => e.rowId))));
    const byRow = new Map(rows.map((r) => [r.id, r]));
    const rule = doneRule(db.fields, await databaseSettings(db.page.id));
    for (const e of today) {
      const row = byRow.get(e.rowId);
      if (!row || !db.writable(row)) continue;
      // Done is done: nothing more to track.
      const cells: Row["cells"] = JSON.parse(row.cells || "{}");
      if (isDone(rule, cells)) continue;
      events.push({
        pageId: db.page.id,
        rowId: e.rowId,
        fieldId: db.fieldId,
        title: e.title || untitled(),
        database: clip(db.page.title || untitled(), 40),
        url: e.url,
        startMs: e.startMs,
        endMs: e.endMs,
        timed: e.timed,
      });
    }
  }
  // Recently tracked: only records of this workspace still trackable now.
  const recent: Omit<TimeTarget, "reason">[] = [];
  for (const r of await recentTimers(user, 12)) {
    const db = byId.get(r.pageId) ?? (await trackableInWorkspace(user, workspaceId, r.pageId));
    if (!db || db.fieldId !== r.fieldId) continue;
    const [row] = await orm
      .select({ id: rowsTable.id, access: rowsTable.access, created_by: rowsTable.created_by })
      .from(rowsTable)
      .where(and(eq(rowsTable.id, r.rowId), eq(rowsTable.page_id, r.pageId)))
      .limit(1);
    if (!row || !db.writable(row)) continue;
    recent.push({ pageId: r.pageId, rowId: r.rowId, fieldId: r.fieldId, title: r.title, database: r.database, url: url(r.pageId, r.rowId) });
  }
  return rankTimeSuggestions({ events, recent, now: options.now, running: options.running });
}

async function trackableInWorkspace(user: Identity, workspaceId: string, pageId: string) {
  const [page] = await orm
    .select({ workspace_id: pagesTable.workspace_id })
    .from(pagesTable)
    .where(and(eq(pagesTable.id, pageId), isNull(pagesTable.deleted_at)))
    .limit(1);
  if (page?.workspace_id !== workspaceId) return null;
  return await trackableDatabase(user, pageId, await archivedPageIds(workspaceId));
}

// Records to track on whose title or text matches `query` (the full-text
// search, modules/search/search-index.ts), at most `max`.
export async function searchTimeTargets(user: Identity, workspaceId: string, query: string, max = 8): Promise<TimeTarget[]> {
  const q = query.trim().slice(0, 200);
  if (!q) return [];
  const hits = (await searchWorkspace(user, workspaceId, q, { kind: "row", excludeDays: true })).filter((h) => h.kind === "row" && h.rowId);
  const archived = await archivedPageIds(workspaceId);
  const databases = new Map<string, Trackable | null>();
  const out: TimeTarget[] = [];
  for (const hit of hits) {
    if (out.length >= max) break;
    if (!databases.has(hit.id)) databases.set(hit.id, await trackableDatabase(user, hit.id, archived));
    const db = databases.get(hit.id);
    if (!db || db.page.workspace_id !== workspaceId) continue;
    const [row] = await orm
      .select(ROW)
      .from(rowsTable)
      .where(and(eq(rowsTable.id, hit.rowId!), eq(rowsTable.page_id, db.page.id)))
      .limit(1);
    if (!row || !db.writable(row)) continue;
    const cells: Row["cells"] = db.title ? JSON.parse(row.cells || "{}") : {};
    const title = db.title ? clip(cellText(cells[db.title.id]), 80) : "";
    out.push({
      pageId: db.page.id,
      rowId: row.id,
      fieldId: db.fieldId,
      title: title || untitled(),
      database: clip(db.page.title || untitled(), 40),
      url: url(db.page.id, row.id),
      reason: "search",
    });
  }
  return out;
}

