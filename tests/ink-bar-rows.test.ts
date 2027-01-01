import test from "node:test";
import assert from "node:assert/strict";
import { groupsBesideEnd } from "../lib/ink/bar-rows";

// The PDF's annotating bar with a pen in hand: tools, favourite pens,
// colours, widths, ruler, undo – and its end (state, versions, save).
const PEN = [264, 112, 222, 112, 36, 112],
  END = 178,
  GAP = 12;
const beside = (room: number, groups = PEN) => groupsBesideEnd(groups, END, GAP, room);

test("the end of the annotating bar stands in its first row, with as many groups as fit beside it (#2099)", () => {
  // The side panel as it opens (560 px, 12 px padding on both sides).
  assert.equal(beside(536), 1);
  // Exactly the tools and the end.
  assert.equal(beside(454), 1);
  // Wider: favourites, then colours and widths come up beside it.
  assert.equal(beside(578), 2);
  assert.equal(beside(577), 1);
  assert.equal(beside(1000), 5);
});

test("one row, and a bar too narrow for the tools and the end, stay as they are", () => {
  assert.equal(beside(1108), 0);
  assert.equal(beside(1600), 0);
  assert.equal(beside(453), 0);
  assert.equal(beside(320), 0);
  // Fractions of a pixel do not decide.
  assert.equal(groupsBesideEnd([100.02], 50.01, 10, 160), 0);
});

test("a tool without colours and widths: the same place for the end", () => {
  const eraser = [264, 112, 36, 112];
  assert.equal(beside(536, eraser), 1);
  assert.equal(beside(750, eraser), 0);
});
