// The menus of the ink and notebook toolbars are bottom sheets on phones and
// in narrow windows (components/ink/ink-sheet.tsx): opened by keyboard the
// first entry has the focus, the arrow keys go through the entries and Escape
// returns to the button – as in the floating menu (#2069). The panel of a tool
// is such a sheet as well, with the tool's name as its title (#2099).
import { test } from "node:test";
import assert from "node:assert/strict";
import { act, mount, pass, win } from "./helpers/react-page";
import { createElement as h, useState } from "react";

win.happyDOM.setViewport({ width: 390, height: 800 });
const { InkMenu } = await import("../components/ink/ink-menu");
const { InkToolbar } = await import("../components/ink/ink-toolbar");
const { useInkEditor } = await import("../components/ink/use-ink-editor");
const { emptyInk } = await import("../lib/ink/model");
const { topmost } = await import("../lib/back-layers");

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

test("a tool's panel is a sheet on phones and floats under its button elsewhere", async (t) => {
  const { host, draw, end } = mount();
  t.after(end);
  t.after(() => win.happyDOM.setViewport({ width: 390, height: 800 }));
  const ink = emptyInk();
  function Bar() {
    return h(InkToolbar, { editor: useInkEditor(ink) });
  }
  await draw(h(Bar));
  const press = async (button: Element | null | undefined) => {
    await act(async () => {
      (button as HTMLElement).focus();
      (button as HTMLElement).click();
    });
    await pass(60);
  };
  const escape = async () => {
    await act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    await pass(60);
  };
  const sheet = () => document.querySelector(".ink-sheet[role=dialog]");
  const title = () => sheet()?.querySelector("h2")?.textContent;
  const named = (name: string) => [...document.querySelectorAll(".ink-sheet button")].find((el) => (el.getAttribute("aria-label") || el.textContent) === name);
  const pen = host.querySelector("[role=radio][aria-label=Stift]");

  await press(pen);
  assert.equal(title(), "Stift");
  assert.equal(host.querySelector(".ink-panel"), null, "nothing floats in the toolbar");
  assert.ok(sheet()!.querySelector(".ink-panel input[type=range]"), "the line width");
  // The colour picker is inside; Escape and back close it before the sheet.
  for (const back of [escape, () => act(async () => void (topmost() as { close: () => void }).close())]) {
    await press(named("Eigene Farbe …"));
    assert.ok(sheet()!.querySelector(".ink-panel-flyout.is-inline"));
    await back();
    assert.equal(sheet()!.querySelector(".ink-panel-flyout"), null);
    assert.equal(title(), "Stift");
  }
  // The favourites: editing them, and one of another tool – the same sheet.
  await press(named("Lieblingsstifte bearbeiten"));
  assert.equal(title(), "Lieblingsstifte");
  await press(named("Fertig"));
  const before = sheet();
  await press([...sheet()!.querySelectorAll(".ink-preset")].find((el) => el.getAttribute("aria-label")!.includes("Textmarker")));
  assert.equal(title(), "Textmarker");
  assert.equal(sheet(), before);
  await escape();
  assert.equal(sheet(), null);

  // The gear: the tool in hand; for a tool without settings its own.
  const gear = host.querySelector("[aria-label=Stifteinstellungen]");
  await press(gear);
  assert.equal(title(), "Textmarker");
  await press(named("Schließen"));
  assert.equal(sheet(), null);
  assert.equal(document.activeElement, gear);
  await press(host.querySelector("[role=radio][aria-label=Lasso]"));
  await press(gear);
  assert.equal(title(), "Stifteinstellungen");
  await escape();

  win.happyDOM.setViewport({ width: 1000, height: 800 });
  await pass(60);
  await press(pen);
  await press(pen);
  assert.equal(sheet(), null);
  assert.ok(host.querySelector(".ink-menu-anchor > .ink-panel[role=dialog][aria-label=Stift]"), "under its button");
  await escape();
  assert.equal(host.querySelector(".ink-panel"), null);
});
