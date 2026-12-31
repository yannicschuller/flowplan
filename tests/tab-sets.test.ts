// Tab sets (#1961, lib/tab-sets.ts): what a set keeps of the open tabs, what
// opening one brings back, and when the tabs before are in no set.
import { test } from "node:test";
import assert from "node:assert/strict";
import { activate, activePlace, createGroup, follow, move, open, openSplit, pin, placeOf, resizeSplit, singleLayout, splitOf, updateGroup, type Layout } from "../lib/frame-tabs";
import { cleanTabSet, inSomeSet, NO_TABS, openTabSet, sameTabs, tabSetLayout, type TabSet } from "../lib/tab-sets";

const [A, B, C, D] = ["a", "b", "c", "d"].map((x) => `page=00000000-0000-4000-8000-00000000000${x}`);
const all = () => true;
const places = (layout: Layout, frame = 0) => layout.frames[frame].tabs.map(placeOf);
const kept = (layout: Layout, name = "Set"): TabSet => ({ id: name, name, layout: JSON.parse(JSON.stringify(tabSetLayout(layout))) });

// A pinned, B and C in a green group, D in a view below; B active.
function desk() {
  let l = singleLayout(A, "a");
  l = pin(l, 0, "a");
  l = open(l, B, { id: "b" });
  l = open(l, C, { id: "c" });
  l = createGroup(l, 0, "b", { id: "g", name: "Work", color: "green" });
  l = { ...l, frames: [{ ...l.frames[0], tabs: l.frames[0].tabs.map((t) => (t.id === "c" ? { ...t, group: "g" } : t)) }] };
  l = openSplit(l, D, 0, "bottom", "d");
  l = resizeSplit(l, [], 0, 0.7);
  return activate(l, 0, "b");
}

test("a set keeps order, pinned tabs, groups, views and the active tab, but no history", () => {
  const before = follow(desk(), 1, C, "push");
  const set = kept(before);
  assert.deepEqual(set.layout.frames.flatMap((f) => f.tabs.map((t) => t.stack)), [[A], [B], [C], [C]]);
  const l = openTabSet(set.layout, all, singleLayout("home"))!;
  assert.deepEqual(places(l), [A, B, C]);
  assert.deepEqual(places(l, 1), [C]);
  assert.equal(activePlace(l, 0), B);
  assert.deepEqual(l.frames[0].tabs.map((t) => !!t.pinned), [true, false, false]);
  assert.deepEqual(l.frames[0].groups!.map((g) => [g.name, g.color]), [["Work", "green"]]);
  assert.equal(l.frames[0].tabs[2].group, l.frames[0].groups![0].id);
  assert.deepEqual(splitOf(l), splitOf(before));
  assert.ok(sameTabs(l, before));
});

test("places that may not open any more are left out; nothing left opens nothing", () => {
  const { layout } = kept(desk());
  const l = openTabSet(layout, (place) => place !== B && place !== D, singleLayout("home"))!;
  assert.equal(l.frames.length, 1);
  assert.deepEqual(places(l), [A, C]);
  assert.equal(activePlace(l, 0), C);
  assert.equal(openTabSet(layout, () => false, singleLayout("home")), null);
  assert.equal(openTabSet(NO_TABS, all, singleLayout("home")), null);
  assert.equal(cleanTabSet({ v: 1, frames: [{ tabs: [{ stack: ["javascript:alert(1)", "<b>"], index: 0 }] }] }, all), null);
  for (const bad of [null, 1, "x", [], {}, { v: 2, frames: [] }]) assert.equal(cleanTabSet(bad, all), null);
});

test("a page open in the same view stays the same tab with its history", () => {
  const { layout } = kept(desk());
  let now = singleLayout(D, "x");
  now = follow(now, 0, B, "push");
  now = openSplit(now, D, 0, "bottom", "y");
  const l = openTabSet(layout, all, now)!;
  assert.equal(l.frames[0].active, "x");
  assert.deepEqual(l.frames[0].tabs[1], { id: "x", stack: [D, B], index: 1, group: l.frames[0].groups![0].id });
  assert.equal(l.frames[1].active, "y");
  const ids = l.frames.flatMap((f) => f.tabs.map((t) => t.id));
  assert.equal(new Set(ids).size, ids.length);
  // The same place twice takes one tab each.
  const twice = open(open(singleLayout(A, "1"), B, { id: "2" }), B, { id: "3", reuse: false });
  const again = openTabSet(kept(twice).layout, all, singleLayout(B, "now"))!;
  assert.equal(again.frames[0].tabs.filter((t) => t.id === "now").length, 1);
});

test("the tabs before are in a set or not", () => {
  const l = desk();
  const sets = [kept(singleLayout(A), "One"), kept(l, "Desk")];
  assert.ok(inSomeSet(l, sets, all));
  // Another active tab, a folded group or another size lose nothing.
  assert.ok(inSomeSet(resizeSplit(updateGroup(activate(l, 0, "a"), 0, "g", { collapsed: true }), [], 0, 0.4), sets, all));
  assert.ok(!inSomeSet(open(l, "tasks"), sets, all), "one more tab");
  assert.ok(!inSomeSet(follow(l, 0, D, "push"), sets, all), "another page in a tab");
  assert.ok(!inSomeSet(pin(l, 0, "a", false), sets, all), "unpinned");
  assert.ok(!inSomeSet(move(l, 0, "c", 0, 1), sets, all), "another order");
  assert.ok(!inSomeSet(updateGroup(l, 0, "g", { name: "Other" }), sets, all), "another group name");
  assert.ok(!inSomeSet(l, [], all));
  // A page of the set went to the trash: what is left of it counts.
  const left = openTabSet(sets[1].layout, (p) => p !== C, singleLayout("home"))!;
  assert.ok(inSomeSet(left, sets, (p) => p !== C));
});
