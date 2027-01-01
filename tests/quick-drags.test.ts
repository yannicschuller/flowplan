// A drag let go right after its last move, before React has drawn that move
// (Safari sends the moves of a quick drag between two frames): what is stored
// is what the gesture did, not what was on the screen. The whiteboard's own
// is in tests/browser/whiteboard.spec.ts. (And a quick Escape: the end.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { Window } from "happy-dom";
import type { NotebookLink, NotebookTape } from "../lib/notebook-organize-model";
import type { InkDoc, InkImage, InkItem } from "../lib/ink/model";
import type { WhiteboardItem } from "../lib/whiteboard-model";
import type { El, Slide } from "../components/office/slides/model";

registerHooks({
  resolve: (specifier, context, next) => (specifier === "next/error" ? { url: "stub:next-error", shortCircuit: true } : next(specifier, context)),
  load: (url, context, next) => {
    const source = url === "stub:next-error" ? "export const catchError = (view) => view; export default null;" : url.endsWith(".css") ? "" : null;
    return source === null ? next(url, context) : { format: "module", shortCircuit: true, source };
  },
});
const win = new Window({ url: "https://flowplan.test/" });
class Watcher {
  observe() {}
  unobserve() {}
  disconnect() {}
}
const NAMES = ["localStorage", "sessionStorage", "HTMLElement", "HTMLInputElement", "SVGElement", "Element", "Node", "NodeFilter", "Event", "CustomEvent", "MouseEvent", "PointerEvent", "KeyboardEvent", "FocusEvent", "MutationObserver", "DOMRect", "DOMParser"] as const;
Object.assign(globalThis, {
  window: win,
  EventTarget: win.EventTarget,
  document: win.document,
  location: win.location,
  ...Object.fromEntries(NAMES.map((name) => [name, win[name]])),
  matchMedia: win.matchMedia.bind(win),
  getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0),
  cancelAnimationFrame: (handle: number) => clearTimeout(handle),
  ResizeObserver: Watcher,
  IntersectionObserver: Watcher,
});
// Everything is 1000 px wide and high at 0/0; entries of a list 100 px each.
Object.assign(win.Element.prototype, {
  getBoundingClientRect(this: Element) {
    const at = this.tagName === "LI" ? [...this.parentElement!.children].indexOf(this) * 100 : 0;
    const height = this.tagName === "LI" ? 100 : 1000;
    return { x: 0, y: at, left: 0, top: at, width: 1000, height, right: 1000, bottom: at + height };
  },
  setPointerCapture() {},
  releasePointerCapture() {},
});
Object.defineProperty(win.HTMLElement.prototype, "clientWidth", { value: 1000 });
Object.defineProperty(win.document, "elementsFromPoint", { value: () => [] });
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const React = await import("react");
const { act, createElement: h } = React;
const { createRoot } = await import("react-dom/client");
const { OcclusionEditor } = await import("../components/study/occlusion-editor");
const { SheetTapes } = await import("../components/notebook/sheet-tapes");
const { SheetLinks } = await import("../components/notebook/sheet-links");
const { FramesPanel } = await import("../components/whiteboard/frames-panel");
const { ImageFrame } = await import("../components/ink/ink-picture");
const { default: Canvas } = await import("../components/office/slides/canvas");
const { default: Present } = await import("../components/office/slides/present");
const { Presentation } = await import("../components/presentation");
const { NotebookPresentation } = await import("../components/notebook/notebook-presentation");
const { default: Rail } = await import("../components/office/slides/rail");

async function mount(element: React.ReactElement) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(element));
  return { host, done: () => act(async () => root.unmount()) };
}
const send = (el: Element, type: string, x: number, y: number) =>
  el.dispatchEvent(new PointerEvent(type, { pointerId: 1, pointerType: "mouse", isPrimary: true, bubbles: true, cancelable: true, clientX: x, clientY: y, button: type === "pointermove" ? -1 : 0, buttons: type === "pointerup" ? 0 : 1 }));
// Pressed, then moved and let go with nothing drawn in between.
async function quickDrag(el: Element | null, from: [number, number], to: [number, number]) {
  assert.ok(el);
  await act(async () => void send(el, "pointerdown", ...from));
  await act(async () => {
    send(el, "pointermove", ...to);
    send(el, "pointerup", ...to);
    await new Promise((done) => setTimeout(done, 5));
  });
}
const size = { width: 1000, height: 1000 };

test("picture masks: a quickly drawn rectangle is there, as large as drawn", async () => {
  const view = await mount(h(OcclusionEditor, { src: "/a.png", alt: "", value: null, onSave: () => {}, onClose: () => {} }));
  await act(async () => void document.querySelector(".occlusion-edit-frame img")!.dispatchEvent(new Event("load")));
  await quickDrag(document.querySelector(".occlusion-edit-frame svg"), [100, 100], [400, 300]);
  const mask = document.querySelector(".occlusion-edit-mask rect");
  assert.ok(mask);
  assert.deepEqual(["x", "y", "width", "height"].map((name) => Math.round(Number(mask.getAttribute(name)))), [100, 100, 300, 200]);
  await view.done();
});

test("notebook tape: a quickly pulled strip is stuck", async () => {
  const stored: NotebookTape[][] = [];
  const view = await mount(h(SheetTapes, { tapes: [], size, revealed: new Set<string>(), active: false, taping: true, color: "blue", sheetNumber: 1, onToggle: () => {}, onChange: (tapes) => void stored.push(tapes) }));
  await quickDrag(view.host.firstElementChild, [100, 100], [400, 140]);
  assert.deepEqual(stored.map((tapes) => tapes.map(({ x, y, w, h }) => [x, y, w, h])), [[[100, 100, 300, 40]]]);
  await view.done();
});

test("notebook link: quickly moved, it stays where it was let go", async () => {
  const stored: NotebookLink[][] = [];
  const link: NotebookLink = { id: "l1", x: 100, y: 100, w: 80, h: 20, label: "Ziel", target: { sheet: "s2" } };
  const view = await mount(h(SheetLinks, { links: [link], size, editable: true, areas: true, sheetName: () => "Blatt 2", onFollow: () => {}, onChange: (links) => void stored.push(links) }));
  await quickDrag(view.host.querySelector(".notebook-link-chip a"), [110, 110], [310, 210]);
  assert.deepEqual(stored.map((links) => links.map(({ x, y }) => [x, y])), [[[300, 200]]]);
  await view.done();
});

test("frames of a board: a quickly dragged row changes the order", async () => {
  const moves: number[][] = [];
  const frames = ["a", "b", "c"].map((id): WhiteboardItem => ({ id, type: "frame", x: 0, y: 0, w: 600, h: 400, z: 0, text: id }) as WhiteboardItem);
  const nothing = () => {};
  const view = await mount(
    h(FramesPanel, {
      frames, items: frames, byId: new Map(frames.map((f) => [f.id, f])), pages: [], cards: new Map(), editable: true, current: null,
      onFly: nothing, onRename: nothing, onToggleHidden: nothing, onMove: (from, to) => void moves.push([from, to]), onStep: nothing, onNotes: nothing, linkTo: () => "", onExport: nothing, onPresent: nothing, onClose: nothing,
    }),
  );
  await quickDrag(view.host.querySelector(".wb-frame-grip"), [10, 50], [10, 240]);
  assert.deepEqual(moves, [[0, 2]]);
  await view.done();
});

test("a picture among the ink: quickly moved, the new place is stored", async () => {
  const stored: InkItem[][] = [];
  const item = { id: "p1", type: "image", file: "f1", x: 100, y: 100, w: 200, h: 200 } as InkImage;
  // As the ink layer does: the frame gets the picture as it is shown.
  function Layer() {
    const [preview, setPreview] = React.useState<InkItem[] | null>(null);
    const shown = (preview ?? [item])[0] as InkImage;
    return h(ImageFrame, { item: shown, items: [item], size, scale: 1, root: { current: document.body as HTMLDivElement }, onPreview: setPreview, onCommit: (items) => void stored.push(items), onClose: () => {} });
  }
  const view = await mount(h(Layer));
  await quickDrag(view.host.querySelector(".ink-image-frame"), [150, 150], [350, 250]);
  assert.deepEqual(stored.map((items) => items.map((i) => [(i as InkImage).x, (i as InkImage).y])), [[[300, 200]]]);
  await view.done();
});

const deck = { w: 1000, h: 1000 };
test("a slide: a frame quickly drawn around elements chooses them", async () => {
  const chosen: string[][] = [];
  const line = { id: "e1", kind: "line", x: 200, y: 200, w: 100, h: 100 } as unknown as El;
  const slide: Slide = { id: "s1", layout: "l", notes: "", els: [line] };
  const nothing = () => {};
  const view = await mount(
    h(Canvas, { slide, layout: undefined, frame: { deck, pt: 2, number: 1, mode: "edit" }, zoom: 1, readOnly: false, chosen: [], editing: null, slot: null, peers: [], onChoose: (ids: string[]) => void chosen.push(ids), onEdit: nothing, onChange: nothing, onFiles: nothing, onScale: nothing } as unknown as React.ComponentProps<typeof Canvas>),
  );
  await quickDrag(view.host.querySelector(".os-room"), [100, 100], [500, 500]);
  assert.deepEqual(chosen.at(-1), ["e1"]);
  await view.done();
});

test("the slides of a presentation: a quickly dragged slide moves", async () => {
  const moves: unknown[] = [];
  const slides = ["a", "b", "c"].map((id): Slide => ({ id, layout: "l", notes: "", els: [] }));
  const nothing = () => {};
  const view = await mount(
    h(Rail, { deck: { ...deck, title: "", slides, layouts: [] }, current: "a", frame: { deck, pt: 2, mode: "view" }, readOnly: false, phone: false, peers: [], onOpen: nothing, onMove: (id, by) => void moves.push([id, by.after]), onDuplicate: nothing, onHide: nothing, onDelete: nothing }),
  );
  await quickDrag(view.host.querySelector(".os-slide-button"), [10, 50], [10, 240]);
  assert.deepEqual(moves, [["a", "b"]]);
  await view.done();
});

// WebKit takes the key itself and tells only that there is no full screen.
test("a presentation: Escape while full screen still opens ends it", async () => {
  let closed = 0;
  const slide: Slide = { id: "s1", layout: "l", notes: "", els: [] };
  const view = await mount(
    h(Present, { deck: { ...deck, title: "", slides: [slide], layouts: [] }, start: "s1", frame: { deck, pt: 2, mode: "view" }, fonts: [], presenter: null, second: true, onClose: () => void closed++ }),
  );
  await act(async () => void document.dispatchEvent(new Event("fullscreenchange")));
  assert.equal(closed, 1);
  await view.done();
});

test("a document and a notebook presented: Escape while full screen still opens ends it, a refusal does not (#730)", async () => {
  let closed = 0;
  const onClose = () => void closed++;
  const paper = { paper: "blank" as never, layout: null };
  for (const element of [
    h(Presentation, { html: "<h1>A</h1>", title: "A", onClose }),
    h(NotebookPresentation, { pageId: "p", title: "A", sheets: [{ id: "s1" } as never], sizes: new Map([["s1", size]]), layouts: new Map([["s1", paper]]), doc: { format: "flowplan-ink", version: 1, unit: "pt", pages: {} } as InkDoc, start: "s1", follow: null, onPoint: () => () => {}, onFollowLink: () => {}, onClose }),
  ]) {
    closed = 0;
    const view = await mount(element);
    await act(async () => void document.dispatchEvent(new Event("fullscreenerror")));
    assert.equal(closed, 0);
    await act(async () => void document.dispatchEvent(new Event("fullscreenchange")));
    assert.equal(closed, 1);
    await view.done();
  }
});
