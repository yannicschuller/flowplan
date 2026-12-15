// The attribution of a picture from the image library (#831, Pexels): the
// photographer with a link to them, and a link to the photo on Pexels, as
// Pexels' API guidelines ask. Stored with the file (file_credits,
// modules/files/image-library.ts) and shown small on the cover. Client-safe.
import type { z } from "zod";
import type { CoverCredit } from "@/modules/ui/cover-credit-types";
export type { CoverCredit } from "@/modules/ui/cover-credit-types";
import { imageFileId } from "./page-appearance";

// Only links to Pexels itself are kept (https, pexels.com or www.pexels.com).
export function pexelsLink(value: z.JSONType | undefined) {
  if (typeof value !== "string" || value.length > 500) return "";
  try {
    const url = new URL(value);
    return url.protocol === "https:" && (url.hostname === "www.pexels.com" || url.hostname === "pexels.com") && !url.username && !url.password && !url.port ? url.href : "";
  } catch {
    return "";
  }
}

// A stored row as the credit shown, or null.
export function creditOf(row: { provider?: string | null; author?: string | null; author_url?: string | null; source_url?: string | null } | null | undefined): CoverCredit | null {
  if (!row || row.provider !== "pexels" || !row.author) return null;
  return { provider: "pexels", author: String(row.author).slice(0, 200), authorUrl: pexelsLink(row.author_url), sourceUrl: pexelsLink(row.source_url) };
}

// The credit of a cover among the page's images (PageImage.credit).
export function coverCredit(cover: string | null | undefined, images: { id: string; credit?: CoverCredit | null }[] | undefined): CoverCredit | null {
  const fileId = imageFileId(cover || "");
  if (!fileId || !images) return null;
  return images.find((image) => image.id === fileId)?.credit || null;
}
