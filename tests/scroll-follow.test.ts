// #1186, #1187: menus that move with their text while the document scrolls
// (components/scroll-follow.ts); the arithmetic in lib/scroll-follow.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { animatedShift, FOLLOW_RANGE, followClip, followShift, inView, keepInside, moved, toLayer, union } from "../lib/scroll-follow";

test("the layer moves by exactly what the document scrolled since the menu was placed", () => {
  // Placed at a scroll offset of 1200 px, scrolled on to 1537 px: up 337 px.
  assert.equal(followShift(1200, 1537), -337);
  assert.equal(followShift(1200, 1200), 0);
  // The scroll-driven animation shows the same at every offset (its
  // keyframes run over FOLLOW_RANGE pixels of scrolling).
  for (const [from, at] of [
    [0, 0],
    [1200, 1537],
    [1200, 3],
    [48000, 52000.5],
  ])
    assert.ok(Math.abs(animatedShift(from, at) - followShift(from, at)) < 1e-6, `${from} → ${at}`);
  assert.equal(FOLLOW_RANGE, 100000);
});

test("places are written in the layer's coordinates – unchanged while the layer moves with the text", () => {
  // Placed: the layer's origin at the window's origin.
  const placed = toLayer({ x: 700, y: 600 }, { x: 0, y: 0 });
  assert.deepEqual(placed, { x: 700, y: 600 });
  // A flyout opened after scrolling 120 px: its entry is 120 px higher on
  // the screen, and so is the layer – the same place in the layer.
  assert.deepEqual(toLayer({ x: 700, y: 480 }, { x: 0, y: -120 }), placed);
  assert.equal(moved(placed, { x: 700.2, y: 599.9 }), false);
  assert.equal(moved(placed, { x: 700, y: 560 }), true);
  assert.equal(moved(null, placed), true);
});

test("the layer is cut to the scroll container's visible height, never less than the placed menus", () => {
  const pane = { left: 240, top: 57, right: 1440, bottom: 1000 };
  // A text menu inside the pane: cut at the pane's top (the top bar above
  // stays uncovered while its selection scrolls out of view).
  assert.deepEqual(followClip(pane, { left: 500, top: 400, right: 1000, bottom: 476 }, 1000), { top: 57, bottom: 0 });
  // A block menu that opened over the top bar keeps that room.
  assert.deepEqual(followClip(pane, { left: 190, top: 8, right: 450, bottom: 552 }, 1000), { top: 8, bottom: 0 });
  // A dialog's scroller with room below it.
  assert.deepEqual(followClip({ left: 300, top: 120, right: 1100, bottom: 860 }, { left: 400, top: 300, right: 700, bottom: 400 }, 1000), { top: 120, bottom: 140 });
  // The page itself scrolls: nothing cut.
  assert.deepEqual(followClip(null, { left: 0, top: 0, right: 10, bottom: 10 }, 1000), { top: 0, bottom: 0 });
  assert.deepEqual(union(null, pane), pane);
  assert.deepEqual(union(pane, { left: 190, top: 8, right: 450, bottom: 552 }), { left: 190, top: 8, right: 1440, bottom: 1000 });
});

test("keepInside moves a box back between the edges, a too large one to the start", () => {
  assert.equal(keepInside(100, 200, 8, 1000), 0);
  assert.equal(keepInside(-40, 200, 8, 1000), 48);
  assert.equal(keepInside(900, 200, 8, 1000), -100);
  assert.equal(keepInside(50, 1200, 8, 1000), -42);
});

test("inView: a selection that left the visible height hides its menu", () => {
  const area = { top: 57, bottom: 992 };
  assert.equal(inView(500, 519, area), true);
  assert.equal(inView(20, 57, area), false);
  assert.equal(inView(40, 60, area), true);
  assert.equal(inView(992, 1011, area), false);
});
