"use client";
// A PDF in the docked side panel (#392, modules/settings-kit/ui/side-panel.tsx), opened
// with "Im Seitenfenster öffnen" (openPdfPanel, modules/ui/ui/pdf-loader.tsx): it keeps its
// page and zoom while the page or notebook beside it is written in. The
// annotations are those of the viewer's "Anmerken" (pdf-annotations.tsx):
// they belong to the PDF, everyone with access sees them, the pen is ready
// at once for who may edit them, and they save as they are written. With
// "Bereich" a lasso takes a region of a page: dragged into the notebook or
// document beside it, or put there with "Einfügen", it becomes a picture
// with a caption that links back to the page (modules/ui/pdf-clip.ts). Loaded on
// first use, with pdf.js and the ink code.
import { useCallback, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import { errorMessage } from "@/modules/platform/error-message";
import { useEventListener } from "@/modules/ui/ui/browser-effects";
import { useSubscription } from "@/modules/ui/ui/effects";
import {
  ArrowSquareOut,
  ArrowsOut,
  DownloadSimple,
  FilePdf,
  Lasso,
  ListBullets,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
  PencilSimple,
  PencilSimpleLine,
  Plus,
  X,
  ClockCounterClockwise,
} from "@phosphor-icons/react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { useResizeMeasure } from "@/modules/ui/ui/observer-effects";
import { useT } from "@/modules/i18n/ui/i18n";
import { cn } from "@/modules/ui/cn";
import { openFileVersions } from "@/modules/files/ui/file-version-requests";
import { renameFileAsk, useFileRename } from "@/modules/files/ui/file-rename";
import { SidePanel } from "@/modules/settings-kit/ui/side-panel";
import { useInkShortcuts, setPanelInkFocus } from "@/modules/notebooks/ui/ink/use-ink-editor";
import { loadPdf, openPdf, type PdfDocument } from "@/modules/ui/ui/pdf-loader";
import { AnnotateBar, currentPageOf, PAGE_SELECTOR, PdfNotice, scrollToPage, scrollToPlace, useFirstPageSize, usePdfAnnotations, ViewerPage } from "./pdf-annotations";
import { usePinchZoom } from "@/modules/notebooks/ui/use-pinch-zoom";
import { PDF_CONTENTS, PdfOutlineList, PdfPageLinks, usePdfOutline } from "@/modules/ui/ui/pdf-links";
import type { PdfPlace } from "@/modules/shared/pdf-links";
import { clientToPage, type PageSize } from "@/modules/shared/ink/coords";
import { stepZoom } from "@/modules/shared/pinch-zoom";
import { CLIP_TYPE, clipScale, clipTarget, lassoRegion, onClipTargets, putClip, type LassoPoint, type PdfClip } from "@/modules/ui/pdf-clip";

const ZOOMS = { min: 0.5, max: 3, step: 0.25 };
// Page and zoom per PDF while the app is open: back to a PDF, back where it was.
const places = new Map<string, { page: number; zoom: number }>();

type Mode = "pen" | "clip" | "read";
type Region = { page: number; box: { x: number; y: number; w: number; h: number }; points: LassoPoint[]; size: PageSize };

// The region drawn from the page itself, sharp enough to print: only the
// box around it, a free shape cut out (transparent around it).
async function renderRegion(doc: PdfDocument, region: Region): Promise<{ blob: Blob; width: number; height: number }> {
  const page = await doc.getPage(region.page);
  const scale = clipScale(region.box);
  const { box } = region;
  const viewport = page.getViewport({ scale, offsetX: -box.x * scale, offsetY: -box.y * scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(box.w * scale));
  canvas.height = Math.max(1, Math.ceil(box.h * scale));
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, viewport }).promise;
  if (region.points.length > 2) {
    context.globalCompositeOperation = "destination-in";
    context.beginPath();
    region.points.forEach((p, i) => (i ? context.lineTo : context.moveTo).call(context, (p.x - box.x) * scale, (p.y - box.y) * scale));
    context.closePath();
    context.fill();
  }
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  const size = { width: canvas.width, height: canvas.height };
  canvas.width = canvas.height = 0;
  if (!blob) throw new Error("render");
  return { blob, ...size };
}

// The lasso over a page in "Bereich" mode.
function LassoLayer({ page, size, onRegion }: { page: number; size: PageSize; onRegion: (region: Region) => void }) {
  const t = useT();
  const [points, setPoints] = useState<LassoPoint[] | null>(null);
  const drawing = useRef<{ pointer: number; points: LassoPoint[] } | null>(null);
  const at = (event: React.PointerEvent) => clientToPage(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect(), size);
  return (
    <div
      className="absolute inset-0 z-3 cursor-crosshair touch-none"
      aria-label={t(`Bereich auf Seite ${page} auswählen`, `Select a region on page ${page}`)}
      onPointerDown={(event) => {
        if (event.pointerType === "mouse" && event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        drawing.current = { pointer: event.pointerId, points: [at(event)] };
        setPoints(drawing.current.points);
      }}
      onPointerMove={(event) => {
        const d = drawing.current;
        if (!d || d.pointer !== event.pointerId) return;
        d.points = [...d.points, at(event)];
        setPoints(d.points);
      }}
      onPointerUp={(event) => {
        const d = drawing.current;
        if (!d || d.pointer !== event.pointerId) return;
        drawing.current = null;
        setPoints(null);
        const region = lassoRegion(d.points, size);
        if (region) onRegion({ page, box: region.box, points: region.points, size });
      }}
      onPointerCancel={() => {
        drawing.current = null;
        setPoints(null);
      }}
    >
      {points && (
        <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 ${size.width} ${size.height}`} preserveAspectRatio="none" aria-hidden="true">
          <polyline
            className="fill-accent-strong-soft stroke-accent-strong stroke-2 [stroke-dasharray:6_4]"
            points={points.map((p) => `${p.x},${p.y}`).join(" ")}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      )}
    </div>
  );
}

// The region taken: dashed, draggable once its picture is ready, with
// "Einfügen" below it.
function RegionFrame({
  region,
  clip,
  canInsert,
  onInsert,
  onCancel,
}: {
  region: Region;
  clip: PdfClip | null;
  canInsert: boolean;
  onInsert: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  const { box, size } = region;
  const pct = (v: number, of: number) => `${(v / of) * 100}%`;
  return (
    <>
      <div
        className={cn(
          "pdf-region absolute z-4 rounded-[0.1875rem] border-2 border-dashed border-accent-strong bg-accent-strong-faint",
          clip ? "is-ready cursor-grab active:cursor-grabbing" : "cursor-progress",
        )}
        style={{ left: pct(box.x, size.width), top: pct(box.y, size.height), width: pct(box.w, size.width), height: pct(box.h, size.height) }}
        draggable={!!clip}
        role="img"
        aria-label={t("Ausgewählter Bereich – zum Einfügen in die Seite daneben ziehen", "Selected region – drag it into the page beside")}
        title={t("In die Seite oder das Notizbuch daneben ziehen", "Drag into the page or notebook beside")}
        onDragStart={(event) => {
          if (!clip) return event.preventDefault();
          event.dataTransfer.setData(CLIP_TYPE, clip.id);
          event.dataTransfer.effectAllowed = "copy";
        }}
      />
      <div
        className="absolute z-5 mt-1.5 flex items-center gap-1 rounded-md border border-border bg-background p-1 leading-[normal] shadow-raised"
        style={{ left: pct(box.x, size.width), top: pct(Math.min(size.height, box.y + box.h), size.height) }}>
        <button type="button" className="button compact primary inline-flex items-center gap-1.25 whitespace-nowrap" disabled={!clip || !canInsert} onClick={onInsert} title={canInsert ? undefined : t("Öffne daneben eine Seite oder ein Notizbuch, das du bearbeiten darfst.", "Open a page or notebook beside it that you can edit.")}>
          <Plus size={15} />
          {clip ? t("Einfügen", "Insert") : t("Wird vorbereitet …", "Preparing …")}
        </button>
        <button type="button" className="icon-button" aria-label={t("Auswahl aufheben", "Clear selection")} onClick={onCancel}>
          <X size={15} />
        </button>
      </div>
    </>
  );
}

// A mode of the panel ("Anmerken", "Bereich", "Inhalt"); pressed in the accent.
const MODE = cn(
  "chip inline-flex items-center gap-1.25 aria-pressed:border-accent-strong-line aria-pressed:bg-accent-strong-soft aria-pressed:bg-position-[initial] aria-pressed:text-accent-strong",
);

function useClipTargetPresent() {
  return useSyncExternalStore(onClipTargets, () => !!clipTarget(), () => false);
}

function PdfPanelDocument({ src, title, page, request }: { src: string; title: string; page?: number; request: number }) {
  const t = useT();
  const remembered = places.get(src);
  const [doc, setDoc] = useState<PdfDocument | null>(null);
  // Pages not drawn yet in page 1's proportions (#728).
  const placeholder = useFirstPageSize(doc);
  const [error, setError] = useState(false);
  const [zoom, setZoom] = useState(remembered?.zoom ?? 1);
  const [fitWidth, setFitWidth] = useState(400);
  const [current, setCurrent] = useState(remembered?.page ?? 1);
  const [mode, setMode] = useState<Mode>("read");
  const scroller = useRef<HTMLDivElement>(null);
  const pagesBox = useRef<HTMLDivElement>(null);
  const annotating = mode === "pen";
  const ann = usePdfAnnotations(src, title, annotating);
  const { editor, ink, save, notice, setNotice } = ann;
  const pendingInk = ink?.canEdit && editor.dirty ? editor.doc : null;
  const saveDirty = useEffectEvent(() => {
    if (pendingInk) save().catch(() => console.warn("PDF annotation save failed"));
  });
  // Ink shortcuts act here only while the panel was touched last.
  const [focused, setFocused] = useState(true);
  useSubscription(() => {
    const root = scroller.current?.closest<HTMLElement>(".side-panel");
    const update = (event: Event) => {
      const inside = event.target instanceof Node && !!root?.contains(event.target);
      setPanelInkFocus(inside);
      setFocused(inside);
    };
    setPanelInkFocus(true);
    document.addEventListener("pointerdown", update, true);
    document.addEventListener("focusin", update);
    return () => {
      setPanelInkFocus(false);
      document.removeEventListener("pointerdown", update, true);
      document.removeEventListener("focusin", update);
      saveDirty();
    };
  }, []);
  useInkShortcuts(editor, annotating && focused, { panel: true });
  // The pen is ready for who may edit the annotations.
  const [started, setStarted] = useState(false);
  const [region, setRegion] = useState<Region | null>(null);
  if (ink && !started) {
    setStarted(true);
    if (ink.canEdit) {
      setMode("pen");
      setRegion(null);
    }
  }
  // Saved as it is written: a moment after the last change, and when the
  // panel closes or shows another PDF.
  useSubscription(() => {
    const timer = pendingInk ? window.setTimeout(() => saveDirty(), 1500) : undefined;
    return () => window.clearTimeout(timer);
  }, [pendingInk]);

  const load = useCallback(() => loadPdf(src), [src]);
  useAbortableTask(load, {
    revision: ann.content,
    onStart: () => { if (!places.has(src)) places.set(src, { page: current, zoom }); },
    onSuccess: setDoc,
    onError: () => setError(true),
  });
  // The page asked for (a link to it), else where it was.
  const activeRequestRef = useLiveRef(request);
  useSubscription(() => {
    const target = doc && Math.min(doc.numPages, page || places.get(src)?.page || 1);
    let tries = 0;
    let frame: number | undefined;
    const go = () => {
      if (target === null || activeRequestRef.current !== request) return;
      if (!scrollToPage(scroller.current, target)) {
        tries += 1;
        if (tries < 20) frame = requestAnimationFrame(go);
      }
    };
    if (target !== null && (target >= 2 || page)) frame = requestAnimationFrame(go);
    return () => { if (frame !== undefined) cancelAnimationFrame(frame); };
  }, [doc, page, request, src, activeRequestRef]);
  // Pages fit the panel's width (it changes when the panel is dragged).
  useResizeMeasure(scroller, (el) => setFitWidth(Math.max(200, Math.min(1400, el.clientWidth - 24))));
  const onScroll = () => {
    const next = currentPageOf(scroller.current);
    places.set(src, { page: next, zoom: places.get(src)?.zoom ?? 1 });
    setCurrent(next);
  };
  const zoomTo = (next: number) => {
    places.set(src, { page: places.get(src)?.page ?? 1, zoom: next });
    setZoom(next);
  };
  usePinchZoom({ scroller, content: pagesBox, sheetSelector: PAGE_SELECTOR, zoom, setZoom: zoomTo, limits: ZOOMS });
  const width = Math.round(fitWidth * zoom);
  // Links and contents (#813): links jump in "read" mode only – with the
  // pen or the lasso in hand the page takes them.
  const outline = usePdfOutline(doc);
  const [contents, setContents] = useState(false);
  const go = (place: PdfPlace) => {
    if (doc) scrollToPlace(scroller.current, doc, place).catch(() => console.warn("PDF link navigation failed"));
  };

  // The lasso's region and its picture.
  const [clip, setClip] = useState<PdfClip | null>(null);
  const canInsert = useClipTargetPresent();
  const prepareClip = useCallback(async () => {
    if (!region || !doc) return null;
    const picture = await renderRegion(doc, region);
    return { ...picture, points: { width: region.box.w, height: region.box.h }, src, title, page: region.page };
  }, [region, doc, src, title]);
  useAbortableTask(prepareClip, {
    onStart: () => setClip(null),
    onSuccess: (picture) => { if (picture) setClip(putClip(picture)); },
    onError: () => setNotice({ text: t("Der Bereich konnte nicht übernommen werden.", "The region could not be taken."), error: true }),
  });
  function chooseMode(next: Mode) {
    if (next !== "clip") setRegion(null);
    setMode(next);
  }
  const [inserting, setInserting] = useState(false);
  async function insert() {
    const target = clipTarget();
    if (!clip || !target) return;
    setInserting(true);
    try {
      if (await target.insert(clip)) {
        setRegion(null);
        setNotice({ text: t("Eingefügt – die Bildunterschrift führt zurück zu dieser Seite.", "Inserted – its caption leads back to this page.") });
      }
    } catch (e) {
      setNotice({ text: errorMessage(e) || t("Der Bereich konnte nicht eingefügt werden.", "The region could not be inserted."), error: true });
    }
    setInserting(false);
  }
  // Escape drops the region first (the panel stays).
  useEventListener(region ? globalThis.document : null, "keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    setRegion(null);
  }, true);

  const modes = (
    <div className="flex flex-none flex-wrap items-center gap-1.5 border-b border-b-border pt-2 pr-2.5 pb-2 pl-3.5" role="group" aria-label={t("Modus des Seitenfensters", "Side panel mode")}>
      {ink?.canEdit && (
        <button type="button" className={cn(MODE, mode === "pen" && "active")} aria-pressed={mode === "pen"} onClick={() => chooseMode(mode === "pen" ? "read" : "pen")} title={t("Mit Stift, Textmarker und Text anmerken – alle mit Zugriff sehen es", "Mark up with pen, highlighter and text – everyone with access sees it")}>
          <PencilSimpleLine size={15} />
          {t("Anmerken", "Annotate")}
        </button>
      )}
      <button type="button" className={cn(MODE, mode === "clip" && "active")} aria-pressed={mode === "clip"} onClick={() => chooseMode(mode === "clip" ? (ink?.canEdit ? "pen" : "read") : "clip")} title={t("Einen Bereich umfahren und in die Seite daneben übernehmen", "Draw around a region and take it into the page beside")}>
        <Lasso size={15} />
        {t("Bereich", "Region||selection")}
      </button>
      {outline.length > 0 && (
        <button type="button" className={cn(MODE, contents && "active")} aria-pressed={contents} onClick={() => setContents((on) => !on)} title={t("Inhaltsverzeichnis des PDFs", "The PDF's table of contents")}>
          <ListBullets size={15} />
          {t("Inhalt", "Contents")}
        </button>
      )}
      {doc && <span className="ml-auto text-sm-plus whitespace-nowrap text-muted-foreground tabular-nums">{t(`S. ${current}/${doc.numPages}`, `p. ${current}/${doc.numPages}`)}</span>}
      <span className="inline-flex items-center gap-0">
        <button type="button" className="icon-button size-7.5" aria-label={t("Verkleinern", "Zoom out")} title={t("Verkleinern", "Zoom out")} onClick={() => zoomTo(stepZoom(places.get(src)?.zoom ?? 1, -1, ZOOMS.step, ZOOMS))}>
          <MagnifyingGlassMinus size={17} />
        </button>
        <span className="min-w-10.5 text-center text-sm text-muted-foreground tabular-nums">{Math.round(zoom * 100)} %</span>
        <button type="button" className="icon-button size-7.5" aria-label={t("Vergrößern", "Zoom in")} title={t("Vergrößern", "Zoom in")} onClick={() => zoomTo(stepZoom(places.get(src)?.zoom ?? 1, 1, ZOOMS.step, ZOOMS))}>
          <MagnifyingGlassPlus size={17} />
        </button>
        <button type="button" className="icon-button size-7.5" aria-label={t("An Breite anpassen", "Fit to width")} title={t("An Breite anpassen", "Fit to width")} onClick={() => zoomTo(1)}>
          <ArrowsOut size={17} />
        </button>
      </span>
    </div>
  );
  return (
    <div className="pdf-panel flex min-h-0 flex-1 flex-col" data-pdf-panel={src}>
      {modes}
      {annotating && <AnnotateBar ann={ann} />}
      {mode === "clip" && !region && (
        <p className="m-0 flex-none border-b border-b-border px-3.5 py-1.75 text-sm-plus text-muted-foreground" role="status">
          {t("Umfahre einen Bereich einer Seite – oder ziehe schräg darüber für ein Rechteck.", "Draw around a region of a page – or drag across it for a rectangle.")}
        </p>
      )}
      <PdfNotice notice={notice} onDismiss={() => setNotice(null)} />
      <div className="relative flex min-h-0 flex-1">
      {contents && outline.length > 0 && (
        <div className={PDF_CONTENTS}>
          <PdfOutlineList items={outline} current={current} label={t("Inhalt", "Contents")} onPick={(item) => (go(item), setContents(false))} />
        </div>
      )}
      <div
        className={cn(
          "relative flex min-h-0 min-w-0 flex-1 touch-pan-x touch-pan-y flex-col items-center overflow-auto overscroll-contain bg-sidebar px-3 pt-3 pb-10",
          (annotating || mode === "clip") && "select-none [-webkit-touch-callout:none]",
        )}
        ref={scroller} onScroll={onScroll} aria-busy={inserting || undefined}>
        {error ? (
          <p className="m-auto text-muted-foreground" role="alert">
            {t("Das PDF ließ sich nicht anzeigen. Du kannst es herunterladen.", "The PDF could not be shown. You can download it.")}
          </p>
        ) : !doc ? (
          <p className="m-auto text-muted-foreground" role="status">
            {t("PDF wird geladen …", "Loading PDF …")}
          </p>
        ) : (
          <div className="pdf-viewer-sheets mx-auto my-0 flex shrink-0 flex-col items-center gap-3" ref={pagesBox}>
            {Array.from({ length: doc.numPages }, (_, i) => (
              <ViewerPage
                placeholder={placeholder}
                key={i}
                doc={doc}
                number={i + 1}
                width={width}
                ink={ann.pageInk}
                overlay={(size) => (
                  <>
                    <PdfPageLinks doc={doc} page={i + 1} active={mode === "read"} onPlace={go} />
                    {mode === "clip" && <LassoLayer page={i + 1} size={size} onRegion={setRegion} />}
                    {region?.page === i + 1 && (
                      <RegionFrame region={region} clip={clip} canInsert={canInsert && !inserting} onInsert={() => { insert().catch(() => console.warn("PDF region insertion failed")); }} onCancel={() => setRegion(null)} />
                    )}
                  </>
                )}
              />
            ))}
          </div>
        )}
      </div>
      </div>
    </div>
  );
}

export default function PdfPanel({ src, title: given, page, request, onClose }: { src: string; title: string; page?: number; request: number; onClose: () => void }) {
  const t = useT();
  // "Umbenennen" (#1138) for those who may edit the file's page; the new
  // name shows here at once.
  const renamable = useFileRename(src);
  const [renamed, setRenamed] = useState<{ src: string; name: string } | null>(null);
  const title = renamed?.src === src ? renamed.name : given;
  return (
    <SidePanel
      kind="pdf"
      owner="pdf-panel"
      label={t(`PDF „${title}“ im Seitenfenster`, `PDF “${title}” in the side panel`)}
      icon={<FilePdf size={18} className="side-panel-icon" aria-hidden="true" />}
      title={<span title={title}>{title}</span>}
      actions={
        <>
          <button type="button" className="icon-button" aria-label={t("Im PDF-Viewer öffnen", "Open in the PDF viewer")} title={t("Im PDF-Viewer öffnen", "Open in the PDF viewer")} onClick={() => openPdf(src, title, places.get(src)?.page)}>
            <ArrowSquareOut size={17} />
          </button>
          <a className="icon-button" href={src} download={title || "document.pdf"} aria-label={t("Herunterladen", "Download")} title={t("Original herunterladen", "Download the original")}>
            <DownloadSimple size={17} />
          </a>
          {renamable?.canRename && (
            <button
              type="button"
              className="icon-button"
              aria-label={t("Umbenennen", "Rename")}
              title={t("Umbenennen", "Rename")}
              onClick={() => {
                renameFileAsk({ id: renamable.id, name: renamable.name }, t)
                  .then((name) => {
                    if (name) setRenamed({ src, name });
                  })
                  .catch(console.error);
              }}
            >
              <PencilSimple size={17} />
            </button>
          )}
          {renamable?.canVersion && (
            <button
              type="button"
              className="icon-button"
              aria-label={t("Versionen", "Versions")}
              title={t("Versionen", "Versions")}
              onClick={() => openFileVersions({ id: renamable.id, name: renamable.name, mime: renamable.mime })}
            >
              <ClockCounterClockwise size={17} />
            </button>
          )}
        </>
      }
      onClose={onClose}
    >
      <PdfPanelDocument key={src} src={src} title={title} page={page} request={request} />
    </SidePanel>
  );
}
