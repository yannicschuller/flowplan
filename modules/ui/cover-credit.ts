// The attribution of a picture from the image library (#831, #1128). Stored
// with the file (file_credits, modules/files/image-library.ts) and shown small on the
// cover. Client-safe.
// - Pexels: the photographer with a link to them, and a link to the photo
//   on Pexels, as Pexels' API guidelines ask ("Foto von X auf Pexels").
// - Pixabay: the uploader with a link to their profile and a link to the
//   picture on Pixabay ("Bild von X auf Pixabay"); Pixabay asks to show
//   where the pictures come from.
// - Openverse: what its licences require (TASL) – the title linked to the
//   work's page at its source, the creator (linked where known) and the
//   licence's name linked to its deed ("„Titel“ von X, CC BY 2.0").
import { z } from "zod";
import type { CoverCredit } from "@/modules/ui/cover-credit-types";
export type { CoverCredit, CoverProvider } from "@/modules/ui/cover-credit-types";
import { imageFileId } from "./page-appearance";

function httpsLink(value: z.JSONType | undefined, hosts: string[] | null, allowHttp = false) {
  const text = z.string().max(500).safeParse(value).data;
  if (text === undefined) return "";
  try {
    const url = new URL(text);
    const scheme = url.protocol === "https:" || (allowHttp && url.protocol === "http:");
    return scheme && (!hosts || hosts.includes(url.hostname)) && !url.username && !url.password && !url.port ? url.href : "";
  } catch {
    return "";
  }
}
// Only links to Pexels itself are kept (https, pexels.com or www.pexels.com).
export const pexelsLink = (value: z.JSONType | undefined) => httpsLink(value, ["www.pexels.com", "pexels.com"]);
// Only links to Pixabay itself (https, pixabay.com or www.pixabay.com).
export const pixabayLink = (value: z.JSONType | undefined) => httpsLink(value, ["pixabay.com", "www.pixabay.com"]);
// Openverse's works live on many sites (Flickr, Wikimedia Commons, museums
// …): any http(s) address without credentials or port – a plain link,
// opened with noopener and nofollow.
export const webLink = (value: z.JSONType | undefined) => httpsLink(value, null, true);
// Licence deeds only on creativecommons.org.
export const licenseLink = (value: z.JSONType | undefined) => httpsLink(value, ["creativecommons.org"]);

const clip = (value: z.JSONType | undefined, max: number) => z.string().safeParse(value).data?.replace(new RegExp(String.raw`[\u0000-\u001F\u007F]`, "g"), " ").trim().slice(0, max) ?? "";

// A stored row as the credit shown, or null.
export function creditOf(
  row:
    | { provider?: string | null; author?: string | null; author_url?: string | null; source_url?: string | null; title?: string | null; license?: string | null; license_url?: string | null }
    | null
    | undefined,
): CoverCredit | null {
  if (!row) return null;
  if (row.provider === "pexels" && row.author)
    return { provider: "pexels", author: clip(row.author, 200), authorUrl: pexelsLink(row.author_url), sourceUrl: pexelsLink(row.source_url) };
  if (row.provider === "pixabay" && row.author)
    return { provider: "pixabay", author: clip(row.author, 200), authorUrl: pixabayLink(row.author_url), sourceUrl: pixabayLink(row.source_url) };
  // A licence is what makes an Openverse credit; the creator may be unknown
  // (public domain).
  if (row.provider === "openverse" && row.license)
    return {
      provider: "openverse",
      author: clip(row.author, 200),
      authorUrl: webLink(row.author_url),
      sourceUrl: webLink(row.source_url),
      title: clip(row.title, 200),
      license: clip(row.license, 60),
      licenseUrl: licenseLink(row.license_url),
    };
  return null;
}

// The credit line as pieces of text and links, for the cover (modules/document-model/ui/
// cover-credit.tsx) and exports (modules/import-export/export-xhtml.ts) alike.
export type CreditPiece = { text: string; href?: string };
export function creditPieces(credit: CoverCredit, t: (de: string, en: string) => string): CreditPiece[] {
  const author: CreditPiece = { text: credit.author, ...(!!credit.authorUrl && { href: credit.authorUrl }) };
  if (credit.provider === "pexels")
    return [{ text: `${t("Foto von", "Photo by")} ` }, author, { text: ` ${t("auf", "on||photo credit")} ` }, { text: "Pexels", href: credit.sourceUrl || "https://www.pexels.com" }];
  if (credit.provider === "pixabay")
    return [{ text: `${t("Bild von", "Image by")} ` }, author, { text: ` ${t("auf", "on||photo credit")} ` }, { text: "Pixabay", href: credit.sourceUrl || "https://pixabay.com" }];
  // Quotes only (no letters): no catalogue entry, the other languages get English quotes.
  const work: CreditPiece = { text: credit.title ? t(`„${credit.title}“`, `“${credit.title}”`) : t("Bild", "Image"), ...(!!credit.sourceUrl && { href: credit.sourceUrl }) };
  const license: CreditPiece = { text: credit.license || "", ...(!!credit.licenseUrl && { href: credit.licenseUrl }) };
  return [work, ...(credit.author ? [{ text: ` ${t("von", "by||image credit")} ` }, author] : []), { text: ", " }, license];
}

// The credit of a cover among the page's images (PageImage.credit).
export function coverCredit(cover: string | null | undefined, images: { id: string; credit?: CoverCredit | null }[] | undefined): CoverCredit | null {
  const fileId = imageFileId(cover || "");
  if (!fileId || !images) return null;
  return images.find((image) => image.id === fileId)?.credit || null;
}
