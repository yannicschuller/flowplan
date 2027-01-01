// The thin line at the top edge (lib/pending-work.ts, components/
// progress-line.tsx): only while something a press asked for still loads and
// nothing else shows it, only after a moment, and it always ends.
import { afterEach, beforeEach, mock, test } from "node:test";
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
let online = true;
Object.defineProperty(globalThis, "navigator", { value: { get onLine() { return online; }, userAgent: "" }, configurable: true });
Object.assign(globalThis, { window: win, document: win.document, localStorage: win.localStorage, sessionStorage: win.sessionStorage, HTMLElement: win.HTMLElement, Event: win.Event, CustomEvent: win.CustomEvent, IS_REACT_ACT_ENVIRONMENT: true });

// The clock of the page, moved by the test.
let now = 0;
const wait = async (ms: number) => {
  const { act } = await import("react");
  for (let end = now + ms; now < end; ) {
    now += 10;
    await act(async () => mock.timers.tick(10));
  }
};
const press = (type = "click") => void window.dispatchEvent(new win.Event(type) as never);
const Part = () => null;
// A part's code on its way: `arrives`, `fails` or neither.
function code() {
  let arrives!: () => void, fails!: () => void;
  const load = () => new Promise<typeof Part>((resolve, reject) => ((arrives = () => resolve(Part)), (fails = () => reject(new Error("Failed to load chunk")))));
  return { load, arrives: () => arrives(), fails: () => fails() };
}
let close: (() => Promise<void>) | null = null;
beforeEach(async () => {
  await import("../components/progress-line");
  await import("../components/load-view");
  await import("../components/skeleton");
  now += 60_000;
  mock.method(performance, "now", () => now);
  mock.timers.enable({ apis: ["setTimeout"] });
});
afterEach(async () => {
  online = true;
  await close?.();
  close = null;
  mock.timers.reset();
  mock.restoreAll();
});
async function shell(beside: React.ReactNode = null) {
  const { act, createElement: h } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { ProgressLine } = await import("../components/progress-line");
  const { loadView } = await import("../components/load-view");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const draw = (node: React.ReactNode) => act(async () => root.render(h("div", null, h(ProgressLine), node)));
  await draw(beside);
  close = () => act(async () => root.unmount());
  return { lines: () => host.querySelectorAll(".progress-line").length, line: () => host.querySelector(".progress-line"), loadView, draw };
}

test("a part a press asked for: nothing at first, then one line, gone when it is there", async () => {
  const { lines, line, loadView } = await shell();
  press();
  const dialog = code(),
    tool = code();
  void loadView(dialog.load);
  void loadView(tool.load);
  await wait(150);
  assert.equal(lines(), 0);
  await wait(250);
  assert.equal(lines(), 1);
  assert.equal(line()!.getAttribute("role"), "progressbar");
  assert.ok(line()!.getAttribute("aria-label"));
  dialog.arrives();
  await wait(80);
  assert.equal(lines(), 1, "the other one still loads");
  tool.arrives();
  await wait(80);
  assert.equal(lines(), 0);
});

test("a quick answer shows none", async () => {
  const { lines, loadView } = await shell();
  press();
  const dialog = code();
  void loadView(dialog.load);
  await wait(100);
  dialog.arrives();
  for (let i = 0; i < 8; i++) {
    await wait(50);
    assert.equal(lines(), 0);
  }
});

test("nothing for what loads by itself, a quiet extra, a viewer with its own spinner, a finger that scrolls", async () => {
  const { lines, loadView } = await shell();
  const all = [code(), code(), code(), code()];
  void loadView(all[0].load);
  press("pointerdown");
  press("pointercancel");
  void loadView(all[1].load);
  press();
  void loadView(all[2].load, { quiet: true });
  void loadView(all[3].load, { viewer: true });
  await wait(450);
  assert.equal(lines(), 0);
  all.forEach((part) => part.arrives());
  await wait(10);
});

test("not beside the part's own placeholder, but beside one that was there before", async () => {
  const { createElement: h } = await import("react");
  const { ListSkeleton } = await import("../components/skeleton");
  const { lines, loadView, draw } = await shell();
  press();
  const screen = code();
  void loadView(screen.load);
  await draw(h(ListSkeleton));
  await wait(450);
  assert.equal(lines(), 0);
  // A dialog opened while the screen still loads.
  press();
  const dialog = code();
  void loadView(dialog.load);
  await wait(400);
  assert.equal(lines(), 1);
  dialog.arrives();
  await wait(700);
  assert.equal(lines(), 0);
  screen.arrives();
  await draw(null);
});

test("it ends when the part cannot load, offline, and when nothing ever comes", async () => {
  const { lines, loadView } = await shell();
  press();
  const broken = code();
  void loadView(broken.load);
  await wait(400);
  assert.equal(lines(), 1);
  // Online it is tried once more, then the part itself says so.
  broken.fails();
  await wait(100);
  assert.equal(lines(), 1);
  online = false;
  broken.fails();
  await wait(600);
  broken.fails();
  await wait(100);
  assert.equal(lines(), 0);
  online = true;
  // The connection goes while it loads.
  press();
  void loadView(code().load);
  await wait(400);
  assert.equal(lines(), 1);
  press("offline");
  await wait(80);
  assert.equal(lines(), 0);
  // A request that hangs.
  press();
  void loadView(code().load);
  await wait(400);
  assert.equal(lines(), 1);
  await wait(20_000);
  assert.equal(lines(), 0);
});

test("one element in the shell; still with less motion, none in print, only transform and opacity move", () => {
  const app = readFileSync("components/workspace-app.tsx", "utf8");
  assert.equal(app.match(/<ProgressLine \/>/g)?.length, 1);
  const css = readFileSync("app/progress-line.css", "utf8");
  assert.match(css, /@media \(prefers-reduced-motion: no-preference\) \{\s*:root:not\(\[data-motion\]\) \.progress-line > span \{/);
  assert.match(css, /@media print \{\s*\.progress-line \{\s*display: none;/);
  assert.doesNotMatch(css.slice(css.indexOf("@keyframes")).split("@media")[0], /(?:width|left|margin|background)/);
  // Parts that fill the page have a placeholder instead.
  for (const file of ["components/workspace-app.tsx", "components/split-pane.tsx"]) assert.match(readFileSync(file, "utf8"), /const DashboardView = dynamic\(.*loading: \(\) => <PageBodyLoading variant="canvas" \/>/);
});
