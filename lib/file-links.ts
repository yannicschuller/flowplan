// A file of one page used on another (#947): picked from the media library
// ("Aus der Mediathek" in the image and file blocks, the cover dialog, @
// mentions, "In Seite einfügen", "Als Eintrag in Datenbank"), reused on
// upload instead of a second copy (lib/file-hashes.ts), or kept by merging
// duplicates (lib/file-duplicates.ts). The file stays one file – same id,
// same owner page, stored once, counted once.
//
// Rights. A file is served (GET /api/files/<id>, lib/file-access.ts) to
// whoever may read its own page, as before, and also through a link: to
// whoever may read the linked page while that page still shows the file –
// its current content refers to it (lib/file-usage.ts pageUsesFile) and not
// only from a record hidden from the person (lib/row-files.ts), not a journal
// behind a PIN, not in the trash, not end-to-end encrypted. So access never
// goes beyond the readers of a page that shows the file. A link is made
// only by someone who may already read the file and may edit the page it
// goes to (useFile below): the same as downloading the file and uploading a
// copy there, without the copy. Writing `/api/files/<id>` into a page by
// hand makes no link and opens nothing. Links stay within a workspace.
//
// A chat message (#951, lib/chat.ts chat_attachments) shows files the same
// way: to whoever may read its conversation, while the message is there,
// and never a file of an encrypted space, a protected page or a PIN journal.
//
// A link that its page no longer uses opens nothing (and is harmless); it
// goes with the page or the file (foreign keys). Moving the file to the
// trash hides it everywhere, as before.
import { z } from "zod";
import { all, audit, one, run } from "./db";
import { HttpError } from "./auth";
import { pageRole, requirePage } from "./permissions";
import { journalLocked, requireUnlocked, SHIELDED_FILE, shieldsCover } from "./journal-extras";
import { hiddenRowFileIds } from "./row-files";
import { isEncryptedPage } from "./e2ee-server";
import { pageUsesFile } from "./file-usage";
import type { Identity, Page } from "./types";

const uuid = z.string().uuid();

export type LinkedFile = { id: string; page_id: string; name: string; mime: string; size: number; deleted_at?: string | null };

export async function linkFile(fileId: string, pageId: string, userId: string | null) {
  await run("INSERT INTO file_links(file_id,page_id,created_by) VALUES(?,?,?) ON CONFLICT DO NOTHING", fileId, pageId, userId);
}

// Whether the person may read the file through one of its links (see above).
export async function readableThroughLink(user: Identity, file: Pick<LinkedFile, "id" | "deleted_at"> & { page_id?: string | null }): Promise<boolean> {
  if (file.deleted_at) return false;
  const owner = file.page_id ?? (await one<{ page_id: string }>("SELECT page_id FROM files WHERE id=?", file.id))?.page_id;
  if (!owner) return false;
  const links = await all<{ page_id: string }>("SELECT page_id FROM file_links WHERE file_id=? ORDER BY page_id LIMIT 200", file.id);
  for (const { page_id } of links) {
    const page = await one<Page>("SELECT * FROM pages WHERE id=?", page_id);
    if (!page || page.deleted_at || !(await pageRole(user, page))) continue;
    if (await journalLocked(user, page)) continue;
    if (await isEncryptedPage(page)) continue;
    // A file of a protected page or a PIN journal only where the same lock
    // keeps the page shut (lib/journal-extras.ts shieldsCover).
    if (!(await shieldsCover(owner, page.id))) continue;
    if ((await hiddenRowFileIds(user, page)).has(file.id)) continue;
    if (await pageUsesFile(page.workspace_id, page.id, file.id)) return true;
  }
  // A chat message the person may read shows it (#951, lib/chat.ts).
  // Loaded when needed: lib/chat.ts reaches lib/file-access.ts.
  return await (await import("./chat")).readableThroughChat(user, file.id, owner);
}

// The page a file is to be used on: the person may edit it, it is not
// locked, behind a PIN or end-to-end encrypted.
// The ids come straight from the request: parsed, never String()ed (a
// deeply nested array would overflow the stack in Array#join).
export async function linkTarget(user: Identity, pageId: unknown) {
  const target = await requirePage(user, uuid.parse(pageId), true);
  if (target.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
  await requireUnlocked(user, target);
  if (await isEncryptedPage(target)) throw new HttpError(409, "Für verschlüsselte Seiten nicht verfügbar.");
  return target;
}

// A file this person may read, of the target's workspace and not of an
// encrypted space, linked to the target (nothing to link on its own page).
// Late import: lib/file-access.ts uses this module.
export async function linkReadableFile(user: Identity, fileId: unknown, target: Page) {
  const { readableFile } = await import("./file-access");
  const file = (await readableFile(user, uuid.parse(fileId))) as LinkedFile;
  const owner = await one<Page>("SELECT * FROM pages WHERE id=?", file.page_id);
  if (!owner || owner.workspace_id !== target.workspace_id) throw new HttpError(404, "Datei fehlt.");
  if (await isEncryptedPage(owner)) throw new HttpError(409, "Für verschlüsselte Seiten nicht verfügbar.");
  // A file of a protected page or a PIN journal stays behind its lock: not
  // on a page others read without it (#950).
  if (!(await shieldsCover(owner.id, target.id))) throw new HttpError(409, SHIELDED_FILE);
  if (owner.id !== target.id) await linkFile(file.id, target.id, user.id);
  return file;
}

export const fileAnswer = (file: Pick<LinkedFile, "id" | "name" | "mime" | "size">) => ({
  id: file.id,
  url: `/api/files/${file.id}`,
  name: file.name || "Datei",
  mime: file.mime || "application/octet-stream",
  size: Number(file.size || 0),
});

// media.use: a file of the media library for a page – an image or file
// block, a cover, a mention. The caller writes the answer's url into the
// page; until then the link opens nothing.
export async function useFile(user: Identity, input: Record<string, unknown>) {
  const target = await linkTarget(user, input.pageId);
  const file = await linkReadableFile(user, input.fileId, target);
  await audit(user.id, "file.used", target.id, file.id);
  return fileAnswer(file);
}
