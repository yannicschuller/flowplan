// Touch press feedback (#777, lib/touch-press.ts): which kind of feedback a
// pressed element gets. Rows only dim – a row that scaled moved its icon
// and title sideways (#377) – and compact controls shrink around their centre.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PRESS_FLASH_KIND, PRESS_SLOP_PX, movedBeyondSlop, pressKind, wasTap } from "../lib/touch-press";

const plain = { row: false, inline: false };

test("an icon button, a chip and a tab bar button are compact", () => {
  assert.equal(pressKind({ width: 32, height: 32 }, 390, plain), "compact");
  assert.equal(pressKind({ width: 90, height: 28 }, 390, plain), "compact");
  assert.equal(pressKind({ width: 78, height: 56 }, 390, plain), "compact");
});

test("anything wider than 60 % of the window is a row", () => {
  assert.equal(pressKind({ width: 235, height: 120 }, 390, plain), "row");
  assert.equal(pressKind({ width: 230, height: 120 }, 390, plain), "compact");
});

test("a row by class or role, an inline link and a long flat box are rows", () => {
  assert.equal(pressKind({ width: 40, height: 30 }, 1024, { row: true, inline: false }), "row");
  assert.equal(pressKind({ width: 40, height: 18 }, 1024, { row: false, inline: true }), "row");
  // A sidebar row on an iPad: 230 px of 1024, but five times as wide as tall.
  assert.equal(pressKind({ width: 230, height: 30 }, 1024, plain), "row");
  // A wide-ish toolbar button is not.
  assert.equal(pressKind({ width: 150, height: 28 }, 1024, plain), "compact");
});

test("the press ends beyond the slop", () => {
  assert.equal(movedBeyondSlop(0, 0), false);
  assert.equal(movedBeyondSlop(PRESS_SLOP_PX, 0), false);
  assert.equal(movedBeyondSlop(8, 8), true);
  assert.equal(movedBeyondSlop(0, -11), true);
});

test("a quick tap's flash only dims, so the pressed box stays put after the lift", () => {
  assert.equal(PRESS_FLASH_KIND, "row");
});

test("a toolbar menu opens on a tap only, not on a swipe that starts on it (#784)", () => {
  const still = { dx: 0, dy: 0 };
  assert.equal(wasTap(still, still), true);
  assert.equal(wasTap({ dx: 4, dy: 3 }, still), true, "a finger never lands quite still");
  assert.equal(wasTap({ dx: -40, dy: 2 }, still), false, "the finger moved: a swipe");
  assert.equal(wasTap(still, { dx: -30, dy: 0 }), false, "the bar scrolled under the finger");
  assert.equal(wasTap({ dx: 2, dy: 0 }, { dx: -8, dy: 0 }), false, "scrolled by momentum, the finger lifted where it landed");
});
