import { isOneOf } from "@/modules/shared/is-one-of";
import { and, desc, eq, inArray, isNull, not, or, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { filesTable } from "@/modules/platform/db-schema/files";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { fileCreditsTable } from "@/modules/files/db-schema/file-credits";
import { fileLinksTable } from "@/modules/files/db-schema/file-links";
import { HttpError } from "@/modules/platform/http-error";
import { creditOf } from "@/modules/ui/cover-credit";
import {
  imageFileId,
  imageMimes,
  appearanceSchema,
  type PageAppearance,
  type PageImage,
} from "@/modules/ui/page-appearance";
// The files of other pages used here (#947, modules/files/file-links.ts) whose page
// lies behind a lock this page does not (a protected page, a PIN journal –
// linked before it was marked): not listed, their names included (#950).
// They are not served here either (modules/files/file-links.ts readableThroughLink).
async function withoutShielded<T extends { id: string; page_id: string | null }>(pageId: string, rows: T[]) {
  const files = rows.filter((file): file is T & { page_id: string } => !!file.page_id);
  const others = new Set(files.filter((f) => f.page_id !== pageId).map((f) => f.page_id));
  if (!others.size) return files;
  // Loaded when needed: modules/page-locks/page-locks.ts reaches auth and with it much of modules/.
  const { shieldsCover } = await import("@/modules/page-locks/page-locks");
  const shut = new Set<string>();
  for (const owner of others) if (!(await shieldsCover(owner, pageId))) shut.add(owner);
  return shut.size ? files.filter((f) => !shut.has(f.page_id)) : files;
}
const f = filesTable,
  c = fileCreditsTable,
  l = fileLinksTable;
// The page's own files and those used here from the media library. The
// subquery names file_links in full: it refers to no column of files.
const pageFilesOf = (pageId: string) => or(eq(f.page_id, pageId), inArray(f.id, orm.select({ file_id: l.file_id }).from(l).where(eq(l.page_id, pageId))));
export async function pageImages(pageId: string): Promise<PageImage[]> {
  return (
    await withoutShielded(
      pageId,
      // With the files used here from the media library (#947, modules/files/file-links.ts).
      // Not the entries of a folder (#1658): its covers only.
      await orm
        .select({ id: f.id, page_id: f.page_id, name: f.name, mime: f.mime, provider: c.provider, author: c.author, author_url: c.author_url, source_url: c.source_url, title: c.title, license: c.license, license_url: c.license_url })
        .from(f)
        .leftJoin(c, eq(c.file_id, f.id))
        .where(and(pageFilesOf(pageId), isNull(f.deleted_at), not(and(eq(f.in_folder, 1), eq(f.page_id, pageId))!)))
        .orderBy(desc(f.created_at), desc(f.seq)),
    )
  )
    .filter((file) =>
      isOneOf(imageMimes, file.mime),
    )
    .map((file) => {
      // A picture from the image library (#831) carries its attribution.
      const credit = creditOf(file);
      return {
        id: file.id,
        name: file.name ?? "",
        url: `/api/files/${file.id}`,
        ...(!!credit && { credit }),
      };
    });
}
export type PageFile = PageImage & { mime: string; size: number };
// All attachments of a page, e.g. for names and previews in files cells.
export async function pageFiles(pageId: string, hidden: Set<string> = new Set()): Promise<PageFile[]> {
  return (
    await withoutShielded(
      pageId,
      await orm
        .select({ id: f.id, page_id: f.page_id, name: f.name, mime: f.mime, size: f.size })
        .from(f)
        .where(and(pageFilesOf(pageId), isNull(f.deleted_at)))
        .orderBy(desc(f.created_at), desc(f.seq))
        .limit(5000),
    )
  )
    .filter((file) => !hidden.has(file.id))
    .map(({ id, name, mime, size }) => ({ id, name: name ?? "", mime: mime ?? "", size: size ?? 0, url: `/api/files/${id}` }));
}
export async function validateCover(
  pageId: string,
  value: string,
  message = "Bitte ein Bild dieser Seite als Cover verwenden.",
) {
  const fid = imageFileId(value);
  if (!fid) return;
  const [file] = await orm
    .select({ page_id: f.page_id, mime: f.mime })
    .from(f)
    .where(and(eq(f.id, fid), isNull(f.deleted_at)))
    .limit(1);
  // An image of the page, or one of another page used here from the media
  // library (#947, modules/files/file-links.ts).
  if (
    !file?.page_id ||
    (file.page_id !== pageId && !(await orm.select({ one: sql`1` }).from(l).where(and(eq(l.file_id, fid), eq(l.page_id, pageId))).limit(1)).length) ||
    !isOneOf(imageMimes, file.mime)
  )
    throw new HttpError(400, message);
}
export const validateIcon = async (pageId: string, value: string) =>
  await validateCover(
    pageId,
    value,
    "Bitte ein Bild dieser Seite als Seitensymbol verwenden.",
  );
export async function applyAppearance(pageId: string, input: PageAppearance) {
  const value = appearanceSchema.parse(input);
  await validateCover(pageId, value.cover);
  await orm.update(pagesTable).set({ cover: value.cover, cover_position: value.coverPosition }).where(eq(pagesTable.id, pageId));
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
