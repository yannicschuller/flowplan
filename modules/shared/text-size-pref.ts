import { z } from "zod";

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
// paint has it (modules/appearance/ui/text-size-style.tsx).
// The interface grows through the type scale it is written with (--text-xs
// … --text-xl and the few sizes beside it), set again from the sizes of the
// theme in use (modules/appearance/text-size-css.ts). "Small" leaves it alone: its captions are 12 px already.
// On phones, where the scale starts at 14 px (#639), it grows by one step
// at most, so the narrow screens hold.
// Pure: no React, no DOM, no database (modules/appearance/user-text-size.ts stores it).
export const TEXT_SIZES = ["small", "normal", "large", "x-large"] as const;
export type TextSize = (typeof TEXT_SIZES)[number];
export const DEFAULT_TEXT_SIZE: TextSize = "normal";
export const textSizeSchema = z.enum(TEXT_SIZES);

// The factor of each choice.
export const TEXT_SCALES = {
  small: 0.9,
  normal: 1,
  large: 1.125,
  "x-large": 1.25,
} satisfies Record<TextSize, number>;

// What a stored value means: anything unknown is the default.
export function textSizeOf(value: z.JSONType | undefined): TextSize {
  return TEXT_SIZES.find((entry) => entry === value) ?? DEFAULT_TEXT_SIZE;
}

export function textScale(value: z.JSONType | undefined): number {
  return TEXT_SCALES[textSizeOf(value)];
}

// The interface's factor of each choice (see above).
export const INTERFACE_SCALES = { small: 1, normal: 1, large: 1.125, "x-large": 1.25 } satisfies Record<TextSize, number>;
