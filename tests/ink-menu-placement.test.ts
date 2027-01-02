// Where a menu of the ink toolbars opens (components/ink/menu-placement.ts):
// under its button, and under the whole dark bar where the button sits in one
// (a selection, a shape, a picture, a text box), never on the bar's edge.
import { test } from "node:test";
import assert from "node:assert/strict";
import { win } from "./helpers/react-page";

win.happyDOM.setViewport({ width: 1440, height: 900 });
const { placeMenu } = await import("../components/ink/menu-placement");

const box = (left: number, top: number, width: number, height: number) => () => ({ left, top, right: left + width, bottom: top + height, width, height, x: left, y: top }) as DOMRect;

// A bar 48 px high with a button of 32 px in it, and the button's menu.
function open(barClass: string, barTop: number, menuHeight = 48) {
  const bar = document.createElement("div");
  bar.className = barClass;
  const anchor = document.createElement("span"),
    menu = document.createElement("div");
  bar.getBoundingClientRect = box(730, barTop, 296, 48);
  anchor.getBoundingClientRect = box(956, barTop + 8, 32, 32);
  Object.defineProperties(menu, { offsetWidth: { value: 258 }, offsetHeight: { value: menuHeight } });
  menu.getBoundingClientRect = () => box(parseFloat(menu.style.left), parseFloat(menu.style.top), 258, menuHeight)();
  anchor.append(menu);
  bar.append(anchor);
  document.body.append(bar);
  return { menu, done: () => bar.remove() };
}

test("a menu of the dark bar over a selection opens below the bar, not on its edge", (t) => {
  const { menu, done } = open("ink-ui ink-selection-bar ink-image-bar", 762);
  t.after(done);
  placeMenu(menu);
  assert.equal(menu.style.top, `${762 + 48 + 6}px`);
  // Still at its button's right edge.
  assert.equal(menu.style.left, `${988 - 258}px`);
});

test("without room below, it opens above the bar", (t) => {
  const { menu, done } = open("ink-ui ink-selection-bar", 820, 200);
  t.after(done);
  placeMenu(menu);
  assert.equal(menu.style.top, `${820 - 6 - 200}px`);
});

test("what should stay visible counts from the bar as well", (t) => {
  const { menu, done } = open("ink-ui ink-selection-bar", 400);
  t.after(done);
  // The selection begins 10 px below the bar: below, the menu covers it.
  placeMenu(menu, "end", { left: 700, top: 458, right: 1000, bottom: 600 });
  assert.equal(menu.style.top, `${400 - 6 - 48}px`);
});

test("a menu of the toolbar itself opens under its button", (t) => {
  const { menu, done } = open("ink-toolbar", 200);
  t.after(done);
  placeMenu(menu);
  assert.equal(menu.style.top, `${200 + 40 + 6}px`);
});
