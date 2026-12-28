"use client";
import { useEffect, useRef } from "react";
import { addBackCloser } from "@/lib/back-layers";

// For every popover, menu or panel made by hand (no Radix, not aria-modal):
// while `open`, back – the app's gesture or button, the browser's on a phone
// – closes it with `close` instead of the page or the sheet under it. What
// Escape does there is what back does.
export function useBackLayer(open: boolean, close: () => void) {
  const latest = useRef(close);
  useEffect(() => {
    latest.current = close;
  });
  useEffect(() => (open ? addBackCloser(() => latest.current()) : undefined), [open]);
}
