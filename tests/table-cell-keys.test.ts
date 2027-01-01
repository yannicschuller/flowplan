// The arrow keys between the cells of a database table (components/table-cell-keys.ts, #2033).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { columnOf, focusCell, focusHeading, moveInRow } from "../components/table-cell-keys";

const win = new Window();
Object.assign(globalThis, { window: win, EventTarget: win.EventTarget, document: win.document, getComputedStyle: win.getComputedStyle.bind(win) });

function table(dir = "ltr") {
  win.document.body.innerHTML = `<div id="scroll"><table style="direction: ${dir}">
    <thead><tr><th><input id="all" type="checkbox"></th><th><button id="h-title"></button></th><th><button id="h-n"></button></th><th><button id="h-off" disabled></button></th><th><button id="add"></button></th></tr></thead>
    <tbody><tr id="row" data-row-id="r"><td class="selection-cell"><button id="handle"></button><input id="tick" type="checkbox"></td><td id="t" tabindex="-1"><button id="title" class="row-title-link"></button></td><td id="n" tabindex="-1"><a id="link" href="#x"></a></td><td id="note" tabindex="-1"></td><td id="plus"></td></tr></tbody>
  </table></div>`;
  const get = <T extends HTMLElement>(id: string) => win.document.getElementById(id) as unknown as T;
  const row = get<HTMLTableRowElement>("row");
  const at = () => win.document.activeElement?.id;
  const press = (key: string) => (moveInRow(row, columnOf(row, win.document.activeElement as unknown as Element), key), at());
  return { get, row, at, press };
}

test("Left, Right, Home and End go through checkbox, title and cells and stop at both ends", () => {
  const { row, at, press } = table();
  focusCell(row, 0);
  assert.equal(at(), "tick");
  assert.deepEqual(["ArrowLeft", "ArrowRight", "ArrowRight", "ArrowRight", "ArrowRight"].map(press), ["tick", "title", "n", "note", "note"]);
  assert.deepEqual(["Home", "End", "ArrowLeft"].map(press), ["tick", "note", "n"]);
  assert.equal(moveInRow(row, 2, "x"), false);
  focusCell(row, 9);
  assert.equal(at(), "note", "the empty cell below the + column is none");
});

test("right-to-left mirrors Left and Right, not Home and End", () => {
  const { row, press } = table("rtl");
  focusCell(row, 1);
  assert.deepEqual(["ArrowLeft", "ArrowRight", "End"].map(press), ["n", "title", "note"]);
});

test("the row counts as its title, a control in a cell as its cell", () => {
  const { row, get } = table();
  assert.equal(columnOf(row, row), 1);
  assert.equal(columnOf(row, get("link")), 2);
  assert.equal(columnOf(row, get("handle")), 0);
});

test("a heading takes the focus unless its button is off", () => {
  const { row, at } = table();
  const grid = row.closest("table")!;
  assert.equal(focusHeading(grid, 2), true);
  assert.equal(at(), "h-n");
  assert.equal(focusHeading(grid, 0), true);
  assert.equal(at(), "all");
  assert.equal(focusHeading(grid, 3), false);
  assert.equal(at(), "all");
});

test("a cell below a frozen column or the stuck header is scrolled out from under it", () => {
  const { row, get } = table();
  const box = (el: HTMLElement, left: number, right: number, top: number, bottom: number) => (el.getBoundingClientRect = () => ({ left, right, top, bottom }) as DOMRect);
  const scroll = get("scroll");
  scroll.scrollLeft = 300;
  const moved: number[] = [];
  Object.assign(win, { scrollBy: (_: number, by: number) => moved.push(by) });
  const title = get("t");
  title.className = "sticky-col";
  title.style.position = "sticky";
  box(title, 0, 200, 20, 60);
  box(get("n"), 120, 260, 20, 60);
  const grid = row.closest("table")!;
  grid.tHead!.setAttribute("data-stuck", "");
  box(grid.querySelector("th")!, 0, 40, 0, 45);
  focusCell(row, 2);
  assert.equal(scroll.scrollLeft, 220);
  assert.deepEqual(moved, [-25]);
  // The frozen cell itself is in view already.
  focusCell(row, 1);
  assert.equal(scroll.scrollLeft, 220);
});
