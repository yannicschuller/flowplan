// A large level of the sidebar's tree (modules/app-shell/ui/sidebar/virtual-tree-level.tsx):
// a Notion import with 63,000 pages at the top level rendered every row,
// so the server's HTML was 275 MB. Only a window of rows is rendered, and the
// rows the tree needs (its Tab stop, the open page) wherever they are.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { rowsToRender, VirtualTreeLevel } from "../modules/app-shell/ui/sidebar/virtual-tree-level";

const range = (startIndex: number, endIndex: number, count: number, overscan = 2) => ({ startIndex, endIndex, count, overscan });

test("the window and its overscan render, in order", () => {
  assert.deepEqual(rowsToRender(range(10, 12, 100), []), [8, 9, 10, 11, 12, 13, 14]);
});

test("kept rows outside the window render too, each once", () => {
  assert.deepEqual(rowsToRender(range(10, 11, 100, 0), [90, 3, 10]), [3, 10, 11, 90]);
});

test("kept indexes outside the level are ignored", () => {
  assert.deepEqual(rowsToRender(range(0, 1, 5, 0), [-1, 5, 7]), [0, 1]);
});

const items = Array.from({ length: 63_000 }, (_, i) => ({ id: `p${i}` }));
const render = (item: { id: string }, at: { index: number; count: number }) =>
  createElement("div", { "data-page-id": item.id, "aria-posinset": at.index + 1, "aria-setsize": at.count });

test("the server renders a window of a 63,000-page level, not every row", () => {
  const html = renderToStaticMarkup(createElement(VirtualTreeLevel<{ id: string }>, { items, keep: [], scroller: { current: null }, render }));
  const rows = html.match(/data-page-id=/g)?.length ?? 0;
  assert.ok(rows > 10 && rows < 100, `${rows} rows`);
  assert.match(html, /data-page-id="p0"/);
  // The level keeps the height of all its rows, so the list scrolls as far.
  assert.match(html, /height:1890000px/);
  assert.match(html, /aria-setsize="63000"/);
});

test("the open page far down the level is rendered on the server too", () => {
  const html = renderToStaticMarkup(createElement(VirtualTreeLevel<{ id: string }>, { items, keep: ["p50000", null], scroller: { current: null }, render }));
  assert.match(html, /data-page-id="p50000" aria-posinset="50001"/);
  assert.doesNotMatch(html, /data-page-id="p49999"/);
});
