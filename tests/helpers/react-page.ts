// React components in a page without a browser (happy-dom), for tests of what
// a component does over time: its effects run, new props and answers arrive.
// Import this before the components (they are imported with `await import`).
import { after } from "node:test";
import { registerHooks } from "node:module";
import { Window } from "happy-dom";
import type { ReactNode } from "react";

registerHooks({
  resolve: (name, context, next) => (name === "next/dynamic" ? { url: new URL("./next-dynamic.ts", import.meta.url).href, shortCircuit: true } : next(name, context)),
  load: (url, context, next) => (/\.css(\?|$)/.test(url) ? { format: "module", source: "export default {}", shortCircuit: true } : next(url, context)),
});
export const win = new Window({ url: "https://flowplan.test/" });
const g = globalThis as Record<string, unknown>;
for (const key of ["document", "location", "localStorage", "sessionStorage", "HTMLElement", "HTMLInputElement", "HTMLTextAreaElement", "HTMLButtonElement", "SVGElement", "Element", "Node", "NodeFilter", "Event", "CustomEvent", "MouseEvent", "KeyboardEvent", "FocusEvent", "MutationObserver", "DOMParser"])
  g[key] = (win as unknown as Record<string, unknown>)[key];

// Sizes do not change by themselves here: a test says so with resized().
const watching = new Set<() => void>();
export const resized = () => act(async () => watching.forEach((told) => told()));
Object.assign(g, {
  window: win,
  EventTarget: win.EventTarget,
  getComputedStyle: win.getComputedStyle.bind(win),
  matchMedia: win.matchMedia.bind(win),
  requestAnimationFrame: (fn: (time: number) => void) => setTimeout(() => fn(performance.now()), 0),
  cancelAnimationFrame: (handle: number) => clearTimeout(handle),
  ResizeObserver: class {
    constructor(private told: () => void) {}
    observe() {
      watching.add(this.told);
    }
    unobserve() {}
    disconnect() {
      watching.delete(this.told);
    }
  },
  // Everything in the page is in view.
  IntersectionObserver: class {
    constructor(private told: (entries: { isIntersecting: boolean }[]) => void) {}
    observe(node: Node) {
      setTimeout(() => this.told([{ isIntersecting: node.isConnected }]), 0);
    }
    unobserve() {}
    disconnect() {}
  },
  IS_REACT_ACT_ENVIRONMENT: true,
});
after(() => win.happyDOM.close());

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
export { act };
// Lets timers, answers and what they draw happen, step by step: what one
// step sets is drawn (and its effects run) before the next.
export async function pass(ms = 20) {
  for (const until = Date.now() + ms; Date.now() < until; ) await act(async () => void (await new Promise((done) => setTimeout(done, 20))));
}
// Waits until `check` no longer throws (a slow machine takes longer).
export async function until(check: () => void, ms = 10_000) {
  for (const end = Date.now() + ms; ; ) {
    await pass();
    try {
      return check();
    } catch (error) {
      if (Date.now() > end) throw error;
    }
  }
}
export function mount() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  return {
    host,
    draw: (node: ReactNode) => act(async () => root.render(node)),
    end: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}
