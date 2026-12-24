"use client";

import { useLayoutSync } from "@/modules/ui/ui/effects";
import { readHtmlAttributes, restoreHtmlAttributes } from "@/modules/appearance/html-attributes";

// Read when this file loads: after the scripts in <head> and the apps'
// bridges, before React takes over the page.
const noted = typeof document === "undefined" ? null : readHtmlAttributes(document.documentElement);

// First in the layout, before anything that reads <html>'s attributes, and
// before the browser paints the rebuilt page (modules/appearance/html-attributes.ts, #1543).
export function KeepHtmlAttributes() {
  useLayoutSync(() => {
    if (noted) restoreHtmlAttributes(document.documentElement, noted);
  }, []);
  return null;
}
