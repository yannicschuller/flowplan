"use client";
// A PDF read and drawn with pdf.js: one loaded document per file, its pages
// on canvases, the first one as a preview (PdfThumbnail) and a block at full
// width (PdfInline, #1000: one page at a time with paging). Opening one, its
// links and blocks: pdf-viewer.tsx, which is in the root layout – therefore it
// loads this file only where a PDF is drawn.
import { Suspense, lazy, useCallback, useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { loadView } from "@/components/load-view";
import { ArrowsOut, CaretLeft, CaretRight, FilePdf } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { sizeText } from "@/lib/size-text";
import { canvasSize } from "@/lib/ink/coords";
import { fileIdOf } from "@/lib/file-cells";
import { fileContentChanged, onFileContent, useFileContent } from "./file-content";
import { sharedDocuments } from "@/lib/shared-documents";
import { turns } from "@/lib/turns";
import { preparePrint } from "./print-ready";
import { downloadBytes } from "@/lib/download-bytes";
import { inPieces, PdfPieces, PIECE_BYTES, PiecesError, type PieceTrouble } from "@/lib/pdf-pieces";
import type { Progress } from "@/lib/progress-fetch";
import { openPdf, THUMBNAIL_NEAR, type PdfDocument } from "./pdf-viewer";

// A block with all its pages (#2001).
const PdfPages = lazy(() => loadView(() => import("./pdf-pages")));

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
async function pdfTask(source: { data: Uint8Array } | { pieces: PdfPieces; head: Uint8Array }) {
  const lib = await pdfjs();
  let given;
  if ("data" in source) given = source;
  else {
    const { pieces, head } = source;
    const range = new lib.PDFDataRangeTransport(pieces.total, head);
    range.requestDataRange = (begin, end) => pieces.ask(begin, end);
    range.abort = () => pieces.stop();
    pieces.onPiece = (begin, bytes) => range.onDataRange(begin, bytes);
    pieces.onRest = (bytes) => range.onDataProgressiveRead(bytes);
    // Nothing that no page shown needs.
    given = { range, rangeChunkSize: PIECE_BYTES, disableAutoFetch: true };
  }
  return lib.getDocument({
    ...given,
    cMapUrl: "/pdfjs/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: "/pdfjs/standard_fonts/",
    wasmUrl: "/pdfjs/wasm/",
    // Named here, it is not a document's own: closing one would end the
    // connection to the worker for a document that loads meanwhile.
    worker: lib.PDFWorker.create({ port: lib.GlobalWorkerOptions.workerPort ?? undefined }),
  });
}
const readPdf = async (data: Uint8Array): Promise<PdfDocument> => (await pdfTask({ data })).promise;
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
// Those read in pieces (lib/pdf-pieces.ts): large files the server gives parts
// of. The first page shows when what it needs is there.
const piecesOf = new WeakMap<PdfDocument, PdfPieces>();
async function fetchPdf(src: string) {
  // A new version may come while the first pieces of one are on their way.
  for (let left = 2; ; left--)
    try {
      return await openPdfAt(src);
    } catch (error) {
      if (!(error instanceof PiecesError && error.trouble === "changed") || !left) throw error;
    } finally {
      setArriving(src, null);
    }
}
async function openPdfAt(src: string) {
  const response = await fetch(src, { credentials: "same-origin" });
  if (!response.ok) throw new Error(String(response.status));
  // Loads meanwhile.
  pdfjs().catch(() => {});
  const parts = inPieces(response);
  if (!parts) {
    const data = new Uint8Array(await downloadBytes(response, (progress) => setArriving(src, progress)));
    setArriving(src, { loaded: data.length, total: data.length });
    return await readPdf(data);
  }
  const pieces = new PdfPieces(src, parts.total, parts.content, parts.kept);
  // How much the first page takes is not known: no total.
  pieces.onBytes = (loaded) => setArriving(src, { loaded, total: 0 });
  let task: Awaited<ReturnType<typeof pdfTask>> | undefined;
  try {
    task = await pdfTask({ pieces, head: await pieces.head(response) });
    const doc: PdfDocument = await pieces.until(task.promise);
    pieces.onBytes = null;
    piecesOf.set(doc, pieces);
    pieces.subscribe(() => {
      if (pieces.trouble !== "changed") return;
      documents.forget((at) => at === src);
      const id = fileIdOf(src);
      if (id) fileContentChanged(id);
    });
    return doc;
  } catch (error) {
    pieces.stop();
    void task?.destroy();
    throw error;
  }
}
// What pdf.js does with a document: it ends with an error when a part of the
// file cannot be had. Asked for again later, the part is asked for again.
export const withParts = <T,>(doc: PdfDocument, work: Promise<T>): Promise<T> => piecesOf.get(doc)?.until(work) ?? work;
// Resolves once parts that could not be had are asked for again.
export const partsAgain = (doc: PdfDocument) =>
  new Promise<void>((resolve) => {
    const pieces = piecesOf.get(doc);
    const off = pieces?.subscribe(() => {
      if (pieces.trouble) return;
      off?.();
      resolve();
    });
    if (pieces && !pieces.trouble) (off?.(), resolve());
  });
const never = () => () => {};
// Parts of the document shown are missing and could not be had.
export const usePdfTrouble = (doc: PdfDocument | null): PieceTrouble | null =>
  useSyncExternalStore((doc && piecesOf.get(doc)?.subscribe) || never, () => (doc && piecesOf.get(doc)?.trouble) || null, () => null);
// False: the document has to be opened again.
export const retryParts = (doc: PdfDocument) => piecesOf.get(doc)?.retry() ?? false;
// Where all of the file will be needed, or may be: the parts that are not
// there yet come one after the other, until they have or `release`.
export const holdParts = (doc: PdfDocument) => piecesOf.get(doc)?.hold() ?? { done: Promise.resolve(), release: () => {} };
// For who reads on: not with an offline copy, which takes the whole file
// itself, nor where the connection is to be spared.
export function restMeanwhile(doc: PdfDocument) {
  const saving = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
  if (saving || piecesOf.get(doc)?.kept) return () => {};
  const { done, release } = holdParts(doc);
  done.catch(() => {});
  return release;
}
export async function allParts(doc: PdfDocument) {
  const held = holdParts(doc);
  await held.done.finally(held.release);
}
export async function pdfData(doc: PdfDocument): Promise<Uint8Array> {
  await allParts(doc);
  return doc.getData();
}
// Whether pages of it may take a moment to arrive.
export const hasParts = (doc: PdfDocument) => piecesOf.has(doc);
export const pdfBytes = async (doc: PdfDocument) => piecesOf.get(doc)?.total ?? (await doc.getDownloadInfo()).length;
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
  for (let n = first; n <= last; n++) pages.push(await withParts(doc, pageText(doc, n)));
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
  const page = await withParts(doc, doc.getPage(number));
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
    await withParts(doc, task.promise);
  } catch (error) {
    if (error instanceof PiecesError) task.cancel();
    if ((error as Error)?.name !== "RenderingCancelledException") throw error;
  } finally {
    if (drawing.get(canvas) === task) drawing.delete(canvas);
  }
}

export const stopDrawing = (canvas: HTMLCanvasElement) => drawing.get(canvas)?.cancel();

// The first page as a small preview. Small files are loaded whole for it: a
// folder of a hundred PDFs loads those near the screen, three at a time, and
// lets go of each once its page is drawn.
export const thumbnailTurn = turns(3);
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
  const [tries, setTries] = useState(0);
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
        pdfBytes(loaded).then(
          (size) => alive && setBytes(size),
          () => {},
        );
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
      held.release();
    };
  }, [near, src, content, tries]);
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
  }, [doc, current, width, tries]);
  const again = () => {
    setFailed(false);
    setDrawn(false);
    setTries((n) => n + 1);
  };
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
          <button type="button" className="button compact" onClick={again}>
            {t("Erneut versuchen", "Try again")}
          </button>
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
