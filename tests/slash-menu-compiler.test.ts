import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import { transformSync } from "oxc-transform-react";

test("compiled slash menu follows a moving caret on scroll at the same viewport width", async (t) => {
  const win = new Window({ url: "https://flowplan.test/" });
  win.document.documentElement.lang = "en";
  const browser = {
    window: win, document: win.document, Node: win.Node, HTMLElement: win.HTMLElement,
    getComputedStyle: win.getComputedStyle.bind(win), IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [key, value] of Object.entries(browser)) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  const file = new URL("../modules/editor-kit/ui/slash-menu.tsx", import.meta.url);
  const result = transformSync(fileURLToPath(file), readFileSync(file, "utf8"), {
    jsx: { runtime: "automatic" }, reactCompiler: {},
  });
  assert.match(result.code, /react\/compiler-runtime/);
  let compiled = false;
  const loader = registerHooks({
    load(url, context, next) {
      if (url !== file.href) return next(url, context);
      compiled = true;
      return { shortCircuit: true, format: "module", source: result.code };
    },
  });
  t.after(() => loader.deregister());
  const { act, createElement } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { SlashMenu }: typeof import("../modules/editor-kit/ui/slash-menu") = await import(file.href);
  const root = createRoot(document.createElement("div"));
  t.after(async () => {
    await act(async () => root.unmount());
    await win.happyDOM.close();
  });
  assert.ok(compiled);
  let caret = { left: 80, top: 40, bottom: 60 };
  const menu = createElement(SlashMenu, {
    sections: [], active: 0, anchor: caret, measureAnchor: () => caret,
    onPick() {}, onHover() {}, onClose() {},
  });
  await act(async () => root.render(menu));
  const el = document.querySelector<HTMLElement>(".slash-menu");
  assert.ok(el);
  assert.equal(el.style.left, "80px");
  caret = { left: 140, top: 110, bottom: 130 };
  await act(async () => { win.dispatchEvent(new win.Event("scroll")); });
  assert.equal(el.style.left, "140px");
});
