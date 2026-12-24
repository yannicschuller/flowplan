// Metadata of published pages: their title, the favicon an owner chose and,
// with a verified custom domain (modules/publishing/custom-domains.ts), the canonical
// address there. Pages under a custom domain may be indexed; the app's own
// /share addresses stay out of search engines.

import { headers } from "@/modules/platform/http-context";
import { CUSTOM_HOST_HEADER } from "./custom-domain-routing";
import { customHostFor, publicationHost, renderedTheme } from "./custom-domains";
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { imageFileId } from "@/modules/ui/page-appearance";
import { publicFile, publicPage, publishedHtml } from "./publication";
import { recordScope, recordTitle } from "./record-share";
import { htmlText } from "@/modules/search/search-index";
import { publicBase } from "./public-pages";
import { requestBrand, workspaceBrand } from "./branding";
import { DEFAULT_APP_NAME } from "./web-manifest";
import { publicationShareImage, shareImagePath } from "./publication-share-image";

// How long the excerpt of a link preview may be (#531): about what
// messengers and social networks show under the title.
export const PREVIEW_EXCERPT_CHARS = 200;

// The start of a text, cut at a word and ended with "…" when longer.
export function excerpt(text: string, max = PREVIEW_EXCERPT_CHARS) {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.\-–—]+$/, "")}…`;
}

// What a link preview shows of a published page (#531): the start of its
// text and its cover picture, as the page itself serves them. Only through
// the publication's address (never a private share link), and only while
// it is open: behind a password or after its end date publicPage refuses,
// and the preview stays Flowplan's general one.
export async function publicationPreview(
  token: string,
  context: Awaited<ReturnType<typeof publicPage>>,
): Promise<{ description?: string; image?: string }> {
  const { page, pages } = context;
  const html = String((await orm.select({ html: documentsTable.html }).from(documentsTable).where(eq(documentsTable.page_id, page.id)).limit(1))[0]?.html || "");
  const description = html ? excerpt(htmlText(await publishedHtml(html, token, pages))) : "";
  let image: string | undefined;
  const coverId = imageFileId(page.cover || "");
  if (coverId)
    try {
      await publicFile(token, coverId);
      // On the address for public pages when the instance has one (#819).
      image = `${publicBase()}/api/share/${token}/files/${coverId}`;
    } catch {}
  return { ...(!!description && { description }), ...(!!image && { image }) };
}

// The custom domain this request came in on, when it belongs to `token`.
// The proxy sets the header and removes any a client sends.
export async function requestCustomHost(token: string) {
  try {
    const host = (await headers()).get(CUSTOM_HOST_HEADER);
    return await customHostFor(host, token);
  } catch {
    return null;
  }
}

export type PublicationMetadata = {
  title?: string;
  description?: string;
  robots: { index: boolean; follow: boolean };
  referrer: "no-referrer";
  icons?: { icon: string; apple?: string };
  alternates?: { canonical: string };
  openGraph?: { type: string; siteName: string; title: string; description?: string; url?: string; images?: { url: string; width?: number; height?: number; alt: string }[] };
  twitter?: { card: string; title: string; description?: string; images?: string[] };
  metadataBase?: URL;
};

// What the drawn preview image of a published page shows (#1547); null: it
// has none. For the page's metadata and for the image's own address, which
// asks again on every request. A page a visitor may not open throws.
async function drawnImage(token: string, context: Awaited<ReturnType<typeof publicPage>>, given: { preview: { description?: string; image?: string }; branding: Awaited<ReturnType<typeof publicBranding>>; host: string }) {
  return await publicationShareImage(token, context, {
    description: given.preview.description,
    cover: given.preview.image,
    branded: given.branding.branded,
    siteName: given.branding.siteName,
    host: given.host,
  });
}
export async function drawnPublicationImage(token: string, pageId: string) {
  const context = await publicPage(token, pageId);
  // Only a publication, never a private share link or a shared record.
  if (context.root.public_token !== token) return null;
  const [preview, branding, customHost] = await Promise.all([publicationPreview(token, context), publicBranding(context.root.workspace_id), requestCustomHost(token)]);
  return await drawnImage(token, context, { preview, branding, host: customHost ?? new URL(publicBase()).host });
}

export async function publicationMetadata(token: string, pageId?: string): Promise<PublicationMetadata> {
  const base: PublicationMetadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };
  // A shared record (modules/publishing/record-share.ts): its title, never indexed – the
  // app's /share addresses stay out of search engines.
  try {
    const record = await recordScope(token);
    if (record && !pageId) {
      // The workspace's own icon in the tab (#1127).
      const icon = (await publicBranding(record.page.workspace_id)).icon;
      return { ...base, title: recordTitle(record) || record.page.title, ...(!!icon && { icons: { icon } }) };
    }
    // A sub-page of the record (#231): its title, never indexed.
    if (record) {
      const sub = await publicPage(token, pageId);
      return { ...base, title: sub.page.title || sub.root.title };
    }
  } catch {
    return base;
  }
  let context;
  try {
    context = await publicPage(token, pageId);
  } catch {
    return base;
  }
  const { root, page } = context;
  const isPublication = root.public_token === token;
  let favicon: string | undefined;
  if (isPublication)
    try {
      favicon = (await renderedTheme(token, root.id)).favicon;
    } catch {}
  // The workspace's own icon and name (#1127, modules/publishing/branding.ts) on its
  // shared links and publications; else the host's or the instance's
  // (the layout's icons), else K-Note's.
  const branding = await publicBranding(root.workspace_id);
  favicon ??= branding.icon ?? undefined;
  const customHost = await requestCustomHost(token);
  const host = customHost || (isPublication ? (await publicationHost(root.id)) : null);
  const path = page.id === root.id ? "/" : `/${page.id}`;
  const title = page.title || root.title;
  // The page's own preview for messengers and social networks (#531); a
  // private share link keeps the general one of the layout.
  const preview = isPublication ? await publicationPreview(token, context).catch(() => ({ description: undefined, image: undefined })) : null;
  // Without a cover: the workspace's (or the host's, the instance's) icon;
  // without an own branding the drawn image (#1547).
  const origin = customHost ? `https://${customHost}` : publicBase();
  const drawn = preview
    ? await drawnImage(token, context, { preview, branding, host: new URL(origin).host }).catch((cause: unknown) => {
        console.warn("Drawn preview image failed", cause);
        return null;
      })
    : null;
  const image = preview?.image ?? (branding.previewImage ? `${origin}${branding.previewImage}` : undefined);
  const images = image
    ? [{ url: image, alt: title }]
    : drawn
      ? [{ url: `${origin}${shareImagePath(token, page.id, drawn)}`, width: 1200, height: 630, alt: title }]
      : undefined;
  return {
    ...base,
    title,
    ...(!!preview?.description && { description: preview.description }),
    ...(!!favicon && { icons: { icon: favicon, ...(!!branding.appleIcon && { apple: branding.appleIcon }) } }),
    ...(!!host && { alternates: { canonical: `https://${host}${path}` } }),
    ...(!!preview && {
      openGraph: {
        type: "article",
        siteName: branding.siteName,
        title,
        ...(!!preview.description && { description: preview.description }),
        ...(!!customHost && { url: `https://${customHost}${path}` }),
        ...(!!images && { images }),
      },
      twitter: {
        card: preview.image || (drawn && !image) ? "summary_large_image" : "summary",
        title,
        ...(!!preview.description && { description: preview.description }),
        ...(!!images && { images: images.map((i) => i.url) }),
      },
    }),
    ...(!!customHost && { metadataBase: new URL(`https://${customHost}`), robots: { index: true, follow: true } }),
  };
}

// What a public page of a workspace shows of branding (#1127): the
// workspace's own icon and name, else the host's or the instance's icon
// and name, else K-Note's. Never fails a page.
export async function publicBranding(workspaceId: string) {
  const [own, host, workspace] = await Promise.all([
    workspaceBrand(workspaceId).catch((cause: unknown) => {
      console.warn("Public branding: workspace brand failed", cause);
      return null;
    }),
    requestBrand(),
    orm
      .select({ name: workspacesTable.name })
      .from(workspacesTable)
      .where(eq(workspacesTable.id, workspaceId))
      .limit(1)
      .then((rows) => rows[0])
      .catch((cause: unknown) => {
        console.warn("Public branding: workspace name failed", cause);
        return undefined;
      }),
  ]);
  const icons = own?.icons ?? null;
  return {
    // The tab: only the workspace's own (the layout already names the host's).
    icon: icons ? (icons.svg ?? icons.png32) : null,
    appleIcon: icons?.png180 ?? null,
    previewImage: (icons ?? host?.icons)?.png512 ?? null,
    logo: own?.logo ?? host?.logo ?? null,
    // The workspace's name with its own branding; else the host's or the instance's.
    siteName: (own && workspace?.name) || host?.name || host?.appName || DEFAULT_APP_NAME,
    workspaceName: workspace?.name ?? "",
    own: !!own,
    // Any look but Flowplan's own; an instance that only has a name is not one.
    branded: !!own || !!host?.logo || !!host?.icons || !!host?.host || (host?.appName ?? DEFAULT_APP_NAME) !== DEFAULT_APP_NAME,
  };
}
