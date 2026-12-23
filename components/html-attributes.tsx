"use client";

import { useLayoutEffect } from "react";
import { readHtmlAttributes, restoreHtmlAttributes } from "@/lib/html-attributes";

// Read when this file loads: after the scripts in <head> and the apps'
// bridges, before React takes over the page.
const noted = typeof document === "undefined" ? null : readHtmlAttributes(document.documentElement);

// First in the layout, before anything that reads <html>'s attributes, and
// before the browser paints the rebuilt page (lib/html-attributes.ts, #1543).
export function KeepHtmlAttributes() {
  useLayoutEffect(() => {
    if (noted) restoreHtmlAttributes(document.documentElement, noted);
  }, []);
  return null;
}
