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
import { parseTiles, type Tile } from "@/modules/shared/dashboard-schema";
import type { Identity, Page } from "@/modules/shared/types";
import { mapAsync } from "@/modules/shared/each-async";

export async function dashboardTiles(pageId: string): Promise<Tile[]> {
  const d = dashboardsTable;
  return parseTiles((await orm.select({ tiles: d.tiles }).from(d).where(eq(d.page_id, pageId)).limit(1))[0]?.tiles);
}

// Copies the tiles of a duplicated or imported dashboard; sources that were
// copied along point to their copies.
export async function copyDashboard(from: Tile[], to: string, pageIds: Map<string, string>) {
  const tiles = from.map((t) => ("source" in t ? { ...t, source: pageIds.get(t.source) || t.source } : t.type === "flowlet" ? { ...t, bindings: movedBindings(t.bindings, pageIds) } : t));
  await orm
    .insert(dashboardsTable)
    .values({ page_id: to, tiles: JSON.stringify(tiles) })
    .onConflictDoUpdate({ target: dashboardsTable.page_id, set: { tiles: sql`excluded.tiles` } });
}

// A source page the person can read, in the dashboard's workspace and not
// behind a journal PIN; otherwise null.
export async function readableSource(user: Identity, dashboard: Page, id: string, kind: Page["kind"]) {
  try {
    const page = await requirePage(user, id);
    if (page.kind !== kind || page.workspace_id !== dashboard.workspace_id) return null;
    await requireUnlocked(user, page);
    return page;
  } catch {
    return null;
  }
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
    flowlet: ct("Flowlet", "Flowlet"),
  } satisfies Record<Tile["type"], string>;
  return await mapAsync(tiles, async (tile) => {
    const source =
      "source" in tile ? (await sourceTitle(tile.source, tile.type === "journal" ? "journal" : "database")) : null;
    return {
      title: tile.title || (tile.type === "flowlet" && tile.label) || labels[tile.type],
      kind: labels[tile.type],
      source: "source" in tile ? source || ct("Nicht verfügbar", "Not available") : null,
      text: tile.type === "text" ? tile.text : "",
    };
  });
}
