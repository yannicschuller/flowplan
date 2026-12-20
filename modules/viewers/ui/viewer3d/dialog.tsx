"use client";
// The 3D viewer (#384), opened by openModel() through ModelViewerHost
// (modules/viewers/ui/model-viewer.tsx) and loaded on first use with three.js:
// turn, pan and zoom (mouse, touch, keys), the view cube and the View menu
// (#791), fit and home, wireframe, the size of the bounding box, its
// dimension lines (#791) and measuring distances on the surface. STEP and
// IGES load the CAD reader (WebAssembly) only now.
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useCallback, useRef, useState } from "react";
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
import { useT } from "@/modules/i18n/ui/i18n";
import { useMenuKeys } from "@/modules/ui/ui/menu-keys";
import { useViewerDialog } from "@/modules/ui/ui/use-viewer-dialog";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { MODEL_FORMAT_LABELS, isCadFormat, type LengthUnit, type ModelFormat } from "@/modules/files/model-formats";
import { cubeViewName, formatBox, formatLength, type CubeKey, type DimensionAxis, type FaceView, type StandardView, type Vec3 } from "@/modules/viewers/model-geometry";
import { ModelLoadError, loadModel, type LoadProblem } from "./load";
import { ModelScene, type Measurement, type ViewName } from "./scene";
import { cn } from "@/modules/ui/cn";
import { ViewerBar, ViewerDialog, ViewerDistance, ViewerDivider, ViewerHint, ViewerInfo, ViewerMeasurements, ViewerMessage, ViewerStage, ViewerTool, ViewerTools } from "@/modules/ui/ui/viewer-parts";

type Info = { size: Vec3; unit: LengthUnit; assumedUnit: boolean; triangles: number };

// The faces of the view cube: where each one points and, seen from outside
// and upright, its right and up – as cube keys [right, front, up]. A face
// is a 3 × 3 grid: the middle shows the face, the sides the edges and the
// corners the corners (modules/viewers/model-geometry.ts cubeDirection).
const CUBE_FACES: [FaceView, CubeKey, CubeKey, CubeKey][] = [
  ["front", [0, 1, 0], [1, 0, 0], [0, 0, 1]],
  ["back", [0, -1, 0], [-1, 0, 0], [0, 0, 1]],
  ["right", [1, 0, 0], [0, -1, 0], [0, 0, 1]],
  ["left", [-1, 0, 0], [0, 1, 0], [0, 0, 1]],
  ["top", [0, 0, 1], [1, 0, 0], [0, -1, 0]],
  ["bottom", [0, 0, -1], [1, 0, 0], [0, 1, 0]],
];
// Each face turned to its side of the cube, half an edge out from the middle;
// `is-<face>` stays as a hook for the tests.
const FACE_CLASSES = {
  front: "is-front [transform:translateZ(calc(var(--viewcube-size)/2))]",
  back: "is-back [transform:rotateY(180deg)_translateZ(calc(var(--viewcube-size)/2))]",
  right: "is-right [transform:rotateY(90deg)_translateZ(calc(var(--viewcube-size)/2))]",
  left: "is-left [transform:rotateY(-90deg)_translateZ(calc(var(--viewcube-size)/2))]",
  top: "is-top [transform:rotateX(90deg)_translateZ(calc(var(--viewcube-size)/2))]",
  bottom: "is-bottom [transform:rotateX(-90deg)_translateZ(calc(var(--viewcube-size)/2))]",
} satisfies Record<FaceView, string>;
const cells = (normal: CubeKey, right: CubeKey, up: CubeKey) =>
  [1, 0, -1].flatMap((row) => [-1, 0, 1].map((column): CubeKey => {
    const coordinate = (i: number) => normal[i] + column * right[i] + row * up[i];
    return [coordinate(0), coordinate(1), coordinate(2)];
  }));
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
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<ModelScene | null>(null);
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
  const { ref: menuRef, onKeyDown: menuKeyDown } = useMenuKeys<HTMLDivElement>({ open: viewMenu, close: () => setViewMenu(false), trigger: viewButton });
  const cube = useRef<HTMLDivElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  const cad = isCadFormat(format);
  const name = title || MODEL_FORMAT_LABELS[format];

  // After each picture: the view cube turns with the camera, the labels of
  // the dimension lines go to their lines. Custom properties set from
  // script – the CSP allows no style attributes.
  const placeOverlay = useCallback((scene: ModelScene | null) => {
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
  }, []);
  useLayoutSync(() => {
    if (info || dimensions) placeOverlay(sceneRef.current);
  }, [placeOverlay, info, dimensions]);

  const load = useCallback(async (signal: AbortSignal) => {
    const model = await loadModel(src, format, signal);
    if (signal.aborted || !canvas.current || !stage.current) return;
    let scene: ModelScene;
    try {
      scene = new ModelScene(canvas.current, model.root, model.up, {
        onMeasurements: setMeasurements,
        onPending: setPending,
        onView: setView,
        label: (distance) => formatLength(distance, model.unit, LOCALE_TAG),
        onFrame: () => placeOverlay(sceneRef.current),
      });
    } catch {
      // No WebGL (switched off, or an old device).
      setProblem({ kind: "parse" });
      setInfo(null);
      return;
    }
    let observer: ResizeObserver | undefined;
    signal.addEventListener("abort", () => {
      observer?.disconnect();
      scene.dispose();
      sceneRef.current = null;
    }, { once: true });
    sceneRef.current = scene;
    const box = stage.current;
    const measure = () => {
      if (!signal.aborted) scene.resize(box.clientWidth, box.clientHeight);
    };
    measure();
    observer = new ResizeObserver(measure);
    observer.observe(box);
    scene.home(false);
    setInfo({ size: scene.size, unit: model.unit, assumedUnit: model.assumedUnit, triangles: model.triangles });
  }, [src, format, placeOverlay]);
  useAbortableTask(load, {
    onError(error) {
      setProblem(error instanceof ModelLoadError ? error.problem : { kind: "parse" });
    },
  });

  // Keys, focus in and back to the opener, the page held (#727).
  const dialog = useViewerDialog((event) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "Escape") return onClose();
    const scene = sceneRef.current;
    if (!scene || (event.target instanceof Element && event.target.closest("input, textarea, [contenteditable=true]"))) return;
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
      // Lines in the theme's accent, as the labels.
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
    <ViewerDialog label={name} dialogRef={dialog}>
      <ViewerBar icon={<Cube size={20} aria-hidden />} name={name} format={MODEL_FORMAT_LABELS[format]}>
        <a className="icon-button" href={src} download={name} aria-label={t("Herunterladen", "Download")} title={t("Original herunterladen", "Download the original")}>
          <DownloadSimple size={18} />
        </a>
        <button type="button" className="icon-button" aria-label={t("Schließen", "Close")} title={t("Schließen", "Close")} onClick={onClose}>
          <X size={18} />
        </button>
      </ViewerBar>
      <ViewerTools label={t("3D-Ansicht", "3D view")}>
        <ViewerTool disabled={!ready} onClick={() => scene()?.home()} aria-label={t("Startansicht", "Home view")} title={t("Startansicht (0)", "Home view (0)")}>
          <HouseSimple size={18} />
        </ViewerTool>
        <ViewerTool disabled={!ready} onClick={() => scene()?.fit()} aria-label={t("Einpassen", "Fit to view")} title={t("Ganzes Modell zeigen", "Show the whole model")}>
          <ArrowsIn size={18} />
        </ViewerTool>
        <ViewerTool disabled={!ready} onClick={() => scene()?.zoom(1)} aria-label={t("Vergrößern", "Zoom in")} title={t("Vergrößern (+)", "Zoom in (+)")}>
          <MagnifyingGlassPlus size={18} />
        </ViewerTool>
        <ViewerTool disabled={!ready} onClick={() => scene()?.zoom(-1)} aria-label={t("Verkleinern", "Zoom out")} title={t("Verkleinern (−)", "Zoom out (−)")}>
          <MagnifyingGlassMinus size={18} />
        </ViewerTool>
        <ViewerDivider />
        <ViewerTool
          ref={viewButton}
          labelled
          disabled={!ready}
          aria-haspopup="menu"
          aria-expanded={viewMenu}
          onClick={openViewMenu}
          aria-label={t("Ansicht", "View||3D view")}
          title={t("Ansicht wählen (1–6, 0)", "Choose a view (1–6, 0)")}
        >
          <Perspective size={18} />
          <span>{t("Ansicht", "View||3D view")}</span>
        </ViewerTool>
        <ViewerDivider />
        <ViewerTool labelled disabled={!ready} aria-pressed={measuring} onClick={toggleMeasuring} aria-label={t("Messen", "Measure||3D tool")} title={t("Zwei Punkte auf der Oberfläche anklicken", "Click two points on the surface")}>
          <Ruler size={18} />
          <span>{t("Messen", "Measure||3D tool")}</span>
        </ViewerTool>
        {measurements.length > 0 && (
          <ViewerTool onClick={() => scene()?.clearMeasurements()} aria-label={t("Messungen löschen", "Clear measurements")} title={t("Messungen löschen", "Clear measurements")}>
            <Trash size={18} />
          </ViewerTool>
        )}
        <ViewerTool
          labelled
          disabled={!ready}
          aria-pressed={!!dimensions}
          onClick={toggleDimensions}
          aria-label={t("Maße", "Dimensions||3D tool")}
          title={t("Breite, Tiefe und Höhe als Maßlinien zeigen", "Show width, depth and height as dimension lines")}
        >
          <BoundingBox size={18} />
          <span>{t("Maße", "Dimensions||3D tool")}</span>
        </ViewerTool>
        <ViewerTool disabled={!ready} aria-pressed={wireframe} onClick={toggleWireframe} aria-label={t("Drahtgitter", "Wireframe")} title={t("Drahtgitter", "Wireframe")}>
          <CubeTransparent size={18} />
        </ViewerTool>
      </ViewerTools>
      <ViewerStage stageRef={stage}>
        {/* Its size comes from here (the renderer never sets a style
            attribute); the scene is drawn transparent over the stage.
            Fingers turn, pinch and pan the model, not the page. */}
        <canvas
          ref={canvas}
          className={cn(
            "viewer3d-canvas absolute inset-0 block w-full h-full touch-none opacity-0 transition-opacity duration-(--motion-slow) ease-out [&.is-measuring]:cursor-crosshair focus-visible:outline-2 focus-visible:outline-primary focus-visible:-outline-offset-2",
            ready && "opacity-100",
          )}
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
          // Each label at the middle of its line (--dimension-x/-y, set by the scene).
          <div className="absolute inset-0 pointer-events-none" ref={labels} aria-hidden="true">
            {dimensions.map(({ axis, value }) => (
              <span
                key={axis}
                className="viewer3d-dimension absolute top-(--dimension-y,0rem) left-(--dimension-x,0rem) py-0.5 px-1.75 border border-primary rounded-[0.375rem] bg-background-veil text-accent-strong text-sm font-semibold tabular-nums leading-snug whitespace-nowrap [transform:translate(-50%,-50%)] [&.is-hidden]:invisible"
                data-axis={axis}
              >
                {formatLength(value, unit, LOCALE_TAG)}
              </span>
            ))}
          </div>
        )}
        {ready && (
          // The view cube (#791): turns with the camera; a face, edge or
          // corner turns the camera there. Pointer only – the View menu and
          // the keys 1–6 and 0 do the same for the keyboard and screen readers.
          // The box leaves room for the turned cube (up to √3 its edge
          // across); only the faces take the pointer, the rest of the box
          // lets it through to the model. The scene sets the cube's rotation
          // as --viewcube-transform after each picture.
          <div className="viewcube absolute top-1 right-1 z-2 w-[calc(var(--viewcube-size)*1.75)] h-[calc(var(--viewcube-size)*1.75)] select-none touch-manipulation pointer-events-none max-sm:top-0 max-sm:right-0" aria-hidden="true" data-view={view}>
            <div className="viewcube-body absolute top-[calc(var(--viewcube-size)*0.375)] left-[calc(var(--viewcube-size)*0.375)] w-(--viewcube-size) h-(--viewcube-size) transform-3d transform-(--viewcube-transform)" ref={cube}>
              {CUBE_FACES.map(([face, normal, right, up]) => (
                // A 3 × 3 grid: the middle is the face, the sides its edges, the corners the cube's corners.
                <div key={face} className={cn("viewcube-face absolute inset-0 display-grid grid-cols-[22%_56%_22%] grid-rows-[22%_56%_22%] border border-cube-edge rounded-[0.1875rem] bg-cube-face text-secondary-text backface-hidden", FACE_CLASSES[face], face === view && "bg-cube-active")}>
                  {cells(normal, right, up).map((key, i) => (
                    <div
                      key={i}
                      className={cn("viewcube-cell cursor-pointer pointer-events-auto [&:hover]:bg-cube-hover", i === 4 && "is-face")}
                      data-view={cubeViewName(key)}
                      title={i === 4 ? viewLabel(face) : undefined}
                      onClick={() => scene()?.showDirection(key)}
                    />
                  ))}
                  <span className={cn("viewcube-label absolute inset-0 flex items-center justify-center overflow-hidden text-foreground text-xs font-semibold tracking-[0.01em] pointer-events-none max-sm:text-[0.5625rem]", face === view && "text-accent-strong")}>
                    {viewLabel(face)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
        {viewMenu && (
          // Below its button, in the stage (--viewer3d-menu-x).
          <div
            ref={menuRef}
            className="absolute top-1.5 left-(--viewer3d-menu-x,0.5rem) z-3 flex flex-col min-w-50 p-1.25 border border-border rounded-md bg-background shadow-raised animate-fade-in-quick"
            role="menu"
            aria-label={t("Ansicht", "View||3D view")}
            onKeyDown={menuKeyDown}
          >
            {MENU_VIEWS.map(([id, key]) => (
              <button
                key={id}
                type="button"
                className="flex items-center justify-between gap-4 min-h-8.5 py-1.5 px-2.5 rounded-[0.375rem] bg-transparent text-foreground text-md text-left cursor-pointer [&:hover]:bg-hover focus-visible:bg-hover focus-visible:outline-none aria-checked:text-accent-strong aria-checked:font-semibold"
                role="menuitemradio"
                aria-checked={view === id}
                aria-keyshortcuts={key}
                onClick={() => chooseView(id)}
              >
                <span>{id === "iso" ? t("Isometrisch", "Isometric") : viewLabel(id)}</span>
                <kbd className="min-w-5 py-px px-1.5 border border-border rounded-[0.3125rem] text-secondary-text [font-family:inherit] text-xs text-center" aria-hidden="true">
                  {key}
                </kbd>
              </button>
            ))}
          </div>
        )}
        {!info && !problem && (
          <ViewerMessage role="status">
            {cad
              ? t("CAD-Datei wird gelesen … Beim ersten Mal lädt K-Note dafür den CAD-Leser (etwa 7 MB).", "Reading the CAD file … The first time, K-Note loads the CAD reader for it (about 7 MB).")
              : t("3D-Modell wird geladen …", "Loading 3D model …")}
          </ViewerMessage>
        )}
        {problem && (
          <ViewerMessage error role="alert">
            {problemText(problem, t, format)}
          </ViewerMessage>
        )}
        {ready && measuring && (
          <ViewerHint>
            {pending ? t("Jetzt den zweiten Punkt anklicken.", "Now click the second point.") : t("Klicke einen Punkt auf der Oberfläche an.", "Click a point on the surface.")}
          </ViewerHint>
        )}
      </ViewerStage>
      {info && (
        <ViewerInfo label={t("Modellangaben", "Model details")}>
          <span>
            {t("Abmessungen:", "Dimensions:")} <strong className="viewer3d-size">{formatBox(info.size, unit, LOCALE_TAG)}</strong>
          </span>
          <span className="muted">{t(`${info.triangles.toLocaleString(LOCALE_TAG)} Dreiecke`, `${info.triangles.toLocaleString(LOCALE_TAG)} triangles`)}</span>
          {info.assumedUnit && (
            <span className="muted">{t(`${MODEL_FORMAT_LABELS[format]} speichert keine Einheit – angenommen: Millimeter.`, `${MODEL_FORMAT_LABELS[format]} stores no unit – millimetres assumed.`)}</span>
          )}
          {measurements.length > 0 && (
            <ViewerMeasurements label={t("Messungen", "Measurements")}>
              {measurements.map((m, i) => (
                <li key={m.id}>
                  <span>{t(`Messung ${i + 1}:`, `Measurement ${i + 1}:`)}</span> <ViewerDistance>{formatLength(m.distance, unit, LOCALE_TAG)}</ViewerDistance>
                  <button type="button" className="icon-button w-6 h-6 p-1" aria-label={t(`Messung ${i + 1} entfernen`, `Remove measurement ${i + 1}`)} onClick={() => scene()?.removeMeasurement(m.id)}>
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
