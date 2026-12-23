import { all, one, run } from "./db";
import { HttpError } from "./auth";
import { creditOf } from "./cover-credit";
import {
  imageFileId,
  imageMimes,
  appearanceSchema,
  type PageAppearance,
  type PageImage,
} from "./page-appearance";
// The files of other pages used here (#947, lib/file-links.ts) whose page
// lies behind a lock this page does not (a protected page, a PIN journal –
// linked before it was marked): not listed, their names included (#950).
// They are not served here either (lib/file-links.ts readableThroughLink).
async function withoutShielded<T extends { id: string; page_id: string }>(pageId: string, files: T[]) {
  const others = new Set(files.filter((f) => f.page_id !== pageId).map((f) => f.page_id));
  if (!others.size) return files;
  // Loaded when needed: lib/journal-extras.ts reaches much of lib/.
  const { shieldsCover } = await import("./journal-extras");
  const shut = new Set<string>();
  for (const owner of others) if (!(await shieldsCover(owner, pageId))) shut.add(owner);
  return shut.size ? files.filter((f) => !shut.has(f.page_id)) : files;
}
export async function pageImages(pageId: string): Promise<PageImage[]> {
  return (
    await withoutShielded(
      pageId,
      await all<{ id: string; page_id: string; name: string; mime: string; provider: string | null; author: string | null; author_url: string | null; source_url: string | null; title: string | null; license: string | null; license_url: string | null }>(
        // With the files used here from the media library (#947, lib/file-links.ts).
        // Not the entries of a folder (#1658): its covers only.
        "SELECT f.id,f.page_id,f.name,f.mime,c.provider,c.author,c.author_url,c.source_url,c.title,c.license,c.license_url FROM files f LEFT JOIN file_credits c ON c.file_id=f.id WHERE (f.page_id=? OR f.id IN (SELECT file_id FROM file_links WHERE page_id=?)) AND f.deleted_at IS NULL AND NOT (f.in_folder=1 AND f.page_id=?) ORDER BY f.created_at DESC,f.seq DESC",
        pageId,
        pageId,
        pageId,
      ),
    )
  )
    .filter((file) =>
      imageMimes.includes(file.mime as (typeof imageMimes)[number]),
    )
    .map((file) => {
      // A picture from the image library (#831) carries its attribution.
      const credit = creditOf(file);
      return {
        id: file.id,
        name: file.name,
        url: `/api/files/${file.id}`,
        ...(credit ? { credit } : {}),
      };
    });
}
export type PageFile = PageImage & { mime: string; size: number };
// All attachments of a page, e.g. for names and previews in files cells.
export async function pageFiles(pageId: string, hidden: Set<string> = new Set()): Promise<PageFile[]> {
  return (
    await withoutShielded(
      pageId,
      await all<{ id: string; page_id: string; name: string; mime: string; size: number }>(
        "SELECT id,page_id,name,mime,size FROM files WHERE (page_id=? OR id IN (SELECT file_id FROM file_links WHERE page_id=?)) AND deleted_at IS NULL ORDER BY created_at DESC,seq DESC LIMIT 5000",
        pageId,
        pageId,
      ),
    )
  )
    .filter((file) => !hidden.has(file.id))
    .map(({ page_id: _owner, ...file }) => ({ ...file, url: `/api/files/${file.id}` }));
}
export async function validateCover(
  pageId: string,
  value: string,
  message = "Bitte ein Bild dieser Seite als Cover verwenden.",
) {
  const fid = imageFileId(value);
  if (!fid) return;
  const file = await one<{ page_id: string; mime: string }>(
    "SELECT page_id,mime FROM files WHERE id=? AND deleted_at IS NULL",
    fid,
  );
  // An image of the page, or one of another page used here from the media
  // library (#947, lib/file-links.ts).
  if (
    !file ||
    (file.page_id !== pageId && !(await one("SELECT 1 FROM file_links WHERE file_id=? AND page_id=?", fid, pageId))) ||
    !imageMimes.includes(file.mime as (typeof imageMimes)[number])
  )
    throw new HttpError(400, message);
}
export const validateIcon = async (pageId: string, value: string) =>
  await validateCover(
    pageId,
    value,
    "Bitte ein Bild dieser Seite als Seitensymbol verwenden.",
  );
export async function applyAppearance(pageId: string, input: unknown) {
  const value = appearanceSchema.parse(input);
  await validateCover(pageId, value.cover);
  await run(
    "UPDATE pages SET cover=?,cover_position=? WHERE id=?",
    value.cover,
    value.coverPosition,
    pageId,
  );
}
export async function snapshotAppearance(
  pageId: string,
  json: string | null | undefined,
): Promise<PageAppearance | undefined> {
  if (!json) return;
  const value = appearanceSchema.parse(JSON.parse(json));
  // A cover deleted meanwhile (trash, #164) is dropped, not restored.
  try {
    await validateCover(pageId, value.cover);
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    value.cover = "";
  }
  return value;
}
