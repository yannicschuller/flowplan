import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { after, test, type TestContext } from "node:test";
import { Window } from "happy-dom";
import type { TaskTarget } from "../modules/tasks/my-task-target";

const win = new Window({ url: "https://flowplan.test/" });
win.document.documentElement.lang = "en";
const browser = {
  window: win, document: win.document, location: win.location, localStorage: win.localStorage,
  Node: win.Node, Element: win.Element, HTMLElement: win.HTMLElement, HTMLInputElement: win.HTMLInputElement,
  Event: win.Event, CustomEvent: win.CustomEvent, KeyboardEvent: win.KeyboardEvent, FocusEvent: win.FocusEvent,
  MutationObserver: win.MutationObserver, ResizeObserver: win.ResizeObserver, CSS: win.CSS,
  getComputedStyle: win.getComputedStyle.bind(win), requestAnimationFrame: win.requestAnimationFrame.bind(win),
  cancelAnimationFrame: win.cancelAnimationFrame.bind(win), IS_REACT_ACT_ENVIRONMENT: true,
};
for (const [name, value] of Object.entries(browser)) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  after(() => {
    if (previous) Object.defineProperty(globalThis, name, previous);
    else Reflect.deleteProperty(globalThis, name);
  });
}
after(() => win.happyDOM.close());
const styles = registerHooks({
  load(url, context, next) {
    return url.endsWith(".css") ? { shortCircuit: true, format: "module", source: "" } : next(url, context);
  },
});
const { act, createElement: h, useCallback, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { notifyManager } = await import("@tanstack/react-query");
const { QueryBoundary } = await import("../modules/ui/ui/query-boundary");
const { MyTasksAdd } = await import("../modules/tasks/ui/my-tasks-add");
styles.deregister();

function board(id: string, title: string) {
  const target: TaskTarget = { kind: "database", id, title, icon: "", problem: null };
  return { databases: [{ id, title, icon: "", space: "Team" }], target };
}
const shared = board("updated-board", "Renamed destination");

async function press(input: Element | null, key: string) {
  assert.ok(input instanceof HTMLInputElement, key);
  await act(async () => input.focus());
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  await act(async () => { input.dispatchEvent(event); });
  assert.ok(event.defaultPrevented, key);
}

function picker(id: string) {
  const writes: TaskTarget[] = [];
  const errors: string[] = [];
  const onError = (message: string) => errors.push(message);
  const uid = (name: string) => `${id}-${name}`;
  function Widget({ workspaceId }: { workspaceId: string }) {
    const [target, setTarget] = useState<TaskTarget>({ kind: "page" });
    const onTarget = useCallback((next: TaskTarget) => {
      writes.push(next);
      setTarget(next);
    }, []);
    return h("section", { id }, h(MyTasksAdd, {
      workspaceId, compact: true, personal: { pageId: "notes", canAdd: true, target }, entries: [],
      uid, onTarget, onError, onShow() {}, async onAdded() {},
    }));
  }
  const panel = () => document.querySelector(`#${id} .my-tasks-target-panel`);
  const chip = () => document.querySelector(`#${id} .my-tasks-target > button span`)?.textContent;
  async function open() {
    assert.equal(chip(), "Tasks");
    await press(document.querySelector(`#${id} .my-tasks-add input[type=text]`), "Tab");
    assert.ok(panel());
  }
  async function close() {
    await press(document.querySelector(`#${id} .my-tasks-target-panel input[type=search]`), "Escape");
    assert.equal(panel(), null);
  }
  function selected({ target }: ReturnType<typeof board>) {
    const dialog = panel();
    assert.ok(dialog);
    const checked = [...dialog.querySelectorAll<HTMLInputElement>("input[type=radio]")].filter((radio) => radio.checked);
    assert.deepEqual(checked.map((radio) => radio.id), [uid(`my-tasks-target-database:${target.id}`)]);
    assert.equal(chip(), target.title);
    assert.deepEqual(writes, [target]);
    assert.deepEqual(errors, []);
  }
  return { Widget, open, close, panel, chip, writes, errors, selected };
}

async function mount(t: TestContext) {
  const first = picker("first");
  const second = picker("second");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  const reads: { url: string; method: string; signal: RequestInit["signal"]; resolve: (response: Response) => void }[] = [];
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    const { promise, resolve } = Promise.withResolvers<Response>();
    reads.push({ url, method: init.method ?? "GET", signal: init.signal, resolve });
    return promise;
  });
  const render = (workspaceId: string) => act(async () => root.render(h(QueryBoundary, {
    accountId: "member",
    children: [h(first.Widget, { key: "first", workspaceId }), h(second.Widget, { key: "second", workspaceId: "team" })],
  })));
  await render("team");
  await first.open();
  assert.equal(reads.length, 1);
  await second.open();
  assert.ok(first.panel());
  assert.deepEqual(reads.map((read) => read.url), ["/api/tasks/targets?workspace=team"]);

  async function answer(index: number, response: Response) {
    const read = reads[index];
    assert.equal(read.method, "GET");
    assert.equal(read.signal?.aborted, false);
    await act(async () => read.resolve(response));
    await act(async () => new Promise<void>((resolve) => notifyManager.schedule(resolve)));
  }
  return { first, second, render, reads, answer };
}

test("closing the initiating picker leaves the shared destination selected only in the open widget", async (t) => {
  const { first, second, reads, answer } = await mount(t);
  await first.close();
  assert.ok(second.panel());
  await answer(0, Response.json(shared));
  second.selected(shared);
  assert.equal(first.panel(), null);
  assert.equal(first.chip(), "Tasks");
  assert.deepEqual(first.writes, []);
  assert.deepEqual(first.errors, []);
  assert.equal(reads.length, 1);
});

test("one destination read updates both open widgets", async (t) => {
  const { first, second, reads, answer } = await mount(t);
  await answer(0, Response.json(shared));
  first.selected(shared);
  second.selected(shared);
  assert.equal(reads.length, 1);
});

test("a late shared read updates only the widget still in that workspace", async (t) => {
  const { first, second, render, reads, answer } = await mount(t);
  await render("other");
  assert.deepEqual(reads.map((read) => read.url), ["/api/tasks/targets?workspace=team", "/api/tasks/targets?workspace=other"]);
  const current = board("other-board", "Other workspace");
  await answer(1, Response.json(current));
  first.selected(current);
  assert.deepEqual(second.writes, []);
  await answer(0, Response.json(shared));
  first.selected(current);
  second.selected(shared);
  assert.equal(reads.length, 2);
});

test("a shared destination error reaches the remaining picker and offers retry", async (t) => {
  const { first, second, reads, answer } = await mount(t);
  await first.close();
  await answer(0, Response.json({ error: "Read failed" }, { status: 409 }));
  assert.equal(second.panel()?.querySelector("fieldset button")?.textContent, "Retry");
  assert.deepEqual(second.errors, ["Read failed"]);
  assert.deepEqual(first.errors, []);
  assert.deepEqual(first.writes, []);
  assert.deepEqual(second.writes, []);
  assert.equal(reads.length, 1);
});
