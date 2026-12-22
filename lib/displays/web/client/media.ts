// Pictures of the models: addresses of this instance only, in the width the
// screen needs. A few elements are kept, so that turning through the same
// items does not load and decode their pictures again and again.
const KEEP = 6;
const WIDTHS = [480, 960, 1920, 3840];
// Of a presentation or live notes: shown now, never kept on the device
// (sw.ts leaves addresses with "live" alone).
let passing = false;
export function live<T>(make: () => T): T {
  passing = true;
  try {
    return make();
  } finally {
    passing = false;
  }
}
const kept = new Map<string, HTMLImageElement>();

export function picture(address: string | null | undefined, cssWidth: number, className = "", alt = ""): HTMLImageElement | null {
  // Never another host, never another path.
  if (!address || !/^\/api\/display\/media\/[\w-]+(\?v=[\w-]*)?$/.test(address)) return null;
  const pixels = Math.min(cssWidth * (window.devicePixelRatio || 1), Math.max(1920, screen.width * (window.devicePixelRatio || 1)));
  const width = WIDTHS.filter((w) => w >= pixels * 0.9)[0] || 3840;
  const src = `${address}${address.indexOf("?") < 0 ? "?" : "&"}w=${width}${passing ? "&live=1" : ""}`;
  let image = kept.get(src);
  if (image && image.parentNode) image = undefined;
  if (!image) {
    image = new Image();
    image.decoding = "async";
    // A picture that is gone leaves its place empty, no broken symbol.
    image.onerror = () => {
      image!.classList.add("gone");
      kept.delete(src);
    };
    image.src = src;
  }
  kept.delete(src);
  kept.set(src, image);
  for (const [old, element] of Array.from(kept)) {
    if (kept.size <= KEEP) break;
    if (!element.parentNode) kept.delete(old);
  }
  image.className = className;
  image.alt = alt;
  image.style.width = image.style.height = "";
  return image;
}
export const forgetPictures = () => kept.clear();
