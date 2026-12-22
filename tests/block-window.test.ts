// The blocks near the screen (#1415, #1416): found by halving, a few boxes
// read instead of every block's; hidden blocks (a folded section) skipped.
import { test } from "node:test";
import assert from "node:assert/strict";
import { windowRange } from "../modules/documents/block-window";

// Blocks of 20 px one below the other, from `start`.
const stacked = (count: number, start: number, hidden: (i: number) => boolean = () => false) => {
  const read: number[] = [];
  const box = (i: number) => {
    read.push(i);
    return hidden(i) ? null : { top: start + i * 20, bottom: start + i * 20 + 20 };
  };
  return { box, read };
};

test("the blocks that meet the band, with a few boxes read", () => {
  const { box, read } = stacked(8000, -50_000);
  // Blocks 2,399 (its bottom at -2,000) … 2,600 (its top at 2,000).
  const [first, last] = windowRange(8000, box, -2000, 2000);
  assert.equal(first, 2399);
  assert.equal(last, 2601);
  assert.ok(read.length < 40, `${read.length} boxes read`);
});

test("all, none, the edges", () => {
  assert.deepEqual(windowRange(10, stacked(10, 0).box, -1000, 1000), [0, 10]);
  assert.deepEqual(windowRange(10, stacked(10, 5000).box, -1000, 1000), [0, 0]);
  assert.deepEqual(windowRange(10, stacked(10, -5000).box, -1000, 1000), [10, 10]);
  assert.deepEqual(windowRange(0, stacked(0, 0).box, -1000, 1000), [0, 0]);
});

test("hidden blocks are skipped and never cut the band short", () => {
  // Blocks 100 … 3,999 folded away (no box), the rest laid out; block 54
  // ends at -1,000, block 99 ends at -100, block 4,000 lies far below.
  const { box } = stacked(8000, -2100, (i) => i >= 100 && i < 4000);
  const [first, last] = windowRange(8000, box, -1000, 1000);
  assert.equal(first, 54);
  assert.ok(last >= 100 && last <= 4000, `last ${last}`);
  // Everything hidden: nothing.
  const [a, b] = windowRange(50, () => null, -1000, 1000);
  assert.equal(a, b);
});
