// Round 3 of the sidebar (modules/shared/sidebar-layout.ts): "Reset tab",
// "Hide tab names" and a section's Sort, each a change of the layout that
// the strict schema accepts and an older reader keeps.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  defaultSidebarLayout,
  moveRowToTabOp,
  newActionShortcut,
  newSection,
  presetTab,
  resetSidebarTab,
  resetTabOp,
  sectionSortOf,
  setSidebarRowSort,
  setSidebarTabNamesHidden,
  sidebarLayoutOf,
  sidebarLayoutSchema,
  sidebarTabChangedFromStart,
  sidebarTabRows,
  SidebarTabChangedError,
  addRowOp,
  newCustomTab,
  type SidebarLayout,
} from "../modules/shared/sidebar-layout";

const apply = (layout: SidebarLayout, ...ops: { apply: (l: SidebarLayout) => SidebarLayout }[]) => ops.reduce((l, op) => op.apply(l), layout);
const ids = (layout: SidebarLayout) => layout.tabs.flatMap((tab) => [tab.id, ...tab.shortcuts.map((r) => r.id), ...tab.sections.map((r) => r.id)]);

test("reset Home: its starting rows again, added rows gone; unchanged Home is not changed", () => {
  const start = defaultSidebarLayout();
  assert.equal(sidebarTabChangedFromStart(start, "home"), false);
  const changed = apply(start, addRowOp("home", "shortcuts", newActionShortcut("graph")), addRowOp("home", "sections", newSection("recents")));
  assert.equal(sidebarTabChangedFromStart(changed, "home"), true);
  const reset = resetSidebarTab(changed, "home");
  assert.deepEqual(reset.tabs[0], start.tabs[0]);
  assert.ok(sidebarLayoutSchema.safeParse(reset).success);
});

test("reset Home: a built-in section in another tab stays there; a starting row id held elsewhere comes back with a new one", () => {
  // Favourites and My tasks moved to Meetings.
  const moved = apply(defaultSidebarLayout(), moveRowToTabOp("home", "sec-favorites", "meetings"), moveRowToTabOp("home", "sc-tasks", "meetings"));
  const reset = resetSidebarTab(moved, "home", () => "fresh1");
  const home = reset.tabs[0];
  assert.ok(!home.sections.some((row) => row.kind === "favorites"), "favourites stay in Meetings");
  assert.equal(reset.tabs[1].sections[0].id, "sec-favorites");
  const tasks = home.shortcuts.find((row) => row.action === "tasks");
  assert.equal(tasks?.id, "fresh1");
  assert.equal(new Set(ids(reset)).size, ids(reset).length, "ids stay unique");
  assert.ok(sidebarLayoutSchema.safeParse(reset).success);
});

test("reset: a custom tab and a gone tab are left alone; Chat keeps one chat section", () => {
  const custom = newCustomTab("Mine");
  const layout = apply(defaultSidebarLayout(), { apply: (l) => ({ ...l, tabs: [...l.tabs, { ...custom, shortcuts: [newActionShortcut("graph")] }] }) });
  assert.equal(resetSidebarTab(layout, custom.id), layout);
  assert.equal(resetSidebarTab(layout, "nope"), layout);
  // The Chat tab with nothing in it, the chat section in Home.
  const chat = { ...presetTab("chat"), sections: [] };
  const withChat: SidebarLayout = { ...defaultSidebarLayout(), tabs: [...defaultSidebarLayout().tabs, chat] };
  const reset = resetSidebarTab(withChat, "chat");
  assert.equal(reset.tabs[2].sections.length, 0, "the chat stays in Home, where it is");
  const empty: SidebarLayout = { ...withChat, tabs: withChat.tabs.map((tab) => (tab.id === "home" ? { ...tab, sections: tab.sections.filter((row) => row.kind !== "chat") } : tab)) };
  const again = resetSidebarTab(empty, "chat");
  assert.deepEqual(again.tabs[2].sections.map((row) => row.kind), ["chat"]);
});

test("a reset confirmed for a tab that got rows since refuses and changes nothing; made again after a 409 it gives the same ids", () => {
  const moved = apply(defaultSidebarLayout(), moveRowToTabOp("home", "sc-tasks", "meetings"), addRowOp("home", "shortcuts", newActionShortcut("graph")));
  const op = resetTabOp("home", sidebarTabRows(moved.tabs[0]));
  const once = op.apply(moved);
  assert.deepEqual(op.apply(moved), once, "the same ids each time");
  const later = apply(moved, addRowOp("home", "shortcuts", newActionShortcut("study")));
  assert.equal(op.apply(later), later);
  const refused = op.refused?.(later);
  assert.ok(refused instanceof SidebarTabChangedError);
  assert.equal(refused.change, "reset");
  // The same rows, but another device set the Favourites' sort, or moved a row:
  // the reset is refused too instead of removing that change.
  const sorted = setSidebarRowSort(moved, "home", "sec-favorites", "edited");
  assert.equal(op.apply(sorted), sorted);
  assert.ok(op.refused?.(sorted) instanceof SidebarTabChangedError);
  const home = moved.tabs[0];
  const reordered: SidebarLayout = { ...moved, tabs: [{ ...home, sections: [...home.sections].reverse() }, ...moved.tabs.slice(1)] };
  assert.equal(op.apply(reordered), reordered);
  assert.ok(op.refused?.(reordered) instanceof SidebarTabChangedError);
  assert.equal(op.refused?.(moved), null, "unchanged: no refusal");
});

test("hide tab names: stored as true, taken off again; a broken value costs only itself", () => {
  const hidden = setSidebarTabNamesHidden(defaultSidebarLayout(), true);
  assert.equal(hidden.hideTabNames, true);
  assert.ok(sidebarLayoutSchema.safeParse(hidden).success);
  assert.equal("hideTabNames" in setSidebarTabNamesHidden(hidden, false), false);
  const moved = apply(defaultSidebarLayout(), moveRowToTabOp("home", "sc-tasks", "meetings"));
  const broken = sidebarLayoutOf({ ...moved, hideTabNames: "yes" });
  assert.deepEqual(broken.tabs, moved.tabs, "the tabs are kept");
  assert.equal("hideTabNames" in broken, false);
});

test("sort: last edited is stored on the section, manual takes it off; a later value is kept and read as manual", () => {
  const sorted = setSidebarRowSort(defaultSidebarLayout(), "home", "sec-favorites", "edited");
  const favorites = sorted.tabs[0].sections.find((row) => row.id === "sec-favorites")!;
  assert.equal(sectionSortOf(favorites), "edited");
  assert.ok(sidebarLayoutSchema.safeParse(sorted).success);
  const manual = setSidebarRowSort(sorted, "home", "sec-favorites", undefined);
  assert.equal("sort" in manual.tabs[0].sections.find((row) => row.id === "sec-favorites")!, false);
  const later = sidebarLayoutOf({ ...defaultSidebarLayout(), tabs: defaultSidebarLayout().tabs.map((tab, i) => (i ? tab : { ...tab, sections: tab.sections.map((row) => ({ ...row, sort: "title" })) })) });
  const kept = later.tabs[0].sections[0];
  assert.equal(kept.sort, "title");
  assert.equal(sectionSortOf(kept), undefined);
  // Only sections, never shortcuts.
  const plain = defaultSidebarLayout();
  assert.equal(setSidebarRowSort(plain, "home", "sc-tasks", "edited"), plain);
});

test("an older layout with a sort that is no sort (null) keeps its section, without the sort", () => {
  const start = defaultSidebarLayout();
  const old = { ...start, tabs: start.tabs.map((tab, i) => (i ? tab : { ...tab, sections: tab.sections.map((row) => (row.kind === "favorites" ? { ...row, sort: null, limit: 5 } : row)) })) };
  const read = sidebarLayoutOf(old);
  const favorites = read.tabs[0].sections.find((row) => row.kind === "favorites");
  assert.ok(favorites, "the Favourites section is kept");
  assert.equal("sort" in favorites, false);
  assert.equal(favorites.limit, 5);
  assert.deepEqual(read.tabs[0].sections.map((row) => row.id), start.tabs[0].sections.map((row) => row.id));
  assert.ok(sidebarLayoutSchema.safeParse(read).success);
  // Also as the stored column's text.
  assert.deepEqual(sidebarLayoutOf(JSON.stringify(old)), read);
});
