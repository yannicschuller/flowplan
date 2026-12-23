// What a display shows (docs/specs/displays.md §5, #1474): the items of its
// playlist as render models and pictures. The display itself has no
// rights: everything is read as the person who assigned it, narrowed as
// access.ts describes, and checked again on every read – content that may
// not be shown any more is `unavailable`, never an error.
//
//   checkContent    before an item is saved: may it be shown at all?
//   renderContent   the item's model; `rev` is a hash of what it shows
//   renderMedia     a picture a model named
//   documentBlocks  a stored document as blocks (also slides, live notes)
import { openRooms } from "@/modules/rooms/store";
import { createHash } from "node:crypto";
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { ensureCatalog } from "@/modules/i18n/i18n-catalogs-server";
import { withContentLocale } from "@/modules/platform/content-locale";
import { withReadMemo } from "@/modules/platform/read-memo";
import { one } from "@/modules/platform/db";
import { PLAIN_VIEW } from "@/modules/shared/image-view";
import { markdownToHtml } from "@/modules/document-model/markdown-import";
import { dashboardTiles } from "@/modules/document-model/dashboard-tiles";
import { roomPlan } from "@/modules/rooms";
import { DISPLAY_PERSONAL, DISPLAY_UNSUITABLE, Reader } from "./access";
import { announcements } from "./announcements";
import { board, boardGroup, calendar, calendarPlace, databaseChanged, databaseViews, openDatabase } from "./records";
import { dashboard, showsOnDisplay } from "./dashboard";
import { documentBlocks } from "./documents";
import { blankBoard, boardPicture, filePicture, mediaOf, type RenderedMedia } from "./picture";
import { line, millis, opaqueId } from "./format";
import type { Page } from "@/modules/shared/types";
import type { DisplayBodies, DisplayItemType, MediaWidth, RenderContext, RenderedContent } from "../types";

export { documentBlocks, nodeBlocks, type DocumentOptions } from "./documents";
export { slideDeck, type SlideDeck } from "./slides";
export { Reader } from "./access";
export { MEDIA_WIDTHS, type RenderedMedia } from "./picture";

const KINDS = new Map<DisplayItemType, Page["kind"]>([
  ["dashboard", "dashboard"],
  ["board", "database"],
  ["calendar", "database"],
  ["announcements", "database"],
  ["page", "document"],
  ["picture", "whiteboard"],
]);
const LINE = 300;

// In the display's language, with the lookups of one pass remembered.
export async function within<T>(ctx: RenderContext, work: () => Promise<T>): Promise<T> {
  await ensureCatalog(ctx.lang);
  return await withContentLocale(ctx.lang, () => withReadMemo(work));
}
// An item's stored configuration, whatever its type: what is missing or of
// another shape is empty.
const text = z.preprocess((value) => (value === null || value === undefined ? "" : String(value)), z.string());
const filledText = z.string().refine((value) => !!value.trim());
const texts = z
  .array(z.unknown())
  .catch([])
  .transform((list) => list.flatMap((value) => filledText.safeParse(value).data ?? []));
const members = <T extends z.ZodType>(schema: T) => z.preprocess((value) => (z.util.isObject(value) ? value : {}), schema);
const itemConfig = members(
  z.object({
    pageId: text,
    viewId: text,
    roomIds: texts,
    headline: text,
    guests: texts,
    text,
    imageFileId: text,
    items: z.array(members(z.object({ title: text, text, qr: text }))).catch([]),
  }),
);
type RawConfig = z.input<typeof itemConfig>;

// The hosts of the pictures an item's model may name: renderMedia()'s
// `allowed` answers whether one of the display's items has the host.
export function mediaHosts(type: DisplayItemType, raw: RawConfig): string[] {
  if (type === "welcome") {
    const { imageFileId } = itemConfig.parse(raw);
    return imageFileId ? [`file:${imageFileId}`] : [];
  }
  return KINDS.has(type) ? [itemConfig.parse(raw).pageId] : [];
}

// The title of what would be shown; throws (404, 409) when the person
// may not or the display cannot show it.
export async function checkContent(type: DisplayItemType, raw: RawConfig, ctx: RenderContext): Promise<{ title: string }> {
  return await within(ctx, async () => {
    const reader = new Reader(ctx);
    const unsuitable = () => new HttpError(409, DISPLAY_UNSUITABLE);
    const kind = KINDS.get(type);
    if (kind) {
      const { pageId } = itemConfig.parse(raw);
      reader.host = pageId;
      const page = await reader.require(pageId);
      if (page.kind !== kind) throw unsuitable();
      if (type === "dashboard" && !(await dashboardTiles(page.id)).some(showsOnDisplay)) throw new HttpError(409, DISPLAY_PERSONAL);
      if (kind !== "database") return { title: page.title };
      const { viewId } = itemConfig.parse(raw);
      const view = (await databaseViews(page))?.find((v) => v.id === viewId);
      const source = view && (await openDatabase(reader, page, view));
      if (!source) throw new HttpError(404, "Ansicht nicht gefunden.");
      if (view.type === "form" || view.type === "flowlet" || (type === "board" && !boardGroup(source)) || (type === "calendar" && !calendarPlace(source))) throw unsuitable();
      return { title: view.name ? `${page.title} · ${view.name}` : page.title };
    }
    if (type === "roomPlan") {
      const rooms = await roomPlan(await openRooms(itemConfig.parse(raw).roomIds.slice(0, 100), ctx.workspaceId), ctx.now);
      if (!rooms.length) throw new HttpError(404, DISPLAY_UNSUITABLE);
      return { title: rooms.map((room) => room.name).join(", ").slice(0, LINE) };
    }
    if (type === "welcome") {
      const { headline, imageFileId } = itemConfig.parse(raw);
      if (!headline.trim()) throw unsuitable();
      if (imageFileId && !(await welcomePicture(reader, imageFileId))) throw new HttpError(404, "Datei nicht gefunden.");
      return { title: line(headline) };
    }
    if (type === "qr") {
      const items = qrItems(raw);
      if (!items.length) throw unsuitable();
      return { title: items[0].title };
    }
    throw unsuitable();
  });
}

export async function renderContent(type: DisplayItemType, raw: RawConfig, ctx: RenderContext): Promise<RenderedContent | { type: "unavailable" }> {
  return await within(ctx, async () => {
    try {
      const shown = await render(type, raw, ctx);
      if (!shown) return { type: "unavailable" };
      const rev = createHash("sha256").update(JSON.stringify([type, shown.title, shown.body])).digest("hex").slice(0, 16);
      return { ...shown, rev };
    } catch (error) {
      if (error instanceof HttpError) return { type: "unavailable" };
      throw error;
    }
  });
}
type Shown = { [T in DisplayItemType]: { type: T; title: string; updatedAt: number; body: DisplayBodies[T] } }[DisplayItemType];
async function render(type: DisplayItemType, raw: RawConfig, ctx: RenderContext): Promise<Shown | null> {
  // Nothing of a disabled person stays up, also not a greeting.
  if (ctx.sharer.disabled) return null;
  if (type === "roomPlan") return { type, title: "", updatedAt: 0, body: { rooms: await roomPlan(await openRooms(itemConfig.parse(raw).roomIds.slice(0, 100), ctx.workspaceId), ctx.now, ctx.lang) } };
  if (type === "qr") {
    const items = qrItems(raw);
    return { type, title: items[0]?.title ?? "", updatedAt: 0, body: { items } };
  }
  if (type === "welcome") {
    const { headline, guests, text, imageFileId } = itemConfig.parse(raw);
    const reader = new Reader(ctx);
    const picture = imageFileId ? await welcomePicture(reader, imageFileId) : null;
    const title = line(headline, LINE);
    return {
      type,
      title,
      updatedAt: 0,
      body: {
        headline: title,
        guests: guests.slice(0, 50).map((guest) => line(guest, LINE)),
        text: text ? await documentBlocks(markdownToHtml(text.slice(0, 20_000)), reader, { maxBlocks: 60, maxText: 5000 }) : [],
        ...(!!picture && { imageUrl: picture.imageUrl }),
      },
    };
  }
  const kind = KINDS.get(type);
  if (!kind) return null;
  const { pageId, viewId } = itemConfig.parse(raw);
  const reader = new Reader(ctx, pageId);
  const page = await reader.require(pageId);
  if (page.kind !== kind) return null;
  const title = line(page.title, LINE);
  if (kind === "database") {
    // Only through its view: without it nothing tells which records.
    const source = viewId ? await openDatabase(reader, page, viewId) : null;
    if (!source || source.view.type === "form" || source.view.type === "flowlet") return null;
    const updated = () => databaseChanged(page);
    if (type === "board") {
      const body = await board(source);
      return body && { type, title, updatedAt: await updated(), body };
    }
    if (type === "calendar") {
      const body = await calendar(source);
      return body && { type, title, updatedAt: await updated(), body };
    }
    if (type !== "announcements") return null;
    const body = await announcements(source);
    return { type, title, updatedAt: await updated(), body };
  }
  const updatedAt = millis(page.updated_at);
  if (type === "dashboard") return { type, title, updatedAt, body: await dashboard(reader, page) };
  if (type === "picture") return { type, title, updatedAt, body: (await boardPicture(reader, page)) ?? blankBoard(reader, page) };
  if (type !== "page") return null;
  const html = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", page.id))?.html ?? "";
  return { type, title, updatedAt, body: { blocks: await documentBlocks(html, reader, { source: { pageId: page.id } }) } };
}

async function welcomePicture(reader: Reader, fileId: string) {
  reader.host = `file:${fileId}`;
  return await filePicture(reader, `/api/files/${fileId}`, PLAIN_VIEW, "");
}
const qrItems = (raw: RawConfig) => {
  const { items } = itemConfig.parse(raw);
  return items.slice(0, 12).flatMap((item, i) => {
    const qr = item.qr.slice(0, 2000);
    return qr ? [{ id: opaqueId("qr", i, qr), title: line(item.title, LINE), text: line(item.text, LINE), qr }] : [];
  });
};

export async function renderMedia(mediaId: string, width: MediaWidth, allowed: (host: string) => boolean, ctx: RenderContext): Promise<RenderedMedia | null> {
  return await within(ctx, () => mediaOf(mediaId, width, allowed, ctx));
}
