import assert from "node:assert/strict";
import { test } from "node:test";
import { viewBesidePanel, type Box, type View } from "../lib/workflows/panel-view";

// The canvas of a workflow beside its side panel (#2063): it moves only when
// the panel hides the opened step or the one after it.
const card = (x: number, y = 0): Box => ({ x, y, width: 220, height: 90 });
const at = (v: View, b: Box) => ({ left: v.x + b.x * v.zoom, right: v.x + (b.x + b.width) * v.zoom, top: v.y + b.y * v.zoom, bottom: v.y + (b.y + b.height) * v.zoom });
const seen = (v: View, b: Box, width: number, height: number) => {
  const p = at(v, b);
  return p.left >= 0 && p.right <= width && p.top >= 0 && p.bottom <= height;
};

test("nothing moves while the opened step and the next one are visible", () => {
  const view = { x: 20, y: 100, zoom: 1 };
  assert.equal(viewBesidePanel(view, { width: 600, height: 500 }, { left: 600, width: 360 }, card(0), card(300)), view);
  // Off the canvas without the panel's doing: the person looked elsewhere.
  assert.equal(viewBesidePanel(view, { width: 600, height: 500 }, { left: 600, width: 360 }, card(0), card(2000)), view);
  assert.equal(viewBesidePanel(view, { width: 600, height: 500 }, { left: 600, width: 360 }, card(0), card(600, 900)), view);
});

test("a covered next step comes out sideways only, just as far as needed", () => {
  const view = { x: 200, y: 100, zoom: 1 };
  const to = viewBesidePanel(view, { width: 600, height: 500 }, { left: 600, width: 360 }, card(0), card(300));
  assert.deepEqual(to, { x: 600 - 16 - 520, y: 100, zoom: 1 });
  // A panel over the canvas (tablets) covers the opened step itself.
  const over = viewBesidePanel({ x: 500, y: 100, zoom: 1 }, { width: 900, height: 500 }, { left: 540, width: 360 }, card(0), null);
  assert.deepEqual(over, { x: 540 - 16 - 220, y: 100, zoom: 1 });
  // A branch further down comes in as well.
  const down = viewBesidePanel({ x: 300, y: 20, zoom: 1 }, { width: 600, height: 400 }, { left: 600, width: 360 }, card(0), card(300, 260 + 60));
  assert.ok(seen(down, card(0), 600, 400) && seen(down, card(300, 320), 600, 400));
});

test("too little room for both: a little smaller, else the opened step stays whole", () => {
  // The pictured workflow: 540 px of steps at 110 %, 537 px beside the panel.
  const canvas = { width: 537, height: 486 },
    panel = { left: 537, width: 360 };
  const from = { x: 151, y: 198, zoom: 1.1 };
  const to = viewBesidePanel(from, canvas, panel, card(0), card(320));
  assert.ok(to.zoom < 1.1 && to.zoom >= 1.1 * 0.8, String(to.zoom));
  assert.ok(seen(to, card(0), 537, 486) && seen(to, card(320), 537, 486));
  const middle = (v: View) => (at(v, card(0)).top + at(v, card(0)).bottom) / 2;
  assert.ok(Math.abs(middle(to) - middle(from)) < 0.01, "it shrinks in place, not towards a corner");
  // The last step is opened (the canvas hands over the one before it): the same, towards the other side.
  const last = viewBesidePanel(from, canvas, panel, card(320), card(0));
  assert.ok(last.zoom < 1.1 && last.zoom >= 1.1 * 0.8, String(last.zoom));
  assert.ok(seen(last, card(0), 537, 486) && seen(last, card(320), 537, 486));
  // Far apart or zoomed in: the size stays, the opened step is whole and the next one looks in.
  const far = viewBesidePanel({ x: 0, y: 0, zoom: 1 }, { width: 340, height: 400 }, { left: 340, width: 360 }, card(100), card(400));
  assert.equal(far.zoom, 1);
  assert.ok(seen(far, card(100), 340, 400));
  assert.ok(at(far, card(400)).left < 340);
  // The next step lies to the left.
  const back = viewBesidePanel({ x: 0, y: 0, zoom: 1 }, { width: 340, height: 400 }, { left: 340, width: 360 }, card(400), card(100));
  assert.ok(seen(back, card(400), 340, 400));
  assert.ok(at(back, card(100)).right > 0);
});
