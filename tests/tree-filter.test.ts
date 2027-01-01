// The filtered page tree (lib/tree-filter.ts): the first matches in the
// order of the tree, with the pages above them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { filterTree, TREE_FILTER_STEP } from "../lib/tree-filter";

type Node = { id: string; title: string; parent: string | null };
const filter = (pages: Node[], query: string, limit: number) => {
  const below = (id: string | null) => pages.filter((p) => p.parent === id);
  return filterTree(below(null), (p) => below(p.id), (p) => p.title.includes(query), limit);
};
const pages: Node[] = [
  { id: "a", title: "plan", parent: null },
  { id: "b", title: "notes", parent: null },
  { id: "a1", title: "other", parent: "a" },
  { id: "b1", title: "deep", parent: "b" },
  { id: "b2", title: "plan two", parent: "b1" },
  { id: "a2", title: "plan three", parent: "a" },
  { id: "c", title: "plan four", parent: null },
];

test("matches come with every page above them, nothing else", () => {
  const { shown, found, total } = filter(pages, "plan", 100);
  assert.deepEqual(found, ["a", "a2", "b2", "c"], "from the top down, as the tree shows them");
  assert.deepEqual([...shown].sort(), ["a", "a2", "b", "b1", "b2", "c"]);
  assert.equal(total, 4);
});

test("only the first ones show, all are counted, and more continue below them", () => {
  const first = filter(pages, "plan", 2);
  assert.deepEqual([...first.shown], ["a", "a2"], "no page above a match that is left out");
  assert.equal(first.total, 4);
  const more = filter(pages, "plan", 3);
  assert.deepEqual(more.found.slice(0, 2), first.found);
  assert.equal(more.found[2], "b2");
});

test("nothing found, and a thousand matches", () => {
  assert.deepEqual(filter(pages, "nope", 10), { shown: new Set(), found: [], total: 0 });
  const many = Array.from({ length: 1000 }, (_, i) => ({ id: `p${i}`, title: "e", parent: null }));
  const { shown, total } = filter(many, "e", TREE_FILTER_STEP);
  assert.equal(shown.size, 200);
  assert.equal(total, 1000);
});
