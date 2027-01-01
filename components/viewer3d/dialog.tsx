"use client";
// The 3D viewer (#384), opened by openModel() through ModelViewerHost
// (components/model-viewer.tsx) and loaded on first use with three.js:
// turn, pan and zoom (mouse, touch, keys), the view cube and the View menu
// (#791), fit and home, wireframe, the size of the bounding box, its
// dimension lines (#791) and measuring distances on the surface. STEP and
// IGES load the CAD reader (WebAssembly) only now.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowsIn,
  BoundingBox,
  Cube,
  CubeTransparent,
  DownloadSimple,
  HouseSimple,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
  Perspective,
  Ruler,
  Trash,
  X,
} from "@phosphor-icons/react";
import { ContextMenuSheet } from "../context-menu-sheet";
import { useT } from "../i18n";
import { useToolbarKeys } from "../toolbar-keys";
import { DownloadStatus } from "../download-status";
import type { Progress } from "@/lib/progress-fetch";
import { useKeyboardHints } from "@/lib/keyboard-hints";
import { useMenuKeys } from "../menu-keys";
import { SHEET_MEDIA } from "../ui";
import { useMedia } from "../use-media";
import { useViewerDialog } from "../use-viewer-dialog";
import { singleKeyOff } from "@/lib/keymap";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { MODEL_FORMAT_LABELS, isCadFormat, type LengthUnit, type ModelFormat } from "@/lib/model-formats";
import { cubeViewName, formatBox, formatLength, type CubeKey, type DimensionAxis, type FaceView, type StandardView, type Vec3 } from "@/lib/model-geometry";
import { ModelLoadError, loadModel, type LoadProblem } from "./load";
import { ModelScene, type Measurement, type ViewName } from "./scene";
import "@/app/viewer3d.css";

type Info = { size: Vec3; unit: LengthUnit; assumedUnit: boolean; triangles: number };

// The faces of the view cube: where each one points and, seen from outside
// and upright, its right and up – as cube keys [right, front, up]. A face
// is a 3 × 3 grid: the middle shows the face, the sides the edges and the
// corners the corners (lib/model-geometry.ts cubeDirection).
const CUBE_FACES: [FaceView, CubeKey, CubeKey, CubeKey][] = [
  ["front", [0, 1, 0], [1, 0, 0], [0, 0, 1]],
  ["back", [0, -1, 0], [-1, 0, 0], [0, 0, 1]],
  ["right", [1, 0, 0], [0, -1, 0], [0, 0, 1]],
  ["left", [-1, 0, 0], [0, 1, 0], [0, 0, 1]],
  ["top", [0, 0, 1], [1, 0, 0], [0, -1, 0]],
  ["bottom", [0, 0, -1], [1, 0, 0], [0, 1, 0]],
];
const cells = (normal: CubeKey, right: CubeKey, up: CubeKey) =>
  [1, 0, -1].flatMap((row) => [-1, 0, 1].map((column) => normal.map((n, i) => n + column * right[i] + row * up[i]) as CubeKey));
// The View menu's entries and their keys (1–6; 0 is the home view, iso).
const MENU_VIEWS: [StandardView, string][] = [
  ["front", "1"],
  ["back", "2"],
  ["left", "3"],
  ["right", "4"],
  ["top", "5"],
  ["bottom", "6"],
  ["iso", "0"],
];

export default function ModelViewerDialog({ src, title, format, onClose }: { src: string; title: string; format: ModelFormat; onClose: () => void }) {
  const t = useT();
  const toolbarKeys = useToolbarKeys<HTMLDivElement>();
  const keyHints = useKeyboardHints();
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<ModelScene | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [info, setInfo] = useState<Info | null>(null);
  const [problem, setProblem] = useState<LoadProblem | null>(null);
  const [view, setView] = useState<ViewName>("iso");
  const [measuring, setMeasuring] = useState(false);
  const [pending, setPending] = useState(false);
  const [measurements, setMeasurements] = useState<Measurement[]>([]);
  const [wireframe, setWireframe] = useState(false);
  const [dimensions, setDimensions] = useState<{ axis: DimensionAxis; value: number }[] | null>(null);
  const [viewMenu, setViewMenu] = useState(false);
  const viewButton = useRef<HTMLButtonElement>(null);
  const phone = useMedia(SHEET_MEDIA);
  const menu = useMenuKeys<HTMLDivElement>({ open: viewMenu && !phone, close: () => setViewMenu(false), trigger: viewButton });
  const cube = useRef<HTMLDivElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  const unitRef = useRef<LengthUnit>("mm");
  const cad = isCadFormat(format);
  const name = title || MODEL_FORMAT_LABELS[format];

  // After each picture: the view cube turns with the camera, the labels of
  // the dimension lines go to their lines. Custom properties set from
  // script – the CSP allows no style attributes (app/viewer3d.css).
  const placeOverlay = () => {
    const scene = sceneRef.current;
    if (!scene) return;
    cube.current?.style.setProperty("--viewcube-transform", scene.cubeTransform());
    const box = labels.current;
    if (!box) return;
    for (const label of scene.dimensionLabels()) {
      const element = box.querySelector<HTMLElement>(`[data-axis="${label.axis}"]`);
      if (!element) continue;
      // Kept whole on the stage (a line may run past its edge on a phone).
      const halfW = element.offsetWidth / 2 + 4,
        halfH = element.offsetHeight / 2 + 4;
      const x = Math.min(Math.max(label.x, halfW), Math.max(halfW, box.clientWidth - halfW));
      const y = Math.min(Math.max(label.y, halfH), Math.max(halfH, box.clientHeight - halfH));
      element.style.setProperty("--dimension-x", `${x}px`);
      element.style.setProperty("--dimension-y", `${y}px`);
      element.classList.toggle("is-hidden", label.hidden);
    }
  };
  const placeRef = useRef(placeOverlay);
  useEffect(() => {
    placeRef.current = placeOverlay;
  });
  useLayoutEffect(() => placeRef.current(), [info, dimensions]);

  useEffect(() => {
    const controller = new AbortController();
    let scene: ModelScene | null = null;
    let observer: ResizeObserver | null = null;
    loadModel(src, format, controller.signal, (now) => !controller.signal.aborted && setProgress(now))
      .then((model) => {
        if (controller.signal.aborted || !canvas.current || !stage.current) return;
        unitRef.current = model.unit;
        try {
          scene = new ModelScene(canvas.current, model.root, model.up, {
            onMeasurements: setMeasurements,
            onPending: setPending,
            onView: setView,
            label: (distance) => formatLength(distance, unitRef.current, LOCALE_TAG),
            onFrame: () => placeRef.current(),
          });
        } catch {
          // No WebGL (switched off, or an old device).
          setProblem({ kind: "parse" });
          setInfo(null);
          return;
        }
        sceneRef.current = scene;
        const box = stage.current;
        const measure = () => scene?.resize(box.clientWidth, box.clientHeight);
        measure();
        observer = new ResizeObserver(measure);
        observer.observe(box);
        scene.home(false);
        setInfo({ size: scene.size, unit: model.unit, assumedUnit: model.assumedUnit, triangles: model.triangles });
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        setProblem(error instanceof ModelLoadError ? error.problem : { kind: "parse" });
      });
    return () => {
      controller.abort();
      observer?.disconnect();
      scene?.dispose();
      sceneRef.current = null;
    };
  }, [src, format]);

  // Keys, focus in and back to the opener, the page held (#727).
  const dialog = useViewerDialog((event) => {
    if (event.metaKey || event.ctrlKey || event.altKey || singleKeyOff(event)) return;
    if (event.key === "Escape") return onClose();
    const scene = sceneRef.current;
    if (!scene || (event.target as HTMLElement | null)?.closest?.("input, textarea, [contenteditable=true]")) return;
    if (event.key === "+" || event.key === "=") scene.zoom(1);
    else if (event.key === "-") scene.zoom(-1);
    else if (event.key === "0" || event.key === "Home") scene.home();
    else {
      // 1–6: the faces, as in the View menu (#791).
      const entry = MENU_VIEWS.find(([, key]) => key === event.key);
      if (!entry) return;
      scene.setView(entry[0]);
    }
    event.preventDefault();
  });

  const scene = () => sceneRef.current;
  const toggleDimensions = () => {
    const current = scene();
    if (!current) return;
    const next = !dimensions;
    if (next) {
      // Lines in the theme's accent, as the labels (app/viewer3d.css).
      const color = getComputedStyle(current.canvas).getPropertyValue("--blue").trim();
      current.setDimensions(true, color || undefined);
      setDimensions(current.dimensionLabels().map(({ axis, value }) => ({ axis, value })));
    } else {
      current.setDimensions(false);
      setDimensions(null);
    }
  };
  const chooseView = (id: StandardView) => {
    setViewMenu(false);
    scene()?.setView(id);
  };
  const toggleMeasuring = () => {
    const next = !measuring;
    setMeasuring(next);
    scene()?.setMeasuring(next);
  };
  const toggleWireframe = () => {
    const next = !wireframe;
    setWireframe(next);
    scene()?.setWireframe(next);
  };
  // i18n-table: 2 – [view, German, English]
  const viewNames: [FaceView, string, string][] = [
    ["front", "Vorne", "Front||3D view"],
    ["back", "Hinten", "Back||3D view"],
    ["left", "Links", "Left||3D view"],
    ["right", "Rechts", "Right||3D view"],
    ["top", "Oben", "Top||3D view"],
    ["bottom", "Unten", "Bottom||3D view"],
  ];
  const viewLabel = (id: FaceView) => {
    const [, de, en] = viewNames.find(([v]) => v === id)!;
    return t(de, en);
  };
  const menuLabel = (id: StandardView) => (id === "iso" ? t("Isometrisch", "Isometric") : viewLabel(id));
  const openViewMenu = () => {
    // The menu hangs below its button, in the stage (the toolbar scrolls
    // sideways and would cut it off).
    const button = viewButton.current?.getBoundingClientRect();
    const box = stage.current?.getBoundingClientRect();
    if (button && box) stage.current?.style.setProperty("--viewer3d-menu-x", `${Math.max(8, Math.min(button.left - box.left, box.width - 216))}px`);
    setViewMenu(!viewMenu);
  };
  const ready = !!info && !problem;
  const unit = info?.unit || "mm";
  return (
    <div className="viewer3d" role="dialog" aria-modal="true" aria-label={name} ref={dialog} tabIndex={-1}>
      <header className="viewer3d-bar">
        <Cube size={20} aria-hidden />
        <strong title={name}>{name}</strong>
        <span className="viewer3d-format">{MODEL_FORMAT_LABELS[format]}</span>
        <span className="viewer3d-actions">
          <a className="icon-button" href={src} download={name} aria-label={t("Herunterladen", "Download")} title={t("Original herunterladen", "Download the original")}>
            <DownloadSimple size={18} />
          </a>
          <button type="button" className="icon-button" aria-label={t("Schließen", "Close")} title={t("Schließen", "Close")} onClick={onClose}>
            <X size={18} />
          </button>
        </span>
      </header>
      <div ref={toolbarKeys} className="viewer3d-tools" role="toolbar" aria-label={t("3D-Ansicht", "3D view")}>
        <button type="button" className="viewer3d-tool" disabled={!ready} onClick={() => scene()?.home()} aria-label={t("Startansicht", "Home view")} title={t("Startansicht", "Home view") + keyHints.suffix("0")}>
          <HouseSimple size={18} />
        </button>
        <button type="button" className="viewer3d-tool" disabled={!ready} onClick={() => scene()?.fit()} aria-label={t("Einpassen", "Fit to view")} title={t("Ganzes Modell zeigen", "Show the whole model")}>
          <ArrowsIn size={18} />
        </button>
        <button type="button" className="viewer3d-tool" disabled={!ready} onClick={() => scene()?.zoom(1)} aria-label={t("Vergrößern", "Zoom in")} title={t("Vergrößern", "Zoom in") + keyHints.suffix("Plus")}>
          <MagnifyingGlassPlus size={18} />
        </button>
        <button type="button" className="viewer3d-tool" disabled={!ready} onClick={() => scene()?.zoom(-1)} aria-label={t("Verkleinern", "Zoom out")} title={t("Verkleinern", "Zoom out") + keyHints.suffix("-")}>
          <MagnifyingGlassMinus size={18} />
        </button>
        <span className="viewer3d-divider" aria-hidden />
        <button
          ref={viewButton}
          type="button"
          className="viewer3d-tool is-labelled"
          disabled={!ready}
          aria-haspopup="menu"
          aria-expanded={viewMenu}
          onClick={openViewMenu}
          aria-label={t("Ansicht", "View||3D view")}
          title={t("Ansicht wählen (1–6, 0)", "Choose a view (1–6, 0)")}
        >
          <Perspective size={18} />
          <span>{t("Ansicht", "View||3D view")}</span>
        </button>
        <span className="viewer3d-divider" aria-hidden />
        <button type="button" className="viewer3d-tool is-labelled" disabled={!ready} aria-pressed={measuring} onClick={toggleMeasuring} aria-label={t("Messen", "Measure||3D tool")} title={t("Zwei Punkte auf der Oberfläche anklicken", "Click two points on the surface")}>
          <Ruler size={18} />
          <span>{t("Messen", "Measure||3D tool")}</span>
        </button>
        {measurements.length > 0 && (
          <button type="button" className="viewer3d-tool" onClick={() => scene()?.clearMeasurements()} aria-label={t("Messungen löschen", "Clear measurements")} title={t("Messungen löschen", "Clear measurements")}>
            <Trash size={18} />
          </button>
        )}
        <button
          type="button"
          className="viewer3d-tool is-labelled"
          disabled={!ready}
          aria-pressed={!!dimensions}
          onClick={toggleDimensions}
          aria-label={t("Maße", "Dimensions||3D tool")}
          title={t("Breite, Tiefe und Höhe als Maßlinien zeigen", "Show width, depth and height as dimension lines")}
        >
          <BoundingBox size={18} />
          <span>{t("Maße", "Dimensions||3D tool")}</span>
        </button>
        <button type="button" className="viewer3d-tool" disabled={!ready} aria-pressed={wireframe} onClick={toggleWireframe} aria-label={t("Drahtgitter", "Wireframe")} title={t("Drahtgitter", "Wireframe")}>
          <CubeTransparent size={18} />
        </button>
      </div>
      <div className="viewer3d-stage" ref={stage}>
        <canvas
          ref={canvas}
          className={`viewer3d-canvas${ready ? " is-ready" : ""}`}
          tabIndex={0}
          role="img"
          aria-label={t(
            `3D-Ansicht von ${name}. Ziehen dreht, mit zwei Fingern oder rechter Maustaste verschieben, Mausrad oder zwei Finger zoomen; Pfeiltasten verschieben.`,
            `3D view of ${name}. Drag to turn, two fingers or the right mouse button to pan, the wheel or a pinch to zoom; arrow keys pan.`,
          )}
          data-view={view}
        />
        {ready && dimensions && (
          // The values are in the bar below as well: for screen readers there.
          <div className="viewer3d-dimensions" ref={labels} aria-hidden="true">
            {dimensions.map(({ axis, value }) => (
              <span key={axis} className="viewer3d-dimension" data-axis={axis}>
                {formatLength(value, unit, LOCALE_TAG)}
              </span>
            ))}
          </div>
        )}
        {ready && (
          // The view cube (#791): turns with the camera; a face, edge or
          // corner turns the camera there. Pointer only – the View menu and
          // the keys 1–6 and 0 do the same for the keyboard and screen readers.
          <div className="viewcube" aria-hidden="true" data-view={view}>
            <div className="viewcube-body" ref={cube}>
              {CUBE_FACES.map(([face, normal, right, up]) => (
                <div key={face} className={`viewcube-face is-${face}`}>
                  {cells(normal, right, up).map((key, i) => (
                    <div key={i} className={`viewcube-cell${i === 4 ? " is-face" : ""}`} data-view={cubeViewName(key)} title={i === 4 ? viewLabel(face) : undefined} onClick={() => scene()?.showDirection(key)} />
                  ))}
                  <span className="viewcube-label">{viewLabel(face)}</span>
                </div>
              ))}
            </div>
          </div>
        )}
        {viewMenu && phone && (
          <ContextMenuSheet
            title={t("Ansicht", "View||3D view")}
            items={MENU_VIEWS.map(([id]) => ({ icon: null, label: menuLabel(id), checked: view === id, run: () => scene()?.setView(id) }))}
            className="viewer3d-sheet"
            onClose={() => setViewMenu(false)}
          />
        )}
        {viewMenu && !phone && (
          <div ref={menu.ref} className="viewer3d-menu" role="menu" aria-label={t("Ansicht", "View||3D view")} onKeyDown={menu.onKeyDown}>
            {MENU_VIEWS.map(([id, key]) => (
              <button key={id} type="button" role="menuitemradio" aria-checked={view === id} aria-keyshortcuts={keyHints.aria(key)} onClick={() => chooseView(id)}>
                <span>{menuLabel(id)}</span>
                {keyHints.keys(key) && <kbd aria-hidden="true">{key}</kbd>}
              </button>
            ))}
          </div>
        )}
        {!info && !problem && (
          <DownloadStatus
            className="viewer3d-message"
            progress={progress}
            loading={t("3D-Modell wird geladen …", "Loading 3D model …")}
            reading={
              cad
                ? t("CAD-Datei wird gelesen … Beim ersten Mal lädt Flowplan dafür den CAD-Leser (etwa 7 MB).", "Reading the CAD file … The first time, Flowplan loads the CAD reader for it (about 7 MB).")
                : t(`Liest ${name} …`, `Reading ${name} …`)
            }
          />
        )}
        {problem && (
          <p className="viewer3d-message is-error" role="alert">
            {problemText(problem, t, format)}
          </p>
        )}
        {ready && measuring && (
          <p className="viewer3d-hint" role="status">
            {pending ? t("Jetzt den zweiten Punkt anklicken.", "Now click the second point.") : t("Klicke einen Punkt auf der Oberfläche an.", "Click a point on the surface.")}
          </p>
        )}
      </div>
      {info && (
        <footer className="viewer3d-info" aria-label={t("Modellangaben", "Model details")}>
          <span>
            {t("Abmessungen:", "Dimensions:")} <strong className="viewer3d-size">{formatBox(info.size, unit, LOCALE_TAG)}</strong>
          </span>
          <span className="muted">{t(`${info.triangles.toLocaleString(LOCALE_TAG)} Dreiecke`, `${info.triangles.toLocaleString(LOCALE_TAG)} triangles`)}</span>
          {info.assumedUnit && (
            <span className="muted">{t(`${MODEL_FORMAT_LABELS[format]} speichert keine Einheit – angenommen: Millimeter.`, `${MODEL_FORMAT_LABELS[format]} stores no unit – millimetres assumed.`)}</span>
          )}
          {measurements.length > 0 && (
            <ol className="viewer3d-measurements" aria-label={t("Messungen", "Measurements")} aria-live="polite">
              {measurements.map((m, i) => (
                <li key={m.id}>
                  <span>{t(`Messung ${i + 1}:`, `Measurement ${i + 1}:`)}</span> <strong className="viewer3d-distance">{formatLength(m.distance, unit, LOCALE_TAG)}</strong>
                  <button type="button" className="icon-button" aria-label={t(`Messung ${i + 1} entfernen`, `Remove measurement ${i + 1}`)} onClick={() => scene()?.removeMeasurement(m.id)}>
                    <X size={13} />
                  </button>
                </li>
              ))}
            </ol>
          )}
        </footer>
      )}
    </div>
  );
}

function problemText(problem: LoadProblem, t: (de: string, en: string) => string, format: ModelFormat) {
  const label = MODEL_FORMAT_LABELS[format];
  switch (problem.kind) {
    case "too-large":
      return t(
        `Diese Datei ist zu groß für die 3D-Ansicht (höchstens ${problem.limitMb} MB für ${label}). Du kannst sie herunterladen und in einem CAD-Programm öffnen.`,
        `This file is too large for the 3D view (at most ${problem.limitMb} MB for ${label}). You can download it and open it in a CAD program.`,
      );
    case "download":
      return t("Die Datei konnte nicht geladen werden.", "The file could not be loaded.");
    case "empty":
      return t("Die Datei enthält keine Flächen, die sich anzeigen lassen.", "The file contains no surfaces that can be shown.");
    case "compressed":
      return t(
        "Dieses glTF-Modell ist mit Draco oder KTX2 komprimiert; das kann die 3D-Ansicht nicht lesen. Du kannst es herunterladen.",
        "This glTF model is compressed with Draco or KTX2, which the 3D view cannot read. You can download it.",
      );
    case "external":
      return t(
        "Diese glTF-Datei verweist auf weitere Dateien (.bin, Texturen). Lade das Modell als GLB hoch, dann ist alles in einer Datei.",
        "This glTF file refers to other files (.bin, textures). Upload the model as GLB to have everything in one file.",
      );
    case "reader":
      return problem.offline
        ? t(
            "STEP- und IGES-Dateien brauchen beim ersten Öffnen eine Verbindung: Der CAD-Leser (etwa 7 MB) ist nicht in der Offline-Kopie.",
            "STEP and IGES files need a connection the first time: the CAD reader (about 7 MB) is not part of the offline copy.",
          )
        : t("Der CAD-Leser konnte nicht geladen werden. Versuche es noch einmal.", "The CAD reader could not be loaded. Please try again.");
    default:
      return t(`Die Datei ließ sich nicht als ${label} lesen. Du kannst sie herunterladen.`, `The file could not be read as ${label}. You can download it.`);
  }
}
