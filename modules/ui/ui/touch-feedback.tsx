"use client";
// What a finger does gets an answer (#777), mounted once (app/layout.tsx):
// - press feedback: a touch on a button, link, menu item or row marks it
//   with data-pressing ("compact" or "row", modules/ui/touch-press.ts) after a
//   short delay, so the start of a scroll does not flash it; it goes on
//   lifting the finger, on a move beyond the slop, on a scroll and on a
//   cancel. app/globals.css draws it (touch screens only): compact
//   controls shrink around their centre, rows dim – nothing moves
//   sideways (#377). The idea of the drag handles' data-drag-pressing
//   (modules/ui/ui/pointer-drag.ts), for everything a finger can press.
// - a tap on a row of a list with a roving tab stop (the page tree) moves
//   the focus there without scrolling the list (#1100), see installTapFocus.
// - a light haptic tick (modules/ui/haptics.ts) when a checkbox or a task is
//   ticked and when a finger chooses a deleting action (#1354).
import { useSubscription } from "@/modules/ui/ui/effects";
import { haptic } from "@/modules/ui/haptics";
import {
  NO_PRESS,
  PRESSABLE,
  PRESS_DELAY_MS,
  PRESS_FLASH_KIND,
  PRESS_FLASH_MS,
  PRESS_RELEASE_MS,
  ROW,
  TAP_FOCUS_ROW,
  movedBeyondSlop,
  pressKind,
  type PressKind,
} from "@/modules/ui/touch-press";

/** The attribute of a pressed element (its value: the kind). */
export const PRESSING = "data-pressing";
/** Kept for a moment after the press, so the way back is eased too. */
export const PRESSED_OUT = "data-pressed-out";

// What the finger pressed: the nearest pressable element around the
// target, never a text field or editable content.
function pressTarget(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element) || target.closest(NO_PRESS)) return null;
  if (target instanceof HTMLElement && target.isContentEditable) return null;
  const el = target.closest<HTMLElement>(PRESSABLE);
  if (!el || el.isContentEditable) return null;
  if (("disabled" in el && el.disabled) || el.getAttribute("aria-disabled") === "true") return null;
  return el;
}

export function installTouchPress(): () => void {
  type Press = { el: HTMLElement; id: number; x: number; y: number; timer: number; kind: PressKind | null };
  let press: Press | null = null;
  const outTimers = new Map<HTMLElement, number>();

  const clearOut = (el: HTMLElement) => {
    window.clearTimeout(outTimers.get(el));
    outTimers.delete(el);
    el.removeAttribute(PRESSED_OUT);
  };
  const show = (el: HTMLElement, flash = false): PressKind => {
    // One read when it shows, not per move; a quick tap's flash only dims
    // (modules/ui/touch-press.ts PRESS_FLASH_KIND) and needs none.
    const kind = flash
      ? PRESS_FLASH_KIND
      : pressKind(el.getBoundingClientRect(), window.innerWidth, { row: el.matches(ROW), inline: getComputedStyle(el).display === "inline" });
    clearOut(el);
    el.setAttribute(PRESSING, kind);
    return kind;
  };
  const unpress = (el: HTMLElement, kind: PressKind) => {
    el.removeAttribute(PRESSING);
    if (!el.isConnected) return;
    el.setAttribute(PRESSED_OUT, kind);
    outTimers.set(
      el,
      window.setTimeout(() => {
        outTimers.delete(el);
        el.removeAttribute(PRESSED_OUT);
      }, PRESS_RELEASE_MS),
    );
  };
  // Scrolled, moved, cancelled: the press ends at once.
  const cancel = () => {
    const p = press;
    if (!p) return;
    press = null;
    window.clearTimeout(p.timer);
    if (p.kind) unpress(p.el, p.kind);
  };
  const down = (e: PointerEvent) => {
    cancel();
    if (e.pointerType !== "touch" || !e.isPrimary) return;
    const el = pressTarget(e.target);
    if (!el) return;
    const p: Press = { el, id: e.pointerId, x: e.clientX, y: e.clientY, timer: 0, kind: null };
    p.timer = window.setTimeout(() => {
      if (press === p && el.isConnected) p.kind = show(el);
    }, PRESS_DELAY_MS);
    press = p;
  };
  const move = (e: PointerEvent) => {
    if (press && e.pointerId === press.id && movedBeyondSlop(e.clientX - press.x, e.clientY - press.y)) cancel();
  };
  const up = (e: PointerEvent) => {
    const p = press;
    if (!p || e.pointerId !== p.id) return;
    press = null;
    window.clearTimeout(p.timer);
    if (p.kind) return unpress(p.el, p.kind);
    // A tap quicker than the delay is shown all the same, briefly – dimmed,
    // so the control's box stays where the tap left it.
    if (!p.el.isConnected) return;
    const kind = show(p.el, true);
    window.setTimeout(() => {
      if (press?.el !== p.el && p.el.getAttribute(PRESSING) === kind) unpress(p.el, kind);
    }, PRESS_FLASH_MS);
  };
  const cancelled = (e: PointerEvent) => {
    if (press && e.pointerId === press.id) cancel();
  };
  const hidden = () => cancel();

  window.addEventListener("pointerdown", down, { capture: true, passive: true });
  window.addEventListener("pointermove", move, { capture: true, passive: true });
  window.addEventListener("pointerup", up, { capture: true, passive: true });
  window.addEventListener("pointercancel", cancelled, { capture: true, passive: true });
  // Scroll events do not bubble; in the capture phase every pane's arrive.
  document.addEventListener("scroll", hidden, { capture: true, passive: true });
  window.addEventListener("blur", hidden);
  document.addEventListener("visibilitychange", hidden);
  return () => {
    cancel();
    for (const [el] of outTimers) clearOut(el);
    window.removeEventListener("pointerdown", down, true);
    window.removeEventListener("pointermove", move, true);
    window.removeEventListener("pointerup", up, true);
    window.removeEventListener("pointercancel", cancelled, true);
    document.removeEventListener("scroll", hidden, true);
    window.removeEventListener("blur", hidden);
    document.removeEventListener("visibilitychange", hidden);
  };
}

// A tap on a row of the page tree (or another list with a roving tab
// stop) focuses it the way a script does, with preventScroll – not the
// browser's own focus of the mouse events that follow a tap (#1100). WebKit
// (iOS, the app's web view) does not focus a tapped button but its nearest
// focusable ancestor, here the row (tabindex), and may scroll what it
// focuses into view against the list's scroll-padding (the sticky filter
// field): a list scrolled a little jumped under the finger. Only for touch
// and pen: a mouse's press on a row may start the browser's own drag of it,
// which preventing the mousedown would stop. Runs after the page's own
// handlers (window, bubbling): a press that opened a menu already kept the
// focus where it was (preventDefault, modules/app-shell/ui/workspace-app.tsx).
export function installTapFocus(): () => void {
  let byFinger = false;
  const down = (e: PointerEvent) => {
    byFinger = e.pointerType === "touch" || e.pointerType === "pen";
  };
  const mouseDown = (e: MouseEvent) => {
    const finger = byFinger;
    byFinger = false;
    if (!finger || e.button !== 0 || e.defaultPrevented) return;
    const target = e.target;
    if (!(target instanceof Element) || target.closest(NO_PRESS)) return;
    if (target instanceof HTMLElement && target.isContentEditable) return;
    const row = target.closest<HTMLElement>(TAP_FOCUS_ROW);
    if (!row) return;
    e.preventDefault();
    if (document.activeElement !== row) row.focus({ preventScroll: true });
  };
  window.addEventListener("pointerdown", down, { capture: true, passive: true });
  window.addEventListener("mousedown", mouseDown);
  return () => {
    window.removeEventListener("pointerdown", down, true);
    window.removeEventListener("mousedown", mouseDown);
  };
}

// A ticked checkbox or task (the editor's task items are checkboxes too)
// ticks in the hand; switches and unticking stay quiet.
export function installTickHaptics(): () => void {
  const change = (e: Event) => {
    const box = e.target;
    if (!e.isTrusted || !(box instanceof HTMLInputElement) || box.type !== "checkbox" || !box.checked) return;
    if (box.getAttribute("role") === "switch" || box.closest(".switch")) return;
    haptic("light");
  };
  document.addEventListener("change", change, true);
  return () => document.removeEventListener("change", change, true);
}

// What deletes or removes is drawn as danger (menu items, rows of a sheet,
// the confirming button): chosen with a finger, it ticks too. A mouse and
// the keyboard stay quiet.
export const DELETING = ".danger:is(button, [role^='menuitem'], a)";
export function installDeleteHaptics(): () => void {
  let byFinger = false;
  const down = (e: PointerEvent) => {
    byFinger = e.pointerType === "touch";
  };
  const click = (e: MouseEvent) => {
    const finger = byFinger;
    byFinger = false;
    if (!finger || !e.isTrusted || !(e.target instanceof Element)) return;
    const el = e.target.closest<HTMLElement>(DELETING);
    if (!el || ("disabled" in el && el.disabled) || el.getAttribute("aria-disabled") === "true") return;
    haptic("light");
  };
  window.addEventListener("pointerdown", down, { capture: true, passive: true });
  window.addEventListener("click", click, true);
  return () => {
    window.removeEventListener("pointerdown", down, true);
    window.removeEventListener("click", click, true);
  };
}

export function TouchFeedback() {
  useSubscription(() => {
    const stopPress = installTouchPress();
    const stopTicks = installTickHaptics();
    const stopFocus = installTapFocus();
    const stopDeletes = installDeleteHaptics();
    return () => {
      stopDeletes();
      stopPress();
      stopFocus();
      stopTicks();
    };
  }, []);
  return null;
}
