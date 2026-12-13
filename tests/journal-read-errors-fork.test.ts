import assert from "node:assert/strict";
import { test } from "node:test";
import { Window } from "happy-dom";

test("journal reads keep the localized fallback for an opaque rejection", async (t) => {
  const win = new Window({ url: "https://flowplan.test/" });
  win.document.documentElement.lang = "en";
  const browser = {
    window: win, document: win.document, location: win.location, navigator: win.navigator,
    Node: win.Node, Element: win.Element, HTMLElement: win.HTMLElement, HTMLInputElement: win.HTMLInputElement,
    HTMLButtonElement: win.HTMLButtonElement, MutationObserver: win.MutationObserver, ResizeObserver: win.ResizeObserver,
    getComputedStyle: win.getComputedStyle.bind(win), requestAnimationFrame: win.requestAnimationFrame.bind(win),
    cancelAnimationFrame: win.cancelAnimationFrame.bind(win), IS_REACT_ACT_ENVIRONMENT: true,
  };
  const restore = Object.entries(browser).map(([name, value]) => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    return () => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else Reflect.deleteProperty(globalThis, name);
    };
  });
  const { act, createElement } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { JournalReview } = await import("../modules/journal/ui/journal-parts");
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  t.after(async () => {
    await act(async () => root.unmount());
    for (const reset of restore) reset();
    await win.happyDOM.close();
  });
  const errors: string[] = [];
  t.mock.method(globalThis, "fetch", () => Promise.reject({ message: "private details" }));
  await act(async () => root.render(createElement(JournalReview, {
    pageId: "journal", today: "2026-03-15", onOpen() {}, onClose() {},
    onError: (message) => errors.push(message),
  })));
  assert.deepEqual(errors, ["That did not work."]);
});
