// The bar of a lasso selection stays at the selection when the page is
// zoomed: it is placed in pixels, the page and its ink grow by CSS
// (components/ink/ink-selection-bar.tsx).
import { test } from "node:test";
import assert from "node:assert/strict";
import { act, mount, resized, win } from "./helpers/react-page";
import { createElement as h } from "react";

globalThis.fetch = (async () => Response.json({})) as typeof fetch;
const { InkLayer } = await import("../components/ink/ink-layer");
const { useInkEditor } = await import("../components/ink/use-ink-editor");
const { emptyInk, withPage } = await import("../lib/ink/model");

let width = 600;
Object.defineProperty(win.HTMLElement.prototype, "clientWidth", { configurable: true, get: () => width });

test("zooming moves the selection bar along with the selection", async (t) => {
  const { host, draw, end } = mount();
  t.after(end);
  const doc = withPage(emptyInk(), "s", [{ id: "a", type: "pen", color: "#1f1f1f", width: 2, points: [200, 300, 0.5, 260, 340, 0.5] }]);
  let editor!: ReturnType<typeof useInkEditor>;
  function Sheet() {
    editor = useInkEditor(doc);
    return h(InkLayer, { page: "s", size: { width: 600, height: 800 }, editor, editing: true });
  }
  await draw(h(Sheet));
  await act(async () => editor.setTool("lasso"));
  await act(async () => editor.setSelection({ page: "s", ids: ["a"] }));
  const bar = () => host.querySelector<HTMLElement>(".ink-selection-bar")!.style;
  const left = parseFloat(bar().left),
    top = parseFloat(bar().top);
  assert.ok(left > 150 && top > 200, `at the selection: ${left}, ${top}`);
  width = 1200;
  await resized();
  assert.ok(Math.abs(parseFloat(bar().left) - left * 2) < 1);
  assert.ok(parseFloat(bar().top) > top * 1.9);
});
