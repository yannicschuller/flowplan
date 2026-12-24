// The tab bar's keyboard guess (#682): only a touch screen has an on-screen
// keyboard; the tallest height starts over with a new width.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { keyboardViewport, softKeyboardOpen } from "../modules/app-shell/soft-keyboard";

const at = (width: number, height: number, coarse = true, typing = false) => ({ width, height, coarse, typing });

test("a desktop window resized lower at phone width is no keyboard", () => {
  const v = keyboardViewport(600, 900);
  assert.equal(softKeyboardOpen(v, at(600, 900, false)), false);
  assert.equal(softKeyboardOpen(v, at(600, 500, false)), false);
  // Not even with a field focused (a hardware keyboard).
  assert.equal(softKeyboardOpen(v, at(600, 500, false, true)), false);
  // Its tallest height follows the window: a convertible turned into a
  // tablet starts from the height it has then.
  assert.equal(v.tallest, 500);
  assert.equal(softKeyboardOpen(v, at(600, 500, true)), false);
});

test("a phone's visual viewport shrinking for the keyboard is one", () => {
  const v = keyboardViewport(390, 844);
  assert.equal(softKeyboardOpen(v, at(390, 844)), false);
  assert.equal(softKeyboardOpen(v, at(390, 500, true, true)), true);
  // The field loses the focus while the keyboard is still going down.
  assert.equal(softKeyboardOpen(v, at(390, 500)), true);
  assert.equal(softKeyboardOpen(v, at(390, 844)), false);
  // A field with the focus on a touch screen (browsers that do not resize).
  assert.equal(softKeyboardOpen(v, at(390, 844, true, true)), true);
});

test("a rotation starts over", () => {
  const v = keyboardViewport(390, 844);
  assert.equal(softKeyboardOpen(v, at(844, 390)), false);
  assert.equal(v.tallest, 390);
  assert.equal(softKeyboardOpen(v, at(844, 200, true, true)), true);
});

// #1567: Android can name a mouse, a pen or an emulator's pointer first; the
// tab bar stayed above the keyboard and the formatting toolbar floated.
test("in the app a touch screen counts behind another pointer: a field and a shorter window together", () => {
  const app = (height: number, typing: boolean, width = 412) => ({ ...at(width, height, false, typing), touchApp: true });
  const v = keyboardViewport(412, 860);
  assert.equal(softKeyboardOpen(v, app(860, false)), false);
  // A hardware keyboard: the field has the focus, the window its height.
  assert.equal(softKeyboardOpen(v, app(860, true)), false);
  // The app makes room for the keyboard.
  assert.equal(softKeyboardOpen(v, app(540, true)), true);
  assert.equal(softKeyboardOpen(v, app(860, true)), false);
  // A window made lower without typing.
  assert.equal(softKeyboardOpen(v, app(540, false)), false);
  // A rotation starts over.
  assert.equal(softKeyboardOpen(v, app(380, true, 860)), false);
});

test("the tab bar asks for any touch screen in the app only", () => {
  const bar = readFileSync("modules/app-shell/ui/mobile-tab-bar.tsx", "utf8");
  assert.match(bar, /matchMedia\("\(any-pointer: coarse\)"\)/);
  assert.match(bar, /touchApp: app && anyCoarse\.matches/);
});
