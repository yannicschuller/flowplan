"use client";
// The part of components/focus-after.tsx that is on every page, also before
// the sign-in: a file of its own keeps the rest out of there.
import { useEffect, useRef, type RefObject } from "react";
import { FOCUSABLE, opensKeyboard, usable } from "./dialog-focus";

// Whether the focus went nowhere: `el` may have it. A dialog takes it on
// itself when its focused control was removed (Radix), which is lost as well,
// and a control that was just disabled has it until the next picture.
export const lostFor = (el?: Element | null) => {
  const now = document.activeElement;
  return !now || now === document.body || now.matches(":disabled") || (now !== el && now.matches("[role=dialog], [role=alertdialog]") && (!el || now.contains(el)));
};

// A control that is disabled while it saves loses the focus, and no browser
// gives it back: arrows and Space are dead, a screen reader starts at the top.
// Watched once for the whole page (app/layout.tsx): when the control that had
// the focus last can be used again, it has it again – unless something else
// was focused or pressed in the meantime. So `disabled={busy}` is fine for a
// control that stays where it is.
export function installKeepFocus(): () => void {
  let last: HTMLElement | null = null;
  let waiting = false;
  const focused = (event: FocusEvent) => {
    // On the dialog around it, not somewhere else.
    if (last?.matches(":disabled") && lostFor(last)) return;
    last = event.target instanceof HTMLElement ? event.target : null;
    waiting = false;
  };
  const pressed = () => (waiting = false);
  const observer = new MutationObserver(() => {
    if (!last) return;
    // `:disabled` also sees a fieldset around it.
    if (last.matches(":disabled")) waiting = lostFor(last) || document.activeElement === last;
    else if (waiting) {
      waiting = false;
      if (lostFor(last) && usable(last) && !opensKeyboard(last)) last.focus({ preventScroll: true });
    }
  });
  document.addEventListener("focusin", focused, true);
  document.addEventListener("pointerdown", pressed, true);
  observer.observe(document, { subtree: true, attributes: true, attributeFilter: ["disabled"] });
  return () => {
    document.removeEventListener("focusin", focused, true);
    document.removeEventListener("pointerdown", pressed, true);
    observer.disconnect();
  };
}
export function KeepFocus() {
  useEffect(() => installKeepFocus(), []);
  return null;
}

// Also for a heading or a region, which cannot take the focus by itself. A
// document's text stays where it is: without a caret in it yet, the browser
// would scroll to its start.
export function focusOn(el: HTMLElement, options: FocusOptions | undefined = el.matches(".document-editor") ? { preventScroll: true } : undefined) {
  if (!el.matches(FOCUSABLE) && !el.hasAttribute("tabindex")) el.tabIndex = -1;
  el.focus(options);
}

// The heading of a step, page or state that replaced the one before: focused
// whenever `key` changes, not on the first render. `ifLost`: a field of the
// new step that has the focus already keeps it.
export function useFocusOnChange<T extends HTMLElement>(key: unknown, ifLost = false): RefObject<T | null> {
  const target = useRef<T>(null);
  const shown = useRef(key);
  useEffect(() => {
    if (Object.is(shown.current, key)) return;
    shown.current = key;
    if (target.current && (!ifLost || lostFor(target.current))) focusOn(target.current);
  }, [key, ifLost]);
  return target;
}
