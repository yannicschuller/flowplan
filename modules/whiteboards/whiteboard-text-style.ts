// The typeface of an element's text and the cover picture of a sticky
// note (#1084). Free of React and the DOM: the board, the text measure,
// the exports and the server read the same rules.
//
// `font` on a sticky note, text or shape: one of Flowplan's own faces, the
// same as text on notebook pages (modules/shared/ink/fonts.ts); absent: the board's
// font as before. `src` on a sticky note: a picture across its top, stored
// like an image element's (a file of the board or an https address), so
// files, shares, archives and duplicates treat it the same. Older clients
// ignore both and draw the note as before.
import { isOneOf } from "@/modules/shared/is-one-of";
import { inkFontFamily, type InkFont } from "@/modules/shared/ink/fonts";
import { safeImageSource, type WhiteboardItem } from "./whiteboard-model";

export const BOARD_FONTS = ["serif", "mono", "patrick"] as const satisfies readonly InkFont[];
export type BoardFont = (typeof BOARD_FONTS)[number];
export const FONT_TYPES = ["sticky", "text", "shape"];

export const boardFont = (item: Pick<WhiteboardItem, "type" | "font">): BoardFont | null =>
  FONT_TYPES.includes(item.type) && isOneOf(BOARD_FONTS, item.font) ? item.font : null;
// The class of the text box (app/whiteboard-board.css .wb-font-*).
export const boardFontClass = (item: Pick<WhiteboardItem, "type" | "font">) => {
  const font = boardFont(item);
  return font ? ` wb-font-${font}` : "";
};
// The CSS font-family for the SVG export (null: the board's own).
export const boardFontFamily = (item: Pick<WhiteboardItem, "type" | "font">) => {
  const font = boardFont(item);
  return font ? inkFontFamily(font) : null;
};

// A sticky note's cover picture, when it has a usable one.
export const stickyCover = (item: Pick<WhiteboardItem, "type" | "src">) =>
  item.type === "sticky" && safeImageSource(item.src) ? item.src! : null;
// The height of the cover across the top: at most half the note, in the
// proportions of a wide picture (16:9) – the text flows below it.
export function coverHeight(item: Pick<WhiteboardItem, "type" | "src" | "w" | "h">) {
  if (!stickyCover(item)) return 0;
  return Math.max(0, Math.round(Math.min(item.h * 0.5, item.w * 0.5625)));
}
// The box of a note's text, below its cover (the text editor too).
export function textArea<T extends Pick<WhiteboardItem, "type" | "src" | "x" | "y" | "w" | "h">>(item: T) {
  const top = coverHeight(item);
  return { x: item.x, y: item.y + top, w: item.w, h: Math.max(1, item.h - top), top };
}
