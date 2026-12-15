// Editing the markings of an image after they were drawn (#856 follow-up,
// modules/documents/ui/image-annotator.tsx): a tap or click selects a marking, a drag
// or the arrow keys move it, the frame's corner resizes text (its font size)
// and shapes, and every move or resize is one undo step. All in the image's
// own pixels; the view (zoom and pan, modules/documents/image-markup-view.ts) only changes
// where the frame is drawn. Pure, for the tests.
import { imageToScreen } from "./image-markup-view";
import type { FrameView } from "@/modules/shared/pinch-zoom";
import type { JsonValue } from "@/modules/shared/json-value";
import { z } from "zod";

export type Point = [number, number];
export type Shape =
  | { type: "pen" | "marker"; color: string; width: number; points: Point[] }
  | { type: "arrow" | "rect" | "ellipse"; color: string; width: number; from: Point; to: Point }
  // `size`: the font size in image pixels once the text was resized; until
  // then it follows the line width (textSize).
  | { type: "text"; color: string; width: number; at: Point; text: string; size?: number };
type Stroke = Extract<Shape, { points: Point[] }>;
const isStroke = (mark: Shape): mark is Stroke => mark.type === "pen" || mark.type === "marker";
export type Box = { x: number; y: number; width: number; height: number };
// The width of a line of text at a font size (the canvas measures it; the
// tests and the server estimate).
export type Measure = (text: string, size: number) => number;

export const estimateWidth: Measure = (text, size) => text.length * size * 0.58;
const round2 = (n: number) => Math.round(n * 100) / 100;
const pt = (x: number, y: number): Point => [round2(x), round2(y)];
const isPoint = (p: JsonValue | undefined): p is Point => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]);

// The font of text markings, as drawn and as typed.
export const TEXT_FONT = (size: number) => `600 ${size}px system-ui, sans-serif`;
// Text lines are this many times their font size high.
export const TEXT_LINE = 1.2;
export const TEXT_SIZE_LIMITS = { min: 4, max: 2000 };
const clampSize = (size: number) => round2(Math.min(TEXT_SIZE_LIMITS.max, Math.max(TEXT_SIZE_LIMITS.min, size)));

// The font size of a text marking in image pixels; `unit` is the line width
// of size 1 (larger images draw larger).
export const textSize = (mark: Extract<Shape, { type: "text" }>, unit: number) =>
  mark.size && mark.size > 0 ? mark.size : Math.round(14 * unit * (1 + mark.width / 2));

// A stored marking that can be drawn and edited (anything else is dropped).
export function validShape(value: JsonValue | undefined): value is Shape {
  if (!value || typeof value !== "object") return false;
  const s = value as Record<string, JsonValue | undefined>;
  if (typeof s.color !== "string" || !Number.isFinite(s.width)) return false;
  if (s.type === "pen" || s.type === "marker") return Array.isArray(s.points) && s.points.length > 0 && s.points.every(isPoint);
  if (s.type === "arrow" || s.type === "rect" || s.type === "ellipse") return isPoint(s.from) && isPoint(s.to);
  if (s.type === "text") return isPoint(s.at) && typeof s.text === "string" && (s.size === undefined || (typeof s.size === "number" && s.size > 0));
  return false;
}

// Parses stored markings; anything unexpected is dropped.
export const MAX_SHAPES = 500;
export function parseShapes(value: JsonValue | undefined): Shape[] {
  const text = z.string().safeParse(value).data;
  if (!text) return [];
  try {
    const list = JSON.parse(text);
    return Array.isArray(list) ? list.filter(validShape).slice(0, MAX_SHAPES) : [];
  } catch {
    return [];
  }
}

// The box a marking covers (its geometry, without the line width).
export function shapeBounds(mark: Shape, unit: number, measure: Measure = estimateWidth): Box {
  if (mark.type === "text") {
    const size = textSize(mark, unit);
    return { x: mark.at[0], y: mark.at[1], width: Math.max(size / 2, measure(mark.text, size)), height: size * TEXT_LINE };
  }
  const points = isStroke(mark) ? mark.points : [mark.from, mark.to];
  const xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1]);
  const x = Math.min(...xs),
    y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

// Half the drawn line of a marking in image pixels (hit tolerance, frame).
export function halfLine(mark: Shape, unit: number) {
  if (mark.type === "text") return 0;
  if (mark.type === "marker") return (mark.width * unit * 5) / 2;
  if (mark.type === "arrow") return Math.max(10 * unit, mark.width * unit * 4) / 2;
  return (mark.width * unit) / 2;
}

const inside = (b: Box, [x, y]: Point, tolerance: number) =>
  x >= b.x - tolerance && x <= b.x + b.width + tolerance && y >= b.y - tolerance && y <= b.y + b.height + tolerance;

// Is a marking within `tolerance` image pixels of the point (its line; a
// text anywhere in its box)? The eraser uses it.
export function shapeHit(mark: Shape, [x, y]: Point, tolerance: number, unit = 1, measure: Measure = estimateWidth) {
  const near = (a: Point, b: Point) => {
    const dx = b[0] - a[0],
      dy = b[1] - a[1];
    const length = dx * dx + dy * dy;
    const t = length ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / length)) : 0;
    return Math.hypot(x - (a[0] + t * dx), y - (a[1] + t * dy)) <= tolerance;
  };
  if (isStroke(mark))
    return mark.points.length === 1 ? near(mark.points[0], mark.points[0]) : mark.points.some((p, i) => i > 0 && near(mark.points[i - 1], p));
  if (mark.type === "arrow") return near(mark.from, mark.to);
  if (mark.type === "text") return inside(shapeBounds(mark, unit, measure), [x, y], tolerance);
  const [x1, y1] = mark.from,
    [x2, y2] = mark.to;
  const [left, right, top, bottom] = [Math.min(x1, x2), Math.max(x1, x2), Math.min(y1, y2), Math.max(y1, y2)];
  if (mark.type === "rect")
    return near([left, top], [right, top]) || near([right, top], [right, bottom]) || near([right, bottom], [left, bottom]) || near([left, bottom], [left, top]);
  // Ellipse: distance to the outline, normalised by the radii.
  const rx = Math.max(1, (right - left) / 2),
    ry = Math.max(1, (bottom - top) / 2);
  const d = Math.hypot((x - (left + rx)) / rx, (y - (top + ry)) / ry);
  return Math.abs(d - 1) * Math.min(rx, ry) <= tolerance;
}

// The marking a tap or click at `p` selects: the topmost whose line is
// there, else the topmost rectangle, ellipse or text the point lies in.
// `tolerance` in image pixels (a finger gets more than the mouse).
export function markAt(marks: Shape[], p: Point, tolerance: number, unit: number, measure: Measure = estimateWidth, skip = -1): number | null {
  for (let i = marks.length - 1; i >= 0; i--)
    if (i !== skip && shapeHit(marks[i], p, tolerance + halfLine(marks[i], unit), unit, measure)) return i;
  for (let i = marks.length - 1; i >= 0; i--) {
    const s = marks[i];
    if (i !== skip && (s.type === "rect" || s.type === "ellipse") && inside(shapeBounds(s, unit, measure), p, 0)) return i;
  }
  return null;
}

// Which markings have a corner handle: text (its font size) and the shapes.
export const resizable = (mark: Shape) => !isStroke(mark);

// The marking moved by (dx, dy) image pixels.
export function movedShape(mark: Shape, dx: number, dy: number): Shape {
  const by = (p: Point) => pt(p[0] + dx, p[1] + dy);
  if (isStroke(mark)) return { ...mark, points: mark.points.map(by) };
  if (mark.type === "text") return { ...mark, at: by(mark.at) };
  return { ...mark, from: by(mark.from), to: by(mark.to) };
}

// The marking after its frame's corner (bottom right of `box`, from
// shapeBounds) moved by (dx, dy) image pixels; the top left stays. Text
// scales its font (along the box's diagonal, as in notebooks, #856), the
// shapes stretch; never below a few pixels, never mirrored.
const MIN_SIDE = 4;
export function resizedShape(mark: Shape, box: Box, dx: number, dy: number, unit: number): Shape {
  if (mark.type === "text") {
    const w = Math.max(1, box.width),
      h = Math.max(1, box.height);
    const factor = 1 + (dx * w + dy * h) / (w * w + h * h);
    return { ...mark, size: clampSize(textSize(mark, unit) * Math.max(0.01, factor)) };
  }
  const sx = box.width >= 1 ? Math.max(MIN_SIDE / box.width, (box.width + dx) / box.width) : 1;
  const sy = box.height >= 1 ? Math.max(MIN_SIDE / box.height, (box.height + dy) / box.height) : 1;
  const scaled = (p: Point) => pt(box.x + (p[0] - box.x) * sx, box.y + (p[1] - box.y) * sy);
  if (isStroke(mark)) return { ...mark, points: mark.points.map(scaled) };
  return { ...mark, from: scaled(mark.from), to: scaled(mark.to) };
}

// A box of the image on the canvas (CSS pixels from its top left).
export function boxOnScreen(view: FrameView, fit: number, box: Box) {
  const a = imageToScreen(view, fit, { x: box.x, y: box.y }),
    b = imageToScreen(view, fit, { x: box.x + box.width, y: box.y + box.height });
  return { left: a.x, top: a.y, width: b.x - a.x, height: b.y - a.y };
}

// The undo history: whole lists of markings before each change (each move,
// resize, stroke or erasing gesture is one step). Undo without history
// takes the last marking away (the markings of an image opened again).
export type MarkupHistory = { shapes: Shape[]; past: Shape[][]; future: Shape[][] };
export const HISTORY_LIMIT = 100;
export const historyOf = (marks: Shape[]): MarkupHistory => ({ shapes: marks, past: [], future: [] });
// `next` becomes the list, `before` (the list before a drag began; by
// default the current one) one undo step.
export function recordChange(h: MarkupHistory, next: Shape[], before: Shape[] = h.shapes): MarkupHistory {
  if (next === before) return next === h.shapes ? h : { ...h, shapes: next };
  return { shapes: next, past: [...h.past, before].slice(-HISTORY_LIMIT), future: [] };
}
export function undoChange(h: MarkupHistory): MarkupHistory {
  if (h.past.length) return { shapes: h.past[h.past.length - 1], past: h.past.slice(0, -1), future: [...h.future, h.shapes] };
  if (h.shapes.length) return { shapes: h.shapes.slice(0, -1), past: [], future: [...h.future, h.shapes] };
  return h;
}
export function redoChange(h: MarkupHistory): MarkupHistory {
  if (!h.future.length) return h;
  return { shapes: h.future[h.future.length - 1], past: [...h.past, h.shapes].slice(-HISTORY_LIMIT), future: h.future.slice(0, -1) };
}
export const canUndo = (h: MarkupHistory) => h.past.length > 0 || h.shapes.length > 0;
export const replaced = (marks: Shape[], index: number, replacement: Shape) => marks.map((s, i) => (i === index ? replacement : s));
