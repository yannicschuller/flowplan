// #917: a long press on Android (reported as a right click) is left to the
// browser's selection; the text menu follows once the selection settled,
// below the handles or above the system's selection bar
// (lib/text-menu-pref.ts longPressContext, lib/text-menu-placement.ts
// touchMenuTop).
import { test } from "node:test";
import assert from "node:assert/strict";
import { longPressContext, TOUCH_SETTLE_MS } from "../lib/text-menu-pref";
import { TOUCH_HANDLE_ROOM, TOUCH_SYSTEM_BAR_ROOM, touchMenuTop } from "../lib/text-menu-placement";

test("a context menu event is a long press for a finger or pen, a right click for a mouse", () => {
  assert.equal(longPressContext("touch", "mouse"), true);
  assert.equal(longPressContext("pen", "mouse"), true);
  assert.equal(longPressContext("mouse", "touch"), false);
  // No pointerType on the event (older browsers): the latest press decides.
  assert.equal(longPressContext(undefined, "touch"), true);
  assert.equal(longPressContext("", "pen"), true);
  assert.equal(longPressContext(undefined, "mouse"), false);
  assert.equal(longPressContext(null, "keyboard"), false);
  assert.ok(TOUCH_SETTLE_MS >= 300 && TOUCH_SETTLE_MS <= 500);
});

test("after a touch selection the menu goes below the handles, else above the system's bar, never over the text", () => {
  const selection = { top: 300, bottom: 320 };
  // Room below: below the handles.
  assert.equal(touchMenuTop({ selection, height: 200, minTop: 50, maxBottom: 800 }), 320 + TOUCH_HANDLE_ROOM);
  // No room below (the keyboard): above, clear of the system's bar.
  assert.equal(touchMenuTop({ selection, height: 200, minTop: 0, maxBottom: 500 }), 300 - TOUCH_SYSTEM_BAR_ROOM - 200);
  // Room for neither: as far down as fits, within the visible area.
  const squeezed = touchMenuTop({ selection, height: 300, minTop: 100, maxBottom: 520 });
  assert.equal(squeezed, 220);
  assert.equal(touchMenuTop({ selection, height: 600, minTop: 100, maxBottom: 520 }), 100);
  // Whatever fits: the menu does not cover the selected text when it can.
  for (const maxBottom of [500, 600, 700, 900]) {
    const top = touchMenuTop({ selection, height: 150, minTop: 0, maxBottom });
    assert.ok(top >= selection.bottom || top + 150 <= selection.top, `maxBottom ${maxBottom}: ${top}`);
  }
});
