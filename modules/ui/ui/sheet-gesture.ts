"use client";
// The gesture of a sheet dragged down to close it (modules/ui/ui/sheet-drag.ts
// loads it when a sheet opens; modules/ui/sheet-drag.ts has the arithmetic).
import { prefersReducedMotion } from "@/modules/ui/motion";
import { nativeHaptic } from "@/modules/ui/native-app";
import { backdropOpacity, dragOffset, eventTime, releaseVelocity, settleDuration, shouldDismiss, type Sample } from "@/modules/ui/sheet-drag";
import { SHEET_HANDLE, type SheetDragOptions } from "./sheet-drag-shared";

// Elements in which a drag means something else (selecting text, sliders,
// horizontal lists).
const OWN_GESTURES = 'textarea, select, .fp-select, [contenteditable="true"], input[type="range"], canvas, [data-sheet-no-drag]';
// iOS' sheet curve: quick start, long soft landing.
const SPRING = "cubic-bezier(0.32, 0.72, 0, 1)";
const LEAVE = "cubic-bezier(0.2, 0.7, 0.4, 1)";

// The system's "reduce motion" and the person's "Animationen" (#260).
const reducedMotion = () => prefersReducedMotion();

// When an event happened (modules/ui/sheet-drag.ts eventTime): the samples of the
// release velocity are timed by the events, not by when they were handled.
const timeOf = (e: Event) => eventTime(e.timeStamp, performance.now());

function scrollerOf(target: Element, sheet: HTMLElement): HTMLElement | null {
  for (let el: Element | null = target; el; el = el.parentElement) {
    if (el instanceof HTMLElement) {
      const style = getComputedStyle(el);
      if (/(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 1) return el;
    }
    if (el === sheet) break;
  }
  return null;
}

// The vertical translation the sheet shows right now (also mid-transition).
function currentOffset(el: HTMLElement): number {
  const transform = getComputedStyle(el).transform;
  if (!transform || transform === "none") return 0;
  try {
    return new DOMMatrixReadOnly(transform).m42;
  } catch {
    return 0;
  }
}

// Attaches the gesture to a sheet; returns the detach.
export function attachSheetDrag(sheet: HTMLElement, options: () => SheetDragOptions): () => void {
  type State = "idle" | "pending" | "dragging" | "settling" | "leaving";
  let state: State = "idle",
    startX = 0,
    startY = 0,
    base = 0,
    offset = 0,
    fromHandle = false,
    scroller: HTMLElement | null = null,
    samples: Sample[] = [],
    pointerId: number | null = null,
    timer: ReturnType<typeof setTimeout> | null = null,
    suppressClick = 0;
  sheet.setAttribute("data-sheet-drag", "");

  const presented = () => {
    const media = options().media;
    return !media || (typeof globalThis.matchMedia === "function" && matchMedia(media).matches);
  };
  // A transform makes the sheet the box that position: fixed inside it
  // refers to, scrolled with its content: what is fixed to the screen in it
  // (a record's docked formatting toolbar, #648) would jump. Before the
  // sheet moves it says how far that box lies from the screen's edges
  // (app/mobile-ux.css shifts such children back), so they stay where they
  // were and go along with the sheet. Measured when the finger comes down,
  // not amid the moves whose timing makes the release velocity.
  let pinned: { x: number; top: number; bottom: number } | null = null;
  const measurePin = () => {
    const box = sheet.getBoundingClientRect();
    const style = getComputedStyle(sheet);
    const top = box.top + parseFloat(style.borderTopWidth) - sheet.scrollTop;
    const bottom = box.bottom - parseFloat(style.borderBottomWidth) - sheet.scrollTop;
    pinned = { x: -(box.left + parseFloat(style.borderLeftWidth)), top: -top, bottom: window.innerHeight - bottom };
  };
  const pin = () => {
    if (sheet.hasAttribute("data-sheet-moved")) return;
    if (!pinned) measurePin();
    const { x, top, bottom } = pinned!;
    sheet.style.setProperty("--sheet-pin-x", `${x}px`);
    sheet.style.setProperty("--sheet-pin-top", `${top}px`);
    sheet.style.setProperty("--sheet-pin-bottom", `${bottom}px`);
    sheet.setAttribute("data-sheet-moved", "");
  };
  // The backdrop is blurred (.modal-overlay, backdrop-filter): WebKit
  // composites the whole-screen blur again whenever that layer's opacity
  // changes, every frame of a drag that follows the finger (#777). So the
  // drag fades only an unfiltered scrim inside it – the tint, its own layer
  // (data-sheet-scrim, --sheet-scrim) – while the blurred layer keeps its
  // opacity; only a sheet that leaves fades it, once, with the leave.
  const apply = (y: number, transition = "", leaving = false) => {
    if (y) pin();
    sheet.style.transition = transition;
    sheet.style.transform = y ? `translate3d(0, ${y}px, 0)` : "";
    const backdrop = options().backdrop?.();
    if (backdrop) {
      const opacity = backdropOpacity(y, sheet.offsetHeight);
      const fade = transition.replace(/transform/g, "opacity");
      backdrop.setAttribute("data-sheet-scrim", "");
      if (fade) backdrop.style.setProperty("--sheet-scrim-transition", fade);
      else backdrop.style.removeProperty("--sheet-scrim-transition");
      backdrop.style.setProperty("--sheet-scrim", String(opacity));
      if (leaving) {
        backdrop.style.transition = fade;
        backdrop.style.opacity = "0";
      } else if (backdrop.style.opacity) {
        // A dialog that stayed (busy, unsaved changes) comes back up.
        backdrop.style.transition = fade;
        backdrop.style.opacity = "";
      }
    }
  };
  const clear = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    sheet.style.transition = "";
    sheet.style.transform = "";
    sheet.removeAttribute("data-sheet-dragging");
    sheet.removeAttribute("data-sheet-moved");
    pinned = null;
    for (const name of ["--sheet-pin-x", "--sheet-pin-top", "--sheet-pin-bottom"]) sheet.style.removeProperty(name);
    const backdrop = options().backdrop?.();
    if (backdrop) {
      backdrop.style.transition = "";
      backdrop.style.opacity = "";
      backdrop.removeAttribute("data-sheet-scrim");
      backdrop.style.removeProperty("--sheet-scrim");
      backdrop.style.removeProperty("--sheet-scrim-transition");
    }
  };
  // Runs `done` when the transition ends (or would have).
  const after = (ms: number, done: () => void) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      done();
    }, ms + 40);
  };
  const springBack = (velocity: number) => {
    const ms = settleDuration(offset, velocity, reducedMotion());
    sheet.removeAttribute("data-sheet-dragging");
    if (!ms || !offset) {
      state = "idle";
      clear();
      return;
    }
    state = "settling";
    apply(0, `transform ${ms}ms ${SPRING}`);
    after(ms, () => {
      if (state === "settling") {
        state = "idle";
        clear();
      }
    });
  };
  const dismiss = (velocity: number) => {
    const distance = Math.max(sheet.offsetHeight, 1) + 24;
    const ms = settleDuration(distance - offset, Math.max(velocity, 0), reducedMotion());
    state = "leaving";
    const close = () => {
      options().onDismiss();
      // A dialog that stays (busy, unsaved changes) comes back up.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (state !== "leaving") return;
          if (sheet.isConnected && sheet.getAttribute("data-state") !== "closed" && !sheet.closest("[hidden]")) {
            offset = distance;
            springBack(0);
          } else {
            state = "idle";
            clear();
            // Swiped away: a light tick in the app (#777).
            nativeHaptic("light");
          }
        }),
      );
    };
    if (!ms) return close();
    apply(distance, `transform ${ms}ms ${LEAVE}`, true);
    after(ms, close);
  };

  const begin = (x: number, y: number, target: Element, t: number) => {
    if (state === "leaving" || !presented()) return false;
    fromHandle = !!target.closest(`.${SHEET_HANDLE}`);
    if (!fromHandle && target.closest(OWN_GESTURES)) return false;
    // Where the resting sheet lies (a moved one keeps what it had).
    if (!sheet.hasAttribute("data-sheet-moved")) measurePin();
    startX = x;
    startY = y;
    samples = [{ t, y }];
    scroller = scrollerOf(target, sheet);
    if (state === "settling") {
      // Caught on its way back: it follows the finger from where it is.
      if (timer) clearTimeout(timer);
      timer = null;
      base = Math.max(0, currentOffset(sheet));
      offset = base;
      apply(base);
      state = "dragging";
      sheet.setAttribute("data-sheet-dragging", "");
      return true;
    }
    base = 0;
    offset = 0;
    state = "pending";
    return true;
  };
  // false: the gesture is not the sheet's (anymore).
  const move = (x: number, y: number, t: number) => {
    const dx = x - startX,
      dy = y - startY;
    if (state === "pending") {
      if (!dx && !dy) return true;
      const scrolled = !!scroller && scroller.scrollTop > 0;
      if (Math.abs(dx) > Math.abs(dy) || (!fromHandle && (dy < 0 || scrolled))) {
        state = "idle";
        return false;
      }
      state = "dragging";
      sheet.setAttribute("data-sheet-dragging", "");
    }
    if (state !== "dragging") return false;
    offset = dragOffset(base + dy);
    samples.push({ t, y });
    if (samples.length > 20) samples.splice(0, samples.length - 20);
    apply(offset);
    return true;
  };
  const end = (cancelled: boolean, t: number) => {
    if (state === "pending") state = "idle";
    if (state !== "dragging") return;
    // The release ends a drag, not a tap on what lies under the finger.
    if (Math.abs(offset - base) > 4) suppressClick = performance.now();
    // Letting go after a pause is letting go standing still – a pause of
    // the finger (the release's own time), not of the page.
    const last = samples[samples.length - 1];
    if (last) samples.push({ t: Math.max(t, last.t), y: last.y });
    const velocity = releaseVelocity(samples);
    if (!cancelled && shouldDismiss({ offset, velocity, height: sheet.offsetHeight })) dismiss(velocity);
    else springBack(velocity);
  };

  // Touch: the first move decides; once the sheet's, the page does not
  // scroll (or bounce) under it.
  const touchStart = (e: TouchEvent) => {
    if (e.touches.length !== 1) {
      if (state === "dragging") end(true, timeOf(e));
      return;
    }
    const touch = e.touches[0];
    if (e.target instanceof Element) begin(touch.clientX, touch.clientY, e.target, timeOf(e));
  };
  const touchMove = (e: TouchEvent) => {
    if (state !== "pending" && state !== "dragging") return;
    const touch = e.touches[0];
    if (!touch) return;
    if (state === "dragging" && !e.cancelable) return end(true, timeOf(e));
    if (move(touch.clientX, touch.clientY, timeOf(e)) && state === "dragging" && e.cancelable) e.preventDefault();
  };
  const touchEnd = (e: TouchEvent) => end(e.type === "touchcancel", timeOf(e));
  // Mouse and pen: only on the handle (the content keeps selecting text).
  const pointerDown = (e: PointerEvent) => {
    if (e.pointerType === "touch" || e.button !== 0) return;
    const target = e.target;
    if (!(target instanceof Element)) return;
    if (!target.closest(`.${SHEET_HANDLE}`) || !begin(e.clientX, e.clientY, target, timeOf(e))) return;
    pointerId = e.pointerId;
    try {
      sheet.setPointerCapture(e.pointerId);
    } catch {}
  };
  const pointerMove = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    if (move(e.clientX, e.clientY, timeOf(e))) e.preventDefault();
  };
  const pointerUp = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    pointerId = null;
    end(e.type === "pointercancel", timeOf(e));
  };
  const click = (e: MouseEvent) => {
    if (suppressClick && performance.now() - suppressClick < 400) {
      e.preventDefault();
      e.stopPropagation();
    }
    suppressClick = 0;
  };

  sheet.addEventListener("touchstart", touchStart, { passive: true });
  sheet.addEventListener("touchmove", touchMove, { passive: false });
  sheet.addEventListener("touchend", touchEnd);
  sheet.addEventListener("touchcancel", touchEnd);
  sheet.addEventListener("pointerdown", pointerDown);
  sheet.addEventListener("pointermove", pointerMove);
  sheet.addEventListener("pointerup", pointerUp);
  sheet.addEventListener("pointercancel", pointerUp);
  sheet.addEventListener("click", click, true);
  return () => {
    sheet.removeEventListener("touchstart", touchStart);
    sheet.removeEventListener("touchmove", touchMove);
    sheet.removeEventListener("touchend", touchEnd);
    sheet.removeEventListener("touchcancel", touchEnd);
    sheet.removeEventListener("pointerdown", pointerDown);
    sheet.removeEventListener("pointermove", pointerMove);
    sheet.removeEventListener("pointerup", pointerUp);
    sheet.removeEventListener("pointercancel", pointerUp);
    sheet.removeEventListener("click", click, true);
    sheet.removeAttribute("data-sheet-drag");
    if (timer) clearTimeout(timer);
  };
}

