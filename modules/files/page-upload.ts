// Stores an upload of a page (POST /api/upload, images from the image
// search): the workspace quota and the person's storage are checked again
// together with the insert, in one transaction, so parallel uploads take
// turns (enforceQuota, enforceUserStorage) instead of all passing against
// the same "used". Checks before reading the body only refuse early. A
// refused upload leaves no file behind.
// Large uploads (modules/files/multipart-stream.ts) arrive as a temporary file:
// storeUploadFile moves it into place instead of writing bytes.
import { copyFileSync, linkSync, mkdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { audit, nowText, onTransactionRollback, run, transaction } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { filesTable } from "@/modules/platform/db-schema/files";
import { enforceQuota } from "@/modules/instance/workspace-quota";
import { enforceUserStorage } from "@/modules/admin/user-limits";
import type { Identity, Page } from "@/modules/shared/types";
import { publishUpload, unpublishUpload, uploadPath, uploadsDir } from "@/modules/platform/storage";
import { fileContainers } from "./file-containers";
import { sha256Buffer, sha256File } from "./file-hashes";

// The page a file belongs to: an existing one, or one made for it in the
// same transaction, after the quota checks (a page made from a file,
// modules/databases/file-pages.ts) – a refusal leaves neither page nor file.
export type UploadOwner = Pick<Page, "id" | "workspace_id"> | { workspace_id: string; create: () => Promise<string> };

// A file somebody without an account sent through a link of `user` (#1661,
// modules/collect/collect-visits.ts): it counts for their storage, but they neither
// edited the folder nor uploaded it. Called with the insert, in its
// transaction.
type Collected = (pageId: string) => Promise<void>;

export async function storeUpload(
  user: Identity,
  page: UploadOwner,
  file: { id: string; name: string; mime: string; content: Buffer },
) {
  // Its content hash (#947, modules/files/file-hashes.ts).
  const sha256 = sha256Buffer(file.content);
  return await store(user, page, { id: file.id, name: file.name, mime: file.mime, size: file.content.length, sha256 }, (path) =>
    // Synchronous: a SQLite transaction awaits only the database.
    writeFileSync(path, file.content, { flag: "wx" }),
  );
}

// The same for a file already on disk (a temporary file in the same file
// system, modules/files/multipart-stream.ts): linked into place – nothing is read or
// copied, whatever its size – and the temporary name removed. In cluster
// mode the object goes into the bucket before the transaction, not inside
// it (a large file would keep the transaction open for minutes); a refusal
// afterwards removes it again. The caller keeps its temporary file on any
// failure before the link (and discards it).
export async function storeUploadFile(
  user: Identity,
  page: UploadOwner,
  // sha256: the content hash when the caller has it already. folder: an
  // entry of the folder page (#1658, modules/folders/folders.ts). sourceSha256: the hash
  // as it was sent, when the server changed it (#1660). cipher: an entry of an
  // encrypted folder (#1662, modules/encrypted-folders/e2ee-folders.ts), its name in there.
  file: { id: string; name: string; mime: string; size: number; path: string; sha256?: string | null; sourceSha256?: string | null; folder?: boolean; cipher?: string; collected?: Collected },
) {
  const sha256 = file.sha256 ?? (await sha256File(file.path));
  const path = uploadPath(file.id);
  mkdirSync(uploadsDir(), { recursive: true });
  // Fails when the name is taken (like the "wx" flag).
  linkSync(file.path, path);
  rmSync(file.path, { force: true });
  try {
    await publishUpload(file.id);
    return await store(user, page, { ...file, sha256 }, null);
  } catch (error) {
    rmSync(path, { force: true });
    await unpublishUpload(file.id).catch(() => console.error("Failed to remove rolled-back upload from storage"));
    throw error;
  }
}

// A copy of a stored file (`from`: its local path) as an entry of a folder
// (#1658, modules/folders/folders.ts copyFiles), with the checks of an upload. Inside
// the caller's transaction: copied synchronously, like the bytes above.
export async function storeFolderCopy(
  user: Identity,
  page: UploadOwner,
  file: { id: string; name: string; mime: string; size: number; sha256: string | null; from: string },
) {
  return await store(user, page, { ...file, folder: true }, (path) => copyFileSync(file.from, path));
}

async function store(
  user: Identity,
  page: UploadOwner,
  file: { id: string; name: string; mime: string; size: number; sha256?: string | null; sourceSha256?: string | null; folder?: boolean; cipher?: string; collected?: Collected },
  // Writes the file inside the transaction (null: it is in place already).
  write: ((path: string) => void) | null,
) {
  const dir = resolve(process.env.FLOWPLAN_DATA_DIR || "./data", "uploads"),
    path = resolve(dir, file.id);
  mkdirSync(dir, { recursive: true });
  // The id of the page the file now belongs to.
  return await transaction(async () => {
    await enforceQuota(page.workspace_id, file.size);
    await enforceUserStorage(user, file.size);
    const pageId = "create" in page ? await page.create() : page.id;
    if (write) {
      // Fails when the name is taken (like the "wx" flag).
      write(path);
      onTransactionRollback(() => {
        try {
          unlinkSync(path);
        } catch {}
        // Cluster mode: out of the bucket again (published below), e.g. when
        // a later file of the same share is refused (modules/databases/file-pages.ts).
        unpublishUpload(file.id).catch(() => console.error("Failed to remove rolled-back upload from storage"));
      });
      // Cluster mode: into the bucket before the answer (modules/platform/storage.ts).
      await publishUpload(file.id);
    }
    // Names in a folder are unique: a taken one gets a number
    // (modules/folders/folders.ts, which stores its copies through this module).
    const name = file.folder && !file.cipher ? await fileContainers().nameInFolder(pageId, file.name) : file.name;
    await orm.insert(filesTable).values({
      id: file.id,
      page_id: pageId,
      name,
      mime: file.mime,
      size: file.size,
      created_by: user.id,
      sha256: file.sha256 ?? null,
      source_sha256: file.sourceSha256 ?? null,
      in_folder: file.folder ? 1 : 0,
      cipher: file.cipher ?? null,
    });
    if (file.collected) {
      await run("UPDATE pages SET updated_at=? WHERE id=?", nowText(), pageId);
      await file.collected(pageId);
    } else if (file.folder) await fileContainers().folderEdited(user, pageId);
    await audit(file.collected ? "guest" : user.id, "file.upload", pageId, name);
    return pageId;
  }, user);
}
