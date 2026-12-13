import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";
import { act, createElement } from "react";
import { emptyGraph, workflowNodeSchema, type WorkflowNode } from "../modules/workflows/graph";

test("editing a workflow checklist keeps unfinished entries in the draft", async (t) => {
  const win = new Window();
  const globals = {
    window: win, document: win.document, MutationObserver: win.MutationObserver,
    HTMLElement: win.HTMLElement, HTMLSelectElement: win.HTMLSelectElement, HTMLOptGroupElement: win.HTMLOptGroupElement,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const [name, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  t.after(() => win.happyDOM.close());
  const { createRoot } = await import("react-dom/client");
  const { ConfigForm } = await import("../modules/workflows/ui/config-form");
  const node = workflowNodeSchema.parse({
    id: "n_first1", label: "Mention", type: "trigger.mention",
    config: { who: "people", people: ["member", null, "other"] },
  });
  const ws = { pages: [], spaces: [], fields: new Map(), members: [{ id: "member", name: "Member" }] };
  const picker = { graph: { ...emptyGraph(), nodes: [node] }, nodeId: node.id, ws, values: new Map() };
  const changes: WorkflowNode["config"][] = [];
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  try {
    await act(async () => root.render(createElement(ConfigForm, {
      ctx: { node, ws, databases: new Map(), picker, triggerDatabase: null, disabled: false },
      onChange: (config) => changes.push(config),
    })));
    const checkbox = document.querySelector<HTMLInputElement>('input[type="checkbox"]');
    assert.ok(checkbox?.checked);
    await act(async () => checkbox.click());
    assert.deepEqual(changes, [{ who: "people", people: [null, "other"] }]);
  } finally {
    await act(async () => root.unmount());
  }
});
