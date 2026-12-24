// The drawn preview image of a published page without a cover (#1547): its
// title, the start of its text and where it is published
// (modules/publishing/share-image.tsx). The page's metadata names its
// address (modules/publishing/publication-meta.ts), /api/share/<token>/share-image/<page>
// draws it (app/api/share/[token]/share-image/[pageId]/handler.ts).
//
// Both ask publicationShareImage() here, so the image exists exactly while
// the metadata would name it: never for a private share link, a shared
// record, an encrypted page, a page with a cover, or where an own branding
// stands instead of K-Note's. What the visitor may see (end, password,
// switched off, moved out) publicPage() has decided before – on every
// request, also for an image already drawn.
import { createHash } from "node:crypto";
import { renderedTheme } from "./custom-domains";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import type { publicPage, PublicTree } from "./publication";
import type { ShareImage } from "./share-image";
import { DEFAULT_APP_NAME } from "./web-manifest";
import { sharpModule } from "@/modules/platform/sharp-module";

type Context = Awaited<ReturnType<typeof publicPage>>;
type Shown = {
  description?: string;
  // The page's own cover, which stays its preview.
  cover?: string;
  // An own look of the workspace, the host or the instance (publicBranding).
  branded: boolean;
  siteName: string;
  // The address the publication is on.
  host: string;
};

export async function publicationShareImage(token: string, context: Context, shown: Shown): Promise<ShareImage | null> {
  const { root, page } = context;
  if (root.public_token !== token || shown.cover || shown.branded) return null;
  if ((await isEncryptedPage(root)) || (await isEncryptedPage(page))) return null;
  // The publication's own look on its custom domain (modules/publishing/custom-domains.ts).
  const theme = await renderedTheme(token, root.id);
  if (theme.logo || theme.hideBranding) return null;
  // Without sharp (a build that left it out) nothing is drawn. Loaded here,
  // set up for the server, before the template asks for it.
  if (!(await sharpModule())) return null;
  // Imported here: it brings @vercel/og, which only these images need.
  const { drawable } = await import("./share-image");
  // The published space as its side bar names it, else the instance's own
  // name, else the address.
  const site = "site" in context ? (context as PublicTree).site : null;
  const meta = [site?.sidebar ? site.space?.name : "", shown.siteName === DEFAULT_APP_NAME ? "" : shown.siteName, shown.host].map(drawable).find(Boolean) ?? undefined;
  const title = drawable(page.title || root.title);
  // Letters the image's fonts lack (Cyrillic, Chinese …), only emoji, or no
  // title: the place alone.
  if (!title) return { title: meta ?? DEFAULT_APP_NAME };
  const text = drawable(shown.description);
  // Many pages begin with their title once more.
  const rest = text?.startsWith(`${title} `) ? text.slice(title.length + 1) : text;
  const image: ShareImage = { title };
  if (rest && rest !== title) image.text = rest;
  if (meta) image.meta = meta;
  return image;
}

// Part of the address and the key of the kept image: another title or text
// is another image, for messengers too. A changed design needs a new number.
const DESIGN = 1;
export const shareImageVersion = (image: ShareImage) =>
  createHash("sha256").update(JSON.stringify([DESIGN, image.title, image.text ?? "", image.meta ?? ""])).digest("hex").slice(0, 16);
export const shareImagePath = (token: string, pageId: string, image: ShareImage) => `/api/share/${token}/share-image/${pageId}?v=${shareImageVersion(image)}`;
