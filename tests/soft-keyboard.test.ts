// The tab bar's keyboard guess (#682): only a touch screen has an on-screen
// keyboard; the tallest height starts over with a new width.
import { test } from "node:test";
import assert from "node:assert/strict";
import { keyboardViewport, softKeyboardOpen } from "../lib/soft-keyboard";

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
