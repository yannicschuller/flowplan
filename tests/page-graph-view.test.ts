// The page graph on the page (components/page-graph.tsx) in a small DOM: a
// large graph is laid out in a worker while the picture before stays, the
// page takes over where no worker starts, and hovering marks the dots and
// lines concerned instead of drawing all of them again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { Window } from "happy-dom";

registerHooks({ load: (url, context, next) => (url.endsWith(".css") ? { format: "module", source: "", shortCircuit: true } : next(url, context)) });
const win = new Window({ url: "https://flowplan.test/" });
Object.assign(globalThis, {
  window: win,
  EventTarget: win.EventTarget,
  document: win.document,
  location: win.location,
  localStorage: win.localStorage,
  sessionStorage: win.sessionStorage,
  CSS: win.CSS,
  HTMLElement: win.HTMLElement,
  HTMLInputElement: win.HTMLInputElement,
  Element: win.Element,
  Node: win.Node,
  NodeFilter: win.NodeFilter,
  Event: win.Event,
  CustomEvent: win.CustomEvent,
  MouseEvent: win.MouseEvent,
  PointerEvent: win.PointerEvent,
  KeyboardEvent: win.KeyboardEvent,
  FocusEvent: win.FocusEvent,
  MutationObserver: win.MutationObserver,
  matchMedia: win.matchMedia.bind(win),
  getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0),
  cancelAnimationFrame: (handle: number) => clearTimeout(handle),
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
});
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const React = await import("react");
const { act } = React;
const { createRoot } = await import("react-dom/client");
const { layoutGraph } = await import("../lib/graph-layout");
const { layOutInWorker } = await import("../components/graph-layout");
const { PageGraph } = await import("../components/page-graph");

type Job = { nodes: { id: string }[]; edges: { from: string; to: string; kind: string }[] };
// A worker that answers when the test lets it.
class FakeWorker {
  static all: FakeWorker[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  job: Job | null = null;
  ended = false;
  constructor(readonly url: URL) {
    FakeWorker.all.push(this);
  }
  postMessage(job: Job) {
    this.job = structuredClone(job);
  }
  answer() {
    this.onmessage?.({ data: structuredClone(layoutGraph(this.job!.nodes, this.job!.edges)) });
  }
  terminate() {
    this.ended = true;
  }
}
const withWorker = (value: unknown) => Object.assign(globalThis, { Worker: value });

const page = (i: number) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, title: `Seite ${i}`, icon: "", kind: "document", links: i < 3 ? 2 : 0 });
const link = (a: number, b: number, kind = "link") => ({ from: page(a).id, to: page(b).id, kind });
const graph = (count: number) => ({
  nodes: Array.from({ length: count }, (_, i) => page(i)),
  edges: [link(0, 1), link(1, 2), link(3, 4, "parent")],
  places: { spaces: [], databases: [] },
  omitted: { linked: 0, below: 0, alone: 0, lines: false },
});

test("a large graph is laid out in a worker, which ends with its answer or when it is called off", () => {
  FakeWorker.all = [];
  withWorker(FakeWorker);
  const big = graph(500);
  const answers: unknown[] = [];
  layOutInWorker(big, (positions) => answers.push(positions));
  const [worker] = FakeWorker.all;
  assert.match(worker.url.pathname, /graph-layout-worker\.ts$/);
  assert.deepEqual(answers, []);
  // Only what the layout needs goes there: no titles.
  assert.deepEqual(Object.keys(worker.job!.nodes[0]), ["id"]);
  worker.answer();
  assert.deepEqual(answers, [layoutGraph(big.nodes, big.edges)]);
  assert.ok(worker.ended);
  const cancel = layOutInWorker(big, () => assert.fail("called off"));
  cancel();
  assert.ok(FakeWorker.all[1].ended);
  FakeWorker.all[1].answer();
});

test("few dots, a worker that fails or none at all: the page lays the graph out itself, once", () => {
  FakeWorker.all = [];
  withWorker(FakeWorker);
  let answers = 0;
  layOutInWorker(graph(20), (positions) => void (answers++, assert.equal(positions.size, 20)));
  assert.equal(FakeWorker.all.length, 0);
  assert.equal(answers, 1);
  layOutInWorker(graph(300), (positions) => void (answers++, assert.equal(positions.size, 300)));
  FakeWorker.all[0].onerror!();
  FakeWorker.all[0].answer();
  assert.equal(answers, 2);
  withWorker(undefined);
  layOutInWorker(graph(300), () => void answers++);
  assert.equal(answers, 3);
});

test("the picture before stays until the next is laid out; hovering marks what is concerned", async () => {
  FakeWorker.all = [];
  withWorker(FakeWorker);
  let count = 400;
  Object.assign(globalThis, { fetch: async () => new Response(JSON.stringify(graph(count)), { headers: { "Content-Type": "application/json" } }) });
  const wait = (ms = 20) => act(async () => void (await new Promise((done) => setTimeout(done, ms))));
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const draw = (workspaceId: string) => act(async () => root.render(React.createElement(PageGraph, { workspaceId, onOpen: () => {}, onError: () => {} })));
  const dots = () => host.querySelectorAll("[data-node]").length;
  await draw("a");
  await wait();
  assert.equal(host.querySelector(".graph-canvas"), null, "the loading state until the first picture");
  await act(async () => FakeWorker.all[0].answer());
  assert.equal(dots(), 400);

  // Another choice: the old dots stay, no loading state.
  count = 350;
  await draw("b");
  await wait();
  assert.equal(FakeWorker.all.length, 2);
  assert.equal(dots(), 400);
  await act(async () => FakeWorker.all[1].answer());
  assert.equal(dots(), 350);

  const dot = (i: number) => host.querySelector(`[data-node="${page(i).id}"]`)!;
  const lit = () => [...host.querySelectorAll("[data-lit]")].map((el) => (el.getAttribute("data-node") ? `dot ${Number(el.getAttribute("data-node")!.slice(-12))}` : el.getAttribute("class"))).sort();
  assert.deepEqual(lit(), []);
  // Which elements change while the pointer goes over a dot.
  const changed = new Set<unknown>();
  const watch = new win.MutationObserver((list) => list.forEach((m) => changed.add(m.target)));
  watch.observe(host.querySelector(".graph-canvas") as never, { subtree: true, attributes: true, childList: true, characterData: true });
  const over = (i: number, type: string) => act(async () => void dot(i).dispatchEvent(new MouseEvent(type, { bubbles: true, relatedTarget: null })));
  await over(1, "pointerover");
  assert.deepEqual(lit(), ["dot 0", "dot 1", "dot 2", "graph-edge link", "graph-edge link"]);
  assert.ok(host.querySelector(".graph-canvas")!.hasAttribute("data-focus"));
  await over(1, "pointerout");
  assert.deepEqual(lit(), []);
  assert.ok(!host.querySelector(".graph-canvas")!.hasAttribute("data-focus"));
  await wait();
  watch.disconnect();
  assert.equal(changed.size, 6, "the three dots, their two lines and the canvas");
  await act(async () => root.unmount());
});
