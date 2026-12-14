// The attribution stored with a file from the image library (#831, #1128,
// file_credits, lib/image-library.ts): for public pages and exports.
import { creditOf, type CoverCredit } from "./cover-credit";
import { one } from "./db";

export async function fileCredit(fileId: string | null | undefined): Promise<CoverCredit | null> {
  if (!fileId) return null;
  return creditOf(await one<{ provider: string; author: string; author_url: string; source_url: string; title: string; license: string; license_url: string }>(
      "SELECT provider,author,author_url,source_url,title,license,license_url FROM file_credits WHERE file_id=?",
      fileId,
    ),
  );
}
