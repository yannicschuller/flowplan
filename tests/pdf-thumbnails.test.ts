// Previews of PDFs (components/pdf-viewer.tsx PdfThumbnail): the whole file
// is loaded for the picture of its first page, so only those near the screen
// load, three at a time, and a document nobody shows is let go again
// (lib/shared-documents.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { sharedDocuments } from "../lib/shared-documents";

const tick = () => new Promise((done) => setTimeout(done));

test("documents: loaded once for all, the last few kept, the others closed once nobody has them", async () => {
  const closed: string[] = [];
  const loads: string[] = [];
  const store = sharedDocuments<string>({ idle: 2, close: (doc) => closed.push(doc) });
  const load = (src: string) => async () => (loads.push(src), src);
  const viewer = store.borrow("a", load("a")),
    tile = store.borrow("a", load("a"));
  assert.equal(await viewer.doc, "a");
  assert.deepEqual(loads, ["a"]);
  tile.release();
  tile.release();
  for (const src of ["b", "c", "d"]) {
    const held = store.borrow(src, load(src));
    await held.doc;
    held.release();
  }
  await tick();
  assert.deepEqual(closed, ["b"], "the viewer still has the first one");
  viewer.release();
  await tick();
  assert.deepEqual(closed, ["b", "c"]);
  // A way back takes no new request, and makes it the newest.
  store.borrow("d", load("d")).release();
  assert.equal(loads.filter((src) => src === "d").length, 1);
  store.borrow("e", load("e")).release();
  await tick();
  assert.deepEqual(closed, ["b", "c", "a"]);
});

test("documents: one that stays is never closed, one that failed is asked for again", async () => {
  const closed: string[] = [];
  const store = sharedDocuments<string>({ idle: 0, close: (doc) => closed.push(doc) });
  const held = store.borrow("sheet", async () => "sheet");
  // A notebook asks for it as well, and keeps it.
  assert.equal(await store.keep("sheet", async () => "other"), "sheet");
  held.release();
  await tick();
  assert.deepEqual(closed, []);
  const broken = store.borrow("x", async () => Promise.reject(new Error("offline")));
  await assert.rejects(broken.doc);
  broken.release();
  assert.equal(await store.borrow("x", async () => "x").doc, "x");
});

test("documents: a new version is read again; who shows the old one has it until it gives it back", async () => {
  const closed: string[] = [];
  const store = sharedDocuments<string>({ idle: 0, close: (doc) => closed.push(doc) });
  const old = store.borrow("a", async () => "a 1");
  await old.doc;
  store.forget((src) => src === "a");
  await tick();
  assert.deepEqual(closed, []);
  const next = store.borrow("a", async () => "a 2");
  assert.equal(await next.doc, "a 2");
  old.release();
  await tick();
  assert.deepEqual(closed, ["a 1"]);
});

test("closing one PDF leaves the connection to the worker for the others", async () => {
  const lib = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const { samplePdf } = await import("./helpers/pdf");
  const worker = new lib.PDFWorker({});
  const open = (title: string) => lib.getDocument({ data: new Uint8Array(samplePdf([title])), worker, verbosity: 0 }).promise;
  const first = await open("One");
  const closing = first.loadingTask.destroy();
  // One that loads meanwhile, and one after.
  const second = await open("Two");
  await closing;
  assert.equal(worker.destroyed, false);
  assert.equal(second.numPages, 1);
  assert.equal((await open("Three")).numPages, 1);
  worker.destroy();
});

test("thumbnails: only near the screen, three at a time", async () => {
  const win = new Window({ url: "https://flowplan.test/" });
  const asked: { url: string; answer: (status: number) => void }[] = [];
  const watched = new Map<Element, (near: boolean) => void>();
  class Observer {
    constructor(private tell: (entries: { isIntersecting: boolean }[]) => void) {}
    observe(el: Element) {
      watched.set(el, (near) => this.tell([{ isIntersecting: near }]));
    }
    disconnect() {}
  }
  Object.defineProperty(globalThis, "navigator", { value: win.navigator, configurable: true });
  Object.assign(globalThis, {
    window: win,
    document: win.document,
    location: win.location,
    localStorage: win.localStorage,
    HTMLElement: win.HTMLElement,
    Element: win.Element,
    Node: win.Node,
    Event: win.Event,
    CustomEvent: win.CustomEvent,
    MutationObserver: win.MutationObserver,
    IntersectionObserver: Observer,
    fetch: (url: string) => new Promise((answer) => asked.push({ url, answer: (status) => answer(new Response("", { status })) })),
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const React = await import("react");
  const { act } = React;
  const { createRoot } = await import("react-dom/client");
  const { PdfThumbnail } = await import("../components/pdf-viewer");
  const file = (n: number) => `/api/files/00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const root = createRoot(win.document.body.appendChild(win.document.createElement("div")) as unknown as HTMLElement);
  const settle = () => act(async () => void (await tick()));
  await act(async () => root.render(React.createElement("div", null, Array.from({ length: 10 }, (_, i) => React.createElement(PdfThumbnail, { key: i, src: file(i) })))));
  const canvases = [...win.document.querySelectorAll("canvas")] as unknown as Element[];
  assert.equal(canvases.length, 10);
  await settle();
  assert.equal(asked.length, 0, "nothing before one is near the screen");
  await act(async () => canvases.slice(0, 6).forEach((el) => watched.get(el)!(true)));
  await settle();
  assert.deepEqual(asked.map((a) => a.url), [0, 1, 2].map(file));
  // Scrolled past before its turn: the one after it is next.
  await act(async () => watched.get(canvases[3])!(false));
  await act(async () => asked[0].answer(404));
  await settle();
  assert.deepEqual(asked.map((a) => a.url), [0, 1, 2, 4].map(file));
  assert.equal(win.document.querySelectorAll(".pdf-thumb-fallback").length, 1, "one that does not load shows the icon");
  // Back again: after those that wait.
  await act(async () => watched.get(canvases[3])!(true));
  await act(async () => asked.slice(1).forEach((a) => a.answer(404)));
  await settle();
  await settle();
  assert.deepEqual(asked.map((a) => a.url), [0, 1, 2, 4, 5, 3].map(file));
  await act(async () => root.unmount());
});
