// The columns and cells of the spreadsheet viewer (#402, #2084,
// lib/sheet-columns.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { COLUMN_FIT_MAX, COLUMN_MAX, COLUMN_MIN, columnWidth, fitWidth, keyWidth, moveCell, startWidths } from "../lib/sheet-columns";

test("columns start between 56 and 320 px", () => {
  assert.deepEqual(startWidths([["a", "x".repeat(20), "y".repeat(500)], ["b"]], 4), [56, 170, 320, 56]);
});

test("a dragged width stays within its bounds", () => {
  assert.equal(columnWidth(-20), COLUMN_MIN);
  assert.equal(columnWidth(222.4), 222);
  assert.equal(columnWidth(99_999), COLUMN_MAX);
});

test("fitting takes the widest text, up to a maximum", () => {
  const measure = (text: string) => text.length * 7;
  assert.equal(fitWidth(["ab", "abcdefghij", ""], measure), 90);
  assert.equal(fitWidth([], measure), COLUMN_MIN);
  assert.equal(fitWidth(["x".repeat(10_000)], measure), COLUMN_FIT_MAX);
});

test("the arrow keys on an edge, Shift for larger steps", () => {
  assert.equal(keyWidth(100, "ArrowRight", false), 108);
  assert.equal(keyWidth(100, "ArrowLeft", false), 92);
  assert.equal(keyWidth(100, "ArrowRight", true), 180);
  assert.equal(keyWidth(100, "ArrowLeft", true), COLUMN_MIN);
  assert.equal(keyWidth(100, "Home", false), COLUMN_MIN);
  assert.equal(keyWidth(100, "End", false), COLUMN_MAX);
  assert.equal(keyWidth(100, "Tab", false), null);
});

test("the keys move the cell within the table", () => {
  const size = { rows: 10, columns: 3, page: 4 };
  const at = { row: 5, column: 1 };
  assert.deepEqual(moveCell(at, "ArrowDown", size), { row: 6, column: 1 });
  assert.deepEqual(moveCell(at, "ArrowLeft", size), { row: 5, column: 0 });
  assert.deepEqual(moveCell(at, "PageDown", size), { row: 9, column: 1 });
  assert.deepEqual(moveCell(at, "PageUp", size), { row: 1, column: 1 });
  assert.deepEqual(moveCell(at, "End", size), { row: 5, column: 2 });
  assert.deepEqual(moveCell(at, "Home", { ...size, ctrl: true }), { row: 0, column: 0 });
  assert.deepEqual(moveCell(at, "End", { ...size, ctrl: true }), { row: 9, column: 2 });
  assert.deepEqual(moveCell({ row: 0, column: 0 }, "ArrowUp", size), { row: 0, column: 0 });
  assert.equal(moveCell(at, "a", size), null);
});
