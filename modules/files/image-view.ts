// Cropped, turned and mirrored pictures (#804): the original file stays as
// it is; how it is shown is a setting – on an image block its attributes
// (crop, rotate, flip; data-crop, data-rotate, data-flip in HTML), on a
// cover the address's fragment ("/api/files/<id>#crop=…&rotate=90"). The
// picture is first turned (clockwise) and mirrored, then cut: the crop
// rectangle is relative (0–1) to the turned picture as it shows upright
// (EXIF orientation applied). Pure, no DOM: the editor, the read-only views
// (CSS custom properties), the crop dialog and the exports (sharp,
// modules/files/image-view-render.ts) share it.

import { z } from "zod";

type ImageAttributes = { crop?: unknown; rotate?: unknown; flip?: unknown };
const attributeText = z.string().catch("");
export type Rotation = 0 | 90 | 180 | 270;
export type CropRect = { x: number; y: number; w: number; h: number };
export type ImageView = { crop: CropRect | null; rotate: Rotation; flipH: boolean; flipV: boolean };
export const PLAIN_VIEW: ImageView = { crop: null, rotate: 0, flipH: false, flipV: false };
// The smallest crop, as a share of the picture's side.
export const MIN_CROP = 0.02;

const round = (n: number) => Math.round(n * 10000) / 10000;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

// A crop rectangle from "x,y,w,h" (or its parts), null when it is none or
// the whole picture.
export function parseCrop(value: ImageAttributes["crop"]): CropRect | null {
  if (value == null) return null;
  const parts = attributeText.parse(value).split(",");
  if (parts.length !== 4 || parts.some((part) => !/^\s*(0|1|0?\.\d+|1\.0*)\s*$/.test(part))) return null;
  const [x, y, w, h] = parts.map(Number);
  return normalCrop({ x, y, w, h });
}
// Within the picture, at least MIN_CROP big; null for (about) the whole.
export function normalCrop(rect: CropRect | null): CropRect | null {
  if (!rect || ![rect.x, rect.y, rect.w, rect.h].every(Number.isFinite)) return null;
  const x = clamp(round(rect.x), 0, 1 - MIN_CROP),
    y = clamp(round(rect.y), 0, 1 - MIN_CROP);
  const w = clamp(round(rect.w), MIN_CROP, round(1 - x)),
    h = clamp(round(rect.h), MIN_CROP, round(1 - y));
  if (x < 0.0005 && y < 0.0005 && w > 0.9995 && h > 0.9995) return null;
  return { x, y, w, h };
}
export const cropAttribute = (rect: CropRect | null): string | null => {
  const crop = normalCrop(rect);
  return crop ? `${crop.x},${crop.y},${crop.w},${crop.h}` : null;
};
// "90", "180" or "270" (also as numbers); anything else is no turn.
export const parseRotation = (value: ImageAttributes["rotate"]): Rotation => {
  const n = Number(value);
  return n === 90 || n === 180 || n === 270 ? n : 0;
};
// "h", "v" or "hv".
export const parseFlip = (text: ImageAttributes["flip"]) => {
  return { flipH: text === "h" || text === "hv", flipV: text === "v" || text === "hv" };
};
const flipName = (view: ImageView) => (view.flipH ? (view.flipV ? "hv" : "h") : view.flipV ? "v" : null);

// The view of an image node's attributes, and back.
export function viewOf(attrs: ImageAttributes | null | undefined): ImageView {
  if (!attrs) return PLAIN_VIEW;
  return { crop: parseCrop(attrs.crop), rotate: parseRotation(attrs.rotate), ...parseFlip(attrs.flip) };
}
type ViewAttrs = { crop: string | null; rotate: Rotation | null; flip: string | null };
export function viewAttrs(view: ImageView): ViewAttrs {
  return { crop: cropAttribute(view.crop), rotate: view.rotate || null, flip: flipName(view) };
}
export const isPlainView = (view: ImageView) => !view.crop && !view.rotate && !view.flipH && !view.flipV;
export const sameView = (a: ImageView, b: ImageView) =>
  cropAttribute(a.crop) === cropAttribute(b.crop) && a.rotate === b.rotate && a.flipH === b.flipH && a.flipV === b.flipV;

// Turned by 90° (1: clockwise, -1: counter-clockwise): the crop turns with
// the picture, a single mirroring changes its axis.
export function rotateView(view: ImageView, direction: 1 | -1): ImageView {
  const rotate = parseRotation((((view.rotate + direction * 90) % 360) + 360) % 360);
  const c = view.crop;
  const crop = c ? (direction === 1 ? { x: 1 - c.y - c.h, y: c.x, w: c.h, h: c.w } : { x: c.y, y: 1 - c.x - c.w, w: c.h, h: c.w }) : null;
  const swap = view.flipH !== view.flipV;
  return { crop: normalCrop(crop), rotate, flipH: swap ? !view.flipH : view.flipH, flipV: swap ? !view.flipV : view.flipV };
}
// Mirrored as shown (horizontally: left and right change places).
export function flipView(view: ImageView, axis: "h" | "v"): ImageView {
  const c = view.crop;
  const crop = c ? (axis === "h" ? { ...c, x: 1 - c.x - c.w } : { ...c, y: 1 - c.y - c.h }) : null;
  return axis === "h" ? { ...view, crop: normalCrop(crop), flipH: !view.flipH } : { ...view, crop: normalCrop(crop), flipV: !view.flipV };
}

// The size of the turned picture (natural size in, EXIF applied).
export const orientedSize = (width: number, height: number, rotate: Rotation) =>
  rotate === 90 || rotate === 270 ? { width: height, height: width } : { width, height };
// The size of what is shown, in the picture's pixels.
export function viewSize(width: number, height: number, view: ImageView) {
  const o = orientedSize(width, height, view.rotate);
  const c = view.crop || { x: 0, y: 0, w: 1, h: 1 };
  return { width: o.width * c.w, height: o.height * c.h };
}
export function viewAspect(width: number, height: number, view: ImageView) {
  const size = viewSize(width, height, view);
  return size.height > 0 ? size.width / size.height : 1;
}
// The turned picture's aspect from the shown one (when only the box's size
// is known, e.g. from the stored width and height).
export function orientedAspectOf(shownAspect: number, view: ImageView) {
  const c = view.crop || { x: 0, y: 0, w: 1, h: 1 };
  return (shownAspect * c.h) / c.w;
}

// Where the <img> goes inside a box that shows the view (the box has the
// shown aspect, overflow hidden): its centre (x, y) and size (w, h) as
// shares of the box, then turned and mirrored about its centre. `oriented`
// is the turned picture's aspect (width / height).
export type ViewPlacement = { x: number; y: number; w: number; h: number; rotate: Rotation; sx: 1 | -1; sy: 1 | -1 };
export function viewPlacement(view: ImageView, oriented: number): ViewPlacement {
  const c = view.crop || { x: 0, y: 0, w: 1, h: 1 };
  const box = (c.w * oriented) / c.h;
  const turned = view.rotate === 90 || view.rotate === 270;
  return {
    x: round((0.5 - c.x) / c.w),
    y: round((0.5 - c.y) / c.h),
    // Turned by a quarter, the image's width lies along the box's height.
    w: round(turned ? 1 / (c.h * box) : 1 / c.w),
    h: round(turned ? box / c.w : 1 / c.h),
    rotate: view.rotate,
    sx: view.flipH ? -1 : 1,
    sy: view.flipV ? -1 : 1,
  };
}

// The view in an address: "crop=x,y,w,h&rotate=90&flip=h" ("" for none).
export function viewQuery(view: ImageView) {
  const attrs = viewAttrs(view);
  const parts: string[] = [];
  if (attrs.crop) parts.push(`crop=${attrs.crop}`);
  if (attrs.rotate) parts.push(`rotate=${attrs.rotate}`);
  if (attrs.flip) parts.push(`flip=${attrs.flip}`);
  return parts.join("&");
}
export function viewFromParams(params: URLSearchParams): ImageView {
  return { crop: parseCrop(params.get("crop")), rotate: parseRotation(params.get("rotate")), ...parseFlip(params.get("flip")) };
}
const VIEW_KEYS = /^(crop|rotate|flip)=/;
// An address and the view it carries in its query or fragment (only these
// keys); `src` without them.
export function splitViewSource(raw: string) {
  const match = /^([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/.exec(raw);
  if (!match) return { src: raw, view: PLAIN_VIEW };
  const [, path, query, fragment] = match;
  for (const part of [fragment, query]) {
    if (part && part.split("&").every((pair) => VIEW_KEYS.test(pair))) {
      const view = viewFromParams(new URLSearchParams(part));
      const rest = part === fragment ? (query !== undefined ? `${path}?${query}` : path) : fragment !== undefined ? `${path}#${fragment}` : path;
      return { src: rest, view };
    }
  }
  return { src: raw, view: PLAIN_VIEW };
}
// The address with the view: "?" for the server to draw it (exports),
// "#" as a cover keeps it (the browser loads the original).
export function viewSource(src: string, view: ImageView, separator: "?" | "#") {
  const query = viewQuery(view);
  const base = splitViewSource(src).src;
  return query ? `${base}${separator}${query}` : base;
}

// An image block's address for the exports: an uploaded picture with a
// view as "/api/files/<id>?crop=…", which the server draws (modules/import-export/export-
// content.ts, modules/files/file-response.ts); other pictures as they are.
export function exportImageSource(attrs: ImageAttributes & { src?: unknown }) {
  const src = String(attrs.src || "");
  const view = viewOf(attrs);
  return !isPlainView(view) && /^\/api\/files\/[0-9a-f-]{36}$/i.test(src) ? viewSource(src, view, "?") : src;
}

// The crop in pixels of the turned picture, for drawing it (sharp, canvas).
export function pixelCrop(view: ImageView, width: number, height: number) {
  const o = orientedSize(width, height, view.rotate);
  const c = view.crop || { x: 0, y: 0, w: 1, h: 1 };
  const left = clamp(Math.round(c.x * o.width), 0, o.width - 1),
    top = clamp(Math.round(c.y * o.height), 0, o.height - 1);
  return {
    left,
    top,
    width: clamp(Math.round(c.w * o.width), 1, o.width - left),
    height: clamp(Math.round(c.h * o.height), 1, o.height - top),
  };
}

// ---- The crop dialog: handles, keys and ratios ----
export type CropHandle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
export const FULL_CROP: CropRect = { x: 0, y: 0, w: 1, h: 1 };
// A fixed ratio (shown width / height) is a relative ratio of the turned
// picture: h = w · oriented / ratio.
// The crop with a handle moved by (dx, dy) (shares of the picture): the
// opposite side stays, a fixed ratio is kept, never outside the picture.
export function resizeCrop(rect: CropRect, handle: CropHandle, dx: number, dy: number, ratio: number | null, oriented: number): CropRect {
  const left = handle.includes("w"),
    right = handle.includes("e"),
    top = handle.includes("n"),
    bottom = handle.includes("s");
  const k = ratio ? oriented / ratio : 0; // h = w · k
  let w = right ? rect.w + dx : left ? rect.w - dx : rect.w;
  let h = bottom ? rect.h + dy : top ? rect.h - dy : rect.h;
  if (ratio) {
    if ((left || right) && (top || bottom)) {
      if (Math.abs(w / rect.w - 1) >= Math.abs(h / rect.h - 1)) h = w * k;
      else w = h / k;
    } else if (left || right) h = w * k;
    else w = h / k;
  }
  const cx = rect.x + rect.w / 2,
    cy = rect.y + rect.h / 2;
  // Room from the side that stays (both ways from the middle when a side
  // is not dragged but follows the ratio).
  const roomW = left ? rect.x + rect.w : right ? 1 - rect.x : 2 * Math.min(cx, 1 - cx);
  const roomH = top ? rect.y + rect.h : bottom ? 1 - rect.y : 2 * Math.min(cy, 1 - cy);
  if (ratio) {
    const most = Math.min(roomW, roomH / k);
    const least = Math.min(most, Math.max(MIN_CROP, MIN_CROP / k));
    w = clamp(w, least, most);
    h = w * k;
  } else {
    w = clamp(w, Math.min(MIN_CROP, roomW), roomW);
    h = clamp(h, Math.min(MIN_CROP, roomH), roomH);
  }
  if (!ratio && !left && !right) w = rect.w;
  if (!ratio && !top && !bottom) h = rect.h;
  const x = left ? rect.x + rect.w - w : right ? rect.x : cx - w / 2;
  const y = top ? rect.y + rect.h - h : bottom ? rect.y : cy - h / 2;
  return { x: clamp(x, 0, 1 - w), y: clamp(y, 0, 1 - h), w, h };
}
// The whole crop moved, within the picture.
export const moveCrop = (rect: CropRect, dx: number, dy: number): CropRect => ({
  ...rect,
  x: clamp(rect.x + dx, 0, 1 - rect.w),
  y: clamp(rect.y + dy, 0, 1 - rect.h),
});
// A fixed ratio chosen: the largest crop of it around the current one's middle.
export function ratioCrop(rect: CropRect, ratio: number, oriented: number): CropRect {
  const k = oriented / ratio;
  let w = 1,
    h = k;
  if (h > 1) {
    h = 1;
    w = 1 / k;
  }
  const cx = rect.x + rect.w / 2,
    cy = rect.y + rect.h / 2;
  return { x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - h / 2, 0, 1 - h), w, h };
}
