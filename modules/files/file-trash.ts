// Files in the trash (#164). "Delete" in the media library moves a file to
// the trash: its row, upload and derived data stay, with files.deleted_at
// set. From then on it is hidden like a file of a private record
// (modules/databases/row-files.ts hiddenFileIds): not served, not listed, not searched,
// not copied or exported; documents that still show it get a missing-image
// placeholder. "Restore" brings it back unchanged. It goes for good – row,
// upload (pending_file_deletions, modules/platform/db.ts), the object storage copy
// (storage_queue trigger, modules/platform/storage.ts), extracted text, handwriting,
// placeholder and search entries – when it is deleted permanently from the
// trash, the trash is emptied, or the trash period ends (modules/documents/trash.ts).
// Removing an image from a document never deletes the file by itself.
//
// Rights: those who may edit the file's page, full members only
// (mayDeleteFiles in modules/files/media-library.ts; a folder's files also guests who
// may edit it, #1658); private pages and records,
// journals behind a PIN and guests keep their protections.
import type { CommandRunner } from "@/modules/platform/command-runner";
import { z } from "zod";
import { and, eq, isNotNull, lt } from "drizzle-orm";
import { all, audit, nowText, one, transaction } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { filesTable } from "@/modules/platform/db-schema/files";
import { pendingFileDeletionsTable } from "@/modules/platform/db-schema/pending-file-deletions";
import { searchDirtyTable } from "@/modules/platform/db-schema/search-dirty";
import { spacesTable } from "@/modules/platform/db-schema/spaces";
import { removeEntry } from "@/modules/platform/search-store";
import { HttpError } from "@/modules/platform/http-error";
import { pageRole, requireMember } from "@/modules/workspaces/permissions";
import { journalLocked, lockedPageIds } from "@/modules/page-locks/page-locks";
import { fileContainers, hiddenFileIds, hiddenRowFileIds } from "./file-containers";
import { mayDeleteFiles, mediaEntries } from "./media-library";
import { usedFileIds } from "@/modules/workspaces/file-usage";
import type { Identity, Page } from "@/modules/shared/types";
import { FILES_BULK_MAX } from "@/modules/shared/bulk-limits";
import { pagesChanged } from "@/modules/workspaces/workspace-live";

type FileCommand = Parameters<CommandRunner>[1];
const uuid = z.string().uuid();
export const MAX_FILES_PER_DELETE = FILES_BULK_MAX;
type FileRow = { id: string; page_id: string; name: string; mime: string; size: number; deleted_at: string | null; in_folder: number; cipher?: string | null };
const f = filesTable;

// The file with its page, if this person may see it. Hidden files (other
// people's private records, journals behind a PIN, unreadable pages) are
// simply missing.
async function visibleFile(user: Identity, fileId: string, trashed: boolean) {
  const [row] = await orm
    .select({ id: f.id, page_id: f.page_id, name: f.name, mime: f.mime, size: f.size, deleted_at: f.deleted_at, in_folder: f.in_folder, cipher: f.cipher })
    .from(f)
    .where(eq(f.id, fileId))
    .limit(1);
  if (!row?.page_id || !!row.deleted_at !== trashed) throw new HttpError(404, "Datei fehlt.");
  const file = { ...row, page_id: row.page_id, name: row.name ?? row.id, mime: row.mime ?? "application/octet-stream", size: row.size ?? 0 };
  // Raw: read as a Page.
  const page = await one<Page>("SELECT * FROM pages WHERE id=?", file.page_id);
  if (!page || page.deleted_at || !(await pageRole(user, page)) || (await journalLocked(user, page)))
    throw new HttpError(404, "Datei fehlt.");
  const hidden = trashed ? await hiddenRowFileIds(user, page) : await hiddenFileIds(user, page);
  if (hidden.has(file.id)) throw new HttpError(404, "Datei fehlt.");
  return { file, page };
}
async function requireDeletable(user: Identity, page: Page) {
  if (page.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
  if (!(await mayDeleteFiles(user, page))) throw new HttpError(403, "Keine Berechtigung für diese Seite.");
}
// The folders among the pages (#1658, modules/folders/folders.ts) changed: their time,
// and open views look again once the command is done.
async function foldersEdited(user: Identity, pages: Page[], after?: (() => void)[]) {
  const folders = [...new Set(pages.filter((p) => p.kind === "folder").map((p) => p.id))];
  if (!folders.length) return;
  const { folderEdited } = fileContainers();
  for (const pageId of folders) await folderEdited(user, pageId);
  if (after) after.push(() => pagesChanged(folders));
  else pagesChanged(folders);
}
const reindex = (file: Pick<FileRow, "id" | "page_id">) =>
  orm.insert(searchDirtyTable).values({ page_id: file.page_id, row_id: `f:${file.id}` }).onConflictDoNothing();
async function trash(user: Identity, file: Pick<FileRow, "id" | "page_id" | "name">) {
  await orm.update(f).set({ deleted_at: nowText(), deleted_by: user.id }).where(eq(f.id, file.id));
  await reindex(file);
  await audit(user.id, "file.trashed", file.id, file.name);
}

// Into the trash without further checks: merging duplicates (#947,
// modules/whiteboards/file-duplicates.ts) checks the rights itself.
export const moveFileToTrash = trash;

// Refuses when any of the files is still used (modules/workspaces/file-usage.ts), the
// media library's "Nicht verwendet" turned around. Files of end-to-end
// encrypted spaces count as used: their content is not readable here.
async function requireUnused(found: { file: FileRow; page: Page }[]) {
  const byWorkspace = new Map<string, string[]>();
  for (const { file, page } of found) {
    const [space] = page.space_id ? await orm.select({ encrypted: spacesTable.encrypted }).from(spacesTable).where(eq(spacesTable.id, page.space_id)).limit(1) : [];
    if (space?.encrypted) throw new HttpError(409, "Diese Datei wird noch verwendet.");
    byWorkspace.set(page.workspace_id, [...(byWorkspace.get(page.workspace_id) || []), file.id]);
  }
  for (const [workspaceId, ids] of byWorkspace)
    if ((await usedFileIds(workspaceId, ids)).size) throw new HttpError(409, "Diese Datei wird noch verwendet.");
}

// file.delete: files into the trash, all or none. With `unusedOnly` (the
// cover dialog's "Entfernen", #396) only while nothing refers to them.
export async function trashFiles(user: Identity, input: FileCommand, after?: (() => void)[]) {
  // Up to MAX_FILES_PER_DELETE files in one go (#675), with a message that says so.
  if (Array.isArray(input.fileIds) && input.fileIds.length > MAX_FILES_PER_DELETE)
    throw new HttpError(400, "Höchstens 500 Dateien auf einmal.");
  const ids = [...new Set(z.array(uuid).min(1).max(MAX_FILES_PER_DELETE).parse(input.fileIds))];
  const unusedOnly = z.boolean().optional().parse(input.unusedOnly) === true;
  return await transaction(async () => {
    const found = [];
    for (const fid of ids) found.push(await visibleFile(user, fid, false));
    for (const { page } of found) await requireDeletable(user, page);
    if (unusedOnly) await requireUnused(found);
    for (const { file } of found) await trash(user, file);
    await foldersEdited(user, found.map((f) => f.page), after);
    return { ok: true, files: found.length };
  });
}

// files.deleteUnused: every unused file of the media library's current
// filter (type, name) this person may delete, into the trash.
export async function trashUnusedFiles(user: Identity, input: FileCommand) {
  const workspaceId = uuid.parse(input.workspaceId);
  await requireMember(user, workspaceId, "editor");
  const kind = z.enum(["all", "image", "video", "audio", "pdf", "model", "other"]).catch("all").parse(input.kind ?? "all");
  const query = z.string().max(200).catch("").parse(input.query ?? "");
  const entries = (await mediaEntries(user, workspaceId, { kind, query })).filter((e) => e.unused && e.canDelete);
  await transaction(async () => {
    for (const entry of entries)
      await trash(user, { id: entry.id, page_id: entry.pageId, name: entry.name });
    if (entries.length) await audit(user.id, "files.trashedUnused", workspaceId, `${entries.length} files`);
  });
  return { ok: true, files: entries.length };
}

// file.restore: back from the trash, unchanged.
export async function restoreFile(user: Identity, input: FileCommand, after?: (() => void)[]) {
  const { file, page } = await visibleFile(user, uuid.parse(input.fileId), true);
  await requireDeletable(user, page);
  await transaction(async () => {
    const restored = { deleted_at: null, deleted_by: null };
    // Its name may be taken in the folder meanwhile (#1658).
    const name = file.in_folder && !file.cipher ? await fileContainers().nameInFolder(page.id, file.name || "Datei", file.id) : null;
    await orm.update(f).set(name === null ? restored : { ...restored, name }).where(eq(f.id, file.id));
    await reindex(file);
    await foldersEdited(user, [page], after);
  }, user);
  await audit(user.id, "file.restored", file.id, file.name);
  return { ok: true };
}

// Deletes files for good. Inside a transaction; the upload is removed once
// it commits (pending_file_deletions), the object storage copy by the
// storage worker (trigger on files); extracted text, handwriting and guest
// upload marks go with the row (foreign keys).
export async function purgeFiles(files: { id: string; page_id: string | null }[]) {
  for (const file of files) {
    await orm.insert(pendingFileDeletionsTable).values({ id: file.id }).onConflictDoNothing();
    if (file.page_id) await removeEntry(file.page_id, `f:${file.id}`);
    await orm.delete(f).where(eq(f.id, file.id));
  }
}

// file.purge: one file from the trash, for good.
export async function purgeTrashedFile(user: Identity, input: FileCommand) {
  const { file, page } = await visibleFile(user, uuid.parse(input.fileId), true);
  await requireDeletable(user, page);
  await transaction(async () => {
    await purgeFiles([file]);
    await audit(user.id, "file.purged", file.id, file.name);
  });
  return { ok: true };
}

export type TrashedFile = {
  id: string;
  name: string;
  mime: string;
  size: number;
  pageId: string;
  pageTitle: string;
  deletedAt: string;
  // Of an encrypted folder (#1662): its name, for the browser to open.
  cipher?: string;
  spaceId?: string;
};
// Files in the trash of a workspace this person may restore or delete.
// Those of pages in the trash go with their page and are not listed.
export async function listFileTrash(user: Identity, workspaceId: string): Promise<TrashedFile[]> {
  await requireMember(user, workspaceId);
  const locked = await lockedPageIds(user, workspaceId);
  // Raw: read as a Page (p.*).
  const rows = await all<Page & { file_id: string; file_name: string; mime: string; size: number; file_deleted: string; file_cipher: string | null }>(
    `SELECT p.*,f.id file_id,f.name file_name,f.mime,f.size,f.deleted_at file_deleted,f.cipher file_cipher
     FROM files f JOIN pages p ON p.id=f.page_id
     WHERE p.workspace_id=? AND p.deleted_at IS NULL AND f.deleted_at IS NOT NULL
     ORDER BY f.deleted_at DESC,f.seq DESC LIMIT 2000`,
    workspaceId,
  );
  const allowed = new Map<string, boolean>(),
    hidden = new Map<string, Set<string>>();
  const out: TrashedFile[] = [];
  for (const row of rows) {
    if (!allowed.has(row.id)) allowed.set(row.id, (!locked.has(row.id) || (!!row.file_cipher && !(await journalLocked(user, row)))) && (await mayDeleteFiles(user, row)));
    if (!allowed.get(row.id)) continue;
    if (!hidden.has(row.id)) hidden.set(row.id, await hiddenRowFileIds(user, row));
    if (hidden.get(row.id)!.has(row.file_id)) continue;
    out.push({
      id: row.file_id,
      name: row.file_name || "Datei",
      mime: row.mime || "application/octet-stream",
      size: Number(row.size || 0),
      pageId: row.id,
      pageTitle: row.title,
      deletedAt: row.file_deleted,
      ...(!!row.file_cipher && { cipher: row.file_cipher, spaceId: row.space_id }),
    });
  }
  return out;
}

// Retention (modules/documents/trash.ts expireTrash): files longer than `days` in the
// trash (`cutoff`: daysAgoText(days)). Inside a transaction.
export async function expireTrashedFiles(cutoff: string) {
  const files = await orm
    .select({ id: f.id, page_id: f.page_id })
    .from(f)
    .where(and(isNotNull(f.deleted_at), lt(f.deleted_at, cutoff)));
  await purgeFiles(files);
  return files.length;
}
