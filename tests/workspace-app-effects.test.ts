import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { Window } from "happy-dom";
import { act, createElement, StrictMode } from "react";
import { createRoot } from "react-dom/client";

const css = registerHooks({
  load(url, context, next) {
    return url.endsWith(".css") ? { shortCircuit: true, format: "module", source: "" } : next(url, context);
  },
});
const { usePageDragEnd } = await import("../modules/app-shell/ui/frames/use-page-drag-end");
css.deregister();

test("page drag recovery captures Escape, dragend and released buttons but lets children consume drops", async (t) => {
  const win = new Window({ url: "https://flowplan.test/" });
  for (const [name, value] of Object.entries({ window: win, document: win.document, IS_REACT_ACT_ENVIRONMENT: true })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const calls: string[] = [];
  function Probe({ active, label }: { active: boolean; label: string }) {
    usePageDragEnd(active, () => calls.push(label));
    return null;
  }
  const render = (active: boolean, label: string) =>
    act(async () => root.render(createElement(StrictMode, null, createElement(Probe, { active, label }))));
  const child = document.body.appendChild(document.createElement("button"));
  for (const type of ["keydown", "dragend", "mousemove", "drop"]) child.addEventListener(type, (event) => event.stopPropagation());
  const key = (key: string) => child.dispatchEvent(new window.KeyboardEvent("keydown", { bubbles: true, key }));
  const move = (buttons: number) => child.dispatchEvent(new window.MouseEvent("mousemove", { bubbles: true, buttons }));
  try {
    await render(false, "idle");
    key("Escape");
    await render(true, "first");
    key("Enter");
    move(1);
    child.dispatchEvent(new window.Event("drop", { bubbles: true }));
    assert.deepEqual(calls, []);
    key("Escape");
    await render(true, "current");
    move(0);
    child.dispatchEvent(new window.Event("dragend", { bubbles: true }));
    document.dispatchEvent(new window.Event("drop"));
    await render(false, "ended");
    key("Escape");
    move(0);
    await render(true, "last");
    await act(async () => root.unmount());
    key("Escape");
    document.dispatchEvent(new window.Event("drop"));
    assert.deepEqual(calls, ["first", "current", "current", "current"]);
  } finally {
    await win.happyDOM.close();
  }
});
