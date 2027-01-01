// Keys on a button, menu or dialog inside the whiteboard (lib/surface-keys.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { controlTakesKey } from "../lib/surface-keys";

const key = (key: string, mod = false) => ({ key, ctrlKey: mod, metaKey: false });
const takes = (keys: string[], control: { role: string | null; clicked: boolean }) => keys.filter((k) => controlTakesKey(key(k), control));
const all = [" ", "Enter", "Tab", "ArrowUp", "Delete", "n", "Escape"];

test("a control reached by Tab has every key but Escape and the shortcuts", () => {
  assert.deepEqual(takes(all, { role: null, clicked: false }), [" ", "Enter", "Tab", "ArrowUp", "Delete", "n"]);
  assert.equal(controlTakesKey(key("z", true), { role: null, clicked: false }), false);
  assert.equal(controlTakesKey(key("ArrowUp", true), { role: null, clicked: false }), false);
  // What is selected is not deleted from a button, nor a slider's step taken.
  assert.equal(controlTakesKey(key("Backspace", true), { role: null, clicked: false }), true);
  assert.equal(controlTakesKey(key("ArrowUp", true), { role: "slider", clicked: false }), true);
});

test("after a click on a button the board keeps its letters, arrows and Delete", () => {
  assert.deepEqual(takes(all, { role: null, clicked: true }), [" ", "Enter", "Tab"]);
  // Space held after choosing a tool pans, in a menu or dialog it presses.
  assert.equal(controlTakesKey(key(" "), { role: null, clicked: true, pans: true }), false);
  // Arrow keys belong to a menu, a tab or a slider all the same.
  for (const role of ["menuitemradio", "tab", "slider"]) assert.deepEqual(takes(all, { role, clicked: true }), [" ", "Enter", "Tab", "ArrowUp"]);
});
