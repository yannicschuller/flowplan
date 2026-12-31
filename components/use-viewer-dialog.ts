"use client";
// What every full-screen file viewer does while it is open (#727): keys
// are heard on the document (the handler may change between renders),
// the page behind does not scroll, focus moves into the dialog when it
// opens, stays there and goes back to what opened it when it closes –
// unless focus has moved on to something else in the meantime (another
// dialog opened by the viewer, e.g. the flashcards). The dialog element
// takes the returned ref and tabIndex={-1}.
import { useEffect, useRef } from "react";
import { useDialogFocus } from "./dialog-focus";

export function useViewerDialog<T extends HTMLElement = HTMLDivElement>(onKey: (event: KeyboardEvent) => void) {
  const dialog = useRef<T>(null);
  const keyRef = useRef(onKey);
  useEffect(() => {
    keyRef.current = onKey;
  });
  useDialogFocus(dialog);
  useEffect(() => {
    const key = (event: KeyboardEvent) => keyRef.current(event);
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
