// Previews of PDFs (components/pdf-document.tsx PdfThumbnail): the whole file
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
  const { PdfThumbnail } = await import("../components/pdf-document");
  const { PdfViewerHost } = await import("../components/pdf-viewer");
  const { printNeedsTime, printReady } = await import("../components/print-ready");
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

  // Printed, the page has the previews nobody scrolled to as well: in the
  // editor and in a read-only page.
  const body = win.document.body as unknown as HTMLElement;
  const answer = async () => {
    await settle();
    await act(async () => asked.forEach((a) => a.answer(404)));
    await settle();
  };
  await answer();
  const readOnly = win.document.createElement("div");
  readOnly.innerHTML = [20, 21].map((n) => `<div class="pdf-block" data-pdf="${file(n)}" data-display="compact"></div>`).join("");
  win.document.body.append(readOnly);
  const host = createRoot(win.document.body.appendChild(win.document.createElement("div")) as unknown as HTMLElement);
  await act(async () => host.render(React.createElement(PdfViewerHost)));
  await settle();
  assert.equal(readOnly.querySelectorAll("canvas").length, 2);
  assert.equal(asked.length, 6, "not before");
  assert.equal(printNeedsTime(body), true);
  const ready = printReady(body, 5_000);
  for (let i = 0; i < 3; i++) await answer();
  await act(async () => await ready);
  assert.deepEqual(asked.slice(6).map((a) => a.url), [6, 7, 8, 9, 20, 21].map(file));
  assert.equal(printNeedsTime(body), false, "nothing is missing any more");
  await act(async () => host.unmount());
  await act(async () => root.unmount());
});

// With the page's own loading code (the globals of the test above), and
// pdf.js's worker behind a channel in place of a browser's worker.
test("closing PDFs leaves the connection to the worker for the others", async (t) => {
  const { samplePdf } = await import("./helpers/pdf");
  // @ts-expect-error the worker's file has no types
  const { WorkerMessageHandler } = await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
  let workers = 0;
  class ChannelWorker {
    private channel = new MessageChannel();
    constructor() {
      workers++;
      t.after(() => this.channel.port1.close());
      WorkerMessageHandler.initializeFromPort(this.channel.port2);
    }
    postMessage = (data: unknown, transfer: Transferable[] = []) => this.channel.port1.postMessage(data, transfer);
    addEventListener(type: string, listener: EventListener, options?: AddEventListenerOptions) {
      this.channel.port1.addEventListener(type, listener, options);
      this.channel.port1.start();
    }
    terminate() {}
  }
  Object.assign(globalThis, { Worker: ChannelWorker, fetch: async (url: string) => new Response(new Uint8Array(samplePdf([url]))) });
  const { borrowPdf } = await import("../components/pdf-document");
  const open = async (n: number) => {
    const held = borrowPdf(`/api/files/10000000-0000-4000-8000-${String(n).padStart(12, "0")}`);
    return { held, doc: await held.doc };
  };
  const shown = await open(0);
  const first = await open(1);
  first.held.release();
  // More than stay: the first ones are closed while others load.
  for (let n = 2; n < 8; n++) (await open(n)).held.release();
  const late = await open(8);
  assert.equal(first.doc.loadingTask.destroyed, true);
  for (const { doc } of [shown, late]) assert.equal((await doc.getPage(1)).pageNumber, 1);
  assert.equal(workers, 1);
});
