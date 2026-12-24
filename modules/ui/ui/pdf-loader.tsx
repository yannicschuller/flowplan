"use client";
// The pdf.js loader of the PDF viewer (modules/pdf/ui/pdf-viewer.tsx), which
// previews and the viewer share: loading a document, drawing a page, the
// first page as a thumbnail, a PDF block at full width (PdfInline), and
// the requests to the viewer host: openPdf() and openPdfPanel(), with the
// event the annotations send when they were saved.
import { useCallback, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useAbortableTask } from "./use-abortable-task";
import { ArrowsOut, CaretLeft, CaretRight, FilePdf } from "@phosphor-icons/react";
import { useNearOnce, useResizeMeasure } from "@/modules/ui/ui/observer-effects";
import { useT } from "@/modules/i18n/ui/i18n";
import { sizeText } from "@/modules/shared/size-text";
import { fileIdOf } from "@/modules/shared/file-cells";
import { onFileContent, useFileContent } from "./file-content";
import { canvasSize } from "@/modules/shared/ink/coords";
import { SIDE_DOCK_ROOT } from "@/modules/ui/side-panel";

export type PdfDocument = import("pdfjs-dist").PDFDocumentProxy;
export const EVENT = "flowplan:pdf";

// Sent with { src } when the annotations of a PDF were saved
// (pdf-annotations.tsx): PDFs on whiteboards show them (#455).
export const PDF_INK_EVENT = "flowplan:pdf-ink";
export const PANEL_EVENT = "flowplan:pdf-panel";

export function openPdf(src: string, title: string, page?: number) {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { src, title, page } }));
}
// "Im Seitenfenster öffnen": the PDF beside the page (in the app's shell;
// elsewhere the viewer opens), at `page` when given.
export function openPdfPanel(src: string, title: string, page?: number) {
  window.dispatchEvent(new CustomEvent(PANEL_EVENT, { detail: { src, title, page } }));
}
// Whether the side panel can open here (the app's shell has its place).
export const pdfPanelAvailable = () => typeof document !== "undefined" && !!document.getElementById(SIDE_DOCK_ROOT);

let library: Promise<typeof import("pdfjs-dist")> | null = null;
function pdfjs() {
  // Only in the browser. The server's build drops this branch
  // (`typeof window` is known there): it would otherwise resolve pdf.js and
  // its worker against the server's external pdfjs-dist ("can't be
  // external"), for a render that never loads them.
  if (typeof window !== "undefined")
    library ??= import("pdfjs-dist/legacy/build/pdf.mjs").then((lib): typeof import("pdfjs-dist") => {
      lib.GlobalWorkerOptions.workerPort = new Worker(
        new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url),
        { type: "module" },
      );
      return lib;
    });
  return library ?? Promise.reject(new Error("pdf.js runs in the browser only."));
}
// One loaded document per file, shared by previews and the viewer.
const documents = new Map<string, Promise<PdfDocument>>();
// A new version of the file (#1659): read again.
onFileContent((id) => {
  for (const src of documents.keys()) if (fileIdOf(src)?.toLowerCase() === id) documents.delete(src);
});
export function loadPdf(src: string) {
  let doc = documents.get(src);
  if (!doc) {
    doc = (async () => {
      const response = await fetch(src, { credentials: "same-origin" });
      if (!response.ok) throw new Error(String(response.status));
      const data = new Uint8Array(await response.arrayBuffer());
      const lib = await pdfjs();
      return lib.getDocument({
        data,
        cMapUrl: "/pdfjs/cmaps/",
        cMapPacked: true,
        standardFontDataUrl: "/pdfjs/standard_fonts/",
        wasmUrl: "/pdfjs/wasm/",
      }).promise;
    })();
    doc.catch(() => documents.delete(src));
    documents.set(src, doc);
  }
  return doc;
}
// The text layer of pages `from`–`to` (within the document), a paragraph
// break between pages – for flashcards from a page range
// (modules/study/ui/ai-cards.tsx). Scans without a text layer give "".
export async function pdfPagesText(src: string, from: number, to: number) {
  const doc = await loadPdf(src);
  const first = Math.max(1, Math.min(from, to, doc.numPages)),
    last = Math.min(doc.numPages, Math.max(from, to));
  const pages: string[] = [];
  for (let n = first; n <= last; n++) {
    const content = await (await doc.getPage(n)).getTextContent();
    let text = "";
    for (const item of content.items) {
      if (!("str" in item)) continue;
      text += item.str + (item.hasEOL ? "\n" : "");
    }
    pages.push(text.replace(/[ \t]+\n/g, "\n").trim());
  }
  return { text: pages.filter(Boolean).join("\n\n"), from: first, to: last, total: doc.numPages };
}
export const pdfPageCount = async (src: string) => (await loadPdf(src)).numPages;
// A PDF from this device, before it is uploaded (choosing pages for the
// whiteboard, #455): read here, never fetched. `primePdf` keeps it for the
// address it gets once uploaded, so it is not fetched again.
export async function loadPdfFile(file: Blob): Promise<PdfDocument> {
  const data = new Uint8Array(await file.arrayBuffer());
  const lib = await pdfjs();
  return lib.getDocument({
    data,
    cMapUrl: "/pdfjs/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: "/pdfjs/standard_fonts/",
    wasmUrl: "/pdfjs/wasm/",
  }).promise;
}
export function primePdf(src: string, doc: PdfDocument) {
  if (!documents.has(src)) documents.set(src, Promise.resolve(doc));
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
    if ((error instanceof Error ? error.name : undefined) !== "RenderingCancelledException") throw error;
  } finally {
    if (drawing.get(canvas) === task) drawing.delete(canvas);
  }
}

// The first page as a small preview.
export function PdfThumbnail({ src, width = 220 }: { src: string; width?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  const draw = useCallback(async (signal: AbortSignal) => {
    const doc = await loadPdf(src);
    if (!signal.aborted && canvas.current) await renderPage(doc, 1, canvas.current, width);
  }, [src, width]);
  useAbortableTask(draw, { revision: useFileContent(src), onStart: () => setFailed(false), onError: () => setFailed(true) });
  return failed ? <FilePdf size={40} className="pdf-thumb-fallback" /> : <canvas ref={canvas} className="pdf-thumb" />;
}

// A PDF block at full width (#1000): its name and size, the current page
// over the whole width (a click opens the viewer) and paging below it –
// "3 von 12" with buttons, ← and → on them. The file is only fetched once
// the block comes near the screen, and only the page shown is drawn, at
// the block's width (again when that changes).
export function PdfInline({ src, title }: { src: string; title: string }) {
  const t = useT();
  const name = title || "PDF";
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const near = useNearOnce(box, { rootMargin: "600px 0px", fallback: "show" });
  const [doc, setDoc] = useState<PdfDocument | null>(null);
  const [bytes, setBytes] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [drawn, setDrawn] = useState(false);
  const [page, setPage] = useState(1);
  const [width, setWidth] = useState(0);
  // The width in steps of 50 px: resizing does not redraw on every pixel.
  useResizeMeasure(box, el => {
    if (el.clientWidth) setWidth(Math.max(100, Math.ceil(el.clientWidth / 50) * 50));
  });
  const load = useCallback(async (signal: AbortSignal) => {
    if (!near) return;
    const loaded = await loadPdf(src);
    if (signal.aborted) return;
    setFailed(false);
    setDoc(loaded);
    // The size of the data pdf.js was given: known without a request.
    loaded.getDownloadInfo().then(
      (info) => !signal.aborted && setBytes(info.length),
      () => !signal.aborted && setBytes(null),
    );
  }, [near, src]);
  useAbortableTask(load, { revision: useFileContent(src), onError: () => setFailed(true) });
  const total = doc?.numPages ?? 0;
  const current = total ? Math.min(Math.max(1, page), total) : 1;
  const drawPage = useCallback(async () => {
    if (!doc || !width || !canvas.current) return false;
    await renderPage(doc, current, canvas.current, width);
    return true;
  }, [doc, current, width]);
  useAbortableTask(drawPage, {
    onSuccess: (done) => {
      if (done) setDrawn(true);
    },
    onError: () => setFailed(true),
  });
  const go = (to: number) => {
    if (total) setPage(Math.min(Math.max(1, to), total));
  };
  const keys = (event: ReactKeyboardEvent) => {
    if ((event.key !== "ArrowLeft" && event.key !== "ArrowRight") || !(event.target instanceof HTMLButtonElement)) return;
    event.preventDefault();
    event.stopPropagation();
    go(current + (event.key === "ArrowLeft" ? -1 : 1));
  };
  const open = () => openPdf(src, name, current);
  return (
    <div className="pdf-inline flex flex-col gap-fixed-8 box-border w-full p-[theme(--spacing-fixed-8)_theme(--spacing-fixed-12)_theme(--spacing-fixed-8)] [background:var(--surface)] text-foreground [line-height:1.4]" ref={box} onKeyDown={keys} data-state={failed ? "failed" : drawn ? "ready" : "loading"}>
      <div className="pdf-inline-head flex items-center gap-fixed-8 min-w-[0] [font-size:var(--text-md)]">
        <FilePdf size={18} weight="duotone" className="pdf-inline-icon" aria-hidden />
        <span className="pdf-inline-name min-w-[0] overflow-hidden [font-weight:550] text-ellipsis whitespace-nowrap">{name}</span>
        {bytes !== null && <small className="pdf-inline-size shrink-0 text-muted-foreground [font-size:var(--text-sm)]">{sizeText(bytes)}</small>}
        <button type="button" className="pdf-inline-open ml-auto" onClick={open} aria-label={t("Im PDF-Viewer öffnen", "Open in the PDF viewer")} title={t("Im PDF-Viewer öffnen", "Open in the PDF viewer")}>
          <ArrowsOut size={16} />
        </button>
      </div>
      {failed ? (
        <p className="pdf-inline-failed m-[0] text-muted-foreground [font-size:var(--text-md)]">
          {t("Das PDF ließ sich nicht anzeigen. Du kannst es herunterladen.", "The PDF could not be shown. You can download it.")}{" "}
          <a href={src} download={name}>
            {name}
          </a>
        </p>
      ) : (
        <>
          <button type="button" className="pdf-inline-page flex justify-center p-[0]" onClick={open} aria-label={t(`PDF „${name}“ öffnen`, `Open PDF “${name}”`)}>
            <canvas ref={canvas} className="pdf-inline-canvas w-auto h-auto max-w-full max-h-[75vh] rounded-(--radius-sm) [background:theme(--color-white)] [box-shadow:theme(--pdf-inline-shadow)]" />
          </button>
          <div className="pdf-inline-nav flex items-center justify-center gap-fixed-10 min-h-fixed-32 text-muted-foreground [font-size:var(--text-sm)] [font-variant-numeric:tabular-nums]">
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
