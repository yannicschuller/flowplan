// Dashboard pages (modules/home/dashboard.ts): their stored tiles, read,
// copied with a duplicated or imported dashboard and summed up for exports,
// and the check every tile makes of its source (readableSource). The page
// tree, the archive and the exports call these; what a tile shows is
// computed in modules/home/dashboard.ts.
import { eq, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { dashboardsTable } from "@/modules/platform/db-schema/dashboards";
import { requirePage } from "@/modules/workspaces/permissions";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { ct } from "@/modules/platform/content-locale";
import { movedBindings } from "@/modules/shared/flowlet-surfaces";
import { parseTiles, tileSchema, type Tile } from "@/modules/document-model/dashboard-schema";
import type { Identity, Page } from "@/modules/shared/types";
import { filterAsync, flatMapAsync, mapAsync } from "@/modules/shared/each-async";

export async function dashboardTiles(pageId: string): Promise<Tile[]> {
  const d = dashboardsTable;
  return parseTiles((await orm.select({ tiles: d.tiles }).from(d).where(eq(d.page_id, pageId)).limit(1))[0]?.tiles);
}

// Whether a person may know of a page a tile names: readable, in the trash
// too, and not behind a journal PIN.
export async function mayKnow(user: Identity, id: string) {
  try {
    await requireUnlocked(user, await requirePage(user, id, false, true));
    return true;
  } catch {
    return false;
  }
}
// The tiles as this person may have them, for everything that leaves the
// server: without the links to pages they may not read (their names too),
// and of a tile over such a page only that it is there. `hidden` counts the
// links left out, by tile. saveDashboard() (modules/home/dashboard.ts) puts
// all of it back.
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

// Copies the tiles of a duplicated or imported dashboard; sources that were
// copied along point to their copies.
export async function copyDashboard(from: Tile[], to: string, pageIds: Map<string, string>) {
  const tiles = from.map((t) => ("source" in t ? { ...t, source: pageIds.get(t.source) || t.source } : t.type === "links" ? { ...t, links: t.links.map((l) => ({ ...l, page: pageIds.get(l.page) || l.page })) } : t.type === "flowlet" ? { ...t, bindings: movedBindings(t.bindings, pageIds) } : t));
  await orm
    .insert(dashboardsTable)
    .values({ page_id: to, tiles: JSON.stringify(tiles) })
    .onConflictDoUpdate({ target: dashboardsTable.page_id, set: { tiles: sql`excluded.tiles` } });
}

// A source page the person can read, in the dashboard's workspace and not
// behind a journal PIN; otherwise null.
export async function readableSource(user: Identity, dashboard: Page, id: string, kind?: Page["kind"]) {
  try {
    const page = await requirePage(user, id);
    if ((kind && page.kind !== kind) || page.workspace_id !== dashboard.workspace_id) return null;
    await requireUnlocked(user, page);
    return page;
  } catch {
    return null;
  }
}

type LinksTile = Extract<Tile, { type: "links" }>;
// The pages a "Page links" tile leads to, those in the trash left out.
export async function linkedPages(user: Identity, dashboard: Page, tile: LinksTile) {
  return await flatMapAsync([...new Set(tile.links.map((l) => l.page))], async (id) => {
    const page = await readableSource(user, dashboard, id);
    return page && !page.deleted_at ? [{ id: page.id, title: page.title, icon: page.icon, kind: page.kind }] : [];
  });
}
// The names of the links as a Markdown list, for exports.
async function linkList(user: Identity, page: Page, tile: LinksTile) {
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
  const labels = {
    view: ct("Datenbankansicht", "Database view"),
    number: ct("Kennzahl", "Metric"),
    chart: ct("Diagramm", "Chart"),
    journal: ct("Journal-Serie", "Journal streak"),
    tasks: ct("Meine fälligen Aufgaben", "My due tasks"),
    recent: ct("Zuletzt geändert", "Recently changed"),
    text: ct("Text", "Text"),
    links: ct("Seitenlinks", "Page links"),
    flowlet: ct("Flowlet", "Flowlet"),
  } satisfies Record<Tile["type"], string>;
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
