// A long table draws only the rows near the visible part (#1417,
// lib/virtual-rows.ts): the rows' tops, the rows of a stretch of the list
// and the runs to draw with the kept rows (focused, edited, open).
import { test } from "node:test";
import assert from "node:assert/strict";
import { linksPassing, rowOffsets, rowRange, rowRuns } from "../lib/virtual-rows";

test("the rows' tops add up their heights", () => {
  const offsets = rowOffsets(4, (i) => (i === 2 ? 60 : 30));
  assert.deepEqual([...offsets], [0, 30, 60, 120, 150]);
});

test("a stretch of the list gives the rows reaching into it, with an even start", () => {
  const offsets = rowOffsets(10_000, () => 40);
  // 0–400: rows 0 to 9 (row 10 starts at 400).
  assert.deepEqual(rowRange(offsets, 0, 400), { start: 0, end: 10 });
  assert.deepEqual(rowRange(offsets, -500, 399), { start: 0, end: 10 });
  // Starting in row 51: from row 50 (even), so stripes keep their colour.
  assert.deepEqual(rowRange(offsets, 2045, 2801), { start: 50, end: 71 });
  // The end of the list: the last rows, never beyond.
  assert.deepEqual(rowRange(offsets, 399_000, 401_000), { start: 9974, end: 10_000 });
  // Above or below the list (a group far off screen): nothing.
  assert.deepEqual(rowRange(offsets, -900, -100), { start: 0, end: 0 });
  assert.deepEqual(rowRange(offsets, 400_100, 401_000), { start: 0, end: 0 });
  assert.deepEqual(rowRange(rowOffsets(0, () => 40), 0, 100), { start: 0, end: 0 });
});

test("kept rows are drawn beside the window in whole pairs, merged where they touch it", () => {
  assert.deepEqual(rowRuns(40, 80, [], 10_000), [[40, 80]]);
  // An edited row far above and the open record right after the window.
  assert.deepEqual(rowRuns(40, 80, [3, 80, 50], 10_000), [[2, 4], [40, 82]]);
  // Every run starts after an even number of rows: the stripes stay.
  for (const [from, to] of rowRuns(40, 71, [3, 7, 80, 90], 10_000)) assert.ok(from % 2 === 0 && to % 2 === 0);
  // Kept rows not loaded (beyond the count) are left out; so is an empty window.
  assert.deepEqual(rowRuns(0, 0, [12_000, 7], 10_000), [[6, 8]]);
  assert.deepEqual(rowRuns(9990, 10_050, [], 10_001), [[9990, 10_001]]);
});

test("a long timeline's arrows: those that end at a drawn line or pass the drawn ones by", () => {
  const index = new Map(Array.from({ length: 1000 }, (_, i) => [`r${i}`, i]));
  const link = (from: string, to: string) => ({ from, to });
  const inside = link("r101", "r102"),
    into = link("r4", "r110"),
    out = link("r130", "r900"),
    past = link("r3", "r800"),
    // Backwards: the line further down is the one waited for.
    back = link("r700", "r5");
  assert.deepEqual(linksPassing([inside, into, out, past, back, link("r1", "r2"), link("r99", "r3"), link("r140", "r141")], index, 100, 140), [inside, into, out, past, back]);
  // The first line drawn counts, the one after the last does not.
  assert.deepEqual(linksPassing([link("r1", "r100"), link("r140", "r500")], index, 100, 140), [link("r1", "r100")]);
  // A line that is not in the list (gone since) has no arrow.
  assert.deepEqual(linksPassing([link("r101", "gone")], index, 100, 140), []);
});
