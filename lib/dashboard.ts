// Dashboard pages (lib/dashboard-schema.ts): saving the tiles and computing
// what each tile shows for the person looking at it. Every tile checks its
// source like the source itself does (requirePage, visible records, journal
// locks); a tile the person may not see yields `{ available: false }` and
// nothing else – no title, no error text.
import { all, one, run, nowText } from "./db";
import { HttpError } from "./auth";
import { pageRole, requirePage } from "./permissions";
import { visibleFields } from "./field-access";
import { queryDatabaseRows } from "./database-query";
import { relatedForRows, rollupSchemas } from "./related-data";
import { databaseSettings } from "./database-settings";
import { computeMetric } from "./dashboard-metric";
import { listsValues } from "./rollups";
import { defaultChart, type ChartConfig } from "./database-chart";
import { journalDayDetails, journalLocked, lockedPageIds, requireUnlocked } from "./journal-extras";
import { myTaskLists } from "./task-badges";
import { markdownToHtml } from "./markdown-import";
import { escaped } from "./document-server";
import { ct } from "./content-locale";
import { flowletPatchSchema, keepStored, movedBindings } from "./flowlet-surfaces";
import { parseTiles, tileSchema, tilesSchema, type Tile, type TileLink } from "./dashboard-schema";
import type { Field, Identity, Page, Role, Row, View } from "./types";
import { filterAsync, flatMapAsync, mapAsync } from "./each-async";
import { excerpt } from "./excerpt";

export async function dashboardTiles(pageId: string): Promise<Tile[]> {
  return parseTiles((await one<{ tiles: string }>("SELECT tiles FROM dashboards WHERE page_id=?", pageId))?.tiles);
}

// Whether a person may know of a page a tile names: readable, in the trash
// too, and not behind a journal PIN.
async function mayKnow(user: Identity, id: string) {
  try {
    await requireUnlocked(user, await requirePage(user, id, false, true));
    return true;
  } catch {
    return false;
  }
}
type LinksOf = Extract<Tile, { type: "links" }>;
// The tiles as this person may have them, for everything that leaves the
// server: without the links to pages they may not read (their names too),
// and of a tile over such a page only that it is there. `hidden` counts the
// links left out, by tile. saveDashboard() puts all of it back.
export async function shownTiles(user: Identity, tiles: Tile[]): Promise<{ tiles: Tile[]; hidden: Record<string, number> }> {
  const hidden: Record<string, number> = {};
  const shown = await mapAsync(tiles, async (tile) => {
    if (tile.type === "links") {
      const links = await filterAsync(tile.links, async (l) => await mayKnow(user, l.page));
      if (links.length < tile.links.length) hidden[tile.id] = tile.links.length - links.length;
      return { ...tile, links };
    }
    if (!("source" in tile) || (await mayKnow(user, tile.source))) return tile;
    const { id, type, size, title, source } = tile;
    return tileSchema.parse({ id, type, size, title, source });
  });
  return { tiles: shown, hidden };
}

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
    if (!(await one("SELECT id FROM pages WHERE id=?", link.page))) continue;
    links.splice(previous ? links.indexOf(previous) + 1 : 0, 0, link);
    previous = link;
  }
  return { ...next, links };
}

// Runs inside the command transaction; the caller checked editor rights and
// locks. `user`: whoever saves, to keep what they were not shown.
export async function saveDashboard(user: Identity | null, page: Page, input: unknown) {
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
  await run(
    "INSERT INTO dashboards(page_id,tiles,updated_at) VALUES(?,?,?) ON CONFLICT(page_id) DO UPDATE SET tiles=excluded.tiles,updated_at=excluded.updated_at",
    page.id,
    JSON.stringify(tiles), nowText(),
  );
  // Tile titles and texts in the page's document, for search and previews.
  // Nothing from the sources: those depend on who is looking.
  const html = tiles
    .map((t) => (t.title ? `<h2>${escaped(t.title)}</h2>` : "") + (t.type === "text" ? markdownToHtml(t.text) : ""))
    .join("");
  await run(
    "INSERT INTO documents(page_id,html) VALUES(?,?) ON CONFLICT(page_id) DO UPDATE SET html=excluded.html,updated_at=?",
    page.id,
    html, nowText(),
  );
  await run("UPDATE pages SET updated_at=? WHERE id=?", nowText(), page.id);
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
  await run("UPDATE dashboards SET tiles=?,updated_at=? WHERE page_id=?", JSON.stringify(tiles), nowText(), page.id);
  await run("UPDATE pages SET updated_at=? WHERE id=?", nowText(), page.id);
  return { ok: true };
}

// Copies the tiles of a duplicated or imported dashboard; sources that were
// copied along point to their copies.
export async function copyDashboard(from: Tile[], to: string, pageIds: Map<string, string>) {
  const tiles = from.map((t) => ("source" in t ? { ...t, source: pageIds.get(t.source) || t.source } : t.type === "links" ? { ...t, links: t.links.map((l) => ({ ...l, page: pageIds.get(l.page) || l.page })) } : t.type === "flowlet" ? { ...t, bindings: movedBindings(t.bindings, pageIds) } : t));
  await run(
    "INSERT INTO dashboards(page_id,tiles) VALUES(?,?) ON CONFLICT(page_id) DO UPDATE SET tiles=excluded.tiles",
    to,
    JSON.stringify(tiles),
  );
}

const unavailable = { available: false as const };
// A source page the person can read, in the dashboard's workspace and not
// behind a journal PIN; otherwise null.
async function readableSource(user: Identity, dashboard: Page, id: string, kind?: Page["kind"]) {
  try {
    const page = await requirePage(user, id);
    if ((kind && page.kind !== kind) || page.workspace_id !== dashboard.workspace_id) return null;
    await requireUnlocked(user, page);
    return page;
  } catch {
    return null;
  }
}
async function databaseOf(pageId: string) {
  const raw = await one<{ fields: string; views: string }>("SELECT fields,views FROM databases WHERE page_id=?", pageId);
  return raw ? { fields: JSON.parse(raw.fields) as Field[], views: JSON.parse(raw.views) as View[] } : null;
}
const allRecords: View = { id: "all", name: "", type: "table", filters: [], sorts: [] };

// The pages a "Page links" tile leads to, those in the trash left out.
async function linkedPages(user: Identity, dashboard: Page, tile: Extract<Tile, { type: "links" }>) {
  return await flatMapAsync([...new Set(tile.links.map((l) => l.page))], async (id) => {
    const page = await readableSource(user, dashboard, id);
    return page && !page.deleted_at ? [{ id: page.id, title: page.title, icon: page.icon, kind: page.kind }] : [];
  });
}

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
      // Only the properties this person may read: names, choices and
      // formulas of hidden ones stay out (lib/field-access.ts).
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
        ...(tile.aggregate !== "count" && readable(tile.yField) ? { yField: tile.yField } : {}),
        ...(measures.length ? { measures } : {}),
        ...(seriesField ? { seriesField, seriesMode: tile.seriesMode } : {}),
        showLegend: tile.kind === "donut" || measures.length > 0 || !!seriesField,
      };
      // The chart draws these records as they are, and needs of each the
      // values it shows and the title: a database of thousands of records
      // is many megabytes otherwise. The view's filter on the server
      // (lib/database-query.ts).
      const drawn = fields.filter((f) => [chart.xField, chart.yField, chart.seriesField, ...measures.map((m) => m.field)].includes(f.id));
      const used = [...new Set(["title", ...(fields[0] ? [fields[0].id] : []), ...drawn.map((f) => f.id)])];
      const shown = (await queryDatabaseRows(user, page, db.fields, source, { cells: used, computeOnly: used })).rows;
      // Of related records the names of the groups and series.
      const grouped = drawn.filter((f) => f.id === chart.xField || f.id === chart.seriesField);
      const { related, relatedSchemas } = await relatedForRows(user, page, fields, shown, {
        only: new Set(grouped.filter((f) => f.type === "rollup" && listsValues(f)).map((f) => f.id)),
        named: grouped.filter((f) => f.type === "relation"),
      });
      const schemas = { ...(await rollupSchemas(user, page, fields, drawn)), ...relatedSchemas };
      const withCells = (ids: string[]) => (r: Pick<Row, "id" | "cells">) => ({ id: r.id, cells: Object.fromEntries(ids.filter((id) => Object.hasOwn(r.cells, id)).map((id) => [id, r.cells[id]])) });
      return {
        available: true,
        title: page.title,
        fields,
        rows: shown.map(withCells(used)),
        related: Object.fromEntries(Object.entries(related).map(([id, records]) => [id, records.map(withCells([...new Set(["title", relatedSchemas[id]?.[0]?.id ?? "title"])]))])),
        // What the names in groups come from: a rollup's listed values, the
        // title property of linked records (it may be a person), sprints.
        ...(drawn.some((f) => f.type === "rollup") ? { schemas } : Object.keys(relatedSchemas).length ? { schemas: Object.fromEntries(Object.entries(relatedSchemas).map(([id, own]) => [id, own.slice(0, 1)])) } : {}),
        ...(fields.some((f) => f.type === "sprint") ? { sprints: (await databaseSettings(page.id)).sprints ?? [] } : {}),
        // The filters did their work above: they may name values of
        // properties this person cannot see.
        view: { id: tile.id, name: tile.title || source.name, type: "chart", filters: [], sorts: [], chart } satisfies View,
      };
    }
    case "journal": {
      const page = await readableSource(user, dashboard, tile.source, "journal");
      if (!page) return unavailable;
      // Days that count for the streak: something written or tracked, as
      // the journal page counts them (components/journal-view.tsx).
      const days = (await journalDayDetails(user, page.id, 400))
        .map((d) => ({
          id: d.id,
          date: d.journal_date,
          written: d.words > 0 || Object.keys(d.values).length > 0 || !!d.image,
          excerpt: excerpt(d.excerpt, 120),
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
        if (!encrypted.has(r.spaceId)) encrypted.set(r.spaceId, !!(await one<{ e: number }>("SELECT COALESCE(encrypted,0) e FROM spaces WHERE id=?", r.spaceId))?.e);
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
      const pages = (await filterAsync(await all<Page>(
        "SELECT * FROM pages WHERE workspace_id=? AND deleted_at IS NULL AND synced=0 ORDER BY updated_at DESC LIMIT 300",
        dashboard.workspace_id,
      ), async (p) => p.id !== dashboard.id && !cache.locked!.has(p.id) && !!(await pageRole(user, p)) && !(await journalLocked(user, p))))
        .slice(0, tile.limit)
        .map((p) => ({ id: p.id, title: p.title, icon: p.icon, kind: p.kind, updated_at: p.updated_at }));
      const unread = (await one<{ n: number }>(
        "SELECT COUNT(*) n FROM notifications WHERE user_id=? AND read_at IS NULL AND push_only IS NULL",
        user.id,
      ))!.n;
      return { available: true, pages, unread };
    }
    // Only pages the person may read; the others are not even counted.
    case "links":
      return { available: true, pages: await linkedPages(user, dashboard, tile) };
    case "text":
      return { available: true, html: markdownToHtml(tile.text) };
    // Its frame asks for itself (components/flowlet-host.tsx), with the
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
  const data: Record<string, unknown> = {};
  for (const tile of tiles) {
    try {
      data[tile.id] = await tileData(user, page, tile, cache);
    } catch {
      // A failing source never takes the dashboard down nor tells why.
      data[tile.id] = unavailable;
    }
    // Who edits learns that something is there, not what.
    if (edits && hidden[tile.id]) data[tile.id] = { ...(data[tile.id] as object), hidden: hidden[tile.id] };
  }
  return {
    tiles,
    data,
    ...(edits ? { sources: await dashboardSources(user, page) } : {}),
  };
}

// The names of the links as a Markdown list, for exports.
async function linkList(user: Identity, page: Page, tile: Extract<Tile, { type: "links" }>) {
  const pages = await linkedPages(user, page, tile);
  return tile.links
    .flatMap((l) => {
      const target = pages.find((p) => p.id === l.page);
      return target ? [`- ${(l.label || target.title || ct("Ohne Titel", "Untitled")).replace(/[\\`*_[\]<>]/g, "\\$&")}`] : [];
    })
    .join("\n");
}

// A plain summary for exports (Markdown, PDF …): what each tile shows,
// sources named only when the exporting person can read them.
export async function dashboardSummary(user: Identity, page: Page) {
  const tiles = await dashboardTiles(page.id);
  const sourceTitle = async (id: string, kind: Page["kind"]) => (await readableSource(user, page, id, kind))?.title || null;
  const labels: Record<Tile["type"], string> = {
    view: ct("Datenbankansicht", "Database view"),
    number: ct("Kennzahl", "Metric"),
    chart: ct("Diagramm", "Chart"),
    journal: ct("Journal-Serie", "Journal streak"),
    tasks: ct("Meine fälligen Aufgaben", "My due tasks"),
    recent: ct("Zuletzt geändert", "Recently changed"),
    text: ct("Text", "Text"),
    links: ct("Seitenlinks", "Page links"),
    flowlet: ct("Flowlet", "Flowlet"),
  };
  return await mapAsync(tiles, async (tile) => {
    const source =
      "source" in tile ? (await sourceTitle(tile.source, tile.type === "journal" ? "journal" : "database")) : null;
    return {
      title: tile.title || (tile.type === "flowlet" && tile.label) || labels[tile.type],
      kind: labels[tile.type],
      source: "source" in tile ? source || ct("Nicht verfügbar", "Not available") : null,
      text: tile.type === "text" ? tile.text : tile.type === "links" ? await linkList(user, page, tile) : "",
    };
  });
}
