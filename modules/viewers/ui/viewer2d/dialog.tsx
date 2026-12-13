"use client";
// The drawing viewer (#384) for DXF and DWG files, opened by openModel()
// through ModelViewerHost (modules/viewers/ui/model-viewer.tsx) and loaded on first
// use: pan and zoom (mouse, touch, keys), fit, the layers with on/off,
// white or dark paper, the size of the drawing and measuring distances
// between ends and vertices in the drawing's unit. DWG files load the
// DWG reader (LibreDWG, WebAssembly) only now.
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { useCallback, useMemo, useRef, useState } from "react";
import { ArrowsIn, Blueprint, DownloadSimple, MagnifyingGlassMinus, MagnifyingGlassPlus, Moon, Ruler, Stack, Sun, Trash, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { useViewerDialog } from "@/modules/ui/ui/use-viewer-dialog";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { MODEL_FORMAT_LABELS } from "@/modules/files/model-formats";
import { formatBox, formatLength } from "@/modules/viewers/model-geometry";
import { INK, drawingUnit, hexColor } from "@/modules/viewers/drawing-model";
import { initialVisibility, layerCounts, setAllLayers, shownBounds, toggleLayer, type DrawingScene } from "@/modules/viewers/drawing-scene";
import { DrawingLoadError, loadDrawing, type DrawingProblem } from "./load";
import { DrawingCanvas, type Measurement, type Paper } from "./canvas";
import { cn } from "@/modules/ui/cn";
import { ViewerBar, ViewerDialog, ViewerDistance, ViewerDivider, ViewerHint, ViewerInfo, ViewerMeasurements, ViewerMessage, ViewerStage, ViewerTool, ViewerTools } from "@/modules/ui/ui/viewer-parts";

const prefersDark = () => globalThis.document?.documentElement.dataset.theme === "dark";

export default function DrawingViewerDialog({ src, title, format, onClose }: { src: string; title: string; format: "dxf" | "dwg"; onClose: () => void }) {
  const t = useT();
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const viewRef = useRef<DrawingCanvas | null>(null);
  const [scene, setScene] = useState<DrawingScene | null>(null);
  const [release, setRelease] = useState<string | null>(null);
  const [problem, setProblem] = useState<DrawingProblem | null>(null);
  const [visible, setVisible] = useState<boolean[]>([]);
  const [layersOpen, setLayersOpen] = useState(false);
  const [paper, setPaper] = useState<Paper>(prefersDark() ? "dark" : "light");
  const [measuring, setMeasuring] = useState(false);
  const [pending, setPending] = useState(false);
  const [measurements, setMeasurements] = useState<Measurement[]>([]);
  const name = title || MODEL_FORMAT_LABELS[format];
  const unit = drawingUnit(scene?.units);
  const symbol = unit?.symbol || "";
  const symbolRef = useLiveRef(symbol);
  const paperRef = useLiveRef(paper);

  const load = useCallback(async (signal: AbortSignal) => {
    const loaded = await loadDrawing(src, format, signal);
    if (signal.aborted || !canvas.current || !stage.current) return;
    const view = new DrawingCanvas(canvas.current, loaded.scene, {
      onMeasurements: setMeasurements,
      onPending: setPending,
      label: (distance) => formatLength(distance, symbolRef.current ?? "", LOCALE_TAG),
    });
    let observer: ResizeObserver | undefined;
    signal.addEventListener("abort", () => {
      observer?.disconnect();
      view.dispose();
      viewRef.current = null;
    }, { once: true });
    if (paperRef.current) view.setPaper(paperRef.current);
    viewRef.current = view;
    const box = stage.current;
    const measure = () => {
      if (!signal.aborted) view.resize(box.clientWidth, box.clientHeight);
    };
    measure();
    observer = new ResizeObserver(measure);
    observer.observe(box);
    setScene(loaded.scene);
    setRelease(loaded.release);
    setVisible(initialVisibility(loaded.scene.layers));
  }, [src, format, paperRef, symbolRef]);
  useAbortableTask(load, {
    onError(error) {
      setProblem(error instanceof DrawingLoadError ? error.problem : { kind: "parse" });
    },
  });

  useLayoutSync(() => viewRef.current?.setVisible(visible), [visible]);
  useLayoutSync(() => viewRef.current?.setPaper(paper), [paper]);

  // Keys, focus in and back to the opener, the page held (#727).
  const dialog = useViewerDialog((event) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "Escape") return onClose();
    const view = viewRef.current;
    if (!view || (event.target instanceof Element && event.target.closest("input, textarea, [contenteditable=true]"))) return;
    if (event.key === "+" || event.key === "=") view.zoom(1);
    else if (event.key === "-") view.zoom(-1);
    else if (event.key === "0" || event.key === "Home") view.fit();
    else return;
    event.preventDefault();
  });

  const view = () => viewRef.current;
  const toggleMeasuring = () => {
    const next = !measuring;
    setMeasuring(next);
    view()?.setMeasuring(next);
  };
  const counts = useMemo(() => (scene ? layerCounts(scene) : []), [scene]);
  const size = useMemo((): [number, number] | null => {
    const box = scene ? shownBounds(scene, visible) : null;
    return box ? [box[2] - box[0], box[3] - box[1]] : null;
  }, [scene, visible]);
  const skipped = scene ? Object.values(scene.skipped).reduce((a, b) => a + b, 0) : 0;
  const ready = !!scene && !problem;
  const shown = visible.filter(Boolean).length;
  return (
    <ViewerDialog label={name} dialogRef={dialog}>
      <ViewerBar icon={<Blueprint size={20} aria-hidden />} name={name} format={release ? `${MODEL_FORMAT_LABELS[format]} ${release}` : MODEL_FORMAT_LABELS[format]}>
        <a className="icon-button" href={src} download={name} aria-label={t("Herunterladen", "Download")} title={t("Original herunterladen", "Download the original")}>
          <DownloadSimple size={18} />
        </a>
        <button type="button" className="icon-button" aria-label={t("Schließen", "Close")} title={t("Schließen", "Close")} onClick={onClose}>
          <X size={18} />
        </button>
      </ViewerBar>
      <ViewerTools label={t("Zeichnungsansicht", "Drawing view")}>
        <ViewerTool disabled={!ready} onClick={() => view()?.fit()} aria-label={t("Einpassen", "Fit to view")} title={t("Ganze Zeichnung zeigen (0)", "Show the whole drawing (0)")}>
          <ArrowsIn size={18} />
        </ViewerTool>
        <ViewerTool disabled={!ready} onClick={() => view()?.zoom(1)} aria-label={t("Vergrößern", "Zoom in")} title={t("Vergrößern (+)", "Zoom in (+)")}>
          <MagnifyingGlassPlus size={18} />
        </ViewerTool>
        <ViewerTool disabled={!ready} onClick={() => view()?.zoom(-1)} aria-label={t("Verkleinern", "Zoom out")} title={t("Verkleinern (−)", "Zoom out (−)")}>
          <MagnifyingGlassMinus size={18} />
        </ViewerTool>
        <ViewerDivider />
        <ViewerTool
          labelled
          disabled={!ready}
          aria-pressed={layersOpen}
          aria-expanded={layersOpen}
          aria-controls="viewer2d-layers"
          onClick={() => setLayersOpen(!layersOpen)}
          aria-label={t("Layer", "Layers")}
          title={t("Layer ein- und ausblenden", "Show and hide layers")}
        >
          <Stack size={18} />
          <span>{t("Layer", "Layers")}</span>
          {ready && <span className="py-0 px-1.5 rounded-control bg-hover text-secondary-text text-xs tabular-nums">{`${shown}/${visible.length}`}</span>}
        </ViewerTool>
        <ViewerTool labelled disabled={!ready} aria-pressed={measuring} onClick={toggleMeasuring} aria-label={t("Messen", "Measure||3D tool")} title={t("Zwei Punkte anklicken – sie rasten an Endpunkten und Ecken ein", "Click two points – they snap to ends and corners")}>
          <Ruler size={18} />
          <span>{t("Messen", "Measure||3D tool")}</span>
        </ViewerTool>
        {measurements.length > 0 && (
          <ViewerTool onClick={() => view()?.clearMeasurements()} aria-label={t("Messungen löschen", "Clear measurements")} title={t("Messungen löschen", "Clear measurements")}>
            <Trash size={18} />
          </ViewerTool>
        )}
        <ViewerTool
          disabled={!ready}
          aria-pressed={paper === "dark"}
          onClick={() => setPaper(paper === "dark" ? "light" : "dark")}
          aria-label={t("Dunkles Papier", "Dark paper")}
          title={paper === "dark" ? t("Auf weißes Papier wechseln", "Switch to white paper") : t("Auf dunkles Papier wechseln", "Switch to dark paper")}
        >
          {paper === "dark" ? <Sun size={18} /> : <Moon size={18} />}
        </ViewerTool>
      </ViewerTools>
      {/* The canvas paints its own paper (white or dark); the stage behind it
          matches, and so does a message on it. `viewer2d-stage` stays as a
          hook for the tests. */}
      <ViewerStage plain className="viewer2d-stage bg-white data-[paper=dark]:bg-paper-dark" stageRef={stage} data-paper={paper}>
        {/* Its size comes from here. Fingers pan and pinch the drawing, not the page. */}
        <canvas
          ref={canvas}
          className={cn(
            "viewer2d-canvas absolute inset-0 block w-full h-full touch-none cursor-grab [&:active:not(.is-measuring)]:cursor-grabbing opacity-0 transition-opacity duration-200 ease-plain [&.is-measuring]:cursor-crosshair focus-visible:outline-2 focus-visible:outline-primary focus-visible:-outline-offset-2",
            ready && "is-ready opacity-100",
          )}
          tabIndex={0}
          role="img"
          aria-label={t(
            `Zeichnung ${name}. Ziehen verschiebt, Mausrad oder zwei Finger zoomen; Pfeiltasten verschieben.`,
            `Drawing ${name}. Drag to pan, the wheel or a pinch to zoom; arrow keys pan.`,
          )}
        />
        {!scene && !problem && (
          <ViewerMessage className="in-data-[paper=light]:text-paper-ink in-data-[paper=dark]:text-paper-ink-dark" role="status">
            {format === "dwg"
              ? t("DWG-Datei wird gelesen … Beim ersten Mal lädt K-Note dafür den DWG-Leser (etwa 11 MB).", "Reading the DWG file … The first time, K-Note loads the DWG reader for it (about 11 MB).")
              : t("Zeichnung wird geladen …", "Loading drawing …")}
          </ViewerMessage>
        )}
        {problem && (
          <ViewerMessage error className="in-data-[paper=light]:text-paper-ink in-data-[paper=dark]:text-paper-ink-dark" role="alert">
            {problemText(problem, t, format)}
          </ViewerMessage>
        )}
        {ready && measuring && (
          <ViewerHint>
            {pending ? t("Jetzt den zweiten Punkt anklicken.", "Now click the second point.") : t("Klicke einen Punkt an – er rastet am nächsten Endpunkt ein.", "Click a point – it snaps to the nearest end.")}
          </ViewerHint>
        )}
        {ready && layersOpen && scene && (
          // Over the drawing on the right; a sheet from the bottom on a phone.
          <section
            className="absolute top-2.5 right-2.5 bottom-2.5 flex flex-col w-[min(18.75rem,calc(100%-1.25rem))] max-h-[calc(100%-1.25rem)] border border-border rounded-[0.75rem] bg-surface text-foreground shadow-panel overflow-hidden max-sm:top-auto max-sm:right-2 max-sm:bottom-2 max-sm:left-2 max-sm:w-auto max-sm:max-h-[55%]"
            id="viewer2d-layers"
            aria-label={t("Layer", "Layers")}
          >
            <header className="flex items-center gap-2 py-2 pr-2 pl-3.5 border-b border-b-border text-md">
              <strong>{t("Layer", "Layers")}</strong>
              <span className="inline-flex gap-2 ml-auto">
                <button type="button" className="py-0.5 px-1 bg-transparent hover:bg-hover text-accent-strong text-sm cursor-pointer [&:hover]:underline" onClick={() => setVisible(setAllLayers(visible, true))}>
                  {t("Alle ein", "All on")}
                </button>
                <button type="button" className="py-0.5 px-1 bg-transparent hover:bg-hover text-accent-strong text-sm cursor-pointer [&:hover]:underline" onClick={() => setVisible(setAllLayers(visible, false))}>
                  {t("Alle aus", "All off")}
                </button>
              </span>
              <button type="button" className="icon-button" aria-label={t("Layer schließen", "Close layers")} onClick={() => setLayersOpen(false)}>
                <X size={15} />
              </button>
            </header>
            <ul className="flex-1 min-h-0 m-0 py-1 px-0 overflow-y-auto list-none">
              {scene.layers.map((layer, i) => (
                <li key={`${i}-${layer.name}`}>
                  {/* A row, not the form label of globals.css (a column with a margin). */}
                  <label className="flex flex-row items-center gap-2 min-h-8.5 m-0 py-0.5 px-3.5 text-md font-normal cursor-pointer [&:hover]:bg-hover">
                    <input className="shrink-0 w-4 h-4 m-0 accent-primary" type="checkbox" checked={!!visible[i]} onChange={() => setVisible(toggleLayer(visible, i))} />
                    <svg className="shrink-0 w-3.5 h-3.5 [&_rect]:stroke-border [&_rect]:stroke-1" viewBox="0 0 12 12" aria-hidden>
                      <rect x="0.5" y="0.5" width="11" height="11" rx="2.5" fill={layer.color === INK ? (paper === "dark" ? "#e8eaee" : "#1d2330") : hexColor(layer.color)} />
                    </svg>
                    <span className="flex-1 min-w-0 truncate">{layer.name}</span>
                    <small className="text-muted-foreground tabular-nums">{counts[i] || ""}</small>
                  </label>
                </li>
              ))}
            </ul>
          </section>
        )}
      </ViewerStage>
      {scene && (
        <ViewerInfo label={t("Zeichnungsangaben", "Drawing details")}>
          {size && (
            <span>
              {t("Größe:", "Size:")} <strong className="viewer2d-size">{formatBox(size, symbol, LOCALE_TAG)}</strong>
            </span>
          )}
          <span className="muted">
            {unit
              ? t(`Einheit: ${unit.symbol}`, `Unit: ${unit.symbol}`)
              : t("Die Zeichnung nennt keine Einheit – Maße in Zeichnungseinheiten.", "The drawing names no unit – lengths in drawing units.")}
          </span>
          {skipped > 0 && <span className="muted">{t(`${skipped} Objekte nicht dargestellt (3D, Bilder, Tabellen)`, `${skipped} objects not shown (3D, images, tables)`)}</span>}
          {scene.truncated && <span className="muted">{t("Sehr große Zeichnung – nur ein Teil wird gezeigt.", "Very large drawing – only part of it is shown.")}</span>}
          {measurements.length > 0 && (
            <ViewerMeasurements label={t("Messungen", "Measurements")}>
              {measurements.map((m, i) => (
                <li key={m.id}>
                  <span>{t(`Messung ${i + 1}:`, `Measurement ${i + 1}:`)}</span> <ViewerDistance>{formatLength(m.distance, symbol, LOCALE_TAG)}</ViewerDistance>
                  <small className="muted ml-0.5 max-sm:hidden">
                    {`Δx ${formatLength(m.dx, symbol, LOCALE_TAG)} · Δy ${formatLength(m.dy, symbol, LOCALE_TAG)}`}
                  </small>
                  <button type="button" className="icon-button w-6 h-6 p-1" aria-label={t(`Messung ${i + 1} entfernen`, `Remove measurement ${i + 1}`)} onClick={() => view()?.removeMeasurement(m.id)}>
                    <X size={13} />
                  </button>
                </li>
              ))}
            </ViewerMeasurements>
          )}
        </ViewerInfo>
      )}
    </ViewerDialog>
  );
}

function problemText(problem: DrawingProblem, t: (de: string, en: string) => string, format: "dxf" | "dwg") {
  const label = MODEL_FORMAT_LABELS[format];
  const exportHint = t("Exportiere die Zeichnung in deinem CAD-Programm als DXF und lade diese Datei hoch.", "Export the drawing as DXF from your CAD program and upload that file.");
  switch (problem.kind) {
    case "too-large":
      return t(
        `Diese Datei ist zu groß für die Zeichnungsansicht (höchstens ${problem.limitMb} MB für ${label}). Du kannst sie herunterladen und in einem CAD-Programm öffnen.`,
        `This file is too large for the drawing view (at most ${problem.limitMb} MB for ${label}). You can download it and open it in a CAD program.`,
      );
    case "download":
      return t("Die Datei konnte nicht geladen werden.", "The file could not be loaded.");
    case "empty":
      return t("Die Zeichnung enthält nichts, was sich in 2D zeigen lässt.", "The drawing contains nothing that can be shown in 2D.");
    case "binary":
      return t("Binäre DXF-Dateien kann die Zeichnungsansicht nicht lesen. Speichere die Zeichnung als DXF im Textformat (ASCII).", "The drawing view cannot read binary DXF files. Save the drawing as DXF in text format (ASCII).");
    case "memory":
      return t(`Für diese Zeichnung reicht der Speicher des Browsers nicht. ${exportHint}`, `The browser does not have enough memory for this drawing. ${exportHint}`);
    case "dwg":
      return problem.release
        ? t(`Diese DWG-Datei (AutoCAD ${problem.release}) ließ sich nicht lesen. ${exportHint}`, `This DWG file (AutoCAD ${problem.release}) could not be read. ${exportHint}`)
        : t(`Diese DWG-Version ließ sich nicht lesen. ${exportHint}`, `This DWG version could not be read. ${exportHint}`);
    case "reader":
      return problem.offline
        ? t(
            "DWG-Dateien brauchen beim ersten Öffnen eine Verbindung: Der DWG-Leser (etwa 11 MB) ist nicht in der Offline-Kopie.",
            "DWG files need a connection the first time: the DWG reader (about 11 MB) is not part of the offline copy.",
          )
        : t("Der DWG-Leser konnte nicht geladen werden. Versuche es noch einmal.", "The DWG reader could not be loaded. Please try again.");
    default:
      return t(`Die Datei ließ sich nicht als ${label} lesen. Du kannst sie herunterladen.`, `The file could not be read as ${label}. You can download it.`);
  }
}
