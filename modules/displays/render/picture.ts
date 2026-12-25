// The pictures of render models (docs/specs/displays.md §5, GET
// /api/display/media/{id}): uploaded images, whiteboards and what the
// server draws itself in a document (flow diagrams, draw.io, handwriting).
// A model names them by an opaque id (media-id.ts); renderMedia() checks
// again whether the person who assigned the content may still read what it
// names, then gives a PNG or JPEG at most as wide as asked for.
//
// Bounds: files up to 25 MB and 50 megapixels, one picture drawn at a time
// per process (decoding needs memory), the results kept for a while
// (CACHE_BYTES). SVG is drawn by librsvg without a browser; svg.ts prepares
// it, and nothing outside the picture is ever loaded.
import { createHash } from "node:crypto";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { Sharp } from "sharp";
import { one } from "@/modules/platform/db";
import { localeTag, translate } from "@/modules/i18n/i18n";
import { drawImageView } from "@/modules/files/image-view-render";
import { isPlainView, splitViewSource, viewQuery, viewSize, type ImageView } from "@/modules/shared/image-view";
import { sharpModule } from "@/modules/platform/sharp-module";
import { readUpload } from "@/modules/platform/storage";
import { contentTag } from "@/modules/platform/etag";
import { flowSourceSvg } from "@/modules/document-model/flow-diagram";
import { sanitizeDrawioSvg } from "@/modules/document-model/drawio-svg";
import { inkPicture } from "@/modules/notebooks/ink-export";
import { withLookups } from "@/modules/shared/resolve-ahead";
import { whiteboardSnapshotItems } from "@/modules/whiteboards/whiteboard";
import { isBoardFlowlet } from "@/modules/shared/flowlet-surfaces";
import { frameMembers } from "@/modules/whiteboards/whiteboard-frames";
import { connectorPoint } from "@/modules/whiteboards/whiteboard-model";
import { prepareBoardSvg, whiteboardSvg, type WhiteboardSvgContext } from "@/modules/whiteboards/whiteboard-svg";
import { mediaUrl, readMediaId, type MediaRef } from "./media-id";
import { rasterSvg, svgSize } from "./svg";
import { documentNodes } from "./nodes";
import { recordName } from "./record-name";
import { Reader, type MediaFile } from "./access";
import type { Page } from "@/modules/shared/types";
import type { MediaWidth, RenderContext } from "../types";

export const MEDIA_WIDTHS: readonly MediaWidth[] = [480, 960, 1920, 3840];
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_PIXELS = 50_000_000;
const MAX_SVG = 8 * 1024 * 1024;
// A board's embedded pictures.
const BOARD_PICTURES = 60,
  BOARD_PICTURE_EDGE = 1200;
const CACHE_BYTES = 32 * 1024 * 1024;
const IMAGES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/svg+xml"]);

export type ModelPicture = { imageUrl: string; width: number; height: number };
export type RenderedMedia = { bytes: Buffer; mime: string; etag: string };
export const stampOf = (...parts: string[]) => createHash("sha256").update(parts.join("\u0000")).digest("base64url").slice(0, 16);

// ---- Naming pictures ----

// An uploaded image as a page shows it; null when the display may not have
// it or cannot show it. Pictures of the web are never loaded.
export async function filePicture(reader: Reader, address: string, view: ImageView, source: string): Promise<ModelPicture | null> {
  const id = /^\/api\/files\/([0-9a-f-]{36})(?:[?#].*)?$/i.exec(address)?.[1];
  const file = id ? await reader.file(id, source) : null;
  if (!file || !IMAGES.has(file.mime) || file.size > MAX_FILE_BYTES) return null;
  const size = await fileSize(file);
  if (!size || size.width * size.height > MAX_PIXELS) return null;
  const shown = viewSize(size.width, size.height, view);
  return {
    imageUrl: mediaUrl({ kind: "file", host: reader.host, source, file: file.id, view: viewQuery(view), ...(!!file.content_key && { content: file.content_key }) }),
    width: Math.max(1, Math.round(shown.width)),
    height: Math.max(1, Math.round(shown.height)),
  };
}
// The size is stored with uploads (modules/files/image-placeholders.ts); older ones
// are read once and remembered by their content (#1659: a new version has
// another key).
const sizes = new Map<string, { width: number; height: number } | null>();
// What the size and the drawing of a file need: also a file as read for a
// person (modules/files/file-access.ts readableFile, the MCP whiteboard tools).
type ImageFile = Pick<MediaFile, "id" | "mime" | "size"> & Partial<Pick<MediaFile, "width" | "height" | "content_key">>;
export async function fileSize(file: ImageFile) {
  if (file.width && file.height) return { width: file.width, height: file.height };
  const key = file.content_key ?? file.id;
  if (sizes.has(key)) return sizes.get(key)!;
  const bytes = await readUpload(key);
  // Not here now (a bucket out of reach): asked again next time.
  if (!bytes) return null;
  let size: { width: number; height: number } | null = null;
  if (file.mime === "image/svg+xml") size = svgSize(bytes.toString("utf8"));
  else {
    const sharp = await sharpModule();
    const meta = sharp && (await metadataOf(sharp(bytes, { limitInputPixels: MAX_PIXELS })));
    if (meta) size = { width: meta.autoOrient?.width ?? meta.width, height: meta.autoOrient?.height ?? meta.height };
  }
  if (sizes.size > 5000) sizes.clear();
  sizes.set(key, size);
  return size;
}

async function metadataOf(image: Sharp) {
  try {
    return await image.metadata();
  } catch {
    return null;
  }
}

// `frame`: only that frame with what lies in it, as a slide shows it.
export async function boardPicture(reader: Reader, page: Page, frame = ""): Promise<ModelPicture | null> {
  const svg = await boardSvg(reader, page, false, frame);
  const size = svg && svgSize(svg);
  return size ? { imageUrl: mediaUrl({ kind: "board", host: reader.host, board: page.id, stamp: stampOf(svg), ...(!!frame && { frame }) }), ...size } : null;
}
// A flow diagram, a draw.io diagram or a drawing of a document.
export async function blockPicture(reader: Reader, node: PMNode, source: { pageId: string; rowId?: string }): Promise<ModelPicture | null> {
  const svg = await blockSvg(reader, node, source);
  const size = svg && svgSize(svg);
  if (!size) return null;
  return { imageUrl: mediaUrl({ kind: "block", host: reader.host, source: source.pageId, row: source.rowId ?? "", block: blockKey(node), stamp: stampOf(svg) }), ...size };
}
const blockKey = (node: PMNode) => stampOf(node.type.name, JSON.stringify(node.type.name === "drawBlock" ? node.attrs.id : [node.attrs.source, node.attrs.unit, node.attrs.svg]));

async function blockSvg(reader: Reader, node: PMNode, source: { pageId: string; rowId?: string }): Promise<string | null> {
  const { lang } = reader.ctx;
  let svg: string | null = null;
  if (node.type.name === "flowDiagram") svg = flowSourceSvg(String(node.attrs.source || ""), { unit: String(node.attrs.unit || ""), locale: localeTag(lang), t: translate(lang), fixedSize: true });
  else if (node.type.name === "drawioBlock") svg = sanitizeDrawioSvg(String(node.attrs.svg || "")) || null;
  else if (node.type.name === "drawBlock") {
    const page = await reader.source(source.pageId);
    svg = page && ((await inkPicture(page, node.attrs, source.rowId ? { row: source.rowId } : {}))?.svg ?? null);
  }
  return svg && svg.length <= MAX_SVG * 2 ? svg : null;
}
// The same block again, in the document as it is now.
async function findBlock(reader: Reader, ref: Extract<MediaRef, { kind: "block" }>): Promise<string | null> {
  const page = await reader.source(ref.source);
  if (!page) return null;
  if (ref.row && (page.kind !== "database" || (await recordName(reader, page, ref.row)) === null)) return null;
  const html = ref.row
    ? (await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", ref.row))?.html
    : (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", page.id))?.html;
  for await (const top of documentNodes(html || "")) {
    let found = top && wanted(top) && blockKey(top) === ref.block ? top : null;
    top?.descendants((node) => {
      if (!found && wanted(node) && blockKey(node) === ref.block) found = node;
      return !found;
    });
    if (found) return await blockSvg(reader, found, { pageId: page.id, ...(!!ref.row && { rowId: ref.row }) });
  }
  return null;
}
const wanted = (node: PMNode) => node.type.name === "flowDiagram" || node.type.name === "drawioBlock" || node.type.name === "drawBlock";

// A whiteboard as the exports draw it (modules/import-export/export-content.ts), with the
// names and pictures the display may show; "" for an empty board. Without
// `drawn` its pictures are only named: enough to tell whether it changed.
async function boardSvg(reader: Reader, page: Page, drawn: boolean, frame = ""): Promise<string> {
  // A Flowlet's frame (#1318) has no place on a display: left out.
  let items = (await whiteboardSnapshotItems(page)).filter((item) => !isBoardFlowlet(item));
  if (frame) {
    const own = items.find((item) => item.id === frame && item.type === "frame");
    // A frame that is gone, or left out of the presentation meanwhile.
    if (!own || own.presentHidden) return "";
    const byId = new Map(items.map((item) => [item.id, item]));
    const members = frameMembers(own, items, (end) => connectorPoint(end, byId));
    items = items.filter((item) => members.has(item.id));
  }
  const t = translate(reader.ctx.lang);
  let pictures = 0;
  const svg = await withLookups<WhiteboardSvgContext, string | null>(
    prepareBoardSvg({
      image: async (address) => {
        const id = /^\/api\/files\/([0-9a-f-]{36})/i.exec(address)?.[1];
        const file = id && pictures++ < BOARD_PICTURES ? await reader.file(id, page.id) : null;
        return file && (await boardImage(file, drawn));
      },
      page: async (id) => {
        const target = await reader.source(id);
        return target ? { title: target.title, kind: target.kind, icon: target.icon } : null;
      },
      record: async (databaseId, rowId) => {
        const database = await reader.source(databaseId);
        const title = database && (await recordName(reader, database, rowId));
        return title ? { title, database: database.title, icon: null } : null;
      },
      label: t,
    }),
    (lookups) => whiteboardSvg(items, lookups, ""),
  );
  return svg ?? "";
}
// A picture on a board as its SVG holds it, or only its name (see `drawn`);
// null for a file that is none.
export async function boardImage(file: ImageFile, drawn: boolean): Promise<string | null> {
  if (!IMAGES.has(file.mime) || file.mime === "image/svg+xml" || file.size > MAX_FILE_BYTES) return null;
  return drawn ? await embedded(file) : `data:,${file.content_key ?? file.id}`;
}
// A picture on a board, small enough that a board full of photos is drawn
// in reasonable memory.
async function embedded(file: ImageFile): Promise<string | null> {
  const sharp = await sharpModule(),
    bytes = await readUpload(file.content_key ?? file.id);
  if (!sharp || !bytes) return null;
  try {
    const image = sharp(bytes, { limitInputPixels: MAX_PIXELS, animated: false }).autoOrient().resize({ width: BOARD_PICTURE_EDGE, height: BOARD_PICTURE_EDGE, fit: "inside", withoutEnlargement: true });
    const jpeg = file.mime === "image/jpeg";
    return `data:image/${jpeg ? "jpeg" : "png"};base64,${(await (jpeg ? image.jpeg({ quality: 85 }) : image.png()).toBuffer()).toString("base64")}`;
  } catch {
    return null;
  }
}

// ---- Drawing them ----

type Drawn = { bytes: Buffer; mime: string };
const store: typeof globalThis & { flowplanDisplayMedia?: { kept: Map<string, Drawn>; size: number; queue: Promise<unknown>; running: Map<string, Promise<Drawn | null>> } } = globalThis;
const state = () => (store.flowplanDisplayMedia ??= { kept: new Map(), size: 0, queue: Promise.resolve(), running: new Map() });
export function forgetMedia() {
  store.flowplanDisplayMedia = undefined;
}
// Drawn once however many displays ask, one after the other.
export function drawnOnce(key: string, draw: () => Promise<Drawn | null>): Promise<Drawn | null> {
  const s = state();
  const kept = s.kept.get(key);
  if (kept) {
    s.kept.delete(key);
    s.kept.set(key, kept);
    return Promise.resolve(kept);
  }
  const running = s.running.get(key);
  if (running) return running;
  const job = s.queue
    .then(draw)
    .then((result) => {
      if (result && result.bytes.length <= CACHE_BYTES / 4) {
        s.kept.set(key, result);
        s.size += result.bytes.length;
        for (const [old, picture] of s.kept) {
          if (s.size <= CACHE_BYTES) break;
          s.kept.delete(old);
          s.size -= picture.bytes.length;
        }
      }
      return result;
    })
    .finally(() => s.running.delete(key));
  s.running.set(key, job);
  s.queue = Promise.allSettled([job]);
  return job;
}

// `allowed`: whether the display's playlist holds content with this host –
// the page of an item, or "file:<id>" (index.ts mediaHosts).
export async function mediaOf(id: string, width: MediaWidth, allowed: (host: string) => boolean, ctx: RenderContext): Promise<RenderedMedia | null> {
  const ref = readMediaId(id);
  if (!ref || !MEDIA_WIDTHS.includes(width) || !allowed(ref.host)) return null;
  const reader = new Reader(ctx, ref.host);
  // The rights as they are now, also for a picture kept from before.
  if (!ref.host.startsWith("file:") && !(await reader.page(ref.host))) return null;
  let draw: () => Promise<Drawn | null>;
  let key = id;
  if (ref.kind === "file") {
    const file = await reader.file(ref.file, ref.source);
    if (!file || !IMAGES.has(file.mime) || file.size > MAX_FILE_BYTES) return null;
    // An older id shows the file as it is now, kept under what it shows.
    if (file.content_key) key = `${id} ${file.content_key}`;
    draw = () => drawFile(file, ref.view, width);
  } else if (ref.kind === "board") {
    const page = await reader.source(ref.board);
    if (page?.kind !== "whiteboard") return null;
    // An older id shows the board as it is now, kept under what it shows.
    const outline = await boardSvg(reader, page, false, ref.frame);
    key = `${ref.board} ${ref.host} ${ctx.lang} ${stampOf(outline)}`;
    draw = async () => (outline ? await drawSvg(await boardSvg(reader, page, true, ref.frame), width) : blank(width));
  } else {
    const svg = await findBlock(reader, ref);
    if (!svg) return null;
    key = stampOf(svg);
    draw = () => drawSvg(svg, width);
  }
  key = `${key} ${width}`;
  const result = await drawnOnce(key, draw);
  return result && { ...result, etag: contentTag(`display-media-1 ${key}`) };
}

async function drawFile(file: MediaFile, query: string, width: number): Promise<Drawn | null> {
  const sharp = await sharpModule();
  let bytes = await readUpload(file.content_key ?? file.id);
  if (!sharp || !bytes) return null;
  if (file.mime === "image/svg+xml") return bytes.length <= MAX_SVG ? await drawSvg(bytes.toString("utf8"), width) : null;
  let mime = file.mime;
  const { view } = splitViewSource(`/?${query}`);
  if (!isPlainView(view)) {
    const cut = await drawImageView(bytes, mime, view, MAX_PIXELS);
    if (!cut) return null;
    ({ bytes, mime } = cut);
  }
  try {
    const image = sharp(bytes, { limitInputPixels: MAX_PIXELS, animated: false, failOn: "error" });
    const { hasAlpha } = await image.metadata();
    const sized = image.autoOrient().resize({ width, height: width * 2, fit: "inside", withoutEnlargement: true });
    // Photographs as JPEG, whatever they were uploaded as; the rest keeps
    // its sharp edges and transparency.
    if (mime === "image/jpeg" || (!hasAlpha && (mime === "image/webp" || mime === "image/avif"))) return { bytes: await sized.jpeg({ quality: 85 }).toBuffer(), mime: "image/jpeg" };
    return { bytes: await sized.png().toBuffer(), mime: "image/png" };
  } catch {
    return null;
  }
}
// Vector pictures are drawn as large as asked for (they stay sharp).
export async function drawSvg(svg: string, width: number): Promise<Drawn | null> {
  const sharp = await sharpModule();
  const own = svgSize(svg);
  if (!sharp || !own) return null;
  const scale = Math.min(width / own.width, (width * 2) / own.height, Math.sqrt(MAX_PIXELS / 2 / (own.width * own.height)));
  const w = Math.max(1, Math.round(own.width * scale)),
    h = Math.max(1, Math.round(own.height * scale));
  const ready = rasterSvg(svg, w, h);
  if (!ready) return null;
  try {
    return { bytes: await sharp(Buffer.from(ready), { limitInputPixels: MAX_PIXELS }).png().toBuffer(), mime: "image/png" };
  } catch {
    return null;
  }
}
// An empty whiteboard: an empty sheet.
export const BLANK = { width: 1600, height: 900 };
async function blank(width: number): Promise<Drawn | null> {
  const sharp = await sharpModule();
  return sharp && { bytes: await sharp({ create: { width, height: Math.round((width * BLANK.height) / BLANK.width), channels: 3, background: "#ffffff" } }).png().toBuffer(), mime: "image/png" };
}
export const blankBoard = (reader: Reader, page: Page): ModelPicture => ({ imageUrl: mediaUrl({ kind: "board", host: reader.host, board: page.id, stamp: "" }), ...BLANK });
