// The viewer of images and diagrams in documents (#1046,
// modules/ui/expand-viewer.ts, modules/ui/expand-items.ts): which items get the Expand
// control, the zoom and pan arithmetic, and the items of a document in order.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import {
  actualView,
  clampPan,
  clampScale,
  fitScale,
  fitView,
  MAX_SCALE,
  MIN_SCALE,
  overflows,
  percent,
  pinchView,
  shouldExpandDiagram,
  shouldExpandImage,
  stepIndex,
  stepScale,
  svgOfDataUrl,
  svgSize,
  wheelScale,
  zoomAt,
} from "../modules/ui/expand-viewer";

const box = { width: 800, height: 600 };

test("fit: the largest scale that fits, images never past their natural size", () => {
  assert.equal(fitScale({ width: 1600, height: 600 }, box), 0.5);
  assert.equal(fitScale({ width: 400, height: 1200 }, box), 0.5);
  // Smaller than the stage: natural size, not stretched…
  assert.equal(fitScale({ width: 200, height: 100 }, box), 1);
  // …unless allowed (a diagram is a vector picture).
  assert.equal(fitScale({ width: 200, height: 100 }, box, 4), 4);
  assert.equal(fitScale({ width: 200, height: 100 }, box, 10), 4 * 1);
  // Nothing known yet: 1.
  assert.equal(fitScale({ width: 0, height: 0 }, box), 1);
  assert.equal(fitScale({ width: 100, height: 100 }, { width: 0, height: 0 }), 1);
});

test("fit and actual size are centred", () => {
  assert.deepEqual(fitView({ width: 1600, height: 600 }, box), { scale: 0.5, x: 0, y: 150 });
  assert.deepEqual(actualView({ width: 400, height: 200 }, box), { scale: 1, x: 200, y: 200 });
  // Bigger than the stage at 100 %: centred too (negative offsets).
  assert.deepEqual(actualView({ width: 1000, height: 800 }, box), { scale: 1, x: -100, y: -100 });
});

test("zoom keeps the spot under the pointer and stays within its limits", () => {
  const view = { scale: 1, x: 0, y: 0 };
  const zoomed = zoomAt(view, 2, { x: 100, y: 50 });
  assert.deepEqual(zoomed, { scale: 2, x: -100, y: -50 });
  // The content point under (100, 50) is still (100, 50): (100 - x) / scale.
  assert.equal((100 - zoomed.x) / zoomed.scale, 100);
  assert.equal(zoomAt(view, 1000, { x: 0, y: 0 }).scale, MAX_SCALE);
  assert.equal(zoomAt(view, 0, { x: 0, y: 0 }).scale, MIN_SCALE);
  assert.equal(clampScale(Number.NaN), 1);
  assert.equal(stepScale(1, 1), 1.25);
  assert.equal(stepScale(1.25, -1), 1);
  assert.equal(stepScale(MAX_SCALE, 1), MAX_SCALE);
  // Wheel: up zooms in, down out; huge deltas are capped.
  assert.ok(wheelScale(1, -50) > 1);
  assert.ok(wheelScale(1, 50) < 1);
  assert.equal(wheelScale(1, -10_000), wheelScale(1, -100));
  assert.equal(percent(0.5), "50 %");
  assert.equal(percent(1.234), "123 %");
});

test("pinch: scales by the fingers' distance and follows their midpoint", () => {
  const start = { scale: 1, x: 0, y: 0 };
  const same = pinchView(start, 100, 100, { x: 50, y: 50 }, { x: 50, y: 50 });
  assert.deepEqual(same, start);
  const wider = pinchView(start, 100, 200, { x: 50, y: 50 }, { x: 50, y: 50 });
  assert.deepEqual(wider, { scale: 2, x: -50, y: -50 });
  const moved = pinchView(start, 100, 100, { x: 50, y: 50 }, { x: 80, y: 60 });
  assert.deepEqual(moved, { scale: 1, x: 30, y: 10 });
  assert.deepEqual(pinchView(start, 0, 100, { x: 0, y: 0 }, { x: 0, y: 0 }), start);
});

test("pan: centred where the content is smaller, no empty strip where it is bigger", () => {
  const small = { width: 400, height: 200 };
  assert.deepEqual(clampPan({ scale: 1, x: -500, y: 900 }, small, box), { scale: 1, x: 200, y: 200 });
  const big = { width: 1600, height: 1200 };
  assert.deepEqual(clampPan({ scale: 1, x: 100, y: 100 }, big, box), { scale: 1, x: 0, y: 0 });
  assert.deepEqual(clampPan({ scale: 1, x: -5000, y: -5000 }, big, box), { scale: 1, x: -800, y: -600 });
  assert.deepEqual(clampPan({ scale: 1, x: -300, y: -200 }, big, box), { scale: 1, x: -300, y: -200 });
  assert.equal(overflows({ scale: 1, x: 0, y: 0 }, big, box), true);
  assert.equal(overflows({ scale: 0.5, x: 0, y: 0 }, big, box), false);
});

test("previous and next stay within the list", () => {
  assert.equal(stepIndex(0, -1, 5), 0);
  assert.equal(stepIndex(0, 1, 5), 1);
  assert.equal(stepIndex(4, 1, 5), 4);
  assert.equal(stepIndex(0, 1, 1), 0);
  assert.equal(stepIndex(0, 1, 0), 0);
});

test("which images get the Expand control", () => {
  const image = (naturalWidth: number, naturalHeight: number, width: number, height: number, icon = false) =>
    shouldExpandImage({ naturalWidth, naturalHeight, width, height, icon });
  // Not loaded (or failed).
  assert.equal(image(0, 0, 100, 100), false);
  // Icons and emoji.
  assert.equal(image(32, 32, 32, 32), false);
  assert.equal(image(48, 40, 300, 250), false);
  assert.equal(image(800, 600, 400, 300, true), false);
  // Small and already at natural size: nothing to gain.
  assert.equal(image(180, 120, 180, 120), false);
  assert.equal(image(199, 199, 199, 199), false);
  // Small but shown smaller than natural: it grows in the viewer.
  assert.equal(image(180, 120, 90, 60), true);
  // At least 200 px: always.
  assert.equal(image(200, 80, 200, 80), true);
  assert.equal(image(2400, 1600, 720, 480), true);
});

test("diagrams: only drawn ones", () => {
  assert.equal(shouldExpandDiagram("ready"), true);
  assert.equal(shouldExpandDiagram("loading"), false);
  assert.equal(shouldExpandDiagram("error"), false);
  assert.equal(shouldExpandDiagram(undefined), false);
});

test("a diagram's drawn size from its SVG", () => {
  // Mermaid: width="100%", max-width and a viewBox.
  const mermaid = '<svg id="d" width="100%" xmlns="http://www.w3.org/2000/svg" style="max-width: 1240.5px;" viewBox="-8 -8 1240.5 310">';
  assert.deepEqual(svgSize(mermaid), { width: 1240.5, height: 310 });
  assert.deepEqual(svgSize('<svg viewBox="0 0 400 100" style="max-width: 200px">'), { width: 200, height: 50 });
  assert.deepEqual(svgSize('<svg width="320" height="200" viewBox="0 0 640 400">'), { width: 320, height: 200 });
  assert.deepEqual(svgSize('<svg width="320px" viewBox="0 0 640 400">'), { width: 320, height: 200 });
  assert.deepEqual(svgSize('<svg viewBox="0,0,640,400">'), { width: 640, height: 400 });
  assert.equal(svgSize('<svg width="100%">'), null);
  assert.equal(svgSize("not a picture"), null);
  const svg = '<svg viewBox="0 0 10 20"></svg>';
  assert.equal(svgOfDataUrl(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`), svg);
  assert.equal(svgOfDataUrl(`data:image/svg+xml;base64,${btoa(svg)}`), svg);
  assert.equal(svgOfDataUrl("/api/files/x"), "");
});

test("a document's items in order; read-only images get their button", async () => {
  const win = new Window({ url: "https://flowplan.test/" });
  const browser = {
    window: win,
    document: win.document,
    HTMLElement: win.HTMLElement,
    HTMLImageElement: win.HTMLImageElement,
    Element: win.Element,
    Node: win.Node,
    CustomEvent: win.CustomEvent,
  };
  for (const [key, value] of Object.entries(browser)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, enumerable: true, value });
    after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  // German texts expected: the page language, as a browser reports it, is German.
  win.document.documentElement.lang = "de";
  const { collectExpandItems, decorateExpandImages, EXPAND_EVENT, resolveExpand } = await import("../modules/ui/expand-items");
  document.body.innerHTML = `
    <div class="document-editor">
      <h2>Architektur</h2>
      <figure class="block-figure"><img id="a" src="/api/files/a" alt="a.png"><figcaption>Überblick</figcaption></figure>
      <p>Text <img class="emoji" id="e" src="/e.png" alt="😀"></p>
      <div data-mermaid="graph TD; A--&gt;B" data-diagram-state="ready"><img id="m" src="data:image/svg+xml,%3Csvg%3E%3C%2Fsvg%3E"><div class="diagram-tools"></div></div>
      <div data-mermaid="graph" data-diagram-state="error">Fehler</div>
      <div data-link-image="x"><a href="#"><img id="l" src="/l.png" alt=""></a></div>
      <img id="b" src="/api/files/b" alt="">
      <img id="s" src="/api/files/s" alt="klein">
    </div>`;
  // Sizes as a browser would report them.
  const size = (id: string, natural: [number, number], shown: [number, number]) => {
    const img = document.getElementById(id);
    if (!(img instanceof HTMLImageElement)) throw new Error(`Missing image ${id}`);
    Object.defineProperty(img, "naturalWidth", { value: natural[0] });
    Object.defineProperty(img, "naturalHeight", { value: natural[1] });
    Object.defineProperty(img, "complete", { value: true });
    img.getBoundingClientRect = () => new win.DOMRect(0, 0, shown[0], shown[1]);
  };
  size("a", [1600, 900], [720, 405]);
  size("e", [72, 72], [20, 20]);
  size("l", [600, 300], [120, 60]);
  size("b", [400, 300], [400, 300]);
  size("s", [120, 80], [120, 80]);
  const root = document.querySelector<HTMLElement>(".document-editor")!;
  const { items } = collectExpandItems(root);
  assert.deepEqual(
    items.map((item) => (item.kind === "image" ? `image ${item.src} ${item.title}` : `diagram ${item.source} ${item.title}`)),
    ["image /api/files/a Überblick", "diagram graph TD; A-->B Architektur", "image /api/files/b "],
  );

  // Opened from the second item: all three, at position 1.
  const opened = resolveExpand({ from: document.querySelector(".diagram-tools")! });
  assert.equal(opened?.index, 1);
  assert.equal(opened?.items.length, 3);
  // Explicit items (a draw.io diagram) stay as they are.
  const own = resolveExpand({ from: root, items: [{ kind: "diagram", url: "data:x", title: "draw.io" }] });
  assert.deepEqual(own?.items.map((item) => item.title), ["draw.io"]);
  // A failed diagram opens nothing.
  assert.equal(resolveExpand({ from: document.querySelector('[data-diagram-state="error"]')! }), null);

  // Read-only: a button on each document image, shown when it gains something.
  const undo = decorateExpandImages(root);
  const button = (id: string) => document.getElementById(id)!.parentElement!.querySelector<HTMLButtonElement>(":scope > .expand-button");
  assert.equal(button("a")?.hidden, false);
  assert.equal(button("b")?.hidden, false);
  assert.equal(button("s")?.hidden, true, "small and at natural size");
  assert.equal(button("e"), null, "no button on emoji");
  assert.equal(button("l"), null, "nor on link cards");
  assert.equal(button("a")?.getAttribute("aria-label"), "Bild vergrößern");
  // Again changes nothing.
  decorateExpandImages(root);
  assert.equal(root.querySelectorAll(".expand-button").length, 3);
  // The button asks for the viewer, opened at its image.
  let request: { from: Element } | null = null;
  window.addEventListener(EXPAND_EVENT, (event) => {
    if (event instanceof CustomEvent) request = event.detail;
  });
  button("b")!.click();
  assert.ok(request, "requested");
  assert.equal(resolveExpand(request!)?.index, 2);
  undo();
  assert.equal(root.querySelectorAll(".expand-button, .expand-frame").length, 0, "undone");
  assert.equal(document.getElementById("a")!.parentElement!.tagName, "FIGURE");
});
