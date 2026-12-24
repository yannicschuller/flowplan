// Only one floating menu at a time (modules/editor-kit/floating-menu.ts): opening one
// closes the others of the same text, never itself, never another text's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { floatingMenuOpened, onOtherFloatingMenu, type FloatingMenu } from "../modules/editor-kit/floating-menu";

test("a menu that opens closes the others of its text", () => {
  const text = new EventTarget() as Element;
  const other = new EventTarget() as Element;
  const closed: string[] = [];
  const off = (["text", "block", "slash"] as FloatingMenu[]).map((menu) => onOtherFloatingMenu(text, menu, () => closed.push(menu)));
  onOtherFloatingMenu(other, "text", () => closed.push("elsewhere"));
  floatingMenuOpened(text, "block");
  assert.deepEqual(closed.splice(0), ["text", "slash"]);
  floatingMenuOpened(text, "text");
  assert.deepEqual(closed.splice(0), ["block", "slash"]);
  for (const stop of off) stop();
  floatingMenuOpened(text, "slash");
  assert.deepEqual(closed, []);
});
