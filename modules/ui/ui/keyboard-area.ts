// What the on-screen keyboard leaves of the screen, as the shell measures it
// (watchKeyboard in modules/app-shell/ui/mobile-tab-bar.tsx): the moves of its
// edges, a measurement on demand, the pane a field scrolls in and the part of
// the screen a popover next to the caret may use. Below the shell, so the
// editor's menus, the database pickers and the caret keeper follow the
// keyboard without importing the shell.
import { visibleArea, type Area } from "@/modules/ui/caret-popover";
import { safeInsets } from "@/modules/ui/ui/safe-area";

let measureKeyboard: (() => void) | null = null;
export function setKeyboardMeasure(measure: (() => void) | null) {
  measureKeyboard = measure;
}
// Measures at once (before scrolling the caret into view, #181).
export function remeasureKeyboard() {
  measureKeyboard?.();
}
const SCROLLING = /^(auto|scroll|overlay)$/;
// The nearest element around `from` that scrolls vertically.
export function scrollPane(from: Element | null): HTMLElement | null {
  for (let el = from?.parentElement ?? null; el && el !== document.body; el = el.parentElement)
    if (SCROLLING.test(getComputedStyle(el).overflowY)) return el;
  return null;
}
// Told whenever a measurement moved the keyboard's edges or its reach into
// the pane – also the late ones the shell's follow-up timers find, which iOS
// reports without a resize or scroll event (#181: the caret follows).
const keyboardMoveListeners = new Set<() => void>();
export function onKeyboardMove(listener: () => void) {
  keyboardMoveListeners.add(listener);
  return () => { keyboardMoveListeners.delete(listener); };
}
export function keyboardMoved() {
  for (const listener of keyboardMoveListeners) listener();
}

// The part of the screen a popover next to the caret may use: the visible
// area (the visual viewport, which the keyboard shrinks), below the status
// bar and above a toolbar fixed at the bottom – docked on the keyboard, or
// the document's toolbar and the tab bar on phones.
export function popoverArea(menu?: Element | null): Area {
  const vv = window.visualViewport;
  const viewport = vv ? { offsetTop: vv.offsetTop, height: vv.height } : { offsetTop: 0, height: window.innerHeight };
  const safe = safeInsets();
  const full = visibleArea(viewport, { safeTop: safe.top });
  let toolbarTop: number | null = null;
  for (const bar of document.querySelectorAll<HTMLElement>(".editor-toolbar, .mobile-tab-bar")) {
    // A hidden tab bar slides away (data-hidden) and is not in the way.
    if (menu?.contains(bar) || bar.hasAttribute("data-hidden") || getComputedStyle(bar).position !== "fixed") continue;
    const rect = bar.getBoundingClientRect();
    // Only a bar along the bottom edge (not one at the top of the screen).
    if (!rect.height || rect.top <= (full.top + full.bottom) / 2 || rect.top >= full.bottom) continue;
    toolbarTop = Math.min(toolbarTop ?? Infinity, rect.top);
  }
  // Where the shell last measured the keyboard's top edge (mobile-tab-bar.tsx):
  // also the measurements iOS delivers late, without a viewport event.
  const docked = document.documentElement.classList.contains("keyboard-docked");
  const keyboardEnd = docked ? parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--keyboard-visible-end")) : NaN;
  if (Number.isFinite(keyboardEnd) && keyboardEnd > 0) toolbarTop = Math.min(toolbarTop ?? Infinity, keyboardEnd);
  const area = visibleArea(viewport, { safeTop: safe.top, toolbarTop });
  // Without a bar the home indicator keeps its room.
  return toolbarTop == null && !docked ? { ...area, bottom: area.bottom - safe.bottom } : area;
}
