import { z } from "zod";
// The markers of Files images that the viewer opens
// (modules/databases/ui/file-image-viewer.tsx, #928), outside the client module so
// server-rendered pages (the published table, #1311) can use them too.
import { VERSION_QUERY } from "@/modules/shared/file-address";

// Marks a link of a Files value that is an image the viewer can show.
export const FILE_IMAGE_ATTRIBUTE = "data-file-image";
// On the element around a cell's image thumbnails (#1311): all of the
// cell's images as JSON ([{ src, alt }]), so the viewer pages through them,
// those behind "+N" included.
export const FILE_IMAGES_ATTRIBUTE = "data-file-images";
// Uploaded files of this instance, also through a share.
export const OWN_FILE = new RegExp(String.raw`^/api/(files/[\w-]+${VERSION_QUERY}|share/[\w-]+/files/[\w-]+)$`);

// What /api/files serves as a picture (modules/files/file-response.ts); other image
// types (HEIC, SVG, …) come as a download and keep doing so.
const VIEWABLE_MIME = /^image\/(png|jpeg|gif|webp|avif)$/i;
export const isViewableImage = (mime: string | undefined) => !!mime && VIEWABLE_MIME.test(mime);

const imageEntry = z.object({ src: z.string().regex(OWN_FILE), alt: z.string().catch("") });
export type FileImage = z.infer<typeof imageEntry>;
// The images of the group a link of `src` belongs to and its place in them,
// from the group's attribute; null when it is missing, broken, or does not
// hold that image. Only uploaded files of this instance count.
export function fileImageGroup(json: string | null | undefined, src: string): { items: FileImage[]; index: number } | null {
  if (!json) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  const items = parsed.flatMap((entry) => {
    const result = imageEntry.safeParse(entry);
    return result.success ? [result.data] : [];
  });
  const index = items.findIndex((x) => x.src === src);
  return index < 0 ? null : { items, index };
}
