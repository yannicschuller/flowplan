"use client";
// Where the focus goes around a dialog: back to what opened it when it
// closes, and nowhere behind it while it is open.
//
// Radix gives the focus back only to a <Dialog.Trigger>. Ours are opened by
// state, without one, so it was lost with every dialog: the next Tab began at
// the top of the page again.
import type { Editor } from "@tiptap/core";
import { useEffect, type RefObject } from "react";
import { usingKeyboard } from "./input-modality";

export const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, iframe, audio[controls], video[controls], [contenteditable="true"], [tabindex]:not([tabindex="-1"])';
const MENU = '[role="menu"], [role="listbox"]';
const REGION = '[role="dialog"], [role="alertdialog"], main, nav, aside, .sidebar, .topbar';

type Place = { el: HTMLElement; region: Element | null };
export type FocusMark = readonly Place[];

// What had the focus last, the newest at the end. An entry of a menu is gone
// once it was chosen: the button of the menu stands for it.
const KEPT = 8;
const history: Place[] = [];
function remember(target: EventTarget | null) {
  if (!(target instanceof HTMLElement) || target === document.body) return;
  let el: HTMLElement | null = target;
  for (let menu = el.closest(MENU); menu; menu = el?.closest(MENU) ?? null) {
    el = document.getElementById(menu.getAttribute("aria-labelledby") || "");
    // A menu opened at the pointer hangs on a point that goes with it and
    // never has the focus; what had it before the menu is the place to come
    // back to. (Not by aria-hidden: an open menu hides the whole page.)
    if (!el || menu.contains(el) || (el.tabIndex < 0 && !el.hasAttribute("tabindex"))) return;
  }
  const kept = history.filter((place) => place.el !== el && place.el.isConnected).slice(1 - KEPT);
  history.splice(0, history.length, ...kept, { el, region: el.closest(REGION) });
}
if (typeof document !== "undefined") document.addEventListener("focusin", (event) => remember(event.target), true);

// Taken when a dialog opens; `inside`: the dialog, whose own fields may have
// the focus already (autoFocus).
export function markFocus(inside?: Element | null): FocusMark {
  // Without an event, as in a window that was not in front.
  if (history.at(-1)?.el !== document.activeElement) remember(document.activeElement);
  return history.filter((place) => !inside?.contains(place.el));
}

export const usable = (el: HTMLElement) => el.isConnected && el.getClientRects().length > 0 && !el.matches(":disabled") && !el.closest("[inert]");
// A finger that closes a dialog wants to read on: a text field that got the
// focus back would open the keyboard over the page.
export const opensKeyboard = (el: HTMLElement) =>
  !usingKeyboard() && matchMedia("(pointer: coarse)").matches && (el.isContentEditable || el.matches('textarea, input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"], [type="range"], [type="color"], [type="file"])'));

// What is closing while it gives the focus back: a dialog in it no longer
// keeps the focus inside (useKeepFocus, whose listeners go a moment later).
let leaving: Element | null = null;

// To what opened the dialog – or, when that is gone (the row was deleted),
// to what had the focus before it in the same part of the page, and when that
// part is gone too (a dialog that led to this one), to what opened that. Never
// away from something that took the focus in the meantime.
export function returnFocus(mark: FocusMark, closing?: Element | null) {
  const now = document.activeElement;
  if (now && now !== document.body && now.isConnected && !closing?.contains(now)) return;
  let part: Element | null | undefined;
  for (let i = mark.length - 1; i >= 0; i--) {
    const { el, region } = mark[i];
    if (closing?.contains(el)) continue;
    if (part === undefined || part?.isConnected === false) part = region;
    if (region !== part || !usable(el)) continue;
    if (opensKeyboard(el)) return;
    // A document through its editor: focused directly, the browser puts the
    // caret at the start of the text, and the editor takes that over.
    const { editor } = el as HTMLElement & { editor?: Editor };
    leaving = closing ?? null;
    try {
      if (editor && !editor.isDestroyed) editor.view.focus();
      else el.focus({ preventScroll: true });
    } finally {
      leaving = null;
    }
    return;
  }
}

// A full-screen dialog of our own (tabIndex={-1} on it): the focus goes in,
// stays there and goes back. `modal` false: a window beside the page, which
// lets the focus out.
export function useDialogFocus(dialog: RefObject<HTMLElement | null>, modal = true) {
  useEffect(() => {
    const el = dialog.current;
    const opener = markFocus(el);
    if (el && !el.contains(document.activeElement)) el.focus({ preventScroll: true });
    return () => returnFocus(opener, el);
  }, [dialog]);
  useKeepFocus(dialog, modal);
}

// Layers above a full-screen dialog: its menus, dialogs opened from it, the
// toast with its action, an incoming call.
const ABOVE = '[role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"], [data-radix-popper-content-wrapper], [data-radix-focus-guard], [data-layer], .toast, .call-ring';

// Tab goes round inside, and the focus that gets out another way (past an
// iframe, a script behind the dialog) comes back. What the dialog lies in is
// not behind it: the page's text around a block that fills the window.
export function useKeepFocus(dialog: RefObject<HTMLElement | null>, on = true) {
  useEffect(() => {
    if (!on) return;
    let back = false;
    const stops = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => usable(el) && el.tabIndex >= 0);
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      back = event.shiftKey;
      const root = dialog.current;
      const now = document.activeElement;
      if (!root || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (now && now !== document.body && !root.contains(now)) return;
      const list = stops(root);
      if (!list.length) return event.preventDefault();
      // Chrome passes over a frame of another origin that has nothing to
      // focus, and the focus left the page: only the frame scrolls it.
      const at = now instanceof HTMLElement ? list.indexOf(now) : -1;
      const next = at < 0 ? undefined : list[at + (back ? -1 : 1)];
      if (next instanceof HTMLIFrameElement) {
        event.preventDefault();
        return next.focus();
      }
      const edge = back ? list[0] : list[list.length - 1];
      if (now !== edge && now !== document.body && !(back && now === root)) return;
      event.preventDefault();
      (back ? list[list.length - 1] : list[0]).focus();
    };
    const out = (event: FocusEvent) => {
      const root = dialog.current;
      const to = event.target;
      if (!root || !(to instanceof HTMLElement) || root.contains(to) || to.contains(root) || leaving?.contains(root)) return;
      const above = to.closest(ABOVE);
      if (above && !above.contains(root)) return;
      const list = stops(root);
      (list.length ? (back ? list[list.length - 1] : list[0]) : root).focus({ preventScroll: true });
    };
    document.addEventListener("keydown", key);
    document.addEventListener("focusin", out);
    return () => {
      document.removeEventListener("keydown", key);
      document.removeEventListener("focusin", out);
    };
  }, [dialog, on]);
}
