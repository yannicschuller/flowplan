// Whiteboards over MCP (#923, lib/mcp.ts registers the tools):
//
//   read_whiteboard          the board's elements with their ids (what the
//                            other tools name), position, size, text, colours
//                            and connections;
//   render_whiteboard        the board, a frame or a region as a PNG, to see
//                            the result (#1722, lib/whiteboard-picture.ts);
//   add_whiteboard_items     sticky notes, text, shapes, connectors (from/to
//                            an element of the board or of the same call, or
//                            a point), frames, link cards and pictures from
//                            upload_file – or a Mermaid
//                            diagram or a JSON Canvas (Obsidian .canvas) put
//                            on the board as editable elements;
//   update_whiteboard_items  changes elements (text, place, size, colours,
//                            shape, connections, front/back, lock);
//   remove_whiteboard_items  takes elements off (restorable as a version).
// Mind maps (lib/whiteboard-mindmap.ts): topics are listed with their map,
// parent, level and place as the board shows them; the lines are drawn from
// the tree and never listed or written. Removing a topic removes its branch,
// as on the board.
// create_page with kind "whiteboard" takes the same Mermaid or canvas as its
// first content (boardSource).
//
// Every change is one Yjs update on the stored board, sent like the board's
// own saving ("whiteboard.sync", lib/whiteboard.ts syncWhiteboard): the
// rights of the token's person (editor of the board, not locked, not behind
// a journal PIN), the limit of 5000 elements, versions every 5 minutes,
// mentions, private mode and the live signal to open boards are the same.
// Not on boards in end-to-end encrypted spaces (the server holds no
// plaintext there). Mermaid goes through the board's own diagram import
// (lib/whiteboard-diagram-import.ts), a canvas through the Obsidian import's
// reader (lib/importers/obsidian-canvas.ts) with its limits; texts keep the
// board's small rich-text markup (lib/whiteboard-richtext.ts), which is
// never rendered as HTML.
import * as Y from "yjs";
import { z } from "zod";
import { HttpError, appUrl } from "./auth";
import { command } from "./api";
import { ct } from "./content-locale";
import { all } from "./db";
import { requirePlaintext } from "./e2ee-server";
import { filterAsync } from "./each-async";
import { linkReadableFile } from "./file-links";
import { requireUnlocked } from "./journal-extras";
import { pageRole, requirePage } from "./permissions";
import { canvasBoard, type CanvasJson } from "./importers/obsidian-canvas";
import { whiteboardData, whiteboardItems, whiteboardSnapshotItems } from "./whiteboard";
import { DiagramImportError, importDiagram } from "./whiteboard-diagram-import";
import { applyMindLayout, isMindLine, isMindTopic, mindBranchIds, mindFolded, mindTrees, type MindTree } from "./whiteboard-mindmap";
import { BOARD_IMPORT_LIMITS, placeDrafts, type BoardDraft } from "./whiteboard-import";
import { fixedEnd, sideMidpoint } from "./whiteboard-connect";
import { anchorSides, endAnchor, fillColors, shapeKinds, stickyColors, strokeColors, type ConnectorEnd, type WhiteboardItem } from "./whiteboard-model";
import { boardFlowletLabel, isBoardFlowlet } from "./flowlet-surfaces";
import { webUrl } from "./whiteboard-embeds";
import { ownColorProps, type OwnColorProp } from "./whiteboard-own-colors";
import { MAX_FONT_SIZE, MIN_FONT_SIZE } from "./whiteboard-text-fit";
import type { MediaFile } from "./displays/render/access";
import type { Identity, Page } from "./types";
import { labelledItems, memberLabels } from "./link-labels-server";

export type WhiteboardTool = {
  name: string;
  title: string;
  description: string;
  input: z.ZodObject;
  write: boolean;
  destructive?: boolean;
  thirdParty?: boolean;
  run: (user: Identity, args: never) => unknown;
};

// An answer that is a picture, with what it shows as JSON (lib/mcp.ts).
export class ToolPicture {
  constructor(
    readonly facts: Record<string, unknown>,
    readonly bytes: Buffer,
    readonly mime: string,
  ) {}
}

const MAX_ITEMS_PER_CALL = 500;
const MAX_LISTED = 2000;
const TEXT_MAX = BOARD_IMPORT_LIMITS.text;
const COORD = BOARD_IMPORT_LIMITS.coordinate;
const pageLink = (id: string) => `${appUrl().replace(/\/$/, "")}/#page=${id}`;
const round = (value: number) => Math.round(value * 10) / 10;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

// ---- Colours: the board's palettes by name, or #rrggbb ----

const STICKY: Record<string, string> = {
  yellow: "#fff6b6", orange: "#ffd8a8", red: "#ffc9c9", pink: "#fcc2d7", purple: "#d0bfff",
  indigo: "#bac8ff", blue: "#a5d8ff", green: "#b2f2bb", lime: "#d8f5a2", gray: "#e9ecef", grey: "#e9ecef",
};
const FILL: Record<string, string> = {
  transparent: "transparent", none: "transparent", white: "#ffffff", yellow: "#fff3bf", orange: "#ffe8cc", red: "#ffe3e3",
  purple: "#e5dbff", blue: "#dbe4ff", green: "#d3f9d8", gray: "#f1f3f5", grey: "#f1f3f5",
};
const STROKE: Record<string, string> = {
  black: "#1f2937", red: "#e03131", orange: "#f08c00", green: "#2f9e44", blue: "#1971c2", purple: "#7048e8",
  pink: "#c2255c", gray: "#868e96", grey: "#868e96",
};
const PALETTE = new Set([...stickyColors, ...strokeColors, ...fillColors].map((c) => c.toLowerCase()));
const colorText = z.string().trim().max(30);
function color(value: string | undefined, names: Record<string, string>) {
  if (value === undefined) return undefined;
  const name = value.toLowerCase();
  if (names[name]) return names[name];
  if (/^#[0-9a-f]{6}$/i.test(value)) return name;
  if (/^#[0-9a-f]{3}$/i.test(value)) return `#${[...name.slice(1)].map((c) => c + c).join("")}`;
  throw new HttpError(400, `Unbekannte Farbe: ${value.slice(0, 30)}`);
}

// ---- Input ----

const coord = z.number().finite().min(-COORD).max(COORD);
const size = z.number().finite().min(1).max(20000);
const end = z.union([
  z.string().trim().min(1).max(100).describe("ID of an element on the board, or the ref of an element of this call"),
  z
    .object({ id: z.string().trim().min(1).max(100), side: z.enum([...anchorSides, "auto"]) })
    .describe("The same element or ref, with the side the connector is fixed to; auto: the side facing the other end"),
  z.object({ x: coord, y: coord }).describe("A free point"),
]);
const itemFields = {
  text: z.string().max(TEXT_MAX).optional().describe("Text (sticky, text, shape, frame title, connector label). Markup: **bold**, *italic*, __underline__, [label](https://…), lines starting with - or 1., a line starting with \"# \" is a heading, [text](size:s|l|xl) a smaller or larger part."),
  x: coord.optional(),
  y: coord.optional(),
  w: size.optional(),
  h: size.optional(),
  color: colorText.optional().describe("Sticky colour, shape or frame fill: yellow, orange, red, pink, purple, indigo, blue, green, lime, gray, white, transparent or #rrggbb"),
  stroke: colorText.optional().describe("Line colour: black, red, orange, green, blue, purple, pink, gray or #rrggbb"),
  textColor: colorText.optional(),
  fontSize: z.number().int().min(MIN_FONT_SIZE).max(MAX_FONT_SIZE).optional(),
  bold: z.boolean().optional(),
  align: z.enum(["left", "center", "right"]).optional(),
  shape: z.enum(shapeKinds).optional().describe("Shapes: the outline"),
  from: end.optional().describe("Connectors: where they start"),
  to: end.optional().describe("Connectors: where they end"),
  route: z.enum(["straight", "elbow", "curved"]).optional(),
  arrow: z.enum(["end", "start", "both", "none"]).optional().describe("Connectors: arrow heads (default end)"),
  dashed: z.boolean().optional(),
  url: z.string().trim().max(2000).optional().describe("Link cards: the http(s) address"),
  title: z.string().trim().max(500).optional().describe("Link cards: the title shown (default: the host)"),
  file: z
    .string()
    .trim()
    .regex(/^(\/api\/files\/)?[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i)
    .optional()
    .describe("Images: a picture stored with upload_file, as /api/files/<id> or its id"),
  order: z.enum(["front", "back"]).optional().describe("Puts the element in front of or behind all others (frames always lie behind the rest)"),
  locked: z.boolean().optional().describe("Locks the element against changes on the board and by these tools; false unlocks it"),
};
// An embed without a player is a link card – or a Flowlet's frame (#1318).
const kindOf = (item: WhiteboardItem) => (item.type === "embed" && !item.src ? (isBoardFlowlet(item) ? "flowlet" : "linkcard") : item.type);
const ITEM_TYPES = ["sticky", "text", "shape", "connector", "frame", "linkcard", "image"] as const;
const newItem = z.object({
  type: z.enum(ITEM_TYPES),
  ref: z.string().trim().min(1).max(100).optional().describe("A name for this element within the call, for connectors' from/to"),
  ...itemFields,
});
const changedItem = z.object({ id: z.string().trim().min(1).max(100), ...itemFields });
type NewItem = z.infer<typeof newItem>;
type ItemFields = Omit<NewItem, "type" | "ref">;
const canvasInput = z
  .union([z.string().max(BOARD_IMPORT_LIMITS.bytes), z.object({ nodes: z.array(z.unknown()).optional(), edges: z.array(z.unknown()).optional() }).passthrough()])
  .describe("A JSON Canvas (Obsidian .canvas: nodes and edges), as JSON text or object");
export const boardSourceFields = {
  mermaid: z.string().max(100_000).optional().describe("A Mermaid diagram (flowchart, sequenceDiagram, classDiagram, erDiagram, stateDiagram, mindmap) or PlantUML, put on the board as editable elements"),
  canvas: canvasInput.optional(),
};

// ---- The board ----

export async function board(user: Identity, pageId: string, write: boolean) {
  const page = await requirePage(user, pageId, write);
  if (page.kind !== "whiteboard") throw new HttpError(400, "Kein Whiteboard.");
  await requireUnlocked(user, page);
  if (write) {
    await requirePlaintext(page);
    if (page.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
  }
  return page;
}
// One change of the board, saved like the board's own saving. `change`
// gets the items map of the stored state.
export async function changeBoard(user: Identity, page: Page, change: (items: Y.Map<Y.Map<unknown>>, current: WhiteboardItem[]) => void) {
  const stored = await whiteboardData(page);
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, Buffer.from(stored.state, "base64"));
    const before = Y.encodeStateVector(doc);
    const current = whiteboardItems(doc);
    doc.transact(() => change(doc.getMap<Y.Map<unknown>>("items"), current));
    const update = Y.encodeStateAsUpdate(doc, before);
    if (update.length <= 2) return;
    await command(user, { action: "whiteboard.sync", pageId: page.id, generation: stored.generation, update: Buffer.from(update).toString("base64") });
  } finally {
    doc.destroy();
  }
}
export function setItem(items: Y.Map<Y.Map<unknown>>, item: WhiteboardItem) {
  const map = new Y.Map<unknown>();
  for (const [key, value] of Object.entries(item)) if (key !== "id" && value !== undefined) map.set(key, value);
  items.set(item.id, map);
}
const bounds = (items: WhiteboardItem[]) => {
  const boxes = items.filter((i) => i.type !== "connector" && Number.isFinite(i.x) && Number.isFinite(i.y));
  if (!boxes.length) return null;
  return {
    minX: Math.min(...boxes.map((i) => i.x)),
    minY: Math.min(...boxes.map((i) => i.y)),
    maxX: Math.max(...boxes.map((i) => i.x + (i.w || 0))),
    maxY: Math.max(...boxes.map((i) => i.y + (i.h || 0))),
  };
};
// Where new content goes when no place is given: right of what is there.
const freePlace = (items: WhiteboardItem[]) => {
  const box = bounds(items);
  return box ? { x: Math.round(box.maxX + 120), y: Math.round(box.minY) } : { x: 0, y: 0 };
};

// ---- Elements from the tool's input ----

const DEFAULT_SIZE: Record<string, [number, number]> = {
  sticky: [200, 200],
  text: [240, 40],
  shape: [160, 100],
  frame: [800, 600],
  linkcard: [340, 120],
  image: [400, 300],
};
// The longest edge of a picture placed without a size, as on the board.
const IMAGE_EDGE = 480;
function styled(fields: ItemFields, type: string, base: Partial<WhiteboardItem> = {}): Partial<WhiteboardItem> {
  const out: Partial<WhiteboardItem> = {};
  const own = (prop: OwnColorProp, value: string | undefined) => {
    if (value === undefined) return;
    if (value === "transparent" || PALETTE.has(value)) out[prop] = value;
    else Object.assign(out, ownColorProps({ ...base, ...out }, prop, value));
  };
  own("fill", color(fields.color, type === "sticky" ? { ...FILL, ...STICKY } : { ...STICKY, ...FILL }));
  own("stroke", color(fields.stroke, STROKE));
  own("textColor", color(fields.textColor, STROKE));
  if (fields.text !== undefined) out.text = fields.text;
  if (fields.fontSize !== undefined) out.fontSize = fields.fontSize;
  if (fields.bold !== undefined) out.bold = fields.bold;
  if (fields.align !== undefined) out.align = fields.align;
  if (fields.shape !== undefined) out.shape = fields.shape;
  if (fields.route !== undefined) out.route = fields.route;
  if (fields.dashed !== undefined) out.dashed = fields.dashed;
  if (fields.arrow !== undefined) {
    out.startArrow = fields.arrow === "start" || fields.arrow === "both";
    out.endArrow = fields.arrow === "end" || fields.arrow === "both";
  }
  if (fields.w !== undefined) out.w = fields.w;
  if (fields.h !== undefined) out.h = fields.h;
  if (fields.x !== undefined) out.x = fields.x;
  if (fields.y !== undefined) out.y = fields.y;
  if (fields.locked !== undefined) out.locked = fields.locked;
  return out;
}
function linkCard(fields: ItemFields): Partial<WhiteboardItem> {
  const url = fields.url === undefined ? undefined : webUrl(fields.url);
  if (fields.url !== undefined && !url) throw new HttpError(400, "Eine Linkkarte braucht eine http(s)-Adresse (url).");
  if (!url) return fields.title !== undefined ? { preview: { title: fields.title, site: "" } } : {};
  const host = new URL(url).hostname.replace(/^www\./, "");
  return { url, preview: { title: fields.title || host, site: host } };
}
type Resolve = (at: z.infer<typeof end>) => ConnectorEnd;
// An end from the tool's input; `find` gives the element of an id or ref.
const resolver =
  (find: (id: string) => WhiteboardItem | undefined): Resolve =>
  (at) => {
    if (typeof at !== "string" && "x" in at) return { x: at.x, y: at.y };
    const { id, side } = typeof at === "string" ? { id: at, side: undefined } : at;
    const target = find(id);
    if (!target || target.type === "connector") throw missing(id);
    if (side && side !== "auto") return fixedEnd(target, sideMidpoint(side));
    return { id: target.id, x: target.x + target.w / 2, y: target.y + target.h / 2 };
  };
function connectorEnds(fields: ItemFields, resolve: Resolve) {
  return {
    ...(fields.from !== undefined ? { from: resolve(fields.from) } : {}),
    ...(fields.to !== undefined ? { to: resolve(fields.to) } : {}),
  };
}
// The pictures a call names, usable on this board: read by the person, linked
// to the page like one from the media library (lib/file-links.ts). By `file`
// as given: its address and its size on the board.
type Picture = { src: string; w: number; h: number };
async function pictures(user: Identity, page: Page, items: { file?: string }[]) {
  const found = new Map<string, Picture>();
  for (const { file: given } of items) {
    if (given === undefined || found.has(given)) continue;
    const file = (await linkReadableFile(user, given.replace(/^\/api\/files\//i, "").toLowerCase(), page)) as MediaFile;
    if (!/^image\/(png|jpeg|gif|webp|avif|svg\+xml)$/.test(file.mime)) throw new HttpError(400, "Die Datei ist kein Bild.");
    const { fileSize } = await import("./displays/render/picture");
    const size = (await fileSize(file)) ?? { width: DEFAULT_SIZE.image[0], height: DEFAULT_SIZE.image[1] };
    const scale = Math.min(1, IMAGE_EDGE / Math.max(size.width, size.height));
    found.set(given, { src: `/api/files/${file.id}`, w: Math.max(1, Math.round(size.width * scale)), h: Math.max(1, Math.round(size.height * scale)) });
  }
  return found;
}
// Width and height of a new element; a picture with one of them keeps its shape.
function sizeOf(item: Pick<NewItem, "type" | "w" | "h">, picture?: Picture): [number, number] {
  const [w, h] = picture ? [picture.w, picture.h] : DEFAULT_SIZE[item.type];
  if (picture && item.w !== undefined && item.h === undefined) return [item.w, Math.max(1, Math.round((item.w * h) / w))];
  if (picture && item.h !== undefined && item.w === undefined) return [Math.max(1, Math.round((item.h * w) / h)), item.h];
  return [item.w ?? w, item.h ?? h];
}
const missing = (id: string) => new HttpError(404, `Element ${id.slice(0, 100)} gibt es auf diesem Whiteboard nicht.`);

// ---- Mermaid and JSON Canvas ----

const DIAGRAM_ERRORS: Record<string, (detail: string) => string> = {
  empty: () => "Kein Diagramm gefunden – der Text ist leer.",
  unsupported: (detail) => `„${detail}“ lässt sich nicht als bearbeitbares Diagramm übernehmen.`,
  "too-large": (detail) => `Der Text ist zu lang (höchstens ${detail} Zeichen).`,
  "too-many": (detail) => `Das Diagramm hat zu viele Elemente (höchstens ${detail}).`,
};
// The elements of a Mermaid diagram or a canvas (local ids, at 0/0), and
// what could not be taken over. Pages a canvas's file nodes name become
// cards when the person may read a page of that title in the workspace.
export async function boardSource(user: Identity, workspaceId: string, args: { mermaid?: string; canvas?: unknown }) {
  if (args.mermaid !== undefined && args.canvas !== undefined) throw new HttpError(400, "Gib items, mermaid oder canvas an – eines davon.");
  if (args.mermaid !== undefined) {
    try {
      const diagram = importDiagram(args.mermaid);
      return { drafts: diagram.drafts, skipped: diagram.skipped.slice(0, 50).map((s) => `${s.line}: ${s.text.slice(0, 100)}`) };
    } catch (error) {
      if (error instanceof DiagramImportError) {
        const text = DIAGRAM_ERRORS[error.code];
        throw new HttpError(400, text ? text(error.detail) : `Unbekannter Diagrammtyp: ${error.detail || "?"}`);
      }
      throw error;
    }
  }
  if (args.canvas === undefined) return null;
  let parsed: unknown = args.canvas;
  if (typeof parsed === "string")
    try {
      parsed = JSON.parse(parsed.replace(/^﻿/, "") || "{}");
    } catch {
      throw new HttpError(400, "Der Canvas ist kein gültiges JSON Canvas.");
    }
  const raw = (parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null) as { nodes?: unknown; edges?: unknown } | null;
  if (!raw || (raw.nodes !== undefined && !Array.isArray(raw.nodes)) || (raw.edges !== undefined && !Array.isArray(raw.edges)))
    throw new HttpError(400, "Der Canvas ist kein gültiges JSON Canvas.");
  const canvas: CanvasJson = { nodes: (raw.nodes as unknown[]) || [], edges: (raw.edges as unknown[]) || [] };
  // File nodes: a readable page whose title is the file's name.
  const names = new Set(
    canvas.nodes
      .map((n) => (n && typeof n === "object" ? (n as { type?: unknown; file?: unknown }) : {}))
      .filter((n) => n.type === "file" && typeof n.file === "string")
      .map((n) => fileTitle(String(n.file))),
  );
  const pages = new Map<string, string>();
  if (names.size) {
    const candidates = await filterAsync(
      await all<Page>("SELECT * FROM pages WHERE workspace_id=? AND deleted_at IS NULL AND kind IN ('document','database','whiteboard')", workspaceId),
      async (page) => names.has(page.title.trim().toLowerCase()) && !!(await pageRole(user, page)),
    );
    for (const page of candidates) if (!pages.has(page.title.trim().toLowerCase())) pages.set(page.title.trim().toLowerCase(), page.id);
  }
  const { board, problems } = canvasBoard(canvas, { page: (target) => pages.get(fileTitle(target)) ?? null, file: () => null });
  return { drafts: board.items, skipped: problems.slice(0, 50).map((p) => p.detail) };
}
const fileTitle = (target: string) => target.trim().replace(/^.*\//, "").replace(/\.(md|canvas)$/i, "").trim().toLowerCase();

// The drafts on the board, right of its content or at `at`.
function placeOn(items: Y.Map<Y.Map<unknown>>, current: WhiteboardItem[], drafts: BoardDraft[], at?: { x?: number; y?: number }) {
  const box = bounds(drafts as WhiteboardItem[]);
  const target = { ...freePlace(current), ...(at?.x !== undefined ? { x: at.x } : {}), ...(at?.y !== undefined ? { y: at.y } : {}) };
  const zs = current.map((i) => i.z || 0);
  const placed = placeDrafts(drafts, {
    dx: target.x - (box?.minX ?? 0),
    dy: target.y - (box?.minY ?? 0),
    newId: () => crypto.randomUUID(),
    topZ: Math.max(0, ...zs),
    bottomZ: Math.min(0, ...zs),
  });
  for (const item of placed) setItem(items, item);
  return placed;
}
// A new board's first content (create_page): the source parsed before the
// page is made, placed once it exists.
export async function fillBoard(user: Identity, pageId: string, drafts: BoardDraft[]) {
  const page = await board(user, pageId, true);
  await changeBoard(user, page, (items, current) => void placeOn(items, current, drafts));
}

// ---- The tools ----

async function readWhiteboard(user: Identity, args: { pageId: string }) {
  const page = await board(user, args.pageId, false);
  const stored = await labelledItems(await whiteboardSnapshotItems(page), memberLabels(user));
  // Topics of mind maps where the board shows them; folded ones keep their
  // stored place and say so.
  const shownAt = new Map((stored.some(isMindTopic) ? applyMindLayout(stored) : []).filter((i) => !isMindLine(i)).map((i) => [i.id, i]));
  const list = stored.map((i) => (isMindTopic(i) ? (shownAt.get(i.id) ?? i) : i));
  const topics = mindListing(stored, shownAt);
  const frames = list.filter((i) => i.type === "frame");
  const frameOf = (item: WhiteboardItem) => {
    if (item.type === "connector" || item.type === "frame") return undefined;
    const cx = item.x + item.w / 2,
      cy = item.y + item.h / 2;
    const inside = frames.filter((f) => cx >= f.x && cx <= f.x + f.w && cy >= f.y && cy <= f.y + f.h).sort((a, b) => a.w * a.h - b.w * b.h);
    return inside[0]?.id;
  };
  // side: the side of the element a fixed end keeps its place on (#942).
  const endOf = (e: WhiteboardItem["from"]) => {
    const side = e?.id ? endAnchor(e)?.side : undefined;
    return e ? { ...(e.id ? { id: e.id } : {}), x: round(e.x), y: round(e.y), ...(side ? { side } : {}) } : undefined;
  };
  const shown = list.slice(0, MAX_LISTED).map((item) => {
    const covered = !!item.covered;
    const arrow = item.type === "connector" ? (item.startArrow && item.endArrow ? "both" : item.startArrow ? "start" : item.endArrow === false ? "none" : "end") : undefined;
    return {
      id: item.id,
      type: kindOf(item),
      ...(item.type !== "connector" ? { x: round(item.x), y: round(item.y), w: round(item.w), h: round(item.h) } : {}),
      ...(!covered && typeof item.text === "string" && item.text ? { text: item.text } : {}),
      ...(covered ? { covered: true } : {}),
      ...(item.shape ? { shape: item.shape } : {}),
      ...(item.fill ? { color: item.fill } : {}),
      ...(item.stroke ? { stroke: item.stroke } : {}),
      ...(item.textColor ? { textColor: item.textColor } : {}),
      ...(item.fontSize ? { fontSize: item.fontSize } : {}),
      ...(item.type === "connector" ? { from: endOf(item.from), to: endOf(item.to), route: item.route || "straight", arrow, ...(item.dashed ? { dashed: true } : {}) } : {}),
      ...(item.url ? { url: item.url } : {}),
      ...(item.type === "image" && item.src && !covered ? { file: item.src } : {}),
      ...(item.type === "embed" && item.preview?.title ? { title: item.preview.title } : {}),
      ...(isBoardFlowlet(item) ? { title: boardFlowletLabel(item) } : {}),
      ...(item.pageId ? { pageId: item.pageId } : {}),
      ...(item.rowId ? { recordId: item.rowId } : {}),
      ...(item.emoji ? { emoji: item.emoji } : {}),
      ...(item.cells && !covered ? { cells: item.cells } : {}),
      ...(item.tags?.length ? { tags: item.tags } : {}),
      ...(item.messages?.length ? { comments: item.messages.length } : {}),
      ...(item.locked ? { locked: true } : {}),
      ...(frameOf(item) ? { frame: frameOf(item) } : {}),
      ...topics.get(item.id),
    };
  });
  return {
    pageId: page.id,
    title: page.title,
    url: pageLink(page.id),
    count: list.length,
    items: shown,
    ...(list.length > MAX_LISTED ? { truncated: true } : {}),
  };
}

// The board as it looks, drawn on the server.
async function renderWhiteboard(user: Identity, args: { pageId: string; frame?: string; region?: { x: number; y: number; w: number; h: number }; width?: number }) {
  const page = await board(user, args.pageId, false);
  await requirePlaintext(page);
  const items = await whiteboardSnapshotItems(page);
  let region = args.region;
  if (!region && args.frame !== undefined) {
    const frame = items.find((i) => i.id === args.frame && i.type === "frame");
    if (!frame) throw missing(args.frame);
    region = { x: frame.x - FRAME_MARGIN, y: frame.y - FRAME_TITLE, w: frame.w + FRAME_MARGIN * 2, h: frame.h + FRAME_TITLE + FRAME_MARGIN };
  }
  const { boardPicture } = await import("./whiteboard-picture");
  const picture = await boardPicture(user, items, { region, width: args.width ?? 1600 });
  const facts = { pageId: page.id, title: page.title, url: pageLink(page.id) };
  if (!picture) return { ...facts, empty: true };
  const { bytes, mime, width, height, leftOut } = picture;
  const shown = { x: round(picture.region.x), y: round(picture.region.y), w: round(picture.region.w), h: round(picture.region.h) };
  return new ToolPicture({ ...facts, region: shown, width, height, scale: Math.round((width / shown.w) * 1000) / 1000, ...(leftOut ? { picturesLeftOut: leftOut } : {}) }, bytes, mime);
}
// Around a frame drawn by itself: its title stands above it.
const FRAME_MARGIN = 20,
  FRAME_TITLE = 48;

// What read_whiteboard tells about a topic: its map (the central topic's id),
// parent (as the board reads the tree, repaired), level (0 = central topic),
// side, folded, and hidden when a folded ancestor hides it.
function mindListing(items: WhiteboardItem[], shown: Map<string, WhiteboardItem>) {
  const out = new Map<string, { mindMap: string; mindParent?: string; level: number; side?: string; folded?: true; hidden?: true }>();
  if (!items.some(isMindTopic)) return out;
  const byId = new Map(items.map((i) => [i.id, i]));
  for (const tree of mindTrees(items).values())
    for (const id of tree.order) {
      const item = byId.get(id);
      const kids = tree.children.get(id)?.length;
      out.set(id, {
        mindMap: tree.rootId,
        ...(tree.parent.has(id) ? { mindParent: tree.parent.get(id) } : {}),
        level: tree.depth.get(id) ?? 0,
        ...(tree.depth.get(id) === 1 && tree.layout === "both" ? { side: tree.side.get(id) } : {}),
        ...(item && kids && mindFolded(item) ? { folded: true as const } : {}),
        ...(shown.has(id) ? {} : { hidden: true as const }),
      });
    }
  return out;
}
// A topic and its whole branch (spec §4.5), for removal.
function withBranches(ids: Iterable<string>, items: WhiteboardItem[]) {
  const all = new Set(ids);
  if (!items.some(isMindTopic)) return all;
  const treeOf = new Map<string, MindTree>();
  for (const tree of mindTrees(items).values()) for (const id of tree.order) treeOf.set(id, tree);
  for (const id of [...all]) {
    const tree = treeOf.get(id);
    if (tree) for (const one of mindBranchIds(tree, id)) all.add(one);
  }
  return all;
}

async function addWhiteboardItems(user: Identity, args: { pageId: string; items?: NewItem[]; mermaid?: string; canvas?: unknown; x?: number; y?: number }) {
  const sources = [args.items !== undefined, args.mermaid !== undefined, args.canvas !== undefined].filter(Boolean).length;
  if (sources !== 1) throw new HttpError(400, "Gib items, mermaid oder canvas an – eines davon.");
  const page = await board(user, args.pageId, true);
  if (args.items === undefined) {
    const source = (await boardSource(user, page.workspace_id, args))!;
    let added: WhiteboardItem[] = [];
    await changeBoard(user, page, (items, current) => void (added = placeOn(items, current, source.drafts, args)));
    return { ok: true, pageId: page.id, added: added.length, ids: added.map((i) => i.id), ...(source.skipped.length ? { skipped: source.skipped } : {}), url: pageLink(page.id) };
  }
  const refs = new Map<string, string>();
  const added: { ref?: string; id: string; type: string }[] = [];
  for (const item of args.items) {
    const id = crypto.randomUUID();
    if (item.ref) {
      if (refs.has(item.ref)) throw new HttpError(400, `Der ref „${item.ref.slice(0, 100)}“ kommt doppelt vor.`);
      refs.set(item.ref, id);
    }
    added.push({ ...(item.ref ? { ref: item.ref } : {}), id, type: item.type });
  }
  if (args.items.some((item) => item.type === "image" && !item.file)) throw new HttpError(400, "Ein Bild braucht file: ein Bild, das mit upload_file hochgeladen wurde.");
  if (args.items.some((item) => item.type !== "image" && item.file)) throw new HttpError(400, "file gibt es nur bei Bildern.");
  const images = await pictures(user, page, args.items);
  const imageOf = (item: { file?: string }) => (item.file ? images.get(item.file) : undefined);
  await changeBoard(user, page, (map, current) => {
    const known = new Map(current.map((i) => [i.id, i]));
    let top = Math.max(0, ...current.map((i) => i.z || 0)),
      bottom = Math.min(0, ...current.map((i) => i.z || 0));
    // Elements without a place: in rows of four right of the content
    // (with the elements of this call that have one).
    const placed = args.items!.filter((item) => item.type !== "connector" && item.x !== undefined && item.y !== undefined);
    const start = freePlace([
      ...current,
      ...placed.map((item) => {
        const [w, h] = sizeOf(item, imageOf(item));
        return { type: item.type, x: item.x!, y: item.y!, w, h } as WhiteboardItem;
      }),
    ]);
    let slot = 0;
    const made = new Map<string, WhiteboardItem>();
    const resolve = resolver((key) => made.get(refs.get(key) ?? key) || known.get(refs.get(key) ?? key));
    // Boxes first, so connectors find them wherever they are listed.
    const order = args.items!.map((item, i) => ({ item, i })).sort((a, b) => Number(a.item.type === "connector") - Number(b.item.type === "connector"));
    for (const { item, i } of order) {
      const id = added[i].id;
      const { type, ref: _ref, ...fields } = item;
      let next: WhiteboardItem;
      if (type === "connector") {
        if (fields.from === undefined || fields.to === undefined) throw new HttpError(400, "Ein Verbinder braucht from und to.");
        // Placed by their ends, like the board's own connectors.
        next = { id, type: "connector", stroke: "#1f2937", strokeWidth: 2, route: "straight", endArrow: true, ...styled(fields, type), ...connectorEnds(fields, resolve), x: 0, y: 0, w: 0, h: 0, z: fields.order === "back" ? --bottom : ++top } as WhiteboardItem;
      } else {
        const image = imageOf(fields);
        const [w, h] = sizeOf(item, image);
        const auto = fields.x === undefined || fields.y === undefined;
        const at = auto ? { x: start.x + (slot % 4) * 260, y: start.y + Math.floor(slot / 4) * 260 } : { x: fields.x!, y: fields.y! };
        if (auto) slot++;
        const base: WhiteboardItem =
          type === "sticky"
            ? { id, type, x: 0, y: 0, w, h, z: 0, fill: stickyColors[0], text: "", fontSize: 16 }
            : type === "text"
              ? { id, type, x: 0, y: 0, w, h, z: 0, text: "", fontSize: 20, align: "left" }
              : type === "shape"
                ? { id, type, x: 0, y: 0, w, h, z: 0, shape: "rectangle", fill: "#ffffff", stroke: "#1f2937", strokeWidth: 2, text: "" }
                : type === "frame"
                  ? { id, type, x: 0, y: 0, w, h, z: 0, text: ct("Rahmen", "Frame"), fill: "#ffffff" }
                  : type === "image"
                    ? { id, type, x: 0, y: 0, w, h, z: 0, src: image!.src }
                  : { id, type: "embed", x: 0, y: 0, w, h, z: 0 };
        if (type === "linkcard" && !fields.url) throw new HttpError(400, "Eine Linkkarte braucht eine http(s)-Adresse (url).");
        next = {
          ...base,
          ...styled(fields, type, base),
          ...(type === "linkcard" ? linkCard(fields) : {}),
          x: clamp(at.x, -COORD, COORD),
          y: clamp(at.y, -COORD, COORD),
          w,
          h,
          z: fields.order ? (fields.order === "back" ? --bottom : ++top) : type === "frame" ? --bottom : ++top,
          author: user.id,
        } as WhiteboardItem;
        if (type !== "sticky") delete next.author;
      }
      made.set(id, next);
    }
    for (const { i } of order) setItem(map, made.get(added[i].id)!);
  });
  return { ok: true, pageId: page.id, added, url: pageLink(page.id) };
}

async function updateWhiteboardItems(user: Identity, args: { pageId: string; items: z.infer<typeof changedItem>[] }) {
  const page = await board(user, args.pageId, true);
  const updated: string[] = [];
  const images = await pictures(user, page, args.items);
  await changeBoard(user, page, (map, current) => {
    const known = new Map(current.map((i) => [i.id, i]));
    const resolve = resolver((key) => known.get(key));
    let top = Math.max(0, ...current.map((i) => i.z || 0)),
      bottom = Math.min(0, ...current.map((i) => i.z || 0));
    for (const change of args.items) {
      const { id, ...fields } = change;
      const item = known.get(id);
      const entry = map.get(id);
      if (!item || !(entry instanceof Y.Map)) throw missing(id);
      // Only unlocked by name: `locked: false`, alone or with the change.
      if (entry.get("locked") && fields.locked !== false) throw new HttpError(409, `Element ${id.slice(0, 100)} ist gesperrt.`);
      const kind = kindOf(item);
      if (item.type !== "connector" && (fields.from !== undefined || fields.to !== undefined)) throw new HttpError(400, "from und to gibt es nur bei Verbindern.");
      if ((fields.url !== undefined || fields.title !== undefined) && kind !== "linkcard") throw new HttpError(400, "url und title gibt es nur bei Linkkarten.");
      if (fields.file !== undefined && kind !== "image") throw new HttpError(400, "file gibt es nur bei Bildern.");
      const patch: Partial<WhiteboardItem> = {
        ...styled(fields, kind, item),
        ...(kind === "linkcard" ? linkCard({ ...fields, url: fields.url ?? item.url, title: fields.title ?? item.preview?.title }) : {}),
        ...(item.type === "connector" ? connectorEnds(fields, resolve) : {}),
        ...(fields.file !== undefined ? { src: images.get(fields.file)!.src } : {}),
        ...(fields.order ? { z: fields.order === "back" ? --bottom : ++top } : {}),
      };
      // An end named again on the element it is fixed to stays fixed (#942).
      for (const side of ["from", "to"] as const) {
        const before = item[side];
        if (typeof fields[side] === "string" && patch[side]?.id && patch[side]!.id === before?.id && before?.anchor) patch[side] = { ...patch[side]!, anchor: before.anchor };
      }
      if (item.type === "connector") for (const key of ["x", "y", "w", "h"] as const) delete patch[key];
      for (const [key, value] of Object.entries(patch)) if (value !== undefined) entry.set(key, value);
      // Connectors bound to a moved or resized element follow it.
      if (patch.x !== undefined || patch.y !== undefined || patch.w !== undefined || patch.h !== undefined) {
        const box = { ...item, ...patch };
        for (const other of current)
          if (other.type === "connector")
            for (const side of ["from", "to"] as const)
              if (other[side]?.id === id) map.get(other.id)?.set(side, { ...other[side], x: box.x + box.w / 2, y: box.y + box.h / 2 });
      }
      updated.push(id);
    }
  });
  return { ok: true, pageId: page.id, updated, url: pageLink(page.id) };
}

async function removeWhiteboardItems(user: Identity, args: { pageId: string; ids: string[] }) {
  const page = await board(user, args.pageId, true);
  const removed: string[] = [];
  await changeBoard(user, page, (map, current) => {
    const known = new Map(current.map((i) => [i.id, i]));
    // A topic of a mind map goes with its branch, as on the board.
    const gone = withBranches(args.ids, current);
    for (const id of gone) {
      const item = known.get(id);
      if (!item) throw missing(id);
      if (item.locked) throw new HttpError(409, `Element ${id.slice(0, 100)} ist gesperrt.`);
    }
    for (const id of gone) {
      map.delete(id);
      removed.push(id);
    }
    // Connectors that end on a removed element go with it, as on the board.
    for (const item of current)
      if (item.type === "connector" && !gone.has(item.id) && ((item.from?.id && gone.has(item.from.id)) || (item.to?.id && gone.has(item.to.id)))) {
        map.delete(item.id);
        removed.push(item.id);
      }
  });
  return { ok: true, pageId: page.id, removed, url: pageLink(page.id) };
}

const pageId = z.uuid().describe("Page ID of the whiteboard");
const ITEM_HELP =
  "Types: sticky (note, 200×200), text, shape (`shape`: rectangle, rounded, ellipse, triangle, diamond, star, hexagon, parallelogram, arrow, cloud), connector (`from`/`to`: an element id, the `ref` of an element of this call or {x,y}; `arrow`, `route`, `dashed`, `text` as label; {id, side} instead of an id fixes the end to the top, right, bottom or left side), frame (`text` as title; frames lie below the other elements), linkcard (`url`, `title`), image (`file` from upload_file; without w/h in its own proportions). Later elements lie in front of earlier ones, `order` front or back changes that; `locked` locks an element. Coordinates in board pixels, x to the right, y downwards; elements without x/y are placed in rows right of the board's content.";
export const whiteboardTools: WhiteboardTool[] = [
  {
    name: "read_whiteboard",
    title: "Read a whiteboard",
    description:
      "Lists the elements of a whiteboard from back to front (frames always behind the rest) with their id (what update_whiteboard_items and remove_whiteboard_items name), type, position and size, text (the board's markup), colours, shape, connections (from/to with the element ids; `side` on an end fixed to that side of its element), link cards (url, title), cards of pages (pageId), images (file), tables (cells) and the frame each element lies in. Covered elements show no text. Topics of mind maps carry `mindMap` (the id of the map's central topic), `mindParent`, `level` (0 = central topic), `side`, `folded` and `hidden` (inside a folded branch); their x/y are where the board places them, and the lines between them are drawn from the tree, not listed.",
    input: z.object({ pageId }),
    write: false,
    thirdParty: true,
    run: readWhiteboard as WhiteboardTool["run"],
  },
  {
    name: "render_whiteboard",
    title: "See a whiteboard as a picture",
    description:
      "Draws a whiteboard as a PNG image, to check how it looks: overlapping connectors, clipped text, alignment. The whole board by default, one frame (`frame`: its id) or a `region` in board pixels to look closer. The JSON before the image gives the drawn `region` and `scale` (image pixels per board pixel): board x = region.x + image x / scale. Close to the board, not pixel-exact: text may wrap slightly differently, emoji are left out, and so are pictures from the web (`picturesLeftOut`).",
    input: z.object({
      pageId,
      frame: z.string().trim().min(1).max(100).optional().describe("ID of a frame: only this frame"),
      region: z.object({ x: coord, y: coord, w: size, h: size }).optional().describe("Only this part of the board, in board pixels (instead of frame)"),
      width: z.number().int().min(200).max(2400).optional().describe("Width of the image in pixels at most (default 1600)"),
    }),
    write: false,
    thirdParty: true,
    run: renderWhiteboard as WhiteboardTool["run"],
  },
  {
    name: "add_whiteboard_items",
    title: "Add elements to a whiteboard",
    description:
      `Adds elements to a whiteboard, as one change like an edit on the board (open boards show it at once; at most 5000 elements per board). Pass exactly one of: \`items\` – ${ITEM_HELP} – or \`mermaid\` (a Mermaid or PlantUML diagram as editable shapes and connectors, laid out like the board's diagram import) or \`canvas\` (a JSON Canvas / Obsidian .canvas: text nodes become notes, links link cards, groups frames, edges connectors, files cards of pages of that title). \`x\`/\`y\` place a diagram or canvas (default: right of the content). Returns the new ids (with each item's ref).`,
    input: z.object({
      pageId,
      items: z.array(newItem).min(1).max(MAX_ITEMS_PER_CALL).optional(),
      ...boardSourceFields,
      x: coord.optional(),
      y: coord.optional(),
    }),
    write: true,
    run: addWhiteboardItems as WhiteboardTool["run"],
  },
  {
    name: "update_whiteboard_items",
    title: "Change whiteboard elements",
    description:
      "Changes elements of a whiteboard by their id from read_whiteboard: text, x/y, w/h, color, stroke, textColor, fontSize, bold, align, shape; connectors also from/to, arrow, route, dashed; link cards url and title; images file; all of them order (front, back) and locked. Only the fields given change; connectors bound to a moved element follow it. Locked elements are refused unless the same change says `locked: false`: people lock elements on purpose, so unlock only what you locked yourself or were asked to change. The board places the topics of a mind map itself: x/y of its central topic move the whole map, x/y of other topics are not shown.",
    input: z.object({ pageId, items: z.array(changedItem).min(1).max(MAX_ITEMS_PER_CALL) }),
    write: true,
    run: updateWhiteboardItems as WhiteboardTool["run"],
  },
  {
    name: "remove_whiteboard_items",
    title: "Remove whiteboard elements",
    description:
      "Removes elements of a whiteboard by their id from read_whiteboard; connectors attached to them go too, and a topic of a mind map goes with its whole branch (the central topic with the map). Locked elements are refused. Versions are kept as for edits on the board (restorable in Flowplan).",
    input: z.object({ pageId, ids: z.array(z.string().trim().min(1).max(100)).min(1).max(MAX_ITEMS_PER_CALL) }),
    write: true,
    destructive: true,
    run: removeWhiteboardItems as WhiteboardTool["run"],
  },
];
