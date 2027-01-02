import { test } from "node:test";
import assert from "node:assert/strict";
import { idleSeparators, placeDockBar, placeStyleBar, type ScreenRect } from "../lib/whiteboard-style-bar";

const board = { w: 600, h: 420 };
const bar = { w: 560, h: 110 }; // a wrapped bar: three rows
const rect = (left: number, top: number, w: number, h: number): ScreenRect => ({ left, top, right: left + w, bottom: top + h });
const overlaps = (a: ScreenRect, b: ScreenRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const barRect = (p: { left: number; top: number }) => rect(p.left, p.top, bar.w, bar.h);

test("the style bar goes above the selection when it fits there", () => {
  const sel = rect(20, 200, 120, 60);
  const p = placeStyleBar(bar, board, sel);
  assert.equal(p.top + bar.h, sel.top - 6);
  assert.equal(p.left, 20);
  assert.ok(!overlaps(barRect(p), sel));
});

test("near the board's top it goes below the selection, measured by its real height", () => {
  const sel = rect(40, 30, 200, 24);
  const p = placeStyleBar(bar, board, sel);
  assert.equal(p.top, sel.bottom + 6);
  assert.ok(!overlaps(barRect(p), sel));
  // A one-row bar still fits above lower down; three rows do not.
  const low = rect(40, 100, 200, 24);
  assert.equal(placeStyleBar({ w: 300, h: 40 }, board, low).top, 100 - 6 - 40);
  assert.equal(placeStyleBar(bar, board, low).top, low.bottom + 6);
});

test("it never runs past the board's right edge", () => {
  const sel = rect(520, 200, 60, 40);
  const p = placeStyleBar(bar, board, sel);
  assert.equal(p.left, board.w - 8 - bar.w);
  assert.ok(p.left >= 8);
  // Wider than the board: from its left margin.
  assert.equal(placeStyleBar({ w: 700, h: 40 }, board, sel).left, 8);
  // Left of the board (scrolled away): at its margin.
  assert.equal(placeStyleBar(bar, board, rect(-80, 200, 40, 40)).left, 8);
});

test("when neither side fits, the side with more room; the text field being edited stays free", () => {
  const tall = rect(40, 60, 200, 300);
  const p = placeStyleBar(bar, board, tall);
  // 60 px above, 60 px below: above (ties go up), on the board.
  assert.equal(p.top, 8);
  const lower = rect(40, 40, 200, 300);
  assert.equal(placeStyleBar(bar, board, lower).top, board.h - 8 - bar.h);
  // Editing a text at the top of a tall selection: the field decides.
  const field = rect(40, 40, 200, 30);
  const q = placeStyleBar(bar, board, lower, field);
  assert.equal(q.top, field.bottom + 6);
  assert.ok(!overlaps(barRect(q), field));
});

test("a selection out of view keeps the bar on the board", () => {
  const p = placeStyleBar(bar, board, rect(40, 900, 100, 40));
  assert.ok(p.top >= 8 && p.top + bar.h <= board.h - 8);
  const q = placeStyleBar(bar, board, rect(40, -400, 100, 40));
  assert.equal(q.top, 8);
});

test("a tall element on a wide board has the bar beside it, on its right first (#1958)", () => {
  const wide = { w: 1200, h: 420 };
  const small = { w: 400, h: 76 };
  const at = (sel: ScreenRect, free?: number) => placeStyleBar(small, { ...wide, free }, sel);
  assert.deepEqual(at(rect(300, 40, 200, 340)), { left: 506, top: 40 });
  assert.deepEqual(at(rect(900, 40, 200, 340)), { left: 494, top: 40 });
  // A panel docked on the right: not under it.
  assert.deepEqual(at(rect(450, 40, 200, 340), 888), { left: 44, top: 40 });
  // Reaching past the board's edges: beside it, on the board.
  assert.deepEqual(at(rect(300, -100, 200, 700)), { left: 506, top: 8 });
});

test("without room outside the handles the bar lies on them, not on the element (#1958)", () => {
  const element = rect(200, 130, 160, 160);
  // The arrow handles take 44 px more on every side, the outline 6.
  const avoid: ScreenRect = { left: 154, top: 84, right: 406, bottom: 336 };
  const p = placeStyleBar(bar, board, avoid, null, element);
  assert.ok(!overlaps(barRect(p), element));
  assert.equal(p.top, 8, "at the edge, as far from the handles as it goes");
});

// Every place in small boards, at the four edges and past them.
const boards = [{ w: 700, h: 400 }, { w: 440, h: 400 }, { w: 1200, h: 700 }];
const sizes = [[40, 20], [160, 160], [200, 32], [90, 300], [500, 120], [900, 700]];
test("the bar never lies on the element while there is room on some side (#1958)", () => {
  let without = 0;
  for (const b of boards)
    for (const h of [40, 76, 112])
      for (const [w, eh] of sizes)
        for (let x = -w + 20; x < b.w; x += 30)
          for (let y = -eh + 20; y < b.h; y += 15)
            for (const [side, up] of [[0, 30], [44, 44], [0, 0]]) {
              const size = { w: Math.min(560, b.w - 16), h };
              const el = rect(x, y, w, eh);
              const avoid = { left: x - 2 - side, top: y - 2 - up, right: x + w + 2 + side, bottom: y + eh + 2 + side };
              const p = placeStyleBar(size, b, avoid, null, el);
              const box = rect(p.left, p.top, size.w, size.h);
              assert.ok(p.left >= 8 && p.top >= 8 && box.right <= b.w - 8 && box.bottom <= b.h - 8);
              const room =
                y - 6 - h >= 8 || y + eh + 6 + h <= b.h - 8 || x + w + 6 + size.w <= b.w - 8 || x - 6 - size.w >= 8;
              if (room) assert.ok(!overlaps(box, el), JSON.stringify({ b, h, el, p }));
              else without++;
            }
  assert.ok(without > 0);
});

test("the compact layout's row moves below a selection it would cover, and only then (#1958)", () => {
  const row = { w: 344, h: 46, top: 56 };
  const small = { w: 360, h: 500 };
  const at = (el: ScreenRect, w = row.w) => placeDockBar({ ...row, w }, small, { ...el, bottom: el.bottom + 44 }, el);
  assert.equal(at(rect(40, 200, 160, 160)), null);
  assert.equal(at(rect(40, 10, 100, 40)), null);
  assert.equal(at(rect(40, 60, 160, 160)), 220 + 44 + 6);
  // Room only on the handles, then none at all: it stays.
  assert.equal(at(rect(40, 60, 160, 340)), 400 + 6);
  assert.equal(at(rect(40, 60, 160, 430)), null);
  // A short row in the middle beside the element.
  assert.equal(at(rect(4, 60, 60, 100), 200), null);
});

test("a separator stands only between two groups of a line", () => {
  // "a", "b": buttons, "|": a separator, "/": the next line of the bar.
  const shown = (bar: string) => {
    let line = 0;
    const parts = [...bar].flatMap((c) => {
      if (c === "/") return line++, [];
      const separator = c === "|";
      // A separator is half as high as a button and in its middle.
      return [{ c, separator, top: line * 32 + (separator ? 8 : 0), bottom: line * 32 + (separator ? 24 : 30) }];
    });
    const idle = idleSeparators(parts);
    return parts.map((p) => (idle.has(p) ? "." : p.c)).join("");
  };
  assert.equal(shown("ab|a|b"), "ab|a|b");
  assert.equal(shown("|ab"), ".ab");
  assert.equal(shown("ab|"), "ab.");
  assert.equal(shown("a||b"), "a|.b");
  assert.equal(shown("a||"), "a..");
  // Wrapped: after the separator, and before it.
  assert.equal(shown("a|/b|a"), "a.b|a");
  assert.equal(shown("a/|b|a"), "a.b|a");
  assert.equal(shown("a|/|b"), "a..b");
});
