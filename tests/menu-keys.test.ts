// The arrow-key arithmetic of the hand-made menus (#770) and the icon
// picker's grid (#771).
import test from "node:test";
import assert from "node:assert/strict";
import type { KeyboardEvent } from "react";
import { Window } from "happy-dom";
import { menuGridKeys } from "../components/menu-keys";
import { columnsFromTops, nextGridIndex, nextHourSlot, nextMenuIndex, typedIndex } from "../lib/menu-keys";

test("menus: Up/Down wrap, Home/End jump, other keys are left alone", () => {
  assert.equal(nextMenuIndex("ArrowDown", 0, 3), 1);
  assert.equal(nextMenuIndex("ArrowDown", 2, 3), 0, "wraps to the first");
  assert.equal(nextMenuIndex("ArrowUp", 0, 3), 2, "wraps to the last");
  assert.equal(nextMenuIndex("Home", 2, 3), 0);
  assert.equal(nextMenuIndex("End", 0, 3), 2);
  assert.equal(nextMenuIndex("ArrowRight", 0, 3), null, "a vertical menu leaves Left/Right alone");
  assert.equal(nextMenuIndex("a", 0, 3), null);
  assert.equal(nextMenuIndex("ArrowDown", 0, 0), null, "an empty menu");
});

test("menus: with nothing focused, forward starts at the first and back at the last", () => {
  assert.equal(nextMenuIndex("ArrowDown", -1, 4), 0);
  assert.equal(nextMenuIndex("ArrowUp", -1, 4), 3);
});

test("menus: horizontal and both orientations", () => {
  assert.equal(nextMenuIndex("ArrowRight", 1, 3, "horizontal"), 2);
  assert.equal(nextMenuIndex("ArrowLeft", 0, 3, "horizontal"), 2);
  assert.equal(nextMenuIndex("ArrowDown", 0, 3, "horizontal"), null);
  for (const key of ["ArrowDown", "ArrowRight"]) assert.equal(nextMenuIndex(key, 1, 3, "both"), 2, key);
  for (const key of ["ArrowUp", "ArrowLeft"]) assert.equal(nextMenuIndex(key, 1, 3, "both"), 0, key);
});

test("grids: Left/Right step across rows, Up/Down by a row, stopping at the edges", () => {
  // 7 options in rows of 3: 0 1 2 / 3 4 5 / 6
  assert.equal(nextGridIndex("ArrowRight", 2, 7, 3), 3, "on into the next row");
  assert.equal(nextGridIndex("ArrowLeft", 3, 7, 3), 2);
  assert.equal(nextGridIndex("ArrowRight", 6, 7, 3), 6, "stops at the last");
  assert.equal(nextGridIndex("ArrowLeft", 0, 7, 3), 0, "stops at the first");
  assert.equal(nextGridIndex("ArrowDown", 1, 7, 3), 4);
  assert.equal(nextGridIndex("ArrowDown", 4, 7, 3), 6, "a shorter last row: its last option");
  assert.equal(nextGridIndex("ArrowDown", 6, 7, 3), 6, "the last row stays");
  assert.equal(nextGridIndex("ArrowUp", 4, 7, 3), 1);
  assert.equal(nextGridIndex("ArrowUp", 1, 7, 3), 1, "the first row stays");
  assert.equal(nextGridIndex("Home", 5, 7, 3), 0);
  assert.equal(nextGridIndex("End", 0, 7, 3), 6);
  assert.equal(nextGridIndex("Enter", 0, 7, 3), null);
  assert.equal(nextGridIndex("ArrowDown", 0, 0, 3), null);
});

test("grids: a single column and an index out of range", () => {
  assert.equal(nextGridIndex("ArrowDown", 0, 3, 1), 1);
  assert.equal(nextGridIndex("ArrowDown", 0, 3, 0), 1, "columns below one count as one");
  assert.equal(nextGridIndex("ArrowRight", -1, 3, 3), 1, "nothing focused: from the first");
});

test("grids: the columns come from the options' top edges", () => {
  assert.equal(columnsFromTops([]), 1);
  assert.equal(columnsFromTops([0]), 1);
  assert.equal(columnsFromTops([0, 0, 0.5, 72, 72]), 3);
  assert.equal(columnsFromTops([0, 72, 144]), 1);
});

test("calendar hours: up and down in the day, left and right to the same hour of another day", () => {
  const week = [24, 24, 24];
  assert.deepEqual(nextHourSlot("ArrowDown", { day: 1, hour: 8 }, week), { day: 1, hour: 9 });
  assert.deepEqual(nextHourSlot("ArrowUp", { day: 1, hour: 0 }, week), { day: 1, hour: 0 }, "midnight stays");
  assert.deepEqual(nextHourSlot("ArrowRight", { day: 1, hour: 8 }, week), { day: 2, hour: 8 });
  assert.deepEqual(nextHourSlot("ArrowRight", { day: 2, hour: 8 }, week), { day: 2, hour: 8 }, "the last day stays");
  assert.deepEqual(nextHourSlot("Home", { day: 0, hour: 8 }, week), { day: 0, hour: 0 });
  assert.deepEqual(nextHourSlot("End", { day: 0, hour: 8 }, week), { day: 0, hour: 23 });
  assert.equal(nextHourSlot("Enter", { day: 0, hour: 8 }, week), null);
  // The clocks change on the second day; nothing can be made on the third.
  const odd = [24, 23, 0, 24];
  assert.deepEqual(nextHourSlot("ArrowRight", { day: 0, hour: 23 }, odd), { day: 1, hour: 22 });
  assert.deepEqual(nextHourSlot("ArrowRight", { day: 1, hour: 5 }, odd), { day: 3, hour: 5 }, "over the day in between");
  assert.deepEqual(nextHourSlot("ArrowRight", { day: 1, hour: 5 }, [24, 23, 0]), { day: 1, hour: 5 });
});

test("lists of choices: typed letters form a word, one letter steps through", () => {
  const labels = ["Sachsen", "Saarland", "Schleswig-Holstein", null, "Berlin", "New York", "Sachsen-Anhalt"];
  assert.equal(typedIndex("s", 4, labels), 6, "after the current entry");
  assert.equal(typedIndex("s", 6, labels), 0, "and on at the top");
  assert.equal(typedIndex("sc", 0, labels), 2);
  assert.equal(typedIndex("saa", 1, labels), 1, "a longer word stays while it fits");
  assert.equal(typedIndex("SACHSEN-", 0, labels), 6);
  assert.equal(typedIndex("new y", 4, labels), 5, "with a space");
  assert.equal(typedIndex("ss", 0, labels), 1, "the same letter again: the next one");
  assert.equal(typedIndex("x", 0, labels), null);
  assert.equal(typedIndex("sx", 0, labels), null);
});

test("a grid inside a menu: to the side, by rows, and out to the entries around it", () => {
  const win = new Window();
  const item = (id: string) => `<div id="${id}" role="menuitem" tabindex="-1"></div>`;
  win.document.body.innerHTML = `<div role="menu">${item("none")}<div id="grid">${["a", "b", "c", "d", "e"].map(item).join("")}</div>${item("own")}</div>`;
  const grid = win.document.getElementById("grid") as unknown as HTMLElement;
  // Rows of two: a b / c d / e.
  [...grid.children].forEach((el, i) => Object.defineProperty(el, "offsetTop", { value: Math.floor(i / 2) * 30 }));
  const press = (key: string) => {
    let prevented = false;
    menuGridKeys({ key, currentTarget: grid, target: win.document.activeElement, preventDefault: () => (prevented = true) } as unknown as KeyboardEvent<HTMLElement>);
    return [win.document.activeElement?.id, prevented];
  };
  const focus = (id: string) => (win.document.getElementById(id) as unknown as HTMLElement).focus();
  focus("a");
  assert.deepEqual(press("ArrowRight"), ["b", true]);
  assert.deepEqual(press("ArrowDown"), ["d", true]);
  assert.deepEqual(press("ArrowDown"), ["e", true], "a shorter last row");
  assert.deepEqual(press("ArrowDown"), ["own", true], "below the grid");
  focus("b");
  assert.deepEqual(press("ArrowUp"), ["none", true], "above the grid");
  focus("c");
  assert.deepEqual(press("Home"), ["c", false], "left to the menu");
});
