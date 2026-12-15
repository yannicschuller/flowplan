// The sticky footer and sideways scrollbar of database tables (#1099,
// modules/databases/sticky-foot.ts): how far the footer moves up, the line it sticks to,
// and when the stand-in scrollbar shows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bottomLine, showStuckScrollbar, stickyFootOffset } from "../modules/databases/sticky-foot";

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
