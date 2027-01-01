"use client";
// PDF preview and viewer, rendered with pdf.js in the browser (the file is
// fetched like a download and drawn onto canvases – the browser's own PDF
// plug-in never runs). openPdf() opens the viewer from anywhere; the host is
// mounted once in the root layout and loads the viewer (pdf-viewer-dialog.tsx)
// when a PDF is opened. PdfThumbnail draws the first page; PdfInline is a
// PDF block at full width (#1000): one page at a time with paging.
import { Suspense, lazy, useCallback, useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createRoot, type Root } from "react-dom/client";
import { loadView } from "@/components/load-view";
import { ViewerLoading } from "@/components/viewer-state";
import { ViewerLayer } from "./viewer-layer";
import { ArrowsOut, CaretLeft, CaretRight, FilePdf, SidebarSimple } from "@phosphor-icons/react";
import { LocaleProvider, useLocale, useT } from "./i18n";
import type { Locale } from "@/lib/i18n";
import { sizeText } from "@/lib/size-text";
import { canvasSize } from "@/lib/ink/coords";
import { fileBlockDisplay } from "@/lib/file-blocks";
import { fileIdOf } from "@/lib/file-cells";
import { VERSION_QUERY } from "@/lib/file-address";
import { onFileContent, useFileContent } from "./file-content";
import { useViewerEntry } from "./use-viewer-entry";
import { sharedDocuments } from "@/lib/shared-documents";
import { turns } from "@/lib/turns";
import { preparePrint } from "./print-ready";
import { downloadBytes } from "@/lib/download-bytes";
import type { Progress } from "@/lib/progress-fetch";

export type PdfDocument = import("pdfjs-dist").PDFDocumentProxy;
// The viewer itself (pages, zoom, annotating) loads on first use, as does
// the side panel (pdf-panel.tsx, #392).
const PdfViewerDialog = lazy(() => loadView(() => import("./pdf-viewer-dialog"), { viewer: true }));
const PdfPanel = lazy(() => loadView(() => import("./pdf-panel"), { viewer: true }));
// The menu of a PDF's link, so that no page carries the menus for it: this
// host is in the root layout, also on the sign-in page.
const ContextMenu = lazy(() => loadView(() => import("./context-menu").then((m) => ({ default: m.ContextMenu }))));
// A block with all its pages (#2001).
const PdfPages = lazy(() => loadView(() => import("./pdf-pages")));
const EVENT = "flowplan:pdf";
// Sent with { src } when the annotations of a PDF were saved
// (pdf-annotations.tsx): PDFs on whiteboards show them (#455).
export const PDF_INK_EVENT = "flowplan:pdf-ink";
const PANEL_EVENT = "flowplan:pdf-panel";

export function openPdf(src: string, title: string, page?: number) {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { src, title, page } }));
}
// "Im Seitenfenster öffnen": the PDF beside the page (in the app's shell;
// elsewhere the viewer opens), at `page` when given.
export function openPdfPanel(src: string, title: string, page?: number) {
  window.dispatchEvent(new CustomEvent(PANEL_EVENT, { detail: { src, title, page } }));
}
// Whether the side panel can open here (the app's shell has its place).
export const pdfPanelAvailable = () => typeof document !== "undefined" && !!document.getElementById("side-dock-root");
// A link or file name that points at a PDF in Flowplan.
export const isPdfName = (name: string) => /\.pdf$/i.test(name.trim());

let library: Promise<typeof import("pdfjs-dist")> | null = null;
function pdfjs() {
  // Only in the browser. The server's build drops this branch
  // (`typeof window` is known there): it would otherwise resolve pdf.js and
  // its worker against the server's external pdfjs-dist ("can't be
  // external"), for a render that never loads them.
  if (typeof window !== "undefined")
    library ??= import("pdfjs-dist/legacy/build/pdf.mjs").then((lib) => {
      lib.GlobalWorkerOptions.workerPort = new Worker(
        new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url),
        { type: "module" },
      );
      return lib as unknown as typeof import("pdfjs-dist");
    });
  return library ?? Promise.reject(new Error("pdf.js runs in the browser only."));
}
async function readPdf(data: Uint8Array): Promise<PdfDocument> {
  const lib = await pdfjs();
  return lib.getDocument({
    data,
    cMapUrl: "/pdfjs/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: "/pdfjs/standard_fonts/",
    wasmUrl: "/pdfjs/wasm/",
    // Named here, it is not a document's own: closing one would end the
    // connection to the worker for a document that loads meanwhile.
    worker: lib.PDFWorker.create({ port: lib.GlobalWorkerOptions.workerPort ?? undefined }),
  }).promise;
}
// How much of a file has arrived: of the one shared load, whoever started it
// (a preview of the page before the viewer opened).
const arriving = new Map<string, Progress>();
const arrivals = new Set<() => void>();
function setArriving(src: string, progress: Progress | null) {
  if (progress) arriving.set(src, progress);
  else arriving.delete(src);
  for (const tell of arrivals) tell();
}
const onArrival = (tell: () => void) => (arrivals.add(tell), () => void arrivals.delete(tell));
export const usePdfProgress = (src: string) => useSyncExternalStore(onArrival, () => arriving.get(src) ?? null, () => null);
async function fetchPdf(src: string) {
  try {
    const response = await fetch(src, { credentials: "same-origin" });
    if (!response.ok) throw new Error(String(response.status));
    const data = new Uint8Array(await downloadBytes(response, (progress) => setArriving(src, progress)));
    setArriving(src, { loaded: data.length, total: data.length });
    return await readPdf(data);
  } finally {
    setArriving(src, null);
  }
}
// One loaded document per file, shared by previews and the viewer.
const documents = sharedDocuments<PdfDocument>({ idle: 4, close: (doc) => doc.loadingTask.destroy() });
// A new version of the file (#1659): read again.
onFileContent((id) => documents.forget((src) => fileIdOf(src)?.toLowerCase() === id));
// Stays loaded until the page is reloaded; what shows a document for a while
// borrows it and gives it back.
export const loadPdf = (src: string) => documents.keep(src, () => fetchPdf(src));
export const borrowPdf = (src: string) => documents.borrow(src, () => fetchPdf(src));
// The text layer of one page.
export async function pageText(doc: PdfDocument, page: number) {
  const content = await (await doc.getPage(page)).getTextContent();
  let text = "";
  for (const item of content.items) {
    if (!("str" in item)) continue;
    text += item.str + (item.hasEOL ? "\n" : "");
  }
  return text.replace(/[ \t]+\n/g, "\n").trim();
}
// The text layer of pages `from`–`to` (within the document), a paragraph
// break between pages – for flashcards from a page range
// (components/study/ai-cards.tsx). Scans without a text layer give "".
export async function pdfPagesText(src: string, from: number, to: number) {
  const doc = await loadPdf(src);
  const first = Math.max(1, Math.min(from, to, doc.numPages)),
    last = Math.min(doc.numPages, Math.max(from, to));
  const pages: string[] = [];
  for (let n = first; n <= last; n++) pages.push(await pageText(doc, n));
  return { text: pages.filter(Boolean).join("\n\n"), from: first, to: last, total: doc.numPages };
}
export const pdfPageCount = async (src: string) => (await loadPdf(src)).numPages;
// A PDF from this device, before it is uploaded (choosing pages for the
// whiteboard, #455): read here, never fetched. `primePdf` keeps it for the
// address it gets once uploaded, so it is not fetched again.
export async function loadPdfFile(file: Blob): Promise<PdfDocument> {
  return readPdf(new Uint8Array(await file.arrayBuffer()));
}
export function primePdf(src: string, doc: PdfDocument) {
  if (!documents.has(src)) documents.put(src, Promise.resolve(doc));
}
// A PDF that exists only in this browser (a mail's attachment, #1985), for
// the viewer: read from its bytes, never fetched. `release` once it is
// closed; a moment later, for pages still being drawn.
export function holdPdf(file: Blob) {
  const src = URL.createObjectURL(file);
  const doc = loadPdfFile(file);
  documents.put(src, doc);
  doc.catch(() => {}); // The viewer says so.
  const release = () =>
    void setTimeout(() => {
      documents.forget((at) => at === src);
      URL.revokeObjectURL(src);
      void doc.then((d) => d.loadingTask.destroy()).catch(() => {});
    }, 1000);
  return { src, release };
}
// A canvas draws one page at a time: a new size (zoom) cancels the
// drawing still in progress.
const drawing = new WeakMap<HTMLCanvasElement, { cancel: () => void }>();
// `width` in CSS pixels, drawn at the device pixel ratio (at most 2×);
// `ratio` 1 draws exactly `width` pixels wide (the whiteboard, #455).
export async function renderPage(doc: PdfDocument, number: number, canvas: HTMLCanvasElement, width: number, ratio?: number) {
  drawing.get(canvas)?.cancel();
  const page = await doc.getPage(number);
  const base = page.getViewport({ scale: 1 });
  const size = canvasSize(base, width, ratio ?? (window.devicePixelRatio || 1));
  const viewport = page.getViewport({ scale: size.scale });
  drawing.get(canvas)?.cancel();
  canvas.width = size.width;
  canvas.height = size.height;
  canvas.style.aspectRatio = `${base.width} / ${base.height}`;
  const task = page.render({ canvas, viewport });
  drawing.set(canvas, task);
  try {
    await task.promise;
  } catch (error) {
    if ((error as Error)?.name !== "RenderingCancelledException") throw error;
  } finally {
    if (drawing.get(canvas) === task) drawing.delete(canvas);
  }
}

export const stopDrawing = (canvas: HTMLCanvasElement) => drawing.get(canvas)?.cancel();

// The first page as a small preview. It takes the whole file: a folder of a
// hundred PDFs loads those near the screen, three at a time, and lets go of
// each once its page is drawn.
const thumbnailTurn = turns(3);
// From the edge of the screen, or of what scrolls in it (browsers that do not
// know `scrollMargin` load one as soon as it shows).
const THUMBNAIL_NEAR = { rootMargin: "300px 0px", scrollMargin: "300px 0px" };
export function PdfThumbnail({ src, width = 220 }: { src: string; width?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  const [near, setNear] = useState(false);
  const content = useFileContent(src);
  const wanted = `${src} ${width} ${content}`;
  const latest = useRef(wanted);
  const drawn = useRef("");
  useEffect(() => {
    latest.current = wanted;
    setFailed(false);
  }, [wanted]);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") return setNear(true);
    const observer = new IntersectionObserver((entries) => setNear(entries[entries.length - 1].isIntersecting), THUMBNAIL_NEAR);
    observer.observe(el);
    return () => observer.disconnect();
  }, [failed]);
  // `waiting`: still wanted when its turn comes, not scrolled past or gone.
  const draw = useCallback(
    async (waiting: () => boolean) => {
      const done = await thumbnailTurn();
      if (!waiting() || drawn.current === wanted) return done();
      const held = borrowPdf(src);
      try {
        const doc = await held.doc;
        if (!canvas.current || latest.current !== wanted) return;
        await renderPage(doc, 1, canvas.current, width);
        drawn.current = wanted;
      } catch {
        if (latest.current === wanted) setFailed(true);
      } finally {
        held.release();
        done();
      }
    },
    [src, width, wanted],
  );
  useEffect(() => {
    // `failed`: another file takes the place of one that did not load only
    // once its canvas is there.
    if (!near || failed || drawn.current === wanted) return;
    let waiting = true;
    void draw(() => waiting);
    return () => {
      waiting = false;
    };
  }, [near, failed, wanted, draw]);
  // A page is printed with the previews nobody has scrolled to as well.
  useEffect(() => preparePrint({ element: () => canvas.current, draw, done: () => drawn.current === wanted }), [draw, wanted]);
  // An upright A4 page until it is drawn: most are, and nothing moves then.
  return failed ? <FilePdf size={40} className="pdf-thumb-fallback" /> : <canvas ref={canvas} width={width} height={Math.round(width * Math.SQRT2)} className="pdf-thumb" />;
}

// A PDF block at full width (#1000): its name and size, the current page
// over the whole width (a click opens the viewer) and paging below it –
// "3 von 12" with buttons, ← and → on them. The file is only fetched once
// the block comes near the screen, and only the page shown is drawn, at
// the block's width (again when that changes). With `pages` ("Alle Seiten",
// #2001) its pages stand one below the other instead (pdf-pages.tsx).
// `named={false}`: its name and size stand above it already (a Nextcloud embed).
export function PdfInline({ src, title, pages = false, named = true }: { src: string; title: string; pages?: boolean; named?: boolean }) {
  const t = useT();
  const name = title || "PDF";
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(false);
  const [doc, setDoc] = useState<PdfDocument | null>(null);
  const [bytes, setBytes] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [drawn, setDrawn] = useState(false);
  const [page, setPage] = useState(1);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") return setNear(true);
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setNear(true);
        observer.disconnect();
      },
      { rootMargin: "600px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  // The width in steps of 50 px: resizing does not redraw on every pixel.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => el.clientWidth && setWidth(Math.max(100, Math.ceil(el.clientWidth / 50) * 50));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const content = useFileContent(src);
  useEffect(() => {
    if (!near) return;
    let alive = true;
    const held = borrowPdf(src);
    held.doc
      .then((loaded) => {
        if (!alive) return;
        setFailed(false);
        setDoc(loaded);
        // The size of the data pdf.js was given: known without a request.
        loaded.getDownloadInfo().then(
          (info) => alive && setBytes(info.length),
          () => {},
        );
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
      held.release();
    };
  }, [near, src, content]);
  const total = doc?.numPages ?? 0;
  const current = total ? Math.min(Math.max(1, page), total) : 1;
  useEffect(() => {
    if (!doc || !width || !canvas.current) return;
    let alive = true;
    renderPage(doc, current, canvas.current, width)
      .then(() => alive && setDrawn(true))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [doc, current, width]);
  const onDrawn = useCallback(() => setDrawn(true), []);
  const go = (to: number) => {
    if (total) setPage(Math.min(Math.max(1, to), total));
  };
  const keys = (event: ReactKeyboardEvent) => {
    if ((event.key !== "ArrowLeft" && event.key !== "ArrowRight") || !(event.target instanceof HTMLButtonElement)) return;
    event.preventDefault();
    event.stopPropagation();
    go(current + (event.key === "ArrowLeft" ? -1 : 1));
  };
  const open = () => openPdf(src, name, pages ? 1 : current);
  const place = <div className="pdf-inline-page" />;
  return (
    <div className="pdf-inline" ref={box} onKeyDown={keys} data-state={failed ? "failed" : drawn ? "ready" : "loading"}>
      <div className="pdf-inline-head">
        {named && (
          <>
            <FilePdf size={18} weight="duotone" className="pdf-inline-icon" aria-hidden />
            <span className="pdf-inline-name">{name}</span>
            {bytes !== null && <small className="pdf-inline-size">{sizeText(bytes)}</small>}
          </>
        )}
        <button type="button" className="pdf-inline-open" onClick={open} aria-label={t("Im PDF-Viewer öffnen", "Open in the PDF viewer")} title={t("Im PDF-Viewer öffnen", "Open in the PDF viewer")}>
          <ArrowsOut size={16} />
        </button>
      </div>
      {failed ? (
        <p className="pdf-inline-failed">
          {t("Das PDF ließ sich nicht anzeigen. Du kannst es herunterladen.", "The PDF could not be shown. You can download it.")}{" "}
          <a href={src} download={name}>
            {name}
          </a>
        </p>
      ) : pages ? (
        doc && width ? (
          <Suspense fallback={place}>
            <PdfPages doc={doc} width={width} name={name} onOpen={(at) => openPdf(src, name, at)} onDrawn={onDrawn} />
          </Suspense>
        ) : (
          place
        )
      ) : (
        <>
          <button type="button" className="pdf-inline-page" onClick={open} aria-label={t(`PDF „${name}“ öffnen`, `Open PDF “${name}”`)}>
            <canvas ref={canvas} className="pdf-inline-canvas" />
          </button>
          <div className="pdf-inline-nav">
            {total > 1 && (
              <button type="button" onClick={() => go(current - 1)} disabled={current <= 1} aria-label={t("Vorherige Seite", "Previous page")} title={t("Vorherige Seite", "Previous page")}>
                <CaretLeft size={16} />
              </button>
            )}
            <span className="pdf-inline-count" aria-live="polite">
              {total ? t(`${current} von ${total}`, `${current} of ${total}`) : " "}
            </span>
            {total > 1 && (
              <button type="button" onClick={() => go(current + 1)} disabled={current >= total} aria-label={t("Nächste Seite", "Next page")} title={t("Nächste Seite", "Next page")}>
                <CaretRight size={16} />
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

// Also a Nextcloud file loaded for the viewers (#1274, lib/nextcloud.ts)
// and an earlier version of a file (#1659).
export const fileLink = new RegExp(String.raw`^/api/(files/[\w-]+${VERSION_QUERY}|share/[\w-]+/files/[\w-]+|nextcloud/[0-9a-f]{32}|share/[\w-]+/nextcloud/[0-9a-f]{32})$`);
// The inline viewers of static PDF blocks at full width, by their element;
// unmounted once the element has left the page.
const inlineRoots = new Map<HTMLElement, Root>();
// The previews not drawn yet, and how to stop waiting for them.
const undrawn = new Map<HTMLElement, () => void>();
function onceNear(el: Element, then: () => void) {
  if (typeof IntersectionObserver === "undefined") return void then();
  const observer = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) return;
    observer.disconnect();
    then();
  }, THUMBNAIL_NEAR);
  observer.observe(el);
  return observer;
}
// Static PDF blocks (read-only pages, published pages) get their preview:
// the first page, or at full width (#1000) and with all pages (#2001) the
// inline viewer.
function decorate(root: ParentNode, locale: Locale) {
  for (const [host, inline] of inlineRoots)
    if (!host.isConnected) {
      inlineRoots.delete(host);
      inline.unmount();
    }
  for (const [canvas, stop] of undrawn) if (!canvas.isConnected) stop();
  for (const block of root.querySelectorAll<HTMLElement>(".pdf-block[data-pdf]:not([data-ready])")) {
    if (block.closest(".ProseMirror")) continue;
    block.dataset.ready = "true";
    const src = block.dataset.pdf || "";
    if (!fileLink.test(src)) continue;
    const display = fileBlockDisplay(block.dataset.display, "pdf");
    if (display !== "compact") {
      const host = document.createElement("div");
      host.className = "pdf-inline-host";
      block.prepend(host);
      const inline = createRoot(host);
      inline.render(
        <LocaleProvider locale={locale}>
          <PdfInline src={src} title={block.dataset.title || "PDF"} pages={display === "pages"} />
        </LocaleProvider>,
      );
      inlineRoots.set(host, inline);
      continue;
    }
    const canvas = document.createElement("canvas");
    canvas.className = "pdf-thumb";
    canvas.width = 260;
    canvas.height = Math.round(260 * Math.SQRT2);
    block.prepend(canvas);
    let drawing: Promise<void> | undefined;
    const draw = () =>
      (drawing ??= (async () => {
        const done = await thumbnailTurn();
        const held = borrowPdf(src);
        await held.doc.then((doc) => renderPage(doc, 1, canvas, 260)).catch(() => canvas.remove());
        held.release();
        done();
        stop();
      })());
    const observer = onceNear(canvas, draw);
    // Printed without having been seen, too.
    const printed = preparePrint({ element: () => canvas, draw });
    const stop = () => {
      observer?.disconnect();
      printed();
      undrawn.delete(canvas);
    };
    undrawn.set(canvas, stop);
  }
}

// The PDF a right-click or a long press is on: a PDF card (editor, read-only
// page), a link to a PDF in Flowplan, a file of the media library or a hit
// of the search ([data-pdf-src]).
function pdfAt(target: EventTarget | null): { src: string; title: string; element: HTMLElement } | null {
  const el = (target as Element | null)?.closest?.<HTMLElement>(".pdf-block[data-pdf], [data-pdf-src], a[href]");
  // A file of the media library has a menu of its own with this entry (#796).
  if (!el || el.closest("[data-own-menu]")) return null;
  if (el.matches(".pdf-block")) return fileLink.test(el.dataset.pdf || "") ? { src: el.dataset.pdf!, title: el.dataset.title || "PDF", element: el } : null;
  if (el.dataset.pdfSrc) return fileLink.test(el.dataset.pdfSrc) ? { src: el.dataset.pdfSrc, title: el.dataset.pdf || "PDF", element: el } : null;
  const href = el.getAttribute("href") || "";
  const title = el.dataset.pdf || el.textContent?.trim() || "";
  return fileLink.test(href) && (el.dataset.pdf || isPdfName(title)) ? { src: href, title: title || "PDF", element: el } : null;
}

export function PdfViewerHost() {
  const t = useT();
  const locale = useLocale();
  const localeRef = useRef(locale);
  useEffect(() => {
    localeRef.current = locale;
  }, [locale]);
  // "Im Seitenfenster öffnen" (#392): right-click, the context menu key or
  // a long press on a PDF – where the side panel can open (the app).
  const [menu, setMenu] = useState<{ x: number; y: number; src: string; title: string } | null>(null);
  useEffect(() => {
    const show = (found: ReturnType<typeof pdfAt>, x: number, y: number) => {
      if (!found) return false;
      // From the keyboard there is no pointer: next to the element.
      if (!x && !y) {
        const rect = found.element.getBoundingClientRect();
        x = rect.left + 12;
        y = rect.top + Math.min(rect.height, 40);
      }
      setMenu({ x, y, src: found.src, title: found.title });
      return true;
    };
    const context = (event: MouseEvent) => {
      if (event.defaultPrevented || !pdfPanelAvailable()) return;
      if (show(pdfAt(event.target), event.clientX, event.clientY)) event.preventDefault();
    };
    // Touch: held still for half a second; the click after it is dropped.
    let press: { id: number; x: number; y: number; timer: number } | null = null,
      swallow: { at: number; element: HTMLElement } | null = null;
    const cancel = () => {
      if (press) window.clearTimeout(press.timer);
      press = null;
    };
    const down = (event: PointerEvent) => {
      cancel();
      if (event.pointerType !== "touch" || !pdfPanelAvailable()) return;
      const found = pdfAt(event.target);
      if (!found) return;
      const { clientX: x, clientY: y } = event;
      press = { id: event.pointerId, x, y, timer: window.setTimeout(() => {
        press = null;
        if (show(found, x, y)) swallow = { at: Date.now(), element: found.element };
      }, 550) };
    };
    const move = (event: PointerEvent) => {
      if (press && press.id === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) cancel();
    };
    // Only the click the held finger lets go on – not a tap in the menu.
    const click = (event: MouseEvent) => {
      const held = swallow;
      swallow = null;
      if (!held || Date.now() - held.at > 1500 || !held.element.contains(event.target as Node)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    document.addEventListener("contextmenu", context);
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointermove", move, true);
    document.addEventListener("pointerup", cancel, true);
    document.addEventListener("pointercancel", cancel, true);
    document.addEventListener("click", click, true);
    return () => {
      cancel();
      document.removeEventListener("contextmenu", context);
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointermove", move, true);
      document.removeEventListener("pointerup", cancel, true);
      document.removeEventListener("pointercancel", cancel, true);
      document.removeEventListener("click", click, true);
    };
  }, []);
  // Links to PDFs in Flowplan open the viewer instead of downloading.
  // In text being edited only with ⌘/Ctrl, so clicking still places the caret.
  useEffect(() => {
    const click = (event: MouseEvent) => {
      if (event.button !== 0 || event.defaultPrevented) return;
      const link = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!link) return;
      const href = link.getAttribute("href") || "";
      const block = link.closest<HTMLElement>(".pdf-block");
      // A link to a page of a PDF (the caption of a region taken from the
      // side panel, #392): the panel at that page.
      const [file, hash = ""] = href.split("#");
      const page = /^pdf-page=(\d{1,6})$/.exec(hash)?.[1];
      if (page && fileLink.test(file)) {
        // Also in text being edited (like other links there).
        event.preventDefault();
        openPdfPanel(file, link.dataset.pdf || pdfTitleOf(link.textContent || ""), Number(page));
        return;
      }
      const title = link.dataset.pdf || block?.dataset.title || link.textContent?.trim() || "PDF";
      if (!fileLink.test(href) || !(link.dataset.pdf || block || isPdfName(title))) return;
      if (link.closest("[contenteditable=true]") && !(event.metaKey || event.ctrlKey)) return;
      event.preventDefault();
      openPdf(href, title);
    };
    document.addEventListener("click", click, true);
    decorate(document, localeRef.current);
    // Only added content that brings a PDF block along (not every edit).
    const observer = new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.addedNodes)
          if (node instanceof HTMLElement && (node.matches(".pdf-block") || node.querySelector(".pdf-block"))) {
            decorate(document, localeRef.current);
            return;
          }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      document.removeEventListener("click", click, true);
      observer.disconnect();
    };
  }, []);
  // Unsaved ink is saved before Back closes the viewer (#1639).
  const beforeBack = useRef<(() => Promise<boolean>) | null>(null);
  const [open, setOpen] = useViewerEntry<{ src: string; title: string; page?: number; n: number }>(beforeBack);
  // The side panel: kept while it is open, with the PDF it shows (another
  // one replaces it, the same one goes to the page asked for).
  const [panel, setPanel] = useState<{ src: string; title: string; page?: number; n: number } | null>(null);
  useEffect(() => {
    let n = 0;
    type Detail = { src: string; title: string; page?: number };
    const show = (event: Event) => {
      const detail = (event as CustomEvent<Detail>).detail;
      if (!fileLink.test(detail?.src || "")) return;
      // A new viewer each time (fresh zoom, page and ink).
      setOpen({ src: detail.src, title: detail.title, page: detail.page, n: ++n });
    };
    const side = (event: Event) => {
      const detail = (event as CustomEvent<Detail>).detail;
      if (!fileLink.test(detail?.src || "")) return;
      if (!pdfPanelAvailable()) return setOpen({ src: detail.src, title: detail.title, page: detail.page, n: ++n });
      setPanel({ src: detail.src, title: detail.title || "PDF", page: detail.page, n: ++n });
    };
    window.addEventListener(EVENT, show);
    window.addEventListener(PANEL_EVENT, side);
    return () => {
      window.removeEventListener(EVENT, show);
      window.removeEventListener(PANEL_EVENT, side);
    };
  }, [setOpen]);
  return (
    <>
      {menu && (
        <ViewerLayer>
          <Suspense fallback={null}>
            <ContextMenu
              x={menu.x}
              y={menu.y}
              label={menu.title}
              onClose={() => setMenu(null)}
              items={[
                { icon: <SidebarSimple />, label: t("Im Seitenfenster öffnen", "Open in side panel"), run: () => openPdfPanel(menu.src, menu.title) },
                { icon: <ArrowsOut />, label: t("Im PDF-Viewer öffnen", "Open in the PDF viewer"), run: () => openPdf(menu.src, menu.title) },
              ]}
            />
          </Suspense>
        </ViewerLayer>
      )}
      {panel && (
        // The side panel loads beside the page, nothing over it; only when
        // it cannot load does its card stand over the page (#725).
        <Suspense fallback={null}>
          <PdfPanel src={panel.src} title={panel.title} page={panel.page} request={panel.n} onClose={() => setPanel(null)} />
        </Suspense>
      )}
      {open && (
        <ViewerLayer>
          <Suspense fallback={<ViewerLoading title={open.title} onClose={() => setOpen(null)} />}>
            <PdfViewerDialog key={open.n} src={open.src} title={open.title} page={open.page} onClose={() => setOpen(null)} beforeBack={beforeBack} />
          </Suspense>
        </ViewerLayer>
      )}
    </>
  );
}
// The PDF's name from a caption "Name.pdf, S. 3" / "Name.pdf, p. 3".
const pdfTitleOf = (caption: string) => caption.trim().replace(/,\s*\S+\s*\d+\s*$/, "") || "PDF";
