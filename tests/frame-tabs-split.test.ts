import { test } from "node:test";
import assert from "node:assert/strict";
import {
  activePlace,
  close,
  closeFrame,
  equalizeSplit,
  flipSplit,
  focus,
  legacyTree,
  move,
  moveToSplit,
  open,
  openSplit,
  placeOf,
  resizeSplit,
  restore,
  serialize,
  singleLayout,
  splitOf,
  splitRefusal,
  MAX_FRAMES,
  type Layout,
} from "../modules/app-shell/frame-tabs";
import { leaves, rects, type SplitTree } from "../modules/app-shell/split-tree";

// Nested splits of the frames (#993): a tab dropped on a frame's edge
// splits that frame; at most four frames; frame indices stay stable, the
// main frame (0, the one the address follows) stays where it is.
const A = "page=00000000-0000-4000-8000-00000000000a";
const B = "page=00000000-0000-4000-8000-00000000000b";
const C = "page=00000000-0000-4000-8000-00000000000c";
const D = "page=00000000-0000-4000-8000-00000000000d";
const E = "page=00000000-0000-4000-8000-00000000000e";
const places = (layout: Layout, frame = 0) => layout.frames[frame].tabs.map(placeOf);
const node = (tree: SplitTree) => {
  assert.ok(tree instanceof Object);
  return tree;
};

// Two frames side by side, the right one with two tabs.
function twoFrames() {
  let l = singleLayout(A, "a");
  l = open(l, B, { frame: 1, id: "b" });
  l = open(l, C, { frame: 1, id: "c" });
  return focus(l, 0);
}

test("the reporter's case: a tab to the right frame's bottom edge splits it top and bottom", () => {
  let l = twoFrames();
  assert.deepEqual(splitOf(l), { direction: "row", sizes: [0.5, 0.5], children: [0, 1] });
  l = moveToSplit(l, 1, "c", 1, "bottom");
  assert.equal(l.frames.length, 3);
  assert.deepEqual(places(l, 1), [B]);
  assert.deepEqual(places(l, 2), [C]);
  assert.equal(l.focused, 2);
  assert.deepEqual(splitOf(l), { direction: "row", sizes: [0.5, 0.5], children: [0, { direction: "column", sizes: [0.5, 0.5], children: [1, 2] }] });
  // The main frame keeps its full height and the address.
  assert.deepEqual(rects(splitOf(l)).get(0), { x: 0, y: 0, w: 0.5, h: 1 });
  assert.equal(activePlace(l, 0), A);
});

test("splitting left and top puts the new frame before; the main frame stays frame 0", () => {
  let l = singleLayout(A, "a");
  l = open(l, B, { id: "b" });
  l = moveToSplit(l, 0, "b", 0, "left");
  assert.deepEqual(splitOf(l), { direction: "row", sizes: [0.5, 0.5], children: [1, 0] });
  assert.equal(activePlace(l, 0), A);
  assert.deepEqual(places(l, 1), [B]);
  l = open(l, C, { frame: 1, id: "c" });
  l = moveToSplit(l, 1, "c", 1, "top");
  assert.deepEqual(leaves(splitOf(l)), [2, 1, 0]);
  assert.equal(activePlace(l, 0), A);
});

test("the only tab of a frame moves to another frame's edge: its frame closes", () => {
  let l = twoFrames();
  l = open(l, D, { frame: 0, id: "d" });
  // a d | b c → c below a: frame 1 keeps b.
  l = moveToSplit(l, 1, "c", 0, "bottom");
  assert.deepEqual(splitOf(l), { direction: "row", sizes: [0.5, 0.5], children: [{ direction: "column", sizes: [0.5, 0.5], children: [0, 2] }, 1] });
  // b (the only tab of frame 1) to the bottom of frame 2: frame 1 closes, frame 2 becomes 1.
  l = moveToSplit(l, 1, "b", 2, "right");
  assert.equal(l.frames.length, 3);
  assert.deepEqual(places(l, 1), [C]);
  assert.deepEqual(places(l, 2), [B]);
  assert.equal(l.focused, 2);
  assert.deepEqual(splitOf(l), { direction: "column", sizes: [0.5, 0.5], children: [0, { direction: "row", sizes: [0.5, 0.5], children: [1, 2] }] });
  // Its only tab beside its own frame: nothing changes.
  assert.equal(splitRefusal(l, 2, tabsOf(l, 2)[0], 2), "self");
  assert.equal(moveToSplit(l, 2, tabsOf(l, 2)[0], 2, "left"), l);
});
const tabsOf = (l: Layout, frame: number) => l.frames[frame].tabs.map((t) => t.id);

test("at most four frames: a fifth is refused, a move that empties its frame is not", () => {
  let l = twoFrames();
  l = open(l, D, { frame: 0, id: "d" });
  l = open(l, E, { frame: 0, id: "e" });
  l = moveToSplit(l, 1, "c", 1, "bottom");
  l = moveToSplit(l, 0, "e", 0, "bottom");
  assert.equal(l.frames.length, MAX_FRAMES);
  assert.equal(splitRefusal(l, 0, "d", 1), "full");
  assert.equal(moveToSplit(l, 0, "d", 1, "right"), l);
  assert.equal(openSplit(l, B, 0, "right"), l);
  // Opening beside does not make a fifth either.
  assert.equal(open(l, B, { frame: 4 }).frames.length, MAX_FRAMES);
  // The only tab of frame 3 to an edge of frame 1: still four.
  const only = tabsOf(l, 3)[0];
  assert.equal(splitRefusal(l, 3, only, 1), null);
  const moved = moveToSplit(l, 3, only, 1, "left");
  assert.equal(moved.frames.length, MAX_FRAMES);
});

test("closing a nested frame collapses its parent; closing the main frame makes the first in reading order the main one", () => {
  let l = twoFrames();
  l = moveToSplit(l, 1, "c", 1, "bottom");
  l = resizeSplit(l, [], 0, 0.3);
  let closed = closeFrame(l, 2);
  assert.deepEqual(splitOf(closed), { direction: "row", sizes: [0.3, 0.7], children: [0, 1] });
  assert.equal(closed.focused, 0);
  // Closing the last tab of a nested frame does the same.
  closed = close(l, 2, "c");
  assert.equal(closed.frames.length, 2);
  // The main frame goes: the first frame in reading order becomes frame 0.
  let m = singleLayout(A, "a");
  m = open(m, B, { id: "b" });
  m = open(m, C, { id: "c" });
  m = moveToSplit(m, 0, "b", 0, "right"); // a c | b
  m = moveToSplit(m, 0, "c", 0, "left"); // c | a | b → frame 2 is c, first
  assert.deepEqual(leaves(splitOf(m)), [2, 0, 1]);
  const gone = closeFrame(m, 0);
  assert.deepEqual(places(gone, 0), [C]);
  assert.deepEqual(places(gone, 1), [B]);
  assert.deepEqual(leaves(splitOf(gone)), [0, 1]);
  // Down to one frame: no tree kept.
  assert.equal(closeFrame(gone, 1).split, undefined);
});

test("moving tabs between frames keeps the tree; focus follows the moved tab", () => {
  let l = twoFrames();
  l = moveToSplit(l, 1, "c", 1, "bottom");
  l = move(l, 2, "c", 0, 0);
  // Frame 2 was left empty and closed.
  assert.equal(l.frames.length, 2);
  assert.deepEqual(places(l, 0), [C, A]);
  assert.equal(l.focused, 0);
  assert.deepEqual(splitOf(l), { direction: "row", sizes: [0.5, 0.5], children: [0, 1] });
});

test("sizes: resized and clamped, made equal, flipped", () => {
  let l = twoFrames();
  l = resizeSplit(l, [], 0, 0.95, 0.2);
  assert.deepEqual(node(splitOf(l)).sizes.map((s) => Math.round(s * 1000) / 1000), [0.8, 0.2]);
  assert.equal(resizeSplit(l, [], 0, 0.8), l);
  l = equalizeSplit(l, []);
  assert.deepEqual(node(splitOf(l)).sizes, [0.5, 0.5]);
  l = flipSplit(l, 1);
  assert.equal(node(splitOf(l)).direction, "column");
  assert.equal(resizeSplit(singleLayout(A), [], 0, 0.3).split, undefined);
});

test("openSplit: beside a frame or at the window's edge", () => {
  let l = singleLayout(A, "a");
  l = openSplit(l, B, null, "bottom", "b");
  assert.equal(node(splitOf(l)).direction, "column");
  assert.equal(l.focused, 1);
  l = openSplit(l, C, 1, "right", "c");
  assert.deepEqual(splitOf(l), { direction: "column", sizes: [0.5, 0.5], children: [0, { direction: "row", sizes: [0.5, 0.5], children: [1, 2] }] });
  assert.equal(openSplit(l, D, 7, "right"), l);
});

test("kept and read back with the tree; older layouts as they stood; frames gone collapse", () => {
  let l = twoFrames();
  l = moveToSplit(l, 1, "c", 1, "bottom");
  l = resizeSplit(l, [], 0, 0.4);
  const stored = JSON.parse(JSON.stringify(serialize(l)));
  const back = restore(stored, () => true)!;
  assert.deepEqual(back.split, l.split);
  assert.equal(back.focused, l.focused);
  assert.deepEqual(back.frames.map((f) => f.tabs.map(placeOf)), [[A], [B], [C]]);
  // A frame whose pages are gone: its room goes to its sibling.
  const without = restore(stored, (p) => p !== B)!;
  assert.equal(without.frames.length, 2);
  assert.deepEqual(without.split, { direction: "row", sizes: [0.4, 0.6], children: [0, 1] });
  assert.deepEqual(places(without, 1), [C]);
  // The main frame gone: the first frame left in reading order is the main one.
  const mainGone = restore(stored, (p) => p !== A)!;
  assert.deepEqual(places(mainGone, 0), [B]);
  assert.deepEqual(mainGone.split, { direction: "column", sizes: [0.5, 0.5], children: [0, 1] });
  // A broken tree: side by side.
  const broken = restore({ ...stored, split: { direction: "row", sizes: [1, 1], children: [0, 0, 1] } }, () => true)!;
  assert.deepEqual(broken.split, { direction: "row", sizes: [1 / 3, 1 / 3, 1 / 3], children: [0, 1, 2] });
  // From before #993: two frames, the direction and share kept apart.
  const old = { v: 1, focused: 1, frames: [{ active: 0, tabs: [{ stack: [A], index: 0 }] }, { active: 0, tabs: [{ stack: [B], index: 0 }] }] };
  assert.deepEqual(restore(old, () => true, { direction: "stacked", ratio: 60 })!.split, { direction: "column", sizes: [0.6, 0.4], children: [0, 1] });
  assert.deepEqual(restore(old, () => true)!.split, { direction: "row", sizes: [0.5, 0.5], children: [0, 1] });
  assert.equal(restore(old, () => true)!.focused, 1);
  assert.equal(restore({ ...old, frames: old.frames.slice(0, 1) }, () => true)!.split, undefined);
  assert.deepEqual(legacyTree(2, { direction: "side", ratio: 25 }), { direction: "row", sizes: [0.25, 0.75], children: [0, 1] });
  // Older versions of the app read the first two frames: still there.
  assert.equal(stored.v, 1);
  assert.equal(stored.frames.length, 3);
});
