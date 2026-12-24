import { Window } from "happy-dom";
import type { TestContext } from "node:test";

const DOM_GLOBALS = ["window", "document", "Node", "HTMLElement", "Element", "getComputedStyle", "MutationObserver", "DOMParser", "KeyboardEvent"] as const;
// Further classes a test's code needs as globals.
type ExtraDomGlobal = "Event" | "HTMLImageElement" | "CustomEvent" | "DOMRect";

export function installDom(t: TestContext, extra: readonly ExtraDomGlobal[] = []) {
  const win = new Window({ url: "https://flowplan.test/" });
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const key of [...DOM_GLOBALS, ...extra]) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    const value = key === "window" ? win : key === "getComputedStyle" ? win.getComputedStyle.bind(win) : win[key];
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  t.after(async () => {
    try {
      await win.happyDOM.close();
    } finally {
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    }
  });
}
