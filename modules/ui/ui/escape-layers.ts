"use client";
// Escape for the menus and dialogs of the fork's Base UI parts (the
// dropdown menu of modules/ui/ui/dropdown-menu.tsx, Modal and the confirm
// dialog), the way Radix handled it before (#232): one listener on the
// document in the capture phase, before any element sees the key, and only
// the layer opened last takes it. Base UI's own Escape runs later, on the
// document in the bubble phase, and per popup without knowing the others –
// a menu inside a dialog would close the dialog too – so those parts cancel
// it and register here instead.
//
// Below, more of Radix's layer behaviour these parts share: keys reaching the
// document, closing at once, which presses outside count, and Radix's notion
// of "using the keyboard".

import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { useCallback, useEffectEvent, useRef, type RefObject } from "react";

export type EscapeLayer = (event: KeyboardEvent) => void;

const layers: EscapeLayer[] = [];

function onKeyDown(event: KeyboardEvent) {
  if (event.key !== "Escape") return;
  layers[layers.length - 1]?.(event);
}

// Registers a layer while it is open; returns the function that removes it.
export function pushEscapeLayer(layer: EscapeLayer): () => void {
  if (!layers.length) document.addEventListener("keydown", onKeyDown, true);
  layers.push(layer);
  return () => {
    const i = layers.lastIndexOf(layer);
    if (i >= 0) layers.splice(i, 1);
    if (!layers.length) document.removeEventListener("keydown", onKeyDown, true);
  };
}

// Registers a layer while `open`; the handler may change between renders
// without re-registering.
export function useEscapeLayer(open: boolean, handler: EscapeLayer): void {
  const onEscape = useEffectEvent(handler);
  useSubscription(() => {
    if (!open) return () => {};
    return pushEscapeLayer((event) => onEscape(event));
  }, [open]);
}

// Base UI's dialog stops arrow keys, Home and End at the dialog
// (stopPropagation); Radix let them reach the document, where dialogs such
// as the inbox sorting listen for them (inbox-sort.tsx: → skips).
export function keepKeysGoing(event: { preventBaseUIHandler?: () => void }) {
  event.preventBaseUIHandler?.();
}

// Base UI keeps a closed popup in the document until its exit animations
// end (a frame at least); Radix removed it at once when there were none, and
// the app has none. Ends the closing at once: a menu opened right after
// another one never finds the old one still there (offline-keep.spec.ts).
export function useUnmountOnClose(open: boolean): RefObject<{ unmount: () => void; close: () => void } | null> {
  const actions = useRef<{ unmount: () => void; close: () => void } | null>(null);
  useLayoutSync(() => {
    if (!open) actions.current?.unmount();
  }, [open]);
  return actions;
}

// Radix's "using the keyboard": a key pressed last, not a pointer
// (pointerdown, pointermove). And when the last press began: Radix closes a
// layer only for a press that begins while it is open; Base UI also for the
// end of one that began before (the finger lifted after the long press that
// opened a menu).
let usingKeyboard = false;
let pressAt = 0;
if (typeof document !== "undefined") {
  document.addEventListener("keydown", () => { usingKeyboard = true; }, true);
  // On the window: before Base UI's outside-press listeners on the document.
  window.addEventListener(
    "pointerdown",
    () => {
      usingKeyboard = false;
      pressAt = performance.now();
    },
    true,
  );
  document.addEventListener("pointermove", () => { usingKeyboard = false; }, true);
}
export function radixUsingKeyboard(): boolean {
  return usingKeyboard;
}
// Whether a press outside counts for a layer, as in Radix: not the end of a
// press that began before it opened (the last pointerdown), and nothing in the task it
// opened in – Radix listened for presses outside from a setTimeout(0) after
// mounting, so the second click of a double click that opened a dialog on a
// phone did not close it (document-blocks.spec.ts).
// Chromium runs input before timers: the confirm dialog armed some 20 ms
// after opening, and a click on its scrim in between was lost
// (confirm-dialog.spec.ts). A single click (`event`,
// click count 1) whose press began after the opening counts at once; the
// second click of a double click still waits for the timer.
export function useOutsidePressArmed(open: boolean): (event?: Event) => boolean {
  const opened = useRef({ at: 0, armed: false });
  useLayoutSync(() => {
    if (!open) return;
    opened.current = { at: performance.now(), armed: false };
    const timer = setTimeout(() => (opened.current.armed = true));
    return () => clearTimeout(timer);
  }, [open]);
  return useCallback((event?: Event) => {
    const { at, armed } = opened.current;
    const singleClick = event instanceof MouseEvent && event.type === "click" && event.detail === 1;
    return armed ? pressAt >= at : singleClick && pressAt > at;
  }, []);
}

// For tests: how many layers are open.
export function escapeLayerCount() {
  return layers.length;
}
