// The counter of the PDF viewer and side panel: the page read in the middle
// of a file, the last one at its end (it cannot reach the top of the window),
// and the page asked for after a jump.
import { test } from "node:test";
import assert from "node:assert/strict";
import { currentPageOf, jumpedTo } from "../lib/pdf-current-page";

// `count` pages of `height` with 16 px between them, 20 px above, 40 below.
function viewer(count: number, height: number, clientHeight: number) {
  const pages = Array.from({ length: count }, (_, i) => ({ dataset: { page: String(i + 1) }, offsetTop: 20 + i * (height + 16), offsetHeight: height }));
  const scrollHeight = Math.max(clientHeight, 20 + count * (height + 16) - 16 + 40);
  let events = 0;
  const scroller = { scrollTop: 0, clientHeight, scrollHeight, querySelectorAll: () => pages, dispatchEvent: () => (events++, true) };
  const to = (top: number) => (scroller.scrollTop = Math.max(0, Math.min(top, scrollHeight - clientHeight)));
  const el = scroller as unknown as HTMLElement;
  return { to, page: () => currentPageOf(el), jump: (n: number) => (to(pages[n - 1].offsetTop - 12), jumpedTo(el, n)), events: () => events };
}

test("scrolling: a third down in the middle, the last page at the very end", () => {
  // Landscape pages on a phone: several on the screen at once.
  const v = viewer(24, 220, 700);
  assert.equal(v.page(), 1);
  v.to(236 * 10);
  assert.equal(v.page(), 11);
  v.to(1e6);
  assert.equal(v.page(), 24);
  v.to(1e6);
  v.to(236 * 19);
  assert.equal(v.page(), 20);
  // Pages taller than the window.
  const tall = viewer(3, 1000, 700);
  tall.to(1016);
  assert.equal(tall.page(), 2);
  tall.to(1e6);
  assert.equal(tall.page(), 3);
});

test("a jump names the page asked for, also near the end, until the reader scrolls on", () => {
  const v = viewer(24, 220, 700);
  for (const n of [24, 23, 22, 5, 1]) {
    v.jump(n);
    assert.equal(v.page(), n);
  }
  assert.equal(v.events(), 5, "the counter follows although nothing moved");
  v.jump(22);
  v.to(236 * 10);
  assert.equal(v.page(), 11);
  v.to(1e6);
  assert.equal(v.page(), 24, "scrolled to the end afterwards");
});

test("a file that fits as a whole: its first page, or the one asked for", () => {
  const v = viewer(2, 200, 700);
  assert.equal(v.page(), 1);
  v.jump(2);
  assert.equal(v.page(), 2);
});
