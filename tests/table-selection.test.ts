// "Select all" in a table with pages or a window (modules/documents/table-selection.ts):
// the header checkbox takes the records shown, the selection bar offers the
// whole view.
import { test } from "node:test";
import assert from "node:assert/strict";
import { headerSelection, toggleShown } from "../modules/documents/table-selection";

const page = Array.from({ length: 20 }, (_, i) => ({ id: `r${i + 1}`, version: 1 }));
const ids = page.map((r) => r.id);

test("pages: the header box shows the page's state, the bar offers the whole view", () => {
  assert.deepEqual(headerSelection({ shownIds: ids, total: 501, selected: new Map(), partial: true }), { checked: false, indeterminate: false, offer: null });
  assert.deepEqual(headerSelection({ shownIds: ids, total: 501, selected: new Map([["r1", 1]]), partial: true }), { checked: false, indeterminate: true, offer: null });
  const pageSelected = new Map(page.map((r) => [r.id, r.version]));
  assert.deepEqual(headerSelection({ shownIds: ids, total: 501, selected: pageSelected, partial: true }), { checked: true, indeterminate: false, offer: "more" });
  // Every record of the view (from the server): the bar says so.
  const all = new Map(Array.from({ length: 501 }, (_, i) => [`r${i + 1}`, 1]));
  assert.deepEqual(headerSelection({ shownIds: ids, total: 501, selected: all, partial: true }), { checked: true, indeterminate: false, offer: "all" });
  // Records of another page only: this page's box is empty.
  assert.deepEqual(headerSelection({ shownIds: ids, total: 501, selected: new Map([["x", 1]]), partial: true }).checked, false);
  // The last (or only) page holds the rest: nothing more to offer.
  assert.equal(headerSelection({ shownIds: ids, total: 20, selected: pageSelected, partial: true }).offer, null);
  // A table showing its whole view never offers more.
  assert.deepEqual(headerSelection({ shownIds: ids, total: 20, selected: pageSelected, partial: false }), { checked: true, indeterminate: false, offer: null });
  assert.equal(headerSelection({ shownIds: [], total: 0, selected: new Map(), partial: true }).checked, false);
});

test("the header box adds or removes the records shown; with all selected, unticking clears", () => {
  const other = new Map([["x", 3]]);
  const added = toggleShown({ selection: other, shown: page, checked: true, partial: true, offer: null });
  assert.equal(added.size, 21);
  assert.equal(added.get("x"), 3);
  const removed = toggleShown({ selection: added, shown: page, checked: false, partial: true, offer: "more" });
  assert.deepEqual([...removed], [["x", 3]]);
  const all = new Map(Array.from({ length: 501 }, (_, i) => [`r${i + 1}`, 1]));
  assert.equal(toggleShown({ selection: all, shown: page, checked: false, partial: true, offer: "all" }).size, 0);
  // The whole view shown: exactly it, or nothing – as before.
  assert.deepEqual([...toggleShown({ selection: other, shown: page, checked: true, partial: false, offer: null }).keys()], ids);
  assert.equal(toggleShown({ selection: added, shown: page, checked: false, partial: false, offer: null }).size, 0);
});
