import assert from "node:assert/strict";
import { after, test } from "node:test";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
win.document.documentElement.lang = "en";
const browser = {
  window: win, document: win.document, HTMLElement: win.HTMLElement,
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
const { RowTimerButton } = await import("../modules/ui/ui/row-timer");

test("row clock refreshes immediately on activation and keeps its phase across renders", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: 1000 });
  const host = document.createElement("div");
  const root = createRoot(host);
  const ids = { pageId: "page", rowId: "row", fieldId: "field" };
  const render = (active: boolean) => act(async () => {
    root.render(h(StrictMode, null, h(RowTimerButton, {
      ...ids, title: "Task", running: active ? { ...ids, start: 1000 } : null,
      onError: assert.fail,
    })));
  });
  const clock = () => host.querySelector('[role="timer"]')?.textContent;
  try {
    await render(false);
    t.mock.timers.tick(5000);
    await render(true);
    assert.equal(clock(), "0:00:05");
    await act(async () => t.mock.timers.tick(600));
    await render(true);
    await act(async () => t.mock.timers.tick(400));
    assert.equal(clock(), "0:00:06");
    await render(false);
    assert.equal(clock(), undefined);
  } finally {
    await act(async () => root.unmount());
  }
});
