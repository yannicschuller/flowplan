import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { renderShareImage, shareImageResponse, SHARE_IMAGE_SIZE } from "@/lib/share-image";

// The preview image for links to the app (sign-in, templates), drawn once
// by the build, in the design of every Flowplan site (#1547).
// The picture is docs/public/screenshots/document-light.webp, copied because
// the image build has no docs folder.
export const alt = "Flowplan – open-source workspace";
export const size = SHARE_IMAGE_SIZE;
export const contentType = "image/png";

export default async function Image() {
  const picture = await readFile(join(process.cwd(), "assets/share/app-light.webp")).catch(() => null);
  return shareImageResponse(await renderShareImage({ title: "Everything you work on.", text: "Documents, databases, whiteboards and a journal. Open source.", meta: "Open-source workspace", picture }));
}
