"use client";
// Keyboard for a toolbar (role="toolbar"): one Tab stop for all its buttons,
// Left/Right, Home and End move between them, and Tab comes back to the
// button used last. Fields in the bar (inputs, selects) stay Tab stops of
// their own, as they need these keys themselves. Usage:
// <div role="toolbar" ref={useToolbarKeys()}>.
//
// A bar that stands upright says aria-orientation="vertical" and takes Up and
// Down instead of Left and Right.
//
// It works on the DOM, not on React's props: the buttons of a bar come from
// many components and change with the selection. So a button in it must not
// carry a tabIndex that changes; one with tabIndex={-1} is left out. In a
// radiogroup inside the bar (the tools of the ink bars) Left and Right go on
// through the bar, Up and Down choose in the group (choiceKeys).
//
// A button that its own press can switch off (the next sheet, on the last
// one) says aria-disabled where the button beside it must not take the next
// press: it keeps the focus.
//
// On a surface whose arrow keys move what is selected (whiteboard, notebook)
// they are the bar's once the keyboard brought the focus there, and the
// surface's after a click on a button: a board hears the keys after the bar
// and says so with `leave`; what listens on the window hears them first and
// asks ownToolbarKey.
import { useCallback, useEffect, useRef } from "react";
import { nextMenuIndex } from "@/lib/menu-keys";
import { afterPress, passFocus } from "./choice-keys";

const BUTTONS = "button, a[href], [tabindex]";
const FIELDS = "input, select, textarea, [contenteditable='true'], iframe, audio, video";
// Menus and dialogs opened inside the bar have keys of their own.
const LAYERS = "[role='menu'], [role='listbox'], [role='dialog']";

// Buttons whose tabindex is ours: "-1" on any other means "left out".
const managed = new WeakSet<Element>();

export function useToolbarKeys<T extends HTMLElement = HTMLElement>(leave?: () => boolean) {
  const leaveKey = useRef(leave);
  useEffect(() => {
    leaveKey.current = leave;
  });
  return useCallback((bar: T | null) => {
    if (!bar) return;
    let stop: HTMLElement | null = null;
    let at = 0;
    // Until one was used, the stop is the first (a bar whose first buttons
    // are switched on a moment later).
    let used = false;
    const ours = (el: Element) => {
      if (el.matches(FIELDS) || (!managed.has(el) && el.getAttribute("tabindex") === "-1")) return false;
      const layer = el.closest(LAYERS);
      return !layer || !bar.contains(layer);
    };
    const all = () => [...bar.querySelectorAll<HTMLElement>(BUTTONS)].filter(ours);
    const usable = () => all().filter((el) => !el.matches(":disabled") && el.getClientRects().length > 0);
    const choose = (el: HTMLElement | null) => {
      stop = el;
      for (const button of all()) {
        managed.add(button);
        const value = button === el ? "0" : "-1";
        if (button.getAttribute("tabindex") !== value) button.setAttribute("tabindex", value);
      }
    };
    // Buttons came, went or were switched off: the stop stays, or goes to
    // the one that is in its place now (with the focus, if it had it).
    const sync = () => {
      const now = usable();
      if (stop && used && now.includes(stop)) {
        at = now.indexOf(stop);
        return choose(stop);
      }
      const next = now[Math.min(at, now.length - 1)] ?? null;
      const left = stop?.isConnected && bar.ownerDocument.activeElement === stop ? stop : null;
      choose(next);
      if (left && next) passFocus(left, next);
    };
    const focus = (event: FocusEvent) => {
      const now = usable();
      const button = (event.target as Element).closest<HTMLElement>(BUTTONS);
      if (!button || !now.includes(button)) return;
      used = true;
      at = now.indexOf(button);
      choose(button);
    };
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || leaveKey.current?.()) return;
      const now = usable();
      const from = now.indexOf(event.target as HTMLElement);
      const upright = bar.getAttribute("aria-orientation") === "vertical";
      const next = from < 0 ? null : nextMenuIndex(event.key, from, now.length, upright ? "vertical" : "horizontal");
      if (next === null) return;
      event.preventDefault();
      event.stopPropagation();
      now[next].focus();
    };
    const changes = new MutationObserver(sync);
    changes.observe(bar, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled"] });
    // Runs once after the first layout, then when the bar appears or its
    // width hides buttons. The observer of its own window: a call's small
    // one lives on while its tab, in the background, measures nothing.
    const resize = typeof ResizeObserver === "undefined" ? null : new (bar.ownerDocument.defaultView ?? window).ResizeObserver(sync);
    if (resize) resize.observe(bar);
    else sync();
    bar.addEventListener("focusin", focus);
    bar.addEventListener("keydown", key);
    return () => {
      changes.disconnect();
      resize?.disconnect();
      bar.removeEventListener("focusin", focus);
      bar.removeEventListener("keydown", key);
    };
  }, []);
}

// Whether an arrow key, Home or End heard on the window belongs to the bar
// whose button has the keyboard's focus (not to one just clicked).
export const ownToolbarKey = (event: globalThis.KeyboardEvent) =>
  (event.key.startsWith("Arrow") || event.key === "Home" || event.key === "End") &&
  !afterPress(event) &&
  !!(event.target as Element | null)?.closest?.("[role='toolbar']");
