import { z } from "zod";
import { APP_TEXT_SCALE_MAX } from "./app-text-scale";
import { TOUCH_PHONE_MEDIA } from "./phone-media";
import { DEFAULT_TYPE_BASE, phoneTypeScale, typeScale } from "./type-scale";

// "Textgröße" (#857, Settings → Darstellung & Sprache): how large one
// person reads the text of pages, records and comments – in the browser,
// the iPhone/iPad and Android app and the desktop app alike – and, for the
// two larger sizes, the interface: sidebar, menus, toolbars, dialogs.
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
// The interface grows through the type scale it is written with (--text-xs
// … --text-xl and the few sizes beside it), set again here from the sizes of
// the theme in use. "Small" leaves it alone: its captions are 11 px already.
// On phones, where the scale starts at 14 px (#639), it grows by one step
// at most, so the narrow screens hold.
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

// The interface's factor of each choice (see above).
export const INTERFACE_SCALES: Record<TextSize, number> = { small: 1, normal: 1, large: 1.125, "x-large": 1.25 };
const PHONE_INTERFACE_MAX = 1.125;

// The sizes of the theme in use that differ from Flowplan's own
// (lib/ui-theme.ts, tokens.type).
export type InterfaceType = { base?: number; sidebar?: number; section?: number };

function interfaceCss(factor: number, type: InterfaceType): string {
  if (factor === 1) return "";
  const base = type.base ?? DEFAULT_TYPE_BASE;
  const px = (n: number, by: number) => `${Math.round(n * by * 10) / 10}px`;
  const vars = (sizes: Record<string, number>, by: number) =>
    Object.entries(sizes)
      .map(([name, n]) => `--text-${name}:${px(n, by)}`)
      .join(";");
  const beside = (by: number) => `--body-text-size:${px(base, by)};--section-title-size:${px(type.section ?? 15, by)}${type.sidebar ? `;--sidebar-text-size:${px(type.sidebar, by)}` : ""}`;
  const phone = Math.min(factor, PHONE_INTERFACE_MAX);
  // Room for the larger names in the sidebar, as long as nobody dragged it to
  // a width of their own (components/sidebar-resize.tsx, on the app itself).
  const sidebar = `--sidebar-width:clamp(225px,22vw,${Math.round(246 + (factor - 1) * 200)}px)`;
  const root = "html:root:root:root";
  // What lies on a whiteboard or in a notebook is part of the page and
  // looks the same to everybody (SVG, its texts in foreignObject).
  const content = `${root} foreignObject`;
  return (
    `@media screen{${root}{--ui-text-scale:${factor};${vars(typeScale(base), factor)};${beside(factor)};${sidebar}}${content}{${vars(typeScale(base), 1)}}}` +
    `@media screen and ${TOUCH_PHONE_MEDIA}{${root}{--ui-text-scale:${phone};${vars(phoneTypeScale(base), phone)};${beside(phone)}}${content}{${vars(phoneTypeScale(base), 1)}}}`
  );
}

// In the iPhone, iPad and Android app the system's text size multiplies the
// choice (--app-text-scale, lib/app-text-scale.ts, #1570); both together stay
// within its 150 %, the largest the layout is made for.
// The style sheet of a choice: the factor on the root, more specific than
// app/globals.css (whose rules fall back to 1), and back to 1 for print.
// Empty for the default, so nothing at all changes. The value comes from
// the fixed table above, never from input.
export function textSizeCss(value: unknown, type: InterfaceType = {}): string {
  const size = textSizeOf(value);
  if (size === DEFAULT_TEXT_SIZE) return "";
  return `html:root:root:root{--text-scale:min(${APP_TEXT_SCALE_MAX},${TEXT_SCALES[size]} * var(--app-text-scale,1))}@media print{html:root:root:root{--text-scale:1}}${interfaceCss(INTERFACE_SCALES[size], type)}`;
}
