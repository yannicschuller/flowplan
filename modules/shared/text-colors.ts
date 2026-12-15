// Text colours strong enough to stand out on the light and the dark
// background (the document editor's palette). `id` names the colour in
// inline Markdown ("[text]{.color-blue}", modules/shared/inline-markdown.ts) and in
// the class that shows it (.text-color-blue in globals.css) – no style
// attributes, so the strict CSP of published pages holds.
import type { z } from "zod";
export const textColorList = [
  { id: "gray", de: "Grau", hex: "#8b8a92" },
  { id: "brown", de: "Braun", hex: "#b5703c" },
  { id: "orange", de: "Orange", hex: "#ec6c0e" },
  { id: "yellow", de: "Gelb", hex: "#d9a400" },
  { id: "green", de: "Grün", hex: "#2f9e44" },
  { id: "blue", de: "Blau", hex: "#1c7ed6" },
  { id: "purple", de: "Lila", hex: "#8f4ad9" },
  { id: "pink", de: "Pink", hex: "#d6336c" },
  { id: "red", de: "Rot", hex: "#e03131" },
] as const;
export type TextColorId = (typeof textColorList)[number]["id"];
const ids = new Set<string>(textColorList.map((c) => c.id));
export const isTextColorId = (value: z.JSONType | undefined): value is TextColorId => typeof value === "string" && ids.has(value);
// A colour of the palette by its hex value (pasted from the document editor).
export const textColorByHex = (hex: string): TextColorId | undefined => textColorList.find((c) => c.hex === hex.toLowerCase())?.id;
// Highlight colours, clearly tinted (the text on them stays dark, also in
// the dark theme – see globals.css), by the same names. Stored as the
// highlight's hex colour; `id` names it in the Markdown of MCP
// ("[text]{.highlight-red}", modules/document-model/markdown.ts and modules/document-model/markdown-directives.ts).
export const highlightColorList = [
  { id: "gray", de: "Grau", hex: "#e2e1dd" },
  { id: "brown", de: "Braun", hex: "#efd9c7" },
  { id: "orange", de: "Orange", hex: "#ffd8a8" },
  { id: "yellow", de: "Gelb", hex: "#ffec99" },
  { id: "green", de: "Grün", hex: "#c3eecb" },
  { id: "blue", de: "Blau", hex: "#c5e0fa" },
  { id: "purple", de: "Lila", hex: "#e3d3fa" },
  { id: "pink", de: "Pink", hex: "#fcc9dc" },
  { id: "red", de: "Rot", hex: "#ffcaca" },
] as const;
// Text and highlight colours in Markdown (#1101): a palette colour by its
// name, any other as "#rrggbb" – nothing else, so no CSS gets through.
export const HEX_COLOR = /^#[0-9a-f]{6}$/i;
export const highlightColorById = (id: string) => highlightColorList.find((c) => c.id === id)?.hex;
export const highlightColorByHex = (hex: string) => highlightColorList.find((c) => c.hex === hex.toLowerCase())?.id;
export const textColorById = (id: string) => textColorList.find((c) => c.id === id)?.hex;
