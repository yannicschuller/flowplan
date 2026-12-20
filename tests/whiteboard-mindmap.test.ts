import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MIND_GAP,
  MIND_LINE_PREFIX,
  MIND_TOPIC_WIDTH,
  applyMindLayout,
  createMindMap,
  isMindLine,
  isMindTopic,
  mindAddChild,
  mindAddSibling,
  mindBranchColor,
  mindBranchIds,
  mindDemote,
  mindFolded,
  mindHiddenCount,
  mindLayoutPositions,
  mindMarkdown,
  mindMove,
  mindNeighbor,
  mindOutwardKey,
  mindPromote,
  mindRemapCopies,
  mindRemoveBranch,
  mindRemoveOnly,
  mindSetFolded,
  mindShowLevels,
  mindTopicHeight,
  mindTopicStyle,
  mindTreeOf,
  mindTrees,
  type MindChange,
} from "../modules/whiteboards/whiteboard-mindmap";
import { connectorGeometry } from "../modules/whiteboards/whiteboard-geometry";
import { contrastRatio, DARK_CANVAS, darkInk } from "../modules/whiteboards/whiteboard-display-colors";
import type { MindLayout, WhiteboardItem } from "../modules/whiteboards/whiteboard-model";

// A topic of map "r" (or `map`): parent, order and the rest as given.
let z = 0;
function topic(id: string, parent?: string, extra: Partial<WhiteboardItem> = {}): WhiteboardItem {
  return { id, type: "shape", shape: "rounded", x: 0, y: 0, w: 100, h: 40, z: ++z, text: id, mindMap: "r", ...(parent ? { mindParent: parent } : {}), ...extra };
}
// r ─ a (right) ─ a1, a2
//   ─ b (left)  ─ b1
//   ─ c (right)
function sample(layout?: MindLayout): WhiteboardItem[] {
  return [
    topic("r", undefined, { x: 500, y: 300, w: 200, h: 60, mindLayout: layout }),
    topic("a", "r", { mindOrder: 1, mindSide: "right" }),
    topic("a1", "a", { mindOrder: 1 }),
    topic("a2", "a", { mindOrder: 2 }),
    topic("b", "r", { mindOrder: 2, mindSide: "left" }),
    topic("b1", "b", { mindOrder: 1 }),
    topic("c", "r", { mindOrder: 3, mindSide: "right" }),
  ];
}
// The items after a change, as the board writes it.
function apply(items: readonly WhiteboardItem[], change: MindChange | null): WhiteboardItem[] {
  assert.ok(change, "the change exists");
  const removed = new Set(change.remove);
  const out = items
    .filter((i) => !removed.has(i.id))
    .map((i) => {
      const props = change.set.get(i.id);
      if (!props) return i;
      const next = { ...i } as Record<string, unknown>;
      for (const [k, v] of Object.entries(props)) {
        if (v === undefined) delete next[k];
        else next[k] = v;
      }
      return next as WhiteboardItem;
    });
  for (const a of change.add) out.push({ z: ++z, ...a } as WhiteboardItem);
  return out;
}
const tree = (items: WhiteboardItem[], id = "r") => mindTreeOf(items, id)!;
const kids = (items: WhiteboardItem[], id: string) => tree(items, id).children.get(id);
const byId = (items: WhiteboardItem[], id: string) => items.find((i) => i.id === id)!;
const topicsOf = (view: WhiteboardItem[]) => view.filter((i) => i.mindMap && !isMindLine(i));
type Box = { id: string; x: number; y: number; w: number; h: number };
function overlaps(boxes: Box[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i],
        b = boxes[j];
      if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) out.push(a.id + "/" + b.id);
    }
  return out;
}
// Stored x/y written by a change match the layout afterwards.
function assertPlaced(items: WhiteboardItem[]) {
  const view = new Map(applyMindLayout(items).map((i) => [i.id, i]));
  for (const i of items) {
    const shown = view.get(i.id);
    if (i.mindMap && shown && !i.locked) assert.deepEqual([i.x, i.y], [shown.x, shown.y], `stored place of ${i.id}`);
  }
}
// Seeded random numbers (mulberry32).
function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function randomMap(seed: number, n: number, layout: MindLayout = "both", foldChance = 0.1): WhiteboardItem[] {
  const r = rng(seed);
  const items = [topic("r", undefined, { x: 1000, y: 800, w: 220, h: 62, mindLayout: layout })];
  for (let i = 1; i < n; i++) {
    const parent = items[Math.floor(r() * r() * items.length)].id;
    items.push(
      topic("t" + i, parent, {
        mindOrder: Math.floor(r() * 5),
        mindSide: r() < 0.5 ? "left" : "right",
        mindFolded: r() < foldChance,
        w: 40 + Math.floor(r() * 220),
        h: 30 + Math.floor(r() * 90),
      }),
    );
  }
  return items;
}

// ---- Tree and repair ----

test("a sound map: order, depth, sides and main branches", () => {
  const t = tree(sample());
  assert.equal(t.rootId, "r");
  assert.equal(t.layout, "both");
  assert.deepEqual(t.order, ["r", "a", "a1", "a2", "b", "b1", "c"]);
  assert.deepEqual(t.children.get("r"), ["a", "b", "c"]);
  assert.equal(t.depth.get("a1"), 2);
  assert.equal(t.side.get("b1"), "left");
  assert.equal(t.branch.get("a2"), "a");
  assert.deepEqual(t.repaired, []);
  assert.equal(mindTrees(sample()).size, 1);
});

test("siblings sort by mindOrder, then by id; a main branch without side is right", () => {
  const items = [topic("r"), topic("y", "r", { mindOrder: 1 }), topic("x", "r", { mindOrder: 1 }), topic("w", "r", { mindOrder: 0 })];
  const t = tree(items);
  assert.deepEqual(t.children.get("r"), ["w", "x", "y"]);
  assert.equal(t.side.get("x"), "right");
});

test("repair: missing parent and parent of another map hang from the central topic", () => {
  const items = [topic("r"), topic("a", "gone"), topic("q", undefined, { mindMap: "q" }), topic("b", "q"), topic("q1", "q", { mindMap: "q" })];
  const t = tree(items);
  assert.equal(t.parent.get("a"), "r");
  assert.equal(t.parent.get("b"), "r");
  assert.deepEqual(t.repaired, ["a", "b"]);
  assert.equal(mindTrees(items).size, 2);
  assert.deepEqual(tree(items, "q").order, ["q", "q1"]);
});

test("repair: 2- and 3-cycles hang their smallest id from the central topic", () => {
  const two = [topic("r"), topic("m", "n"), topic("n", "m"), topic("n1", "n")];
  const t2 = tree(two);
  assert.equal(t2.parent.get("m"), "r");
  assert.equal(t2.parent.get("n"), "m");
  assert.deepEqual(t2.repaired, ["m"]);
  assert.equal(t2.order.length, 4);
  const three = [topic("r"), topic("z", "x"), topic("x", "y"), topic("y", "z"), topic("self", "self")];
  const t3 = tree(three);
  assert.equal(t3.parent.get("x"), "r");
  assert.deepEqual(t3.order.sort(), ["r", "self", "x", "y", "z"]);
  assert.equal(t3.parent.get("self"), "r");
});

test("repair: without the central topic each topic without valid parent leads a map of its own", () => {
  // The central topic "r" was deleted while others were added.
  const items = [topic("a", "r", { mindSide: "left" }), topic("a1", "a"), topic("a2", "a1"), topic("b", "r"), topic("c", "d"), topic("d", "c")];
  const trees = mindTrees(items);
  assert.deepEqual([...trees.keys()].sort(), ["a", "b", "c"]);
  assert.deepEqual(trees.get("a")!.order, ["a", "a1", "a2"], "the orphaned subtree keeps its descendants");
  assert.equal(trees.get("a")!.depth.get("a2"), 2);
  assert.deepEqual(trees.get("c")!.order, ["c", "d"]);
  const all = [...trees.values()].flatMap((t) => t.order).sort();
  assert.deepEqual(all, ["a", "a1", "a2", "b", "c", "d"], "no topic is dropped");
  // The view still shows every topic.
  assert.equal(topicsOf(applyMindLayout(items)).length, 6);
});

test("repair never throws on odd values", () => {
  const items = [
    topic("r", undefined, { mindLayout: "spiral" as MindLayout, x: NaN }),
    topic("a", "r", { mindOrder: NaN, mindSide: "up" as "left", w: -5 }),
    topic("b", 42 as unknown as string),
  ];
  const t = tree(items);
  assert.equal(t.layout, "both");
  assert.equal(t.side.get("a"), "right");
  assert.equal(t.parent.get("b"), "r");
  assert.doesNotThrow(() => applyMindLayout(items));
});

test("mindBranchIds, mindFolded and mindHiddenCount (own folding wins)", () => {
  const items = sample();
  assert.deepEqual(mindBranchIds(tree(items), "a"), ["a", "a1", "a2"]);
  assert.deepEqual(mindBranchIds(tree(items), "nope"), []);
  assert.equal(mindHiddenCount(items, "a"), 0);
  const folded = items.map((i) => (i.id === "a" ? { ...i, mindFolded: true } : i));
  assert.equal(mindFolded(byId(folded, "a")), true);
  assert.equal(mindHiddenCount(folded, "a"), 2);
  assert.equal(mindHiddenCount(folded, "a", new Map([["a", false]])), 0);
  assert.equal(mindHiddenCount(items, "r", new Map([["r", true]])), 6);
  assert.equal(mindFolded(byId(items, "a"), new Map([["a", true]])), true);
});

// ---- View ----

test("applyMindLayout adds one line per shown non-root topic", () => {
  const items = [...sample(), { id: "note", type: "sticky", x: 0, y: 0, w: 10, h: 10, z: 0 } as WhiteboardItem];
  const view = applyMindLayout(items);
  const lines = view.filter(isMindLine);
  assert.equal(lines.length, 6);
  const a1 = lines.find((l) => l.id === MIND_LINE_PREFIX + "a1")!;
  assert.equal(a1.type, "connector");
  assert.equal(a1.mindLine, true);
  assert.equal(a1.from!.id, "a");
  assert.equal(a1.to!.id, "a1");
  assert.equal(a1.from!.anchor!.side, "right");
  assert.equal(a1.to!.anchor!.side, "left");
  assert.equal(a1.route, "curved");
  assert.equal(a1.endArrow, false);
  assert.equal(a1.strokeWidth, 2);
  assert.equal(a1.stroke, mindBranchColor(0));
  assert.equal(a1.z, Math.min(byId(items, "a").z, byId(items, "a1").z) - 0.5);
  const b = lines.find((l) => l.id === MIND_LINE_PREFIX + "b")!;
  assert.equal(b.strokeWidth, 3);
  assert.equal(b.from!.anchor!.side, "left", "left branches attach on the facing sides");
  assert.equal(b.to!.anchor!.side, "right");
  assert.equal(b.stroke, mindBranchColor(1));
  // The line's points sit on the laid-out sides.
  const shownA = view.find((i) => i.id === "a")!;
  assert.deepEqual([a1.from!.x, a1.from!.y], [shownA.x + shownA.w, shownA.y + shownA.h / 2]);
  // Lines follow the last topic of their map; other items stay in order.
  assert.deepEqual(
    view.map((i) => i.id),
    ["r", "a", "a1", "a2", "b", "b1", "c", ...["a", "a1", "a2", "b", "b1", "c"].map((id) => MIND_LINE_PREFIX + id), "note"],
  );
  assert.equal(view.at(-1), items.at(-1), "other items unchanged");
});

test("applyMindLayout leaves out folded descendants and their lines; own folding counts", () => {
  const items = sample().map((i) => (i.id === "a" ? { ...i, mindFolded: true } : i));
  const ids = applyMindLayout(items).map((i) => i.id);
  assert.ok(!ids.includes("a1") && !ids.includes(MIND_LINE_PREFIX + "a1"));
  assert.ok(ids.includes("a"));
  const mine = applyMindLayout(items, new Map([["a", false], ["b", true]])).map((i) => i.id);
  assert.ok(mine.includes("a1") && !mine.includes("b1"));
});

test("boards without topics come back as the same array; lines fed back are not doubled", () => {
  const items = [{ id: "s", type: "sticky", x: 0, y: 0, w: 1, h: 1, z: 1 } as WhiteboardItem];
  assert.equal(applyMindLayout(items), items);
  const view = applyMindLayout(sample());
  assert.equal(applyMindLayout(view).filter(isMindLine).length, 6);
});

test("the central topic stays put; unchanged topics keep their identity", () => {
  const view = applyMindLayout(sample());
  const r = view.find((i) => i.id === "r")!;
  assert.deepEqual([r.x, r.y], [500, 300]);
  const placed = sample().map((i) => ({ ...i, ...(mindLayoutPositions(sample(), tree(sample())).get(i.id) || {}) }));
  const again = applyMindLayout(placed);
  placed.forEach((item) => assert.equal(again.find((i) => i.id === item.id), item));
});

test("layout: sides, columns and gaps in \"both\" and \"right\"", () => {
  const pos = mindLayoutPositions(sample(), tree(sample()));
  const r = { x: 500, y: 300, w: 200, h: 60 };
  assert.equal(pos.get("a")!.x, r.x + r.w + MIND_GAP.rootLevel);
  assert.equal(pos.get("b")!.x, r.x - MIND_GAP.rootLevel - 100);
  assert.equal(pos.get("a1")!.x, pos.get("a")!.x + 100 + MIND_GAP.level);
  assert.ok(pos.get("a")!.y < pos.get("c")!.y, "order runs downwards");
  // b alone on the left, centred on the central topic.
  assert.equal(pos.get("b")!.y + 20, r.y + r.h / 2);
  const right = mindLayoutPositions(sample("right"), tree(sample("right")));
  assert.ok(right.get("b")!.x > r.x + r.w, "every branch to the right");
  assert.equal(tree(sample("right")).side.get("b"), "right");
});

test("layout: \"down\" puts children side by side below the parent, lines bottom to top", () => {
  const items = sample("down");
  const pos = mindLayoutPositions(items, tree(items));
  assert.equal(pos.get("a")!.y, 300 + 60 + MIND_GAP.rootLevel);
  assert.equal(pos.get("a")!.y, pos.get("b")!.y);
  assert.ok(pos.get("a")!.x < pos.get("b")!.x && pos.get("b")!.x < pos.get("c")!.x);
  assert.equal(pos.get("a1")!.y, pos.get("a")!.y + 40 + MIND_GAP.level);
  const line = applyMindLayout(items).find((i) => i.id === MIND_LINE_PREFIX + "a")!;
  assert.equal(line.from!.anchor!.side, "bottom");
  assert.equal(line.to!.anchor!.side, "top");
  assert.equal(mindOutwardKey(items, "a"), "ArrowDown");
});

test("layout never overlaps topics of a map: random trees, sizes and folds, all layouts", () => {
  for (const layout of ["both", "right", "down"] as MindLayout[])
    for (let seed = 1; seed <= 30; seed++) {
      const items = randomMap(seed, 20 + seed * 4, layout, seed % 3 ? 0.15 : 0);
      const view = topicsOf(applyMindLayout(items));
      assert.deepEqual(overlaps(view), [], `${layout} seed ${seed}`);
      const root = view.find((i) => i.id === "r")!;
      assert.deepEqual([root.x, root.y], [1000, 800], "the central topic stays");
      // Unfold a few for one viewer: still no overlap.
      const own = new Map(items.filter((_, i) => i % 4 === 0).map((i) => [i.id, false] as [string, boolean]));
      assert.deepEqual(overlaps(topicsOf(applyMindLayout(items, own))), [], `${layout} seed ${seed} own`);
    }
});

test("timing: 500 topics plus 500 other items", () => {
  const items = [
    ...randomMap(7, 500, "both", 0),
    ...Array.from({ length: 500 }, (_, i) => ({ id: "s" + i, type: "sticky", x: i, y: i, w: 100, h: 100, z: i }) as WhiteboardItem),
  ];
  // Warm up, so the numbers are not the first, unoptimised runs.
  for (let i = 0; i < 10; i++) {
    applyMindLayout(items);
    mindAddChild(items, "t250", "new");
  }
  let t0 = performance.now();
  const runs = 20;
  for (let i = 0; i < runs; i++) applyMindLayout(items);
  const layout = (performance.now() - t0) / runs;
  t0 = performance.now();
  mindAddChild(items, "t250", "new");
  mindMove(items, "t300", -1);
  mindSetFolded(items, "t1", true);
  mindRemoveBranch(items, "t2");
  const ops = (performance.now() - t0) / 4;
  console.log(`applyMindLayout ${layout.toFixed(2)} ms, operation ${ops.toFixed(2)} ms`);
  assert.ok(layout < 100, `layout took ${layout} ms`);
  assert.ok(ops < 100, `operations took ${ops} ms`);
});

// ---- Style ----

test("branch colours read on both canvases; topic styles by depth", () => {
  for (let i = 0; i < 7; i++) {
    const c = mindBranchColor(i);
    assert.equal(darkInk(c), c, "not turned into light ink");
    assert.ok(contrastRatio(c, DARK_CANVAS) >= 3, `${c} on dark`);
    assert.ok(contrastRatio(c, "#fafbfc") >= 2.5, `${c} on light`);
  }
  assert.equal(mindBranchColor(7), mindBranchColor(0));
  assert.equal(mindBranchColor(-1), mindBranchColor(6));
  const root = mindTopicStyle(0, 0);
  assert.equal(root.bold, true);
  assert.equal(root.w, MIND_TOPIC_WIDTH[0]);
  assert.equal(mindTopicStyle(1, 2).stroke, mindBranchColor(2));
  assert.equal(mindTopicStyle(1, 2).bold, true);
  assert.ok(!mindTopicStyle(3, 2).bold);
  assert.equal(mindTopicStyle(3, 2).w, MIND_TOPIC_WIDTH[2]);
  assert.equal(mindTopicHeight(16), 56);
});

// ---- Operations ----

test("createMindMap: a central topic centred on the point, selected and edited", () => {
  const c = createMindMap("m", { x: 100, y: 100 }, "Tema central");
  const [t] = c.add;
  assert.equal(t.mindMap, "m");
  assert.equal(t.mindLayout, "both");
  assert.equal(t.textFit, "grow");
  assert.equal(t.x + t.w / 2, 100);
  assert.equal(Math.round(t.y + t.h / 2), 100);
  assert.equal(c.select, "m");
  assert.equal(c.edit, true);
});

test("mindAddChild: at the end, unfolds, the lighter side, placed and styled", () => {
  const items = sample().map((i) => (i.id === "a" ? { ...i, mindFolded: true } : i));
  const c = mindAddChild(items, "a", "n")!;
  assert.equal(c.select, "n");
  assert.equal(c.edit, true);
  assert.equal(c.set.get("a")!.mindFolded, false);
  const [n] = c.add;
  assert.equal(n.mindParent, "a");
  assert.equal(n.mindMap, "r");
  assert.equal(n.mindOrder, 3);
  assert.equal(n.mindSide, undefined);
  assert.equal(n.stroke, byId(items, "a").stroke ?? mindBranchColor(0));
  assert.equal(n.w, MIND_TOPIC_WIDTH[2]);
  const after = apply(items, c);
  assert.deepEqual(kids(after, "a"), ["a1", "a2", "n"]);
  assertPlaced(apply(sample(), mindShowLevels(sample(), "r", 99)));
  // Main branches: left has 1 shown leaf, right 3 → left; then a tie → right.
  const left = mindAddChild(sample(), "r", "m1")!;
  assert.equal(left.add[0].mindSide, "left");
  assert.equal(left.add[0].mindOrder, 4);
  const tie = [topic("r"), topic("p", "r", { mindSide: "left" }), topic("q", "r", { mindSide: "right" })];
  assert.equal(mindAddChild(tie, "r", "m2")!.add[0].mindSide, "right");
  assert.equal(mindAddChild(sample(), "nope", "x"), null);
  assert.equal(mindAddChild(sample(), "a", "a1"), null, "the new id must be free");
});

test("operations store the laid-out places of what moved", () => {
  let items = sample();
  items = apply(items, mindShowLevels(items, "r", 99));
  assertPlaced(items);
  for (const step of [
    (i: WhiteboardItem[]) => mindAddChild(i, "a", "n1"),
    (i: WhiteboardItem[]) => mindAddSibling(i, "a1", "n2"),
    (i: WhiteboardItem[]) => mindPromote(i, "a1"),
    (i: WhiteboardItem[]) => mindDemote(i, "c"),
    (i: WhiteboardItem[]) => mindMove(i, "a2", -1),
    (i: WhiteboardItem[]) => mindSetFolded(i, "a", true),
    (i: WhiteboardItem[]) => mindSetFolded(i, "a", false),
    (i: WhiteboardItem[]) => mindRemoveOnly(i, "b"),
    (i: WhiteboardItem[]) => mindRemoveBranch(i, "a"),
  ]) {
    items = apply(items, step(items));
    assertPlaced(items);
  }
});

test("mindAddSibling: right after, same side; on the central topic a main branch", () => {
  const c = mindAddSibling(sample(), "a1", "n")!;
  assert.equal(c.add[0].mindOrder, 1.5, "the midpoint");
  assert.deepEqual(kids(apply(sample(), c), "a"), ["a1", "n", "a2"]);
  const left = mindAddSibling(sample(), "b", "m")!;
  assert.equal(left.add[0].mindSide, "left");
  assert.equal(left.add[0].mindOrder, 2.5);
  assert.equal(left.add[0].w, MIND_TOPIC_WIDTH[1]);
  assert.equal(left.add[0].bold, true);
  const root = mindAddSibling(sample(), "r", "x")!;
  assert.equal(root.add[0].mindParent, "r");
  assert.equal(mindAddSibling(sample(), "zz", "x"), null);
});

test("inserting renumbers the siblings when no number fits between", () => {
  const items = [topic("r"), topic("p", "r", { mindOrder: 1 }), topic("q", "r", { mindOrder: 1 + Number.EPSILON }), topic("s", "r", { mindOrder: 3 })];
  const c = mindAddSibling(items, "p", "n")!;
  assert.equal(c.add[0].mindOrder, 2);
  assert.equal(c.set.get("q")!.mindOrder, 3);
  assert.equal(c.set.get("s")!.mindOrder, 4);
  assert.ok(!c.set.get("p")?.mindOrder, "p keeps 1");
  assert.deepEqual(kids(apply(items, c), "r"), ["p", "n", "q", "s"]);
  // Equal orders (ties broken by id) renumber too.
  const tie = [topic("r"), topic("p", "r", { mindOrder: 1 }), topic("q", "r", { mindOrder: 1 })];
  assert.deepEqual(kids(apply(tie, mindAddSibling(tie, "p", "n")), "r"), ["p", "n", "q"]);
});

test("mindPromote: becomes the parent's sibling right after it, takes its side", () => {
  const c = mindPromote(sample(), "b1")!;
  const after = apply(sample(), c);
  assert.deepEqual(kids(after, "r"), ["a", "b", "b1", "c"]);
  assert.equal(byId(after, "b1").mindSide, "left");
  assert.equal(c.select, "b1");
  // Deeper: the side goes.
  const deep = [...sample(), topic("a11", "a1", { mindSide: "left" })];
  const d = apply(deep, mindPromote(deep, "a11"));
  assert.deepEqual(kids(d, "a"), ["a1", "a11", "a2"]);
  assert.ok(!("mindSide" in byId(d, "a11")));
  assert.equal(mindPromote(sample(), "a"), null, "main branch");
  assert.equal(mindPromote(sample(), "r"), null, "central topic");
  const locked = sample().map((i) => (i.id === "a1" ? { ...i, locked: true } : i));
  assert.equal(mindPromote(locked, "a1"), null);
});

test("mindDemote: last child of the previous sibling on the same side, which unfolds", () => {
  const items = sample().map((i) => (i.id === "a" ? { ...i, mindFolded: true } : i));
  const c = mindDemote(items, "c")!;
  assert.equal(c.set.get("a")!.mindFolded, false);
  const after = apply(items, c);
  assert.deepEqual(kids(after, "a"), ["a1", "a2", "c"]);
  assert.ok(!("mindSide" in byId(after, "c")));
  assert.equal(mindDemote(sample(), "a2")!.set.get("a2")!.mindParent, "a1");
  // b is first on the left: there is no previous sibling on its side.
  assert.equal(mindDemote(sample(), "b"), null);
  assert.equal(mindDemote(sample(), "a"), null);
  assert.equal(mindDemote(sample(), "r"), null);
  const locked = sample().map((i) => (i.id === "c" ? { ...i, locked: true } : i));
  assert.equal(mindDemote(locked, "c"), null);
});

test("mindMove: swaps with the neighbour on the same side; null at the ends", () => {
  const after = apply(sample(), mindMove(sample(), "c", -1));
  assert.deepEqual(kids(after, "r"), ["c", "b", "a"]);
  const t = tree(after);
  assert.deepEqual(t.children.get("r")!.filter((k) => t.side.get(k) === "right"), ["c", "a"]);
  assert.deepEqual(kids(apply(sample(), mindMove(sample(), "a1", 1)), "a"), ["a2", "a1"]);
  assert.equal(mindMove(sample(), "a", -1), null);
  assert.equal(mindMove(sample(), "c", 1), null);
  assert.equal(mindMove(sample(), "b", 1), null, "alone on the left");
  assert.equal(mindMove(sample(), "r", 1), null);
  const tie = [topic("r"), topic("p", "r", { mindOrder: 1 }), topic("q", "r", { mindOrder: 1 })];
  assert.deepEqual(kids(apply(tie, mindMove(tie, "q", -1)), "r"), ["q", "p"], "equal orders are renumbered");
  const locked = sample().map((i) => (i.id === "a2" ? { ...i, locked: true } : i));
  assert.equal(mindMove(locked, "a1", 1), null, "the other branch is locked");
});

test("mindSetFolded and mindShowLevels", () => {
  const c = mindSetFolded(sample(), "a", true)!;
  assert.equal(c.set.get("a")!.mindFolded, true);
  assert.equal(c.select, "a");
  assert.equal(mindSetFolded(sample(), "c", true), null);
  const deep = [...sample(), topic("a11", "a1")];
  const one = mindShowLevels(deep, "r", 1);
  assert.deepEqual([...one.set].filter(([, p]) => "mindFolded" in p).map(([id, p]) => [id, p.mindFolded]).sort(), [["a", true], ["a1", true], ["b", true]]);
  const view = applyMindLayout(apply(deep, one)).map((i) => i.id);
  assert.ok(view.includes("a") && !view.includes("a1"));
  const folded = apply(deep, one);
  const all = mindShowLevels(folded, "r", 99);
  assert.ok([...all.set.values()].filter((p) => "mindFolded" in p).every((p) => p.mindFolded === false));
  assert.equal(topicsOf(applyMindLayout(apply(folded, all))).length, 8);
  const two = mindShowLevels(deep, "r", 2);
  assert.deepEqual([...two.set].filter(([, p]) => p.mindFolded).map(([id]) => id), ["a1"]);
});

test("mindRemoveBranch: the branch, the selection after it, locks", () => {
  const c = mindRemoveBranch(sample(), "a")!;
  assert.deepEqual(c.remove, ["a", "a1", "a2"]);
  assert.equal(c.select, "c", "next on the same side");
  assert.equal(mindRemoveBranch(sample(), "c")!.select, "a", "else the previous");
  assert.equal(mindRemoveBranch(sample(), "b")!.select, "r", "else the parent");
  assert.deepEqual(mindRemoveBranch(sample(), "r")!.remove.sort(), sample().map((i) => i.id).sort());
  const locked = sample().map((i) => (i.id === "a2" ? { ...i, locked: true } : i));
  assert.equal(mindRemoveBranch(locked, "a"), null);
  assert.equal(mindRemoveBranch(locked, "r"), null);
  assert.ok(mindRemoveBranch(locked, "b"));
});

test("mindRemoveOnly: children take its place with its side", () => {
  const c = mindRemoveOnly(sample(), "a")!;
  assert.deepEqual(c.remove, ["a"]);
  assert.equal(c.select, "a1");
  const after = apply(sample(), c);
  assert.deepEqual(kids(after, "r"), ["a1", "a2", "b", "c"]);
  assert.equal(byId(after, "a1").mindSide, "right");
  const left = apply(sample(), mindRemoveOnly(sample(), "b"));
  assert.equal(byId(left, "b1").mindSide, "left");
  assert.equal(mindRemoveOnly(sample(), "c")!.select, "r");
  assert.equal(mindRemoveOnly(sample(), "r"), null);
  const locked = sample().map((i) => (i.id === "a" ? { ...i, locked: true } : i));
  assert.equal(mindRemoveOnly(locked, "a"), null);
});

test("an edit of a repaired topic stores its repaired parent", () => {
  const items = [topic("r"), topic("a", "gone", { mindOrder: 1 }), topic("b", "r", { mindOrder: 2 })];
  const c = mindMove(items, "a", 1)!;
  assert.equal(c.set.get("a")!.mindParent, "r");
});

test("only shapes are topics: other items with mind fields stay as they are", () => {
  const strays = (["connector", "frame", "sticky"] as const).map((type, i) => topic(`s${i}`, "r", { type, x: 900, y: 900 }));
  const items = [...sample(), ...strays];
  for (const stray of strays) assert.equal(isMindTopic(stray), false, stray.type);
  assert.equal(mindTrees(items).get("r")!.order.length, 7);
  const shown = applyMindLayout(items);
  for (const stray of strays) assert.deepEqual(shown.find((i) => i.id === stray.id), stray);
});

// ---- Copies ----

test("mindRemapCopies: relations kept inside the copy, other topics lead new maps", () => {
  const ids = new Map([["a", "A"], ["a1", "A1"], ["a2", "A2"], ["x", "X"]]);
  const copies = [
    { ...byId(sample(), "a"), id: "A", mindFolded: true },
    { ...byId(sample(), "a1"), id: "A1" },
    { ...byId(sample(), "a2"), id: "A2", mindFolded: true },
    { id: "X", type: "sticky", x: 0, y: 0, w: 1, h: 1, z: 1 } as WhiteboardItem,
    { id: MIND_LINE_PREFIX + "a1", type: "connector", x: 0, y: 0, w: 0, h: 0, z: 1, mindLine: true } as WhiteboardItem,
  ];
  const out = mindRemapCopies(copies, ids);
  assert.equal(out.length, 4, "the line is dropped");
  const A = out.find((i) => i.id === "A")!;
  assert.equal(A.mindMap, "A");
  assert.equal(A.mindLayout, "both");
  assert.ok(!("mindParent" in A) && !("mindOrder" in A) && !("mindSide" in A) && !("mindFolded" in A));
  const A1 = out.find((i) => i.id === "A1")!;
  assert.equal(A1.mindParent, "A");
  assert.equal(A1.mindMap, "A");
  assert.equal(out.find((i) => i.id === "A2")!.mindFolded, true, "folding below the new root kept");
  assert.equal(out.find((i) => i.id === "X"), copies[3]);
  // The whole map: its layout stays.
  const map = sample("down");
  const all = new Map(map.map((i) => [i.id, i.id + "'"]));
  const copied = mindRemapCopies(map.map((i) => ({ ...i, id: all.get(i.id)! })), all);
  assert.equal(copied[0].mindLayout, "down");
  assert.ok(copied.every((i) => i.mindMap === "r'"));
  assert.equal(mindTrees(copied).get("r'")!.order.length, 7);
});

test("mindRemapCopies on a very deep copy stays linear", () => {
  const n = 30_000;
  const ids = new Map<string, string>();
  const copies = Array.from({ length: n }, (_, i) => {
    ids.set(`t${i}`, `c${i}`);
    return topic(`c${i}`, i ? `t${i - 1}` : undefined, { mindMap: "t0" });
  });
  ids.set("t0", "c0");
  const start = Date.now();
  const out = mindRemapCopies(copies, ids);
  assert.ok(Date.now() - start < 2_000, `took ${Date.now() - start} ms`);
  assert.equal(out[n - 1].mindMap, "c0");
  assert.equal(out[n - 1].mindParent, `c${n - 2}`);
});

// ---- Navigation and text ----

test("mindNeighbor: outwards, inwards, up and down, from the root and folded topics", () => {
  const items = sample();
  assert.equal(mindNeighbor(items, "r", "ArrowRight"), "a");
  assert.equal(mindNeighbor(items, "r", "ArrowLeft"), "b");
  assert.equal(mindNeighbor(items, "r", "ArrowUp"), undefined);
  assert.equal(mindNeighbor(items, "a", "ArrowRight"), "a1");
  assert.equal(mindNeighbor(items, "a", "ArrowLeft"), "r");
  assert.equal(mindNeighbor(items, "a", "ArrowDown"), "c");
  assert.equal(mindNeighbor(items, "c", "ArrowUp"), "a");
  assert.equal(mindNeighbor(items, "a", "ArrowUp"), undefined);
  assert.equal(mindNeighbor(items, "a1", "ArrowDown"), "a2");
  assert.equal(mindNeighbor(items, "b", "ArrowLeft"), "b1", "outwards on the left");
  assert.equal(mindNeighbor(items, "b1", "ArrowRight"), "b");
  assert.equal(mindNeighbor(items, "b", "ArrowDown"), undefined, "only the same side");
  assert.equal(mindNeighbor(items, "c", "ArrowRight"), undefined, "no children");
  assert.equal(mindNeighbor(items, "a", "ArrowRight", new Map([["a", true]])), undefined, "folded: the caller unfolds");
  assert.equal(mindNeighbor(items, "a1", "ArrowDown", new Map([["a", true]])), undefined, "hidden");
  assert.equal(mindNeighbor(items, "r", "ArrowRight", new Map([["r", true]])), undefined);
  assert.equal(mindOutwardKey(items, "b1"), "ArrowLeft");
  assert.equal(mindOutwardKey(items, "a"), "ArrowRight");
  assert.equal(mindOutwardKey(items, "r"), "ArrowRight");
  const down = sample("down");
  assert.equal(mindNeighbor(down, "r", "ArrowDown"), "b", "the child nearest below the centre");
  assert.equal(mindNeighbor(down, "a", "ArrowRight"), "b");
  assert.equal(mindNeighbor(down, "b", "ArrowLeft"), "a");
  assert.equal(mindNeighbor(down, "a", "ArrowUp"), "r");
  assert.equal(mindNeighbor(down, "a", "ArrowDown"), "a1");
  assert.equal(mindNeighbor(down, "r", "ArrowRight"), undefined);
});

test("mindMarkdown: the whole map, folded topics included, one line per topic", () => {
  const items = sample().map((i) => (i.id === "a" ? { ...i, mindFolded: true, text: "Line one\nline two" } : i));
  assert.equal(mindMarkdown(items, "r"), ["r", "- Line one line two", "  - a1", "  - a2", "- b", "  - b1", "- c"].join("\n"));
  assert.equal(mindMarkdown(items, "b"), "b\n- b1");
  assert.equal(mindMarkdown(items, "nope"), "");
});

test("mindMarkdown on a very deep map: stops at the line limit, the indent stops at depth 10", () => {
  const chain = [topic("r", undefined, { mindLayout: "right" }), ...Array.from({ length: 26_000 }, (_, i) => topic(`t${i}`, i ? `t${i - 1}` : "r"))];
  const lines = mindMarkdown(chain, "r", 30).split("\n");
  assert.equal(lines.length, 30);
  assert.equal(lines[10], "                  - t9", "depth 10: nine steps of indent");
  assert.equal(lines[29], "                  - t28", "deeper topics stay at that indent");
  assert.ok(mindMarkdown(chain, "r").length < 26_001 * 30, "the whole map without a limit stays linear");
});

test("changing level changes the look: main branches bold with a colour of their own, deeper topics take their branch's", () => {
  const styled = (id: string, parent: string | undefined, depth: number, colors: { fill: string; stroke: string }, extra: Partial<WhiteboardItem> = {}) =>
    topic(id, parent, { fontSize: depth === 1 ? 16 : 14, ...(depth === 1 ? { bold: true } : {}), ...colors, ...extra });
  const blue = { fill: "#dbe4ff", stroke: "#1c7ed6" },
    green = { fill: "#d3f9d8", stroke: "#2f9e44" };
  const items = [
    topic("r", undefined, { x: 500, y: 300, w: 200, h: 60, fontSize: 20, bold: true }),
    styled("a", "r", 1, blue, { mindOrder: 1, mindSide: "right" }),
    styled("a1", "a", 2, blue, { mindOrder: 1 }),
    styled("a11", "a1", 3, blue, { mindOrder: 1 }),
    styled("b", "r", 1, green, { mindOrder: 2, mindSide: "right" }),
  ];
  // a1 becomes a main branch: bold, 16 px, a new branch colour; its child follows the colour at 14 px.
  const up = apply(items, mindPromote(items, "a1"));
  const a1 = byId(up, "a1"),
    a11 = byId(up, "a11");
  assert.equal(a1.bold, true);
  assert.equal(a1.fontSize, 16);
  assert.notEqual(a1.stroke, blue.stroke, "a colour of its own");
  assert.equal(a11.stroke, a1.stroke);
  assert.equal(a11.fontSize, 14);
  // b goes into a's branch: no longer bold, 14 px, a's colours.
  const down = apply(items, mindDemote(items, "b"));
  const b = byId(down, "b");
  assert.equal(b.bold, undefined);
  assert.equal(b.fontSize, 14);
  assert.equal(b.stroke, blue.stroke);
  assert.equal(b.fill, blue.fill);
  // Removing only a: a1 becomes a main branch, keeping a's colours.
  const only = apply(items, mindRemoveOnly(items, "a"));
  assert.equal(byId(only, "a1").bold, true);
  assert.equal(byId(only, "a1").stroke, blue.stroke);
  assert.equal(byId(only, "a11").fontSize, 14);
});

test("a copied branch that starts a new map takes the look of its new levels", () => {
  const ids = new Map([
    ["a1", "n1"],
    ["a11", "n2"],
  ]);
  const copies = [
    topic("n1", "a", { mindMap: "r", fontSize: 14, fill: "#dbe4ff", stroke: "#1c7ed6" }),
    topic("n2", "a1", { mindMap: "r", fontSize: 14, fill: "#dbe4ff", stroke: "#1c7ed6" }),
  ];
  const out = mindRemapCopies(copies, ids);
  const root = out.find((c) => c.id === "n1")!,
    child = out.find((c) => c.id === "n2")!;
  assert.equal(root.mindMap, "n1");
  assert.equal(root.fontSize, 20);
  assert.equal(root.textColor, "#ffffff");
  assert.equal(child.fontSize, 16);
  assert.equal(child.bold, true);
  assert.equal(child.stroke, "#1c7ed6", "a main branch keeps its colours");
});

test("a new main branch takes the colour its map's main branches use least", () => {
  const [c0, c1, c2] = [mindTopicStyle(1, 0), mindTopicStyle(1, 1), mindTopicStyle(1, 2)];
  const items = [
    topic("r", undefined, { x: 500, y: 300, w: 200, h: 60 }),
    topic("a", "r", { mindOrder: 1, mindSide: "right", stroke: c0.stroke, fill: c0.fill }),
    topic("b", "r", { mindOrder: 2, mindSide: "right", stroke: c2.stroke, fill: c2.fill }),
    topic("b1", "b", { mindOrder: 1, stroke: c2.stroke, fill: c2.fill }),
  ];
  const added = apply(items, mindAddChild(items, "r", "n"));
  assert.equal(byId(added, "n").stroke, c1.stroke, "the unused colour between the two in use");
  const promoted = apply(items, mindPromote(items, "b1"));
  assert.equal(byId(promoted, "b1").stroke, c1.stroke);
});

// The control points of a curve bound it: none may leave the gap.
test("lines stay in the gap between two levels on maps with many topics", () => {
  for (const layout of ["both", "right", "down"] as MindLayout[]) {
    const items = [topic("r", undefined, { x: 500, y: 300, w: 200, h: 60, mindLayout: layout })];
    for (let i = 0; i < 40; i++) items.push(topic(`t${i}`, "r", { mindOrder: i, mindSide: i % 2 ? "left" : "right" }));
    const view = applyMindLayout(items);
    const at = new Map(view.map((i) => [i.id, i]));
    const lines = view.filter(isMindLine);
    assert.equal(lines.length, 40);
    for (const line of lines) {
      const { a, b, d } = connectorGeometry(line, at);
      const n = d.match(/-?\d+(\.\d+)?/g)!.map(Number);
      const along = n.filter((_, i) => i % 2 === (layout === "down" ? 1 : 0));
      const [from, to] = layout === "down" ? [a.y, b.y] : [a.x, b.x];
      for (const v of along) assert.ok(v >= Math.min(from, to) && v <= Math.max(from, to), `${layout} ${line.id}: ${d}`);
    }
  }
});
