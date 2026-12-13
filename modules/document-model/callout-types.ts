import { z } from "zod";
import type { CalloutType } from "@/modules/document-model/callout-kinds";

type T = (de: string, en: string) => string;
// Names of the five callout kinds (GitHub alerts), for menus and slash
// commands, and the title line of a callout (modules/documents/content-labels.ts, #695).
// Keys of their own: the terms of GitHub's alerts, apart from "Note" (a
// note one writes) or "Warning" (a status).
export const calloutLabels = (t: T) => ({
  note: t("Hinweis", "Note||callout"),
  tip: t("Tipp", "Tip||callout"),
  important: t("Wichtig", "Important||callout"),
  warning: t("Warnung", "Warning||callout"),
  caution: t("Achtung", "Caution||callout"),
} satisfies Record<CalloutType, string>);
export const calloutDescriptions = (t: T) => ({
  note: t("Nützliche Information", "Useful information"),
  tip: t("Hilfreicher Rat", "Helpful advice"),
  important: t("Das Wichtigste auf einen Blick", "Key information"),
  warning: t("Braucht Aufmerksamkeit", "Needs attention"),
  caution: t("Risiko oder unerwünschte Folge", "Risk or negative outcome"),
} satisfies Record<CalloutType, string>);

// A callout's own colour (issue #72): one of the text colours of the editor
// (modules/document-model/text-marks.ts), stored as a name (data-callout-color="green"), never
// as a free value. Without one the kind decides the colour.
export const CALLOUT_COLORS = {
  gray: "#8b8a92",
  brown: "#b5703c",
  orange: "#ec6c0e",
  yellow: "#d9a400",
  green: "#2f9e44",
  blue: "#1c7ed6",
  purple: "#8f4ad9",
  pink: "#d6336c",
  red: "#e03131",
} as const;
export type CalloutColor = keyof typeof CALLOUT_COLORS;
const isCalloutColor = (name: string): name is CalloutColor => Object.hasOwn(CALLOUT_COLORS, name);
export const CALLOUT_COLOR_NAMES = Object.keys(CALLOUT_COLORS).filter(isCalloutColor);
const calloutAttribute = z.preprocess((value) => value ?? null, z.string().nullable().catch(null));
export const calloutColor = (value: z.input<typeof calloutAttribute>): CalloutColor | null => {
  const name = calloutAttribute.parse(value);
  return name !== null && isCalloutColor(name) ? name : null;
};
export const calloutColorLabels = (t: T) => ({
  gray: t("Grau", "Grey"),
  brown: t("Braun", "Brown"),
  orange: t("Orange", "Orange"),
  yellow: t("Gelb", "Yellow"),
  green: t("Grün", "Green"),
  blue: t("Blau", "Blue"),
  purple: t("Lila", "Purple"),
  pink: t("Pink", "Pink"),
  red: t("Rot", "Red"),
} satisfies Record<CalloutColor, string>);

const graphemes = (text: string) =>
  z.util.getParsedType(Intl.Segmenter) === "function"
    ? [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)].length
    : Array.from(text).length;
// A callout's own symbol in place of the kind's icon: a single emoji or a
// symbol (★, →, ✓, a flag, a keycap) – one character as seen on screen, no
// letters, digits, punctuation, spaces or markup. Anything else is dropped.
export function calloutIcon(value: z.input<typeof calloutAttribute>): string | null {
  const icon = calloutAttribute.parse(value)?.trim();
  if (!icon || icon.length > 32) return null;
  if (/[<>&"'`\\\s\p{Cc}]/u.test(icon)) return null;
  // Something pictographic or a symbol sign; keycaps end in the
  // combining enclosing keycap.
  if (!/[\p{Extended_Pictographic}\p{S}\u20e3]/u.test(icon)) return null;
  // Letters or digits only count inside a keycap; tag sequences of flags
  // (🏴󠁧󠁢󠁳󠁣󠁴󠁿) are format characters, not letters.
  if (/[\p{L}\p{N}]/u.test(icon) && !/^[0-9#*]\ufe0f?\u20e3$/u.test(icon)) return null;
  return graphemes(icon) === 1 ? icon : null;
}
// A light background of a colour (mixed with white), for exports that have
// no color-mix(): "#2f9e44" → "e9f5ec".
export function calloutFill(hex: string, share = 0.1) {
  const value = parseInt(hex.slice(1), 16);
  return [16, 8, 0]
    .map((shift) => Math.round(((value >> shift) & 255) * share + 255 * (1 - share)).toString(16).padStart(2, "0"))
    .join("");
}
