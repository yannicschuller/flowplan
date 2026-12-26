import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyMindLayout,
  isMindTopic,
  mindBranchIds,
  mindDrop,
  mindDropAt,
  mindDropPreview,
  mindRemoveBranch,
  mindTreeOf,
  type MindDrop,
} from "../modules/whiteboards/whiteboard-mindmap";
import type { MindLayout, WhiteboardItem } from "../modules/whiteboards/whiteboard-model";
import { applyMindChange, buildMindMap, type MindSpec } from "./helpers/mind-map-board";

// Dragging topics of a mind map (docs/specs/mind-maps.md §4.6): where a
// branch may go (mindDropAt), going there (mindDrop) and the board meanwhile
// (mindDropPreview).

const SPEC: MindSpec = {
  text: "Plan",
  children: [
    { text: "A", children: [{ text: "A1" }, { text: "A2", children: [{ text: "A21" }] }, { text: "A3" }] },
    { text: "B", children: [{ text: "B1" }] },
    { text: "C" },
    { text: "D", folded: true, children: [{ text: "D1" }, { text: "D2" }] },
  ],
};
function map(layout: MindLayout = "both") {
  const built = buildMindMap(SPEC);
  return { ids: (text: string) => built.ids.get(text)!, items: built.items.map((i) => (i.id === built.rootId ? { ...i, mindLayout: layout } : i)) };
}
const shownOf = (items: WhiteboardItem[]) => new Map(applyMindLayout(items).filter(isMindTopic).map((i) => [i.id, i]));
const kids = (items: WhiteboardItem[], id: string) => mindTreeOf(items, id)!.children.get(id)!;
const withProps = (items: WhiteboardItem[], id: string, props: Partial<WhiteboardItem>) => items.map((i) => (i.id === id ? { ...i, ...props } : i));

test("mindDrop: onto another topic, the branch comes along and takes its colours", () => {
  const { items, ids } = map();
  const change = mindDrop(items, ids("A2"), { parentId: ids("B"), index: 1, side: "left" });
  assert.equal(change?.select, ids("A2"));
  const after = applyMindChange(items, change);
  assert.deepEqual(kids(after, ids("B")), [ids("B1"), ids("A2")]);
  assert.deepEqual(kids(after, ids("A2")), [ids("A21")]);
  const at = new Map(after.map((i) => [i.id, i]));
  assert.equal(at.get(ids("A21"))!.stroke, at.get(ids("B"))!.stroke);
  // Stored places are the laid-out ones (spec §6).
  for (const t of shownOf(after).values()) assert.deepEqual([at.get(t.id)!.x, at.get(t.id)!.y], [t.x, t.y]);
});

test("mindDrop: the order among siblings, counted without the topic itself", () => {
  const { items, ids } = map();
  const to = (index: number) => applyMindChange(items, mindDrop(items, ids("A1"), { parentId: ids("A"), index, side: "right" }));
  assert.deepEqual(kids(to(1), ids("A")), ["A2", "A1", "A3"].map(ids));
  assert.deepEqual(kids(to(2), ids("A")), ["A2", "A3", "A1"].map(ids));
  assert.equal(mindDrop(items, ids("A1"), { parentId: ids("A"), index: 0, side: "right" }), null, "where it was");
});

test("mindDrop: a main branch changes its side and keeps its colour", () => {
  const { items, ids } = map();
  const tree = mindTreeOf(items, ids("A"))!;
  const other = tree.side.get(ids("A")) === "left" ? "right" : "left";
  const after = applyMindChange(items, mindDrop(items, ids("A"), { parentId: ids("Plan"), index: 0, side: other }));
  const next = mindTreeOf(after, ids("A"))!;
  assert.equal(next.side.get(ids("A")), other);
  assert.equal(next.side.get(ids("A21")), other);
  assert.equal(kids(after, ids("Plan")).filter((k) => next.side.get(k) === other)[0], ids("A"));
  assert.equal(after.find((i) => i.id === ids("A"))!.stroke, items.find((i) => i.id === ids("A"))!.stroke);
});

test("mindDrop: in the one-sided layouts a main branch keeps the side it has in \"both\"", () => {
  for (const layout of ["right", "down"] as const) {
    const { items, ids } = map(layout);
    const was = items.find((i) => i.id === ids("B"))!.mindSide;
    const after = applyMindChange(items, mindDrop(items, ids("B"), { parentId: ids("Plan"), index: 0, side: "right" }));
    assert.equal(kids(after, ids("Plan"))[0], ids("B"));
    assert.equal(after.find((i) => i.id === ids("B"))!.mindSide, was);
  }
});

test("mindDrop: a folded topic unfolds; below a main branch the side goes", () => {
  const { items, ids } = map();
  const after = applyMindChange(items, mindDrop(items, ids("C"), { parentId: ids("D"), index: 2, side: "right" }));
  assert.equal(after.find((i) => i.id === ids("D"))!.mindFolded, false);
  assert.deepEqual(kids(after, ids("D")), ["D1", "D2", "C"].map(ids));
  assert.equal("mindSide" in after.find((i) => i.id === ids("C"))!, false);
});

test("mindDrop refuses the central topic, the own branch, another map and locked branches", () => {
  const { items, ids } = map();
  const other = buildMindMap({ text: "Other" }, { x: 2000, y: 0 }, "o-");
  const to = (parentId: string): MindDrop => ({ parentId, index: 0, side: "right" });
  assert.equal(mindDrop(items, ids("Plan"), to(ids("A"))), null);
  assert.equal(mindDrop(items, ids("A"), to(ids("A"))), null);
  assert.equal(mindDrop(items, ids("A"), to(ids("A21"))), null);
  assert.equal(mindDrop([...items, ...other.items], ids("A"), to(other.rootId)), null);
  assert.equal(mindDrop(withProps(items, ids("A21"), { locked: true }), ids("A"), to(ids("B"))), null);
  assert.equal(mindDrop(items, "gone", to(ids("A"))), null);
});

test("mindDropAt: the middle of a topic, between two topics, beside a leaf, nowhere", () => {
  const { items, ids } = map();
  const shown = shownOf(items);
  const box = (text: string) => shown.get(ids(text))!;
  const mid = (b: WhiteboardItem) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
  const at = (p: { x: number; y: number }, id = ids("C")) => {
    const slot = mindDropAt(items, shown, id, p);
    return slot && { parentId: slot.parentId, index: slot.index };
  };
  assert.deepEqual(at(mid(box("A2"))), { parentId: ids("A2"), index: 1 });
  const a1 = box("A1"),
    a2 = box("A2");
  assert.deepEqual(at({ x: mid(a1).x, y: (a1.y + a1.h + a2.y) / 2 }), { parentId: ids("A"), index: 1 });
  const b1 = box("B1");
  const left = mindTreeOf(items, b1.id)!.side.get(b1.id) === "left";
  assert.deepEqual(at({ x: left ? b1.x - 80 : b1.x + b1.w + 80, y: mid(b1).y }), { parentId: ids("B1"), index: 0 });
  assert.equal(at({ x: 9000, y: 9000 }), null);
  assert.equal(at(mid(box("A2")), ids("Plan")), null, "the central topic moves the map");
});

test("mindDropAt: siblings hidden from view still count in the index", () => {
  const { items, ids } = map();
  const shown = shownOf(items);
  shown.delete(ids("A1"));
  const a3 = shown.get(ids("A3"))!;
  const slot = mindDropAt(items, shown, ids("C"), { x: a3.x + a3.w / 2, y: a3.y + a3.h + 6 });
  assert.deepEqual([slot?.parentId, slot?.index], [ids("A"), 3]);
});

test("mindDropPreview: the map after the drop, the dragged branch without its subtopics", () => {
  const { items, ids } = map();
  const slot = { parentId: ids("B"), index: 0, side: "left" } as const;
  const topics = (list: WhiteboardItem[]) => new Set(list.filter(isMindTopic).map((i) => i.id));
  const view = mindDropPreview(items, ids("A"), slot);
  assert.ok(topics(view).has(ids("A")) && !topics(view).has(ids("A1")));
  assert.ok(view.some((i) => i.mindLine && i.to?.id === ids("A") && i.from?.id === ids("B")));
  // Nowhere to go: the map as it is; the items themselves never change.
  const still = mindDropPreview(items, ids("A"), null).find((i) => i.id === ids("A"))!;
  assert.equal(still.x, shownOf(items).get(ids("A"))!.x);
  assert.equal(items.find((i) => i.id === ids("A"))!.mindParent, ids("Plan"));
  // A folded topic it goes to opens, also where this viewer had folded it.
  const own = new Map([[ids("B"), true]]);
  const open = mindDropPreview(withProps(items, ids("B"), { mindFolded: true }), ids("C"), slot, own);
  assert.ok(topics(open).has(ids("B1")));
});

test("someone else changes the map during the drag: the drop counts from the map as it is now", () => {
  const { items, ids } = map();
  const [a, a2, b] = [ids("A"), ids("A2"), ids("B")];
  const onto = (parentId: string): MindDrop => ({ parentId, index: 9, side: "right" });
  const middle = (all: WhiteboardItem[], id: string) => {
    const at = shownOf(all).get(id)!;
    return { x: at.x + at.w / 2, y: at.y + at.h / 2 };
  };
  const intact = (all: WhiteboardItem[]) => assert.equal(mindTreeOf(all, ids("Plan"))!.order.length, all.filter(isMindTopic).length);

  // The topic is somewhere else by now: it goes from there to the target.
  const moved = applyMindChange(items, mindDrop(items, a2, onto(ids("C"))));
  const after = applyMindChange(moved, mindDrop(moved, a2, onto(b)));
  assert.deepEqual(kids(after, b), [ids("B1"), a2]);
  assert.deepEqual(kids(after, a2), [ids("A21")]);
  assert.deepEqual(kids(after, ids("C")), []);
  intact(after);

  // The topic is gone: no place to go, the map stays as it is.
  const gone = applyMindChange(items, mindRemoveBranch(items, a));
  assert.equal(mindDropAt(gone, shownOf(gone), a2, middle(gone, b)), null);
  assert.equal(mindDrop(gone, a2, onto(b)), null);
  assert.deepEqual(mindDropPreview(gone, a2, onto(b)), applyMindLayout(gone));

  // The target is gone: the drop is refused, nothing is lost.
  const without = applyMindChange(items, mindRemoveBranch(items, b));
  assert.equal(mindDrop(without, a2, onto(b)), null);
  assert.ok(mindDropPreview(without, a2, onto(b)).some((i) => i.id === a2));

  // The target went into the dragged branch: no loop.
  const inside = applyMindChange(items, mindDrop(items, b, onto(a2)));
  assert.equal(mindDrop(inside, a, onto(b)), null);
  assert.notEqual(mindDropAt(inside, shownOf(inside), a, middle(inside, b))?.parentId, b);

  // Fewer siblings than the announced place: it becomes the last one.
  const fewer = applyMindChange(items, mindRemoveBranch(items, ids("A3")));
  assert.deepEqual(kids(applyMindChange(fewer, mindDrop(fewer, b, { parentId: a, index: 3, side: "right" })), a), [ids("A1"), a2, b]);
});

test("random drags in every layout: no topic is lost, each lands at the announced place", () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (const layout of ["both", "right", "down"] as const) {
    const start = map(layout);
    const rootId = start.ids("Plan");
    let items = start.items;
    let moved = 0;
    for (let n = 0; n < 500; n++) {
      const shown = shownOf(items);
      const all = [...shown.values()];
      const id = all.filter((t) => t.id !== rootId)[Math.floor(rnd() * (all.length - 1))].id;
      const near = all[Math.floor(rnd() * all.length)];
      const slot = mindDropAt(items, shown, id, { x: near.x + (rnd() * 2 - 0.5) * near.w, y: near.y + (rnd() * 2 - 0.5) * near.h });
      if (!slot) continue;
      assert.ok(!mindBranchIds(mindTreeOf(items, id)!, id).includes(slot.parentId), "never its own branch");
      const change = mindDrop(items, id, slot);
      if (!change) continue;
      items = applyMindChange(items, change);
      moved++;
      const tree = mindTreeOf(items, id)!;
      assert.equal(tree.order.length, start.items.length);
      assert.deepEqual(tree.repaired, []);
      const peers = tree.children.get(slot.parentId)!.filter((k) => layout !== "both" || slot.parentId !== rootId || tree.side.get(k) === slot.side);
      assert.equal(peers.indexOf(id), slot.index);
    }
    assert.ok(moved > 200, `${layout}: ${moved} drags`);
  }
});
