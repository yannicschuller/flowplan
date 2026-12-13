import assert from "node:assert/strict";
import { after, test, type TestContext } from "node:test";
import { Window } from "happy-dom";

const win = new Window();
const browser = { window: win, document: win.document, IS_REACT_ACT_ENVIRONMENT: true };
for (const [name, value] of Object.entries(browser)) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  after(() => {
    if (previous) Object.defineProperty(globalThis, name, previous);
    else Reflect.deleteProperty(globalThis, name);
  });
}
after(() => win.happyDOM.close());

const { act, createElement, StrictMode } = await import("react");
const { flushSync } = await import("react-dom");
const { createRoot } = await import("react-dom/client");
const { Collapse } = await import("../modules/ui/ui/motion");

function mount(t: TestContext) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
    delete document.documentElement.dataset.motion;
  });
  function render(open: boolean, children: string) {
    const props = { open, children };
    flushSync(() => root.render(createElement(StrictMode, null, createElement(Collapse, props))));
  }
  function panel() {
    const el = host.querySelector("div");
    assert.ok(el);
    return el;
  }
  function animation() {
    const running = panel().getAnimations().filter((item) => item.playState === "running");
    assert.equal(running.length, 1);
    return running[0];
  }
  return { host, render, panel, animation };
}

test("Collapse cancels superseded animations and ignores their queued completions", async (t) => {
  const { host, render, panel, animation } = mount(t);
  await act(async () => {
    render(false, "");
    render(true, "first");
    animation().finish();
    render(false, "");
  });
  assert.equal(panel().style.overflow, "clip");
  assert.equal(host.textContent, "first");
  const closing = animation();
  await act(async () => render(true, "second"));
  assert.equal(closing.playState, "idle");
  assert.equal(host.textContent, "second");
  const opening = animation();
  await act(async () => render(false, ""));
  assert.equal(opening.playState, "idle");
  assert.equal(panel().style.overflow, "clip");
  await act(async () => {
    animation().finish();
    render(true, "third");
    render(false, "");
  });
  assert.equal(host.textContent, "third");
  await act(async () => animation().finish());
  assert.equal(host.childElementCount, 0);
});

test("Collapse releases clipping on finish, cancellation and reopening with motion off", async (t) => {
  const { host, render, panel, animation } = mount(t);
  await act(async () => render(true, "initial"));
  assert.equal(panel().getAnimations().length, 0);
  await act(async () => render(false, ""));
  document.documentElement.dataset.motion = "off";
  await act(async () => render(true, "reopened"));
  assert.equal(panel().style.overflow, "");
  assert.equal(panel().getAnimations().length, 0);
  await act(async () => render(false, ""));
  assert.equal(host.childElementCount, 0);
  delete document.documentElement.dataset.motion;
  await act(async () => render(true, "open"));
  await act(async () => animation().finish());
  assert.equal(panel().style.overflow, "");
  await act(async () => render(false, ""));
  await act(async () => animation().cancel());
  assert.equal(host.childElementCount, 0);
  await act(async () => render(true, "again"));
  await act(async () => animation().cancel());
  assert.equal(panel().style.overflow, "");
  assert.equal(host.textContent, "again");
});
