// Content hashes of uploads (#947): files.sha256, the SHA-256 of the stored
// bytes in hex. Set on upload (modules/files/page-upload.ts); older files and those
// stored by other paths (copies, imports) get theirs from the hash worker,
// a few at a time in the background, and on demand before the media
// library lists duplicates (modules/whiteboards/file-duplicates.ts). An upload that cannot
// be read gets '' (unknown, not tried again). Files of end-to-end encrypted
// spaces are hashed as stored – their ciphertext never equals anything.
//
// An upload whose bytes, name and size equal a file of the same workspace
// that the uploader may read is not stored again (reusableFile): the
// existing file is used on the page instead (modules/files/file-links.ts) – stored
// and counted once.
import { errorMessage } from "@/modules/platform/error-message";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { all, one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { filesTable } from "@/modules/platform/db-schema/files";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { leaderDuty } from "@/modules/platform/cluster/leader";
import { contentKey, withUploadFile } from "@/modules/platform/storage";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import type { Identity, Page } from "@/modules/shared/types";
import { isPdfFile } from "@/modules/shared/file-url";
import type { LinkedFile } from "./file-links";


export const sha256Buffer = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

export async function sha256File(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

// Hashes up to `limit` files without one (only those of a workspace, when
// given), oldest first; the number handled.
export async function hashPendingFiles(limit = 20, workspaceId?: string) {
  // Raw: the bound LIMIT keeps each database's answer to a negative limit
  // (PostgreSQL refuses it, SQLite reads all); Drizzle's .limit() drops it.
  const pending = workspaceId
    ? await all<{ id: string }>(
        "SELECT f.id FROM files f JOIN pages p ON p.id=f.page_id WHERE f.sha256 IS NULL AND p.workspace_id=? ORDER BY f.created_at,f.seq LIMIT ?",
        workspaceId,
        limit,
      )
    : await all<{ id: string }>("SELECT id FROM files WHERE sha256 IS NULL ORDER BY created_at,seq LIMIT ?", limit);
  const f = filesTable;
  for (const file of pending) {
    let hash = "";
    // A new version meanwhile (#1659) brings its own hash.
    const key = await contentKey(file.id);
    try {
      hash = (await withUploadFile(key, sha256File)) ?? "";
    } catch {
      hash = "";
    }
    await orm
      .update(f)
      .set({ sha256: hash })
      .where(and(eq(f.id, file.id), isNull(f.sha256), eq(sql`coalesce(${f.content_key}, ${f.id})`, key)));
  }
  return pending.length;
}

const runtime: typeof globalThis & {
  flowplanFileHashTimer?: ReturnType<typeof setInterval>;
  flowplanFileHashBusy?: boolean;
} = globalThis;

// Every minute, on the leader only (modules/platform/cluster/leader.ts), until all files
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
      console.error("File hashing failed", errorMessage(error) || "Unknown error");
    } finally {
      runtime.flowplanFileHashBusy = false;
    }
  };
  const run = () => {
    leaderDuty("file-hashes", round).catch(() => console.error("File hash worker failed"));
  };
  runtime.flowplanFileHashTimer = setInterval(run, 60_000);
  runtime.flowplanFileHashTimer.unref();
  run();
}

// An existing file to use instead of storing the upload again: same bytes,
// name (ignoring case) and size, in the target's workspace, not in the
// trash, not of an encrypted space, and readable by the uploader (as
// GET /api/files/<id>). A file of the target page itself first, then the
// oldest. Null: store the upload as before.
// Never a PDF: its annotations belong to the file (file_ink, modules/pdf/ink-store.ts),
// so a PDF uploaded again – the same blank form for another page – is a
// copy of its own to write on, not the other page's annotated one.
export async function reusableFile(
  user: Identity,
  target: Pick<Page, "id" | "workspace_id">,
  upload: { sha256: string | null; name: string; size: number },
): Promise<LinkedFile | null> {
  if (!upload.sha256) return null;
  const f = filesTable,
    p = pagesTable;
  const candidates = await orm
    .select({ id: f.id, page_id: f.page_id, name: f.name, mime: f.mime, size: f.size, deleted_at: f.deleted_at })
    .from(f)
    .innerJoin(p, eq(p.id, f.page_id))
    .where(
      and(
        eq(f.sha256, upload.sha256),
        eq(f.size, upload.size),
        // Never a file of a folder (#1658): moved or deleted there, the page that
        // reused it without knowing would lose it.
        eq(f.in_folder, 0),
        isNull(f.deleted_at),
        eq(p.workspace_id, target.workspace_id),
        isNull(p.deleted_at),
      ),
    )
    .orderBy(sql`case when ${f.page_id} = ${target.id} then 0 else 1 end`, asc(f.created_at), asc(f.seq))
    .limit(20);
  const { readableFile } = await import("./file-access");
  for (const row of candidates) {
    if (!row.page_id || row.name === null || row.size === null) continue;
    const file = { ...row, page_id: row.page_id, name: row.name, size: row.size, mime: row.mime ?? "application/octet-stream" };
    if ((file.name || "").toLocaleLowerCase() !== upload.name.toLocaleLowerCase()) continue;
    if (isPdfFile(file)) continue;
    // Raw: read as a Page.
    const owner = await one<Page>("SELECT * FROM pages WHERE id=?", file.page_id);
    if (!owner || (await isEncryptedPage(owner))) continue;
    // Not a file of a protected page or a PIN journal for a page outside
    // that lock (#950): the upload is stored as a copy of its own.
    const { shieldsCover } = await import("@/modules/page-locks/page-locks");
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
