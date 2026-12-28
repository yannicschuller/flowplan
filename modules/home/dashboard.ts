// Dashboard pages (modules/document-model/dashboard-schema.ts): saving the tiles and computing
// what each tile shows for the person looking at it. Every tile checks its
// source like the source itself does (requirePage, visible records, journal
// locks); a tile the person may not see yields `{ available: false }` and
// nothing else – no title, no error text.
import { and, count, eq, isNull, sql } from "drizzle-orm";
import { all, nowText } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { dashboardsTable } from "@/modules/platform/db-schema/dashboards";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { notificationsTable } from "@/modules/platform/db-schema/notifications";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { spacesTable } from "@/modules/platform/db-schema/spaces";
import { HttpError } from "@/modules/platform/http-error";
import { pageRole } from "@/modules/workspaces/permissions";
import { visibleFields } from "@/modules/database-model/visible-fields";
import { queryDatabaseRows } from "@/modules/databases/database-query";
import { relatedData } from "@/modules/database-model/related-data";
import { databaseSettings } from "@/modules/databases/database-settings-store";
import { computeMetric } from "@/modules/databases/dashboard-metric";
import { defaultChart, type ChartConfig } from "@/modules/database-model/database-chart";
import { journalDayDetails } from "@/modules/journal/journal-extras";
import { journalLocked, lockedPageIds } from "@/modules/page-locks/page-locks";
import { myTaskLists } from "@/modules/tasks/task-badges";
import { ct } from "@/modules/platform/content-locale";
import { markdownToHtml } from "@/modules/import-export/markdown-import";
import { escaped } from "@/modules/document-model/document-server";
import { flowletPatchSchema, keepStored } from "@/modules/shared/flowlet-surfaces";
import { tilesSchema, type Tile, type TileLink } from "@/modules/document-model/dashboard-schema";
import type { Field, Identity, Page, Role, View } from "@/modules/shared/types";
import { filterAsync, flatMapAsync, mapAsync } from "@/modules/shared/each-async";
import { dashboardTiles, linkedPages, mayKnow, readableSource, shownTiles } from "@/modules/document-model/dashboard-tiles";

type LinksOf = Extract<Tile, { type: "links" }>;
// The links a person saved with those they cannot see put back, each behind
// the link it stood behind (or the nearest one before that is still there).
// Links to pages deleted for good go.
async function withHiddenLinks(user: Identity, next: LinksOf, stored: LinksOf): Promise<LinksOf> {
  const known = await mapAsync(stored.links, async (l) => await mayKnow(user, l.page));
  if (known.every(Boolean)) return next;
  const secret = new Set(stored.links.filter((_, i) => !known[i]).map((l) => l.page));
  const links = next.links.filter((l) => !secret.has(l.page));
  let previous: TileLink | null = null;
  for (const [i, link] of stored.links.entries()) {
    if (known[i]) {
      previous = links.find((l) => l.page === link.page) ?? previous;
      continue;
    }
    if (!(await orm.select({ id: pagesTable.id }).from(pagesTable).where(eq(pagesTable.id, link.page)).limit(1)).length) continue;
    links.splice(previous ? links.indexOf(previous) + 1 : 0, 0, link);
    previous = link;
  }
  return { ...next, links };
}

// Runs inside the command transaction; the caller checked editor rights and
// locks. `user`: whoever saves, to keep what they were not shown.
export async function saveDashboard(user: Identity | null, page: Page, input: Parameters<typeof tilesSchema.parse>[0]) {
  if (page.kind !== "dashboard") throw new HttpError(400, "Kein Dashboard.");
  // A Flowlet's state and bindings are changed by saveFlowletTile() only: a
  // tile that is there already keeps them, whatever copy of it was sent.
  const stored = new Map((await dashboardTiles(page.id)).map((t) => [t.id, t]));
  const tiles = tilesSchema.parse(await mapAsync(tilesSchema.parse(input), async (t) => {
    const before = stored.get(t.id);
    if (t.type === "flowlet") return keepStored(t, before?.type === "flowlet" ? before : undefined);
    if (!user || !before) return t;
    if (t.type === "links" && before.type === "links") return await withHiddenLinks(user, t, before);
    // The settings of a tile over a page they may not read stay as they are.
    if ("source" in t && "source" in before && t.type === before.type && t.source === before.source && !(await mayKnow(user, t.source)))
      return { ...before, size: t.size, title: t.title };
    return t;
  }));
  await orm
    .insert(dashboardsTable)
    .values({ page_id: page.id, tiles: JSON.stringify(tiles), updated_at: nowText() })
    .onConflictDoUpdate({ target: dashboardsTable.page_id, set: { tiles: sql`excluded.tiles`, updated_at: sql`excluded.updated_at` } });
  // Tile titles and texts in the page's document, for search and previews.
  // Nothing from the sources: those depend on who is looking.
  const html = tiles
    .map((t) => (t.title ? `<h2>${escaped(t.title)}</h2>` : "") + (t.type === "text" ? markdownToHtml(t.text) : ""))
    .join("");
  await orm
    .insert(documentsTable)
    .values({ page_id: page.id, html })
    .onConflictDoUpdate({ target: documentsTable.page_id, set: { html: sql`excluded.html`, updated_at: nowText() } });
  await orm.update(pagesTable).set({ updated_at: nowText() }).where(eq(pagesTable.id, page.id));
  return { tiles: user ? (await shownTiles(user, tiles)).tiles : tiles };
}

// dashboard.flowlet {pageId, tileId, data?, bindings?}: the state of one
// Flowlet tile (its frame changed it) or its data sources. In the command's
// transaction, like saveDashboard.
export async function saveFlowletTile(page: Page, input: { tileId?: unknown; data?: unknown; bindings?: unknown }) {
  if (page.kind !== "dashboard") throw new HttpError(400, "Kein Dashboard.");
  const patch = flowletPatchSchema.parse({ data: input.data, bindings: input.bindings });
  const tiles = await dashboardTiles(page.id);
  const tile = tiles.find((t) => t.id === input.tileId);
  if (tile?.type !== "flowlet") throw new HttpError(404, "Kachel nicht gefunden.");
  if (patch.data !== undefined) tile.data = patch.data;
  if (patch.bindings !== undefined) tile.bindings = patch.bindings;
  const updated_at = nowText();
  await orm.update(dashboardsTable).set({ tiles: JSON.stringify(tiles), updated_at }).where(eq(dashboardsTable.page_id, page.id));
  await orm.update(pagesTable).set({ updated_at }).where(eq(pagesTable.id, page.id));
  return { ok: true };
}

const unavailable = { available: false as const };
async function databaseOf(pageId: string) {
  const [raw] = await orm.select({ fields: databasesTable.fields, views: databasesTable.views }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1);
  if (!raw) return null;
  const fields: Field[] = JSON.parse(raw.fields);
  const views: View[] = JSON.parse(raw.views);
  return { fields, views };
}
const allRecords: View = { id: "all", name: "", type: "table", filters: [], sorts: [] };

async function tileData(user: Identity, dashboard: Page, tile: Tile, cache: { locked?: Set<string> }) {
  switch (tile.type) {
    case "view": {
      const page = await readableSource(user, dashboard, tile.source, "database");
      const db = page && await databaseOf(page.id);
      if (!page || !db) return unavailable;
      const view = db.views.find((v) => v.id === tile.view && v.type !== "form");
      return { available: true, title: page.title, icon: page.icon, view: view?.id || "", viewName: view?.name || "", role: await pageRole(user, page) };
    }
    case "number": {
      const page = await readableSource(user, dashboard, tile.source, "database");
      if (!page) return unavailable;
      const metric = await computeMetric(user, { source: page.id, view: tile.view, aggregate: tile.aggregate, field: tile.field }, tile.target);
      const progress =
        tile.target && metric.value !== null ? Math.max(0, Math.min(1, metric.value / tile.target)) : null;
      return { available: true, ...metric, target: tile.target, progress };
    }
    case "chart": {
      const page = await readableSource(user, dashboard, tile.source, "database");
      const db = page && await databaseOf(page.id);
      if (!page || !db) return unavailable;
      const source = db.views.find((v) => v.id === tile.view && v.type !== "form") || allRecords;
      const { related, relatedSchemas } = await relatedData(user, page);
      // The view's filter on the server (modules/databases/database-query.ts).
      const shown = (await queryDatabaseRows(user, page, db.fields, source, { related: { related, relatedSchemas } })).rows;
      // Only the properties this person may read: names, choices and
      // formulas of hidden ones stay out (modules/record-access/field-access.ts).
      const fields = await visibleFields(user, page, db.fields);
      const readable = (id?: string) => (id && fields.some((f) => f.id === id) ? id : undefined);
      const base = defaultChart(fields);
      const xField = readable(tile.xField) || base.xField;
      // Further values or series over hidden properties are left out.
      const measures = tile.kind === "donut" ? [] : (tile.measures ?? []).filter((m) => readable(m.field));
      const seriesField = tile.kind === "donut" || measures.length || tile.seriesField === xField ? undefined : readable(tile.seriesField);
      const chart: ChartConfig = {
        ...base,
        kind: tile.kind,
        xField,
        aggregate: tile.aggregate,
        ...(tile.aggregate !== "count" && !!readable(tile.yField) && { yField: tile.yField }),
        ...(measures.length > 0 && { measures }),
        ...(!!seriesField && { seriesField, seriesMode: tile.seriesMode }),
        showLegend: tile.kind === "donut" || measures.length > 0 || !!seriesField,
      };
      // The chart view draws these rows as they are; the database's own
      // records are in `rows`, related ones (relations, rollups) in `related`.
      return {
        available: true,
        title: page.title,
        fields,
        rows: shown,
        related: { ...related, [page.id]: shown },
        // What the names in groups come from: a rollup's listed values, sprints.
        ...(fields.some((f) => f.type === "rollup") && { schemas: relatedSchemas }),
        ...(fields.some((f) => f.type === "sprint") && { sprints: (await databaseSettings(page.id)).sprints ?? [] }),
        // The filters did their work above: they may name values of
        // properties this person cannot see.
        view: { id: tile.id, name: tile.title || source.name, type: "chart", filters: [], sorts: [], chart } satisfies View,
      };
    }
    case "journal": {
      const page = await readableSource(user, dashboard, tile.source, "journal");
      if (!page) return unavailable;
      // Days that count for the streak: something written or tracked, as
      // the journal page counts them (modules/journal/ui/journal-view.tsx).
      const days = (await journalDayDetails(page.id))
        .slice(0, 400)
        .map((d) => ({
          id: d.id,
          date: d.journal_date,
          written: d.words > 0 || Object.keys(d.values).length > 0 || !!d.image,
          excerpt: d.excerpt.slice(0, 120),
        }));
      return { available: true, title: page.title, journalId: page.id, days };
    }
    case "tasks": {
      // "Meine Aufgaben" with a due date; the browser picks today and earlier.
      // As My tasks (#1019): the tasks from documents and the open records
      // of task databases given to the person (not of end-to-end encrypted
      // spaces, whose titles the server cannot show).
      const lists = await myTaskLists(user, dashboard.workspace_id, "dated");
      const encrypted = new Map<string, boolean>();
      const records = await filterAsync(lists.records, async (r) => {
        if (!encrypted.has(r.spaceId)) {
          const [space] = await orm.select({ e: spacesTable.encrypted }).from(spacesTable).where(eq(spacesTable.id, r.spaceId)).limit(1);
          encrypted.set(r.spaceId, !!space?.e);
        }
        return !encrypted.get(r.spaceId);
      });
      const tasks = [
        ...lists.tasks.filter((t) => t.due && !t.checked),
        ...records.map((r) => ({ pageId: r.pageId, rowId: r.rowId, index: 0, text: r.title || ct("Ohne Titel", "Untitled"), due: r.due, dueAt: r.dueAt, title: r.database, icon: r.icon })),
      ].sort((a, b) => (a.due ?? "").localeCompare(b.due ?? ""));
      return { available: true, tasks: tasks.slice(0, 100) };
    }
    case "recent": {
      cache.locked ??= (await lockedPageIds(user, dashboard.workspace_id));
      // Raw: read as a Page.
      const pages = (await filterAsync(await all<Page>(
        "SELECT * FROM pages WHERE workspace_id=? AND deleted_at IS NULL AND synced=0 ORDER BY updated_at DESC LIMIT 300",
        dashboard.workspace_id,
      ), async (p) => p.id !== dashboard.id && !cache.locked!.has(p.id) && !!(await pageRole(user, p)) && !(await journalLocked(user, p))))
        .slice(0, tile.limit)
        .map((p) => ({ id: p.id, title: p.title, icon: p.icon, kind: p.kind, updated_at: p.updated_at }));
      const n = notificationsTable;
      const [{ unread }] = await orm
        .select({ unread: count() })
        .from(n)
        .where(and(eq(n.user_id, user.id), isNull(n.read_at), isNull(n.push_only)));
      return { available: true, pages, unread };
    }
    // Only pages the person may read; the others are not even counted.
    case "links":
      return { available: true, pages: await linkedPages(user, dashboard, tile) };
    case "text":
      return { available: true, html: markdownToHtml(tile.text) };
    // Its frame asks for itself (modules/flowlets/ui/flowlet-host.tsx), with the
    // reader's own rights.
    case "flowlet":
      return { available: true };
  }
}

export type DashboardSources = {
  databases: { id: string; title: string; views: { id: string; name: string; type: View["type"] }[]; fields: { id: string; name: string; type: Field["type"] }[] }[];
  journals: { id: string; title: string }[];
};
// What an editor can choose from: readable databases and journals of the workspace.
export async function dashboardSources(user: Identity, dashboard: Page): Promise<DashboardSources> {
  // Raw: read as a Page.
  const pages = await filterAsync(await all<Page>(
    "SELECT * FROM pages WHERE workspace_id=? AND deleted_at IS NULL AND kind IN ('database','journal') ORDER BY title",
    dashboard.workspace_id,
  ), async (p) => await readableSource(user, dashboard, p.id, p.kind));
  return {
    databases: await flatMapAsync(pages
      .filter((p) => p.kind === "database"), async (p) => {
        const db = await databaseOf(p.id);
        if (!db) return [];
        return [
          {
            id: p.id,
            title: p.title,
            views: db.views.filter((v) => v.type !== "form").map((v) => ({ id: v.id, name: v.name, type: v.type })),
            fields: (await visibleFields(user, p, db.fields)).map((f) => ({ id: f.id, name: f.name, type: f.type })),
          },
        ];
      }),
    journals: pages.filter((p) => p.kind === "journal").map((p) => ({ id: p.id, title: p.title })),
  };
}

// Tiles with their data for this person; editors also get the sources.
export async function dashboardData(user: Identity, page: Page, role: Role | null) {
  const { tiles, hidden } = await shownTiles(user, await dashboardTiles(page.id));
  const edits = !!role && role !== "viewer";
  const cache = {};
  const data: Record<string, Awaited<ReturnType<typeof tileData>> & { hidden?: number }> = {};
  for (const tile of tiles) {
    try {
      data[tile.id] = await tileData(user, page, tile, cache);
    } catch {
      // A failing source never takes the dashboard down nor tells why.
      data[tile.id] = unavailable;
    }
    // Who edits learns that something is there, not what.
    if (edits && hidden[tile.id]) data[tile.id] = { ...data[tile.id], hidden: hidden[tile.id] };
  }
  return {
    tiles,
    data,
    ...(edits && { sources: await dashboardSources(user, page) }),
  };
}
