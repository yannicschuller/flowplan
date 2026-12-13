// Connecting shapes on whiteboards (#942), free of React: fixed and floating
// connector ends, and new shapes created connected from an existing one
// (the arrow handles around a selected shape, draw.io/Camunda style).
//
// A connector end on an element is fixed when it carries an `anchor`
// (modules/whiteboards/whiteboard-model.ts): a point on a side of the element's box, kept
// when the element moves or changes size. Without one it floats and takes
// the point of the outline facing the other end, as before.
import { z } from "zod";
import { isCellText } from "@/modules/database-model/empty-value";
import { isOneOf } from "@/modules/shared/is-one-of";
import { sideVector, connectorGeometry } from "./whiteboard-geometry";
import {
  anchorPoint,
  anchorSides,
  endAnchor,
  shapeKinds,
  stickyColors,
  type AnchorSide,
  type ConnectorAnchor,
  type ConnectorEnd,
  type Point,
  type WhiteboardItem,
} from "./whiteboard-model";
import { isContainerShape, isLibraryShape, libraryDraft } from "./whiteboard-shapes-library";

type Box = { x: number; y: number; w: number; h: number };
type Target = Box & Pick<WhiteboardItem, "type" | "shape">;
type T = (de: string, en: string) => string;
export type ItemDraft = Omit<WhiteboardItem, "id" | "z">;

export const oppositeSide = (side: AnchorSide): AnchorSide =>
  side === "top" ? "bottom" : side === "bottom" ? "top" : side === "left" ? "right" : "left";
export const sideMidpoint = (side: AnchorSide): ConnectorAnchor =>
  side === "top" ? { x: 0.5, y: 0, side } : side === "bottom" ? { x: 0.5, y: 1, side } : side === "left" ? { x: 0, y: 0.5, side } : { x: 1, y: 0.5, side };
// The side for an arrow key (Alt+Arrow creates a connected shape there).
export const arrowSide = (key: string): AnchorSide | null =>
  key === "ArrowUp" ? "top" : key === "ArrowDown" ? "bottom" : key === "ArrowLeft" ? "left" : key === "ArrowRight" ? "right" : null;
// Flowchart and BPMN shapes: connectors between them are fixed by default.
export const isDiagramShape = (item: Pick<WhiteboardItem, "lib"> | undefined) => isCellText(item?.lib) && /^(flow|bpmn):/.test(item.lib);
// Elements that get the arrow handles: shapes (not containers like pools,
// lanes or groups) and sticky notes, unlocked and uncovered.
export function connectsFrom(item: Pick<WhiteboardItem, "type" | "lib" | "locked" | "covered"> | undefined): boolean {
  if (!item || item.locked || item.covered) return false;
  return item.type === "sticky" || (item.type === "shape" && !isContainerShape(item.lib));
}

// ---- fixed and floating ends ----
const round = (v: number) => Math.round(v * 1000) / 1000;
// The anchor for an end let go at `p` on `target`: near a side (within a
// quarter of the shorter side) it is fixed there, side midpoints winning
// within `snap` (or 15 % of the side); diamonds only have their vertices.
// In the middle area it floats (null).
export function dropAnchor(target: Target, p: Point, snap: number): ConnectorAnchor | null {
  const { x, y, w, h } = target;
  if (!(w > 0 && h > 0)) return null;
  const band = Math.min(w, h) * 0.25;
  const d = { top: p.y - y, bottom: y + h - p.y, left: p.x - x, right: x + w - p.x };
  const side = anchorSides.reduce((best, s) => (d[s] < d[best] ? s : best), "top");
  if (d[side] > band) return null;
  const across = side === "top" || side === "bottom";
  const len = across ? w : h;
  const offset = across ? p.x - x : p.y - y;
  let f = Math.max(0, Math.min(1, offset / len));
  if (Math.abs(offset - len / 2) <= Math.max(snap, len * 0.15) || (target.type === "shape" && target.shape === "diamond")) f = 0.5;
  return across ? { x: round(f), y: side === "top" ? 0 : 1, side } : { x: side === "left" ? 0 : 1, y: round(f), side };
}
// The side of a box facing a point, relative to the box's size (as elbows
// choose their side).
export function facingSide(box: Box, toward: Point): AnchorSide {
  const dx = toward.x - (box.x + box.w / 2),
    dy = toward.y - (box.y + box.h / 2);
  const rx = Math.max(1, box.w / 2),
    ry = Math.max(1, box.h / 2);
  return Math.abs(dx) / rx >= Math.abs(dy) / ry ? (dx >= 0 ? "right" : "left") : dy >= 0 ? "bottom" : "top";
}
// The fixed anchor that keeps an end where it is drawn now (switching a
// floating connector to fixed): the ray from the middle through `p`, taken
// to the box; anchorPoint() takes it back onto the outline at `p`.
export function anchorAt(target: Box, p: Point): ConnectorAnchor {
  const cx = target.x + target.w / 2,
    cy = target.y + target.h / 2;
  const dx = p.x - cx,
    dy = p.y - cy;
  if (!dx && !dy) return sideMidpoint("right");
  const sx = dx ? target.w / 2 / Math.abs(dx) : Infinity,
    sy = dy ? target.h / 2 / Math.abs(dy) : Infinity;
  const near = (f: number) => (Math.abs(f - 0.5) < 0.02 ? 0.5 : round(Math.max(0, Math.min(1, f))));
  if (sx <= sy) {
    const side: AnchorSide = dx > 0 ? "right" : "left";
    return { x: side === "left" ? 0 : 1, y: near((cy + dy * sx - target.y) / (target.h || 1)), side };
  }
  const side: AnchorSide = dy > 0 ? "bottom" : "top";
  return { x: near((cx + dx * sy - target.x) / (target.w || 1)), y: side === "top" ? 0 : 1, side };
}
const fraction = z.transform((value) => {
  const n = isCellText(value) ? Number(value) : value;
  return Number.isFinite(n) ? Number(n) : null;
});
// A fixed anchor from a point given as fractions of a box (draw.io's
// exitX/exitY and entryX/entryY, Excalidraw's fixedPoint): on the nearest
// side. null when the numbers cannot be read.
export function anchorFromFractions(fx: z.input<typeof fraction>, fy: z.input<typeof fraction>): ConnectorAnchor | null {
  const x = fraction.parse(fx),
    y = fraction.parse(fy);
  if (x === null || y === null) return null;
  const cx = Math.max(0, Math.min(1, x)),
    cy = Math.max(0, Math.min(1, y));
  const d = { top: cy, bottom: 1 - cy, left: cx, right: 1 - cx };
  const side = anchorSides.reduce((best, s) => (d[s] < d[best] ? s : best), "top");
  // Inside, away from every side: floating, as dropped in the middle.
  if (d[side] > 0.25) return null;
  return side === "top" || side === "bottom" ? { x: round(cx), y: side === "top" ? 0 : 1, side } : { x: side === "left" ? 0 : 1, y: round(cy), side };
}
// The ends of a connector that sit on an element (not on a device port).
function attachedEnds(connector: WhiteboardItem, items: Map<string, WhiteboardItem>) {
  return (["from", "to"] as const).filter((key) => {
    const end = connector[key];
    const target = end?.id ? items.get(end.id) : undefined;
    return !!target && target.type !== "connector" && !end!.port;
  });
}
// "Andocken": whether a connector's ends on elements are fixed, floating
// or some of each; null when no end sits on an element.
export type AttachMode = "fixed" | "floating" | "mixed";
export function attachMode(connector: WhiteboardItem, items: Map<string, WhiteboardItem>): AttachMode | null {
  const ends = attachedEnds(connector, items);
  if (!ends.length) return null;
  const fixed = ends.filter((key) => endAnchor(connector[key])).length;
  return fixed === ends.length ? "fixed" : fixed ? "mixed" : "floating";
}
const withoutAnchor = (end: ConnectorEnd): ConnectorEnd => {
  const { anchor: _anchor, ...rest } = end;
  return rest;
};
// The ends to store for switching a connector to fixed or floating. Fixed
// ends keep the point they are drawn at now; floating ends lose their anchor.
export function attachPatch(connector: WhiteboardItem, items: Map<string, WhiteboardItem>, mode: "fixed" | "floating"): Partial<WhiteboardItem> {
  const patch: Partial<WhiteboardItem> = {};
  const { a, b } = connectorGeometry(connector, items);
  for (const key of attachedEnds(connector, items)) {
    const end = connector[key]!;
    if (mode === "floating") {
      if (end.anchor !== undefined) patch[key] = withoutAnchor(end);
    } else if (!endAnchor(end)) {
      const at = key === "from" ? a : b;
      patch[key] = { ...end, x: Math.round(at.x), y: Math.round(at.y), anchor: anchorAt(items.get(end.id!)!, at) };
    }
  }
  return patch;
}
// A connector just drawn between two flowchart or BPMN shapes is fixed by
// default: its floating ends get the midpoint of the side facing the other
// end. Other connectors stay as drawn (null: nothing to change).
export function defaultAnchors(connector: WhiteboardItem, items: Map<string, WhiteboardItem>): Partial<WhiteboardItem> | null {
  const ends = attachedEnds(connector, items);
  if (ends.length !== 2 || !ends.every((key) => isDiagramShape(items.get(connector[key]!.id!)))) return null;
  const patch: Partial<WhiteboardItem> = {};
  const centre = (box: Box) => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });
  for (const key of ends) {
    const end = connector[key]!;
    if (endAnchor(end)) continue;
    const target = items.get(end.id!)!;
    const other = connector[key === "from" ? "to" : "from"]!;
    const otherTarget = items.get(other.id!)!;
    const otherAnchor = endAnchor(other);
    const toward = otherAnchor ? anchorPoint(otherTarget, otherAnchor) : centre(otherTarget);
    const anchor = sideMidpoint(facingSide(target, toward));
    const at = anchorPoint(target, anchor);
    patch[key] = { ...end, x: Math.round(at.x), y: Math.round(at.y), anchor };
  }
  return Object.keys(patch).length ? patch : null;
}
// After "Arrange automatically" the shapes stand in new places: fixed ends
// of connectors between them move to the middle of the side facing the
// other end, so the lines follow the new direction. The ends to store per
// connector id.
export function reanchorAfterLayout(items: WhiteboardItem[], positions: { id: string; x: number; y: number }[]): { id: string; props: Partial<WhiteboardItem> }[] {
  const moved = new Map(positions.map((p) => [p.id, p]));
  const placed = new Map(items.map((i) => [i.id, moved.has(i.id) ? { ...i, ...moved.get(i.id)! } : i]));
  const centre = (box: Box) => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });
  const out: { id: string; props: Partial<WhiteboardItem> }[] = [];
  for (const c of items) {
    if (c.type !== "connector" || c.locked || !c.from?.id || !c.to?.id || !(moved.has(c.from.id) || moved.has(c.to.id))) continue;
    const props: Partial<WhiteboardItem> = {};
    for (const key of ["from", "to"] as const) {
      const end = c[key]!;
      const target = placed.get(end.id!),
        other = placed.get(c[key === "from" ? "to" : "from"]!.id!);
      if (!target || !other || end.port || !endAnchor(end)) continue;
      const anchor = sideMidpoint(facingSide(target, centre(other)));
      const at = anchorPoint(target, anchor);
      props[key] = { ...end, x: Math.round(at.x), y: Math.round(at.y), anchor };
    }
    if (Object.keys(props).length) out.push({ id: c.id, props });
  }
  return out;
}
// A fixed end on an element, with the point it has now.
export function fixedEnd(target: WhiteboardItem, anchor: ConnectorAnchor): ConnectorEnd {
  const at = anchorPoint(target, anchor);
  return { id: target.id, x: Math.round(at.x), y: Math.round(at.y), anchor };
}

// ---- new connected shapes ----
// The gap between a shape and one created next to it.
export const CONNECT_GAP = 60;
const overlaps = (a: Box, b: Box, margin: number) =>
  a.x < b.x + b.w + margin && a.x + a.w + margin > b.x && a.y < b.y + b.h + margin && a.y + a.h + margin > b.y;
const contains = (outer: Box, inner: Box) =>
  outer.x <= inner.x && outer.y <= inner.y && outer.x + outer.w >= inner.x + inner.w && outer.y + outer.h >= inner.y + inner.h;
// What a new connected shape must not cover: every other element except
// lines, comments and what holds the source (its pool, lane or frame).
export function connectObstacles(items: WhiteboardItem[], source: WhiteboardItem): Box[] {
  return items.filter((i) => i.id !== source.id && !["connector", "pen", "comment"].includes(i.type) && !contains(i, source));
}
// Where a new shape of `size` goes next to `source` on `side`: centred on
// it at CONNECT_GAP, on the grid along the direction when the grid is on,
// and further out past whatever it would overlap.
export function placeConnected(source: Box, side: AnchorSide, size: { w: number; h: number }, obstacles: Box[], grid = 0, gap = CONNECT_GAP): Box {
  const v = sideVector(side);
  const horizontal = v.x !== 0;
  const box: Box = {
    x: horizontal ? (v.x > 0 ? source.x + source.w + gap : source.x - gap - size.w) : source.x + source.w / 2 - size.w / 2,
    y: horizontal ? source.y + source.h / 2 - size.h / 2 : v.y > 0 ? source.y + source.h + gap : source.y - gap - size.h,
    w: size.w,
    h: size.h,
  };
  // On the grid, rounded away from the source so the gap never shrinks.
  const onGrid = () => {
    if (grid <= 0) return;
    const key = horizontal ? "x" : "y";
    const away = (horizontal ? v.x : v.y) > 0;
    box[key] = (away ? Math.ceil : Math.floor)(box[key] / grid) * grid;
  };
  onGrid();
  const margin = Math.min(gap / 3, 16);
  for (let i = 0; i < 100; i++) {
    const hit = obstacles.find((o) => overlaps(box, o, margin));
    if (!hit) break;
    if (horizontal) box.x = v.x > 0 ? hit.x + hit.w + gap : hit.x - gap - box.w;
    else box.y = v.y > 0 ? hit.y + hit.h + gap : hit.y - gap - box.h;
    onGrid();
  }
  return { x: Math.round(box.x), y: Math.round(box.y), w: box.w, h: box.h };
}
// A new shape let go on the empty board after dragging from a handle: the
// side facing the source sits on the point (on the grid when it is on).
export function placeAtDrop(drop: Point, from: Point, size: { w: number; h: number }, grid = 0): Box {
  const dx = drop.x - from.x,
    dy = drop.y - from.y;
  const box =
    Math.abs(dx) >= Math.abs(dy)
      ? { x: dx >= 0 ? drop.x : drop.x - size.w, y: drop.y - size.h / 2, w: size.w, h: size.h }
      : { x: drop.x - size.w / 2, y: dy >= 0 ? drop.y : drop.y - size.h, w: size.w, h: size.h };
  const snap = (v: number) => (grid > 0 ? Math.round(v / grid) * grid : Math.round(v));
  return { ...box, x: snap(box.x), y: snap(box.y) };
}

// What the picker offers: "sticky", "shape:<kind>" or "lib:<library id>".
export type ConnectChoice = string;
export function choiceOf(item: Pick<WhiteboardItem, "type" | "shape" | "lib">): ConnectChoice {
  if (item.type === "sticky") return "sticky";
  return isLibraryShape(item.lib) ? `lib:${item.lib}` : `shape:${item.shape || "rectangle"}`;
}
// The shapes offered when a line from a handle is let go on the empty
// board: the next steps of a BPMN or flowchart, otherwise the source's own
// kind and the last ones used.
export function pickerChoices(source: Pick<WhiteboardItem, "type" | "shape" | "lib">, recent: ConnectChoice[] = []): ConnectChoice[] {
  if (source.lib?.startsWith("bpmn:")) return ["lib:bpmn:task", "lib:bpmn:gateway-x", "lib:bpmn:intermediate", "lib:bpmn:end"];
  if (source.lib?.startsWith("flow:")) return ["lib:flow:process", "lib:flow:decision", "lib:flow:terminator"];
  return [...new Set([choiceOf(source), ...recent.filter(validChoice), "shape:rectangle", "shape:ellipse", "shape:diamond", "sticky"])].slice(0, 4);
}
function choiceKind(choice: ConnectChoice) {
  const kind = choice.slice(6);
  return isOneOf(shapeKinds, kind) ? kind : null;
}
export const validChoice = <V>(choice: V): choice is V & ConnectChoice =>
  isCellText(choice) &&
  (choice === "sticky" ||
    (choice.startsWith("shape:") && choiceKind(choice) !== null) ||
    (choice.startsWith("lib:") && isLibraryShape(choice.slice(4))));
// The look of an element carried over to one created from it.
const LOOK_KEYS = ["type", "shape", "lib", "w", "h", "fill", "stroke", "strokeWidth", "textColor", "fontSize", "dashed", "ownColors", "align", "bold", "italic", "underline"] as const;
function look(source: WhiteboardItem): ItemDraft {
  const { type, shape, lib, w, h, fill, stroke, strokeWidth, textColor, fontSize, dashed, ownColors, align, bold, italic, underline } = source;
  const out: ItemDraft = { type, shape, lib, w, h, fill, stroke, strokeWidth, textColor, fontSize, dashed, ownColors, align, bold, italic, underline, x: 0, y: 0, text: "" };
  for (const key of LOOK_KEYS) if (out[key] === undefined) delete out[key];
  return out;
}
// The new element for a choice, without text (it opens for typing): the
// source's own kind keeps its size and colours.
export function connectedDraft(source: WhiteboardItem, choice: ConnectChoice, t: T): ItemDraft | null {
  if (!validChoice(choice)) return null;
  if (choice === choiceOf(source)) return look(source);
  if (choice === "sticky") return { type: "sticky", x: 0, y: 0, w: 200, h: 200, fill: stickyColors[0], text: "" };
  if (choice.startsWith("lib:")) {
    const draft = libraryDraft(choice.slice(4), t);
    if (!draft) return null;
    const { id: _id, ...rest } = draft;
    return { ...rest, text: "" };
  }
  const figureKind = choiceKind(choice);
  if (!figureKind) return null;
  if (source.type === "shape" && !source.lib) return { ...look(source), shape: figureKind };
  return { type: "shape", shape: figureKind, x: 0, y: 0, w: 160, h: 100, fill: "#ffffff", stroke: "#1f2937", strokeWidth: 2, text: "" };
}
// The connector from a side of `source` to `target`, both ends fixed;
// elbows between flowchart and BPMN shapes, straight otherwise.
export function connectingLine(source: WhiteboardItem, side: AnchorSide, target: WhiteboardItem, targetAnchor: ConnectorAnchor): ItemDraft {
  return {
    type: "connector",
    x: 0,
    y: 0,
    w: 0,
    h: 0,
    from: fixedEnd(source, sideMidpoint(side)),
    to: fixedEnd(target, targetAnchor),
    stroke: "#1f2937",
    strokeWidth: 2,
    endArrow: true,
    route: isDiagramShape(source) ? "elbow" : "straight",
  };
}
