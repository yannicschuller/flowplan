"use client";
// The PDF viewer (opened by openPdf() through PdfViewerHost in
// pdf-viewer.tsx): all pages, zoom, download, and – for who may edit the page
// the file belongs to – writing on the PDF with the ink engine
// (components/ink, lib/ink/README.md). Loaded on first use.
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowsOut,
  Cards,
  ClockCounterClockwise,
  DownloadSimple,
  FilePdf,
  ListBullets,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
  PencilSimple,
  PencilSimpleLine,
  X,
} from "@phosphor-icons/react";
import { useT } from "./i18n";
import { DownloadStatus } from "./download-status";
import { openFileVersions } from "./file-versions";
import { renameFileAsk, useFileRename } from "./file-rename";
import { useInkShortcuts } from "./ink/use-ink-editor";
import { borrowPdf, usePdfProgress } from "./pdf-document";
import { type PdfDocument } from "./pdf-viewer";
import { AnnotateBar, AnnotatedDownload, PdfNotice, scrollToPage, useAnnotatedDownload, useFirstPageSize, usePdfAnnotations, ViewerPage } from "./pdf-annotations";
import { PdfMoreMenu } from "./pdf-more-menu";
import type { ContextMenuItem } from "./context-menu";
import { useMedia } from "./use-media";
import { SHEET_MEDIA } from "@/lib/sheet-media";
import { currentPageOf } from "@/lib/pdf-current-page";
import { useViewerDialog } from "./use-viewer-dialog";
import type { BeforeBack } from "./use-viewer-entry";
import { PdfOutlineList, PdfPageLinks, scrollToPlace, usePdfOutline } from "./pdf-links";
import type { PdfPlace } from "@/lib/pdf-links";
import { stepZoom } from "@/lib/pinch-zoom";
import { usePinchZoom } from "./notebook/use-pinch-zoom";
import { shortcutLetter } from "@/lib/keymap";

// "Lernkarten erstellen" (#342): the AI flashcards dialog of the workspace
// (components/study/ai-cards.tsx, opened by its event) with this PDF and
// the page shown as the source – the range can be changed there. Offered
// when the workspace says the feature is usable (it answers the probe
// event synchronously) and the PDF is a file of the workspace (not a
// shared link's).
function flashcardsAvailable() {
  const probe = { available: false };
  window.dispatchEvent(new CustomEvent("flowplan:flashcards-ai-probe", { detail: probe }));
  return probe.available;
}
const fileIdOf = (src: string) => /^\/api\/files\/([\w-]+)$/.exec(src)?.[1] || null;

// Zoom of the pages, relative to the window width: buttons and keys step,
// two fingers and trackpads zoom freely (as in notebooks).
const ZOOMS = { min: 0.5, max: 3, step: 0.25 };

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
  useEffect(() => setCards(!!fileIdOf(src) && flashcardsAvailable()), [src]);
  useInkShortcuts(editor, annotating, { dialog: ".pdf-viewer" });
  async function finish() {
    if (!(await saveOrDiscard())) return;
    editor.setSelection(null);
    setAnnotating(false);
  }
  const inkSaved = async () => !annotating || (await saveOrDiscard());
  // Back closes as the button does (#1639): with the ink saved.
  useEffect(() => {
    if (!beforeBack) return;
    beforeBack.current = inkSaved;
    return () => {
      beforeBack.current = null;
    };
  });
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
    window.dispatchEvent(new CustomEvent("flowplan:flashcards-ai", { detail: { file: { id: fileId, name: title || "PDF", pages } } }));
  }
  const progress = usePdfProgress(src);
  useEffect(() => {
    let alive = true;
    const held = borrowPdf(src);
    held.doc.then((d) => alive && setDoc(d)).catch(() => alive && setError(true));
    return () => {
      alive = false;
      held.release();
    };
  }, [src, ann.content]);
  // Keys, focus in and back to the opener, the page held (#727).
  const dialog = useViewerDialog((event) => {
    if (event.key === "Escape") void close();
    // ⌘/Ctrl+S saves annotations being written that are not saved yet
    // (#723) – otherwise it does nothing: no empty version, no error for
    // who may not write on the PDF, and no browser "Save page" either.
    if ((event.metaKey || event.ctrlKey) && shortcutLetter(event) === "s") {
      event.preventDefault();
      if (annotating && editor.dirty && ink?.canEdit) void save();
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
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => setFitWidth(Math.max(120, Math.min(900, (el.clientWidth || window.innerWidth) - 32)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  // Pages not drawn yet take page 1's proportions (#728), so a jump to a
  // page lands on it.
  const placeholder = useFirstPageSize(doc);
  const onScroll = useCallback(() => setCurrent(currentPageOf(scroller.current)), []);
  // Opened at a page (a link to it, #392): there once the pages are laid
  // out in their proportions.
  useEffect(() => {
    if (!doc || placeholder === undefined || !startPage || startPage < 2) return;
    const frame = requestAnimationFrame(() => scrollToPage(scroller.current, Math.min(startPage, doc.numPages)));
    return () => cancelAnimationFrame(frame);
  }, [doc, placeholder, startPage]);
  // Two fingers (also while the pen draws, pen-only or not) and trackpads
  // zoom anchored where they pinch, and two fingers pan (use-pinch-zoom.ts).
  const pagesBox = useRef<HTMLDivElement>(null);
  usePinchZoom({ scroller, content: pagesBox, sheetSelector: ".pdf-page-wrap", zoom, setZoom, limits: ZOOMS });
  const width = Math.round(fitWidth * zoom);
  const { pageInk } = ann;
  // Links and contents (#813): a link jumps while not annotating (the pen
  // takes the page then); the contents open beside the pages.
  const outline = usePdfOutline(doc);
  const [contents, setContents] = useState(false);
  const go = (place: PdfPlace) => doc && void scrollToPlace(scroller.current, doc, place);
  const zoomBy = (step: 1 | -1) => setZoom((z) => stepZoom(z, step, ZOOMS.step, ZOOMS));
  const canMakeCards = cards && !!doc && !annotating;
  const annotated = useAnnotatedDownload(ann, doc);
  const rename = renamable?.canRename ? () => void renameFileAsk({ id: renamable.id, name: renamable.name }, t).then((name) => name && setRenamed(name)) : null;
  const versions = renamable?.canVersion ? () => void close().then((closed) => closed && openFileVersions({ id: renamable.id, name: renamable.name, mime: renamable.mime })) : null;
  // Phones: annotating, the download and closing stay in the header, which
  // leaves the file's name room; the rest is behind "…".
  const phone = useMedia(SHEET_MEDIA);
  const more: ContextMenuItem[] = [
    ...(canMakeCards ? [{ icon: <Cards size={18} />, label: t("Lernkarten erstellen", "Create flashcards"), run: () => void createCards() }] : []),
    ...(outline.length > 0 ? [{ icon: <ListBullets size={18} />, label: t("Inhalt", "Contents"), checkbox: true, checked: contents, run: () => setContents((on) => !on) }] : []),
    "separator",
    { icon: <MagnifyingGlassMinus size={18} />, label: t("Verkleinern", "Zoom out"), keepOpen: true, run: () => zoomBy(-1) },
    { icon: <MagnifyingGlassPlus size={18} />, label: t("Vergrößern", "Zoom in"), hint: `${Math.round(zoom * 100)} %`, keepOpen: true, run: () => zoomBy(1) },
    "separator",
    ...(rename ? [{ icon: <PencilSimple size={18} />, label: t("Umbenennen", "Rename"), run: rename }] : []),
    ...(versions ? [{ icon: <ClockCounterClockwise size={18} />, label: t("Versionen", "Versions"), run: versions }] : []),
    ...(annotated ? [annotated] : []),
  ];
  return (
    <div className={`pdf-viewer${annotating ? " is-annotating" : ""}`} role="dialog" aria-modal="true" aria-label={title || "PDF"} ref={dialog} tabIndex={-1}>
      <header className="pdf-viewer-bar">
        <FilePdf size={20} />
        <strong title={title}>{title || "PDF"}</strong>
        {doc && (
          <span className="pdf-viewer-pages">
            {t(`Seite ${current} von ${doc.numPages}`, `Page ${current} of ${doc.numPages}`)}
          </span>
        )}
        <span className="pdf-viewer-actions">
          {ink?.canEdit && doc && !annotating && (
            <button type="button" className="pdf-viewer-annotate" onClick={() => setAnnotating(true)} title={t("Mit Stift, Textmarker und Text anmerken", "Mark up with pen, highlighter and text")}>
              <PencilSimpleLine size={18} />
              <span>{t("Anmerken", "Annotate")}</span>
            </button>
          )}
          {!phone && canMakeCards && (
            <button
              type="button"
              className="pdf-viewer-annotate pdf-viewer-cards"
              onClick={() => void createCards()}
              aria-label={t("Lernkarten erstellen", "Create flashcards")}
              title={t(`Lernkarten mit KI aus Seite ${current} oder weiteren Seiten erstellen`, `Create flashcards with AI from page ${current} or more pages`)}
            >
              <Cards size={18} />
              <span>{t("Lernkarten erstellen", "Create flashcards")}</span>
            </button>
          )}
          {!phone && outline.length > 0 && (
            <button
              type="button"
              className={`icon-button pdf-viewer-contents-toggle${contents ? " is-active" : ""}`}
              aria-pressed={contents}
              aria-label={t("Inhalt", "Contents")}
              title={t("Inhaltsverzeichnis des PDFs", "The PDF's table of contents")}
              onClick={() => setContents((on) => !on)}
            >
              <ListBullets size={18} />
            </button>
          )}
          {!phone && (
            <>
              <button type="button" className="icon-button" aria-label={t("Verkleinern", "Zoom out")} title={t("Verkleinern", "Zoom out")} onClick={() => zoomBy(-1)}>
                <MagnifyingGlassMinus size={18} />
              </button>
              <span className="pdf-viewer-zoom">{Math.round(zoom * 100)} %</span>
              <button type="button" className="icon-button" aria-label={t("Vergrößern", "Zoom in")} title={t("Vergrößern", "Zoom in")} onClick={() => zoomBy(1)}>
                <MagnifyingGlassPlus size={18} />
              </button>
              <button type="button" className="icon-button" aria-label={t("An Breite anpassen", "Fit to width")} title={t("An Breite anpassen", "Fit to width")} onClick={() => setZoom(1)}>
                <ArrowsOut size={18} />
              </button>
            </>
          )}
          <a className="icon-button" href={src} download={title || "document.pdf"} aria-label={t("Herunterladen", "Download")} title={t("Original herunterladen", "Download the original")}>
            <DownloadSimple size={18} />
          </a>
          {!phone && rename && (
            <button type="button" className="icon-button" aria-label={t("Umbenennen", "Rename")} title={t("Umbenennen", "Rename")} onClick={rename}>
              <PencilSimple size={18} />
            </button>
          )}
          {!phone && versions && (
            <button type="button" className="icon-button" aria-label={t("Versionen", "Versions")} title={t("Versionen", "Versions")} onClick={versions}>
              <ClockCounterClockwise size={18} />
            </button>
          )}
          {phone ? <PdfMoreMenu items={more} /> : <AnnotatedDownload action={annotated} />}
          <button type="button" className="icon-button" aria-label={t("Schließen", "Close")} title={t("Schließen", "Close")} onClick={() => void close()}>
            <X size={18} />
          </button>
        </span>
      </header>
      {annotating && <AnnotateBar ann={ann} onDone={() => void finish()} />}
      <PdfNotice notice={notice} onDismiss={() => setNotice(null)} />
      <div className="pdf-viewer-main">
      {contents && outline.length > 0 && (
        <div className="pdf-viewer-contents">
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
      <div className="pdf-viewer-pages-area" ref={scroller} onScroll={onScroll} tabIndex={0} role="group" aria-label={t("Seiten", "Pages")}>
        {error ? (
          <p className="pdf-viewer-message" role="alert">
            {t("Das PDF ließ sich nicht anzeigen. Du kannst es herunterladen.", "The PDF could not be shown. You can download it.")}
          </p>
        ) : !doc ? (
          <DownloadStatus className="pdf-viewer-message" progress={progress} loading={t("PDF wird geladen …", "Loading PDF …")} reading={t("PDF wird gelesen …", "Reading PDF …")} />
        ) : (
          <div className="pdf-viewer-sheets" ref={pagesBox}>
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
