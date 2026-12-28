// Folders in end-to-end encrypted spaces (#1662). Like every folder
// (modules/folders/folders.ts) a page of the kind "folder" whose files are marked with
// files.in_folder – but the server knows neither what they hold nor what
// they are called: the content is a ciphertext the browser made
// (modules/auth/e2ee.ts encryptFolderFile), files.name is always "encrypted.bin", and
// name, type and size lie encrypted in files.cipher, the small picture of a
// photo in e2ee_file_thumbs. So the browser sorts, filters, searches, names
// and previews (modules/encrypted-folders/ui/encrypted-folder.tsx); here it only gets the
// folder's whole list.
//
// Content and name are bound to the space and the file's id, not to the
// folder: moving within the space changes no ciphertext. Into another space
// a file goes only through the browser, decrypted and encrypted anew.
// Links to collect files, the network drive and office editing need a server
// that reads the files and refuse these folders, as do share links, ZIP
// downloads and exports made on the server.
import { z } from "zod";
import type { CommandRunner } from "@/modules/platform/command-runner";
import { all, audit, one, run, sql, transaction } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { FILES_BULK_MAX } from "@/modules/shared/bulk-limits";
import { encryptedSpace, requireHolder, type SpaceFlags } from "@/modules/auth/e2ee-server";
import { folderEdited, NOT_A_FOLDER, NOT_IN_FOLDER } from "@/modules/folders/folders";
import { assertSharingRight, pageRole, requirePage } from "@/modules/workspaces/permissions";
import { pagesChanged } from "@/modules/workspaces/workspace-live";
import { moduleOffIn, requireModuleIn } from "@/modules/feature-modules/workspace-modules";
import type { Identity, Page } from "@/modules/shared/types";

export const ENCRYPTED_FILE = "encrypted.bin";
export const KEY_RENEWED = "Der Schlüssel des Bereichs wurde erneuert. Bitte neu laden.";
// More than this in one folder: the browser says so and shows the newest.
export const ENCRYPTED_FOLDER_MAX = 5000;
const THUMBS_AT_ONCE = 60;
const uuid = z.string().uuid();
type CommandInput = Parameters<CommandRunner>[1];

// {"v": key version, "d": base64} (modules/auth/e2ee.ts encryptFileMeta, encryptThumb).
const sealed = z.strictObject({ v: z.number().int(), d: z.string().regex(/^[A-Za-z0-9+/]+={0,2}$/) });
const cipherText = (max: number) =>
  z
    .string()
    .max(max)
    .refine((value) => {
      try {
        return sealed.safeParse(JSON.parse(value)).success;
      } catch {
        return false;
      }
    }, "Ungültige Eingabe.");
const metaCipher = cipherText(4000);
const thumbCipher = cipherText(60_000);

export type EncryptedFolderFile = {
  id: string;
  version: number;
  // Of the ciphertext; the real size is in `cipher`.
  size: number;
  createdAt: string;
  createdBy: { id: string; name: string } | null;
  cipher: string;
  thumb: boolean;
};
export type EncryptedFolderListing = {
  pageId: string;
  spaceId: string;
  files: EncryptedFolderFile[];
  total: number;
  canEdit: boolean;
  blocked?: "read-only" | "locked" | "off";
};

async function requireEncryptedFolder(user: Identity, pageId: CommandInput[string], write = false): Promise<{ page: Page; space: SpaceFlags }> {
  const page = await requirePage(user, uuid.parse(pageId), write);
  const space = await encryptedSpace(page.space_id);
  if (!space) throw new HttpError(400, "Keine verschlüsselte Seite.");
  if (page.kind !== "folder") throw new HttpError(400, NOT_A_FOLDER);
  if (write) {
    if (user.apiScope === "read") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
    if (page.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
  }
  return { page, space };
}

// What the browser encrypted of a file, made with the space's current key.
export async function fileCipher(user: Identity, page: Pick<Page, "space_id">, value: CommandInput[string]): Promise<string> {
  const space = (await encryptedSpace(page.space_id))!;
  await requireHolder(user, space);
  const cipher = metaCipher.parse(value);
  if (JSON.parse(cipher).v !== space.key_version) throw new HttpError(409, KEY_RENEWED);
  return cipher;
}

// GET /api/e2ee/pages/<id>/folder.
export async function listEncryptedFolder(user: Identity, pageId: string): Promise<EncryptedFolderListing> {
  const { page, space } = await requireEncryptedFolder(user, pageId);
  const rows = await all<{ id: string; version: number; size: number; created_at: string; created_by: string | null; person: string | null; cipher: string; thumb: number }>(
    `SELECT f.id,f.version,f.size,f.created_at,f.created_by,u.name person,f.cipher,(SELECT COUNT(*) FROM e2ee_file_thumbs t WHERE t.file_id=f.id) thumb
     FROM files f LEFT JOIN users u ON u.id=f.created_by WHERE f.page_id=? AND f.in_folder=1 AND f.deleted_at IS NULL AND f.cipher IS NOT NULL ORDER BY f.created_at DESC,f.id LIMIT ?`,
    page.id,
    ENCRYPTED_FOLDER_MAX,
  );
  const total = await one<{ n: number }>("SELECT COUNT(*) n FROM files WHERE page_id=? AND in_folder=1 AND deleted_at IS NULL AND cipher IS NOT NULL", page.id);
  const role = await pageRole(user, page);
  const writes = (role === "editor" || role === "owner") && user.apiScope !== "read";
  const blocked = !writes ? ("read-only" as const) : page.locked ? ("locked" as const) : (await moduleOffIn("folders", page.workspace_id)) ? ("off" as const) : null;
  return {
    pageId: page.id,
    spaceId: space.id,
    files: rows.map((f) => ({
      id: f.id,
      version: Number(f.version),
      size: Number(f.size || 0),
      createdAt: f.created_at,
      createdBy: f.created_by ? { id: f.created_by, name: f.person || "" } : null,
      cipher: f.cipher,
      thumb: Number(f.thumb) > 0,
    })),
    total: Number(total?.n || 0),
    canEdit: !blocked,
    ...(!!blocked && { blocked }),
  };
}

// GET /api/e2ee/pages/<id>/thumbs?ids=…: the encrypted pictures of files in
// this folder, several at once.
export async function encryptedThumbs(user: Identity, pageId: string, ids: string): Promise<{ thumbs: Record<string, string> }> {
  const { page } = await requireEncryptedFolder(user, pageId);
  const wanted = z.array(uuid).max(THUMBS_AT_ONCE).parse(ids.split(",").filter(Boolean));
  if (!wanted.length) return { thumbs: {} };
  const rows = await all<{ file_id: string; data: Uint8Array }>(
    `SELECT t.file_id,t.data FROM e2ee_file_thumbs t JOIN files f ON f.id=t.file_id WHERE f.page_id=? AND f.deleted_at IS NULL AND t.file_id IN ${sql.jsonValues()}`,
    page.id,
    JSON.stringify(wanted),
  );
  return { thumbs: Object.fromEntries(rows.map((r) => [r.file_id, Buffer.from(r.data).toString("utf8")])) };
}

// e2ee.file.meta: another name (`cipher`), and the picture of the content
// (`thumb`, null: none).
export async function setFileMeta(user: Identity, input: CommandInput, after: (() => void)[]) {
  const { page } = await requireEncryptedFolder(user, input.pageId, true);
  await requireModuleIn("folders", page.workspace_id);
  const fileId = uuid.parse(input.fileId);
  const cipher = input.cipher === undefined ? null : await fileCipher(user, page, input.cipher);
  const thumb = input.thumb === undefined ? undefined : z.nullable(thumbCipher).parse(input.thumb);
  // The content the picture was drawn from, not one that came after it.
  const version = z.number().int().min(1).optional().parse(input.version);
  return await transaction(async () => {
    const file = await one<{ id: string; version: number }>(
      `SELECT id,version FROM files WHERE id=? AND page_id=? AND in_folder=1 AND cipher IS NOT NULL AND deleted_at IS NULL${sql.forUpdate()}`,
      fileId,
      page.id,
    );
    if (!file) throw new HttpError(404, "Datei fehlt.");
    if (version !== undefined && version !== Number(file.version)) throw new HttpError(409, "Die Datei wurde inzwischen von jemand anderem geändert. Lade sie neu und versuche es noch einmal.");
    if (cipher) {
      await run("UPDATE files SET cipher=? WHERE id=?", cipher, file.id);
      await audit(user.id, "file.renamed", file.id);
    }
    if (thumb === null) await run("DELETE FROM e2ee_file_thumbs WHERE file_id=?", file.id);
    else if (thumb) await run("INSERT INTO e2ee_file_thumbs(file_id,data) VALUES(?,?) ON CONFLICT(file_id) DO UPDATE SET data=excluded.data", file.id, Buffer.from(thumb, "utf8"));
    await folderEdited(user, page.id);
    after.push(() => pagesChanged([page.id]));
    return { ok: true };
  }, user);
}

// e2ee.file.move: files of folders into another folder of the same encrypted
// space (`pageId`), all or none. No ciphertext changes.
export async function moveEncryptedFiles(user: Identity, input: CommandInput, after: (() => void)[]) {
  const { page: target } = await requireEncryptedFolder(user, input.pageId, true);
  if (Array.isArray(input.fileIds) && input.fileIds.length > FILES_BULK_MAX) throw new HttpError(400, "Höchstens 500 Dateien auf einmal.");
  const ids = [...new Set(z.array(uuid).min(1).max(FILES_BULK_MAX).parse(input.fileIds))];
  await requireModuleIn("folders", target.workspace_id);
  return await transaction(async () => {
    const files = await all<{ id: string; page_id: string | null; in_folder: number }>(
      `SELECT id,page_id,in_folder FROM files WHERE deleted_at IS NULL AND id IN ${sql.jsonValues()}${sql.forUpdate()}`,
      JSON.stringify(ids),
    );
    const signal = new Set<string>();
    const checked = new Set<string>();
    for (const file of files) {
      if (!file.page_id) throw new HttpError(404, "Datei fehlt.");
      if (checked.has(file.page_id)) continue;
      const source = await one<Page>("SELECT * FROM pages WHERE id=?", file.page_id);
      if (!source || source.deleted_at || !(await pageRole(user, source))) throw new HttpError(404, "Datei fehlt.");
      if (source.space_id !== target.space_id) throw new HttpError(409, "Für verschlüsselte Seiten nicht verfügbar.");
      if (source.kind !== "folder") throw new HttpError(409, NOT_IN_FOLDER);
      await requireEncryptedFolder(user, source.id, true);
      await assertSharingRight(user, source);
      checked.add(source.id);
    }
    if (files.length !== ids.length) throw new HttpError(404, "Datei fehlt.");
    for (const file of files) {
      if (!file.in_folder) throw new HttpError(409, NOT_IN_FOLDER);
      if (file.page_id === target.id) continue;
      await run("UPDATE files SET page_id=? WHERE id=?", target.id, file.id);
      await audit(user.id, "file.moved", file.id, `${file.page_id} → ${target.id}`);
      signal.add(file.page_id!);
    }
    if (signal.size) signal.add(target.id);
    for (const id of signal) await folderEdited(user, id);
    after.push(() => pagesChanged(signal));
    return { ok: true, targetId: target.id, files: files.length };
  }, user);
}
