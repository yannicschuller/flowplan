// A file of one page used on another (#947): picked from the media library
// ("Aus der Mediathek" in the image and file blocks, the cover dialog, @
// mentions, "In Seite einfügen", "Als Eintrag in Datenbank"), reused on
// upload instead of a second copy (modules/files/file-hashes.ts), or kept by merging
// duplicates (modules/whiteboards/file-duplicates.ts). The file stays one file – same id,
// same owner page, stored once, counted once.
//
// Rights. A file is served (GET /api/files/<id>, modules/files/file-access.ts) to
// whoever may read its own page, as before, and also through a link: to
// whoever may read the linked page while that page still shows the file –
// its current content refers to it (modules/workspaces/file-usage.ts pageUsesFile) and not
// only from a record hidden from the person (modules/databases/row-files.ts), not a journal
// behind a PIN, not in the trash, not end-to-end encrypted. So access never
// goes beyond the readers of a page that shows the file. A link is made
// only by someone who may already read the file and may edit the page it
// goes to (useFile below): the same as downloading the file and uploading a
// copy there, without the copy. Writing `/api/files/<id>` into a page by
// hand makes no link and opens nothing. Links stay within a workspace.
//
// A chat message (#951, modules/chat/chat-messages.ts chat_attachments) shows files the same
// way: to whoever may read its conversation, while the message is there,
// and never a file of an encrypted space, a protected page or a PIN journal.
//
// A link that its page no longer uses opens nothing (and is harmless); it
// goes with the page or the file (foreign keys). Moving the file to the
// trash hides it everywhere, as before.
import type { CommandRunner } from "@/modules/platform/command-runner";
import { z } from "zod";
import { audit, one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { fileLinksTable } from "./db-schema/file-links";
import { HttpError } from "@/modules/platform/http-error";
import { requirePage } from "@/modules/workspaces/permissions";
import { requireUnlocked, SHIELDED_FILE, shieldsCover } from "@/modules/page-locks/page-locks";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import type { Identity, Page } from "@/modules/shared/types";
import { type LinkedFile } from "./file-link-access";
export { type LinkedFile, readableThroughLink } from "./file-link-access";

type MediaCommand = Parameters<CommandRunner>[1];
const uuid = z.string().uuid();

export async function linkFile(fileId: string, pageId: string, userId: string | null) {
  await orm.insert(fileLinksTable).values({ file_id: fileId, page_id: pageId, created_by: userId }).onConflictDoNothing();
}

// The page a file is to be used on: the person may edit it, it is not
// locked, behind a PIN or end-to-end encrypted.
// The ids come straight from the request: parsed, never String()ed (a
// deeply nested array would overflow the stack in Array#join).
export async function linkTarget(user: Identity, pageId: MediaCommand["pageId"]) {
  const target = await requirePage(user, uuid.parse(pageId), true);
  if (target.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
  await requireUnlocked(user, target);
  if (await isEncryptedPage(target)) throw new HttpError(409, "Für verschlüsselte Seiten nicht verfügbar.");
  return target;
}

// A file this person may read, of the target's workspace and not of an
// encrypted space, linked to the target (nothing to link on its own page).
export async function linkReadableFile(user: Identity, fileId: MediaCommand["fileId"], target: Page) {
  const { readableFile } = await import("./file-access");
  const file = await readableFile(user, uuid.parse(fileId));
  // Raw: read as a Page.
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
export async function useFile(user: Identity, input: MediaCommand) {
  const target = await linkTarget(user, input.pageId);
  const file = await linkReadableFile(user, input.fileId, target);
  await audit(user.id, "file.used", target.id, file.id);
  return fileAnswer(file);
}
