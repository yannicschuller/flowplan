// Text that fits its element (#1017). Shapes and text elements have a
// text-fit mode (`textFit`):
//   grow   – the text wraps to the width; the height never goes below what
//            the text needs (new shapes and text elements),
//   shrink – the font gets smaller, down to MIN_FONT_SIZE, until the text
//            fits; the size shown is stored as `fitSize`,
//   fixed  – the size stays; text that does not fit is marked on the board
//            (elements from before #1017, which have no `textFit`).
// The client that changes an element measures its text with the board's
// own layout (the .wb-text box, modules/whiteboards/ui/text-fit-measure.ts)
// and stores the outcome – the height or `fitSize` – in the same change, so
// undo, other people and every export (modules/whiteboards/whiteboard-svg.ts, the PNG/SVG/
// PDF copy of the board) show the same text without measuring anything.
import type { WhiteboardItem } from "./whiteboard-model";
import { isLibraryShape } from "./whiteboard-shapes-library";

export const textFitModes = ["grow", "shrink", "fixed"] as const;
export type TextFit = (typeof textFitModes)[number];
// The smallest font size anywhere on the board (picker, scaling, shrinking,
// imports, AI and the API).
export const MIN_FONT_SIZE = 6;
export const MAX_FONT_SIZE = 200;
// The sizes the style bar offers.
export const fontSizes = [6, 8, 10, 12, 14, 16, 20, 24, 32, 48, 64] as const;
// The default of new shapes and text elements.
export const NEW_TEXT_FIT: TextFit = "grow";

type FitItem = Pick<WhiteboardItem, "type" | "lib" | "w" | "h" | "text" | "fontSize" | "textFit" | "fitSize">;

// Whether an element has a text-fit mode: text elements and the basic
// shapes (library shapes lay out their text themselves).
export const hasTextFit = (item: Pick<WhiteboardItem, "type" | "lib">) => item.type === "text" || (item.type === "shape" && !isLibraryShape(item.lib));
// The mode as stored; anything else (older elements) is "fixed".
export const textFitOf = (item: Pick<WhiteboardItem, "textFit">): TextFit =>
  item.textFit === "grow" || item.textFit === "shrink" ? item.textFit : "fixed";
// The padding of the text box (render.tsx TextBox).
export const textPadding = (item: Pick<WhiteboardItem, "type">) => (item.type === "text" ? 2 : 10);
// The font size chosen for the element.
export const baseFontSize = (item: Pick<WhiteboardItem, "fontSize">) =>
  item.fontSize !== undefined && Number.isFinite(item.fontSize) && item.fontSize > 0 ? item.fontSize : 16;
// The font size the text is shown with: a shrunk one only in "shrink" mode
// and only when it is a valid size below the chosen one.
export function shownFontSize(item: Pick<WhiteboardItem, "fontSize" | "textFit" | "fitSize" | "type" | "lib">) {
  const base = baseFontSize(item);
  const fit = item.fitSize;
  if (!hasTextFit(item) || textFitOf(item) !== "shrink" || fit === undefined || !Number.isFinite(fit)) return base;
  return Math.max(MIN_FONT_SIZE, Math.min(base, fit));
}
export const clampFontSize = (size: number) => Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, size));

// The height (CSS pixels) the text takes at a font size in a box of the
// given content width – measured by the board (text-fit-measure.ts), a
// stand-in in the tests.
export type TextMeasure = (fontSize: number, width: number) => number;
export type FitOutcome = {
  // The element's height (only ever larger than before, in "grow").
  h: number;
  // The font size shown in "shrink", undefined when the chosen one fits.
  fitSize: number | undefined;
  // Text is still cut: "fixed", or "shrink" at the smallest size.
  overflow: boolean;
};
const SLACK = 0.5;
// What the element needs for its text in its mode; null for elements
// without a text-fit mode or without text.
export function fitText(item: FitItem, measure: TextMeasure): FitOutcome | null {
  if (!hasTextFit(item) || !item.text || !item.text.trim()) return null;
  const pad = textPadding(item);
  const width = Math.max(1, item.w - pad * 2),
    room = item.h - pad * 2;
  const size = baseFontSize(item);
  const mode = textFitOf(item);
  if (mode === "grow") {
    const need = Math.ceil(measure(size, width)) + pad * 2;
    return { h: Math.max(item.h, need), fitSize: undefined, overflow: false };
  }
  const fits = (s: number) => measure(s, width) <= room + SLACK;
  if (mode === "fixed" || fits(size)) return { h: item.h, fitSize: undefined, overflow: mode === "fixed" && !fits(size) };
  // The largest size in half pixels that fits.
  let lo = Math.ceil(MIN_FONT_SIZE * 2),
    hi = Math.ceil(size * 2) - 1,
    best = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (fits(mid / 2)) {
      best = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (best) return { h: item.h, fitSize: best / 2, overflow: false };
  return { h: item.h, fitSize: size > MIN_FONT_SIZE ? MIN_FONT_SIZE : undefined, overflow: true };
}
// The properties to store after a change of an element (only what
// differs). `keepBottom`: the top edge was dragged, so a grown element
// grows upwards.
export function fitProps(
  item: FitItem & Pick<WhiteboardItem, "y">,
  measure: TextMeasure,
  keepBottom = false,
): Partial<Pick<WhiteboardItem, "h" | "y" | "fitSize">> {
  if (!hasTextFit(item)) return {};
  const out: Partial<Pick<WhiteboardItem, "h" | "y" | "fitSize">> = {};
  const mode = textFitOf(item);
  const outcome = mode === "fixed" ? null : fitText(item, measure);
  const fitSize = mode === "shrink" ? outcome?.fitSize : undefined;
  if (fitSize !== item.fitSize) out.fitSize = fitSize;
  if (outcome && outcome.h > item.h) {
    out.h = outcome.h;
    if (keepBottom) out.y = item.y - (outcome.h - item.h);
  }
  return out;
}
