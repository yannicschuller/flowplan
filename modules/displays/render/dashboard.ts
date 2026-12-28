// A dashboard's tiles for a display (docs/specs/displays.md §6, Tile). The
// tiles are the page's own (modules/document-model/dashboard-schema.ts); every source is
// checked by itself (access.ts source()), and a tile that may not be shown
// says so and nothing else. Personal tiles – my tasks, recently changed,
// the journal's streak – never carry anything of the person who assigned
// the dashboard. A Flowlet's tile (#1318) is left out altogether: a display
// runs no foreign code and has no account a frame could ask as.
import { dashboardTiles } from "@/modules/document-model/dashboard-tiles";
import { errorMessage } from "@/modules/platform/error-message";
import type { Tile as StoredTile } from "@/modules/document-model/dashboard-schema";
import { markdownToHtml } from "@/modules/document-model/markdown-import";
import { board, calendar, chart, metric, openDatabase, recordTable, type Source } from "./records";
import { documentBlocks } from "./documents";
import { line } from "./format";
import type { Reader } from "./access";
import type { Page } from "@/modules/shared/types";
import type { Tile, TileData } from "../types";

const PERSONAL = new Set<StoredTile["type"]>(["tasks", "recent", "journal"]);
export const showsOnDisplay = (tile: StoredTile) => !PERSONAL.has(tile.type) && tile.type !== "flowlet" && tile.type !== "links";

export async function dashboard(reader: Reader, page: Page): Promise<{ tiles: Tile[] }> {
  const tiles: Tile[] = [];
  for (const tile of await dashboardTiles(page.id)) {
    // Nobody can follow a link on a display.
    if (tile.type === "flowlet" || tile.type === "links") continue;
    let shown: { title: string; data: TileData } | null = null;
    try {
      shown = showsOnDisplay(tile) ? await tileOf(reader, page, tile) : null;
    } catch (error) {
      // A failing source never takes the dashboard down nor tells why.
      console.error("Display: dashboard tile:", errorMessage(error));
    }
    tiles.push(shown ? { id: tile.id, size: tile.size, title: line(tile.title || shown.title, 120), ...shown.data } : { id: tile.id, size: tile.size, title: "", type: "unavailable" });
  }
  return { tiles };
}

// What a view shows in a tile: boards, calendars and charts as such,
// everything else (table, list, gallery, …) as a table.
async function viewTile(source: Source): Promise<TileData | null> {
  const { type } = source.view;
  if (type === "form" || type === "study" || type === "flowlet") return null;
  if (type === "board" || type === "sprint") {
    const body = await board(source);
    if (body) return { type: "board", ...body };
  }
  if (type === "calendar" || type === "timeline") {
    const body = await calendar(source);
    if (body) return { type: "calendar", ...body };
  }
  if (type === "chart") {
    const body = await chart(source, source.view.chart ?? { kind: "bar" });
    if (body) return body;
  }
  return await recordTable(source);
}

async function tileOf(reader: Reader, page: Page, tile: StoredTile): Promise<{ title: string; data: TileData } | null> {
  if (tile.type === "text") {
    const blocks = await documentBlocks(markdownToHtml(tile.text), reader, { source: { pageId: page.id }, maxBlocks: 80, maxText: 8000 });
    return { title: "", data: { type: "text", blocks } };
  }
  if (tile.type !== "view" && tile.type !== "number" && tile.type !== "chart") return null;
  const database = await reader.source(tile.source);
  if (database?.kind !== "database") return null;
  // A tile whose view is gone shows every record, as in the app – except a
  // view tile: its filter was the point.
  const source = (await openDatabase(reader, database, tile.view || undefined)) ?? (tile.type === "view" ? null : await openDatabase(reader, database));
  if (!source || (source.view.type === "form" && tile.type !== "view")) return null;
  if (tile.type === "view") {
    const data = await viewTile(source);
    return data && { title: database.title, data };
  }
  if (tile.type === "chart") {
    const data = await chart(source, { kind: tile.kind, aggregate: tile.aggregate, ...(!!tile.xField && { xField: tile.xField }), ...(!!tile.yField && { yField: tile.yField }) });
    return data && { title: database.title, data };
  }
  const result = await metric(source, tile.aggregate, tile.field);
  if (!result) return null;
  const caption = line(source.view.name || (tile.title ? database.title : ""), 120);
  return {
    title: database.title,
    data: {
      type: "number",
      text: result.text,
      value: result.value,
      ...(tile.target !== null && { target: tile.target }),
      ...(!!tile.target && result.value !== null && { progress: Math.max(0, Math.min(1, result.value / tile.target)) }),
      ...(!!caption && { caption }),
    },
  };
}
