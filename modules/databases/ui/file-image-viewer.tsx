"use client";
// Images of a Files property (#928): a click on the link to an uploaded
// image (in the table's cell editor, the record panel, a record page, a
// shared record) opens the in-app viewer (modules/editor-kit/ui/image-viewer.tsx),
// which closes with Escape, its close button or a click beside it. The link
// itself opened a tab before; in the desktop app that replaced the main
// window with the bare image and there was no way back. Shift-, ⌘/Ctrl- and
// middle clicks still open the file as before. Mounted once in the root
// layout, like the PDF viewer's host (modules/pdf/ui/pdf-viewer.tsx).
import { useState } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import dynamic from "@/modules/ui/ui/lazy-view";
// The viewer loads with the first image that opens: every page carries this
// host (app/layout.tsx), the sign-in page included.
const ImageViewer = dynamic(() => import("@/modules/editor-kit/ui/image-viewer").then((m) => ({ default: m.ImageViewer })), { ssr: false });

// Marks a link of a Files value that is an image the viewer can show.
export const FILE_IMAGE_ATTRIBUTE = "data-file-image";
// Uploaded files of this instance, also through a share.
const OWN_FILE = /^\/api\/(files\/[\w-]+|share\/[\w-]+\/files\/[\w-]+)$/;
// What /api/files serves as a picture (modules/files/file-response.ts); other image
// types (HEIC, SVG, …) come as a download and keep doing so.
const VIEWABLE_MIME = /^image\/(png|jpeg|gif|webp|avif)$/i;
const VIEWABLE_NAME = /\.(png|jpe?g|gif|webp|avif)$/i;
export const isViewableImage = (mime: string | undefined) => !!mime && VIEWABLE_MIME.test(mime);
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
  const name = link.textContent?.trim() || "";
  if (!link.hasAttribute(FILE_IMAGE_ATTRIBUTE) && !VIEWABLE_NAME.test(name)) return null;
  return { src: href, alt: name, link };
}

export function FileImageHost() {
  const [image, setImage] = useState<{ src: string; alt: string; link: Element } | null>(null);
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
  }, []);
  const close = () => setImage(null);
  // Each image a viewer of its own (the place it renders in is chosen once).
  return image ? <ImageViewer key={image.src} image={image} onClose={close} from={image.link} /> : null;
}
