// What POST /api/upload does with a file once it is on disk – shared by the
// single request (a multipart form streamed to disk, lib/multipart-stream.ts)
// and the upload in parts (POST /api/uploads/{id}/complete,
// lib/chunked-upload.ts, #862), so both answer alike. The fields are the
// form's: pageId (or purpose "page" with spaceId and parentId, or purpose
// "chat" with channelId, #951), purpose (cover, comment, e2ee, page,
// record, chat, version), rowId, fileId; with purpose "version" (#1659,
// lib/file-versions.ts) the file replaces the content of fileId, and
// expectedVersion refuses it when another version came first; with purpose
// "record" (files dropped on a database view, #905) also fileField and
// createFileField.
import { readFileSync, statSync, truncateSync } from "node:fs";
import { z } from "zod";
import { HttpError } from "./auth";
import { claimFileId } from "./client-ids";
import { id, one, transaction } from "./db";
import { isEncryptedPage } from "./e2ee-server";
import { createFilePage, filePagePlace } from "./file-pages";
import { createFileRecord, fileFieldChoiceOf, resolveFileField } from "./file-records";
import { placeholderForUpload, placeholdersFor, storePlaceholder } from "./image-placeholders";
import { enforceQuota } from "./instance-ops";
import { requireUnlocked } from "./journal-extras";
import { imageMimes } from "./page-appearance";
import { storeUploadFile } from "./page-upload";
import { requireCommentRight, requirePage } from "./permissions";
import { requireRow } from "./row-documents";
import { uploadPath } from "./storage";
import type { Identity } from "./types";
import { sanitizeDriveName } from "./file-name";
import { hasLocation, sanitizeFileName, stripLocationFile, uploadMime } from "./upload-safety";
import { reusableFile, sha256File } from "./file-hashes";
import { fileAnswer, linkFile } from "./file-links";
import { enforceUserStorage, maxUploadMbFor } from "./user-limits";
import { pagesChanged } from "./workspace-live";
import { requireModuleIn } from "./workspace-modules";

export type UploadFields = { get(name: string): string | undefined; has(name: string): boolean };
export type UploadedFile = { name: string; type: string; path: string; size: number; head: Buffer };

// The refusal names the limit and who can raise it: an administrator
// learns where (Administration → Grenzen & Aufbewahrung), everybody else
// that the administration can.
export const uploadTooLarge = (maxUploadMb: number, user?: Pick<Identity, "isAdmin">) =>
  new HttpError(
    413,
    user?.isAdmin
      ? `Die Datei ist zu groß: Du kannst Dateien bis ${maxUploadMb} MB hochladen. Erhöhen kannst du die Grenze unter Einstellungen → Instanz → Grenzen & Aufbewahrung (Größte Datei beim Hochladen).`
      : `Die Datei ist zu groß: Du kannst Dateien bis ${maxUploadMb} MB hochladen. Die Administration kann diese Grenze erhöhen.`,
  );

// The page a file goes to, with the rights for it.
export async function uploadTarget(user: Identity, fields: UploadFields) {
  // Attachments of comments (#450, lib/comment-extras.ts): whoever may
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
  // (lib/e2ee.ts encryptFile): no name, no type, no content to inspect.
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

// A new page for the file (#569, lib/file-pages.ts): where it goes, a
// space and maybe a page in it.
export const uploadFilePlace = async (user: Identity, fields: UploadFields) =>
  await filePagePlace(user, { spaceId: fields.get("spaceId"), parentId: fields.get("parentId") || null });

// Fields sent before the file (the apps send pageId first): a page that
// refuses the upload does so before the file is read.
export async function checkUploadFields(user: Identity, fields: UploadFields) {
  if (fields.get("purpose") === "chat") {
    if (fields.has("channelId")) await (await import("./chat-files")).chatUploadTarget(user, fields.get("channelId"));
  } else if (fields.get("purpose") === "page") {
    if (fields.has("spaceId")) await uploadFilePlace(user, fields);
  } else if (fields.get("purpose") === "record") {
    if (fields.has("pageId")) await recordTarget(user, fields);
  } else if (fields.get("purpose") === "version") {
    if (fields.has("fileId")) await versionTarget(user, fields);
  } else if (fields.has("pageId")) await uploadTarget(user, fields);
}

// A new version of a file (#1659, lib/file-versions.ts): which one, and the
// version it is based on.
async function versionTarget(user: Identity, fields: UploadFields) {
  const { requireVersionChange } = await import("./file-versions");
  const fileId = z.uuid().parse(fields.get("fileId")).toLowerCase();
  const { page } = await requireVersionChange(user, fileId);
  const expected = fields.get("expectedVersion");
  return { fileId, page, expected: expected ? z.coerce.number().int().min(1).parse(expected) : null };
}
// What it would add at most: without earlier versions kept, the content it
// replaces goes. Checked again, exactly, with the change itself.
async function versionRoom(fileId: string, size: number) {
  const { fileRow, versionLimits } = await import("./file-versions");
  return (await versionLimits()).max ? size : Math.max(0, size - Number((await fileRow(fileId))?.size || 0));
}

// The hash of a photo as it was sent: it may lose its location, and the same
// folder uploaded again is recognised by it (#1660, lib/folder-tree.ts).
const sentHash = async (file: UploadedFile, mime: string) => (hasLocation(file.path, mime) ? await sha256File(file.path) : null);

const COVER_TYPES = "Bitte PNG, JPEG, GIF, WebP oder AVIF verwenden.";

// Everything that can be known before the file is sent (the start of an
// upload in parts): the size against the person's limit, the target's
// rights, the workspace's and the person's storage, a cover's type.
export async function checkUploadStart(user: Identity, fields: UploadFields, file: { size: number; type: string }) {
  const maxUpload = await maxUploadMbFor(user);
  if (file.size > maxUpload * 1024 * 1024) throw uploadTooLarge(maxUpload, user);
  if (fields.get("purpose") === "chat") {
    // A file straight into a conversation (#951, lib/chat-files.ts).
    const channel = await (await import("./chat-files")).chatUploadTarget(user, fields.get("channelId"));
    await enforceQuota(channel.workspace_id, file.size);
  } else if (fields.get("purpose") === "page") {
    const place = await uploadFilePlace(user, fields);
    await enforceQuota(place.workspaceId, file.size);
  } else if (fields.get("purpose") === "record") {
    const { p } = await recordTarget(user, fields);
    await enforceQuota(p.workspace_id, file.size);
  } else if (fields.get("purpose") === "version") {
    const { fileId, page } = await versionTarget(user, fields);
    const room = await versionRoom(fileId, file.size);
    await enforceQuota(page.workspace_id, room);
    return await enforceUserStorage(user, room);
  } else {
    const { p } = await uploadTarget(user, fields);
    await enforceQuota(p.workspace_id, file.size);
    if (fields.get("purpose") === "cover" && !imageMimes.includes(file.type as (typeof imageMimes)[number])) throw new HttpError(400, COVER_TYPES);
  }
  await enforceUserStorage(user, file.size);
}

// What a client that is no form adds (#1663, lib/webdav.ts): the saves of one
// session are one version and a content follows its name (lib/file-versions.ts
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

// The size and blurred picture of a file that is there already, so that a
// picture uploaded again holds its place like the first time.
async function knownPlaceholder(user: Identity, fileId: string) {
  const placeholder = (await placeholdersFor(user, [fileId]))[fileId];
  return placeholder ? { placeholder } : {};
}

// The file into its place: the answer of POST /api/upload.
export async function acceptUpload(user: Identity, fields: UploadFields, file: UploadedFile | null, options: UploadOptions = {}) {
  const maxUpload = await maxUploadMbFor(user);
  if (fields.get("purpose") === "chat") {
    // A file straight into a conversation (#951, lib/chat-files.ts): no
    // page, readable for the conversation's readers once a message shows it.
    const { chatUploadTarget, storeChatUpload } = await import("./chat-files");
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
      ...(placeholder ? { placeholder } : {}),
      page: { id: page.pageId, title: page.title, spaceId: place.spaceId, parentId: place.parentId },
    };
  }
  if (fields.get("purpose") === "version") {
    const { fileId, page, expected } = await versionTarget(user, fields);
    if (!file) throw new HttpError(400, "Datei fehlt.");
    if (file.size > maxUpload * 1024 * 1024) throw uploadTooLarge(maxUpload, user);
    const room = await versionRoom(fileId, file.size);
    await enforceQuota(page.workspace_id, room);
    await enforceUserStorage(user, room);
    if (await isEncryptedPage(page)) {
      // Encrypted on the device (#1662): nothing to look into.
      if (file.head.subarray(0, 4).toString("latin1") !== "FPX2") throw new HttpError(400, "Ungültige Eingabe.");
      const { ENCRYPTED_FILE, fileCipher } = await import("./e2ee-folders");
      const cipher = await fileCipher(user, page, fields.get("cipher"));
      return await (await import("./file-versions")).replaceFileContent(user, fileId, { path: file.path, name: ENCRYPTED_FILE, mime: "application/octet-stream", size: file.size }, { expected, cipher });
    }
    // The same checks as for any upload: the type from the content, no
    // location in photos, a clean name.
    const mime = uploadMime(file.type, file.name, file.head);
    const sent = await sentHash(file, mime);
    const changed = await stripped(file, mime, options);
    const { replaceFileContent } = await import("./file-versions");
    return await replaceFileContent(user, fileId, { path: file.path, name: cleanName(file.name, options), mime, size: file.size, sourceSha256: changed ? sent : null }, { expected, session: options.session, sameName: options.sameName });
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
      return { ...fileAnswer(existing), ...(await knownPlaceholder(user, existing.id)), reused: true, record: { pageId: p.id, rowId: made.rowId, fileField: made.fileField } };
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
    return { id: fid, url: `/api/files/${fid}`, name, mime, ...(placeholder ? { placeholder } : {}), record: { pageId: p.id, rowId: made.rowId, fileField: made.fileField } };
  }
  const { p, encrypted } = await uploadTarget(user, fields);
  const pageId = p.id;
  if (!file) throw new HttpError(400, "Datei fehlt.");
  const purpose = fields.get("purpose") ?? null;
  if (file.size > maxUpload * 1024 * 1024) throw uploadTooLarge(maxUpload, user);
  await enforceQuota(p.workspace_id, file.size);
  await enforceUserStorage(user, file.size);
  if (purpose === "cover" && !imageMimes.includes(file.type as (typeof imageMimes)[number])) throw new HttpError(400, COVER_TYPES);
  // Uploaded later of a picture or file added offline (#370): the
  // document refers to it by the id the device chose; sent again, the
  // stored file answers (lib/client-ids.ts).
  const claimed = fields.has("fileId") ? await claimFileId(user, p.id, fields.get("fileId")) : null;
  if (claimed?.existing) return { id: claimed.id, url: `/api/files/${claimed.id}`, name: claimed.existing.name, mime: claimed.existing.mime };
  const fid = claimed?.id ?? id();
  // The type must match the content (its first bytes); photos lose
  // their location (rewritten on disk only when they have one).
  const sealedFolder = encrypted && p.kind === "folder";
  if (encrypted && file.head.subarray(0, 4).toString("latin1") !== (sealedFolder ? "FPX2" : "FPX1")) throw new HttpError(400, "Ungültige Eingabe.");
  const mime = encrypted ? "application/octet-stream" : uploadMime(file.type, file.name, file.head);
  // Into a folder (#1658, lib/folders.ts): a file of its own there, whatever
  // else the workspace has. A cover or a comment's attachment is not an
  // entry of the folder.
  const folder = p.kind === "folder" && !encrypted && !purpose;
  // Into an encrypted folder (#1662, lib/e2ee-folders.ts): under the id its
  // content is bound to, with its encrypted name.
  if (sealedFolder && !claimed) throw new HttpError(400, "Ungültige Eingabe.");
  const cipher = sealedFolder ? await (await import("./e2ee-folders")).fileCipher(user, p, fields.get("cipher")) : undefined;
  const sent = folder ? await sentHash(file, mime) : null;
  const changed = !encrypted && (await stripped(file, mime, options));
  const name = encrypted ? "encrypted.bin" : cleanName(file.name, options);
  const sha256 = await sha256File(file.path);
  if (folder || sealedFolder) await requireModuleIn("folders", p.workspace_id);
  // The same file already in the workspace, readable by the uploader
  // (#947, lib/file-hashes.ts): used here instead of a second copy. Not for
  // a comment's attachment (its own upload, lib/comment-extras.ts), a file
  // the device named (offline, #370) or an encrypted page.
  if (!encrypted && !claimed && !folder && purpose !== "comment") {
    const existing = await reusableFile(user, p, { sha256, name, size: file.size });
    if (existing) {
      if (existing.page_id !== p.id) await linkFile(existing.id, p.id, user.id);
      return { ...fileAnswer(existing), ...(await knownPlaceholder(user, existing.id)), reused: true };
    }
  }
  // Checked again with the insert (parallel uploads, lib/page-upload.ts).
  await storeUploadFile(user, p, { id: fid, name, mime, size: file.size, path: file.path, sha256, sourceSha256: changed ? sent : null, folder: folder || sealedFolder, cipher });
  // The size and blurred picture shown while the image loads; encrypted
  // files are never looked into.
  let placeholder = null;
  if (sealedFolder) pagesChanged([pageId]);
  if (encrypted) await storePlaceholder(fid, null);
  else placeholder = await placeholderForUpload(fid, mime, pageId, { size: file.size, read: () => readFileSync(uploadPath(fid)) });
  if (folder) {
    pagesChanged([pageId]);
    // The name it has there (lib/folder-names.ts).
    const stored = await one<{ name: string }>("SELECT name FROM files WHERE id=?", fid);
    return { id: fid, url: `/api/files/${fid}`, name: stored?.name || name, mime, ...(placeholder ? { placeholder } : {}), folder: { id: pageId, title: p.title } };
  }
  return { id: fid, url: `/api/files/${fid}`, name, mime, ...(placeholder ? { placeholder } : {}) };
}
