// The attribution stored with a file from the image library (#831, #1128,
// file_credits, modules/files/image-library.ts): for public pages and exports.
import { eq } from "drizzle-orm";
import { creditOf, type CoverCredit } from "@/modules/ui/cover-credit";
import { orm } from "@/modules/platform/orm";
import { fileCreditsTable } from "./db-schema/file-credits";

export async function fileCredit(fileId: string | null | undefined): Promise<CoverCredit | null> {
  if (!fileId) return null;
  const c = fileCreditsTable;
  const [row] = await orm
    .select({ provider: c.provider, author: c.author, author_url: c.author_url, source_url: c.source_url, title: c.title, license: c.license, license_url: c.license_url })
    .from(c)
    .where(eq(c.file_id, fileId))
    .limit(1);
  return creditOf(row);
}
