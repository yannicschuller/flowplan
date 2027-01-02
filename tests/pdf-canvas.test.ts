// The pages of a PDF in the viewer, the side panel and a notebook
// (components/pdf-canvas.ts): drawn while they are near, their pixels given
// back when far away – the page's place, its text and the ink stay –, drawn
// once for a zoom and never larger than a tablet's canvas.
import { test } from "node:test";
import assert from "node:assert/strict";
import { act, mount, pass, until } from "./helpers/react-page";
import type { PdfDocument } from "../components/pdf-viewer";
import type { PageInk } from "../components/pdf-annotations";
import type { InkDoc } from "../lib/ink/model";

// What the test says is in view, by element.
class Observer {
  static all = new Set<Observer>();
  target: Element | null = null;
  constructor(
    private told: (entries: { isIntersecting: boolean }[]) => void,
    readonly options: { root: Element | null; rootMargin: string },
  ) {}
  observe(el: Element) {
    this.target = el;
    Observer.all.add(this);
  }
  disconnect() {
    Observer.all.delete(this);
  }
  static async see(el: Element, near: boolean) {
    await act(async () => [...Observer.all].filter((o) => o.target === el).forEach((o) => o.told([{ isIntersecting: near }])));
  }
}
(globalThis as Record<string, unknown>).IntersectionObserver = Observer;

const { createElement: h } = await import("react");
const { ViewerPage } = await import("../components/pdf-annotations");
const { PdfBackground } = await import("../components/notebook/paper");
const { PublicNotebook } = await import("../components/notebook/public-notebook");
const { primePdf } = await import("../components/pdf-document");
const { useInkEditor } = await import("../components/ink/use-ink-editor");
const { emptyInk, parseInk } = await import("../lib/ink/model");

// A document of A4 pages that notes what is drawn.
function fakePdf(pages: number) {
  const drawn: { page: number; width: number }[] = [];
  const cleaned: number[] = [];
  let cancelled = 0;
  let hold: Promise<void> | null = null;
  let fetching: Promise<void> | null = null;
  const doc = {
    numPages: pages,
    getPage: async (number: number) => (await fetching, {
      getViewport: ({ scale }: { scale: number }) => ({ width: 595 * scale, height: 842 * scale }),
      getTextContent: async () => ({ items: [{ str: `Text ${number}` }] }),
      render: ({ canvas }: { canvas: HTMLCanvasElement }) => {
        drawn.push({ page: number, width: canvas.width });
        let stop = () => {};
        const stopped = new Promise<void>((_, reject) => (stop = () => reject(Object.assign(new Error("cancelled"), { name: "RenderingCancelledException" }))));
        return { promise: Promise.race([hold ?? Promise.resolve(), stopped]), cancel: () => (cancelled++, stop()) };
      },
      cleanup: () => cleaned.push(number),
    }),
  };
  return { doc: doc as unknown as PdfDocument, drawn, cleaned, cancelled: () => cancelled, hold: (until: Promise<void> | null) => (hold = until), fetching: (until: Promise<void> | null) => (fetching = until) };
}
// The pages as the viewer shows them, with the PDF's ink.
function Pages({ doc, width, stored = emptyInk() }: { doc: PdfDocument; width: number; stored?: InkDoc }) {
  const editor = useInkEditor(stored, { active: false });
  const ink: PageInk = { editor, editing: false, show: true, onSize: () => {} };
  return Array.from({ length: doc.numPages }, (_, i) => h(ViewerPage, { key: i, doc, number: i + 1, width, ink, placeholder: { width: 595, height: 842 } }));
}
const pages = (doc: PdfDocument, width: number, stored?: InkDoc) => h(Pages, { doc, width, stored });
const canvasOf = (host: HTMLElement, page: number) => host.querySelector<HTMLCanvasElement>(`canvas.pdf-page[data-page="${page}"]`)!;

test("scrolling through a long file keeps only the pages that are near", async () => {
  const { doc, drawn, cleaned } = fakePdf(30);
  const { host, draw, end } = mount();
  await draw(pages(doc, 800));
  await until(() => assert.ok(canvasOf(host, 1).width && canvasOf(host, 2).width, "the first pages"));
  assert.equal(canvasOf(host, 3).width === 800, false);
  for (let page = 1; page <= 30; page++) {
    await Observer.see(canvasOf(host, page), true);
    await until(() => assert.equal(canvasOf(host, page).width, 800));
    if (page > 3) await Observer.see(canvasOf(host, page - 3), false);
  }
  const held = [...host.querySelectorAll("canvas.pdf-page")].filter((c) => (c as HTMLCanvasElement).width === 800);
  assert.ok(held.length <= 3, `${held.length} pages hold their pixels`);
  const far = canvasOf(host, 10);
  assert.equal(far.width, 0);
  assert.equal(far.height, 0);
  assert.ok(cleaned.includes(10), "what pdf.js kept of it goes as well");
  // Its place, its ink and its text stay.
  assert.match(far.getAttribute("style")!, /aspect-ratio: ?595 ?\/ ?842/);
  assert.match(far.getAttribute("style")!, /width: ?800px/);
  const wrap = far.closest(".pdf-page-wrap")!;
  assert.ok(wrap.querySelector(".ink-layer"), "the ink");
  assert.match(wrap.textContent || "", /Text 10/);
  // Back to it: drawn again.
  const before = drawn.filter((d) => d.page === 10).length;
  await Observer.see(far, true);
  await until(() => assert.equal(far.width, 800));
  assert.equal(drawn.filter((d) => d.page === 10).length, before + 1);
  await end();
});

test("a page only scrolled past is not drawn, one being drawn is stopped", async () => {
  const { doc, drawn, cleaned, cancelled, hold, fetching } = fakePdf(9);
  const { host, draw, end } = mount();
  await draw(pages(doc, 800));
  await until(() => assert.equal(drawn.length, 2));
  await Observer.see(canvasOf(host, 7), true);
  await Observer.see(canvasOf(host, 7), false);
  await pass(120);
  assert.equal(drawn.some((d) => d.page === 7), false);
  hold(new Promise(() => {}));
  await Observer.see(canvasOf(host, 8), true);
  await until(() => assert.ok(drawn.some((d) => d.page === 8)));
  await Observer.see(canvasOf(host, 8), false);
  assert.equal(cancelled(), 1);
  assert.ok(cleaned.includes(8), "what pdf.js kept of a stopped page goes as well");
  // Gone again while pdf.js still fetches it.
  hold(null);
  let fetched = () => {};
  fetching(new Promise((resolve) => (fetched = resolve)));
  await Observer.see(canvasOf(host, 9), true);
  await pass(120);
  await Observer.see(canvasOf(host, 9), false);
  await act(async () => fetched());
  await pass(20);
  assert.equal(drawn.some((d) => d.page === 9), false);
  await end();
});

test("a pinch or the panel's edge: the page is drawn once, at the width it rests at", async () => {
  const { doc, drawn } = fakePdf(6);
  const { host, draw, end } = mount();
  await draw(pages(doc, 800));
  await until(() => assert.equal(canvasOf(host, 1).width, 800));
  await Observer.see(canvasOf(host, 2), false);
  const before = drawn.length;
  for (let width = 810; width <= 1000; width += 10) await draw(pages(doc, width));
  // Until then the picture from before, stretched.
  assert.equal(canvasOf(host, 1).width, 800);
  assert.match(canvasOf(host, 1).getAttribute("style")!, /width: ?1000px/);
  await until(() => assert.equal(canvasOf(host, 1).width, 1000));
  assert.deepEqual(drawn.slice(before), [{ page: 1, width: 1000 }], "not for the steps between, nor for pages far away");
  await end();
});

test("the sheets of a PDF notebook are given back as well, the first one stays for printing", async () => {
  const src = "/api/files/6f1c0d5e-0000-4000-8000-000000000001";
  const { doc } = fakePdf(4);
  primePdf(src, doc);
  const { host, draw, end } = mount();
  await draw([1, 2, 3, 4].map((page) => h(PdfBackground, { key: page, src, page, width: 700, eager: page < 3, keep: page === 1, text: true })));
  const canvases = [...host.querySelectorAll<HTMLCanvasElement>("canvas.notebook-pdf")];
  await until(() => assert.deepEqual(canvases.slice(0, 2).map((c) => c.width), [700, 700]));
  await Observer.see(canvases[3], true);
  await until(() => assert.equal(canvases[3].width, 700));
  for (const canvas of canvases.slice(0, 2)) await Observer.see(canvas, false);
  assert.deepEqual(canvases.map((c) => c.width === 700), [true, false, false, true]);
  assert.equal(canvases[1].width, 0);
  assert.match(host.textContent || "", /Text 2/);
  await end();
});

test("a short shared notebook keeps what was seen for the browser's print, a long one does not", async (t) => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 700 });
  t.after(() => Reflect.deleteProperty(HTMLElement.prototype, "clientWidth"));
  for (const [count, kept] of [[3, true], [11, false]] as const) {
    const src = `/api/files/6f1c0d5e-0000-4000-8000-0000000001${count + 10}`;
    primePdf(src, fakePdf(count).doc);
    const { host, draw, end } = mount();
    await draw(h(PublicNotebook, { label: "Notebook", sheets: Array.from({ length: count }, (_, i) => ({ id: `s${i}`, label: `Sheet ${i + 1}`, width: 595, height: 842, background: { src, page: i + 1 } })) }));
    const canvases = [...host.querySelectorAll<HTMLCanvasElement>("canvas.notebook-pdf")];
    assert.equal(canvases.length, count);
    await Observer.see(canvases[0], true);
    await until(() => assert.equal(canvases[0].width, 700));
    await Observer.see(canvases[0], false);
    assert.equal(canvases[0].width, kept ? 700 : 0);
    assert.notEqual(canvases[1].width, 700, "not before it was near");
    await end();
  }
});

test("the margin counts from what scrolls the pages, also when it only begins to scroll later", async () => {
  const { doc } = fakePdf(1);
  const { host, draw, end } = mount();
  host.style.overflowY = "auto";
  let high = 0;
  Object.defineProperty(host, "clientHeight", { get: () => 500 });
  Object.defineProperty(host, "scrollHeight", { get: () => high });
  await draw(pages(doc, 800));
  const canvas = canvasOf(host, 1);
  const root = () => [...Observer.all].find((o) => o.target === canvas)!.options.root;
  assert.equal(root(), null);
  await until(() => assert.equal(canvas.width, 800));
  high = 2000;
  await Observer.see(canvas, false);
  assert.equal(root(), host);
  assert.equal(canvas.width, 800, "not given back before the observer has said so from there");
  await end();
});

test("annotations keep their place in points whatever is drawn under them", async () => {
  const stored = parseInk({ v: 1, pages: { "1": [{ id: "a", type: "pen", color: "#1f1f1f", width: 2, points: [72, 100, 0.5, 144, 120, 0.5] }] } });
  const { doc } = fakePdf(1);
  const { host, draw, end } = mount();
  const at = async (width: number) => {
    await draw(pages(doc, width, stored));
    await until(() => assert.ok(host.querySelector(".ink-strokes path")));
    return { box: host.querySelector(".ink-strokes")!.getAttribute("viewBox"), d: host.querySelector(".ink-strokes g path")!.getAttribute("d") };
  };
  const first = await at(400);
  assert.equal(first.box, "0 0 595 842");
  assert.deepEqual(await at(2700), first);
  await Observer.see(canvasOf(host, 1), false);
  assert.deepEqual(await at(2700), first);
  await end();
});
