"use client";
// The message for a document, record or board whose save the server refused
// or failed: it stays until the save went through (the editors keep trying),
// is said once per failure and offers another try. The state in the top bar
// (components/save-status-badge.tsx) stands beside it.
import { useEffect, useRef } from "react";
import { tr } from "@/lib/locale-tag";
import { currentToast, dismissToast, showToast } from "./toast";

const STAYS_MS = 24 * 3_600_000;

export function createNotSaved() {
  let shown: number | null = null;
  const clear = () => {
    if (shown !== null) dismissToast(shown);
    shown = null;
  };
  return {
    clear,
    // Also after it was closed: not again with every automatic try.
    show(what: "text" | "drawing", detail: string, retry: () => void) {
      if (shown !== null) return;
      const id = showToast({
        text:
          what === "text"
            ? tr("Nicht gespeichert. Dein Text steht noch hier.", "Not saved. Your text is still here.")
            : tr("Nicht gespeichert. Deine Zeichnung steht noch hier.", "Not saved. Your drawing is still here."),
        detail,
        tone: "error",
        duration: STAYS_MS,
        stays: true,
        action: {
          label: tr("Erneut speichern", "Save again"),
          run: () => {
            shown = null;
            retry();
          },
        },
      });
      shown = id;
    },
    // For tests: whether the message stands on screen.
    visible: () => shown !== null && currentToast()?.id === shown,
  };
}

// One per editor; it goes with the editor (what is not sent then has its
// own note in the top bar, components/unsent-note.tsx).
export function useNotSaved() {
  const notSaved = useRef<ReturnType<typeof createNotSaved> | null>(null);
  notSaved.current ??= createNotSaved();
  useEffect(() => () => notSaved.current?.clear(), []);
  return notSaved.current;
}
