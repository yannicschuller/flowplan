// Client-safe model of whiteboards. A board is a Yjs document with one map
// "items": id → Y.Map of the properties below. Every property is a plain
// JSON value, so moving, resizing and editing text of the same item by
// different people merge property by property.
import * as Y from "yjs";
import { diagramText, type MarkerKind, type TimelineData } from "./whiteboard-diagram-model";
import { plainText } from "./whiteboard-richtext";
import type { LinkPreview } from "./whiteboard-tables";
import type { RelationGraphSpec } from "./whiteboard-relation-graph";
// Rack planning (#90): racks, devices and cables between their ports.
import { portAnchor, rackItemText, type CableData, type DeviceData, type RackData } from "./whiteboard-rack";
export const whiteboardItemTypes = [
  "sticky",
  "text",
  "shape",
  "connector",
  "pen",
  "image",
  "frame",
  "card",
  "emoji",
  "comment",
  "table",
  "timeline",
  // Videos and pages of the embed allowlist, PDFs from the board's files.
  "embed",
  // Rack planning: a rack with its units, a device mounted in it (#90).
  "rack",
  "device",
] as const;
export type WhiteboardItemType = (typeof whiteboardItemTypes)[number];
export const shapeKinds = [
  "rectangle",
  "rounded",
  "ellipse",
  "triangle",
  "diamond",
  "star",
  "hexagon",
  "parallelogram",
  "arrow",
  "cloud",
] as const;
export type ShapeKind = (typeof shapeKinds)[number];
export type Point = { x: number; y: number };
// port: the end sits on that port of a device (cables, #90).
// anchor: a fixed end (#942) – the point on a side of the target's box, as
// fractions of its width and height, that the end keeps when the target
// moves or changes size. Without one the end floats: it takes the point of
// the outline facing the other end. Older clients ignore it and draw the
// end floating.
export type AnchorSide = "top" | "right" | "bottom" | "left";
export type ConnectorAnchor = { x: number; y: number; side: AnchorSide };
export type ConnectorEnd = { id?: string; x: number; y: number; port?: string; anchor?: ConnectorAnchor };
export const anchorSides: readonly AnchorSide[] = ["top", "right", "bottom", "left"];
// The anchor of an end as stored, checked (any client can write it): null
// for a floating end or one that cannot be read.
export function endAnchor(end: ConnectorEnd | undefined): ConnectorAnchor | null {
  const a = end?.anchor as unknown;
  if (!a || typeof a !== "object") return null;
  const { x, y, side } = a as Record<string, unknown>;
  if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y) || !anchorSides.includes(side as AnchorSide)) return null;
  const s = side as AnchorSide;
  const clamp = (v: number) => Math.max(0, Math.min(1, v));
  // The fraction along the side counts; the other one is the side itself.
  return s === "top" || s === "bottom" ? { x: clamp(x), y: s === "top" ? 0 : 1, side: s } : { x: s === "left" ? 0 : 1, y: clamp(y), side: s };
}
// Where a fixed anchor lies on a target: the point of its box side, taken
// to the outline along the ray from the middle (on a box that is the point
// itself, on a circle or diamond the curve or edge behind it).
export function anchorPoint(target: Pick<WhiteboardItem, "x" | "y" | "w" | "h" | "type" | "shape">, anchor: ConnectorAnchor): Point {
  const cx = target.x + target.w / 2,
    cy = target.y + target.h / 2;
  const dx = target.x + anchor.x * target.w - cx,
    dy = target.y + anchor.y * target.h - cy;
  if (!dx && !dy) return { x: cx, y: cy };
  const s = outlineScale(target.type === "shape" ? target.shape || "rectangle" : "rectangle", target.w, target.h, dx, dy);
  return { x: cx + dx * s, y: cy + dy * s };
}
export type WhiteboardItem = {
  id: string;
  type: WhiteboardItemType;
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
  rotation?: number;
  text?: string;
  fontSize?: number;
  align?: "left" | "center" | "right";
  bold?: boolean;
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  textColor?: string;
  shape?: ShapeKind;
  points?: number[];
  from?: ConnectorEnd;
  to?: ConnectorEnd;
  route?: "straight" | "elbow" | "curved";
  startArrow?: boolean;
  endArrow?: boolean;
  dashed?: boolean;
  src?: string;
  pageId?: string;
  emoji?: string;
  locked?: boolean;
  // Covered for everyone until someone uncovers it (workshops: collect
  // answers hidden, then reveal together). Its content is not rendered.
  covered?: boolean;
  author?: string;
  // Tables: cell texts by row; the first row can be a header, the first
  // column too (#455). Background colours of whole rows and columns
  // ("#rrggbb" or "" for none), and the previews of lone addresses in cells
  // by address (lib/whiteboard-tables.ts).
  cells?: string[][];
  header?: boolean;
  headerCol?: boolean;
  rowFills?: string[];
  colFills?: string[];
  links?: Record<string, LinkPreview>;
  // Comment pins: the thread, and whether it is done.
  messages?: WhiteboardMessage[];
  resolved?: boolean;
  // Votes by person (voting sessions).
  votes?: Record<string, boolean>;
  // Stamps (quick reactions) by person: user id → emoji.
  stamps?: Record<string, string>;
  // Cards: a record of a database (pageId is the database) instead of a page.
  rowId?: string;
  // Cards (#1071, lib/whiteboard-pins.ts): drawn as a compact map pin
  // ("pin"); absent: the card. Older clients draw the card.
  cardStyle?: "pin";
  // Pen strokes drawn with a stylus: pressure 0–1 per point.
  pressures?: number[];
  // Images from the image search: author and licence.
  credit?: string;
  // Diagrams (lib/whiteboard-diagram-model.ts): a shape of a library
  // ("flow:decision"), connector ends, a prototype click link ("frame:<id>" or
  // "back") and the data of a timeline element.
  lib?: string;
  startMarker?: MarkerKind;
  endMarker?: MarkerKind;
  proto?: string;
  timeline?: TimelineData;
  // Groups, outermost first (lib/whiteboard-groups.ts).
  groups?: string[];
  italic?: boolean;
  underline?: boolean;
  // Stickies: tags shown as coloured chips (lib/whiteboard-tags.ts).
  tags?: string[];
  // A link on the element: http(s), mailto or "#item=<id>" on this board.
  link?: string;
  // Images: the part shown, as fractions of the whole picture (0–1).
  crop?: { x: number; y: number; w: number; h: number };
  // Frames: place in the presentation (frames panel; frames without one
  // follow in reading order), speaker notes, and whether the presentation
  // skips the frame.
  slide?: number;
  notes?: string;
  presentHidden?: boolean;
  // Embeds: the link as pasted, and the PDF page shown. A link card (an
  // embed without src, #455) shows `url` with the page's preview.
  url?: string;
  page?: number;
  // A Flowlet's frame (#1318, lib/flowlet-surfaces.ts): an embed without
  // src and url; its data sources and its state are JSON texts of their own.
  flowlet?: import("./flowlet-surfaces").BoardFlowlet;
  flowletBindings?: string;
  flowletData?: string;
  // PDFs (#455, lib/whiteboard-pdf-pages.ts): the pages the element shows
  // (absent: all), and whether the PDF's annotations stay hidden on it.
  pages?: number[];
  hideInk?: boolean;
  // Comment pins (#455): the badge's colour, a name of lib/comment-colors.ts
  // (absent: the orange every pin had before).
  commentColor?: string;
  preview?: LinkPreview;
  // Planning poker: the value taken over for this note (a label on it).
  estimate?: string;
  // Rack planning (lib/whiteboard-rack.ts): a rack's units and limits, a
  // device with its ports and the rack and lowest unit it is mounted at,
  // the properties of a cable (a connector).
  rack?: RackData;
  device?: DeviceData;
  rackId?: string;
  u?: number;
  cable?: CableData;
  // Pen strokes (#455): opacity 0.1–1 (missing: opaque) and highlighter
  // strokes, multiplied over what lies under them (lib/whiteboard-pen.ts).
  opacity?: number;
  highlight?: boolean;
  // Frames (#455): collapsed to their title bar, with the ids of what they
  // hide (lib/whiteboard-collapse.ts).
  collapsed?: string[];
  // Colours picked freely with the colour wheel (#455): shown as stored on
  // the dark canvas too (lib/whiteboard-own-colors.ts).
  ownColors?: string[];
  // Text and shapes (#1017, lib/whiteboard-text-fit.ts): how the text fits
  // the element (absent: "fixed"), and the font size shown in "shrink".
  textFit?: "grow" | "shrink" | "fixed";
  fitSize?: number;
  // Frames of "Relationen als Diagramm" (#1073): the start record, the
  // properties followed, levels and layout, so "Aktualisieren" can run it
  // again. Read through frameGraphSpec() (lib/whiteboard-relation-graph.ts).
  relationGraph?: RelationGraphSpec;
  // Stickies, text and shapes (#1084, lib/whiteboard-text-style.ts): the
  // typeface of the text (absent: the board's). A sticky's `src` is its
  // cover picture.
  font?: "serif" | "mono" | "patrick";
  // Mind maps (lib/whiteboard-mindmap.ts, docs/specs/mind-maps.md): a topic
  // names its map (the id of the central topic; the central topic names
  // itself), its parent, its place among its siblings and – main branches
  // only – its side. The board places topics itself and draws the lines from
  // `mindParent`; stored x/y are kept close for older clients and readers
  // that do not lay out. Older clients show the topics as shapes.
  mindMap?: string;
  mindParent?: string;
  mindOrder?: number;
  mindSide?: "left" | "right";
  mindFolded?: boolean;
  // Central topic only: the layout of the map.
  mindLayout?: MindLayout;
  // Never stored: marks the lines applyMindLayout() adds to the view.
  mindLine?: true;
};
export type MindLayout = "both" | "right" | "down";
export type WhiteboardMessage = {
  id: string;
  author: string;
  name: string;
  // The plain text (search, summaries, guests, older clients).
  text: string;
  at: number;
  // Formatted like page comments (#455, lib/whiteboard-comments.ts): marks,
  // people and pages mentioned, attachments, link previews. Read through
  // boardMessageContent(); never trusted as stored.
  content?: unknown;
  // Edited by its author (#455): when, last ("bearbeitet").
  edited?: number;
  // The first message of a pin with replies, deleted by its author: kept
  // as "Kommentar gelöscht" without text or content.
  deleted?: boolean;
};
// Board-wide state shared by everyone: voting session and timer.
export type WhiteboardMeta = {
  // hidden: everyone sees only their own votes until the vote ends.
  voting?: { active: boolean; max: number; hidden?: boolean };
  // "Folge mir": everyone follows this person's view.
  presenter?: { userId: string; name: string; since: number };
  timer?: { endsAt: number | null; remaining: number; duration: number };
  // Background music while the timer runs (components/whiteboard/timer-music.ts).
  music?: { track: string };
};
export const stickyColors = [
  "#fff6b6",
  "#ffd8a8",
  "#ffc9c9",
  "#fcc2d7",
  "#d0bfff",
  "#bac8ff",
  "#a5d8ff",
  "#b2f2bb",
  "#d8f5a2",
  "#e9ecef",
];
export const strokeColors = [
  "#1f2937",
  "#e03131",
  "#f08c00",
  "#2f9e44",
  "#1971c2",
  "#7048e8",
  "#c2255c",
  "#868e96",
];
export const fillColors = [
  "transparent",
  "#ffffff",
  "#fff3bf",
  "#ffe8cc",
  "#ffe3e3",
  "#e5dbff",
  "#dbe4ff",
  "#d3f9d8",
  "#f1f3f5",
];
// Images on boards only come from the workspace or public HTTPS addresses.
export const safeImageSource = (src?: string) =>
  !!src &&
  (/^\/api\/files\/[\w-]+$/.test(src) ||
    /^\/api\/share\/[\w-]+\/files\/[\w-]+$/.test(src) ||
    /^https:\/\//i.test(src));
// The pictures of link cards and table previews (#455): `image` and `icon`
// of `preview` and of each of `links`. `map` gives what to keep instead
// (undefined: the picture is dropped). Shared and published boards serve
// and rewrite exactly these besides `src` (lib/publication.ts, #898).
const PICTURE_KEYS = ["image", "icon"] as const;
export function mapPreviewPictures(preview: unknown, map: (value: string) => string | undefined): unknown {
  if (!preview || typeof preview !== "object" || Array.isArray(preview)) return preview;
  const out = { ...(preview as Record<string, unknown>) };
  for (const key of PICTURE_KEYS) {
    if (out[key] === undefined) continue;
    const kept = typeof out[key] === "string" ? map(out[key] as string) : undefined;
    if (kept) out[key] = kept;
    else delete out[key];
  }
  return out;
}
export function mapLinkPictures(links: unknown, map: (value: string) => string | undefined): unknown {
  if (!links || typeof links !== "object" || Array.isArray(links)) return links;
  return Object.fromEntries(Object.entries(links as Record<string, unknown>).map(([url, preview]) => [url, mapPreviewPictures(preview, map)]));
}
export function previewPictures(item: { preview?: unknown; links?: unknown }): string[] {
  const out: string[] = [];
  const take = (value: string) => (out.push(value), value);
  mapPreviewPictures(item.preview, take);
  mapLinkPictures(item.links, take);
  return out;
}
export function itemText(item: Partial<WhiteboardItem>) {
  return [
    typeof item.text === "string" ? plainText(item.text) : item.text,
    ...(Array.isArray(item.tags) ? item.tags.filter((tag) => typeof tag === "string") : []),
    item.type === "embed" && typeof item.url === "string" ? item.url : undefined,
    item.type === "embed" && typeof item.preview?.title === "string" ? item.preview.title : undefined,
    item.type === "embed" && typeof item.flowlet?.label === "string" ? item.flowlet.label : undefined,
    item.emoji,
    ...(item.cells || []).flat(),
    ...(item.messages || []).map((m) => m.text),
    ...diagramText(item),
    ...rackItemText(item),
  ]
    .filter(Boolean)
    .join(" ")
    .trim();
}
// Whether an element's text opens for editing (double click, Enter): not
// locked, not covered and of a kind with a text of its own (#891).
const TEXT_EDIT_TYPES: readonly WhiteboardItemType[] = ["sticky", "text", "shape", "frame", "connector"];
export const textEditable = <T extends Pick<WhiteboardItem, "type" | "locked" | "covered">>(item: T | null | undefined): item is T =>
  !!item &&!item.locked && !item.covered && TEXT_EDIT_TYPES.includes(item.type);
export const emptyTable = (rows = 3, cols = 3) =>
  Array.from({ length: rows }, () => Array.from({ length: cols }, () => ""));
// Connector ends attached to an item follow its centre, clipped to its
// outline (#942): circles and ellipses on their curve, diamonds, triangles,
// hexagons and parallelograms on their sides, rounded rectangles on their
// rounded corners; everything else on its box. A fixed end (with an
// anchor) keeps its point wherever the other end is.
export function connectorPoint(
  end: ConnectorEnd | undefined,
  items?: Map<string, WhiteboardItem>,
  toward?: Point,
): Point {
  if (!end) return { x: 0, y: 0 };
  const target = end.id ? items?.get(end.id) : undefined;
  if (!target || target.type === "connector") return { x: end.x, y: end.y };
  // Ends on a port of a device sit on that port.
  if (end.port && target.type === "device") {
    const at = portAnchor(target, end.port, items);
    if (at) return at;
  }
  const anchor = end.port ? null : endAnchor(end);
  if (anchor) return anchorPoint(target, anchor);
  const cx = target.x + target.w / 2,
    cy = target.y + target.h / 2;
  if (!toward) return { x: cx, y: cy };
  const dx = toward.x - cx,
    dy = toward.y - cy;
  if (!dx && !dy) return { x: cx, y: cy };
  const s = outlineScale(target.type === "shape" ? target.shape || "rectangle" : "rectangle", target.w, target.h, dx, dy);
  return { x: cx + dx * s, y: cy + dy * s };
}
// Where a ray from the middle of a w×h shape in direction (dx, dy) leaves
// its outline: the factor for (dx, dy).
export function outlineScale(kind: ShapeKind, w: number, h: number, dx: number, dy: number): number {
  const rx = w / 2,
    ry = h / 2;
  const box = Math.min(dx ? rx / Math.abs(dx) : Infinity, dy ? ry / Math.abs(dy) : Infinity);
  if (!rx || !ry) return box;
  switch (kind) {
    case "ellipse":
      return 1 / Math.hypot(dx / rx, dy / ry);
    case "diamond":
      return 1 / (Math.abs(dx) / rx + Math.abs(dy) / ry);
    case "triangle":
      return polygonScale([[0, -ry], [rx, ry], [-rx, ry]], dx, dy) ?? box;
    case "hexagon":
      return polygonScale([[-rx / 2, -ry], [rx / 2, -ry], [rx, 0], [rx / 2, ry], [-rx / 2, ry], [-rx, 0]], dx, dy) ?? box;
    case "parallelogram":
      return polygonScale([[-rx + w * 0.2, -ry], [rx, -ry], [rx - w * 0.2, ry], [-rx, ry]], dx, dy) ?? box;
    case "rounded": {
      // The corners of shapePath("rounded"), taken as quarter circles.
      const r = Math.min(16, w / 4, h / 4);
      const px = dx * box,
        py = dy * box;
      const ox = rx - r,
        oy = ry - r;
      if (r <= 0 || Math.abs(px) <= ox || Math.abs(py) <= oy) return box;
      // The ray against the circle around the corner's centre (the far hit).
      const ccx = Math.sign(px) * ox,
        ccy = Math.sign(py) * oy;
      const a = dx * dx + dy * dy,
        b = -2 * (dx * ccx + dy * ccy),
        c = ccx * ccx + ccy * ccy - r * r;
      const disc = b * b - 4 * a * c;
      return disc < 0 ? box : (-b + Math.sqrt(disc)) / (2 * a);
    }
    default:
      return box;
  }
}
// The ray (0,0)+t·(dx,dy) against a convex polygon around (0,0): the t
// where it leaves the polygon; null when it misses (cannot happen inside).
function polygonScale(points: [number, number][], dx: number, dy: number): number | null {
  let best: number | null = null;
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i],
      [x2, y2] = points[(i + 1) % points.length];
    const ex = x2 - x1,
      ey = y2 - y1;
    const denom = dx * ey - dy * ex;
    if (Math.abs(denom) < 1e-12) continue;
    const t = (x1 * ey - y1 * ex) / denom,
      u = (x1 * dy - y1 * dx) / denom;
    if (t > 0 && u >= -1e-9 && u <= 1 + 1e-9 && (best === null || t < best)) best = t;
  }
  return best;
}

// Comment threads and votes are shared Yjs types, so replies and votes by
// different people merge. Copies (duplicated pages, Ctrl+D, archives) store
// them as plain JSON: they are carried over into the shared type, never
// replaced by an empty one.
export function sharedArray(map: Y.Map<unknown>, key: string): Y.Array<unknown> {
  const value = map.get(key);
  if (value instanceof Y.Array) return value as Y.Array<unknown>;
  const list = Y.Array.from(Array.isArray(value) ? (value as object[]) : []) as Y.Array<unknown>;
  map.set(key, list);
  return list;
}
export function sharedMap(map: Y.Map<unknown>, key: string): Y.Map<unknown> {
  const value = map.get(key);
  if (value instanceof Y.Map) return value as Y.Map<unknown>;
  const entries = value && typeof value === "object" && !Array.isArray(value) ? Object.entries(value) : [];
  const shared = new Y.Map<unknown>(entries);
  map.set(key, shared);
  return shared;
}
