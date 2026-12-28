"use client";
// The PDF viewer (opened by openPdf() through PdfViewerHost in
// pdf-viewer.tsx): all pages, zoom, download, and – for who may edit the page
// the file belongs to – writing on the PDF with the ink engine
// (modules/notebooks/ui/ink, modules/notebooks/ink/README.md). Loaded on first use.
import { useCallback, useImperativeHandle, useRef, useState } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import {
  ArrowsOut,
  Cards,
  ClockCounterClockwise,
  DownloadSimple,
  FileArrowDown,
  FilePdf,
  ListBullets,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
  PencilSimple,
  PencilSimpleLine,
  X,
} from "@phosphor-icons/react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useResizeMeasure } from "@/modules/ui/ui/observer-effects";
import { useT } from "@/modules/i18n/ui/i18n";
import { cn } from "@/modules/ui/cn";
import { openFileVersions } from "@/modules/files/ui/file-version-requests";
import { renameFileAsk, useFileRename } from "@/modules/files/ui/file-rename";
import { useInkShortcuts } from "@/modules/notebooks/ui/ink/use-ink-editor";
import { loadPdf, type PdfDocument } from "@/modules/ui/ui/pdf-loader";
import { AnnotateBar, currentPageOf, PAGE_SELECTOR, PdfNotice, scrollToPage, scrollToPlace, useFirstPageSize, usePdfAnnotations, ViewerPage } from "./pdf-annotations";
import { useViewerDialog } from "@/modules/ui/ui/use-viewer-dialog";
import type { BeforeBack } from "@/modules/ui/ui/use-viewer-entry";
import { PDF_CONTENTS, PdfOutlineList, PdfPageLinks, usePdfOutline } from "@/modules/ui/ui/pdf-links";
import type { PdfPlace } from "@/modules/shared/pdf-links";
import { stepZoom } from "@/modules/shared/pinch-zoom";
import { usePinchZoom } from "@/modules/notebooks/ui/use-pinch-zoom";
import { shortcutLetter } from "@/modules/ui/keymap";
import { flashcardsAiAvailable, openFlashcardsAi } from "@/modules/ui/ui/flashcards-ai";

// "Lernkarten erstellen" (#342, modules/ui/ui/flashcards-ai.ts): this PDF
// and the page shown as the source – the range can be changed there.
// Offered when the workspace says the feature is usable and the PDF is a
// file of the workspace (not a shared link's).
const fileIdOf = (src: string) => /^\/api\/files\/([\w-]+)$/.exec(src)?.[1] || null;

// Zoom of the pages, relative to the window width: buttons and keys step,
// two fingers and trackpads zoom freely (as in notebooks).
const ZOOMS = { min: 0.5, max: 3, step: 0.25 };

// A button of the bar: light on the dark bar, also after a tap.
const BAR_ICON = cn(
  "icon-button text-pdf-bar-text hover:bg-pdf-hover hover:bg-position-[initial] touch-hover:bg-pdf-hover touch-hover:bg-position-[initial]",
);
// "Anmerken", "Lernkarten erstellen": an icon only on a phone.
const BAR_BUTTON = cn(
  "mr-1.5 flex h-8.5 items-center gap-1.5 rounded-[0.5rem] bg-pdf-button bg-position-[initial] px-3 py-0 text-md font-semibold text-pdf-bar-text hover:bg-pdf-button-hover touch-hover:bg-pdf-button-hover phone-sheet:px-2.25",
);

export default function PdfViewerDialog({ src, title: given, page: startPage, onClose, beforeBack }: { src: string; title: string; page?: number; onClose: () => void; beforeBack?: BeforeBack }) {
  const t = useT();
  // "Umbenennen" (#1138) for those who may edit the file's page.
  const renamable = useFileRename(src);
  const [renamed, setRenamed] = useState<string | null>(null);
  const title = renamed ?? given;
  const [doc, setDoc] = useState<PdfDocument | null>(null);
  const [error, setError] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [fitWidth, setFitWidth] = useState(800);
  const [current, setCurrent] = useState(1);
  const scroller = useRef<HTMLDivElement>(null);
  // Ink on the PDF (pdf-annotations.tsx): loaded with the viewer, editable
  // for who may edit the page the file belongs to.
  const [annotating, setAnnotating] = useState(false);
  const ann = usePdfAnnotations(src, title, annotating);
  const { editor, ink, save, saveOrDiscard, notice, setNotice } = ann;
  const [cards, setCards] = useState(false);
  useInkShortcuts(editor, annotating);
  async function finish() {
    if (!(await saveOrDiscard())) return;
    editor.setSelection(null);
    setAnnotating(false);
  }
  const inkSaved = async () => !annotating || (await saveOrDiscard());
  // Back closes as the button does (#1639): with the ink saved.
  useImperativeHandle(beforeBack, () => inkSaved);
  async function close() {
    if (!(await inkSaved())) return false;
    setAnnotating(false);
    onClose();
    return true;
  }
  // The viewer closes (ink saved first) and the dialog opens over the page.
  async function createCards() {
    const fileId = fileIdOf(src);
    if (!fileId) return;
    if (!(await inkSaved())) return;
    const pages = { from: current, to: current };
    onClose();
    openFlashcardsAi({ file: { id: fileId, name: title || "PDF", pages } });
  }
  const load = useCallback(() => loadPdf(src), [src]);
  useAbortableTask(load, {
    revision: ann.content,
    onStart: () => setCards(!!fileIdOf(src) && flashcardsAiAvailable()),
    onSuccess: setDoc,
    onError: () => setError(true),
  });
  // Keys, focus in and back to the opener, the page held (#727).
  const dialog = useViewerDialog((event) => {
    if (event.defaultPrevented) return;
    if (event.key === "Escape") close().catch(() => console.warn("PDF viewer close failed"));
    // ⌘/Ctrl+S saves annotations being written that are not saved yet
    // (#723) – otherwise it does nothing: no empty version, no error for
    // who may not write on the PDF, and no browser "Save page" either.
    if ((event.metaKey || event.ctrlKey) && shortcutLetter(event) === "s") {
      event.preventDefault();
      if (annotating && editor.dirty && ink?.canEdit) save().catch(() => console.warn("PDF annotation save failed"));
    }
    if ((event.metaKey || event.ctrlKey) && (event.key === "+" || event.key === "=")) {
      event.preventDefault();
      setZoom((z) => stepZoom(z, 1, ZOOMS.step, ZOOMS));
    }
    if ((event.metaKey || event.ctrlKey) && event.key === "-") {
      event.preventDefault();
      setZoom((z) => stepZoom(z, -1, ZOOMS.step, ZOOMS));
    }
  });
  // Pages fit the width of the pages area (at most 900 px), times the
  // zoom – measured whenever it changes (#728): with the window, and when
  // the scrollbar comes with the pages.
  useResizeMeasure(scroller, (el) => setFitWidth(Math.max(120, Math.min(900, (el.clientWidth || window.innerWidth) - 32))));
  // Pages not drawn yet take page 1's proportions (#728), so a jump to a
  // page lands on it.
  const placeholder = useFirstPageSize(doc);
  const onScroll = () => setCurrent(currentPageOf(scroller.current));
  // Opened at a page (a link to it, #392): there once the pages are laid
  // out in their proportions.
  useSubscription(() => {
    const frame = doc && placeholder !== undefined && startPage && startPage >= 2
      ? requestAnimationFrame(() => scrollToPage(scroller.current, Math.min(startPage, doc.numPages)))
      : undefined;
    return () => { if (frame !== undefined) cancelAnimationFrame(frame); };
  }, [doc, placeholder, startPage]);
  // Two fingers (also while the pen draws, pen-only or not) and trackpads
  // zoom anchored where they pinch, and two fingers pan (use-pinch-zoom.ts).
  const pagesBox = useRef<HTMLDivElement>(null);
  usePinchZoom({ scroller, content: pagesBox, sheetSelector: PAGE_SELECTOR, zoom, setZoom, limits: ZOOMS });
  const width = Math.round(fitWidth * zoom);
  const { annotated, exporting, pageInk } = ann;
  // Links and contents (#813): a link jumps while not annotating (the pen
  // takes the page then); the contents open beside the pages.
  const outline = usePdfOutline(doc);
  const [contents, setContents] = useState(false);
  const go = (place: PdfPlace) => {
    if (doc) scrollToPlace(scroller.current, doc, place).catch(() => console.warn("PDF link navigation failed"));
  };
  return (
    <div
      className="pdf-viewer position-fixed inset-0 z-(--z-viewer) flex animate-fade-in flex-col bg-pdf-backdrop pr-(--safe-right) pb-(--safe-bottom) pl-(--safe-left) focus:[outline:none] print:hidden"
      role="dialog" aria-modal="true" aria-label={title || "PDF"} ref={dialog} tabIndex={-1}>
      <header data-window-bar="" className="flex min-h-13 items-center gap-2.5 border-b border-b-pdf-bar-line bg-pdf-bar pt-[calc(0.375rem+var(--safe-top))] pr-3 pb-1.5 pl-4 text-pdf-bar-text">
        <FilePdf size={20} className="shrink-0 text-pdf-icon" />
        <strong className="min-w-0 truncate text-base" title={title}>
          {title || "PDF"}
        </strong>
        {doc && (
          <span className="shrink-0 text-md text-pdf-bar-muted tabular-nums phone-sheet:hidden">
            {t(`Seite ${current} von ${doc.numPages}`, `Page ${current} of ${doc.numPages}`)}
          </span>
        )}
        <span className="no-select ml-auto flex items-center gap-0.5">
          {ink?.canEdit && doc && !annotating && (
            <button type="button" className={BAR_BUTTON} onClick={() => setAnnotating(true)} title={t("Mit Stift, Textmarker und Text anmerken", "Mark up with pen, highlighter and text")}>
              <PencilSimpleLine size={18} />
              <span className="phone-sheet:hidden">{t("Anmerken", "Annotate")}</span>
            </button>
          )}
          {cards && doc && !annotating && (
            <button
              type="button"
              className={BAR_BUTTON}
              onClick={() => { createCards().catch(() => console.warn("PDF viewer action failed")); }}
              aria-label={t("Lernkarten erstellen", "Create flashcards")}
              title={t(`Lernkarten mit KI aus Seite ${current} oder weiteren Seiten erstellen`, `Create flashcards with AI from page ${current} or more pages`)}
            >
              <Cards size={18} />
              <span className="phone-sheet:hidden">{t("Lernkarten erstellen", "Create flashcards")}</span>
            </button>
          )}
          {outline.length > 0 && (
            <button
              type="button"
              className={cn(BAR_ICON, contents && "bg-pdf-toggle bg-position-[initial]")}
              aria-pressed={contents}
              aria-label={t("Inhalt", "Contents")}
              title={t("Inhaltsverzeichnis des PDFs", "The PDF's table of contents")}
              onClick={() => setContents((on) => !on)}
            >
              <ListBullets size={18} />
            </button>
          )}
          <button type="button" className={BAR_ICON} aria-label={t("Verkleinern", "Zoom out")} title={t("Verkleinern", "Zoom out")} onClick={() => setZoom((z) => stepZoom(z, -1, ZOOMS.step, ZOOMS))}>
            <MagnifyingGlassMinus size={18} />
          </button>
          <span className="pdf-viewer-zoom min-w-11.5 text-center text-sm text-pdf-bar-muted tabular-nums phone-sheet:hidden">{Math.round(zoom * 100)} %</span>
          <button type="button" className={BAR_ICON} aria-label={t("Vergrößern", "Zoom in")} title={t("Vergrößern", "Zoom in")} onClick={() => setZoom((z) => stepZoom(z, 1, ZOOMS.step, ZOOMS))}>
            <MagnifyingGlassPlus size={18} />
          </button>
          <button type="button" className={cn(BAR_ICON, "phone-sheet:hidden")} aria-label={t("An Breite anpassen", "Fit to width")} title={t("An Breite anpassen", "Fit to width")} onClick={() => setZoom(1)}>
            <ArrowsOut size={18} />
          </button>
          <a className={BAR_ICON} href={src} download={title || "document.pdf"} aria-label={t("Herunterladen", "Download")} title={t("Original herunterladen", "Download the original")}>
            <DownloadSimple size={18} />
          </a>
          {renamable?.canRename && (
            <button
              type="button"
              className={BAR_ICON}
              aria-label={t("Umbenennen", "Rename")}
              title={t("Umbenennen", "Rename")}
              onClick={() => {
                renameFileAsk({ id: renamable.id, name: renamable.name }, t)
                  .then((name) => {
                    if (name) setRenamed(name);
                  })
                  .catch(console.error);
              }}
            >
              <PencilSimple size={18} />
            </button>
          )}
          {renamable?.canVersion && (
            <button
              type="button"
              className={BAR_ICON}
              aria-label={t("Versionen", "Versions")}
              title={t("Versionen", "Versions")}
              onClick={() => {
                close()
                  .then((closed) => {
                    if (closed) openFileVersions({ id: renamable.id, name: renamable.name, mime: renamable.mime });
                  })
                  .catch(() => console.warn("PDF viewer action failed"));
              }}
            >
              <ClockCounterClockwise size={18} />
            </button>
          )}
          {annotated && doc && (
            <button
              type="button"
              className={BAR_ICON}
              aria-label={t("Mit Anmerkungen herunterladen", "Download with annotations")}
              title={t("Mit Anmerkungen herunterladen", "Download with annotations")}
              disabled={exporting}
              onClick={() => { ann.downloadAnnotated(doc).catch(() => console.warn("PDF viewer action failed")); }}
            >
              <FileArrowDown size={18} />
            </button>
          )}
          <button type="button" className={BAR_ICON} aria-label={t("Schließen", "Close")} title={t("Schließen", "Close")} onClick={() => { close().catch(() => console.warn("PDF viewer action failed")); }}>
            <X size={18} />
          </button>
        </span>
      </header>
      {annotating && <AnnotateBar ann={ann} onDone={() => { finish().catch(() => console.warn("PDF viewer action failed")); }} />}
      <PdfNotice notice={notice} onDismiss={() => setNotice(null)} />
      <div className="relative flex min-h-0 flex-1">
      {contents && outline.length > 0 && (
        <div className={PDF_CONTENTS}>
          <PdfOutlineList
            items={outline}
            current={current}
            label={t("Inhalt", "Contents")}
            onPick={(item) => {
              go(item);
              // On a phone the list covers the pages: it closes.
              if (window.matchMedia("(max-width: 700px)").matches) setContents(false);
            }}
          />
        </div>
      )}
      <div
        className={cn(
          "pdf-viewer-pages-area flex min-w-0 flex-1 touch-pan-x touch-pan-y flex-col items-center overflow-auto overscroll-contain px-4 pt-5 pb-10",
          annotating && "select-none [-webkit-touch-callout:none]",
        )}
        ref={scroller}
        onScroll={onScroll}
      >
        {error ? (
          <p className="m-auto text-pdf-bar-text" role="alert">
            {t("Das PDF ließ sich nicht anzeigen. Du kannst es herunterladen.", "The PDF could not be shown. You can download it.")}
          </p>
        ) : !doc ? (
          <p className="m-auto text-pdf-bar-text" role="status">
            {t("PDF wird geladen …", "Loading PDF …")}
          </p>
        ) : (
          <div className="pdf-viewer-sheets mx-auto my-0 flex shrink-0 flex-col items-center gap-4" ref={pagesBox}>
            {Array.from({ length: doc.numPages }, (_, i) => (
              <ViewerPage
                key={i}
                doc={doc}
                number={i + 1}
                width={width}
                ink={pageInk}
                placeholder={placeholder}
                overlay={() => <PdfPageLinks doc={doc} page={i + 1} active={!annotating} onPlace={go} />}
              />
            ))}
          </div>
        )}
      </div>
      </div>
    </div>
  );
}
