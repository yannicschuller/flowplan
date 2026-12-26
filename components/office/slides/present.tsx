"use client";
// The slides over the whole screen: arrow keys, a click or a tap goes on, a
// swipe turns the page, Escape ends it. Notes stay out of sight.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CaretLeft, CaretRight, X } from "@phosphor-icons/react";
import { useT } from "../../i18n";
import { enterFullscreen, fullscreenElement, leaveFullscreen } from "@/lib/fullscreen";
import type { Deck } from "./model";
import { slideText } from "./model";
import { type Frame, SlideView, css } from "./view";

export default function Present({ deck, start, frame, onClose }: { deck: Deck; start: string; frame: Omit<Frame, "number">; onClose: (slide: string) => void }) {
  const t = useT();
  const stage = useRef<HTMLDivElement>(null);
  const shown = deck.slides.filter((s) => !s.hidden || s.id === start),
    [id, setId] = useState(start);
  const at = Math.max(0, shown.findIndex((s) => s.id === id)),
    [ended, setEnded] = useState(false),
    [size, setSize] = useState({ w: 0, h: 0 }),
    [quiet, setQuiet] = useState(false);
  const slide = shown[at],
    number = deck.slides.indexOf(slide) + 1;
  const own = useMemo((): Frame => ({ ...frame, mode: "view", number }), [frame, number]);
  const go = useCallback(
    (by: number) => {
      if (ended) {
        if (by > 0) onClose(slide.id);
        else setEnded(false);
        return;
      }
      if (at + by >= shown.length) setEnded(true);
      else if (at + by >= 0) setId(shown[at + by].id);
    },
    [at, ended, onClose, shown, slide],
  );
  const now = useRef({ go, close: () => onClose(slide.id), shown });
  useLayoutEffect(() => {
    now.current = { go, close: () => onClose(slide.id), shown };
  });
  useEffect(() => {
    const el = stage.current!,
      before = document.activeElement as HTMLElement | null;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    el.focus();
    enterFullscreen(el);
    let was = false;
    // Escape in full screen only ends that; the presentation ends with it.
    const screen = () => {
      if (fullscreenElement()) was = true;
      else if (was) now.current.close();
    };
    const key = (event: KeyboardEvent) => {
      const { go, close, shown } = now.current;
      if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"].includes(event.key)) {
        if (event.key === "Enter" || event.key === " ") if ((event.target as HTMLElement).closest?.("button")) return;
        go(1);
      } else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace"].includes(event.key)) go(-1);
      else if (event.key === "Home" || event.key === "End") {
        setEnded(false);
        setId(shown[event.key === "Home" ? 0 : shown.length - 1].id);
      } else if (event.key === "Escape") close();
      else if (event.key !== "Tab") return;
      else {
        // The focus stays here.
        const buttons = [...el.querySelectorAll<HTMLElement>("button:not(:disabled)")],
          i = buttons.indexOf(document.activeElement as HTMLElement);
        buttons[(i + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus();
      }
      event.preventDefault();
      event.stopPropagation();
    };
    document.addEventListener("fullscreenchange", screen);
    window.addEventListener("keydown", key, true);
    return () => {
      watch.disconnect();
      document.removeEventListener("fullscreenchange", screen);
      window.removeEventListener("keydown", key, true);
      leaveFullscreen();
      before?.focus?.({ preventScroll: true });
    };
  }, []);
  // The buttons go away when nothing moves.
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const stir = useCallback(() => {
    setQuiet(false);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setQuiet(true), 2500);
  }, []);
  useEffect(() => {
    stir();
    return () => clearTimeout(timer.current);
  }, [stir]);
  const press = useRef<{ x: number; y: number } | null>(null);
  const scale = Math.min(size.w / deck.w, size.h / deck.h) || 0.01;
  return createPortal(
    <div
      ref={stage}
      className="os-present"
      role="dialog"
      aria-modal="true"
      aria-label={t("Präsentation", "Presentation")}
      tabIndex={-1}
      data-quiet={quiet || undefined}
      onPointerMove={stir}
      onPointerDown={(event) => {
        stir();
        press.current = { x: event.clientX, y: event.clientY };
      }}
      onPointerUp={(event) => {
        const from = press.current;
        press.current = null;
        if (!from || event.button || (event.target as HTMLElement).closest("button")) return;
        const dx = event.clientX - from.x,
          dy = event.clientY - from.y;
        if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) go(dx < 0 ? 1 : -1);
        else if (Math.hypot(dx, dy) < 12) go(1);
      }}
    >
      {ended ? (
        <p className="os-end">{t("Ende der Präsentation. Ein Klick schließt sie.", "End of the presentation. Click to close it.")}</p>
      ) : (
        <div className="os-screen" aria-hidden ref={css({ width: deck.w * scale, height: deck.h * scale })}>
          <div className="os-scaled" ref={css({ transform: `scale(${scale})` })}>
            <SlideView slide={slide} layout={deck.layouts.find((l) => l.id === slide.layout)} frame={own} />
          </div>
        </div>
      )}
      <p className="sr-only" aria-live="polite">
        {ended ? "" : `${t(`Folie ${at + 1} von ${shown.length}`, `Slide ${at + 1} of ${shown.length}`)}. ${slideText(slide)}`}
      </p>
      <div className="os-present-bar">
        <button type="button" onClick={() => go(-1)} disabled={!at && !ended} aria-label={t("Vorige Folie", "Previous slide")} title={t("Vorige Folie", "Previous slide")}>
          <CaretLeft size={20} aria-hidden />
        </button>
        <span aria-hidden>
          {at + 1} / {shown.length}
        </span>
        <button type="button" onClick={() => go(1)} aria-label={t("Nächste Folie", "Next slide")} title={t("Nächste Folie", "Next slide")}>
          <CaretRight size={20} aria-hidden />
        </button>
        <button type="button" onClick={() => onClose(slide.id)} aria-label={t("Präsentation beenden", "End the presentation")} title={t("Präsentation beenden", "End the presentation")}>
          <X size={20} aria-hidden />
        </button>
      </div>
    </div>,
    document.body,
  );
}
