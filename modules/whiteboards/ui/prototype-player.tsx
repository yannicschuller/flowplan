"use client";
// Clickable prototypes: "Prototyp abspielen" shows one frame at a time,
// full screen, and follows the click links of its elements (with hints
// where one can click, back, restart and Esc). Links are set in the style
// bar ("Bei Klick → …"); a small badge on the board shows them.
import { useEffectEvent, useRef, useState, useMemo } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { createPortal } from "react-dom";
import { ArrowCounterClockwise, ArrowLeft, CursorClick, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import type { WhiteboardItem } from "@/modules/whiteboards/whiteboard-model";
import { linkTarget } from "@/modules/whiteboards/whiteboard-diagram-model";
import { followLink, frameContents, hotspots, prototypeFrames } from "@/modules/whiteboards/whiteboard-prototype";
import { WhiteboardDefs, WhiteboardItemView, type PageRef } from "./render";
import { useBoardColors } from "./board-colors";
import { BOARD_LINK_BADGE } from "./rich-styles";
import { PLAYER_FRAME } from "./player-styles";
import { useKeyboardHints } from "@/modules/ui/keyboard-hints";

const BAR_BUTTON =
  "inline-flex rounded-control p-2 text-inherit bg-transparent bg-position-[initial] data-hint:bg-wb-player-hover hover-any:enabled:bg-wb-player-hover disabled:opacity-35 " +
  "focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-wb-player-focus";
const CAPTION = "m-0 px-4 pt-2 pb-3 text-center text-wb-player-muted";
const HOTSPOT =
  "wb-hotspot cursor-pointer fill-transparent stroke-transparent stroke-3 [outline:none] [transition:fill_0.15s,stroke_0.15s] " +
  "wb-spot-on:fill-wb-spot-tint wb-spot-on:stroke-wb-spot";
const BROKEN_HOTSPOT =
  "wb-spot-error:cursor-not-allowed wb-spot-error:fill-wb-spot-error-tint wb-spot-error:stroke-wb-rack-clash wb-spot-error:[stroke-dasharray:6_4]";

export function PrototypePlayer({
  items,
  start,
  pages,
  onClose,
}: {
  items: WhiteboardItem[];
  start: string | null;
  pages: PageRef[];
  onClose: () => void;
}) {
  const keyHints = useKeyboardHints();
  const t = useT();
  const colors = useBoardColors();
  const frames = prototypeFrames(items);
  const frameIds = useMemo(() => new Set(frames.map((f) => f.id)), [frames]);
  const first = start && frameIds.has(start) ? start : frames[0]?.id;
  const [history, setHistory] = useState<string[]>(first ? [first] : []);
  const [hint, setHint] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const current = frames.find((f) => f.id === history[history.length - 1]) || frames[0];
  const map = new Map(items.map((i) => [i.id, i]));
  const content = useMemo(() => current ? frameContents(current, items).sort((a, b) => (a.z || 0) - (b.z || 0)) : [], [current, items]);
  const spots = useMemo(() => current ? hotspots(current, items) : [], [current, items]);
  const hideHint = useEffectEvent((shownAt: string[]) => {
    if (shownAt === history) setHint(false);
  });
  useSubscription(() => {
    const timer = hint ? setTimeout(() => hideHint(history), 1400) : undefined;
    return () => clearTimeout(timer);
  }, [hint, history]);
  const back = () => setHistory((h) => (h.length > 1 ? h.slice(0, -1) : h));
  const restart = () => first && setHistory([first]);
  // Keys on the whole page: buttons that become disabled (back, restart)
  // drop the focus to the page, the keys must keep working.
  const handleKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.defaultPrevented || (e.target instanceof Element && e.target.closest("select, input, textarea"))) return;
    if (e.key === "Escape") onClose();
    else if (e.key === "Backspace" || e.key === "ArrowLeft") back();
    else if (e.key === "Home") restart();
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  useSubscription(() => {
    root.current?.focus();
    const onKey = (e: KeyboardEvent) => handleKey(e);
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, []);
  const go = (spot: (typeof spots)[number]) => {
    if (!spot.valid) return setHint(true);
    setHistory((h) => followLink(h, spot.target, frameIds));
  };
  const title = (frame: WhiteboardItem) => frame.text || t("Rahmen", "Frame");
  const player = (
    <div
      ref={root}
      className={PLAYER_FRAME}
      data-window-view=""
      role="dialog"
      aria-modal="true"
      aria-label={t("Prototyp", "Prototype")}
      tabIndex={-1}
    >
      <div data-window-bar="" className="wb-player-bar flex items-center gap-1 px-2.5 py-2">
        <button type="button" className={BAR_BUTTON} onClick={back} disabled={history.length <= 1} aria-label={t("Zurück", "Back")} title={t("Zurück (←)", "Back (←)")}>
          <ArrowLeft size={18} />
        </button>
        <button type="button" className={BAR_BUTTON} onClick={restart} disabled={history.length <= 1} aria-label={t("Neu starten", "Restart")} title={t("Neu starten (Pos1)", "Restart (Home)")}>
          <ArrowCounterClockwise size={18} />
        </button>
        <strong className="min-w-0 flex-1 truncate text-center text-base font-semibold" aria-live="polite">{current ? title(current) : t("Keine Rahmen", "No frames")}</strong>
        <button type="button" className={BAR_BUTTON} data-hint={hint || undefined} onClick={() => setHint(true)} aria-label={t("Klickbare Stellen zeigen", "Show clickable areas")} title={t("Klickbare Stellen zeigen", "Show clickable areas")}>
          <CursorClick size={18} />
        </button>
        <button type="button" className={BAR_BUTTON} onClick={onClose} aria-label={t("Prototyp beenden", "Close prototype")} title={t("Beenden", "Close") + keyHints.suffix("Escape")}>
          <X size={18} />
        </button>
      </div>
      {current ? (
        <svg
          key={current.id}
          className="box-border min-h-0 w-full flex-1 px-3 py-0 animate-wb-player-in motion-reduce:animate-none"
          data-player-hint={hint || undefined}
          viewBox={`${current.x} ${current.y} ${Math.max(1, current.w)} ${Math.max(1, current.h)}`}
          preserveAspectRatio="xMidYMid meet"
          role="img"
          aria-label={title(current)}
          onPointerDown={(e) => {
            if (!(e.target instanceof Element && e.target.closest(".wb-hotspot"))) setHint(true);
          }}
        >
          <WhiteboardDefs />
          <rect x={current.x} y={current.y} width={current.w} height={current.h} fill={colors.fill(current.fill && current.fill !== "transparent" ? current.fill : "#ffffff")} />
          {content.map((item) => (
            <g key={item.id} className={`wb-${item.type}`}>
              <WhiteboardItemView item={{ ...item, proto: undefined }} items={map} pages={pages} />
            </g>
          ))}
          {spots.map((spot) => {
            const link = spot.target;
            const target = "back" in link ? t("Zurück", "Back") : title(frames.find((f) => f.id === link.frame) || current);
            return (
              <rect
                key={spot.id}
                className={`${HOTSPOT} ${spot.valid ? "" : BROKEN_HOTSPOT}`}
                x={spot.x}
                y={spot.y}
                width={spot.w}
                height={spot.h}
                rx={6}
                role="button"
                tabIndex={0}
                aria-label={spot.valid ? t(`Gehe zu ${target}`, `Go to ${target}`) : t("Ziel fehlt", "Target missing")}
                onClick={() => go(spot)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    go(spot);
                  }
                }}
              >
                <title>{spot.valid ? target : t("Ziel fehlt", "Target missing")}</title>
              </rect>
            );
          })}
        </svg>
      ) : (
        <p className={`${CAPTION} flex flex-1 items-center justify-center text-base`}>{t("Erstelle Rahmen als Bildschirme und verknüpfe Elemente mit „Bei Klick“.", "Add frames as screens and link elements with “On click”.")}</p>
      )}
      <p className={`${CAPTION} text-sm`} aria-hidden="true">
        {t("Klicke auf verknüpfte Elemente · ← zurück · Esc beendet", "Click linked elements · ← back · Esc closes")}
      </p>
    </div>
  );
  return globalThis.document === undefined ? null : createPortal(player, document.body);
}

// "Bei Klick → …" for the selected elements.
export function PrototypeLinkSelect({
  items,
  selected,
  onChange,
}: {
  items: WhiteboardItem[];
  selected: WhiteboardItem[];
  onChange: (link: string | undefined) => void;
}) {
  const t = useT();
  const frames = prototypeFrames(items);
  const own = new Set(selected.map((i) => i.id));
  const value = selected[0]?.proto && linkTarget(selected[0].proto) ? selected[0].proto : "";
  if (!frames.length) return null;
  return (
    <Select aria-label={t("Bei Klick", "On click")} title={t("Prototyp: wohin ein Klick führt", "Prototype: where a click leads")} value={value} onChange={(e) => onChange(e.target.value || undefined)}>
      <option value="">{t("Bei Klick: nichts", "On click: nothing")}</option>
      <option value="back">{t("Bei Klick → zurück", "On click → back")}</option>
      {frames
        .filter((f) => !own.has(f.id))
        .map((f) => (
          <option key={f.id} value={`frame:${f.id}`}>
            {t("Bei Klick →", "On click →")} {f.text || t("Rahmen", "Frame")}
          </option>
        ))}
    </Select>
  );
}

// Small link badges at the elements with a click link (not exported).
export function PrototypeBadges({ items, zoom }: { items: WhiteboardItem[]; zoom: number }) {
  const linked = items.filter((i) => i.proto && i.type !== "connector" && linkTarget(i.proto));
  if (!linked.length) return null;
  const r = 8 / zoom;
  return (
    <g data-ui className="wb-link-badges" pointerEvents="none">
      {linked.map((i) => (
        <g key={i.id} transform={`translate(${i.x + i.w} ${i.y})`}>
          <circle r={r} className={BOARD_LINK_BADGE} strokeWidth={1.5 / zoom} />
          <path d={`M ${-r * 0.35} ${r * 0.35} L ${r * 0.4} ${-r * 0.4} M ${-r * 0.1} ${-r * 0.4} H ${r * 0.4} V ${r * 0.1}`} className="stroke-white [stroke-linecap:round] [stroke-linejoin:round]" strokeWidth={1.6 / zoom} fill="none" />
        </g>
      ))}
    </g>
  );
}
