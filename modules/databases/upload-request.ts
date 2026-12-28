// What POST /api/upload does with a file once it is on disk – shared by the
// single request (a multipart form streamed to disk, modules/files/multipart-stream.ts)
// and the upload in parts (POST /api/uploads/{id}/complete,
// modules/files/chunked-upload.ts, #862), so both answer alike. The fields are the
// form's: pageId (or purpose "page" with spaceId and parentId, or purpose
// "chat" with channelId, #951), purpose (cover, comment, e2ee, page,
// record, chat, version), rowId, fileId; with purpose "version" (#1659,
// modules/file-versions/file-versions.ts) the file replaces the content of fileId, and
// expectedVersion refuses it when another version came first; with purpose
// "record" (files dropped on a database view, #905) also fileField and
// createFileField.
import { isOneOf } from "@/modules/shared/is-one-of";
import { readFileSync, statSync, truncateSync } from "node:fs";
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { id, one, transaction } from "@/modules/platform/db";
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { filesTable } from "@/modules/platform/db-schema/files";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { createFilePage, filePagePlace } from "./file-pages";
import { fileContainers } from "@/modules/files/file-containers";
import { createFileRecord, fileFieldChoiceOf, resolveFileField } from "./file-records";
import { placeholderForUpload, storePlaceholder } from "@/modules/files/image-placeholders";
import { enforceQuota } from "@/modules/instance/workspace-quota";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { imageMimes } from "@/modules/ui/page-appearance";
import { storeUploadFile } from "@/modules/files/page-upload";
import { requireCommentRight, requirePage } from "@/modules/workspaces/permissions";
import { requireRow } from "@/modules/record-access/require-row";
import { uploadPath } from "@/modules/platform/storage";
import type { Identity } from "@/modules/shared/types";
import { sanitizeDriveName } from "@/modules/shared/file-name";
import { losesLocation, sanitizeFileName, stripLocationFile, uploadMime } from "@/modules/files/upload-safety";
import { reusableFile, sha256File } from "@/modules/files/file-hashes";
import { fileAnswer, linkFile } from "@/modules/files/file-links";
import { enforceUserStorage, maxUploadMbFor } from "@/modules/admin/user-limits";
import { uploadTooLarge } from "@/modules/files/upload-too-large";
import { pagesChanged } from "@/modules/workspaces/workspace-live";
import { requireModuleIn } from "@/modules/feature-modules/workspace-modules";

export { uploadTooLarge } from "@/modules/files/upload-too-large";
export type UploadFields = { get(name: string): string | undefined; has(name: string): boolean };
export type UploadedFile = { name: string; type: string; path: string; size: number; head: Buffer };

// The page a file goes to, with the rights for it.
export async function uploadTarget(user: Identity, fields: UploadFields) {
  // Attachments of comments (#450, modules/document-model/comment-extras.ts): whoever may
  // comment – read – the page, also when it is locked; a record's
  // comment also needs the record. Limits and checks as for any upload.
  if (fields.get("purpose") === "comment") {
    const p = await requirePage(user, z.string().uuid().parse(fields.get("pageId")));
    if (user.apiScope === "read") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
    await requireUnlocked(user, p);
    await requireCommentRight(user, p);
    if (fields.get("rowId")) await requireRow(user, p.id, z.uuid().parse(fields.get("rowId")));
    if (await isEncryptedPage(p)) throw new HttpError(409, "Anhänge an Kommentaren gibt es in verschlüsselten Bereichen nicht.");
    return { p, encrypted: false };
  }
  const p = await requirePage(user, z.string().uuid().parse(fields.get("pageId")), true);
  if (p.locked) throw new HttpError(409, "Seite ist schreibgeschützt");
  // Nothing into a page behind a journal PIN or a protection this session
  // has not opened (#950), as for every other change of it.
  await requireUnlocked(user, p);
  // Pages of encrypted spaces take only files the browser encrypted
  // (modules/auth/e2ee.ts encryptFile): no name, no type, no content to inspect.
  const encrypted = await isEncryptedPage(p);
  if (encrypted && fields.get("purpose") !== "e2ee") throw new HttpError(409, "Für verschlüsselte Seiten nicht verfügbar.");
  return { p, encrypted };
}

// A record for the file (#905): the database, its Files property (chosen,
// the only one, or a new one) – checked before the file is read.
async function recordTarget(user: Identity, fields: UploadFields) {
  const { p, encrypted } = await uploadTarget(user, fields);
  if (p.kind !== "database") throw new HttpError(400, "Einträge gibt es nur in Datenbanken.");
  if (encrypted) throw new HttpError(409, "Für verschlüsselte Seiten nicht verfügbar.");
  const choice = fileFieldChoiceOf((name) => fields.get(name));
  await resolveFileField(user, p, choice, true);
  return { p, choice };
}

// A new page for the file (#569, modules/databases/file-pages.ts): where it goes, a
// space and maybe a page in it.
export const uploadFilePlace = async (user: Identity, fields: UploadFields) =>
  await filePagePlace(user, { spaceId: fields.get("spaceId"), parentId: fields.get("parentId") || null });

// Fields sent before the file (the apps send pageId first): a page that
// refuses the upload does so before the file is read.
export async function checkUploadFields(user: Identity, fields: UploadFields) {
  if (fields.get("purpose") === "chat") {
    if (fields.has("channelId")) await fileContainers().chatUploadTarget(user, fields.get("channelId"));
  } else if (fields.get("purpose") === "page") {
    if (fields.has("spaceId")) await uploadFilePlace(user, fields);
  } else if (fields.get("purpose") === "record") {
    if (fields.has("pageId")) await recordTarget(user, fields);
  } else if (fields.get("purpose") === "version") {
    if (fields.has("fileId")) await versionTarget(user, fields);
  } else if (fields.has("pageId")) await uploadTarget(user, fields);
}

// A new version of a file (#1659, modules/file-versions/file-versions.ts): which one, and the
// version it is based on.
async function versionTarget(user: Identity, fields: UploadFields) {
  const fileId = z.uuid().parse(fields.get("fileId")).toLowerCase();
  const { page } = await fileContainers().requireVersionChange(user, fileId);
  const expected = fields.get("expectedVersion");
  return { fileId, page, expected: expected ? z.coerce.number().int().min(1).parse(expected) : null };
}

// The hash of a photo as it was sent: it may lose its location, and the same
// folder uploaded again is recognised by it (#1660, modules/folders/folder-tree.ts).
const sentHash = async (file: UploadedFile, mime: string) => (losesLocation(mime, file.head) ? await sha256File(file.path) : null);

const COVER_TYPES = "Bitte PNG, JPEG, GIF, WebP oder AVIF verwenden.";

// Everything that can be known before the file is sent (the start of an
// upload in parts): the size against the person's limit, the target's
// rights, the workspace's and the person's storage, a cover's type.
export async function checkUploadStart(user: Identity, fields: UploadFields, file: { size: number; type: string }) {
  const maxUpload = await maxUploadMbFor(user);
  if (file.size > maxUpload * 1024 * 1024) throw uploadTooLarge(maxUpload, user);
  if (fields.get("purpose") === "chat") {
    // A file straight into a conversation (#951, modules/chat/chat-files.ts).
    const channel = await fileContainers().chatUploadTarget(user, fields.get("channelId"));
    await enforceQuota(channel.workspace_id, file.size);
  } else if (fields.get("purpose") === "page") {
    const place = await uploadFilePlace(user, fields);
    await enforceQuota(place.workspaceId, file.size);
  } else if (fields.get("purpose") === "record") {
    const { p } = await recordTarget(user, fields);
    await enforceQuota(p.workspace_id, file.size);
  } else if (fields.get("purpose") === "version") {
    const { fileId, page } = await versionTarget(user, fields);
    const room = await fileContainers().versionRoom(fileId, file.size);
    await enforceQuota(page.workspace_id, room);
    return await enforceUserStorage(user, room);
  } else {
    const { p } = await uploadTarget(user, fields);
    await enforceQuota(p.workspace_id, file.size);
    if (fields.get("purpose") === "cover" && !isOneOf(imageMimes, file.type)) throw new HttpError(400, COVER_TYPES);
  }
  await enforceUserStorage(user, file.size);
}

// What a client that is no form adds (#1663, modules/webdav/webdav.ts): the saves of one
// session are one version and a content follows its name (modules/file-versions/file-versions.ts
// ReplaceOptions); keepSize: a photo that lost its location is as long as it
// was sent, since such clients compare the size and take another one for a
// broken transfer; driveName: a dot at the start of the name stays.
export type UploadOptions = { session?: string | null; sameName?: boolean; keepSize?: boolean; driveName?: boolean };
const cleanName = (name: string, options: UploadOptions) => (options.driveName && sanitizeDriveName(name)) || sanitizeFileName(name);
async function stripped(file: UploadedFile, mime: string, options: UploadOptions) {
  const sent = file.size;
  if (!(await stripLocationFile(file.path, mime))) return false;
  file.size = statSync(file.path).size;
  if (options.keepSize && file.size < sent) {
    // Zeros after the picture's end: every reader stops there.
    truncateSync(file.path, sent);
    file.size = sent;
  }
  return true;
}
// The file into its place: the answer of POST /api/upload.
export async function acceptUpload(user: Identity, fields: UploadFields, file: UploadedFile | null, options: UploadOptions = {}) {
  const maxUpload = await maxUploadMbFor(user);
  if (fields.get("purpose") === "chat") {
    // A file straight into a conversation (#951, modules/chat/chat-files.ts): no
    // page, readable for the conversation's readers once a message shows it.
    const { chatUploadTarget, storeChatUpload } = fileContainers();
    const channel = await chatUploadTarget(user, fields.get("channelId"));
    if (!file) throw new HttpError(400, "Datei fehlt.");
    return await storeChatUpload(user, channel, file);
  }
  if (fields.get("purpose") === "page") {
    const place = await uploadFilePlace(user, fields);
    if (!file) throw new HttpError(400, "Datei fehlt.");
    if (file.size > maxUpload * 1024 * 1024) throw uploadTooLarge(maxUpload, user);
    await enforceQuota(place.workspaceId, file.size);
    await enforceUserStorage(user, file.size);
    const fid = id();
    const mime = uploadMime(file.type, file.name, file.head);
    if (await stripLocationFile(file.path, mime)) file.size = statSync(file.path).size;
    const name = sanitizeFileName(file.name);
    // Page and file in one transaction (checked again with the insert).
    const page = await createFilePage(user, place, { id: fid, name, mime, size: file.size, path: file.path });
    const placeholder = await placeholderForUpload(fid, mime, page.pageId, { size: file.size, read: () => readFileSync(uploadPath(fid)) });
    return {
      id: fid,
      url: `/api/files/${fid}`,
      name,
      mime,
      ...(!!placeholder && { placeholder }),
      page: { id: page.pageId, title: page.title, spaceId: place.spaceId, parentId: place.parentId },
    };
  }
  if (fields.get("purpose") === "version") {
    const { fileId, page, expected } = await versionTarget(user, fields);
    if (!file) throw new HttpError(400, "Datei fehlt.");
    if (file.size > maxUpload * 1024 * 1024) throw uploadTooLarge(maxUpload, user);
    const room = await fileContainers().versionRoom(fileId, file.size);
    await enforceQuota(page.workspace_id, room);
    await enforceUserStorage(user, room);
    if (await isEncryptedPage(page)) {
      // Encrypted on the device (#1662): nothing to look into.
      if (file.head.subarray(0, 4).toString("latin1") !== "FPX2") throw new HttpError(400, "Ungültige Eingabe.");
      const cipher = await fileContainers().fileCipher(user, page, fields.get("cipher"));
      return await fileContainers().replaceFileContent(user, fileId, { path: file.path, name: "encrypted.bin", mime: "application/octet-stream", size: file.size }, { expected, cipher });
    }
    // The same checks as for any upload: the type from the content, no
    // location in photos, a clean name.
    const mime = uploadMime(file.type, file.name, file.head);
    const sent = await sentHash(file, mime);
    const changed = await stripped(file, mime, options);
    return await fileContainers().replaceFileContent(user, fileId, { path: file.path, name: cleanName(file.name, options), mime, size: file.size, sourceSha256: changed ? sent : null }, { expected, session: options.session, sameName: options.sameName });
  }
  if (fields.get("purpose") === "record") {
    const { p, choice } = await recordTarget(user, fields);
    if (!file) throw new HttpError(400, "Datei fehlt.");
    if (file.size > maxUpload * 1024 * 1024) throw uploadTooLarge(maxUpload);
    const mime = uploadMime(file.type, file.name, file.head);
    if (await stripLocationFile(file.path, mime)) file.size = statSync(file.path).size;
    const name = sanitizeFileName(file.name);
    // The same file already in the workspace (#947): a record for it, nothing stored.
    const sha256 = await sha256File(file.path);
    const existing = await reusableFile(user, p, { sha256, name, size: file.size });
    if (existing) {
      const made = await transaction(async () => {
        if (existing.page_id !== p.id) await linkFile(existing.id, p.id, user.id);
        return await createFileRecord(user, p, { id: existing.id, name: existing.name }, choice);
      }, user);
      return { ...fileAnswer(existing), reused: true, record: { pageId: p.id, rowId: made.rowId, fileField: made.fileField } };
    }
    await enforceQuota(p.workspace_id, file.size);
    await enforceUserStorage(user, file.size);
    const fid = id();
    // File and record in one transaction: a refused record leaves no file.
    let made = { rowId: "", fileField: "" };
    await storeUploadFile(
      user,
      { workspace_id: p.workspace_id, create: async () => ((made = await createFileRecord(user, p, { id: fid, name, mime }, choice)), p.id) },
      { id: fid, name, mime, size: file.size, path: file.path, sha256 },
    );
    const placeholder = await placeholderForUpload(fid, mime, p.id, { size: file.size, read: () => readFileSync(uploadPath(fid)) });
    return { id: fid, url: `/api/files/${fid}`, name, mime, ...(!!placeholder && { placeholder }), record: { pageId: p.id, rowId: made.rowId, fileField: made.fileField } };
  }
  const { p, encrypted } = await uploadTarget(user, fields);
  const pageId = p.id;
  if (!file) throw new HttpError(400, "Datei fehlt.");
  const purpose = fields.get("purpose") ?? null;
  if (file.size > maxUpload * 1024 * 1024) throw uploadTooLarge(maxUpload, user);
  await enforceQuota(p.workspace_id, file.size);
  await enforceUserStorage(user, file.size);
  if (purpose === "cover" && !isOneOf(imageMimes, file.type)) throw new HttpError(400, COVER_TYPES);
  // Uploaded later of a picture or file added offline (#370): the
  // document refers to it by the id the device chose; sent again, the
  // stored file answers (claimFileId below).
  const claimed = fields.has("fileId") ? await claimFileId(user, p.id, fields.get("fileId")) : null;
  if (claimed?.existing) return { id: claimed.id, url: `/api/files/${claimed.id}`, name: claimed.existing.name, mime: claimed.existing.mime };
  const fid = claimed?.id ?? id();
  // The type must match the content (its first bytes); photos lose
  // their location (rewritten on disk only when they have one).
  const sealedFolder = encrypted && p.kind === "folder";
  if (encrypted && file.head.subarray(0, 4).toString("latin1") !== (sealedFolder ? "FPX2" : "FPX1")) throw new HttpError(400, "Ungültige Eingabe.");
  const mime = encrypted ? "application/octet-stream" : uploadMime(file.type, file.name, file.head);
  // Into a folder (#1658, modules/folders/folders.ts): a file of its own there, whatever
  // else the workspace has. A cover or a comment's attachment is not an
  // entry of the folder.
  const folder = p.kind === "folder" && !encrypted && !purpose;
  // Into an encrypted folder (#1662, modules/encrypted-folders/e2ee-folders.ts): under the id its
  // content is bound to, with its encrypted name.
  if (sealedFolder && !claimed) throw new HttpError(400, "Ungültige Eingabe.");
  const cipher = sealedFolder ? await fileContainers().fileCipher(user, p, fields.get("cipher")) : undefined;
  const sent = folder ? await sentHash(file, mime) : null;
  const changed = !encrypted && (await stripped(file, mime, options));
  const name = encrypted ? "encrypted.bin" : cleanName(file.name, options);
  const sha256 = await sha256File(file.path);
  if (folder || sealedFolder) await requireModuleIn("folders", p.workspace_id);
  // The same file already in the workspace, readable by the uploader
  // (#947, modules/files/file-hashes.ts): used here instead of a second copy. Not for
  // a comment's attachment (its own upload, modules/document-model/comment-extras.ts), a file
  // the device named (offline, #370) or an encrypted page.
  // `ownFile`: the caller needs a file of the page itself – notebook
  // pictures, PDF clips and tape-card decks only show their page's own
  // files (modules/notebooks/ui/notebook-media.ts uploadToPage); a file of the page is
  // still reused, another page's is stored again.
  if (!encrypted && !claimed && !folder && purpose !== "comment") {
    const existing = await reusableFile(user, p, { sha256, name, size: file.size });
    if (existing && (existing.page_id === p.id || fields.get("ownFile") !== "1")) {
      if (existing.page_id !== p.id) await linkFile(existing.id, p.id, user.id);
      return { ...fileAnswer(existing), reused: true };
    }
  }
  // Checked again with the insert (parallel uploads, modules/files/page-upload.ts).
  await storeUploadFile(user, p, { id: fid, name, mime, size: file.size, path: file.path, sha256, sourceSha256: changed ? sent : null, folder: folder || sealedFolder, cipher });
  // The size and blurred picture shown while the image loads; encrypted
  // files are never looked into.
  let placeholder = null;
  if (sealedFolder) pagesChanged([pageId]);
  if (encrypted) await storePlaceholder(fid, null);
  else placeholder = await placeholderForUpload(fid, mime, pageId, { size: file.size, read: () => readFileSync(uploadPath(fid)) });
  if (folder) {
    pagesChanged([pageId]);
    // The name it has there (modules/folders/folder-names.ts).
    const stored = await one<{ name: string }>("SELECT name FROM files WHERE id=?", fid);
    return { id: fid, url: `/api/files/${fid}`, name: stored?.name || name, mime, ...(!!placeholder && { placeholder }), folder: { id: pageId, title: p.title } };
  }
  return { id: fid, url: `/api/files/${fid}`, name, mime, ...(!!placeholder && { placeholder }) };
}

// A file id from the device (an upload made offline, #370, the other ids:
// modules/offline/client-ids.ts): the picture is in the document under
// /api/files/<id> before it is uploaded. Taken only when it is a UUID nobody
// uses yet; `existing`: this person's upload of this page arrived already.
export async function claimFileId(
  user: Identity,
  pageId: string,
  raw: ReturnType<UploadFields["get"]>,
): Promise<{ id: string; existing: Pick<typeof filesTable.$inferSelect, "name" | "mime"> | null }> {
  const fid = z.string().uuid().parse(raw).toLowerCase();
  const [file] = await orm
    .select({ page_id: filesTable.page_id, created_by: filesTable.created_by, name: filesTable.name, mime: filesTable.mime })
    .from(filesTable)
    .where(eq(filesTable.id, fid))
    .limit(1);
  if (!file) return { id: fid, existing: null };
  // Replaced by a new version meanwhile (#1659): the first upload counts.
  const own = file.created_by === user.id || !!(await one("SELECT 1 FROM file_versions WHERE file_id=? AND created_by=?", fid, user.id));
  if (file.page_id === pageId && own) return { id: fid, existing: { name: file.name, mime: file.mime } };
  throw new HttpError(409, "Diese Kennung ist bereits vergeben.");
}
