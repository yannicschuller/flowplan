// The menus of the ink and notebook toolbars are bottom sheets on phones and
// in narrow windows (components/ink/ink-sheet.tsx): opened by keyboard the
// first entry has the focus, the arrow keys go through the entries and Escape
// returns to the button – as in the floating menu (#2069).
import { test } from "node:test";
import assert from "node:assert/strict";
import { act, mount, pass, win } from "./helpers/react-page";
import { createElement as h, useState } from "react";

win.happyDOM.setViewport({ width: 390, height: 800 });
const { InkMenu } = await import("../components/ink/ink-menu");

test("a menu's sheet opened by keyboard is used by keyboard", async (t) => {
  const { host, draw, end } = mount();
  t.after(end);
  function Toolbar() {
    const [open, setOpen] = useState(false);
    const entries = ["Duplizieren", "Leeren"].map((name) => h("button", { key: name, role: "menuitem" }, name));
    return h("div", null, h("button", { onClick: () => setOpen(true) }, "Aktionen"), open && h(InkMenu, { label: "Blatt 1", close: () => setOpen(false), children: entries }));
  }
  await draw(h(Toolbar));
  const press = (key: string) => act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
  const focused = () => document.activeElement?.textContent;
  const button = host.querySelector("button")!;
  button.focus();
  await press("Enter");
  await act(async () => button.click());
  await pass(60);
  assert.ok(document.querySelector("[role=dialog] [role=menu]"), "a sheet");
  assert.equal(focused(), "Duplizieren");
  await press("ArrowDown");
  assert.equal(focused(), "Leeren");
  await press("Home");
  assert.equal(focused(), "Duplizieren");
  await press("Escape");
  await pass(60);
  assert.equal(document.querySelector("[role=dialog]"), null);
  assert.equal(focused(), "Aktionen");
});
