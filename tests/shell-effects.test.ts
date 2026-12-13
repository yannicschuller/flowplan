import assert from "node:assert/strict";
import { after, test, type TestContext } from "node:test";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
win.document.documentElement.lang = "en";
const browser = {
  window: win, document: win.document, HTMLElement: win.HTMLElement,
  location: win.location, history: win.history, localStorage: win.localStorage, CustomEvent: win.CustomEvent, MutationObserver: win.MutationObserver, Element: win.Element,
  requestAnimationFrame: win.requestAnimationFrame.bind(win), cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
  IS_REACT_ACT_ENVIRONMENT: true,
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

const { act, createElement: h, StrictMode } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useFrameTabs } = await import("../modules/app-shell/ui/frame-tabs");
const { DocumentTitle } = await import("../modules/app-shell/ui/document-title");

function shell(t: TestContext) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  return (child: React.ReactElement | null) => act(async () => root.render(h(StrictMode, null, child)));
}

test("frame capture and shortcuts follow enablement and the latest tab callback", async (t) => {
  const render = shell(t);
  const calls: number[] = [];
  function Tabs({ enabled, version }: { enabled: boolean; version: number }) {
    useFrameTabs({ enabled, wide: true, userId: "user", workspaceId: "space", valid: () => true, onNewTab: () => calls.push(version) });
    return h("a", { href: "#home" });
  }
  const middle = () => document.querySelector("a")?.dispatchEvent(new window.MouseEvent("mousedown", { button: 1, cancelable: true }));
  const shortcut = () => window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "t", code: "KeyT", altKey: true, cancelable: true }));
  await render(h(Tabs, { enabled: false, version: 0 }));
  assert.equal(middle(), true);
  await render(h(Tabs, { enabled: true, version: 1 }));
  assert.equal(middle(), false);
  assert.equal(shortcut(), false);
  await render(h(Tabs, { enabled: true, version: 2 }));
  assert.equal(shortcut(), false);
  await render(h(Tabs, { enabled: false, version: 3 }));
  assert.equal(middle(), true);
  assert.equal(shortcut(), true);
  await render(h(Tabs, { enabled: true, version: 4 }));
  await render(null);
  assert.equal(shortcut(), true);
  assert.deepEqual(calls, [1, 2]);
});

test("title restoration survives Strict Mode and title changes", async (t) => {
  const render = shell(t);
  document.title = "Original";
  await render(h(DocumentTitle, { title: "First" }));
  assert.equal(document.title, "First");
  await render(h(DocumentTitle, { title: null }));
  assert.equal(document.title, "Original");
  await render(h(DocumentTitle, { title: "Second" }));
  await render(null);
  assert.equal(document.title, "Original");
});

test("soft keyboard shares one resize listener until the last consumer leaves", async (t) => {
  const { useSoftKeyboard } = await import("../modules/app-shell/ui/mobile-tab-bar");
  const render = shell(t);
  const frames = t.mock.method(globalThis, "requestAnimationFrame");
  function Keyboard() {
    useSoftKeyboard();
    return null;
  }
  const resize = () => {
    frames.mock.resetCalls();
    window.dispatchEvent(new window.Event("resize"));
    return frames.mock.callCount();
  };
  await render(h("div", null, h(Keyboard), h(Keyboard)));
  assert.equal(resize(), 1);
  await render(h("div", null, h(Keyboard)));
  assert.equal(resize(), 1);
  await render(null);
  assert.equal(resize(), 0);
});
