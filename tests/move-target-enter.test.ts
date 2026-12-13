import assert from "node:assert/strict";
import { after, test, type TestContext } from "node:test";
import { Window } from "happy-dom";
import type { MoveTarget } from "../modules/database-model/move-targets";

const win = new Window({ url: "https://flowplan.test/" });
win.document.documentElement.lang = "en";
after(() => win.happyDOM.close());
for (const [name, value] of Object.entries({
  IS_REACT_ACT_ENVIRONMENT: true,
  window: win,
  document: win.document,
  HTMLInputElement: win.HTMLInputElement,
  Event: win.Event,
  KeyboardEvent: win.KeyboardEvent,
})) {
  const original = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  after(() => {
    if (original) Object.defineProperty(globalThis, name, original);
    else Reflect.deleteProperty(globalThis, name);
  });
}

const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { flushSync } = await import("react-dom");
const { MoveTargetPicker } = await import("../modules/database-model/ui/move-target-picker");

const projects: MoveTarget = { value: "page:p", label: "Projekte", kind: "page", level: 1, path: ["Team"] };
const finance: MoveTarget = { ...projects, value: "page:f", label: "Finanzen" };
const archive: MoveTarget = { ...projects, value: "page:a", label: "Archiv" };
const options = [finance, projects, archive];

function mount(t: TestContext) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  const changes: string[] = [];
  const confirms: string[] = [];
  const render = (targets: MoveTarget[], disabled = false) => flushSync(() => {
    root.render(createElement(MoveTargetPicker, {
      options: targets, disabled, value: finance.value, workspaceId: "w",
      onChange: (value) => changes.push(value),
      onConfirm: (value) => confirms.push(value),
    }));
  });
  render(options);
  const input = host.querySelector("input");
  assert.ok(input);
  const fill = (query: string) => flushSync(() => {
    Reflect.set(HTMLInputElement.prototype, "value", query, input);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const key = (name: string, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init });
    flushSync(() => input.dispatchEvent(event));
    return event;
  };
  return { host, input, changes, confirms, render, fill, key };
}

function pickerTest(name: string, run: (picker: ReturnType<typeof mount>) => void) {
  test(name, async (t) => {
    await act(async () => run(mount(t)));
  });
}

pickerTest("Enter immediately after filling the search confirms the visible match", ({ host, input, fill, key, changes, confirms }) => {
  fill("Projekte");
  const match = host.querySelector('[role="option"]');
  assert.ok(match);
  assert.equal(match.querySelector(".move-target-label")?.textContent, projects.label);
  const active = input.getAttribute("aria-activedescendant");
  assert.ok(key("Enter").defaultPrevented);
  assert.deepEqual(changes, [projects.value]);
  assert.deepEqual(confirms, changes);
  assert.equal(active, match.id);
});

pickerTest("a new search discards the previous tree highlight before Enter", ({ fill, key, confirms }) => {
  key("ArrowDown");
  key("ArrowDown");
  fill("Team");
  key("Enter");
  assert.deepEqual(confirms, [finance.value]);
});

pickerTest("a manual highlight follows its destination through reorder and cannot confirm a disabled replacement", ({ render, key, confirms, changes }) => {
  key("ArrowDown");
  key("ArrowDown");
  render([projects, archive, finance]);
  key("Enter");
  render([{ ...projects, disabled: true }, archive, finance]);
  key("Enter");
  render([finance, archive]);
  key("Enter");
  assert.deepEqual(confirms, [projects.value]);
  assert.deepEqual(changes, confirms);
});

pickerTest("Enter skips empty searches, missing matches and disabled pickers", ({ render, key, fill, host, changes, confirms }) => {
  key("Enter");
  fill("missing");
  key("Enter");
  fill("Projekte");
  render([{ ...projects, disabled: true }]);
  key("Enter");
  render(options, true);
  key("Enter");
  const row = host.querySelector<HTMLElement>('[role="option"]');
  assert.ok(row);
  row.click();
  assert.deepEqual(changes, []);
  assert.deepEqual(confirms, []);
});

pickerTest("IME keys leave the highlight alone until a normal Enter", ({ fill, key, confirms }) => {
  fill("Team");
  assert.equal(key("ArrowDown", { isComposing: true }).defaultPrevented, false);
  assert.equal(key("Enter", { isComposing: true }).defaultPrevented, false);
  assert.equal(key("Enter", { keyCode: 229 }).defaultPrevented, false);
  assert.deepEqual(confirms, []);
  key("Enter");
  assert.deepEqual(confirms, [finance.value]);
});

pickerTest("options arriving during search, manual selection and clearing the query", ({ host, render, input, fill, key, changes, confirms }) => {
  render([]);
  fill("Team");
  key("Enter");
  render(options);
  key("Enter");
  key("End", { ctrlKey: true });
  key("Enter");
  key("Home", { ctrlKey: true });
  key("ArrowDown");
  key("Enter");
  key("Escape");
  assert.equal(input.getAttribute("aria-activedescendant"), null);
  key("Enter");
  assert.deepEqual(confirms, [finance.value, archive.value, projects.value]);
  const row = host.querySelector<HTMLElement>('[role="option"]');
  assert.ok(row);
  flushSync(() => row.click());
  const chosen = [...confirms, finance.value];
  assert.deepEqual(changes, chosen);
  key("Enter");
  assert.deepEqual(confirms, chosen);
  assert.deepEqual(changes, [...chosen, finance.value]);
});
