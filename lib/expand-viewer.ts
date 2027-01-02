// The viewer of images and diagrams in documents (#1046,
// components/expand-viewer.tsx): which items get an "Expand" control, and
// the zoom and pan arithmetic. Pure, so it is tested without a browser
// (tests/expand-viewer-1046.test.ts, tests/expand-viewer-view-1139.test.ts).
import { attachmentView } from "./mail-app/attachment-view";
import { PLAIN_VIEW, isPlainView, orientedSize, splitViewSource, viewOf, viewPlacement, viewSize, type ImageView, type ViewPlacement } from "./image-view";

export type Size = { width: number; height: number };
export type Point = { x: number; y: number };
// The content's shown size is its natural size times `scale`; x and y are
// its top left corner in the stage.
export type View = { scale: number; x: number; y: number };

// What the viewer shows: an image (its own file, at full resolution) or a
// rendered diagram (a vector picture; Mermaid's source for "Copy source").
// An image's `view` (#804: cropped, turned, mirrored) is shown as in the
// page (#1139); `src` is the original file, which "Open original" and
// "Download" keep.
export type ExpandItem =
  | { kind: "image"; src: string; alt: string; title: string; view?: ImageView; mime?: string }
  | { kind: "diagram"; url: string; title: string; source?: string; exportUrl?: () => Promise<string> };

export const MIN_SCALE = 0.05;
export const MAX_SCALE = 8;
export const ZOOM_STEP = 1.25;
// A diagram is a vector picture: fitted, it may grow up to this much.
export const DIAGRAM_FIT_MAX = 4;
// Images shown at natural size and smaller than this gain nothing (#1046).
export const SMALL_IMAGE = 200;
// Icons and emoji: at most this big in both directions.
export const ICON_SIZE = 48;

export const clampScale = (scale: number) => (Number.isFinite(scale) ? Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale)) : 1);

// The largest scale at which `content` fits into `box`, at most `max`
// (images 1: never stretched past their natural size unless zoomed in).
export function fitScale(content: Size, box: Size, max = 1) {
  if (!(content.width > 0 && content.height > 0 && box.width > 0 && box.height > 0)) return 1;
  return clampScale(Math.min(box.width / content.width, box.height / content.height, max));
}

// `content` at `scale`, centred in `box`.
export function centred(content: Size, box: Size, scale: number): View {
  return { scale, x: (box.width - content.width * scale) / 2, y: (box.height - content.height * scale) / 2 };
}
export const fitView = (content: Size, box: Size, max = 1) => centred(content, box, fitScale(content, box, max));
export const actualView = (content: Size, box: Size) => centred(content, box, 1);

// Keeps the content in reach: an axis on which it is smaller than the stage
// is centred, on the other one no empty strip opens beside it.
export function clampPan(view: View, content: Size, box: Size): View {
  const axis = (pos: number, size: number, room: number) => {
    if (size <= room) return (room - size) / 2;
    return Math.min(0, Math.max(room - size, pos));
  };
  return {
    scale: view.scale,
    x: axis(view.x, content.width * view.scale, box.width),
    y: axis(view.y, content.height * view.scale, box.height),
  };
}

// Zoomed to `scale` around `point` (in stage coordinates): the spot under it stays.
export function zoomAt(view: View, scale: number, point: Point): View {
  const next = clampScale(scale);
  const ratio = next / view.scale;
  return { scale: next, x: point.x - (point.x - view.x) * ratio, y: point.y - (point.y - view.y) * ratio };
}
// One step of the buttons and keys (+/−).
export const stepScale = (scale: number, direction: 1 | -1) => clampScale(scale * ZOOM_STEP ** direction);
// Ctrl/⌘ + wheel and trackpad pinch (which comes as a wheel with ctrlKey).
export const wheelScale = (scale: number, deltaY: number) => clampScale(scale * Math.exp(-Math.max(-100, Math.min(100, deltaY)) * 0.01));
// Two fingers: the view at the start scaled by how far apart they are now,
// the spot between them following their midpoint.
export function pinchView(start: View, startDistance: number, distance: number, startMid: Point, mid: Point): View {
  if (!(startDistance > 0)) return start;
  const zoomed = zoomAt(start, start.scale * (distance / startDistance), startMid);
  return { ...zoomed, x: zoomed.x + mid.x - startMid.x, y: zoomed.y + mid.y - startMid.y };
}
// Whether the content is bigger than the stage (then the arrow keys pan).
export const overflows = (view: View, content: Size, box: Size) =>
  content.width * view.scale > box.width + 1 || content.height * view.scale > box.height + 1;
export const percent = (scale: number) => `${Math.round(scale * 100)} %`;

// Previous and next: within the list, no wrap-around (the counter says where one is).
export const stepIndex = (index: number, delta: number, count: number) => Math.min(Math.max(0, count - 1), Math.max(0, index + delta));

// Whether an image gets the Expand control: loaded, not an icon or emoji,
// and not already shown at natural size while being small.
export function shouldExpandImage(image: { naturalWidth: number; naturalHeight: number; width: number; height: number; icon?: boolean }) {
  const { naturalWidth: nw, naturalHeight: nh, width, height } = image;
  if (image.icon || !(nw > 0 && nh > 0)) return false;
  if (Math.max(nw, nh) <= ICON_SIZE) return false;
  const atNaturalSize = width >= nw - 1 && height >= nh - 1;
  return !(atNaturalSize && Math.max(nw, nh) < SMALL_IMAGE);
}
// Diagrams: only drawn ones (not while rendering, not after an error).
export const shouldExpandDiagram = (state: string | undefined) => state === "ready";

// The size a diagram's SVG is drawn at: Mermaid writes width="100%" with
// a max-width and a viewBox, which an <img> cannot tell (it would be 300 × 150).
export function svgSize(svg: string): Size | null {
  const tag = /<svg\b[^>]*>/i.exec(svg)?.[0];
  if (!tag) return null;
  const attr = (name: string) => new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, "i").exec(tag)?.[1] ?? "";
  const box = attr("viewBox")
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  const vb = box.length === 4 && box[2] > 0 && box[3] > 0 ? { width: box[2], height: box[3] } : null;
  const px = (value: string) => (/^\d+(\.\d+)?(px)?$/.test(value.trim()) ? Number.parseFloat(value) : 0);
  const width = px(attr("width")),
    height = px(attr("height"));
  if (width && height) return { width, height };
  const maxWidth = Number.parseFloat(/max-width:\s*([\d.]+)px/i.exec(attr("style"))?.[1] || "");
  if (vb && maxWidth > 0) return { width: maxWidth, height: (maxWidth * vb.height) / vb.width };
  if (vb && width) return { width, height: (width * vb.height) / vb.width };
  return vb;
}
// The SVG text of a data: URL as lib/mermaid-render.ts makes it.
export function svgOfDataUrl(url: string) {
  const match = /^data:image\/svg\+xml(?:;charset=[\w-]+)?(;base64)?,(.*)$/s.exec(url);
  if (!match) return "";
  try {
    return match[1] ? atob(match[2]) : decodeURIComponent(match[2]);
  } catch {
    return "";
  }
}

// ---- Cropped, turned and mirrored images (#804, #1139) ----
// The page shows an image block's view (its crop, rotate and flip
// attributes, data-crop/-rotate/-flip in HTML) or a cover's (the address's
// fragment, "#crop=…&rotate=90"); the viewer shows the same. The browser
// loads the original either way.

// An image's view: from its attributes, else from the fragment of its
// address. A view in the query ("?crop=…") is drawn by the server already
// (lib/file-response.ts) and stays part of the address.
export function imageViewOf(src: string, attrs?: { crop?: unknown; rotate?: unknown; flip?: unknown } | null): { src: string; view: ImageView } {
  const own = viewOf(attrs);
  const hash = src.indexOf("#");
  const split = hash >= 0 ? splitViewSource(src) : null;
  // Only the fragment: splitViewSource took it off when it was the view.
  const fragment = split && split.src === src.slice(0, hash) ? split : null;
  if (!isPlainView(own)) return { src: fragment ? fragment.src : src, view: own };
  return fragment ? { src: fragment.src, view: fragment.view } : { src, view: PLAIN_VIEW };
}
// The viewer's item for an image (its view taken from `attrs` or `src`).
// `mime`: the type of a file that only this browser has (a blob: address).
export function imageItem(image: { src: string; alt: string; title?: string; mime?: string; attrs?: { crop?: unknown; rotate?: unknown; flip?: unknown } | null }): ExpandItem {
  const { src, view } = imageViewOf(image.src, image.attrs);
  const item = { kind: "image" as const, src, alt: image.alt, title: image.title ?? image.alt, ...(image.mime ? { mime: image.mime } : {}) };
  return isPlainView(view) ? item : { ...item, view };
}
// What the viewer is called while it shows the item.
export const itemTitle = (item: ExpandItem | undefined, t: (de: string, en: string) => string) =>
  item?.title || (item?.kind === "image" ? item.alt : "") || (item?.kind === "diagram" ? t("Diagramm", "Diagram") : t("Bild", "Image"));
// "Open original" shows the file as a page of its own. One decrypted in this
// browser has the app's origin there, so only a raster picture may: never an
// SVG, nor a file of unknown type. Files of the server come with its headers.
export const opensOriginal = (item: { src: string; mime?: string }) => !/^blob:/i.test(item.src) || attachmentView({ mimeType: item.mime })?.kind === "image";
// The view of an <img> as the page stores it (data-crop, data-rotate, data-flip).
export const viewAttributesOf = (img: Pick<Element, "getAttribute">) => ({
  crop: img.getAttribute("data-crop"),
  rotate: img.getAttribute("data-rotate"),
  flip: img.getAttribute("data-flip"),
});

// What the viewer zooms, pans and fits: the picture as the page shows it
// (turned by 90° or 270° its width and height change places; a crop is a
// part of it), in the file's pixels; and where the file's picture lies in
// that box (the same placement as in the page, lib/image-view-dom.ts).
export function viewedContent(natural: Size, view: ImageView = PLAIN_VIEW): { size: Size; placement: ViewPlacement } {
  const size = viewSize(natural.width, natural.height, view);
  const oriented = orientedSize(natural.width, natural.height, view.rotate);
  const aspect = oriented.width > 0 && oriented.height > 0 ? oriented.width / oriented.height : 1;
  return { size, placement: viewPlacement(view, aspect) };
}
