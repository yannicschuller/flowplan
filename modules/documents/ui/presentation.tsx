"use client";
// Presentation mode of a document (page menu "Präsentieren"): full screen,
// one slide per H1 (or H2, or between horizontal rules – modules/documents/slides.ts),
// rendered read-only like a published page. Arrow keys, space, Page Up/Down,
// Home/End and clicks move; Escape ends. A note callout at the end of a
// slide holds speaker notes, shown in the presenter view – a second window
// (app/presenter) kept in step over a BroadcastChannel. The slides print as
// one landscape page each through the usual print path.
import { elementOf } from "@/modules/ui/dom-target";
import { enterFullscreen, leaveFullscreen } from "@/modules/shared/fullscreen";
import { prefersReducedMotion } from "@/modules/ui/motion";
import { useEffectEvent, useRef, useState } from "react";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { ArrowLeft, ArrowRight, CornersOut, Moon, Notepad, Printer, Screencast, Sun, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { ReadOnlyDocument } from "./read-only-document";
import { printPage } from "@/modules/ui/ui/print-page";
import { planSlides } from "@/modules/documents/slides";
import { desktopApp } from "@/modules/ui/native-app";
import { applyTheme, syncThemeColor } from "@/modules/appearance/theme";
import { useKeyboardHints } from "@/modules/ui/keyboard-hints";

// The slides and the messages with the presenter view are in modules/ui/ui/presenter-channel.ts
// (whiteboard presentations use them too); re-exported for the callers here.
import { presenterChannel, type Deck, type PresenterMessage, type Slide } from "@/modules/ui/ui/presenter-channel";
export { presenterChannel, type Deck, type PresenterMessage, type Slide };

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// The document's HTML as slides (in the browser: needs DOMParser).
export function buildDeck(html: string, title: string): Deck {
  const body = new DOMParser().parseFromString(html || "", "text/html").body;
  const elements = [...body.children];
  const blocks = elements.map((el) => ({
    tag: el.tagName,
    callout: el.getAttribute("data-callout"),
    empty: el.tagName === "P" && !el.textContent?.trim() && !el.querySelector("img, video, iframe, [data-math], [data-mermaid], [data-drawio], [data-flow-diagram]"),
  }));
  const slides = planSlides(blocks).map((plan) => ({
    html: plan.blocks.map((i) => elements[i].outerHTML).join(""),
    notes: plan.notes === null ? "" : elements[plan.notes].innerHTML,
  }));
  // A first slide without a heading of its own gets the page title.
  const first = slides[0];
  const heading = `<h1>${escapeHtml(title)}</h1>`;
  if (!first) slides.push({ html: heading, notes: "" });
  else if (!/^<h[12][\s>]/i.test(first.html)) first.html = heading + first.html;
  return { title, slides };
}

// The slide scaled down until it fits the stage.
export function FittedSlide({ html, animate }: { html: string; animate: boolean }) {
  const stage = useRef<HTMLDivElement>(null),
    slide = useRef<HTMLDivElement>(null);
  const [fitted, setFitted] = useState({ html, scale: 1 });
  useLayoutSync(() => {
    const outer = stage.current,
      inner = slide.current;
    if (!outer || !inner) return;
    const fit = () => {
      const width = inner.offsetWidth,
        height = inner.offsetHeight;
      if (!width || !height) return;
      const scale = Math.min(1.6, (outer.clientWidth * 0.94) / width, (outer.clientHeight * 0.92) / height);
      setFitted((previous) => previous.html === html && previous.scale === scale ? previous : { html, scale });
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(outer);
    observer.observe(inner);
    return () => observer.disconnect();
  }, [html]);
  return (
    <div className="presentation-stage absolute overflow-hidden" ref={stage}>
      <div
        className={`presentation-slide absolute top-[50%] left-[50%] w-fixed-960 [transform-origin:center_center]${animate ? " animate" : ""}`}
        ref={slide}
        style={{ transform: `translate(-50%, -50%) scale(${fitted.html === html ? fitted.scale : 1})` }}
      >
        <ReadOnlyDocument html={html} className="presentation-document" />
      </div>
    </div>
  );
}

// `slide` is only an input: the compiler caches by it, so each slide re-reads the motion setting.
function reducedMotionAt(_slide: number) {
  return prefersReducedMotion();
}

// `onShow`: goes on with this slide on a display (#1479), where one is there.
export function Presentation({ html, title, onClose, onShow }: { html: string; title: string; onClose: () => void; onShow?: (index: number) => void }) {
  const keyHints = useKeyboardHints();
  const t = useT();
  const deck = buildDeck(html, title);
  const count = deck.slides.length;
  const [index, setIndex] = useState(0),
    [dark, setDark] = useState(() => typeof document !== "undefined" && document.documentElement.dataset.theme === "dark"),
    [printing, setPrinting] = useState(false),
    [presenter, setPresenter] = useState(false),
    // The controls show while the pointer moves and fade after a while.
    [idle, setIdle] = useState(false);
  const root = useRef<HTMLDivElement>(null),
    printRoot = useRef<HTMLDivElement>(null),
    channel = useRef<BroadcastChannel | null>(null),
    deckId = useRef(""),
    startedAt = useRef(Date.now());
  const go = (to: number) => setIndex(Math.max(0, Math.min(count - 1, to)));
  const currentSlide = useEffectEvent(() => index);
  const goFromEvent = useEffectEvent(go);
  const closePresentation = useEffectEvent(onClose);
  // Full screen while the browser allows it; leaving it ends the presentation.
  useSubscription(() => {
    const el = root.current;
    let entered = false;
    const change = () => {
      if (document.fullscreenElement) entered = true;
      else if (entered) closePresentation();
    };
    document.addEventListener("fullscreenchange", change);
    enterFullscreen(el);
    el?.focus();
    return () => {
      document.removeEventListener("fullscreenchange", change);
      leaveFullscreen(document);
      applyTheme();
    };
  }, []);
  // The look of the slides: the page's colours change along, and come back.
  useLayoutSync(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    syncThemeColor();
  }, [dark]);
  // Keys win over the app's own shortcuts while presenting.
  useSubscription(() => {
    const key = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const at = currentSlide();
      const step = {
        ArrowRight: at + 1,
        ArrowDown: at + 1,
        PageDown: at + 1,
        " ": e.shiftKey ? at - 1 : at + 1,
        Enter: at + 1,
        ArrowLeft: at - 1,
        ArrowUp: at - 1,
        PageUp: at - 1,
        Backspace: at - 1,
        Home: 0,
        End: count - 1,
      };
      const isStepKey = (name: string): name is keyof typeof step => Object.hasOwn(step, name);
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closePresentation();
        return;
      }
      if (!isStepKey(e.key)) return;
      // Buttons of the controls keep Enter and Space.
      if ((e.key === "Enter" || e.key === " ") && elementOf(e.target)?.closest("button, a")) return;
      e.preventDefault();
      e.stopPropagation();
      goFromEvent(step[e.key]);
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [count]);
  // The presenter view: answers its hello with the slides, follows its steps.
  useLayoutSync(() => {
    if (typeof BroadcastChannel === "undefined") return;
    deckId.current = crypto.randomUUID();
    const bc = new BroadcastChannel(presenterChannel(deckId.current));
    channel.current = bc;
    bc.onmessage = (event: MessageEvent<PresenterMessage>) => {
      const message = event.data;
      if (message?.type === "hello") {
        setPresenter(true);
        bc.postMessage({ type: "deck", deck, index: currentSlide(), startedAt: startedAt.current } satisfies PresenterMessage);
      } else if (message?.type === "go" && Number.isInteger(message.index)) goFromEvent(message.index);
      else if (message?.type === "end") setPresenter(false);
    };
    return () => {
      bc.postMessage({ type: "end" } satisfies PresenterMessage);
      bc.close();
      channel.current = null;
    };
  }, [deck]);
  useLayoutSync(() => {
    channel.current?.postMessage({ type: "index", index } satisfies PresenterMessage);
  }, [index]);
  useSubscription(() => {
    if (idle) return () => {};
    const timer = setTimeout(() => {
      if (currentSlide() === index) setIdle(true);
    }, 2500);
    return () => clearTimeout(timer);
  }, [idle, index]);
  // Printing: all slides once, then the print path with the copy.
  useSubscription(() => {
    if (!printing) return () => {};
    let reset: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(() => {
      if (printRoot.current) printPage(printRoot.current);
      reset = setTimeout(() => setPrinting(false), 1500);
    }, 900);
    return () => {
      clearTimeout(timer);
      clearTimeout(reset);
    };
  }, [printing]);
  const openPresenter = () => {
    const url = `/presenter?deck=${encodeURIComponent(deckId.current)}`;
    const view = window.open(url, "flowplan-presenter", "popup,width=1100,height=720");
    // The desktop app opens a window of its own and still answers null.
    if (!view && !desktopApp()) location.assign(url);
  };
  const reducedMotion = reducedMotionAt(index);
  const slide = deck.slides[index];
  const interactive = (target: EventTarget | null) =>
    !!elementOf(target)?.closest("a, button, input, textarea, select, summary, video, audio, iframe, details, .presentation-controls");
  return (
    <div
      ref={root}
      className={`presentation${idle ? " idle" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-roledescription={t("Präsentation", "Presentation")}
      aria-label={title}
      tabIndex={-1}
      onPointerMove={() => idle && setIdle(false)}
    >
      <div className="presentation-progress flex-none h-fixed-4 [background:var(--border)]" aria-hidden="true">
        <span style={{ width: `${((index + 1) / count) * 100}%` }} />
      </div>
      <div
        className="presentation-body relative flex-1 min-h-[0]"
        onClick={(e) => {
          if (interactive(e.target) || window.getSelection()?.toString()) return;
          const rect = e.currentTarget.getBoundingClientRect();
          go(e.clientX - rect.left < rect.width / 3 ? index - 1 : index + 1);
        }}
        aria-live="polite"
      >
        <FittedSlide key={index} html={slide.html} animate={!reducedMotion} />
      </div>
      <div className="presentation-controls" role="toolbar" aria-label={t("Präsentation steuern", "Control the presentation")}>
        <button type="button" className="icon-button" onClick={() => go(index - 1)} disabled={index === 0} aria-label={t("Vorherige Folie", "Previous slide")}>
          <ArrowLeft size={18} />
        </button>
        <span className="presentation-counter min-w-[11ch] p-[0_theme(--spacing-fixed-6)] [font-size:var(--text-md)] [font-variant-numeric:tabular-nums] text-center text-secondary-text" aria-live="polite">
          {t(`Folie ${index + 1} von ${count}`, `Slide ${index + 1} of ${count}`)}
        </span>
        <button type="button" className="icon-button" onClick={() => go(index + 1)} disabled={index === count - 1} aria-label={t("Nächste Folie", "Next slide")}>
          <ArrowRight size={18} />
        </button>
        <span className="presentation-separator w-fixed-1 h-fixed-18 m-[0_theme(--spacing-fixed-4)] [background:var(--border)]" aria-hidden="true" />
        <button type="button" className={`icon-button${presenter ? " active" : ""}`} onClick={openPresenter} title={t("Referentenansicht", "Presenter view")} aria-label={t("Referentenansicht", "Presenter view")}>
          <Notepad size={18} />
        </button>
        {onShow && (
          <button type="button" className="icon-button" onClick={() => onShow(index)} title={t("Auf Bildschirm zeigen", "Show on a display")} aria-label={t("Auf Bildschirm zeigen", "Show on a display")}>
            <Screencast size={18} />
          </button>
        )}
        <button type="button" className="icon-button" onClick={() => setDark((v) => !v)} aria-label={dark ? t("Helle Folien", "Light slides") : t("Dunkle Folien", "Dark slides")} title={dark ? t("Helle Folien", "Light slides") : t("Dunkle Folien", "Dark slides")}>
          {dark ? <Sun size={18} /> : <Moon size={18} />}
        </button>
        <button type="button" className="icon-button" onClick={() => setPrinting(true)} disabled={printing} aria-label={t("Folien drucken oder als PDF sichern", "Print slides or save as PDF")} title={t("Folien drucken / PDF", "Print slides / PDF")}>
          <Printer size={18} />
        </button>
        <button type="button" className="icon-button" onClick={() => enterFullscreen(root.current)} aria-label={t("Vollbild", "Full screen")} title={t("Vollbild", "Full screen")}>
          <CornersOut size={18} />
        </button>
        <button type="button" className="icon-button" onClick={onClose} aria-label={t("Präsentation beenden", "End presentation")} title={t("Präsentation beenden", "End presentation") + keyHints.suffix("Escape")}>
          <X size={18} />
        </button>
      </div>
      {printing && (
        <div className="presentation-print" ref={printRoot} aria-hidden="true">
          <style>{"@page { size: landscape; margin: 14mm; }"}</style>
          {deck.slides.map((s, i) => (
            <section className="presentation-print-slide flex flex-col justify-center min-h-[175mm] break-inside-avoid" key={i}>
              <ReadOnlyDocument html={s.html} className="presentation-document" />
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
