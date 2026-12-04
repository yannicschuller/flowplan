// Editing image markings after they were drawn (#856 follow-up,
// lib/image-markup-edit.ts, components/image-annotator.tsx): picking a
// marking, moving and resizing it in image pixels at any zoom, and the undo
// history (one step per move or resize).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  boxOnScreen,
  canUndo,
  historyOf,
  markAt,
  movedShape,
  recordChange,
  redoChange,
  resizable,
  resizedShape,
  shapeBounds,
  shapeHit,
  textSize,
  undoChange,
  parseShapes,
  validShape,
  type Shape,
} from "../lib/image-markup-edit";
import { frameZoom, type XY } from "../lib/pinch-zoom";
import { MARKUP_ZOOM, screenToImage } from "../lib/image-markup-view";

const text: Shape = { type: "text", color: "#e03131", width: 4, at: [100, 100], text: "Hallo" };
const rect: Shape = { type: "rect", color: "#1c7ed6", width: 2, from: [300, 200], to: [200, 100] };
const ellipse: Shape = { type: "ellipse", color: "#2f9e44", width: 2, from: [400, 400], to: [600, 500] };
const arrow: Shape = { type: "arrow", color: "#212529", width: 2, from: [0, 0], to: [100, 0] };
const pen: Shape = { type: "pen", color: "#212529", width: 1, points: [[10, 10], [20, 30], [40, 20]] };
// One "letter" per 10 px at size 20 (the tests' measure).
const measure = (s: string, size: number) => s.length * size * 0.5;

test("text size: from the line width until resized, then its own", () => {
  assert.equal(textSize(text as Extract<Shape, { type: "text" }>, 1), 42);
  assert.equal(textSize({ ...(text as Extract<Shape, { type: "text" }>), width: 2 }, 2), 56);
  assert.equal(textSize({ ...(text as Extract<Shape, { type: "text" }>), size: 33 }, 2), 33);
});

test("the box of each kind of marking", () => {
  assert.deepEqual(shapeBounds(rect, 1), { x: 200, y: 100, width: 100, height: 100 });
  assert.deepEqual(shapeBounds(pen, 1), { x: 10, y: 10, width: 30, height: 20 });
  assert.deepEqual(shapeBounds(arrow, 1), { x: 0, y: 0, width: 100, height: 0 });
  // Text: measured at its size, a line high.
  const box = shapeBounds({ ...text, size: 20 } as Shape, 1, measure);
  assert.equal(box.width, 50);
  assert.equal(Math.round(box.height), 24);
});

test("picking: the topmost line first, then inside a shape or text", () => {
  const shapes = [ellipse, rect, text, arrow, pen];
  // On the arrow's line, and a few pixels beside it (within the tolerance).
  assert.equal(markAt(shapes, [50, 0], 4, 1, measure), 3);
  assert.equal(markAt(shapes, [50, 8], 4, 1, measure), 3); // half the arrow head counts as its line
  assert.equal(markAt(shapes, [50, 30], 4, 1, measure), null);
  // The pen stroke on top of everything.
  assert.equal(markAt(shapes, [20, 30], 4, 1, measure), 4);
  // Inside the rectangle (no line there): the rectangle.
  assert.equal(markAt(shapes, [250, 150], 4, 1, measure), 1);
  // Text anywhere in its box.
  assert.equal(markAt(shapes, [110, 110], 4, 1, measure), 2);
  // Inside the ellipse; nothing far away.
  assert.equal(markAt(shapes, [500, 450], 4, 1, measure), 0);
  assert.equal(markAt(shapes, [900, 900], 4, 1, measure), null);
  // The line of a later marking wins over the inside of an earlier one.
  const over = [rect, { ...arrow, from: [210, 150], to: [290, 150] } as Shape];
  assert.equal(markAt(over, [250, 150], 4, 1, measure), 1);
  assert.equal(markAt(over, [250, 120], 4, 1, measure), 0);
  // The eraser's test for text uses the same box.
  assert.ok(shapeHit({ ...text, size: 20 } as Shape, [140, 110], 0, 1, measure));
  assert.ok(!shapeHit({ ...text, size: 20 } as Shape, [160, 110], 0, 1, measure));
});

test("moving keeps everything but the place, rounded", () => {
  const moved = movedShape({ ...text, size: 31, color: "#ffffff" } as Shape, 10.123, -5);
  assert.deepEqual(moved, { ...text, size: 31, color: "#ffffff", at: [110.12, 95] });
  assert.deepEqual(movedShape(rect, 5, 5), { ...rect, from: [305, 205], to: [205, 105] });
  assert.deepEqual(movedShape(pen, 1, 2), { ...pen, points: [[11, 12], [21, 32], [41, 22]] });
});

test("resizing: text scales its font, shapes stretch from the top left", () => {
  const t = { ...text, size: 20 } as Shape;
  const box = shapeBounds(t, 1, measure);
  // The corner dragged along the diagonal by its own length: twice the size.
  const doubled = resizedShape(t, box, box.width, box.height, 1);
  assert.equal((doubled as { size: number }).size, 40);
  assert.deepEqual((doubled as { at: number[] }).at, [100, 100]);
  assert.equal((doubled as { color: string }).color, "#e03131");
  // Never below the limit, never mirrored.
  assert.equal((resizedShape(t, box, -1000, -1000, 1) as { size: number }).size, 4);
  // A text without a size of its own starts from the one of its line width.
  assert.equal((resizedShape(text, shapeBounds(text, 1, measure), 0, 0, 1) as { size: number }).size, 42);
  // Rectangle: bottom right moves, top left stays (whichever corner it was drawn from).
  assert.deepEqual(resizedShape(rect, shapeBounds(rect, 1), 50, -50, 1), { ...rect, from: [350, 150], to: [200, 100] });
  assert.deepEqual(resizedShape(rect, shapeBounds(rect, 1), -500, 0, 1), { ...rect, from: [204, 200], to: [200, 100] });
  // A flat arrow only gets longer.
  assert.deepEqual(resizedShape(arrow, shapeBounds(arrow, 1), 100, 40, 1), { ...arrow, to: [200, 0] });
  assert.ok(resizable(text) && resizable(rect) && resizable(arrow) && !resizable(pen));
});

test("under zoom: the pointer's way in screen pixels is a way in image pixels, the frame follows", () => {
  // A 1600 × 1200 image shown at 0.5, zoomed 2× about a point and panned.
  const fit = 0.5,
    size = { width: 800, height: 600 };
  const view = frameZoom({ scale: 1, pan: { x: 0, y: 0 } }, { x: 300, y: 200 }, 2, MARKUP_ZOOM, size);
  const image = (p: XY): [number, number] => {
    const q = screenToImage(view, fit, p);
    return [q.x, q.y];
  };
  // Dragging 50 screen pixels right moves a marking 50 image pixels (1 px = 1 image px at fit 0.5 × zoom 2).
  const start = image({ x: 400, y: 300 }),
    end = image({ x: 450, y: 300 });
  const moved = movedShape(rect, end[0] - start[0], end[1] - start[1]);
  assert.deepEqual(moved, { ...rect, from: [350, 200], to: [250, 100] });
  // The frame of the rectangle on screen: image box × (fit × zoom) + pan.
  const on = boxOnScreen(view, fit, shapeBounds(moved, 1));
  assert.deepEqual(on, { left: 250 + view.pan.x, top: 100 + view.pan.y, width: 100, height: 100 });
  // Unzoomed the same drag moves twice as far in the image.
  const flat = { scale: 1, pan: { x: 0, y: 0 } };
  const a = screenToImage(flat, fit, { x: 400, y: 300 }),
    b = screenToImage(flat, fit, { x: 450, y: 300 });
  assert.equal(b.x - a.x, 100);
});

test("undo history: each change one step, an image opened again can undo its markings", () => {
  let h = historyOf([rect, text]);
  assert.ok(canUndo(h));
  // A drag changes the list as it goes and is recorded once at the end.
  const before = h.shapes;
  h = { ...h, shapes: [movedShape(rect, 1, 1), text] };
  h = { ...h, shapes: [movedShape(rect, 9, 9), text] };
  h = recordChange(h, h.shapes, before);
  assert.equal(h.past.length, 1);
  h = recordChange(h, [h.shapes[0], { ...(text as Extract<Shape, { type: "text" }>), size: 50 }]);
  assert.equal(h.past.length, 2);
  // Undo: the size, then the move; then (no history left) the last marking.
  h = undoChange(h);
  assert.equal((h.shapes[1] as { size?: number }).size, undefined);
  h = undoChange(h);
  assert.deepEqual(h.shapes, [rect, text]);
  h = undoChange(h);
  assert.deepEqual(h.shapes, [rect]);
  // Redo brings each back in turn.
  h = redoChange(redoChange(redoChange(h)));
  assert.equal((h.shapes[1] as { size?: number }).size, 50);
  assert.deepEqual(h.shapes[0], movedShape(rect, 9, 9));
  assert.equal(redoChange(h), h);
  // An unchanged list is no step; a new change drops what could be redone.
  assert.equal(recordChange(h, h.shapes), h);
  h = undoChange(h);
  h = recordChange(h, []);
  assert.deepEqual(h.future, []);
  assert.ok(!canUndo(historyOf([])));
});

test("stored markings: resized text keeps its size, junk is dropped", () => {
  const stored = JSON.stringify([{ ...text, size: 37.5 }, rect, { type: "rect", color: "#000", width: 2 }, { type: "pen", color: "#000", width: 1, points: [] }, { type: "blob" }, null]);
  const shapes = parseShapes(stored);
  assert.deepEqual(shapes, [{ ...text, size: 37.5 }, rect]);
  assert.ok(!validShape({ ...text, size: -1 }));
  assert.ok(!validShape({ ...text, at: [1, Number.NaN] }));
  assert.deepEqual(parseShapes("not json"), []);
});
