"use client";
// The viewer of images and diagrams (#1046): one item over the page, with
// zoom (buttons, Ctrl/⌘ + wheel, trackpad and touch pinch, + − 0 1), pan
// (drag, wheel, arrow keys when zoomed in), "Fit to screen" and "Actual
// size", and – for a document's images and Mermaid diagrams – previous and
// next through all of them in document order (← →, with a counter).
// Escape, the close button or a click beside the picture closes it; the
// focus stays inside while it is open and goes back to where it came from.
//
// Loaded on first use (components/image-viewer.tsx): document images and
// diagrams (components/expand-host.tsx), the image tools of the editor,
// comment attachments (#450) and images of a Files property (#928) all
// open this one viewer.
//
// Opened from inside a modal dialog (a database record), it is rendered in
// that dialog, as menus are (components/layer-host.ts): in <body> it would
// take no clicks (the dialog turns pointer events off there) and Escape
// would close the record instead (#928). Marked as a layer of the dialog,
// Escape closes the viewer and the record stays.
//
// The picture's size and place are set from script through CSS custom
// properties (strict CSP, app/expand-viewer.css). Images are shown from
// their own file, cropped, turned and mirrored as in the page (#804,
// #1139): the frame is the picture as shown, which zoom, pan and fit work
// on, and the file's picture is placed in it as lib/image-view-dom.ts does
// in the page; "Open original" and "Download" keep the unchanged file. A
// diagram is its vector picture drawn at the shown size, so it stays sharp
// at any zoom. Nothing here changes the document.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { PictureWait, modalOf } from "./expand-viewer-loading";
import { useNextPictures, usePictureLoad } from "./expand-viewer-picture";
import { LoadFailed } from "./load-state";
import {
  ArrowSquareOut,
  CaretLeft,
  CaretRight,
  CopySimple,
  CornersIn,
  DownloadSimple,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
  PencilSimple,
  X,
  ClockCounterClockwise,
} from "@phosphor-icons/react";
import { CopyButton } from "./confirm-button";
import { useT } from "./i18n";
import { openFileVersions } from "./file-versions";
import { renameFileAsk, useFileRename } from "./file-rename";
import { singleKeyOff } from "@/lib/keymap";
import {
  DIAGRAM_FIT_MAX,
  actualView,
  clampPan,
  fitView,
  itemTitle,
  opensOriginal,
  overflows,
  percent,
  pinchView,
  stepIndex,
  stepScale,
  viewedContent,
  wheelScale,
  zoomAt,
  type ExpandItem,
  type Point,
  type Size,
  type View,
} from "@/lib/expand-viewer";

const FOCUSABLE = 'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';
const PAN_KEY = 60;

function save(href: string, name: string) {
  const link = document.createElement("a");
  link.href = href;
  link.download = name;
  link.rel = "noopener";
  document.body.append(link);
  link.click();
  link.remove();
}
// A file name for an image's download: the alt text when it is one, else the address's.
function imageFileName(item: { src: string; alt: string }) {
  if (/\.[a-z0-9]{2,5}$/i.test(item.alt)) return item.alt;
  try {
    return decodeURIComponent(new URL(item.src, location.href).pathname.split("/").pop() || "") || "image";
  } catch {
    return "image";
  }
}
// The picture for a diagram's downloads: Mermaid drawn light (#241).
function exportUrl(item: Extract<ExpandItem, { kind: "diagram" }>) {
  if (item.exportUrl) return item.exportUrl();
  if (item.source) return import("@/lib/mermaid-render").then((m) => m.renderDiagram(item.source!, "light"));
  return Promise.resolve(item.url);
}

export default function ExpandViewer({
  items,
  index: initial = 0,
  onClose,
  from,
  still,
}: {
  items: ExpandItem[];
  index?: number;
  onClose: () => void;
  // The name of the frame when this could not load (components/load-view.tsx).
  title?: string;
  // The frame was there before (components/expand-viewer-loading.tsx).
  still?: boolean;
  // Where it opened from: the element clicked, else the focus.
  from?: Element | null;
}) {
  const t = useT();
  const [index, setIndex] = useState(() => Math.min(Math.max(0, initial), items.length - 1));
  const item = items[index];
  // An uploaded picture's stored name (#1138): "Umbenennen" for those who
  // may edit its page.
  const renamable = useFileRename(item?.kind === "image" ? item.src : null);
  const dialog = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLSpanElement>(null);
  const picture = useRef<HTMLImageElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const [host] = useState(() => modalOf(from ?? document.activeElement) ?? document.body);
  // The picture's natural size, the stage's size and the view.
  const load = usePictureLoad(item, picture);
  const natural = load.size;
  useNextPictures(items, index, load.phase === "loaded");
  const [box, setBox] = useState<Size | null>(null);
  const [view, setView] = useState<View | null>(null);
  // What is zoomed and fitted: the picture as the page shows it (#1139).
  const imageView = item.kind === "image" ? item.view : undefined;
  const shown = useMemo(() => (natural ? viewedContent(natural, imageView) : null), [natural, imageView]);
  const content = shown?.size ?? null;
  // While fitted, a new stage size fits again.
  const fitted = useRef(true);
  const dragged = useRef(false);
  // Whether the press began beside the picture (with the pointer captured,
  // the click lands on the stage even on the picture).
  const beside = useRef(false);

  const maxFit = item.kind === "diagram" ? DIAGRAM_FIT_MAX : 1;
  const fit = useCallback(() => {
    if (!content || !box) return;
    fitted.current = true;
    setView(fitView(content, box, maxFit));
  }, [content, box, maxFit]);
  const actual = useCallback(() => {
    if (!content || !box) return;
    fitted.current = false;
    setView(clampPan(actualView(content, box), content, box));
  }, [content, box]);
  const zoom = useCallback(
    (scale: (current: number) => number, at?: Point) => {
      if (!content || !box) return;
      fitted.current = false;
      setView((current) => {
        if (!current) return current;
        const point = at ?? { x: box.width / 2, y: box.height / 2 };
        return clampPan(zoomAt(current, scale(current.scale), point), content, box);
      });
    },
    [content, box],
  );
  const pan = useCallback(
    (dx: number, dy: number) => {
      if (!content || !box) return;
      setView((current) => (current ? clampPan({ ...current, x: current.x + dx, y: current.y + dy }, content, box) : current));
    },
    [content, box],
  );
  const go = (delta: number) => {
    const next = stepIndex(index, delta, items.length);
    if (next === index) return;
    setIndex(next);
    setView(null);
    fitted.current = true;
  };

  // The stage's size, now and when the window changes.
  useLayoutEffect(() => {
    const element = stage.current;
    if (!element) return;
    const measure = () => setBox({ width: element.clientWidth, height: element.clientHeight });
    measure();
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // Fitted once the picture's size is known, before it is painted.
  useLayoutEffect(() => {
    if (!content || !box) return;
    if (fitted.current || !view) fit();
    else setView((current) => (current ? clampPan(current, content, box) : current));
    // Only when the sizes change, or another picture is shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content, box, index]);
  // Size and place, through custom properties (no style attribute): the
  // frame's in the stage, the file's picture's in the frame.
  useLayoutEffect(() => {
    const holder = frame.current;
    if (!holder) return;
    const ready = !!(view && shown);
    holder.toggleAttribute("data-placed", ready);
    if (!view || !shown) return;
    holder.style.setProperty("--expand-w", `${shown.size.width * view.scale}px`);
    holder.style.setProperty("--expand-h", `${shown.size.height * view.scale}px`);
    holder.style.setProperty("--expand-x", `${view.x}px`);
    holder.style.setProperty("--expand-y", `${view.y}px`);
    const p = shown.placement;
    const values: [string, string | number][] = [
      ["--expand-view-x", p.x],
      ["--expand-view-y", p.y],
      ["--expand-view-w", p.w],
      ["--expand-view-h", p.h],
      ["--expand-view-rotate", `${p.rotate}deg`],
      ["--expand-view-sx", p.sx],
      ["--expand-view-sy", p.sy],
    ];
    for (const [name, value] of values) holder.style.setProperty(name, String(value));
  }, [view, shown, load.attempt]);

  // The keys, the focus kept inside, the focus back on close.
  const keys = useRef<(event: KeyboardEvent) => void>(() => {});
  keys.current = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    const root = dialog.current;
    if (!root) return;
    // Renaming the file opens a dialog above: its field and its Tab are its own.
    const above = event.target instanceof Element ? event.target.closest("input, textarea, [contenteditable='true'], [role='dialog'], [role='alertdialog'], dialog") : null;
    if (above && above !== root && !above.contains(root)) return;
    if (event.key === "Tab") {
      const focusable = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => !el.hidden);
      if (!focusable.length) return;
      const first = focusable[0],
        last = focusable[focusable.length - 1];
      const inside = root.contains(document.activeElement);
      if (event.shiftKey && (!inside || document.activeElement === first)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (!inside || document.activeElement === last)) {
        event.preventDefault();
        first.focus();
      }
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey || singleKeyOff(event)) return;
    const zoomedIn = !!(view && content && box && overflows(view, content, box));
    const handled = (() => {
      switch (event.key) {
        case "+":
        case "=":
          zoom((s) => stepScale(s, 1));
          return true;
        case "-":
        case "_":
          zoom((s) => stepScale(s, -1));
          return true;
        case "0":
          fit();
          return true;
        case "1":
          actual();
          return true;
        case "ArrowLeft":
          if (zoomedIn) pan(PAN_KEY, 0);
          else go(-1);
          return true;
        case "ArrowRight":
          if (zoomedIn) pan(-PAN_KEY, 0);
          else go(1);
          return true;
        case "ArrowUp":
          if (zoomedIn) pan(0, PAN_KEY);
          return zoomedIn;
        case "ArrowDown":
          if (zoomedIn) pan(0, -PAN_KEY);
          return zoomedIn;
      }
      return false;
    })();
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    // Back to the button or image it opened from when that can take the focus.
    const origin = from instanceof HTMLElement && from.matches(FOCUSABLE) ? from : before;
    close.current?.focus();
    const key = (event: KeyboardEvent) => keys.current(event);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("keydown", key, true);
      origin?.focus?.({ preventScroll: true });
    };
  }, [from]);

  // Wheel: Ctrl/⌘ (and trackpad pinch) zooms at the pointer, else pans.
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      if (event.ctrlKey || event.metaKey) zoom((s) => wheelScale(s, event.deltaY), { x: event.clientX - rect.left, y: event.clientY - rect.top });
      else pan(-event.deltaX, -event.deltaY);
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [zoom, pan]);

  // Dragging pans; two fingers pinch.
  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef<{ view: View; start: Point; distance: number; mid: Point } | null>(null);
  const local = (event: { clientX: number; clientY: number }): Point => {
    const rect = stage.current!.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  const startGesture = () => {
    const points = [...pointers.current.values()];
    if (!view || !points.length) return (gesture.current = null);
    const [a, b] = points;
    gesture.current = b
      ? { view, start: a, distance: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } }
      : { view, start: a, distance: 0, mid: a };
  };
  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    dragged.current = false;
    beside.current = event.target === event.currentTarget;
    pointers.current.set(event.pointerId, local(event));
    event.currentTarget.setPointerCapture?.(event.pointerId);
    startGesture();
  };
  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(event.pointerId) || !gesture.current || !content || !box) return;
    pointers.current.set(event.pointerId, local(event));
    const g = gesture.current;
    const points = [...pointers.current.values()];
    if (points.length >= 2 && g.distance > 0) {
      const [a, b] = points;
      fitted.current = false;
      dragged.current = true;
      setView(clampPan(pinchView(g.view, g.distance, Math.hypot(a.x - b.x, a.y - b.y), g.mid, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }), content, box));
      return;
    }
    const p = points[0];
    const dx = p.x - g.start.x,
      dy = p.y - g.start.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) dragged.current = true;
    setView(clampPan({ ...g.view, x: g.view.x + dx, y: g.view.y + dy }, content, box));
  };
  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    startGesture();
  };

  // Double click: from fitted to actual size (or twice that, for a picture
  // fitted at its actual size) at the pointer, else back to fitted.
  const onDoubleClick = (event: React.MouseEvent) => {
    if (!view || !content || !box) return;
    const fitScale = fitView(content, box, maxFit).scale;
    if (Math.abs(view.scale - fitScale) > 0.01) return fit();
    const target = Math.abs(fitScale - 1) < 0.01 ? 2 : 1;
    zoom(() => target, local(event));
  };

  const title = itemTitle(item, t);
  const failed = load.phase === "failed";
  const button = (label: string, icon: React.ReactNode, action: () => void, extra: Record<string, unknown> = {}) => (
    <button type="button" className="expand-viewer-button" aria-label={label} title={label} onClick={action} {...extra}>
      {icon}
    </button>
  );
  const fitScale = content && box ? fitView(content, box, maxFit).scale : null;

  return createPortal(
    <div
      ref={dialog}
      className="image-viewer expand-viewer"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-layer=""
      data-still={still || undefined}
      tabIndex={-1}
      onClick={(e) => {
        // Not on to the record or row below in React's tree.
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="expand-viewer-panel">
        <div className="expand-viewer-bar">
          <span className="expand-viewer-title" title={title}>
            {title}
          </span>
          {items.length > 1 && (
            <div className="expand-viewer-group">
              {button(t("Zurück", "Previous"), <CaretLeft size={16} />, () => go(-1), { disabled: index === 0 })}
              <span className="expand-viewer-count" aria-live="polite">
                {index + 1} / {items.length}
              </span>
              {button(t("Weiter", "Next"), <CaretRight size={16} />, () => go(1), { disabled: index === items.length - 1 })}
            </div>
          )}
          <div className="expand-viewer-group">
            {button(t("Verkleinern", "Zoom out"), <MagnifyingGlassMinus size={16} />, () => zoom((s) => stepScale(s, -1)))}
            <output className="expand-viewer-zoom" aria-live="polite">
              {view ? percent(view.scale) : ""}
            </output>
            {button(t("Vergrößern", "Zoom in"), <MagnifyingGlassPlus size={16} />, () => zoom((s) => stepScale(s, 1)))}
            {button(t("An Bildschirm anpassen", "Fit to screen"), <CornersIn size={16} />, fit, {
              "aria-pressed": !!view && fitScale !== null && Math.abs(view.scale - fitScale) < 0.01,
            })}
            <button
              type="button"
              className="expand-viewer-button expand-viewer-actual"
              aria-label={`1:1, ${t("Originalgröße", "Actual size")}`}
              title={t("Originalgröße", "Actual size")}
              aria-pressed={!!view && Math.abs(view.scale - 1) < 0.01}
              onClick={actual}
            >
              1:1
            </button>
          </div>
          <div className="expand-viewer-group">
            {item.kind === "image" ? (
              <>
                {opensOriginal(item) && (
                  <a className="expand-viewer-button" href={item.src} target="_blank" rel="noopener" aria-label={t("Original öffnen", "Open original")} title={t("Original öffnen", "Open original")}>
                    <ArrowSquareOut size={16} />
                  </a>
                )}
                {/* Cropped or turned (#1139): the unchanged file, as "Open original" says. */}
                {button(
                  item.view ? t("Original herunterladen", "Download original") : t("Herunterladen", "Download"),
                  <DownloadSimple size={16} />,
                  () => save(item.src, imageFileName(item)),
                )}
                {renamable?.canRename &&
                  button(t("Umbenennen", "Rename"), <PencilSimple size={16} />, () => void renameFileAsk({ id: renamable.id, name: renamable.name }, t))}
                {renamable?.canVersion &&
                  button(t("Versionen", "Versions"), <ClockCounterClockwise size={16} />, () => {
                    onClose();
                    openFileVersions({ id: renamable.id, name: renamable.name, mime: renamable.mime });
                  })}
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="expand-viewer-button expand-viewer-text"
                  title={t("Als SVG herunterladen", "Download SVG")}
                  aria-label={t("Als SVG herunterladen", "Download SVG")}
                  onClick={() => void exportUrl(item).then((url) => save(url, t("diagramm.svg", "diagram.svg")))}
                >
                  SVG
                </button>
                <button
                  type="button"
                  className="expand-viewer-button expand-viewer-text"
                  title={t("Als PNG herunterladen", "Download PNG")}
                  aria-label={t("Als PNG herunterladen", "Download PNG")}
                  onClick={() =>
                    void exportUrl(item)
                      .then((url) => import("@/lib/diagram-tools").then((m) => m.diagramPng(url)))
                      .then((png) => save(png, t("diagramm.png", "diagram.png")))
                  }
                >
                  PNG
                </button>
                {item.source &&
                  (
                    <CopyButton className="expand-viewer-button" label={t("Quelltext kopieren", "Copy source")} icon={<CopySimple size={16} />} value={item.source} />
                  )}
              </>
            )}
            <button ref={close} type="button" className="expand-viewer-button image-viewer-close" aria-label={t("Schließen", "Close")} title={t("Schließen", "Close")} onClick={onClose}>
              <X size={18} />
            </button>
          </div>
        </div>
        <div
          ref={stage}
          className="expand-viewer-stage"
          data-kind={item.kind}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onDoubleClick={onDoubleClick}
          onClick={(e) => {
            // A click beside the picture (not the end of a drag) closes it.
            if (beside.current && !dragged.current) onClose();
            beside.current = false;
          }}
        >
          <span
            key={`${load.attempt} ${item.kind === "image" ? item.src : item.url}`}
            ref={frame}
            className="expand-viewer-frame"
            data-kind={item.kind}
            data-loading={load.phase !== "loaded" || undefined}
            hidden={failed && !load.background}
          >
            {load.background && <span className="expand-viewer-content" aria-hidden style={{ backgroundImage: load.background, backgroundSize: "100% 100%" }} />}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              ref={picture}
              className="expand-viewer-content"
              data-kind={item.kind}
              src={item.kind === "image" ? item.src : item.url}
              alt={item.kind === "image" ? item.alt : title}
              draggable={false}
              hidden={failed}
              onLoad={load.onLoad}
              onError={load.onError}
            />
          </span>
          {load.phase === "waiting" && <PictureWait over={!!(load.background && view)} />}
          {failed && (
            // Not a press on the stage, which pans and closes.
            <div className="expand-viewer-failed" data-over={(!!load.background && !!view) || undefined} onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
              <LoadFailed error={null} size="sm" onRetry={load.retry} />
            </div>
          )}
        </div>
      </div>
    </div>,
    host,
  );
}
