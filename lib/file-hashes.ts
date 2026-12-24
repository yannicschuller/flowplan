// Content hashes of uploads (#947): files.sha256, the SHA-256 of the stored
// bytes in hex. Set on upload (lib/page-upload.ts); older files and those
// stored by other paths (copies, imports) get theirs from the hash worker,
// a few at a time in the background, and on demand before the media
// library lists duplicates (lib/file-duplicates.ts). An upload that cannot
// be read gets '' (unknown, not tried again). Files of end-to-end encrypted
// spaces are hashed as stored – their ciphertext never equals anything.
//
// An upload whose bytes, name and size equal a file of the same workspace
// that the uploader may read is not stored again (reusableFile): the
// existing file is used on the page instead (lib/file-links.ts) – stored
// and counted once.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { all, one, run } from "./db";
import { leaderDuty } from "./cluster/leader";
import { contentKey, withUploadFile } from "./storage";
import { isEncryptedPage } from "./e2ee-server";
import type { Identity, Page } from "./types";
import type { LinkedFile } from "./file-links";

// As lib/ink-store.ts isPdfFile (not imported: it reaches lib/publication.ts).
const isPdf = (file: Pick<LinkedFile, "name" | "mime">) => file.mime === "application/pdf" || /\.pdf$/i.test(file.name || "");

export const sha256Buffer = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

export async function sha256File(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

// Hashes up to `limit` files without one (only those of a workspace, when
// given), oldest first; the number handled.
export async function hashPendingFiles(limit = 20, workspaceId?: string) {
  const pending = workspaceId
    ? await all<{ id: string }>(
        "SELECT f.id FROM files f JOIN pages p ON p.id=f.page_id WHERE f.sha256 IS NULL AND p.workspace_id=? ORDER BY f.created_at,f.seq LIMIT ?",
        workspaceId,
        limit,
      )
    : await all<{ id: string }>("SELECT id FROM files WHERE sha256 IS NULL ORDER BY created_at,seq LIMIT ?", limit);
  for (const file of pending) {
    let hash = "";
    // A new version meanwhile (#1659) brings its own hash.
    const key = await contentKey(file.id);
    try {
      hash = (await withUploadFile(key, sha256File)) ?? "";
    } catch {
      hash = "";
    }
    await run("UPDATE files SET sha256=? WHERE id=? AND sha256 IS NULL AND COALESCE(content_key,id)=?", hash, file.id, key);
  }
  return pending.length;
}

const runtime = globalThis as typeof globalThis & {
  flowplanFileHashTimer?: ReturnType<typeof setInterval>;
  flowplanFileHashBusy?: boolean;
};

// Every minute, on the leader only (lib/cluster/leader.ts), until all files
// have their hash.
export function startFileHashWorker() {
  if (runtime.flowplanFileHashTimer) return;
  const round = async () => {
    if (runtime.flowplanFileHashBusy) return;
    runtime.flowplanFileHashBusy = true;
    try {
      // At most 500 files per round: the next round goes on.
      for (let i = 0; i < 25 && (await hashPendingFiles(20)); i++) {}
    } catch (error) {
      console.error("File hashing failed", (error as Error).message);
    } finally {
      runtime.flowplanFileHashBusy = false;
    }
  };
  runtime.flowplanFileHashTimer = setInterval(() => void leaderDuty("file-hashes", round), 60_000);
  runtime.flowplanFileHashTimer.unref();
  void leaderDuty("file-hashes", round);
}

// An existing file to use instead of storing the upload again: same bytes,
// name (ignoring case) and size, in the target's workspace, not in the
// trash, not of an encrypted space, and readable by the uploader (as
// GET /api/files/<id>). A file of the target page itself first, then the
// oldest. Null: store the upload as before.
// Never a PDF: its annotations belong to the file (file_ink, lib/ink-store.ts),
// so a PDF uploaded again – the same blank form for another page – is a
// copy of its own to write on, not the other page's annotated one.
export async function reusableFile(
  user: Identity,
  target: Pick<Page, "id" | "workspace_id">,
  upload: { sha256: string | null; name: string; size: number },
): Promise<LinkedFile | null> {
  if (!upload.sha256) return null;
  const candidates = await all<LinkedFile>(
    // Never a file of a folder (#1658): moved or deleted there, the page that
    // reused it without knowing would lose it.
    `SELECT f.id,f.page_id,f.name,f.mime,f.size,f.deleted_at FROM files f JOIN pages p ON p.id=f.page_id
     WHERE f.sha256=? AND f.size=? AND f.in_folder=0 AND f.deleted_at IS NULL AND p.workspace_id=? AND p.deleted_at IS NULL
     ORDER BY CASE WHEN f.page_id=? THEN 0 ELSE 1 END,f.created_at,f.seq LIMIT 20`,
    upload.sha256,
    upload.size,
    target.workspace_id,
    target.id,
  );
  const { readableFile } = await import("./file-access");
  for (const file of candidates) {
    if ((file.name || "").toLocaleLowerCase() !== upload.name.toLocaleLowerCase()) continue;
    if (isPdf(file)) continue;
    const owner = await one<Page>("SELECT * FROM pages WHERE id=?", file.page_id);
    if (!owner || (await isEncryptedPage(owner))) continue;
    // Not a file of a protected page or a PIN journal for a page outside
    // that lock (#950): the upload is stored as a copy of its own.
    const { shieldsCover } = await import("./journal-extras");
    if (!(await shieldsCover(owner.id, target.id))) continue;
    try {
      await readableFile(user, file.id);
    } catch {
      continue;
    }
    return file;
  }
  return null;
}
