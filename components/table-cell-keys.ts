"use client";
// The arrow keys between the cells of a database table (#2033): they move
// the page's focus itself, without a Tab stop or a render per key press (a
// table has thousands of rows, components/virtual-rows.tsx). What has the
// focus in a cell: the title's button, the selection's checkbox, else the
// cell (td, tabindex -1).
import { nextGridIndex } from "@/lib/menu-keys";
import { verticalScroller } from "./sticky-table-head";

/** What of a cell takes the focus. */
export const cellTarget = (cell: HTMLElement) => cell.querySelector<HTMLElement>(".row-title-link, .selection-cell input") ?? cell;

// Without the empty cell below the "+" column.
const cellsOf = (row: HTMLTableRowElement) => [...row.cells].filter((c) => c.matches(".selection-cell, [tabindex]"));

// Frozen columns, the stuck header and footer lie over the cells: the
// browser counts a cell below them as visible. `line` is what they left free
// before the focus moved; they stay there while the rows scroll.
function uncover(cell: HTMLElement, line: { top: number; bottom: number }) {
  const scroll = cell.closest("table")!.parentElement!;
  const frozen = [...cell.parentElement!.querySelectorAll<HTMLElement>(":scope > .sticky-col")].filter((c) => getComputedStyle(c).position === "sticky");
  if (frozen.length && !frozen.includes(cell) && getComputedStyle(scroll).direction !== "rtl") {
    const under = cell.getBoundingClientRect().left - Math.max(...frozen.map((c) => c.getBoundingClientRect().right));
    if (under < 0) scroll.scrollLeft += under;
  }
  const box = cell.getBoundingClientRect();
  const by = box.top < line.top ? box.top - line.top : box.bottom > line.bottom ? Math.min(box.bottom - line.bottom, box.top - line.top) : 0;
  if (!by) return;
  const own = verticalScroller(scroll);
  if (own) own.scrollTop += by;
  else window.scrollBy(0, by);
}

/** Moves the focus to the row's cell in a column (td.cellIndex; past the end: the last cell). */
export function focusCell(row: HTMLTableRowElement, column: number) {
  const cell = cellsOf(row)[column] ?? cellsOf(row).at(-1);
  if (!cell) return;
  const { tHead, tFoot } = row.closest("table")!;
  const edge = (part: HTMLTableSectionElement | null) => (part?.hasAttribute("data-stuck") ? part.querySelector("th, td")?.getBoundingClientRect() : undefined);
  const line = { top: edge(tHead)?.bottom ?? -Infinity, bottom: edge(tFoot)?.top ?? Infinity };
  cellTarget(cell).focus();
  uncover(cell, line);
}

/** Left, Right, Home and End within the row (Left and Right mirrored in right-to-left); false for other keys. */
export function moveInRow(row: HTMLTableRowElement, from: number, key: string): boolean {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(key)) return false;
  const mirrored = getComputedStyle(row).direction === "rtl" ? { ArrowLeft: "ArrowRight", ArrowRight: "ArrowLeft" }[key] : undefined;
  const count = cellsOf(row).length;
  const to = nextGridIndex(mirrored ?? key, from, count, count);
  if (to !== null) focusCell(row, to);
  return true;
}

/** The column a key press in the row counts from: its cell, the title for the row itself. */
export function columnOf(row: HTMLTableRowElement, target: Element) {
  return target.closest("td")?.cellIndex ?? Math.max(0, cellsOf(row).findIndex((c) => c.querySelector(".row-title-link")));
}

/** The heading's button of a column (the first column's checkbox); false when it has nothing to focus. */
export function focusHeading(table: HTMLTableElement, column: number): boolean {
  const cell = table.tHead?.querySelectorAll("th")[column];
  const button = cell?.querySelector<HTMLElement>("button:not(:disabled), input:not(:disabled)");
  if (!cell || !button) return false;
  button.focus();
  uncover(cell, { top: -Infinity, bottom: Infinity });
  return true;
}
