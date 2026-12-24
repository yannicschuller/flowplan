"use client";
// The viewer of images and diagrams (#1046): one item over the page, with
// zoom (buttons, Ctrl/⌘ + wheel, trackpad and touch pinch, + − 0 1), pan
// (drag, wheel, arrow keys when zoomed in), "Fit to screen" and "Actual
// size", and – for a document's images and Mermaid diagrams – previous and
// next through all of them in document order (← →, with a counter).
// Escape, the close button or a click beside the picture closes it; the
// focus stays inside while it is open and goes back to where it came from.
//
// Loaded on first use (modules/editor-kit/ui/image-viewer.tsx): document images and
// diagrams (modules/editor-kit/ui/expand-host.tsx), the image tools of the editor,
// comment attachments (#450) and images of a Files property (#928) all
// open this one viewer.
//
// Opened from inside a modal dialog (a database record), it is rendered in
// that dialog, as menus are (modules/ui/ui/layer-host.ts): in <body> it would
// take no clicks (the dialog turns pointer events off there) and Escape
// would close the record instead (#928). Marked as a layer of the dialog,
// Escape closes the viewer and the record stays.
//
// The picture's size and place are set from script through CSS custom
// properties (strict CSP, app/expand-viewer.css). Images are shown from
// their own file, cropped, turned and mirrored as in the page (#804,
// #1139): the frame is the picture as shown, which zoom, pan and fit work
// on, and the file's picture is placed in it as modules/files/image-view-dom.ts does
// in the page; "Open original" and "Download" keep the unchanged file. A
// diagram is its vector picture drawn at the shown size, so it stays sharp
// at any zoom. Nothing here changes the document.
import { htmlElementOf } from "@/modules/ui/dom-target";
import { useEffectEvent, useMemo, useRef, useState } from "react";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { createPortal } from "react-dom";
import {
  ArrowSquareOut,
  CaretLeft,
  CaretRight,
  Check,
  CopySimple,
  CornersIn,
  DownloadSimple,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
  PencilSimple,
  X,
  ClockCounterClockwise,
} from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { openFileVersions } from "@/modules/files/ui/file-version-requests";
import { renameFileAsk, useFileRename } from "@/modules/files/ui/file-rename";
import {
  DIAGRAM_FIT_MAX,
  actualView,
  clampPan,
  fitView,
  overflows,
  percent,
  pinchView,
  stepIndex,
  stepScale,
  svgOfDataUrl,
  svgSize,
  viewedContent,
  wheelScale,
  zoomAt,
  type ExpandItem,
  type Point,
  type Size,
  type View,
} from "@/modules/ui/expand-viewer";

// The modal dialog an element is in (not a popover inside it).
export const modalOf = (el: Element | null | undefined) => el?.closest?.<HTMLElement>('[role="dialog"][aria-modal="true"]') ?? null;

const FOCUSABLE = 'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';
const PAN_KEY = 60;
const buttonClass = "expand-viewer-button inline-grid place-items-center min-w-fixed-32 h-fixed-32 p-[0_theme(--spacing-fixed-6)] [font-weight:600] [text-decoration:none]";

function save(href: string, name: string) {
  const link = document.createElement("a");
  link.href = href;
  link.download = name;
  link.rel = "noopener";
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
  }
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
const loadDiagramTools = () => import("@/modules/editor-kit/diagram-tools");
// The picture for a diagram's downloads: Mermaid drawn light (#241).
async function exportUrl(item: Extract<ExpandItem, { kind: "diagram" }>) {
  if (item.exportUrl) return item.exportUrl();
  if (item.source) return import("@/modules/editor-kit/mermaid-render").then((m) => m.renderDiagram(item.source!, "light"));
  return Promise.resolve(item.url);
}

function ViewerButton({ label, children, ...props }: React.ComponentProps<"button"> & { label: string }) {
  return (
    <button type="button" className={buttonClass} aria-label={label} title={label} {...props}>
      {children}
    </button>
  );
}

export default function ExpandViewer({
  items,
  index: initial = 0,
  onClose,
  from,
}: {
  items: ExpandItem[];
  index?: number;
  onClose: () => void;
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
  const [natural, setNatural] = useState<Size | null>(null);
  const [box, setBox] = useState<Size | null>(null);
  const [view, setView] = useState<View | null>(null);
  // What is zoomed and fitted: the picture as the page shows it (#1139).
  const imageView = item.kind === "image" ? item.view : undefined;
  const shown = useMemo(() => (natural ? viewedContent(natural, imageView) : null), [natural, imageView]);
  const content = shown?.size ?? null;
  // While fitted, a new stage size fits again.
  const fitted = useRef(true);
  const [copied, setCopied] = useState(false);
  const [failure, setFailure] = useState("");
  const slide = useRef(0);
  const copyRequest = useRef(0);
  function downloadDiagram(diagram: Extract<ExpandItem, { kind: "diagram" }>, format: "svg" | "png") {
    const id = slide.current;
    setFailure("");
    exportUrl(diagram)
      .then(async (url) => format === "svg" ? url : (await loadDiagramTools()).diagramPng(url))
      .then((url) => {
        if (dialog.current && id === slide.current) save(url, `diagramm.${format}`);
      })
      .catch(() => {
        if (dialog.current && id === slide.current) setFailure(t("Das hat nicht geklappt.", "That didn't work."));
      });
  }
  const copySource = (source: string) => {
    const id = ++copyRequest.current;
    setCopied(false);
    setFailure("");
    const failed = () => {
      if (dialog.current && id === copyRequest.current) setFailure(t("Kopieren fehlgeschlagen.", "Copying failed."));
    };
    try {
      navigator.clipboard.writeText(source).then(() => {
        if (dialog.current && id === copyRequest.current) setCopied(true);
      }).catch(failed);
    } catch {
      failed();
    }
  };
  const dragged = useRef(false);
  // Whether the press began beside the picture (with the pointer captured,
  // the click lands on the stage even on the picture).
  const beside = useRef(false);

  const maxFit = item.kind === "diagram" ? DIAGRAM_FIT_MAX : 1;
  const fit = () => {
    if (!content || !box) return;
    fitted.current = true;
    setView(fitView(content, box, maxFit));
  };
  const actual = () => {
    if (!content || !box) return;
    fitted.current = false;
    setView(clampPan(actualView(content, box), content, box));
  };
  const zoom = (scale: (current: number) => number, at?: Point) => {
    if (!content || !box) return;
    fitted.current = false;
    setView((current) => {
      if (!current) return current;
      const point = at ?? { x: box.width / 2, y: box.height / 2 };
      return clampPan(zoomAt(current, scale(current.scale), point), content, box);
    });
  };
  const pan = (dx: number, dy: number) => {
    if (!content || !box) return;
    setView((current) => (current ? clampPan({ ...current, x: current.x + dx, y: current.y + dy }, content, box) : current));
  };
  const go = (delta: number) => {
    const next = stepIndex(index, delta, items.length);
    if (next === index) return;
    slide.current++;
    copyRequest.current++;
    setIndex(next);
    setNatural(null);
    setView(null);
    setCopied(false);
    setFailure("");
    fitted.current = true;
  };

  // The stage's size, now and when the window changes.
  useLayoutSync(() => {
    const element = stage.current;
    if (!element) return;
    const measure = () => setBox({ width: element.clientWidth, height: element.clientHeight });
    measure();
    if (typeof globalThis.ResizeObserver !== "function") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // The picture's natural size once it is known; fitted.
  const measured = (slideItem: ExpandItem) => {
    const img = picture.current;
    if (!img) return;
    const own = slideItem.kind === "diagram" ? svgSize(svgOfDataUrl(slideItem.url)) : null;
    const size = own ?? { width: img.naturalWidth || 600, height: img.naturalHeight || 400 };
    setNatural((current) => (current && current.width === size.width && current.height === size.height ? current : size));
  };
  useLayoutSync(() => {
    if (picture.current?.complete) measured(item);
  }, [item]);
  const hasView = useEffectEvent(() => !!view);
  const fitNow = useEffectEvent(() => fit());
  const clampView = useEffectEvent((size: Size, bounds: Size) => setView((current) => (current ? clampPan(current, size, bounds) : current)));
  useLayoutSync(() => {
    if (!content || !box) return;
    if (fitted.current || !hasView()) fitNow();
    else clampView(content, box);
  }, [content, box]);
  // Size and place, through custom properties (no style attribute): the
  // frame's in the stage, the file's picture's in the frame.
  useLayoutSync(() => {
    const holder = frame.current,
      img = picture.current;
    if (!holder || !img) return;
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
    for (const [name, value] of values) img.style.setProperty(name, String(value));
  }, [view, shown]);

  // The keys, the focus kept inside, the focus back on close.
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    const root = dialog.current;
    if (!root) return;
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
    if (event.ctrlKey || event.metaKey || event.altKey) return;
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
  });
  useSubscription(() => {
    const before = htmlElementOf(document.activeElement);
    // Back to the button or image it opened from when that can take the focus.
    const origin = from instanceof HTMLElement && from.matches(FOCUSABLE) ? from : before;
    close.current?.focus();
    const key = (event: KeyboardEvent) => onKey(event);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("keydown", key, true);
      origin?.focus?.({ preventScroll: true });
    };
  }, [from]);

  // Wheel: Ctrl/⌘ (and trackpad pinch) zooms at the pointer, else pans.
  const onWheel = useEffectEvent((event: WheelEvent, element: HTMLElement) => {
    event.preventDefault();
    const rect = element.getBoundingClientRect();
    if (event.ctrlKey || event.metaKey) zoom((s) => wheelScale(s, event.deltaY), { x: event.clientX - rect.left, y: event.clientY - rect.top });
    else pan(-event.deltaX, -event.deltaY);
  });
  useSubscription(() => {
    const element = stage.current;
    if (!element) return () => {};
    const wheel = (event: WheelEvent) => onWheel(event, element);
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, []);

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

  const title = item.title || (item.kind === "image" ? item.alt : "") || (item.kind === "image" ? t("Bild", "Image") : t("Diagramm", "Diagram"));
  const fitScale = content && box ? fitView(content, box, maxFit).scale : null;

  return createPortal(
    <div
      ref={dialog}
      className="image-viewer expand-viewer"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-layer=""
      tabIndex={-1}
      onClick={(e) => {
        // Not on to the record or row below in React's tree.
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="expand-viewer-panel flex min-w-[0] min-h-[0] overflow-hidden [background:var(--bg)] text-foreground shadow-raised">
        <div data-window-bar="" className="expand-viewer-bar flex flex-wrap items-center gap-[theme(--spacing-fixed-6)_theme(--spacing-fixed-12)] p-[theme(--spacing-fixed-8)_theme(--spacing-fixed-10)] [border-bottom:theme(--spacing-fixed-1)_solid_var(--border)]">
          <span className="expand-viewer-title min-w-[0] overflow-hidden [font-size:var(--text-base)] [font-weight:600] text-ellipsis whitespace-nowrap" title={title}>
            {title}
          </span>
          {items.length > 1 && (
            <div className="expand-viewer-group flex items-center gap-fixed-2">
              <ViewerButton label={t("Zurück", "Previous")} onClick={() => go(-1)} disabled={index === 0}><CaretLeft size={16} /></ViewerButton>
              <span className="expand-viewer-count" aria-live="polite">
                {index + 1} / {items.length}
              </span>
              <ViewerButton label={t("Weiter", "Next")} onClick={() => go(1)} disabled={index === items.length - 1}><CaretRight size={16} /></ViewerButton>
            </div>
          )}
          <div className="expand-viewer-group flex items-center gap-fixed-2">
            <ViewerButton label={t("Verkleinern", "Zoom out")} onClick={() => zoom((s) => stepScale(s, -1))}><MagnifyingGlassMinus size={16} /></ViewerButton>
            <output className="expand-viewer-zoom" aria-live="polite">
              {view ? percent(view.scale) : ""}
            </output>
            <ViewerButton label={t("Vergrößern", "Zoom in")} onClick={() => zoom((s) => stepScale(s, 1))}><MagnifyingGlassPlus size={16} /></ViewerButton>
            <ViewerButton label={t("An Bildschirm anpassen", "Fit to screen")} onClick={fit} aria-pressed={!!view && fitScale !== null && Math.abs(view.scale - fitScale) < 0.01}>
              <CornersIn size={16} />
            </ViewerButton>
            <button
              type="button"
              className="expand-viewer-button inline-grid place-items-center min-w-fixed-32 h-fixed-32 p-[0_theme(--spacing-fixed-6)] [font-weight:600] [text-decoration:none] expand-viewer-actual"
              aria-label={t("Originalgröße", "Actual size")}
              title={t("Originalgröße", "Actual size")}
              aria-pressed={!!view && Math.abs(view.scale - 1) < 0.01}
              onClick={actual}
            >
              1:1
            </button>
          </div>
          <div className="expand-viewer-group flex items-center gap-fixed-2">
            {item.kind === "image" ? (
              <>
                <a className={buttonClass} href={item.src} target="_blank" rel="noopener" aria-label={t("Original öffnen", "Open original")} title={t("Original öffnen", "Open original")}>
                  <ArrowSquareOut size={16} />
                </a>
                {/* Cropped or turned (#1139): the unchanged file, as "Open original" says. */}
                <ViewerButton label={item.view ? t("Original herunterladen", "Download original") : t("Herunterladen", "Download")} onClick={() => save(item.src, imageFileName(item))}><DownloadSimple size={16} /></ViewerButton>
                {renamable?.canRename && (
                  <ViewerButton label={t("Umbenennen", "Rename")} onClick={() => { renameFileAsk({ id: renamable.id, name: renamable.name }, t).catch(console.error); }}><PencilSimple size={16} /></ViewerButton>
                )}
                {renamable?.canVersion && (
                  <ViewerButton label={t("Versionen", "Versions")} onClick={() => { onClose(); openFileVersions({ id: renamable.id, name: renamable.name, mime: renamable.mime }); }}><ClockCounterClockwise size={16} /></ViewerButton>
                )}
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="expand-viewer-button inline-grid place-items-center min-w-fixed-32 h-fixed-32 p-[0_theme(--spacing-fixed-6)] [font-weight:600] [text-decoration:none] expand-viewer-text"
                  title={t("Als SVG herunterladen", "Download SVG")}
                  aria-label={t("Als SVG herunterladen", "Download SVG")}
                  onClick={() => downloadDiagram(item, "svg")}
                >
                  SVG
                </button>
                <button
                  type="button"
                  className="expand-viewer-button inline-grid place-items-center min-w-fixed-32 h-fixed-32 p-[0_theme(--spacing-fixed-6)] [font-weight:600] [text-decoration:none] expand-viewer-text"
                  title={t("Als PNG herunterladen", "Download PNG")}
                  aria-label={t("Als PNG herunterladen", "Download PNG")}
                  onClick={() => downloadDiagram(item, "png")}
                >
                  PNG
                </button>
                {item.source && (
                  <button
                    type="button"
                    className={buttonClass}
                    title={copied ? t("Kopiert", "Copied") : t("Quelltext kopieren", "Copy source")}
                    aria-label={copied ? t("Kopiert", "Copied") : t("Quelltext kopieren", "Copy source")}
                    onClick={() => copySource(item.source || "")}
                  >
                    {copied ? <Check size={16} /> : <CopySimple size={16} />}
                  </button>
                )}
              </>
            )}
            <button ref={close} type="button" className="expand-viewer-button inline-grid place-items-center min-w-fixed-32 h-fixed-32 p-[0_theme(--spacing-fixed-6)] [font-weight:600] [text-decoration:none] image-viewer-close" aria-label={t("Schließen", "Close")} title={t("Schließen", "Close")} onClick={onClose}>
              <X size={18} />
            </button>
          </div>
        </div>
        {failure && <div role="alert">{failure}</div>}
        <div
          ref={stage}
          className="expand-viewer-stage relative flex-1 min-h-[0] overflow-hidden [background:var(--surface)] touch-none [user-select:none]"
          data-kind={item.kind}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onDoubleClick={onDoubleClick}
          onClick={() => {
            // A click beside the picture (not the end of a drag) closes it.
            if (beside.current && !dragged.current) onClose();
            beside.current = false;
          }}
        >
          <span key={item.kind === "image" ? item.src : item.url} ref={frame} className="expand-viewer-frame" data-kind={item.kind}>
            <img
              ref={picture}
              className="expand-viewer-content absolute left-[calc(var(--expand-view-x,_0.5)_*_100%)] top-[calc(var(--expand-view-y,_0.5)_*_100%)] w-[calc(var(--expand-view-w,_1)_*_100%)] max-w-none h-[calc(var(--expand-view-h,_1)_*_100%)] max-h-none rounded-none"
              data-kind={item.kind}
              src={item.kind === "image" ? item.src : item.url}
              alt={item.kind === "image" ? item.alt : title}
              draggable={false}
              onLoad={() => measured(item)}
              onError={() => measured(item)}
            />
          </span>
        </div>
      </div>
    </div>,
    host,
  );
}
