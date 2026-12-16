// How the frames of the tabs share the window (#993): a tree whose leaves
// are frames (their index in Layout.frames, modules/app-shell/frame-tabs.ts) and whose
// nodes split their room side by side ("row") or top and bottom
// ("column"), each child with its share (`sizes`, summing to 1). At most
// four leaves (MAX_FRAMES). Pure, without the DOM (tests/split-tree.test.ts);
// modules/app-shell/ui/frame-tabs.tsx and modules/app-shell/ui/workspace-app.tsx draw it.
import { z } from "zod";
import { storedObject } from "@/modules/shared/stored-object";
export type SplitAxis = "row" | "column";
export type SplitNode = { direction: SplitAxis; sizes: number[]; children: SplitTree[] };
export type SplitTree = number | SplitNode;
export type Side = "left" | "right" | "top" | "bottom";
// A box as shares of the whole room (0…1).
export type Rect = { x: number; y: number; w: number; h: number };

// The smallest share a child keeps of the two around a divider, when the
// caller knows no better (modules/app-shell/ui/workspace-app.tsx turns pixels into one).
export const MIN_SHARE = 0.1;
// A stored share below this is taken for this (a broken value, not a wish).
const MIN_STORED = 0.05;
const EPSILON = 1e-9;

export const isNode = (tree: SplitTree): tree is SplitNode => typeof tree !== "number";
export const axisOf = (side: Side): SplitAxis => (side === "left" || side === "right" ? "row" : "column");

const total = (sizes: number[]) => sizes.reduce((a, b) => a + b, 0);
const normalised = (sizes: number[]) => {
  const sum = total(sizes);
  return sum > 0 ? sizes.map((s) => s / sum) : sizes.map(() => 1 / sizes.length);
};

// A node, kept simple: a single child stands for itself, a child splitting
// the same way joins its parent (its shares scaled).
export function node(direction: SplitAxis, children: SplitTree[], sizes: number[]): SplitTree {
  const kids: SplitTree[] = [];
  const shares: number[] = [];
  children.forEach((child, i) => {
    if (isNode(child) && child.direction === direction)
      child.children.forEach((grandchild, j) => {
        kids.push(grandchild);
        shares.push(sizes[i] * child.sizes[j]);
      });
    else {
      kids.push(child);
      shares.push(sizes[i]);
    }
  });
  if (kids.length === 1) return kids[0];
  return { direction, sizes: normalised(shares), children: kids };
}

// The frames in reading order: left to right, top to bottom.
export function leaves(tree: SplitTree): number[] {
  return isNode(tree) ? tree.children.flatMap(leaves) : [tree];
}

// n frames side by side, each the same share (a layout from before #993).
export function rowOf(n: number, sizes?: number[]): SplitTree {
  if (n <= 1) return 0;
  return { direction: "row", sizes: sizes && sizes.length === n ? normalised(sizes) : Array(n).fill(1 / n), children: Array.from({ length: n }, (_, i) => i) };
}

// Whether the tree holds the frames 0…n-1, each once.
export function fits(tree: SplitTree | undefined, n: number) {
  if (tree === undefined) return false;
  const all = leaves(tree);
  return all.length === n && all.every((leaf, i) => all.indexOf(leaf) === i && leaf >= 0 && leaf < n);
}

export function mapLeaves(tree: SplitTree, change: (leaf: number) => number): SplitTree {
  return isNode(tree) ? { ...tree, children: tree.children.map((c) => mapLeaves(c, change)) } : change(tree);
}

// A new frame (`leaf`) beside `target` – a frame, or null for the whole
// room (the window's edge). Beside a frame in a node of the same direction
// it joins that node and takes half of the frame's share; otherwise the
// frame's place splits in two halves.
export function insertLeaf(tree: SplitTree, target: number | null, side: Side, leaf: number): SplitTree {
  const direction = axisOf(side);
  const before = side === "left" || side === "top";
  if (target === null) {
    // At the window's edge: as much room as each frame already in that row
    // (or column) has, the rest keeps its proportions.
    const count = isNode(tree) && tree.direction === direction ? tree.children.length : 1;
    const share = 1 / (count + 1);
    return node(direction, before ? [leaf, tree] : [tree, leaf], before ? [share, 1 - share] : [1 - share, share]);
  }
  const visit = (t: SplitTree): SplitTree => {
    if (!isNode(t)) return t === target ? node(direction, before ? [leaf, t] : [t, leaf], [0.5, 0.5]) : t;
    const at = t.children.indexOf(target);
    if (at >= 0 && t.direction === direction) {
      const children = t.children.slice(),
        sizes = t.sizes.slice();
      const half = sizes[at] / 2;
      sizes[at] = half;
      const where = before ? at : at + 1;
      children.splice(where, 0, leaf);
      sizes.splice(where, 0, half);
      return { ...t, children, sizes };
    }
    return node(t.direction, t.children.map(visit), t.sizes);
  };
  return visit(tree);
}

// Without the frame `leaf`: its share goes to its siblings (in their
// proportions), a node left with one child gives way to it. Null when
// nothing is left.
export function removeLeaf(tree: SplitTree, leaf: number): SplitTree | null {
  if (!isNode(tree)) return tree === leaf ? null : tree;
  const kids: SplitTree[] = [];
  const sizes: number[] = [];
  tree.children.forEach((child, i) => {
    const kept = removeLeaf(child, leaf);
    if (kept === null) return;
    kids.push(kept);
    sizes.push(tree.sizes[i]);
  });
  if (!kids.length) return null;
  return node(tree.direction, kids, normalised(sizes));
}

export function nodeAt(tree: SplitTree, path: readonly number[]): SplitNode | null {
  let t: SplitTree = tree;
  for (const i of path) {
    if (!isNode(t) || !t.children[i]) return null;
    t = t.children[i];
  }
  return isNode(t) ? t : null;
}
function updateAt(tree: SplitTree, path: readonly number[], change: (n: SplitNode) => SplitTree): SplitTree {
  if (!isNode(tree)) return tree;
  if (!path.length) return change(tree);
  const [i, ...rest] = path;
  if (!tree.children[i]) return tree;
  const child = updateAt(tree.children[i], rest, change);
  if (child === tree.children[i]) return tree;
  return node(tree.direction, tree.children.map((c, j) => (j === i ? child : c)), tree.sizes);
}

// The share the first of the two children around the divider `at` (between
// child `at` and `at + 1`) takes of the two together (0…1).
export function pairShare(tree: SplitTree, path: readonly number[], at: number): number | null {
  const n = nodeAt(tree, path);
  if (!n || at < 0 || at >= n.children.length - 1) return null;
  return n.sizes[at] / (n.sizes[at] + n.sizes[at + 1]);
}

// Moves the divider `at` of the node at `path`: the first of its two
// children takes `share` of the two together, each keeping at least `min`.
// The other children keep their room.
export function resize(tree: SplitTree, path: readonly number[], at: number, share: number, min = MIN_SHARE): SplitTree {
  const n = nodeAt(tree, path);
  if (!n || at < 0 || at >= n.children.length - 1 || !Number.isFinite(share)) return tree;
  const low = Math.max(0, Math.min(min, 0.5));
  const clamped = Math.min(1 - low, Math.max(low, share));
  const pair = n.sizes[at] + n.sizes[at + 1];
  if (Math.abs(n.sizes[at] - clamped * pair) < EPSILON) return tree;
  return updateAt(tree, path, (t) => {
    const sizes = t.sizes.slice();
    sizes[at] = clamped * pair;
    sizes[at + 1] = pair - sizes[at];
    return { ...t, sizes };
  });
}

// Every child of the node at `path` the same share (a double-click on a divider).
export function equalize(tree: SplitTree, path: readonly number[]): SplitTree {
  const n = nodeAt(tree, path);
  if (!n) return tree;
  const share = 1 / n.children.length;
  if (n.sizes.every((s) => Math.abs(s - share) < EPSILON)) return tree;
  return updateAt(tree, path, (t) => ({ ...t, sizes: t.sizes.map(() => share) }));
}

// Where a frame sits: the path of its parent node and its place there.
export function parentOf(tree: SplitTree, leaf: number): { path: number[]; index: number } | null {
  const visit = (t: SplitTree, path: number[]): { path: number[]; index: number } | null => {
    if (!isNode(t)) return null;
    for (const [i, child] of t.children.entries()) {
      if (child === leaf) return { path, index: i };
      const found = visit(child, [...path, i]);
      if (found) return found;
    }
    return null;
  };
  return visit(tree, []);
}

// The node holding the frame turns: side by side becomes top and bottom
// and back (the tab menu's "Untereinander anzeigen").
export function flip(tree: SplitTree, leaf: number): SplitTree {
  const at = parentOf(tree, leaf);
  if (!at) return tree;
  const flipped = (n: SplitNode): SplitTree => node(n.direction === "row" ? "column" : "row", n.children, n.sizes);
  if (!at.path.length) return isNode(tree) ? flipped(tree) : tree;
  return updateAt(tree, at.path, flipped);
}

// The box of every frame. `flat`: a window too low for frames on top of
// each other (modules/app-shell/split-layout.ts STACK_MEDIA) shows them side by side.
export function rects(tree: SplitTree, flat = false): Map<number, Rect> {
  const out = new Map<number, Rect>();
  const visit = (t: SplitTree, r: Rect) => {
    if (!isNode(t)) {
      out.set(t, r);
      return;
    }
    const row = t.direction === "row" || flat;
    let at = 0;
    t.children.forEach((child, i) => {
      const s = t.sizes[i];
      visit(child, row ? { x: r.x + r.w * at, y: r.y, w: r.w * s, h: r.h } : { x: r.x, y: r.y + r.h * at, w: r.w, h: r.h * s });
      at += s;
    });
  };
  visit(tree, { x: 0, y: 0, w: 1, h: 1 });
  return out;
}

// The dividers between siblings: the node (`path`), which one (`at`), the
// direction it moves in, where it stands (`position`, along the room) and
// the box of the two children it sits between (`pair`).
export type Divider = { key: string; path: number[]; at: number; direction: SplitAxis; position: number; pair: Rect; share: number };
export function dividers(tree: SplitTree, flat = false): Divider[] {
  const out: Divider[] = [];
  const visit = (t: SplitTree, r: Rect, path: number[]) => {
    if (!isNode(t)) return;
    const direction: SplitAxis = t.direction === "row" || flat ? "row" : "column";
    const row = direction === "row";
    let at = 0;
    t.children.forEach((child, i) => {
      const s = t.sizes[i];
      const box: Rect = row ? { x: r.x + r.w * at, y: r.y, w: r.w * s, h: r.h } : { x: r.x, y: r.y + r.h * at, w: r.w, h: r.h * s };
      visit(child, box, [...path, i]);
      if (i < t.children.length - 1) {
        const next = t.sizes[i + 1];
        const pair: Rect = row ? { x: box.x, y: r.y, w: r.w * (s + next), h: r.h } : { x: r.x, y: box.y, w: r.w, h: r.h * (s + next) };
        out.push({ key: `${path.join(".")}:${i}`, path, at: i, direction, position: row ? box.x + box.w : box.y + box.h, pair, share: s / (s + next) });
      }
      at += s;
    });
  };
  visit(tree, { x: 0, y: 0, w: 1, h: 1 }, []);
  return out;
}

// Where a tab dragged over a frame's box would land: one of its edges
// (a quarter of its width or height each; top and bottom only where
// frames may stack) or its middle. Null outside the box.
export function dropZoneAt(box: { left: number; top: number; width: number; height: number }, x: number, y: number, vertical = true): Side | "center" | null {
  if (!box.width || !box.height || x < box.left || x > box.left + box.width || y < box.top || y > box.top + box.height) return null;
  const fx = (x - box.left) / box.width,
    fy = (y - box.top) / box.height;
  const near: [Side, number][] = [
    ["left", fx],
    ["right", 1 - fx],
  ];
  if (vertical) near.push(["top", fy], ["bottom", 1 - fy]);
  const [side, distance] = near.reduce((a, b) => (b[1] < a[1] ? b : a));
  return distance < 0.25 ? side : "center";
}

// Where box `a` stands next to box `b` (two frames side by side or on top
// of each other): the side of `b` it is on.
export function sideOf(a: Rect, b: Rect): Side {
  const e = 1e-6;
  if (a.x + a.w <= b.x + e) return "left";
  if (a.x >= b.x + b.w - e) return "right";
  return a.y + a.h <= b.y + e ? "top" : "bottom";
}

// A stored tree, checked (any value): only nodes of a known direction with
// as many positive shares as children, leaves 0…n-1 each once, not deeper
// than a handful of levels. Null otherwise.
export function parseTree(value: z.JSONType | undefined, n: number): SplitTree | null {
  const seen = new Set<number>();
  const visit = (v: z.JSONType | undefined, depth: number): SplitTree | null => {
    const leaf = z.number().safeParse(v);
    if (leaf.success) {
      const index = leaf.data;
      if (!Number.isInteger(index) || index < 0 || index >= n || seen.has(index)) return null;
      seen.add(index);
      return index;
    }
    const stored = storedObject.safeParse(v).data;
    if (!stored || depth > 4) return null;
    const { direction, sizes, children } = stored;
    if ((direction !== "row" && direction !== "column") || !Array.isArray(children) || !Array.isArray(sizes)) return null;
    if (!children.length || children.length !== sizes.length || children.length > n) return null;
    const sharesInput = z.array(z.number().positive()).safeParse(sizes);
    if (!sharesInput.success) return null;
    const kids: SplitTree[] = [];
    for (const child of children) {
      const kid = visit(child, depth + 1);
      if (kid === null) return null;
      kids.push(kid);
    }
    const shares = normalised(sharesInput.data).map((s) => Math.max(MIN_STORED, s));
    return node(direction, kids, normalised(shares));
  };
  const tree = visit(value, 0);
  return tree !== null && seen.size === n ? tree : null;
}
