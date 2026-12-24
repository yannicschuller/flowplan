"use client";
// Images of a Files property (#928): a click on the link to an uploaded
// image (in the table's cell editor, the record panel, a record page, a
// shared record) opens the in-app viewer (modules/editor-kit/ui/image-viewer.tsx),
// which closes with Escape, its close button or a click beside it. The link
// itself opened a tab before; in the desktop app that replaced the main
// window with the bare image and there was no way back. Shift-, ⌘/Ctrl- and
// middle clicks still open the file as before. Mounted once in the root
// layout, like the PDF viewer's host (modules/pdf/ui/pdf-viewer.tsx).
// The thumbnails of a Files cell (#1311, modules/files/ui/file-thumbnails.tsx)
// open the viewer with all of the cell's images, to page through.
import { useSubscription } from "@/modules/ui/ui/effects";
import dynamic from "@/modules/ui/ui/lazy-view";
import { useViewerEntry } from "@/modules/ui/ui/use-viewer-entry";
import { FILE_IMAGE_ATTRIBUTE, FILE_IMAGES_ATTRIBUTE, OWN_FILE, fileImageGroup, isViewableImage, type FileImage } from "@/modules/files/file-image-group";
// The viewer loads with the first image that opens: every page carries this
// host (app/layout.tsx), the sign-in page included.
const ImagesViewer = dynamic(() => import("@/modules/editor-kit/ui/image-viewer").then((m) => ({ default: m.ImagesViewer })), { ssr: false });

export { FILE_IMAGE_ATTRIBUTE, isViewableImage };
// Images by name (shared records are rendered without their types).
const VIEWABLE_NAME = /\.(png|jpe?g|gif|webp|avif)$/i;
// The props for a link of a Files value: the marker when it is an image.
export const fileImageProps = (mime: string | undefined) => (isViewableImage(mime) ? { [FILE_IMAGE_ATTRIBUTE]: "" } : {});

// The image a click on `target` opens, or null when it is not a plain click
// on the link to an uploaded image.
export function fileImageAt(event: Pick<MouseEvent, "target" | "button" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "defaultPrevented">) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const link = event.target && globalThis.Element && event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
  if (!link || link.hasAttribute("download") || link.closest("[contenteditable=true]")) return null;
  const href = link.getAttribute("href") || "";
  if (!OWN_FILE.test(href)) return null;
  // A thumbnail (#1311) has no text, its name is its label.
  const name = link.getAttribute("aria-label")?.trim() || link.textContent?.trim() || "";
  if (!link.hasAttribute(FILE_IMAGE_ATTRIBUTE) && !VIEWABLE_NAME.test(name)) return null;
  const group = fileImageGroup(link.closest(`[${FILE_IMAGES_ATTRIBUTE}]`)?.getAttribute(FILE_IMAGES_ATTRIBUTE), href);
  return { src: href, alt: name, link, items: group?.items ?? [{ src: href, alt: name }], index: group?.index ?? 0 };
}

export function FileImageHost() {
  const [image, setImage] = useViewerEntry<{ src: string; link: Element; items: FileImage[]; index: number }>();
  useSubscription(() => {
    // Before the link's own handling, which would open a tab (or, in the
    // desktop app, navigate away).
    const click = (event: MouseEvent) => {
      const found = fileImageAt(event);
      if (!found) return;
      event.preventDefault();
      setImage(found);
    };
    document.addEventListener("click", click, true);
    return () => document.removeEventListener("click", click, true);
  }, [setImage]);
  const close = () => setImage(null);
  // Each image a viewer of its own (the place it renders in is chosen once).
  return image ? <ImagesViewer key={image.src} images={image.items} index={image.index} onClose={close} from={image.link} /> : null;
}
