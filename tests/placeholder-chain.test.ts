// A placeholder that takes over from one already on screen – the page's from
// the one before the first paint, the editor's from the page's – says so
// (data-follows) and is there at once; a new one fades in after a moment
// (lib/placeholder-chain.ts, app/page-loading.css).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { Window } from "happy-dom";

// Style sheets and Next's error boundary have no meaning here.
registerHooks({
  resolve: (name, context, next) =>
    name === "next/error" ? { url: "data:text/javascript,export const catchError=()=>({children})=>children", shortCircuit: true } : next(name, context),
  load: (url, context, next) => (/\.css(\?|$)/.test(url) ? { format: "module", source: "", shortCircuit: true } : next(url, context)),
});

const win = new Window({ url: "https://flowplan.test/" });
Object.assign(globalThis, { window: win, document: win.document, HTMLElement: win.HTMLElement, localStorage: win.localStorage, sessionStorage: win.sessionStorage, CustomEvent: win.CustomEvent, Event: win.Event, IS_REACT_ACT_ENVIRONMENT: true });

test("only what follows a placeholder that already showed is there at once", async (t) => {
  let now = 1_000;
  t.mock.method(performance, "now", () => now);
  const { act, createElement: h } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { ListSkeleton } = await import("../components/skeleton");
  const { PageLoading, PageBodyLoading } = await import("../components/page-skeleton");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const show = (node: ReturnType<typeof h> | null) => act(async () => root.render(node));
  const follows = () => host.querySelector(".skeleton, .page-skeleton")!.hasAttribute("data-follows");
  // A list's code loads, then its data.
  await show(h(ListSkeleton, { key: "code" }));
  assert.equal(follows(), false);
  now += 100;
  // Nothing showed yet: the next one waits as well.
  await show(h(ListSkeleton, { key: "data" }));
  assert.equal(follows(), false);
  now += 100;
  await show(h(ListSkeleton, { key: "again" }));
  assert.equal(follows(), true);
  // Another one, after something was there.
  await show(null);
  now += 5_000;
  await show(h(PageLoading, { variant: "document" }));
  assert.equal(follows(), false);
  now += 400;
  await show(h(PageBodyLoading, { variant: "document" }));
  assert.equal(follows(), true);
  // The server's HTML showed one before the app ran.
  await show(null);
  await show(h(PageLoading, { variant: "document", marker: false }));
  assert.equal(host.querySelector(".route-skeleton")!.hasAttribute("data-follows"), false);
  await show(h("div", null, h(PageLoading, { variant: "document" })));
  assert.equal(follows(), true);
  await show(null);
});

test("a quick answer shows no bars, and a placeholder that follows another does not blink", () => {
  const css = readFileSync("app/page-loading.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  // Room at once, bars after a moment, except in the server's HTML and after another placeholder.
  assert.match(css, /\.skeleton:not\(\[data-follows\]\),[^{]*\{\s*animation: fade-in var\(--motion-slow\) ease 150ms backwards;/);
  assert.doesNotMatch(css, /\.route-skeleton[^{]*\{[^}]*animation/);
  // With less motion too, where a rule for everything takes the delays away.
  assert.equal(css.match(/animation-delay: 150ms(?:, 350ms)? !important;/g)?.length, css.match(/fade-in [^;,]*150ms backwards/g)?.length);
  // Opacity only: nothing is drawn again for each frame.
  const globals = readFileSync("app/globals.css", "utf8");
  assert.match(globals, /@keyframes skeleton-pulse \{\s*50% \{\s*opacity: 0\.5;\s*\}\s*\}/);
  assert.doesNotMatch(globals, /skeleton-shimmer/);
});
