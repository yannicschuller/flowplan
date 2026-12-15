import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { after, test } from "node:test";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
win.document.documentElement.lang = "en";
let reduce = false;
Object.defineProperty(win, "matchMedia", { value: () => ({ matches: reduce }) });
const browser = {
  window: win, document: win.document, location: win.location, navigator: win.navigator,
  sessionStorage: win.sessionStorage, localStorage: win.localStorage,
  getComputedStyle: win.getComputedStyle.bind(win), DOMParser: win.DOMParser, Node: win.Node, Element: win.Element, HTMLElement: win.HTMLElement,
  ResizeObserver: class { observe() {} disconnect() {} },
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

const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const styles = registerHooks({
  load(url, context, next) {
    return url.endsWith(".css") ? { shortCircuit: true, format: "module", source: "" } : next(url, context);
  },
});
const { Presentation } = await import("../modules/documents/ui/presentation");
styles.deregister();
const { LocaleProvider } = await import("../modules/i18n/ui/i18n");

test("a slide reads the motion setting again when the slide changes", async (t) => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
      await act(async () => root.unmount());
      host.remove();
  });
  const html = "<h1>One</h1><p>a</p><h1>Two</h1><p>b</p>";
  await act(async () => root.render(h(LocaleProvider, { locale: "en", children: h(Presentation, { html, title: "Deck", onClose() {} }) })));
  assert.ok(document.querySelector(".presentation-slide.animate"));
  reduce = true;
  const next = document.querySelector<HTMLButtonElement>('button[aria-label="Next slide"]');
  assert.ok(next);
  await act(async () => next.click());
  assert.ok(document.querySelector(".presentation-slide"));
  assert.match(document.querySelector(".presentation-counter")?.textContent ?? "", /Slide 2 of 2/);
  assert.ok(!document.querySelector(".presentation-slide.animate"));
});
