import { test } from "node:test";
import assert from "node:assert/strict";
import {
  dividers,
  dropZoneAt,
  equalize,
  fits,
  flip,
  insertLeaf,
  leaves,
  pairShare,
  parseTree,
  rects,
  removeLeaf,
  resize,
  rowOf,
  sideOf,
  type SplitTree,
} from "../lib/split-tree";

// The split tree of the frames (#993): leaves are frame indices, nodes
// split side by side ("row") or top and bottom ("column").

const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;
const sizesNear = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => near(v, b[i]));

test("splitting a frame left, right, top and bottom", () => {
  // One frame: its place splits in halves.
  assert.deepEqual(insertLeaf(0, 0, "right", 1), { direction: "row", sizes: [0.5, 0.5], children: [0, 1] });
  assert.deepEqual(insertLeaf(0, 0, "left", 1), { direction: "row", sizes: [0.5, 0.5], children: [1, 0] });
  assert.deepEqual(insertLeaf(0, 0, "top", 1), { direction: "column", sizes: [0.5, 0.5], children: [1, 0] });
  // The reporter's case: two side by side, the right one split top and bottom.
  const row = insertLeaf(0, 0, "right", 1);
  const nested = insertLeaf(row, 1, "bottom", 2);
  assert.deepEqual(nested, { direction: "row", sizes: [0.5, 0.5], children: [0, { direction: "column", sizes: [0.5, 0.5], children: [1, 2] }] });
  assert.deepEqual(leaves(nested), [0, 1, 2]);
  const boxes = rects(nested);
  assert.deepEqual(boxes.get(0), { x: 0, y: 0, w: 0.5, h: 1 });
  assert.deepEqual(boxes.get(1), { x: 0.5, y: 0, w: 0.5, h: 0.5 });
  assert.deepEqual(boxes.get(2), { x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
  // Beside a frame in a row, to the side: it joins the row, taking half the frame's share.
  const three = insertLeaf(row, 1, "right", 2) as Exclude<SplitTree, number>;
  assert.deepEqual(three.children, [0, 1, 2]);
  assert.ok(sizesNear(three.sizes, [0.5, 0.25, 0.25]));
  // At the window's edge: as much as each frame of that row.
  const edge = insertLeaf(row, null, "right", 2) as Exclude<SplitTree, number>;
  assert.deepEqual(edge.children, [0, 1, 2]);
  assert.ok(sizesNear(edge.sizes, [1 / 3, 1 / 3, 1 / 3]));
  const below = insertLeaf(row, null, "bottom", 2) as Exclude<SplitTree, number>;
  assert.equal(below.direction, "column");
  assert.deepEqual(below.children[1], 2);
});

test("removing a frame collapses its parent; its room goes to its siblings", () => {
  const nested: SplitTree = { direction: "row", sizes: [0.4, 0.6], children: [0, { direction: "column", sizes: [0.5, 0.5], children: [1, 2] }] };
  assert.deepEqual(removeLeaf(nested, 2), { direction: "row", sizes: [0.4, 0.6], children: [0, 1] });
  assert.deepEqual(removeLeaf(nested, 0), { direction: "column", sizes: [0.5, 0.5], children: [1, 2] });
  assert.equal(removeLeaf(removeLeaf(nested, 0)!, 1), 2);
  assert.equal(removeLeaf(0, 0), null);
  // A node left with one child of its parent's direction joins the parent.
  const deep: SplitTree = {
    direction: "row",
    sizes: [0.5, 0.5],
    children: [0, { direction: "column", sizes: [0.5, 0.5], children: [1, { direction: "row", sizes: [0.5, 0.5], children: [2, 3] }] }],
  };
  const flat = removeLeaf(deep, 1) as Exclude<SplitTree, number>;
  assert.deepEqual(flat.children, [0, 2, 3]);
  assert.ok(sizesNear(flat.sizes, [0.5, 0.25, 0.25]));
  // Shares in proportion.
  const three = removeLeaf({ direction: "row", sizes: [0.25, 0.25, 0.5], children: [0, 1, 2] }, 1) as Exclude<SplitTree, number>;
  assert.ok(sizesNear(three.sizes, [1 / 3, 2 / 3]));
});

test("dividers: resize clamped, the others keep their room, equal again", () => {
  const three: SplitTree = { direction: "row", sizes: [0.5, 0.25, 0.25], children: [0, 1, 2] };
  const d = dividers(three);
  assert.deepEqual(
    d.map((x) => [x.key, x.at, x.direction, x.position]),
    [
      [":0", 0, "row", 0.5],
      [":1", 1, "row", 0.75],
    ],
  );
  assert.ok(near(d[1].pair.x, 0.5) && near(d[1].pair.w, 0.5));
  assert.equal(pairShare(three, [], 1), 0.5);
  const moved = resize(three, [], 1, 0.8) as Exclude<SplitTree, number>;
  assert.ok(sizesNear(moved.sizes, [0.5, 0.4, 0.1]));
  // Clamped to the minimum share of the two.
  const far = resize(three, [], 0, 0.99, 0.2) as Exclude<SplitTree, number>;
  assert.ok(sizesNear(far.sizes, [0.6, 0.15, 0.25]));
  assert.deepEqual(resize(three, [], 0, 0.6667, 0.5), resize(three, [], 0, 0.5, 0.5));
  // No change, no new tree; unknown dividers stay.
  assert.equal(resize(three, [], 0, 2 / 3), three);
  assert.equal(resize(three, [], 2, 0.5), three);
  assert.equal(resize(three, [0], 0, 0.5), three);
  assert.ok(sizesNear((equalize(moved, []) as Exclude<SplitTree, number>).sizes, [1 / 3, 1 / 3, 1 / 3]));
  // Inside a nested node.
  const nested: SplitTree = { direction: "row", sizes: [0.5, 0.5], children: [0, { direction: "column", sizes: [0.5, 0.5], children: [1, 2] }] };
  const inner = dividers(nested).find((x) => x.direction === "column")!;
  assert.deepEqual(inner.path, [1]);
  assert.deepEqual(inner.pair, { x: 0.5, y: 0, w: 0.5, h: 1 });
  const taller = resize(nested, inner.path, inner.at, 0.7) as Exclude<SplitTree, number>;
  assert.ok(sizesNear((taller.children[1] as Exclude<SplitTree, number>).sizes, [0.7, 0.3]));
  assert.deepEqual(taller.sizes, [0.5, 0.5]);
});

test("flip: side by side ⇄ top and bottom, merging with a parent of that direction", () => {
  const row = rowOf(2);
  assert.equal((flip(row, 1) as Exclude<SplitTree, number>).direction, "column");
  const nested: SplitTree = { direction: "row", sizes: [0.5, 0.5], children: [0, { direction: "column", sizes: [0.5, 0.5], children: [1, 2] }] };
  const flat = flip(nested, 2) as Exclude<SplitTree, number>;
  assert.deepEqual(flat.children, [0, 1, 2]);
  assert.ok(sizesNear(flat.sizes, [0.5, 0.25, 0.25]));
  assert.equal(flip(0, 0), 0);
});

test("low windows show columns side by side", () => {
  const column: SplitTree = { direction: "column", sizes: [0.5, 0.5], children: [0, 1] };
  assert.deepEqual(rects(column, true).get(1), { x: 0.5, y: 0, w: 0.5, h: 1 });
  assert.equal(dividers(column, true)[0].direction, "row");
});

test("where a dragged tab lands: an edge (a quarter each) or the middle", () => {
  const box = { left: 100, top: 100, width: 400, height: 200 };
  assert.equal(dropZoneAt(box, 110, 200), "left");
  assert.equal(dropZoneAt(box, 490, 200), "right");
  assert.equal(dropZoneAt(box, 300, 110), "top");
  assert.equal(dropZoneAt(box, 300, 290), "bottom");
  assert.equal(dropZoneAt(box, 300, 200), "center");
  assert.equal(dropZoneAt(box, 90, 200), null);
  // Top and bottom only where frames may stack.
  assert.equal(dropZoneAt(box, 300, 290, false), "center");
  assert.equal(dropZoneAt({ ...box, width: 0 }, 100, 200), null);
});

test("stored trees: checked, shares normalised, anything else refused", () => {
  const good = { direction: "row", sizes: [2, 2], children: [0, { direction: "column", sizes: [0.3, 0.7], children: [1, 2] }] };
  const parsed = parseTree(good, 3)!;
  assert.deepEqual(parsed, { direction: "row", sizes: [0.5, 0.5], children: [0, { direction: "column", sizes: [0.3, 0.7], children: [1, 2] }] });
  assert.ok(fits(parsed, 3));
  assert.equal(parseTree(good, 4), null);
  assert.equal(parseTree(good, 2), null);
  for (const bad of [
    null,
    "row",
    { direction: "diagonal", sizes: [1, 1], children: [0, 1] },
    { direction: "row", sizes: [1], children: [0, 1] },
    { direction: "row", sizes: [1, -1], children: [0, 1] },
    { direction: "row", sizes: [1, NaN], children: [0, 1] },
    { direction: "row", sizes: [1, 1], children: [0, 0] },
    { direction: "row", sizes: [1, 1], children: [0, 1.5] },
    { direction: "row", sizes: [1, 1], children: [0, "1"] },
  ])
    assert.equal(parseTree(bad, 2), null, JSON.stringify(bad));
  // A tiny share is lifted (a broken value, not a wish); a lone leaf is fine.
  const tiny = parseTree({ direction: "row", sizes: [1e-9, 1], children: [0, 1] }, 2) as Exclude<SplitTree, number>;
  assert.ok(tiny.sizes[0] > 0.04);
  assert.equal(parseTree(0, 1), 0);
  assert.equal(fits(undefined, 1), false);
  assert.equal(fits(rowOf(3), 3), true);
});

test("sideOf: where one box stands next to another", () => {
  const left = { x: 0, y: 0, w: 0.5, h: 1 },
    top = { x: 0.5, y: 0, w: 0.5, h: 0.5 },
    bottom = { x: 0.5, y: 0.5, w: 0.5, h: 0.5 };
  assert.equal(sideOf(left, top), "left");
  assert.equal(sideOf(top, left), "right");
  assert.equal(sideOf(top, bottom), "top");
  assert.equal(sideOf(bottom, top), "bottom");
});
