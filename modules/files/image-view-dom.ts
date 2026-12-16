// A cropped or turned picture in the browser (#804, modules/shared/image-view.ts): a
// box (.fp-view) with the shown aspect and overflow hidden; the <img>
// inside is placed, turned and mirrored through CSS custom properties set
// from script (no style attribute in the stored HTML; app/globals.css).
import { isPlainView, orientedAspectOf, orientedSize, viewOf, viewPlacement, type ImageView } from "@/modules/shared/image-view";

const PROPS = ["--fp-view-x", "--fp-view-y", "--fp-view-w", "--fp-view-h", "--fp-view-rotate", "--fp-view-sx", "--fp-view-sy"];

// The turned picture's aspect: from the image once it has loaded, else from
// the stored size of the box (width / height), else square.
function orientedAspect(img: HTMLImageElement, view: ImageView, width?: number, height?: number) {
  if (img.naturalWidth > 0 && img.naturalHeight > 0) {
    const o = orientedSize(img.naturalWidth, img.naturalHeight, view.rotate);
    return o.width / o.height;
  }
  if (width && height) return orientedAspectOf(width / height, view);
  return 1;
}
// Places the image in its box; again once the picture has loaded (its own
// aspect is the exact one). Returns the cleanup.
export function showView(box: HTMLElement, img: HTMLImageElement, view: ImageView, size: { width?: number; height?: number } = {}): () => void {
  const place = () => {
    const oriented = orientedAspect(img, view, size.width, size.height);
    const p = viewPlacement(view, oriented);
    const c = view.crop || { w: 1, h: 1 };
    box.classList.add("fp-view");
    img.classList.add("fp-view-img");
    box.style.setProperty("--fp-view-aspect", String((c.w * oriented) / c.h));
    // Without a stored width: as wide as the cut picture is (capped by the line).
    if (!size.width && img.naturalWidth > 0) box.style.setProperty("--fp-view-width", `${Math.round(cutWidth(img, view))}px`);
    const values = [p.x, p.y, p.w, p.h, `${p.rotate}deg`, p.sx, p.sy];
    PROPS.forEach((name, i) => img.style.setProperty(name, String(values[i])));
  };
  place();
  img.addEventListener("load", place);
  return () => {
    img.removeEventListener("load", place);
    box.classList.remove("fp-view");
    img.classList.remove("fp-view-img");
    box.style.removeProperty("--fp-view-aspect");
    box.style.removeProperty("--fp-view-width");
    for (const name of PROPS) img.style.removeProperty(name);
  };
}
function cutWidth(img: HTMLImageElement, view: ImageView) {
  const o = orientedSize(img.naturalWidth, img.naturalHeight, view.rotate);
  return o.width * (view.crop?.w ?? 1);
}

const number = (value: string | null) => (value && /^\d+(\.\d+)?$/.test(value) ? Number(value) : undefined);
// Stored HTML read outside the editor (modules/documents/document-html.ts): every image
// with a view gets its box. Again on the same DOM changes nothing.
export function showImageViews(root: HTMLElement) {
  for (const img of root.querySelectorAll<HTMLImageElement>("img[data-crop], img[data-rotate], img[data-flip]")) {
    if (img.parentElement?.classList.contains("fp-view")) continue;
    const view = viewOf({ crop: img.getAttribute("data-crop"), rotate: img.getAttribute("data-rotate"), flip: img.getAttribute("data-flip") });
    if (isPlainView(view)) continue;
    const box = img.ownerDocument.createElement("span");
    const align = img.getAttribute("data-align");
    if (align) box.setAttribute("data-align", align);
    img.replaceWith(box);
    box.append(img);
    const width = number(img.getAttribute("width")),
      height = number(img.getAttribute("height"));
    if (width) box.style.setProperty("--fp-view-width", `${width}px`);
    showView(box, img, view, { width, height });
  }
}
