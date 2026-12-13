// Compact feed content (#939, modules/databases/ui/feed-compact.tsx) in a small DOM:
// the document is drawn only once the record comes into view (the
// plain-text excerpt until then), and the fade and "Show full content" only
// appear when the document is taller than its box.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { contentClipped, feedExcerpt } from "../modules/database-model/database-feed";

const win = new Window({ url: "https://flowplan.test/" });
// A German page: the texts below are the German ones, not the default language.
win.document.documentElement.lang = "de";
// Layout: the box (.feed-compact) and its content (.feed-compact-content).
const size = { box: 240, content: 100 };
Object.defineProperty(win.HTMLElement.prototype, "clientHeight", {
  configurable: true,
  get(this: HTMLElement) {
    return this.classList.contains("feed-compact")
      ? this.classList.contains("expanded") ? size.content : Math.min(size.box, size.content)
      : 0;
  },
});
Object.defineProperty(win.HTMLElement.prototype, "offsetHeight", {
  configurable: true,
  get(this: HTMLElement) {
    return this.classList.contains("feed-compact-content") ? size.content : 0;
  },
});
// Observers the test triggers itself.
const intersections: { callback: (entries: { isIntersecting: boolean }[]) => void; options?: { rootMargin?: string }; live: boolean }[] = [];
const resizes: { callback: () => void; live: boolean }[] = [];
class FakeIntersectionObserver {
  entry: (typeof intersections)[number];
  constructor(callback: (entries: { isIntersecting: boolean }[]) => void, options?: { rootMargin?: string }) {
    this.entry = { callback, options, live: true };
    intersections.push(this.entry);
  }
  observe() {}
  disconnect() {
    this.entry.live = false;
  }
}
class FakeResizeObserver {
  entry: (typeof resizes)[number];
  constructor(callback: () => void) {
    this.entry = { callback, live: true };
    resizes.push(this.entry);
  }
  observe() {}
  disconnect() {
    this.entry.live = false;
  }
}
const browser = {
  window: win,
  IntersectionObserver: FakeIntersectionObserver,
  ResizeObserver: FakeResizeObserver,
  document: win.document,
  HTMLElement: win.HTMLElement,
  Element: win.Element,
  Node: win.Node,
  Event: win.Event,
  MouseEvent: win.MouseEvent,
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

const React = await import("react");
const { act } = React;
const { createRoot } = await import("react-dom/client");
const { FeedCompact } = await import("../modules/databases/ui/feed-compact");

function setup(lazy: boolean) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const props: React.ComponentProps<typeof FeedCompact> = {
    placeholder: lazy ? React.createElement("p", { className: "feed-excerpt" }, "a: 1 b: 2") : undefined,
    children: React.createElement("pre", { className: "doc" }, React.createElement("code", null, "a: 1\nb: 2")),
  };
  act(() => root.render(React.createElement(FeedCompact, props)));
  const box = () => host.querySelector<HTMLElement>(".feed-compact")!;
  const button = () => host.querySelector<HTMLButtonElement>("button.feed-expand");
  const resized = () => act(() => resizes.filter((r) => r.live).forEach((r) => r.callback()));
  return {
    host,
    box,
    button,
    resized,
    done: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
}

test("clipping: only content taller than its box is cut, a pixel of rounding is not", () => {
  assert.equal(contentClipped(500, 240), true);
  assert.equal(contentClipped(240, 240), false);
  assert.equal(contentClipped(241, 240), false, "rounding");
  assert.equal(contentClipped(100, 100), false);
  assert.equal(contentClipped(300, 0), false, "a hidden box is not measured");
});

test("the excerpt keeps 400 characters (whole emoji) and marks the cut", () => {
  assert.equal(feedExcerpt("short"), "short");
  const long = "😀".repeat(401);
  assert.equal(feedExcerpt(long), "😀".repeat(400) + "…");
  assert.equal(feedExcerpt("x".repeat(400)), "x".repeat(400));
});

test("a record's document is drawn only once it comes into view; the excerpt until then", () => {
  size.content = 60;
  const view = setup(true);
  assert.equal(view.host.querySelector("pre.doc"), null, "not drawn before it is in view");
  assert.equal(view.host.querySelector(".feed-excerpt")?.textContent, "a: 1 b: 2");
  const observer = intersections.filter((o) => o.live).at(-1)!;
  assert.ok(observer, "watched for coming into view");
  assert.match(observer.options?.rootMargin || "", /px/, "drawn a little ahead of the screen");
  act(() => observer.callback([{ isIntersecting: false }]));
  assert.equal(view.host.querySelector("pre.doc"), null);
  act(() => observer.callback([{ isIntersecting: true }]));
  assert.ok(view.host.querySelector("pre.doc"), "drawn once in view");
  assert.equal(view.host.querySelector(".feed-excerpt"), null);
  assert.equal(observer.live, false, "no longer watched once drawn");
  assert.equal(view.box().dataset.loaded, "true");
  view.done();
});

test("a short document: no fade and no button", () => {
  size.content = 120;
  const view = setup(false);
  assert.ok(view.host.querySelector("pre.doc"), "without a placeholder the document is drawn right away");
  assert.equal(view.box().classList.contains("clipped"), false);
  assert.equal(view.button(), null);
  view.done();
});

test("a tall document: faded and cut, 'Show full content' expands it inline and collapses it again", () => {
  size.content = 900;
  const view = setup(false);
  assert.equal(view.box().classList.contains("clipped"), true, "faded");
  assert.equal(view.button()?.textContent, "Vollständigen Inhalt anzeigen");
  assert.equal(view.button()?.getAttribute("aria-expanded"), "false");
  act(() => view.button()!.click());
  assert.equal(view.box().classList.contains("expanded"), true);
  assert.equal(view.box().classList.contains("clipped"), false, "no fade when expanded");
  assert.equal(view.button()?.textContent, "Inhaltsvorschau anzeigen");
  assert.equal(view.button()?.getAttribute("aria-expanded"), "true");
  act(() => view.button()!.click());
  assert.equal(view.box().classList.contains("clipped"), true, "cut again");
  view.done();
});

test("content that grows later (pictures, diagrams) gets the fade and the button then", () => {
  size.content = 100;
  const view = setup(false);
  assert.equal(view.button(), null);
  size.content = 600;
  view.resized();
  assert.equal(view.box().classList.contains("clipped"), true);
  assert.ok(view.button());
  size.content = 100;
  view.resized();
  assert.equal(view.button(), null, "fits again: no button");
  view.done();
});
