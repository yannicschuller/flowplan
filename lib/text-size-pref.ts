import { z } from "zod";
import { APP_TEXT_SCALE_MAX } from "./app-text-scale";

// "Textgröße" (#857, Settings → Darstellung & Sprache): how large one
// person reads the text of pages, records and comments – in the browser,
// the iPhone/iPad and Android app and the desktop app alike. Menus, the
// sidebar and toolbars keep their sizes.
//   small   – 90 %
//   normal  – today's sizes, exactly (the default)
//   large   – 112.5 %
//   x-large – 125 %
// Applied through one custom property, --text-scale, which the text rules
// of documents (.document-editor: body, headings, code, captions) and of
// comments multiply their sizes with (app/globals.css, "Text size"); line
// heights are relative, so they follow. Only for this person in the app:
// pages they share or publish look the same as before to others – a
// reading preference, not a property of the page. Print keeps its size.
// Stored per person on the server (users.text_size: NULL = the default),
// delivered with the bootstrap and rendered with the page, so the first
// paint has it (components/text-size-style.tsx).
// Pure: no React, no DOM, no database (lib/user-text-size.ts stores it).
export const TEXT_SIZES = ["small", "normal", "large", "x-large"] as const;
export type TextSize = (typeof TEXT_SIZES)[number];
export const DEFAULT_TEXT_SIZE: TextSize = "normal";
export const textSizeSchema = z.enum(TEXT_SIZES);

// The factor of each choice.
export const TEXT_SCALES: Record<TextSize, number> = {
  small: 0.9,
  normal: 1,
  large: 1.125,
  "x-large": 1.25,
};

// What a stored value means: anything unknown is the default.
export function textSizeOf(value: unknown): TextSize {
  return typeof value === "string" && (TEXT_SIZES as readonly string[]).includes(value) ? (value as TextSize) : DEFAULT_TEXT_SIZE;
}

export function textScale(value: unknown): number {
  return TEXT_SCALES[textSizeOf(value)];
}

// In the iPhone, iPad and Android app the system's text size multiplies the
// choice (--app-text-scale, lib/app-text-scale.ts, #1570); both together stay
// within its 150 %, the largest the layout is made for.
// The style sheet of a choice: the factor on the root, more specific than
// app/globals.css (whose rules fall back to 1), and back to 1 for print.
// Empty for the default, so nothing at all changes. The value comes from
// the fixed table above, never from input.
export function textSizeCss(value: unknown): string {
  const size = textSizeOf(value);
  if (size === DEFAULT_TEXT_SIZE) return "";
  return `html:root:root:root{--text-scale:min(${APP_TEXT_SCALE_MAX},${TEXT_SCALES[size]} * var(--app-text-scale,1))}@media print{html:root:root:root{--text-scale:1}}`;
}
