"use client";
// What every full-screen file viewer does while it is open (#727): keys
// are heard on the document (the handler may change between renders),
// the page behind does not scroll, focus moves into the dialog when it
// opens and goes back to the element that opened it when it closes –
// unless focus has moved on to something else in the meantime (another
// dialog opened by the viewer, e.g. the flashcards). The dialog element
// takes the returned ref and tabIndex={-1}.
import { useSubscription } from "@/modules/ui/ui/effects";
import { useEffect, useRef } from "react";

export function useViewerDialog<T extends HTMLElement = HTMLDivElement>(onKey: (event: KeyboardEvent) => void) {
  const dialog = useRef<T>(null);
  const keyRef = useRef(onKey);
  useEffect(() => {
    keyRef.current = onKey;
  });
  useSubscription(() => {
    const active = document.activeElement;
    const opener = active instanceof HTMLElement && active !== document.body ? active : null;
    const el = dialog.current;
    if (el && !el.contains(document.activeElement)) el.focus({ preventScroll: true });
    const key = (event: KeyboardEvent) => keyRef.current(event);
    document.addEventListener("keydown", key);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", key);
      document.body.style.overflow = previous;
      // Only when focus was in the dialog (it is gone now) or nowhere.
      const now = document.activeElement;
      const lost = !now || now === document.body || !now.isConnected || !!el?.contains(now);
      if (lost && opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  return dialog;
}
