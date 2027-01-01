"use client";
// What every full-screen file viewer does while it is open (#727): keys
// are heard on the document (the handler may change between renders;
// not those something in it has used),
// the page behind does not scroll, focus moves into the dialog when it
// opens, stays there and goes back to what opened it when it closes –
// unless focus has moved on to something else in the meantime (another
// dialog opened by the viewer, e.g. the flashcards). The dialog element
// takes the returned ref and tabIndex={-1}.
import { useEffect, useRef } from "react";
import { useDialogFocus } from "./dialog-focus";
import { escapeForLayer } from "./layer-host";

export function useViewerDialog<T extends HTMLElement = HTMLDivElement>(onKey: (event: KeyboardEvent) => void) {
  const dialog = useRef<T>(null);
  const keyRef = useRef(onKey);
  useEffect(() => {
    keyRef.current = onKey;
  });
  useDialogFocus(dialog);
  useEffect(() => {
    // Escape in a viewer inside a record's dialog is marked as prevented for
    // the dialog's sake, and still meant for the viewer – unless a menu or a
    // field in it took it: that one stopped the event, which React's root
    // (the document itself) does not keep from arriving here.
    const key = (event: KeyboardEvent) => {
      if (event.cancelBubble) return;
      if (!event.defaultPrevented || escapeForLayer(event)) keyRef.current(event);
    };
    document.addEventListener("keydown", key);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", key);
      document.body.style.overflow = previous;
    };
  }, []);
  return dialog;
}
