// Placeholders of uploaded images: the size the image is shown in and a
// ThumbHash (modules/files/thumbhash.ts) – a blurred picture of about 25 bytes the
// browser shows in the right proportions until the image has loaded
// (components/file-image.tsx). Computed once from the file (modules/files/image-decode.ts):
// at upload, otherwise the first time someone asks for it. Stored with the
// file (files.width, files.height, files.thumbhash: NULL not computed yet,
// '' nothing to show) and for profile pictures in user_avatars.
//
// Files of end-to-end encrypted spaces are never looked into: the server
// holds only their ciphertext, and a hash would be a picture of the
// plaintext. Who may see a placeholder follows the file itself (the same
// rules as GET /api/files/<id>); everything else is left out of the answer,
// indistinguishable from a file that does not exist.
import { errorMessage } from "@/modules/platform/error-message";
import { and, eq, inArray, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { filesTable } from "@/modules/platform/db-schema/files";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { userAvatarsTable } from "@/modules/platform/db-schema/user-avatars";
import { avatarFor } from "@/modules/auth/avatars";
import { decodeImageInSlices } from "./image-decode";
import { encryptedSpace, isEncryptedPage } from "@/modules/auth/e2ee-server";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { requirePage } from "@/modules/workspaces/permissions";
import { hiddenFileIds } from "./file-containers";
import { readableThroughLink } from "./file-links";
import { contentKey, readUpload, storageConfig } from "@/modules/platform/storage";
import { rgbaToThumbHash, thumbHashToBase64 } from "./thumbhash";
import type { Identity, Page } from "@/modules/shared/types";

export type Placeholder = { width: number; height: number; hash: string | null };
/** What the browser gets: width, height and (when there is one) the hash. */
export type PlaceholderInfo = { w: number; h: number; hash?: string };

/** Types with a size we can read; all but AVIF and HEIC also get a hash. */
export const PLACEHOLDER_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/heic"];
/** Larger files keep no placeholder (the upload limit may be higher). */
const MAX_BYTES = 40 * 1024 * 1024;
/** How long a request waits for placeholders that are still missing. */
const WAIT_MS = 400;
/** At most this many per request. */
export const MAX_PLACEHOLDER_IDS = 100;

/** Decoding needs memory (inflated pixel data up to 64 MB, a JPEG's
 *  coefficients): one image at a time, however many uploads arrive at once. */
const decoding: typeof globalThis & { flowplanImageDecode?: Promise<unknown> } = globalThis;
function oneAtATime<T>(work: () => Promise<T>): Promise<T> {
  const result = (decoding.flowplanImageDecode ?? Promise.resolve()).then(work);
  decoding.flowplanImageDecode = Promise.allSettled([result]);
  return result;
}

/** Size and hash of an image's bytes (null when it is not an image we read). */
export async function computePlaceholder(data: Uint8Array): Promise<Placeholder | null> {
  const decoded = await oneAtATime(() => decodeImageInSlices(data));
  if (!decoded) return null;
  const small = decoded.small;
  const hash = small ? thumbHashToBase64(rgbaToThumbHash(small.width, small.height, small.rgba)) : null;
  return { width: decoded.width, height: decoded.height, hash };
}

type FileRow = { id: string; page_id: string | null; mime: string | null; size: number | null; thumbhash: string | null; width: number | null; height: number | null; deleted_at?: string | null };

const f = filesTable;
const avatarSize = (userId: string) =>
  orm
    .select({ width: userAvatarsTable.width, height: userAvatarsTable.height, thumbhash: userAvatarsTable.thumbhash })
    .from(userAvatarsTable)
    .where(eq(userAvatarsTable.user_id, userId))
    .limit(1);

const info = (row: { width: number | null; height: number | null; thumbhash: string | null }): PlaceholderInfo | null =>
  row.width && row.height ? { w: row.width, h: row.height, ...(!!row.thumbhash && { hash: row.thumbhash }) } : null;

// Plaintext images only: an encrypted space's files (and anything stored as
// a plain download) are skipped without being read.
async function eligible(file: Pick<FileRow, "mime" | "page_id">) {
  if (!file.mime || !PLACEHOLDER_TYPES.includes(file.mime) || !file.page_id) return false;
  const [page] = await orm.select({ space_id: pagesTable.space_id }).from(pagesTable).where(eq(pagesTable.id, file.page_id)).limit(1);
  return !!page && !(await encryptedSpace(page.space_id));
}

/** Stores what an upload computed (its bytes are at hand already). `key`: the
 *  content it was computed from – not stored when a new version replaced it
 *  meanwhile (#1659, modules/file-versions/file-versions.ts). */
export async function storePlaceholder(fileId: string, placeholder: Placeholder | null, key?: string) {
  // Checked again on storing: the space may have been encrypted meanwhile.
  const [file] = await orm.select({ id: f.id, page_id: f.page_id, mime: f.mime }).from(f).where(eq(f.id, fileId)).limit(1);
  if (!file) return;
  const keep = placeholder && await eligible(file) ? placeholder : null;
  const content = key ?? (await contentKey(fileId));
  await orm
    .update(f)
    .set({ width: keep?.width ?? null, height: keep?.height ?? null, thumbhash: keep?.hash ?? "" })
    .where(and(eq(f.id, fileId), eq(sql`coalesce(${f.content_key}, ${f.id})`, content)));
}

/** What an upload of a page would store (null: nothing to show); never throws. */
export async function uploadPlaceholder(mime: string, pageId: string, data: { size: number; read: () => Uint8Array }): Promise<Placeholder | null> {
  try {
    return (await eligible({ mime, page_id: pageId })) && data.size <= MAX_BYTES ? await computePlaceholder(data.read()) : null;
  } catch (error) {
    console.error("Platzhalter konnte nicht berechnet werden:", errorMessage(error) || "Unknown error");
    return null;
  }
}

/** The placeholder of a new upload, computed from its bytes and stored.
 *  Never throws: an upload does not fail for its placeholder. */
// `data` may also be a file on disk ({ size, read }): read only when it is
// small enough to compute (large uploads, modules/files/multipart-stream.ts).
export async function placeholderForUpload(fileId: string, mime: string, pageId: string, data: Uint8Array | { size: number; read: () => Uint8Array }): Promise<PlaceholderInfo | null> {
  try {
    const size = data instanceof Uint8Array ? data.length : data.size;
    const wanted = await eligible({ mime, page_id: pageId }) && size <= MAX_BYTES;
    await storePlaceholder(fileId, wanted ? await computePlaceholder(data instanceof Uint8Array ? data : data.read()) : null);
  } catch (error) {
    console.error("Platzhalter konnte nicht berechnet werden:", errorMessage(error) || "Unknown error");
    return null;
  }
  const [row] = await orm.select({ width: f.width, height: f.height, thumbhash: f.thumbhash }).from(f).where(eq(f.id, fileId)).limit(1);
  return row ? info(row) : null;
}

// ---- computing later (files from before, copies, imports) ----

const state: typeof globalThis & {
  flowplanPlaceholders?: { pending: Map<string, Promise<void>>; queue: Promise<void> };
} = globalThis;
function queueState() {
  return (state.flowplanPlaceholders ??= { pending: new Map(), queue: Promise.resolve() });
}

async function backfillFile(fileId: string) {
  const [file] = await orm
    .select({ id: f.id, page_id: f.page_id, mime: f.mime, size: f.size, thumbhash: f.thumbhash })
    .from(f)
    .where(eq(f.id, fileId))
    .limit(1);
  if (!file || file.thumbhash !== null) return;
  if (!(await eligible(file)) || (file.size ?? 0) > MAX_BYTES) return await storePlaceholder(file.id, null);
  // Not here: gone for good, unless the bucket may still have it (asked again later).
  const key = await contentKey(file.id);
  const data = await readUpload(key);
  if (!data) return storageConfig() ? undefined : (await storePlaceholder(file.id, null));
  await storePlaceholder(file.id, await computePlaceholder(data), key);
}

/** Computes the placeholder of a file without one, one file at a time;
 *  the same file is never computed twice at once. */
export function backfillPlaceholder(fileId: string): Promise<void> {
  const s = queueState();
  const running = s.pending.get(fileId);
  if (running) return running;
  const job = s.queue
    .then(() => backfillFile(fileId))
    .catch(async (error) => {
      console.error("Platzhalter konnte nicht berechnet werden:", errorMessage(error) || "Unknown error");
      try {
        await storePlaceholder(fileId, null);
      } catch {
        /* the file is gone */
      }
    })
    .finally(() => s.pending.delete(fileId));
  s.pending.set(fileId, job);
  s.queue = job;
  return job;
}

// ---- who may see what ----

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ids of the given files this person may open (as GET /api/files/<id>). */
export async function readableFileIds(user: Identity, ids: string[]): Promise<Map<string, FileRow>> {
  const wanted = [...new Set(ids.filter((x) => UUID.test(x)))].slice(0, MAX_PLACEHOLDER_IDS);
  const readable = new Map<string, FileRow>();
  if (!wanted.length) return readable;
  const files = await orm
    .select({ id: f.id, page_id: f.page_id, mime: f.mime, size: f.size, thumbhash: f.thumbhash, width: f.width, height: f.height, deleted_at: f.deleted_at })
    .from(f)
    .where(inArray(f.id, wanted));
  const byPage = new Map<string, FileRow[]>();
  for (const file of files) if (file.page_id) byPage.set(file.page_id, [...(byPage.get(file.page_id) || []), file]);
  for (const [pageId, list] of byPage) {
    let page: Page;
    try {
      page = await requirePage(user, pageId);
      await requireUnlocked(user, page);
    } catch {
      // Maybe shown on a page this person reads (#947, modules/files/file-links.ts).
      for (const file of list) if (await readableThroughLink(user, file)) readable.set(file.id, file);
      continue;
    }
    // Encrypted spaces: nothing, not even the size.
    if (await isEncryptedPage(page)) continue;
    const hidden = await hiddenFileIds(user, page);
    for (const file of list) if (!hidden.has(file.id) || (await readableThroughLink(user, file))) readable.set(file.id, file);
  }
  return readable;
}

/** Placeholders of files ("<file id>") and profile pictures ("avatar:<user
 *  id>") for this person; ones still missing are computed, waiting a
 *  moment for them. Entries without a placeholder are left out. */
export async function placeholdersFor(user: Identity, keys: string[], waitMs = WAIT_MS) {
  const fileKeys = keys.filter((k) => !k.startsWith("avatar:"));
  const avatarKeys = keys.filter((k) => k.startsWith("avatar:")).slice(0, MAX_PLACEHOLDER_IDS);
  let files = await readableFileIds(user, fileKeys);
  const missing = [...files.values()].filter((f) => f.thumbhash === null).map((f) => backfillPlaceholder(f.id));
  if (missing.length) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([Promise.all(missing), new Promise((done) => (timer = setTimeout(done, waitMs)))]);
    clearTimeout(timer);
    // Read again, with the same rules (they may have changed meanwhile).
    files = await readableFileIds(user, fileKeys);
  }
  const result: Record<string, PlaceholderInfo> = {};
  for (const [fileId, file] of files) {
    const entry = info(file);
    if (entry) result[fileId] = entry;
  }
  for (const key of avatarKeys) {
    const userId = key.slice("avatar:".length);
    if (!UUID.test(userId) || !(await avatarFor(user, userId))) continue;
    const [row] = await avatarSize(userId);
    if (row && row.thumbhash === null) await avatarPlaceholder(userId);
    const [fresh] = await avatarSize(userId);
    const entry = fresh && info(fresh);
    if (entry) result[key] = entry;
  }
  return result;
}

/** The placeholder of a profile picture (small images: computed at once). */
export async function avatarPlaceholder(userId: string) {
  const [row] = await orm.select({ data: userAvatarsTable.data }).from(userAvatarsTable).where(eq(userAvatarsTable.user_id, userId)).limit(1);
  if (!row) return;
  let placeholder: Placeholder | null = null;
  try {
    placeholder = await computePlaceholder(row.data);
  } catch {
    placeholder = null;
  }
  await orm
    .update(userAvatarsTable)
    .set({ width: placeholder?.width ?? null, height: placeholder?.height ?? null, thumbhash: placeholder?.hash ?? "" })
    .where(eq(userAvatarsTable.user_id, userId));
}
