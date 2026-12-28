"use client";
// The slides over the whole screen: arrow keys, a click or a tap goes on, a
// swipe turns the page, Escape ends it. The notes are in the presenter's
// window (presenter-link.ts), or below the slide where there can be no second
// window, once somebody asks for them.
import { memo, useContext, useEffectEvent, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CaretLeft, CaretRight, CornersOut, Notepad, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { useSubscription } from "@/modules/ui/ui/effects";
import { enterFullscreen, fullscreenElement, leaveFullscreen } from "@/modules/shared/fullscreen";
import { prefersReducedMotion } from "@/modules/ui/motion";
import type { Deck, Slide } from "./model";
import { slideText } from "./model";
import { played } from "./transition";
import { type Ask, type Face, type Shown, picturesOf, usePresenterLink } from "./presenter-link";
import { type Frame, Pictures, SlideView, css } from "./view";

// `presenter`: started together with the presenter's window. `second`:
// whether this device can have a second window at all.
export type Presenting = { presenter: { id: string; opened: boolean } | null };

// On the black stage, in either theme.
const BUTTON = "size-11 rounded-(--radius-md) p-0 hover:not-disabled:bg-white/18";

const Layer = memo(function Layer({ slide, deck, frame, scale, coming }: { slide: Slide; deck: Deck; frame: Omit<Frame, "number">; scale: number; coming: boolean }) {
  const number = deck.slides.indexOf(slide) + 1;
  const own = useMemo((): Frame => ({ ...frame, mode: "view", number }), [frame, number]);
  return (
    <div className={coming ? "os-layer os-in absolute inset-0" : "os-layer os-out absolute inset-0"}>
      <div className="absolute top-0 left-0 block origin-top-left" ref={css({ transform: `scale(${scale})` })}>
        <SlideView slide={slide} layout={deck.layouts.find((l) => l.id === slide.layout)} frame={own} />
      </div>
    </div>
  );
});

export default function Present({ deck, start, frame, fonts, presenter, second, onClose }: Presenting & { deck: Deck; start: string; frame: Omit<Frame, "number">; fonts: Face[]; second: boolean; onClose: (slide: string) => void }) {
  const t = useT();
  const stage = useRef<HTMLDivElement>(null),
    view = useRef<HTMLDivElement>(null);
  const shown = useMemo(() => deck.slides.filter((s) => !s.hidden || s.id === start), [deck, start]),
    [id, setId] = useState(start),
    // The slide the one on the screen is taking the place of.
    [from, setFrom] = useState<string | null>(null);
  const at = Math.max(0, shown.findIndex((s) => s.id === id)),
    [ended, setEnded] = useState(false),
    [size, setSize] = useState({ w: 0, h: 0 }),
    [quiet, setQuiet] = useState(false),
    [full, setFull] = useState(false),
    [spoken, setSpoken] = useState(false),
    [startedAt, setStartedAt] = useState(() => Date.now());
  const slide = shown[at];
  const play = from === null ? null : played(slide.tr),
    before = play && deck.slides.find((s) => s.id === from && s !== slide);
  const go = (by: number) => {
    if (ended) {
      if (by > 0) onClose(slide.id);
      else setEnded(false);
      return;
    }
    if (at + by >= shown.length) setEnded(true);
    else if (at + by >= 0) {
      // Going back happens at once, as everywhere.
      setFrom(by > 0 && !prefersReducedMotion() ? slide.id : null);
      setId(shown[at + by].id);
    }
  };
  const jump = (to: number) => {
    setEnded(false);
    setFrom(null);
    setId(shown[to].id);
  };
  // ---- The presenter's window ----
  const picture = useContext(Pictures);
  const state = useMemo((): Shown => {
    const page = (s: (typeof shown)[number] | undefined) => (s ? { slide: s, layout: deck.layouts.find((l) => l.id === s.layout), number: deck.slides.indexOf(s) + 1 } : null);
    const pages = [page(slide)!, page(shown[at + 1])] as const;
    return { deck: { w: deck.w, h: deck.h }, pt: frame.pt, at, count: shown.length, now: pages[0], next: pages[1], ended, full, startedAt, pictures: picturesOf([...pages], picture) };
  }, [deck, shown, slide, at, ended, full, startedAt, frame.pt, picture]);
  const link = usePresenterLink(presenter, state, fonts, (ask: Ask) => {
    if (ask === "next") go(1);
    else if (ask === "back") go(-1);
    else if (ask === "first" || ask === "last") jump(ask === "first" ? 0 : shown.length - 1);
    else if (ask === "reset") setStartedAt(Date.now());
    else onClose(slide.id);
  });
  const beside = link.state === "open" || link.state === "opening";
  // What the listeners below do, as it is when they are called.
  const goBy = useEffectEvent((by: number) => go(by)),
    toFirst = useEffectEvent(() => jump(0)),
    toLast = useEffectEvent(() => jump(shown.length - 1)),
    close = useEffectEvent(() => onClose(slide.id)),
    hasSecondWindow = useEffectEvent(() => beside),
    // With the presenter's window this one first goes to the other screen.
    fill = useEffectEvent((el: HTMLElement) => {
      if (!presenter) enterFullscreen(el);
    });
  useSubscription(() => {
    const el = stage.current!,
      before = document.activeElement;
    const area = view.current!;
    const measure = () => setSize({ w: area.clientWidth, h: area.clientHeight });
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(area);
    el.focus();
    fill(el);
    let was = false;
    // Escape in full screen only ends that; the presentation ends with it,
    // unless the presenter's window is there: opening it takes the full
    // screen away.
    const screen = () => {
      const is = !!fullscreenElement(document);
      setFull(is);
      if (!is && was && !hasSecondWindow()) close();
      was = is;
    };
    const key = (event: KeyboardEvent) => {
      if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"].includes(event.key)) {
        if (event.key === "Enter" || event.key === " ") if (event.target instanceof Element && event.target.closest("button")) return;
        goBy(1);
      } else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace"].includes(event.key)) goBy(-1);
      else if (event.key === "Home") toFirst();
      else if (event.key === "End") toLast();
      else if (event.key === "Escape") close();
      else if (event.key.toLowerCase() === "f" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        if (fullscreenElement(document)) leaveFullscreen(document);
        else enterFullscreen(el);
      }
      else if (event.key !== "Tab") return;
      else {
        // The focus stays here.
        const buttons = [...el.querySelectorAll<HTMLElement>("button:not(:disabled)")],
          i = buttons.findIndex((button) => button === document.activeElement);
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
      leaveFullscreen(document);
      if (before instanceof HTMLElement || before instanceof SVGElement) before.focus({ preventScroll: true });
    };
  }, []);
  // The buttons go away when nothing moves.
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const stir = () => {
    setQuiet(false);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setQuiet(true), 2500);
  };
  useSubscription(() => {
    timer.current = setTimeout(() => setQuiet(true), 2500);
    return () => clearTimeout(timer.current);
  }, []);
  const press = useRef<{ x: number; y: number } | null>(null);
  const scale = Math.min(size.w / deck.w, size.h / deck.h) || 0.01;
  const notes = slide.notes.trim(),
    noted = !second && shown.some((s) => s.notes.trim());
  const bigger = !full && second && typeof document !== "undefined" && !!document.fullscreenEnabled;
  return createPortal(
    <div
      ref={stage}
      className="os-present position-fixed inset-0 z-(--z-presentation) flex touch-none flex-col bg-black outline-none select-none data-quiet:cursor-none"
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
        if (!from || event.button || !(event.target instanceof Element) || event.target.closest("button, .os-spoken, .os-told")) return;
        const dx = event.clientX - from.x,
          dy = event.clientY - from.y;
        if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) go(dx < 0 ? 1 : -1);
        else if (Math.hypot(dx, dy) < 12) go(1);
      }}
    >
      <div className="display-grid min-h-0 flex-1 place-content-center" ref={view}>
        {ended ? (
          <p className="m-0 p-6 text-center text-lg text-white/75">{t("Ende der Präsentation. Ein Klick schließt sie.", "End of the presentation. Click to close it.")}</p>
        ) : (
          <div className="os-screen relative overflow-hidden" aria-hidden data-play={before ? play.k : undefined} data-way={before ? play.d : undefined} onAnimationEnd={(event) => event.target instanceof Element && event.target.classList.contains("os-in") && setFrom(null)} ref={css({ width: deck.w * scale, height: deck.h * scale, "--os-ms": before ? `${play.ms}ms` : undefined })}>
            {[...(before ? [before] : []), slide].map((s) => (
              <Layer key={s.id} slide={s} deck={deck} frame={frame} scale={scale} coming={s === slide} />
            ))}
          </div>
        )}
      </div>
      {spoken && noted && !ended && (
        <div role="region" className="os-spoken h-2/5 flex-none touch-pan-y overflow-y-auto bg-white/10 px-4 pt-4 pb-17 text-lg leading-normal text-white outline-none" aria-label={t("Notizen", "Speaker notes")} tabIndex={0}>
          <p className="m-0 mb-(--safe-bottom) whitespace-pre-wrap data-empty:opacity-65" data-empty={!notes || undefined}>{notes || t("Zu dieser Folie gibt es keine Notizen.", "This slide has no speaker notes.")}</p>
        </div>
      )}
      {link.state === "refused" && (
        <div className="os-told absolute inset-x-4 top-4 mx-auto mt-(--safe-top) flex max-w-140 flex-wrap gap-2 rounded-(--radius-lg) bg-black/90 p-4 text-base leading-normal text-white ring-1 ring-white/20" role="alert">
          <p className="m-0 w-full">{t("Der Browser hat das zweite Fenster nicht geöffnet. Erlaube Pop-ups für diese Seite und versuch es noch einmal. Die Präsentation läuft weiter.", "The browser did not open the second window. Allow pop-ups for this site and try again. The presentation goes on.")}</p>
          <button type="button" className="min-h-11 border border-white/30 px-3 hover:bg-white/18" onClick={link.open}>
            {t("Noch einmal", "Try again")}
          </button>
          <button type="button" className="min-h-11 border border-white/30 px-3 hover:bg-white/18" onClick={link.dismiss}>
            {t("Ohne weitermachen", "Go on without it")}
          </button>
        </div>
      )}
      <p className="sr-only" aria-live="polite">
        {ended ? "" : `${t(`Folie ${at + 1} von ${shown.length}`, `Slide ${at + 1} of ${shown.length}`)}. ${slideText(slide)}`}
      </p>
      <div className="os-present-bar absolute inset-x-0 bottom-4 mx-auto mb-(--safe-bottom) flex w-max items-center gap-1 rounded-(--radius-lg) bg-black/72 p-1 text-md text-white tabular-nums ring-1 ring-white/20 transition-opacity duration-(--motion-slow) ease-plain motion-reduce:transition-none in-data-quiet:not-focus-within:opacity-0">
        <button type="button" className={BUTTON} onClick={() => go(-1)} disabled={!at && !ended} aria-label={t("Vorige Folie", "Previous slide")} title={t("Vorige Folie", "Previous slide")}>
          <CaretLeft size={20} aria-hidden />
        </button>
        <span aria-hidden>
          {at + 1} / {shown.length}
        </span>
        <button type="button" className={BUTTON} onClick={() => go(1)} aria-label={t("Nächste Folie", "Next slide")} title={t("Nächste Folie", "Next slide")}>
          <CaretRight size={20} aria-hidden />
        </button>
        {second && link.state !== "open" && (
          <button type="button" className={BUTTON} onClick={link.open} aria-label={t("Referentenansicht", "Presenter view")} title={t("Referentenansicht in einem zweiten Fenster", "Presenter view in a second window")}>
            <Notepad size={20} aria-hidden />
          </button>
        )}
        {noted && (
          <button type="button" className={BUTTON} onClick={() => setSpoken(!spoken)} aria-pressed={spoken} aria-label={t("Notizen", "Speaker notes")} title={t("Notizen", "Speaker notes")}>
            <Notepad size={20} weight={spoken ? "fill" : "regular"} aria-hidden />
          </button>
        )}
        {bigger && (
          <button type="button" className={BUTTON} onClick={() => enterFullscreen(stage.current)} aria-label={t("Vollbild", "Full screen")} title={t("Vollbild (F)", "Full screen (F)")}>
            <CornersOut size={20} aria-hidden />
          </button>
        )}
        <button type="button" className={BUTTON} onClick={() => onClose(slide.id)} aria-label={t("Präsentation beenden", "End the presentation")} title={t("Präsentation beenden", "End the presentation")}>
          <X size={20} aria-hidden />
        </button>
      </div>
    </div>,
    document.body,
  );
}
