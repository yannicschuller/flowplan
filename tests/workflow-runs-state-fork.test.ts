import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";
import { act, createElement } from "react";
import type { WorkflowGraph } from "../modules/workflows/graph";

test("editing a second category preserves the first assignee when the category is named __proto__", async (t) => {
  const win = new Window({ url: "https://flowplan.test/" });
  win.document.documentElement.lang = "en";
  const globals = {
    window: win, document: win.document, location: win.location, localStorage: win.localStorage,
    HTMLElement: win.HTMLElement, HTMLButtonElement: win.HTMLButtonElement, HTMLInputElement: win.HTMLInputElement,
    HTMLSelectElement: win.HTMLSelectElement, HTMLOptGroupElement: win.HTMLOptGroupElement,
    Element: win.Element, Node: win.Node, NodeFilter: win.NodeFilter, ShadowRoot: win.ShadowRoot,
    Event: win.Event, CustomEvent: win.CustomEvent, MutationObserver: win.MutationObserver, ResizeObserver: win.ResizeObserver,
    getComputedStyle: win.getComputedStyle.bind(win), requestAnimationFrame: win.requestAnimationFrame.bind(win),
    cancelAnimationFrame: win.cancelAnimationFrame.bind(win), IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  t.after(() => win.happyDOM.close());
  const { createRoot } = await import("react-dom/client");
  const { StartScreen } = await import("../modules/workflows/ui/start");
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const drafts: WorkflowGraph[] = [];
  const members = [{ id: "one", name: "One" }, { id: "two", name: "Two" }];
  const pages = [{ id: "tickets", kind: "database", title: "Tickets", space_id: "space", parent_id: null }];
  const fields = [{ id: "category", name: "Category", type: "select", options: ["__proto__", "Bug"] }];
  t.mock.method(globalThis, "fetch", async () => Response.json({ database: { fields } }));
  const choose = async (index: number, value: string) => {
    const select = document.querySelectorAll("select")[index];
    await act(async () => {
      select.value = value;
      select.dispatchEvent(new window.Event("change", { bubbles: true }));
    });
  };
  try {
    await act(async () => root.render(createElement(StartScreen, {
      pageId: "page", timeZone: "UTC", ws: { members, pages, spaces: [{ id: "space", name: "Space" }], fields: new Map() },
      onBlank: assert.fail, onAi: assert.fail, onError: (error) => { throw error; }, onApply: (graph) => drafts.push(graph),
    })));
    await act(async () => document.querySelector<HTMLButtonElement>('[data-template="form-triage"]')!.click());
    await choose(0, "tickets");
    await choose(1, "category");
    await choose(3, "one");
    await choose(4, "two");
    await choose(5, "two");
    await act(async () => document.querySelector<HTMLButtonElement>(".modal-actions .primary")!.click());
    assert.equal(drafts.length, 1);
    const notices = drafts[0].nodes.filter((node) => node.id.startsWith("n_notify"));
    assert.deepEqual(notices.map((node) => node.config.to), [["one"], ["two"]]);
  } finally {
    await act(async () => root.unmount());
  }
});
