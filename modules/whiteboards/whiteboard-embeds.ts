// Embeds on whiteboards and the checks for every newer element property.
// Videos and pages come only from the providers of modules/document-model/embed-providers.ts
// (YouTube via youtube-nocookie, Vimeo, Loom, Spotify, Figma, CodePen,
// Google Drive and Docs) – the same list the Content Security Policy allows
// as frames (proxy.ts). Google's (#1095) say that loading contacts Google,
// load right away only with the person's "always load" and are only a link
// while the administrators switched Google embeds off
// (modules/whiteboards/ui/embed-item.tsx, modules/document-model/embed-consent.ts).
// The board shows a preview first and loads the player only on a click, in
// a sandboxed frame. PDFs are files of the workspace, drawn with pdf.js.
// Every other web page becomes a link card (#455): an embed with the
// address in `url`, no `src`, and the preview the server found – never a
// frame of the page. Its picture and icon are files of the board
// (modules/whiteboards/link-pictures.ts): nothing is loaded from the other site while the
// board is viewed, and a picture address of another site (stored by an
// older version) is not shown.
import { isCellText } from "@/modules/database-model/empty-value";
import { z } from "zod";
import { embedFromUrl, embedProvider } from "@/modules/document-model/embed-providers";
import { safeHref } from "./whiteboard-links";
import { itemTags } from "./whiteboard-tags";
import { groupPath } from "./whiteboard-groups";
import { COMMENT_COLORS } from "@/modules/document-model/comment-colors";
import type { WhiteboardItem } from "./whiteboard-model";
import { MAX_TABLE_COLS, MAX_TABLE_LINKS, MAX_TABLE_ROWS, TABLE_FILL } from "./whiteboard-tables";
import { MAX_FONT_SIZE, MIN_FONT_SIZE, textFitModes } from "./whiteboard-text-fit";
import { BOARD_FONTS } from "./whiteboard-text-style";

export const PDF_SOURCE = /^\/api\/(files\/[\w-]+|share\/[\w-]+\/files\/[\w-]+)$/;
// The same sandbox as embeds in documents (modules/document-model/document-schema.ts).
export const EMBED_SANDBOX = "allow-scripts allow-same-origin allow-presentation";
export const EMBED_ALLOW = "autoplay; fullscreen; picture-in-picture; encrypted-media";

export type BoardEmbed =
  | { kind: "player"; src: string; provider: string }
  | { kind: "pdf"; src: string; provider: "PDF" }
  | { kind: "link"; url: string; provider: string };
export type PlayerEmbed = Extract<BoardEmbed, { kind: "player" }>;
// A pasted address as an embed of the allowlist, or null.
export function embedForUrl(raw: string): PlayerEmbed | null {
  const found = embedFromUrl(raw);
  return found ? { kind: "player", src: found.src, provider: found.provider } : null;
}
// What a stored embed element may show.
export function boardEmbed(item: Pick<WhiteboardItem, "type" | "src"> & Partial<Pick<WhiteboardItem, "url" | "preview">>): BoardEmbed | null {
  if (item.type !== "embed") return null;
  if (item.src === undefined || item.src === null) {
    const url = webUrl(item.url);
    if (!url) return null;
    const site = linkPreviewSchema.safeParse(item.preview);
    return { kind: "link", url, provider: (site.success && site.data.site) || new URL(url).hostname };
  }
  if (!isCellText(item.src)) return null;
  if (PDF_SOURCE.test(item.src)) return { kind: "pdf", src: item.src, provider: "PDF" };
  const provider = embedProvider(item.src);
  return provider ? { kind: "player", src: item.src, provider: provider.name } : null;
}
// An http(s) address people may open, or null.
export function webUrl(raw: Parameters<typeof safeHref>[0]) {
  const href = safeHref(raw);
  return href && /^https?:/i.test(href) ? href : null;
}
// A picture of a preview: a file of the board (or, for guests of a share
// link, its address through the link).
export const previewPicture = z.string().max(300).regex(PDF_SOURCE);
export const isPreviewPicture = (value: Parameters<typeof previewPicture.safeParse>[0]): value is string => previewPicture.safeParse(value).success;
// A page's preview as it may be stored (link cards, table cells).
export const linkPreviewSchema = z
  .object({
    title: z.string().max(300),
    site: z.string().max(100),
    description: z.string().max(300).optional(),
    image: previewPicture.optional().catch(undefined),
    icon: previewPicture.optional().catch(undefined),
  })
  .strip()
  // A dropped picture leaves no key behind.
  .transform((preview) => {
    for (const key of ["description", "image", "icon"] as const) if (preview[key] === undefined) delete preview[key];
    return preview;
  });
const tableFill = z.union([z.literal(""), z.string().regex(TABLE_FILL)]);

const fraction = z.number().finite().min(0).max(1);
export const cropSchema = z
  .object({ x: fraction, y: fraction, w: z.number().finite().min(0.01).max(1), h: z.number().finite().min(0.01).max(1) })
  .refine((c) => c.x + c.w <= 1.0001 && c.y + c.h <= 1.0001);
// The newer properties as they may be stored. Board data comes from every
// client of the board, so the board, the exports and the server read them
// through this (wrong values are dropped, never rendered).
export const boardExtrasSchema = z.object({
  groups: z.array(z.string().regex(/^[\w-]{1,64}$/)).max(16).optional(),
  italic: z.boolean().optional(),
  underline: z.boolean().optional(),
  tags: z.array(z.string().max(40)).max(12).optional(),
  link: z.string().max(2000).refine((v) => safeHref(v) !== null).optional(),
  crop: cropSchema.optional(),
  slide: z.number().finite().min(-1e6).max(1e6).optional(),
  notes: z.string().max(20000).optional(),
  presentHidden: z.boolean().optional(),
  url: z.string().max(2000).optional(),
  page: z.number().int().min(1).max(100000).optional(),
  // PDFs (#455): the pages shown, annotations hidden.
  pages: z.array(z.number().int().min(1).max(100000)).min(1).max(2000).optional(),
  hideInk: z.boolean().optional(),
  // Comment pins (#455): a palette name of modules/document-model/comment-colors.ts.
  commentColor: z.enum(COMMENT_COLORS).optional(),
  // Link cards and tables (#455, modules/whiteboards/whiteboard-tables.ts).
  preview: linkPreviewSchema.optional(),
  headerCol: z.boolean().optional(),
  rowFills: z.array(tableFill).max(MAX_TABLE_ROWS).optional(),
  colFills: z.array(tableFill).max(MAX_TABLE_COLS).optional(),
  links: z
    .record(z.string().max(2000), linkPreviewSchema)
    .refine((links) => Object.keys(links).length <= MAX_TABLE_LINKS && Object.keys(links).every((url) => webUrl(url) === url))
    .optional(),
  // #455: pen opacity and highlighter, collapsed frames, own colours.
  opacity: z.number().finite().min(0.1).max(1).optional(),
  highlight: z.boolean().optional(),
  collapsed: z.array(z.string().regex(/^[\w-]{1,64}$/)).max(5000).optional(),
  ownColors: z.array(z.string().regex(/^#[0-9a-fA-F]{6}$/)).max(6).optional(),
  // #1017: how the text fits the element, the font size shown in "shrink".
  textFit: z.enum(textFitModes).optional(),
  fitSize: z.number().finite().min(MIN_FONT_SIZE).max(MAX_FONT_SIZE).optional(),
  // #1084: the typeface of a text (modules/whiteboards/whiteboard-text-style.ts).
  font: z.enum(BOARD_FONTS).optional(),
});
export type BoardExtras = z.infer<typeof boardExtrasSchema>;
const extraKeys = boardExtrasSchema.keyof().options;
export function boardExtras(item: Partial<WhiteboardItem>): BoardExtras {
  const out: BoardExtras = {};
  const fieldSchemas = boardExtrasSchema.shape;
  for (const key of extraKeys) {
    const value = item[key];
    if (value === undefined) continue;
    const parsed = fieldSchemas[key].safeParse(value);
    if (parsed.success && parsed.data !== undefined) Object.assign(out, { [key]: parsed.data });
  }
  if (out.tags) out.tags = itemTags(out);
  if (out.groups) out.groups = groupPath(out);
  if (out.link) out.link = safeHref(out.link)!;
  return out;
}
// The item with only valid newer properties (others as they are).
export function withValidExtras<T extends Partial<WhiteboardItem>>(item: T): T {
  const extras = boardExtras(item);
  const copy = { ...item };
  for (const key of Object.keys(boardExtrasSchema.shape)) if (!(key in extras)) Reflect.deleteProperty(copy, key);
  return { ...copy, ...extras };
}
export function cleanCrop(crop: WhiteboardItem["crop"]) {
  const parsed = cropSchema.safeParse(crop);
  return parsed.success ? parsed.data : null;
}
