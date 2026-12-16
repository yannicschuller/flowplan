// The sticky footer and sideways scrollbar of database tables (#1099,
// modules/databases/sticky-foot.ts): how far the footer moves up, the line it sticks to,
// and when the stand-in scrollbar shows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bottomLine, liftAt, showStuckScrollbar, stickyFootOffset, stickyFootRange, stuckBarRange } from "../modules/databases/sticky-foot";
import { stickyHeadOffset } from "../modules/databases/sticky-head";

// A pane whose visible bottom is at 1000 px, a header ending at 140 px.
const offset = (boxBottom: number, footTop = boxBottom - 130, line = 1000, headBottom = 140, room = 0) =>
  stickyFootOffset({ boxBottom, footTop, headBottom, line, room });

test("a table that ends in view keeps its footer after the last row", () => {
  assert.equal(offset(600), 0);
  assert.equal(offset(1000), 0);
  assert.equal(offset(999.5), 0);
});

test("a table going on below the visible bottom lifts its footer to it", () => {
  assert.equal(offset(1001), -1);
  assert.equal(offset(4800.5), -3800.5);
  // The footer's bottom (box bottom + offset) is then exactly the line.
  assert.equal(4800 + offset(4800), 1000);
});

test("room for a taller stand-in scrollbar lifts the footer further", () => {
  assert.equal(offset(3000, 2870, 1000, 140, 4), -2004);
  // ...also when the table's own scrollbar would just show.
  assert.equal(offset(1000, 870, 1000, 140, 4), -4);
  // Negative room is no room.
  assert.equal(offset(1000, 870, 1000, 140, -4), 0);
});

test("the footer never moves above the header row", () => {
  // The table's top is still far down: the footer stays below the header.
  assert.equal(offset(5000, 4870, 1000, 4870 - 1), -1);
  assert.equal(offset(5000, 4870, 1000, 4000), -870);
  // A very short pane.
  assert.equal(offset(3000, 2870, 200, 140), -2730);
  // A few rows stay visible below the header before the footer rises
  // from the bottom edge (its top 96 px below the header's bottom).
  assert.equal(stickyFootOffset({ boxBottom: 5000, footTop: 4870, headBottom: 900, line: 1000, minBody: 96 }), -3874);
  assert.equal(stickyFootOffset({ boxBottom: 5000, footTop: 4870, headBottom: 700, line: 1000, minBody: 96 }), -4000);
  // Header at or below the footer (nothing between): nothing moves.
  assert.equal(offset(3000, 2870, 1000, 2870), 0);
});

test("the line is the scroller's visible bottom, never below the window", () => {
  assert.equal(bottomLine(null, 900), 900);
  assert.equal(bottomLine(700, 900), 700);
  assert.equal(bottomLine(1200, 900), 900);
});

test("the stand-in scrollbar shows only for a stuck footer of a wider table", () => {
  assert.equal(showStuckScrollbar({ scrollWidth: 2000, clientWidth: 1000, offset: -20 }), true);
  assert.equal(showStuckScrollbar({ scrollWidth: 2000, clientWidth: 1000, offset: 0 }), false);
  assert.equal(showStuckScrollbar({ scrollWidth: 1000.5, clientWidth: 1000, offset: -20 }), false);
  assert.equal(showStuckScrollbar({ scrollWidth: 900, clientWidth: 1000, offset: -20 }), false);
});

// #1180: the lift as a scroll-driven animation. A pane scrolled by S; the
// table's parts at their layout positions (S = 0), the header sticking to
// `top`, the footer to `line` – what the script computes per frame
// (stickyFootOffset over what it measures) and what the animation applies
// (liftAt over the range measured once) agree at every scroll offset.
type Layout = { headTop: number; headHeight: number; footTop: number; boxBottom: number; top: number; line: number; room?: number; minBody?: number };
function measured(l: Layout, s: number) {
  const headTop = l.headTop - s;
  const footTop = l.footTop - s;
  const head = stickyHeadOffset({ headTop, headHeight: l.headHeight, bodyEnd: footTop, line: l.top });
  return { scrollTop: s, boxBottom: l.boxBottom - s, footTop, rowBottom: headTop + l.headHeight, headBottom: headTop + l.headHeight + head, line: l.line, room: l.room ?? 0, minBody: l.minBody ?? 96 };
}
function perFrame(l: Layout, s: number) {
  const m = measured(l, s);
  const lifted = stickyFootOffset(m);
  return lifted < 0 ? Math.min(0, Math.round(m.footTop + lifted) - m.footTop) : 0;
}
const layouts = {
  // A long table below a page heading, as in the issue (1000 px pane).
  long: { headTop: 300, headHeight: 40, footTop: 300 + 40 + 65_000 * 45, boxBottom: 300 + 40 + 65_000 * 45 + 130, top: 0, line: 1000 },
  // With room for a taller stand-in scrollbar and a header below a bar.
  room: { headTop: 520, headHeight: 41, footTop: 9561, boxBottom: 9691, top: 56, line: 900, room: 6 },
  // A table starting below the fold.
  low: { headTop: 1800, headHeight: 40, footTop: 6840, boxBottom: 6970, top: 0, line: 1000 },
} satisfies Record<string, Layout>;

test("the scroll-driven lift equals the per-frame lift at every scroll offset", () => {
  for (const [name, l] of Object.entries(layouts)) {
    for (const at of [0, 250, 1337, 4000]) {
      const range = stickyFootRange(measured(l, at));
      assert.ok(range, name);
      for (let s = 0; s < l.boxBottom; s += s < 12_000 ? 7 : 9_973) {
        const want = perFrame(l, s);
        assert.ok(Math.abs(liftAt(range, s) - want) <= 0.5, `${name} measured at ${at}, scrolled to ${s}: ${liftAt(range, s)} != ${want}`);
      }
    }
  }
});

test("the stuck footer sits on a whole pixel", () => {
  const l = { ...layouts.long, footTop: layouts.long.footTop + 0.4, boxBottom: layouts.long.boxBottom + 0.4 };
  const range = stickyFootRange(measured(l, 500))!;
  const top = l.footTop - 900 + liftAt(range, 900);
  assert.equal(top, Math.round(top));
});

test("a very short pane: the footer stays below the stuck header", () => {
  // 260 px of pane, the header stuck at its top: the footer's top never
  // above the header's bottom and the rows kept below it.
  const l: Layout = { headTop: 100, headHeight: 40, footTop: 5140, boxBottom: 5270, top: 0, line: 260 };
  for (const at of [2000, 3000]) {
    const range = stickyFootRange(measured(l, at))!;
    for (let s = 200; s < 5000; s += 37) assert.ok(Math.abs(liftAt(range, s) - perFrame(l, s)) <= 0.5, `scrolled to ${s}`);
  }
});

test("a footer that cannot rise has no range; the stand-in follows the footer", () => {
  // The footer already right below the header and the rows kept there.
  assert.equal(stickyFootRange({ scrollTop: 0, boxBottom: 5000, footTop: 236, rowBottom: 140, headBottom: 140, line: 1000, minBody: 96 }), null);
  assert.equal(liftAt(null, 300), 0);
  const range = stickyFootRange(measured(layouts.room, 0))!;
  const bar = stuckBarRange(range, 6)!;
  for (let s = 0; s < 9000; s += 11) assert.equal(liftAt(bar, s), Math.min(0, liftAt(range, s) + 6));
  assert.equal(stuckBarRange(range, range.lift), null);
  assert.deepEqual(stuckBarRange(range, -3), range);
});
