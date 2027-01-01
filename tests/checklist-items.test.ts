// The items of a "Checkliste" property (lib/checklist-items.ts): added,
// renamed and removed without touching the others.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checklistItems, withItemAdded, withItemRemoved, withItemRenamed } from "../lib/checklist-items";

const items = [
  { text: "Milch", done: true },
  { text: "Brot", done: false },
];

test("an item keeps its tick when renamed and goes when emptied", () => {
  assert.deepEqual(withItemRenamed(items, 0, " Hafermilch "), [{ text: "Hafermilch", done: true }, items[1]]);
  assert.deepEqual(withItemRenamed(items, 0, "  "), [items[1]]);
  assert.deepEqual(withItemRemoved(items, 1), [items[0]]);
});

test("nothing typed is nothing changed: the same list", () => {
  assert.equal(withItemRenamed(items, 1, "Brot "), items);
  assert.equal(withItemRenamed(items, 5, "weg"), items);
  assert.equal(withItemAdded(items, "   "), items);
  assert.deepEqual(checklistItems(null), []);
});
