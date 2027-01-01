// The images and Mermaid diagrams of a document that open in the viewer
// (#1046): which ones, in document order, and the request that opens it.
// Small and without React, so the editor, read-only documents (shared and
// published pages too) and plain DOM node views use it; the viewer itself
// is loaded on first use (components/expand-host.tsx).
import { imageItem, imageViewOf, shouldExpandDiagram, shouldExpandImage, viewAttributesOf, type ExpandItem } from "./expand-viewer";
import { viewSize } from "./image-view";
import { wholePictureUrl } from "./small-picture-address";
import { tr } from "./locale-tag";

export const EXPAND_EVENT = "flowplan:expand";
// `from`: the element it opens from (an image, a diagram block or a button
// in it); the items are those of its document. `items` instead: exactly these.
export type ExpandRequest = { from: Element; items?: ExpandItem[]; index?: number };
export type ExpandOpen = { items: ExpandItem[]; index: number; from: Element };

export function requestExpand(request: ExpandRequest) {
  window.dispatchEvent(new CustomEvent<ExpandRequest>(EXPAND_EVENT, { detail: request }));
}

// Pictures that are not images of the document: link cards, page icons,
// avatars, previews and the pictures of other blocks.
const NOT_DOCUMENT_IMAGE = [
  "[data-mermaid]",
  "[data-drawio]",
  ".drawio-block",
  "[data-link-image]",
  ".link-card",
  "[data-link-icon]",
  ".page-image-icon",
  ".avatar",
  "[data-whiteboard]",
  "[data-plugin]",
  "[data-ink-block]",
  "[data-math]",
  ".code-block-preview",
  ".emoji",
  "[data-emoji]",
  ".expand-viewer",
].join(",");

export const documentRoot = (element: Element) => element.closest<HTMLElement>(".document-editor");

export function isDocumentImage(img: Element): img is HTMLImageElement {
  return img instanceof HTMLImageElement && !!img.getAttribute("src") && !img.closest(NOT_DOCUMENT_IMAGE) && !!documentRoot(img);
}
// What shows the image: its cropped or turned box (#804) when it has one.
const shownBox = (img: HTMLImageElement) => (img.parentElement?.classList.contains("fp-view") ? img.parentElement : img);

export function expandableImage(img: HTMLImageElement) {
  const box = shownBox(img).getBoundingClientRect();
  // The natural size of what is shown: a turned picture's sides change
  // places, a cropped one is a part of the file (#1139).
  const natural = viewSize(img.naturalWidth, img.naturalHeight, imageViewOf(img.getAttribute("src") || "", viewAttributesOf(img)).view);
  return shouldExpandImage({
    naturalWidth: natural.width,
    naturalHeight: natural.height,
    width: box.width,
    height: box.height,
    icon: img.classList.contains("emoji"),
  });
}

// The heading the element stands under, for a diagram's title.
function headingBefore(element: Element, root: Element) {
  let found = "";
  for (const heading of root.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
    if (heading.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING) found = heading.textContent?.trim() || "";
    else break;
  }
  return found;
}
const captionOf = (element: Element) => element.closest("figure")?.querySelector("figcaption")?.textContent?.trim() || "";

// The item an element stands for (an image, a diagram block or something in it).
export function itemOf(element: Element): ExpandItem | null {
  const diagram = element.closest<HTMLElement>("[data-mermaid]");
  if (diagram) {
    const picture = diagram.querySelector<HTMLImageElement>(":scope > img");
    if (!picture || !shouldExpandDiagram(diagram.dataset.diagramState)) return null;
    const root = documentRoot(diagram);
    return {
      kind: "diagram",
      url: picture.src,
      source: diagram.dataset.mermaid || "",
      title: captionOf(diagram) || (root ? headingBefore(diagram, root) : ""),
    };
  }
  const img = element instanceof HTMLImageElement ? element : element.querySelector("img");
  if (!img || !isDocumentImage(img)) return null;
  const alt = img.getAttribute("alt") || "";
  // With the view the page shows it in (#804, #1139); a cover of a gallery in
  // the document shows its small version, the viewer the picture itself.
  return imageItem({ src: wholePictureUrl(img.getAttribute("src") || ""), alt, title: captionOf(img) || alt, mime: img.dataset.mime, attrs: viewAttributesOf(img) });
}

// The document's expandable items in order, and which elements they are.
export function collectExpandItems(root: Element) {
  const items: ExpandItem[] = [];
  const elements: Element[] = [];
  for (const element of root.querySelectorAll("img, [data-mermaid]")) {
    if (documentRoot(element) !== root) continue; // A nested embed's own.
    if (element instanceof HTMLImageElement) {
      if (element.closest("[data-mermaid]") || !isDocumentImage(element) || !expandableImage(element)) continue;
    }
    const item = itemOf(element);
    if (!item) continue;
    items.push(item);
    elements.push(element);
  }
  return { items, elements };
}

// The viewer's list and position for a request.
export function resolveExpand(request: ExpandRequest): ExpandOpen | null {
  const { from } = request;
  if (request.items?.length) return { items: request.items, index: Math.min(request.index ?? 0, request.items.length - 1), from };
  const target = from.closest("[data-mermaid]") || (from instanceof HTMLImageElement ? from : from.closest(".expand-frame")?.querySelector("img")) || from;
  const own = itemOf(target);
  if (!own) return null;
  const root = documentRoot(target);
  if (root) {
    const { items, elements } = collectExpandItems(root);
    const index = elements.findIndex((element) => element === target || element.contains(target) || target.contains(element));
    if (index >= 0) return { items, index, from };
  }
  return { items: [own], index: 0, from };
}

// Read-only documents (published and shared pages, presentations, …):
// each image gets its Expand button in its top right corner, shown on
// hover or focus and always on touch screens (app/expand-viewer.css); it
// is hidden while the image is too small to gain anything. Returns the
// cleanup. Again on the same DOM changes nothing.
export function decorateExpandImages(root: HTMLElement) {
  const frames: HTMLElement[] = [];
  const update = (frame: HTMLElement) => {
    const img = frame.querySelector("img");
    const button = frame.querySelector<HTMLButtonElement>(":scope > .expand-button");
    if (img && button) button.hidden = !expandableImage(img);
  };
  const resize = typeof ResizeObserver === "function" ? new ResizeObserver((entries) => entries.forEach((entry) => update(entry.target as HTMLElement))) : null;
  for (const img of root.querySelectorAll("img")) {
    if (!isDocumentImage(img) || documentRoot(img) !== root || img.closest(".expand-frame")) continue;
    const shown = shownBox(img);
    // A cropped or turned picture's box (#804) is the frame itself; a
    // plain image is wrapped, the frame taking its alignment.
    const boxed = shown !== img;
    const frame = boxed ? shown : document.createElement("span");
    frame.classList.add("expand-frame");
    const align = img.getAttribute("data-align");
    if (align && !boxed) frame.setAttribute("data-align", align);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "expand-button";
    button.hidden = true;
    const label = tr("Bild vergrößern", "Expand image");
    button.setAttribute("aria-label", label);
    button.title = label;
    button.textContent = "⤢";
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      requestExpand({ from: button });
    });
    if (boxed) frame.append(button);
    else {
      shown.replaceWith(frame);
      frame.append(shown, button);
    }
    frames.push(frame);
    img.addEventListener("load", () => update(frame));
    if (img.complete) update(frame);
    resize?.observe(frame);
  }
  return () => {
    resize?.disconnect();
    for (const frame of frames) {
      frame.querySelector(":scope > .expand-button")?.remove();
      if (frame.classList.contains("fp-view")) frame.classList.remove("expand-frame");
      else if (frame.firstElementChild && frame.isConnected) frame.replaceWith(frame.firstElementChild);
    }
  };
}
