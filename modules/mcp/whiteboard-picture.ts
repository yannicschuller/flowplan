// A whiteboard as a PNG for an assistant (render_whiteboard, #1722,
// modules/mcp/mcp-whiteboard.ts): the board's SVG as the exports draw it
// (modules/whiteboards/whiteboard-svg.ts), drawn without a browser by the renderer of the
// displays (modules/displays/render/picture.ts, one picture at a time per
// process). Names and pictures on cards only as far as the person asking may
// read them; pictures of the web are never loaded. Texts wrap at estimated
// widths, emoji are left out.
import { database, rows } from "@/modules/databases/database-row";
import { HttpError } from "@/modules/platform/http-error";
import { cellText } from "@/modules/shared/cell-text";
import { ct } from "@/modules/platform/content-locale";
import { boardImage, drawnOnce, drawSvg, stampOf } from "@/modules/displays/render/picture";
import { svgSize } from "@/modules/displays/render/svg";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { recordWord } from "@/modules/import-export/export-content";
import { readableFile } from "@/modules/files/file-access";
import { requireUnlocked } from "@/modules/workspaces/page-lock-check";
import { requirePage } from "@/modules/workspaces/permissions";
import { withLookups } from "@/modules/shared/resolve-ahead";
import { visibleRows } from "@/modules/record-access/row-access";
import type { Identity, Page } from "@/modules/shared/types";
import { prepareBoardSvg, whiteboardSvg, type WhiteboardSvgContext } from "@/modules/whiteboards/whiteboard-svg";
import type { WhiteboardItem } from "@/modules/whiteboards/whiteboard-model";

export type Region = { x: number; y: number; w: number; h: number };
export type BoardPicture = { bytes: Buffer; mime: string; region: Region; width: number; height: number; leftOut: number };

// Embedded pictures are limited like on displays; small boards are not
// blown up beyond twice their size.
const PICTURES = 60,
  MAX_SCALE = 2;

// null when a lookup is refused, everything else is thrown.
const orNull = async <T>(ask: () => Promise<T>): Promise<T | null> => {
  try {
    return await ask();
  } catch (error) {
    if (error instanceof HttpError) return null;
    throw error;
  }
};

// The part of the board to draw, on a white sheet also where it is empty.
export function svgRegion(svg: string, region: Region): string {
  const at = svg.indexOf(">");
  const { x, y, w, h } = region;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${Math.round(w)}" height="${Math.round(h)}" role="img">` +
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#ffffff"/>${svg.slice(at + 1)}`
  );
}
const viewBox = (svg: string): Region => {
  const [x, y, w, h] = /viewBox="([^"]+)"/.exec(svg)![1].split(" ").map(Number);
  return { x, y, w, h };
};

// null for a board without anything to show.
export async function boardPicture(user: Identity, items: WhiteboardItem[], options: { region?: Region; width: number }): Promise<BoardPicture | null> {
  const pages = new Map<string, Promise<Page | null>>();
  const readable = (id: string) => {
    let found = pages.get(id);
    if (!found) {
      found = orNull(async () => {
        const page = await requirePage(user, id);
        await requireUnlocked(user, page);
        return (await isEncryptedPage(page)) ? null : page;
      });
      pages.set(id, found);
    }
    return found;
  };
  const tables = new Map<string, Promise<{ title: string; first: string; rows: Awaited<ReturnType<typeof rows>> } | null>>();
  const table = (id: string) => {
    let found = tables.get(id);
    if (!found) {
      found = (async () => {
        const page = await readable(id);
        if (page?.kind !== "database") return null;
        return { title: page.title, first: (await database(id)).fields[0]?.id || "title", rows: await visibleRows(user, page, await rows(id)) };
      })();
      tables.set(id, found);
    }
    return found;
  };
  const draw = async (drawn: boolean) => {
    let asked = 0,
      leftOut = 0;
    const svg = await withLookups<WhiteboardSvgContext, string | null>(
      prepareBoardSvg({
        image: async (address) => {
          const id = /^\/api\/files\/([0-9a-f-]{36})/i.exec(address)?.[1];
          const file = id && asked++ < PICTURES ? await orNull(() => readableFile(user, id)) : null;
          const picture = file && (await boardImage(file, drawn));
          if (!picture) leftOut++;
          return picture || null;
        },
        page: async (id) => {
          const page = await readable(id);
          return page ? { title: page.title, kind: page.kind, icon: page.icon } : null;
        },
        record: async (databaseId, rowId) => {
          const of = await table(databaseId);
          const row = of?.rows.find((r) => r.id === rowId);
          return of && row ? { title: cellText(row.cells[of.first]) || recordWord(), database: of.title, icon: row.icon } : null;
        },
        label: ct,
      }),
      (lookups) => whiteboardSvg(items, lookups, ""),
    );
    if (!svg) return null;
    return { svg: options.region ? svgRegion(svg, options.region) : svg, leftOut };
  };
  // First with its pictures only named: enough to know it drawn before.
  const outline = await draw(false);
  if (!outline) return null;
  const region = viewBox(outline.svg);
  const width = Math.max(1, Math.round(Math.min(options.width, region.w * MAX_SCALE)));
  const result = await drawnOnce(`mcp-board ${stampOf(outline.svg)} ${width}`, async () => {
    const whole = await draw(true);
    return whole ? await drawSvg(whole.svg, width) : null;
  });
  if (!result) throw new HttpError(503, "Das Whiteboard lässt sich gerade nicht als Bild zeichnen.");
  const size = pngSize(result.bytes) ?? svgSize(outline.svg)!;
  return { ...result, region, ...size, leftOut: outline.leftOut };
}
const pngSize = (bytes: Buffer) => (bytes.length > 24 && bytes.toString("latin1", 1, 4) === "PNG" ? { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) } : null);
