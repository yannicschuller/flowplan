"use client";
// "Präsentieren": the notebook full screen, one sheet at a time (Fullscreen
// API where the browser has it – otherwise, as in the iPhone/iPad app, an
// overlay over everything), without toolbars. Arrow keys, Page Up/Down (a
// clicker), Space, Home/End and a horizontal swipe move; Escape ends.
// Tools: the laser pointer (a glowing dot with a short fading trail) and a
// marker whose strokes fade after a few seconds – neither is saved. Links on
// the sheets follow with a tap.
//
// Follow mode (use-notebook-live.ts): while someone presents, the others
// who have the notebook open get "Folgen" – the same view, showing the
// presenter's sheet and pointer live. Readers follow too.
import { useCallback, useEffectEvent, useRef, useState } from "react";
import { useWindowListener } from "@/modules/ui/ui/browser-effects";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { useSubscription } from "@/modules/ui/ui/effects";
import { createPortal } from "react-dom";
import { CaretLeft, CaretRight, CursorClick, Hand, HighlighterCircle, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { InkLayer } from "./ink/ink-layer";
import { PaperSvg, PdfBackground } from "./paper";
import { useFileSrc } from "./ink/ink-picture";
import { SheetLinks } from "./sheet-links";
import { usePresenting, type LivePoint, type Presenter } from "./use-notebook-live";
import { clientToPage, type PageSize } from "@/modules/shared/ink/coords";
import type { InkDoc } from "@/modules/shared/ink/model";
import type { Paper, PaperLayout } from "@/modules/shared/notebook-paper";
import type { NotebookSheet } from "@/modules/notebooks/notebook";
import type { NotebookLinkTarget } from "@/modules/notebooks/notebook-organize-model";
import { pointerTrail, type TrailPoint } from "@/modules/notebooks/notebook-pointer";
import { shortcutLetter } from "@/modules/ui/keymap";
import { exitAnyFullscreen, fullscreenElement, requestFullscreen } from "@/modules/shared/fullscreen";
import { useKeyboardHints } from "@/modules/ui/keyboard-hints";

type Tool = "laser" | "marker" | "hand";
type Stroke = { points: TrailPoint[]; ended: number | null };
export const LASER_MS = 700;
export const MARKER_MS = 3000;

// Trails and fading strokes of one pointer (own or the presenter's).
function usePointerInk(sheetId: string | undefined, announceSheet?: (id: string) => void) {
  const announce = useEffectEvent((id: string) => announceSheet?.(id));
  const [visible, setVisible] = useState<{ laser: TrailPoint[]; strokes: Stroke[] }>({ laser: [], strokes: [] });
  const laser = useRef<TrailPoint[]>([]);
  const strokes = useRef<Stroke[]>([]);
  const frame = useRef(0);
  const animate = useCallback(() => {
    cancelAnimationFrame(frame.current);
    const tick = () => {
      const now = Date.now();
      laser.current = laser.current.filter((p) => now - p.t < LASER_MS);
      strokes.current = strokes.current.filter((s) => s.ended === null || now - s.ended < MARKER_MS);
      setVisible({ laser: laser.current, strokes: strokes.current });
      if (laser.current.length || strokes.current.length) frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  }, []);
  useSubscription(() => {
    if (sheetId !== undefined) announce(sheetId);
    laser.current = [];
    strokes.current = [];
    animate();
    return () => cancelAnimationFrame(frame.current);
  }, [animate, sheetId]);
  const point = useCallback((p: LivePoint | null) => {
      const now = Date.now();
      const open = strokes.current.find((s) => s.ended === null);
      if (p?.laser) laser.current = [...laser.current, { x: p.x, y: p.y, t: now }].slice(-60);
      if (open) {
        const next = p?.mark
          ? { points: [...open.points, { x: p.x, y: p.y, t: now }], ended: null }
          : { ...open, ended: now };
        strokes.current = strokes.current.map((stroke) => stroke === open ? next : stroke);
      } else if (p?.mark) {
        strokes.current = [...strokes.current, { points: [{ x: p.x, y: p.y, t: now }], ended: null }];
      }
      animate();
    }, [animate]);
  return { ...visible, point };
}

function PointerLayer({ size, laser, strokes, scale }: { size: PageSize; laser: TrailPoint[]; strokes: Stroke[]; scale: number }) {
  const now = Date.now();
  const unit = 1 / (scale || 1);
  const trail = pointerTrail(laser, now, LASER_MS);
  const head = laser[laser.length - 1];
  return (
    <svg className="notebook-pointer-layer absolute inset-[0] w-full h-full overflow-visible pointer-events-none" viewBox={`0 0 ${size.width} ${size.height}`} preserveAspectRatio="none" aria-hidden="true">
      {strokes.map((s, i) => {
        const fade = s.ended === null ? 1 : Math.max(0, Math.min(1, (MARKER_MS - (now - s.ended)) / 1000));
        return (
          <polyline
            key={i}
            className="notebook-marker-stroke fill-none mix-blend-multiply"
            points={s.points.map((p) => `${p.x},${p.y}`).join(" ")}
            strokeWidth={unit * 18}
            style={{ opacity: 0.45 * fade }}
          />
        );
      })}
      {trail.map((segment, i) => (
        <line key={i} className="notebook-laser-trail" x1={segment.x1} y1={segment.y1} x2={segment.x2} y2={segment.y2} strokeWidth={unit * 5 * segment.weight} style={{ opacity: segment.weight }} />
      ))}
      {head && now - head.t < LASER_MS && (
        <>
          <circle className="notebook-laser-glow fill-laser-glow opacity-[0.28]" cx={head.x} cy={head.y} r={unit * 14} />
          <circle className="notebook-laser-dot fill-laser-dot" cx={head.x} cy={head.y} r={unit * 5} />
        </>
      )}
    </svg>
  );
}

// Escape ends the presentation only after the browser entered full screen.
// A late grant after closing must be released too.
function subscribeFullscreen(el: HTMLDivElement | null, close: () => void) {
  let entered = false;
  let gone = false;
  const change = () => {
    const now = fullscreenElement(document);
    if (el && now === el) entered = true;
    else if (entered && !now) {
      entered = false;
      close();
    }
  };
  document.addEventListener("fullscreenchange", change);
  document.addEventListener("webkitfullscreenchange", change);
  requestFullscreen(el).then((granted) => {
    if (!granted) return;
    // Closed while the browser was still asking: leave again.
    if (gone) return exitAnyFullscreen(document);
    if (fullscreenElement(document) === el) entered = true;
  }).catch(() => console.warn("Notebook fullscreen request failed"));
  return () => {
    gone = true;
    document.removeEventListener("fullscreenchange", change);
    document.removeEventListener("webkitfullscreenchange", change);
    exitAnyFullscreen(document);
  };
}

export function NotebookPresentation({
  pageId,
  title,
  sheets,
  sizes,
  layouts,
  doc,
  start,
  follow,
  onPoint,
  onSheet,
  onFollowLink,
  onClose,
}: {
  pageId: string;
  title: string;
  sheets: NotebookSheet[];
  sizes: Map<string, PageSize>;
  layouts: Map<string, { paper: Paper; layout: PaperLayout | null }>;
  doc: InkDoc;
  start: string;
  // Following someone: their sheet and pointer; without, this person presents.
  follow: Presenter | null;
  onPoint: (listener: (p: Presenter) => void) => () => void;
  onSheet?: (sheetId: string) => void;
  onFollowLink: (target: { page: string }) => void;
  onClose: (sheetId: string) => void;
}) {
  const keyHints = useKeyboardHints();
  const t = useT();
  const fileUrl = useFileSrc();
  const root = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(() => Math.max(0, sheets.findIndex((s) => s.id === start)));
  const followed = follow ? sheets.findIndex((s) => s.id === follow.sheet) : -1;
  const shownIndex = follow ? Math.max(0, followed) : Math.min(index, sheets.length - 1);
  const sheet = sheets[shownIndex];
  const [tool, setTool] = useState<Tool>("laser");
  const [since] = useState(() => Date.now());
  const presenting = usePresenting(pageId, follow ? null : sheet ? { sheet: sheet.id, since } : null);
  const sheetId = sheet?.id;
  const sheetRef = useLiveRef(sheetId);
  const ink = usePointerInk(sheetId, follow ? undefined : onSheet);
  const presenter = follow?.userId;
  const { point } = ink;

  // The presenter's pointer, while following.
  const subscribe = onPoint;
  useSubscription(() => {
    if (presenter === undefined) return () => undefined;
    return subscribe((p) => {
      if (p.userId === presenter && p.sheet === sheetRef.current) point(p.point);
    });
  }, [point, presenter, sheetRef, subscribe]);

  // ---- Full screen ----
  const close = () => onClose(sheetId || start);
  const closeFullscreen = useEffectEvent(close);
  useSubscription(() => subscribeFullscreen(root.current, closeFullscreen), []);

  // ---- Moving through the sheets ----
  const go = (step: number | "first" | "last") => {
    if (follow) return;
    setIndex((i) => (step === "first" ? 0 : step === "last" ? sheets.length - 1 : Math.max(0, Math.min(sheets.length - 1, i + step))));
  };
  // ---- Controls that hide while nothing happens ----
  const [awake, setAwake] = useState(true);
  const sleep = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleSleep = useCallback(() => {
    if (sleep.current) clearTimeout(sleep.current);
    sleep.current = setTimeout(() => setAwake(false), 2600);
  }, []);
  const wake = () => {
    setAwake(true);
    scheduleSleep();
  };
  useSubscription(() => {
    scheduleSleep();
    return () => {
      if (sleep.current) clearTimeout(sleep.current);
    };
  }, [scheduleSleep]);

  useWindowListener("keydown", (event) => {
    if (event.target instanceof Element && event.target.closest("input, textarea, [contenteditable=true]")) return;
    const k = shortcutLetter(event);
    if (k === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"].includes(k)) {
      event.preventDefault();
      go(1);
    } else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace"].includes(k)) {
      event.preventDefault();
      go(-1);
    } else if (k === "Home" || k === "End") {
      event.preventDefault();
      go(k === "Home" ? "first" : "last");
    } else if (!follow && !event.metaKey && !event.ctrlKey && !event.altKey && (k === "l" || k === "m" || k === "h")) {
      setTool(k === "l" ? "laser" : k === "m" ? "marker" : "hand");
    } else return;
    wake();
  }, true);

  // ---- The sheet, fit into the screen ----
  const [screen, setScreen] = useState({ width: 1024, height: 768 });
  useSubscription(() => {
    const measure = () => setScreen({ width: window.innerWidth, height: window.innerHeight });
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  const size = sheet ? sizes.get(sheet.id)! : { width: 595, height: 842 };
  const look = sheet ? layouts.get(sheet.id) : undefined;
  const pad = 16;
  const scale = Math.min((screen.width - pad * 2) / size.width, (screen.height - pad * 2) / size.height);
  const width = Math.max(1, Math.floor(size.width * scale));
  const height = Math.max(1, Math.floor(size.height * scale));

  // ---- Pointer: laser, marker, swipe ----
  const surface = useRef<HTMLDivElement>(null);
  const gesture = useRef<{ pointer: number; x: number; y: number; type: string; drawing: boolean } | null>(null);
  const toSheet = (event: React.PointerEvent) => clientToPage(event.clientX, event.clientY, surface.current!.getBoundingClientRect(), size);
  const emit = (p: LivePoint | null) => {
    ink.point(p);
    presenting.move(p);
  };
  const down = (event: React.PointerEvent) => {
    wake();
    if (follow || (event.target instanceof Element && event.target.closest(".notebook-links a, .notebook-links button"))) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const drawing = tool !== "hand";
    gesture.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, type: event.pointerType, drawing };
    if (drawing) {
      event.preventDefault();
      surface.current?.setPointerCapture?.(event.pointerId);
      emit({ ...toSheet(event), laser: tool === "laser", mark: tool === "marker" });
    }
  };
  const move = (event: React.PointerEvent) => {
    if (follow) return;
    const g = gesture.current;
    // A mouse with the laser points without a button pressed.
    if (!g && event.pointerType === "mouse" && tool === "laser") {
      emit({ ...toSheet(event), laser: true });
      return;
    }
    if (!g || g.pointer !== event.pointerId || !g.drawing) return;
    const events = event.nativeEvent.getCoalescedEvents?.() || [event.nativeEvent];
    for (const e of events.slice(-4)) {
      const p = clientToPage(e.clientX, e.clientY, surface.current!.getBoundingClientRect(), size);
      emit({ ...p, laser: tool === "laser", mark: tool === "marker" });
    }
  };
  const up = (event: React.PointerEvent) => {
    const g = gesture.current;
    if (!g || g.pointer !== event.pointerId) return;
    gesture.current = null;
    if (g.drawing) {
      emit(event.pointerType === "mouse" && tool === "laser" ? { ...toSheet(event), laser: true } : null);
      return;
    }
    // Hand: a swipe sideways turns the sheet.
    const dx = event.clientX - g.x,
      dy = event.clientY - g.y;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.4) go(dx < 0 ? 1 : -1);
  };
  const leave = () => {
    if (!follow && tool === "laser" && !gesture.current) emit(null);
  };

  const sheetName = (() => {
    const names = new Map(sheets.map((s, i) => [s.id, s.title || t(`Blatt ${i + 1}`, `Sheet ${i + 1}`)]));
    return (sid: string) => names.get(sid) || t("Blatt", "Sheet");
  })();
  const followLink = (target: NotebookLinkTarget) => {
    if ("sheet" in target) {
      const i = sheets.findIndex((s) => s.id === target.sheet);
      if (i >= 0 && !follow) setIndex(i);
    } else onFollowLink(target);
  };

  if (globalThis.document === undefined || !sheet) return null;
  const dark = !sheet.background && look?.paper.color === "dark";
  return createPortal(
    <div
      ref={root}
      className={`notebook-presentation${awake ? " is-awake" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label={follow ? t(`${follow.name} präsentiert`, `${follow.name} is presenting`) : t(`Präsentation: ${title}`, `Presentation: ${title}`)}
      onPointerMove={wake}
    >
      <div
        ref={surface}
        className={`notebook-sheet notebook-presentation-sheet touch-none${dark ? " is-dark" : ""}`}
        data-tool={follow ? undefined : tool}
        style={{ width, height }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onPointerLeave={leave}
        onContextMenu={(e) => e.preventDefault()}
      >
        {sheet.background ? (
          <PdfBackground key={sheet.id} src={fileUrl(sheet.background.file)} page={sheet.background.page} width={width} eager />
        ) : look?.layout ? (
          <PaperSvg layout={look.layout} />
        ) : null}
        <InkLayer page={sheet.id} size={size} doc={doc} label={t(`Handschrift auf Blatt ${shownIndex + 1}`, `Handwriting on sheet ${shownIndex + 1}`)} />
        <PointerLayer size={size} laser={ink.laser} strokes={ink.strokes} scale={scale} />
        <SheetLinks links={sheet.links || []} size={size} editable={false} areas={tool === "hand" || !!follow} sheetName={sheetName} onFollow={followLink} />
      </div>
      <div className="notebook-presentation-bar position-fixed left-[50%] bottom-[max(theme(--spacing-fixed-16),_var(--safe-bottom,_theme(--spacing-fixed-0)))] flex items-center gap-fixed-4 p-fixed-6 rounded-[theme(--spacing-fixed-14)] [background:theme(--color-notebook-presentation-bar)] [box-shadow:theme(--notebook-presentation-bar-shadow)]" role="toolbar" aria-label={t("Präsentation", "Presentation")} onPointerDown={wake}>
        {follow ? (
          <span className="notebook-presentation-follow p-[0_theme(--spacing-fixed-10)] whitespace-nowrap [font-size:var(--text-base)] [font-weight:600]" role="status">
            {t(`Du folgst ${follow.name}`, `You follow ${follow.name}`)}
          </span>
        ) : (
          <>
            <button type="button" aria-label={t("Vorheriges Blatt", "Previous sheet")} title={t("Vorheriges Blatt", "Previous sheet")} disabled={shownIndex === 0} onClick={() => go(-1)}>
              <CaretLeft size={20} />
            </button>
            <div role="radiogroup" aria-label={t("Zeiger", "Pointer")} className="notebook-presentation-tools flex gap-(--action-gap) p-[0_theme(--spacing-fixed-4)] [border-inline:theme(--spacing-fixed-1)_solid_theme(--color-notebook-presentation-divider)]">
              <button type="button" role="radio" aria-checked={tool === "laser"} className={tool === "laser" ? "active" : ""} title={t("Laserpointer (L)", "Laser pointer (L)")} aria-label={t("Laserpointer", "Laser pointer")} onClick={() => setTool("laser")}>
                <CursorClick size={19} />
              </button>
              <button type="button" role="radio" aria-checked={tool === "marker"} className={tool === "marker" ? "active" : ""} title={t("Verblassender Marker (M)", "Fading marker (M)")} aria-label={t("Verblassender Marker", "Fading marker")} onClick={() => setTool("marker")}>
                <HighlighterCircle size={19} />
              </button>
              <button type="button" role="radio" aria-checked={tool === "hand"} className={tool === "hand" ? "active" : ""} title={t("Blättern und Links (H)", "Swipe and links (H)")} aria-label={t("Blättern und Links", "Swipe and links")} onClick={() => setTool("hand")}>
                <Hand size={19} />
              </button>
            </div>
            <button type="button" aria-label={t("Nächstes Blatt", "Next sheet")} title={t("Nächstes Blatt", "Next sheet")} disabled={shownIndex >= sheets.length - 1} onClick={() => go(1)}>
              <CaretRight size={20} />
            </button>
          </>
        )}
        <span className="notebook-presentation-count min-w-fixed-64 p-[0_theme(--spacing-fixed-8)] [font-size:var(--text-md)] [font-variant-numeric:tabular-nums] text-center" aria-live="polite">
          {t(`${shownIndex + 1} / ${sheets.length}`, `${shownIndex + 1} / ${sheets.length}`)}
        </span>
        <button type="button" aria-label={follow ? t("Nicht mehr folgen", "Stop following") : t("Präsentation beenden", "End presentation")} title={(follow ? t("Nicht mehr folgen", "Stop following") : t("Präsentation beenden", "End presentation")) + keyHints.suffix("Escape")} onClick={close}>
          <X size={20} />
        </button>
      </div>
    </div>,
    document.body,
  );
}
