// Client-safe model of whiteboards. A board is a Yjs document with one map
// "items": id → Y.Map of the properties below. Every property is a plain
// JSON value, so moving, resizing and editing text of the same item by
// different people merge property by property.
import { z } from "zod";
import { isCellText } from "@/modules/database-model/empty-value";
import type { Point } from "@/modules/whiteboards/point";
export type { Point } from "@/modules/whiteboards/point";
import type { WhiteboardItemType, ShapeKind, AnchorSide, ConnectorAnchor, ConnectorEnd, WhiteboardItem } from "@/modules/document-model/whiteboard-model-types";
export { type MindLayout, whiteboardItemTypes, type WhiteboardItemType, shapeKinds, type ShapeKind, type AnchorSide, type ConnectorAnchor, type ConnectorEnd, type WhiteboardItem, type WhiteboardMessage } from "@/modules/document-model/whiteboard-model-types";
import * as Y from "yjs";
import { diagramText } from "./whiteboard-diagram-model";
import { plainText } from "./whiteboard-richtext";
// Rack planning (#90): racks, devices and cables between their ports.
import { portAnchor, rackItemText } from "./whiteboard-rack";
export const anchorSides: readonly AnchorSide[] = ["top", "right", "bottom", "left"];
// The anchor of an end as stored, checked (any client can write it): null
// for a floating end or one that cannot be read.
export function endAnchor(end: ConnectorEnd | undefined): ConnectorAnchor | null {
  const a = end?.anchor;
  if (!z.util.isObject(a) && !Array.isArray(a)) return null;
  const { x, y, side: s } = a;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !anchorSides.includes(s)) return null;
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
// Board-wide state shared by everyone: voting session and timer.
export type WhiteboardMeta = {
  // hidden: everyone sees only their own votes until the vote ends.
  voting?: { active: boolean; max: number; hidden?: boolean };
  // "Folge mir": everyone follows this person's view.
  presenter?: { userId: string; name: string; since: number };
  timer?: { endsAt: number | null; remaining: number; duration: number };
  // Background music while the timer runs (modules/whiteboards/ui/timer-music.ts).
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
// and rewrite exactly these besides `src` (modules/publishing/publication.ts, #898).
type StoredPictures = { preview?: unknown; links?: unknown };
const PICTURE_KEYS = ["image", "icon"] as const;
export function mapPreviewPictures(preview: StoredPictures["preview"], map: (value: string) => string | undefined) {
  if (!z.util.isObject(preview)) return preview;
  const out = { ...preview };
  for (const key of PICTURE_KEYS) {
    if (out[key] === undefined) continue;
    const kept = isCellText(out[key]) ? map(out[key]) : undefined;
    if (kept) out[key] = kept;
    else delete out[key];
  }
  return out;
}
export function mapLinkPictures(links: StoredPictures["links"], map: (value: string) => string | undefined) {
  if (!z.util.isObject(links)) return links;
  return Object.fromEntries(Object.entries(links).map(([url, preview]) => [url, mapPreviewPictures(preview, map)]));
}
export function previewPictures(item: StoredPictures): string[] {
  const out: string[] = [];
  const take = (value: string) => (out.push(value), value);
  mapPreviewPictures(item.preview, take);
  mapLinkPictures(item.links, take);
  return out;
}
export function itemText(item: Partial<WhiteboardItem>) {
  return [
    isCellText(item.text) ? plainText(item.text) : item.text,
    ...(Array.isArray(item.tags) ? item.tags.filter((tag) => isCellText(tag)) : []),
    item.type === "embed" && isCellText(item.url) ? item.url : undefined,
    item.type === "embed" && isCellText(item.preview?.title) ? item.preview.title : undefined,
    item.type === "embed" && isCellText(item.flowlet?.label) ? item.flowlet.label : undefined,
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
  if (value instanceof Y.Array) return value;
  const list = new Y.Array<unknown>();
  if (Array.isArray(value)) list.push(value);
  map.set(key, list);
  return list;
}
export function sharedMap(map: Y.Map<unknown>, key: string): Y.Map<unknown> {
  const value = map.get(key);
  if (value instanceof Y.Map) return value;
  const entries = z.util.isObject(value) ? Object.entries(value) : [];
  const shared = new Y.Map<unknown>(entries);
  map.set(key, shared);
  return shared;
}
