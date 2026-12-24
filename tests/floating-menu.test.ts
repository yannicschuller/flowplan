// Only one floating menu at a time (modules/editor-kit/floating-menu.ts): opening one
// closes the others of the same text, never itself, never another text's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { floatingMenuOpened, onOtherFloatingMenu, type FloatingMenu } from "../modules/editor-kit/floating-menu";
import { installDom } from "./helpers/dom-window";

test("a menu that opens closes the others of its text", (t) => {
  installDom(t, ["CustomEvent"]);
  const text = document.createElement("div");
  const other = document.createElement("div");
  const menus: FloatingMenu[] = ["text", "block", "slash"];
  const closed: string[] = [];
  const off = menus.map((menu) => onOtherFloatingMenu(text, menu, () => closed.push(menu)));
  onOtherFloatingMenu(other, "text", () => closed.push("elsewhere"));
  floatingMenuOpened(text, "block");
  assert.deepEqual(closed.splice(0), ["text", "slash"]);
  floatingMenuOpened(text, "text");
  assert.deepEqual(closed.splice(0), ["block", "slash"]);
  for (const stop of off) stop();
  floatingMenuOpened(text, "slash");
  assert.deepEqual(closed, []);
});
