// The bytes of a page's files for server pictures (modules/notebooks/ink-export.ts,
// modules/notebooks/ink-pictures.ts): read from the uploads folder, checked
// against the page's own files. Cut out of notebook-library.ts verbatim so
// the ink pictures need no library commands.
import { and, eq, isNull } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { filesTable } from "@/modules/platform/db-schema/files";
import { readUpload as readStored } from "@/modules/platform/storage";
import { HttpError } from "@/modules/platform/http-error";

// The bytes of an uploaded file, fetched first when storage keeps them
// elsewhere (its own 404 when the file is not there).
export async function readUpload(fileId: string) {
  const data = await readStored(fileId);
  if (!data) throw new HttpError(404, "Datei fehlt.");
  return data;
}

// Attachments of a page outside the trash (what exports may embed; saves
// keep pictures of any file of the page, modules/notebooks/page-ink-store.ts).
export async function pageFileIds(pageId: string): Promise<Set<string>> {
  return new Set(
    (await orm.select({ id: filesTable.id }).from(filesTable).where(and(eq(filesTable.page_id, pageId), isNull(filesTable.deleted_at)))).map((r) => r.id.toLowerCase()),
  );
}

// The same as data: addresses for SVG pictures of sheets (exports that
// leave Flowplan: EPUB, Word, Markdown, PDF print). At most `budget` bytes.
export async function imageDataUrls(fileIds: string[], allowed: Set<string>, budget = 12 * 1024 * 1024) {
  const out = new Map<string, string>();
  let used = 0;
  for (const fileId of fileIds) {
    if (!allowed.has(fileId.toLowerCase())) continue;
    const [row] = await orm
      .select({ mime: filesTable.mime, size: filesTable.size })
      .from(filesTable)
      .where(and(eq(filesTable.id, fileId), isNull(filesTable.deleted_at)))
      .limit(1);
    // A file without type or size is read as the raw SQL read it: no picture, no bytes.
    if (!row || !/^image\/(png|jpeg|gif|webp|avif)$/.test(String(row.mime)) || used + Number(row.size) > budget) continue;
    try {
      const bytes = await readUpload(fileId);
      used += bytes.length;
      out.set(fileId, `data:${row.mime};base64,${bytes.toString("base64")}`);
    } catch {}
  }
  return out;
}
