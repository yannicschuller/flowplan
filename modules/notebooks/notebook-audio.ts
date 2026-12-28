// Audio recordings of a notebook (like GoodNotes or Notability): the
// browser records with MediaRecorder (Opus in WebM/Ogg, AAC in MP4 on
// Safari), keeps the pieces in IndexedDB until the server has them and
// uploads them in chunks while recording and at the end
// (modules/notebooks/ui/notebook-audio.tsx). Ink written meanwhile carries
// the recording's id and the moment (`rec`, modules/shared/ink/model.ts), so playback
// shows it as it was written.
//
//   notebook_recordings(page_id, id, file_id, name, duration_ms, created_by, created_at, transcript)
//
// A recording is an uploaded file of the notebook page (files): it counts
// against the workspace quota and the person's storage, is served by
// /api/files/{id} (range requests for seeking), is listed in the media
// library, goes into the trash when deleted (restoring the file there
// brings the recording back), goes with the notebook (trash, deletion) and
// along with its files into copies, archives and exports.
//
// Rights: readers of the notebook list and play recordings (journals behind
// a PIN only when unlocked); editors add, rename and delete them – not on
// locked pages, never in encrypted spaces (the server would see the audio).
//
// Upload: POST …/recordings?upload=<id>&offset=<n>&type=<mime> with the raw
// bytes (at most RECORDING_CHUNK_BYTES) appends to a staging file under
// data/tmp/notebook-audio/<id>; a repeated chunk is ignored, so a retry or a
// resumed upload after a reload simply goes on from the size the server
// reports (GET …?upload=<id>). "finish" checks length, size and type, gives
// a WebM file its duration (modules/notebooks/webm-duration.ts), and stores it as a file
// together with the recording – in one transaction with the quota checks.
// Staging files nobody finished are removed after a week.
//
// Transcription is not part of this (the maintainer chose none); the hook
// for it is `transcript` (JSON, null until something fills it) and
// `saveRecordingTranscript` below.
import { createReadStream, createWriteStream, mkdirSync, renameSync } from "node:fs";
import { mkdir, open, rename, rm, stat, unlink } from "node:fs/promises";
import { resolve } from "node:path";
import { staging } from "@/modules/files/staging";
import { releaseStaged, reserveStaged, sweepStaged } from "@/modules/files/staging-quota";
import { publishUpload } from "@/modules/platform/storage";
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import { and, eq, isNull, sql } from "drizzle-orm";
import { audit, id, nowText, onTransactionRollback, transaction } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { filesTable } from "@/modules/platform/db-schema/files";
import { searchDirtyTable } from "@/modules/platform/db-schema/search-dirty";
import { usersTable } from "@/modules/platform/db-schema/users";
import { notebooksTable } from "@/modules/platform/db-schema/notebooks";
import { notebookRecordingsTable } from "@/modules/platform/db-schema/notebook-recordings";
import { HttpError } from "@/modules/platform/http-error";
import { requirePage } from "@/modules/workspaces/permissions";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { enforceQuota, workspaceBytes, workspaceQuotaMb } from "@/modules/instance/workspace-quota";
import { effectiveUserLimits, enforceUserStorage, userBytes } from "@/modules/admin/user-limits";
import { recordingMime, sanitizeFileName } from "@/modules/files/upload-safety";
import { webmDurationPatch } from "./webm-duration";
import {
  cleanRecordingName,
  recordingExt,
  RECORDING_CHUNK_BYTES,
  RECORDING_GRACE_MS,
  RECORDING_MAX_BYTES,
  RECORDING_MAX_BYTES_PER_SECOND,
  RECORDING_MAX_MS,
  type NotebookRecording,
} from "./ink/audio-sync";
import type { Identity, Page } from "@/modules/shared/types";

export { RECORDING_CHUNK_BYTES, RECORDING_MAX_BYTES, RECORDING_MAX_MS };
export const STAGING_TTL_MS = 7 * 24 * 60 * 60_000;
// Unfinished uploads one person may have at a time.
const MAX_STAGED_PER_USER = 3;
const RECORDING_ID = z.uuid();
const MB = 1024 * 1024;

const dataDir = () => process.env.FLOWPLAN_DATA_DIR || "./data";
// The upload waits in modules/files/staging.ts (the data folder, or the bucket in
// cluster mode, where every chunk may reach another instance): per
// recording "meta.json" and the chunks, each named by its offset.
const staged = () => staging("notebook-audio");
const chunkName = (offset: number) => `c${String(offset).padStart(12, "0")}`;
// Where a finished upload is put together before it becomes a file.
const assembledPath = (recId: string) => resolve(dataDir(), "tmp", "notebook-audio-assembled", recId);
const stagingMeta = z.looseObject({ userId: z.string(), pageId: z.string(), mime: z.string(), at: z.unknown().optional() });
type StagingMeta = z.infer<typeof stagingMeta>;

// ---- Pages and rights ----

async function notebookPage(user: Identity, pageId: string, write: boolean): Promise<Page> {
  const page = await requirePage(user, pageId, write);
  await requireUnlocked(user, page);
  if (page.kind !== "notebook") throw new HttpError(400, "Kein Notizbuch.");
  if (write) {
    if (page.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
    if (await isEncryptedPage(page)) throw new HttpError(409, "Für verschlüsselte Seiten nicht verfügbar.");
  }
  return page;
}
async function mayRecord(user: Identity, page: Page) {
  if (page.locked || user.apiScope === "read" || (await isEncryptedPage(page))) return false;
  try {
    await requirePage(user, page.id, true);
    return true;
  } catch {
    return false;
  }
}

// The bytes this person may still store in the notebook's workspace: the
// smaller of what the workspace quota and the person's storage leave, null
// when neither is limited.
export async function recordingRoom(user: Identity, page: Pick<Page, "workspace_id">): Promise<number | null> {
  const limits: number[] = [];
  const quota = await workspaceQuotaMb(page.workspace_id);
  if (quota) limits.push(quota * MB - (await workspaceBytes(page.workspace_id)));
  if (!user.isAdmin) {
    const { storageMb } = await effectiveUserLimits(user.id);
    if (storageMb) limits.push(storageMb * MB - (await userBytes(user.id)));
  }
  return limits.length ? Math.max(0, Math.min(...limits)) : null;
}

// ---- Listing ----

// The recordings of a notebook with their files (not in the trash) and who made them.
const recordingRows = (pageId: string, recId?: string) =>
  orm
    .select({
      id: notebookRecordingsTable.id,
      file_id: notebookRecordingsTable.file_id,
      name: notebookRecordingsTable.name,
      duration_ms: notebookRecordingsTable.duration_ms,
      created_by: notebookRecordingsTable.created_by,
      created_at: notebookRecordingsTable.created_at,
      mime: sql<NotebookRecording["mime"]>`${filesTable.mime}`,
      size: filesTable.size,
      by_name: usersTable.name,
    })
    .from(notebookRecordingsTable)
    .innerJoin(filesTable, eq(filesTable.id, notebookRecordingsTable.file_id))
    .leftJoin(usersTable, eq(usersTable.id, notebookRecordingsTable.created_by))
    .where(
      and(
        eq(notebookRecordingsTable.page_id, pageId),
        recId === undefined ? undefined : eq(notebookRecordingsTable.id, recId),
        isNull(filesTable.deleted_at),
      ),
    );
type RecordingRow = Awaited<ReturnType<typeof recordingRows>>[number];
const toRecording = (r: RecordingRow): NotebookRecording => ({
  id: r.id,
  fileId: r.file_id,
  name: r.name,
  // A recording's file always has its type.
  mime: r.mime,
  size: Number(r.size) || 0,
  durationMs: Number(r.duration_ms) || 0,
  createdAt: Number(r.created_at) || 0,
  createdBy: r.created_by,
  createdByName: r.by_name,
});
// The recordings of a notebook, oldest first; files in the trash are left out.
export async function notebookRecordings(pageId: string): Promise<NotebookRecording[]> {
  return (await recordingRows(pageId).orderBy(notebookRecordingsTable.created_at, notebookRecordingsTable.id)).map(toRecording);
}
async function recordingOf(pageId: string, recId: string) {
  const [row] = await recordingRows(pageId, recId).limit(1);
  return row ? toRecording(row) : null;
}

export async function listRecordings(user: Identity, pageId: string) {
  const page = await notebookPage(user, pageId, false);
  const canEdit = await mayRecord(user, page);
  return {
    recordings: await notebookRecordings(page.id),
    canEdit,
    // Checked before a recording starts (and again by every chunk and at the end).
    room: canEdit ? await recordingRoom(user, page) : null,
    maxMs: RECORDING_MAX_MS,
    maxBytes: RECORDING_MAX_BYTES,
    chunkBytes: RECORDING_CHUNK_BYTES,
  };
}

// ---- Staging (chunked upload) ----

// Chunks of one upload take turns (a retry may overlap the request it repeats).
const runtime: typeof globalThis & { flowplanRecordingQueues?: Map<string, Promise<unknown>>; flowplanRecordingSweep?: number } = globalThis;
async function serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const queues = (runtime.flowplanRecordingQueues ??= new Map());
  const before = queues.get(key) || Promise.resolve();
  const next = Promise.allSettled([before]).then(() => fn());
  queues.set(key, next);
  try {
    return await next;
  } finally {
    if (queues.get(key) === next) queues.delete(key);
  }
}
async function readMeta(recId: string): Promise<StagingMeta | null> {
  try {
    const meta = stagingMeta.safeParse(JSON.parse(String((await staged().get(`${recId}/meta.json`)) ?? "")));
    return meta.success ? meta.data : null;
  } catch {
    return null;
  }
}
// The chunks in order of their offsets: they continue each other.
async function stagedChunks(recId: string) {
  return (await staged().list(recId))
    .filter((o) => /^c\d{12}$/.test(o.name))
    .map((o) => ({ name: o.name, offset: Number(o.name.slice(1)), size: o.size }))
    .sort((a, b) => a.offset - b.offset);
}
// The bytes the server has, from the start without a gap.
async function stagedSize(recId: string, chunks?: { offset: number; size: number }[]) {
  let size = 0;
  for (const c of chunks ?? (await stagedChunks(recId))) {
    if (c.offset !== size) break;
    size += c.size;
  }
  return size;
}
const stagedBytes = (recId: string) => stagedSize(recId);
// Removes uploads nobody finished within a week (at most every ten minutes).
export async function sweepRecordingUploads(now = Date.now(), force = false) {
  if (!force && runtime.flowplanRecordingSweep && now - runtime.flowplanRecordingSweep < 10 * 60_000) return;
  runtime.flowplanRecordingSweep = now;
  for (const folder of await staged().folders("").catch(() => [])) {
    const meta = await readMeta(folder.name);
    const at = Math.max(Number(meta?.at ?? 0), folder.at);
    if (now - at > STAGING_TTL_MS) {
      await staged().remove(folder.name);
      await releaseStaged("notebook-audio", folder.name);
    }
  }
  await sweepStaged("notebook-audio", now - STAGING_TTL_MS);
}
function ownStaging(meta: StagingMeta | null, user: Identity, pageId: string) {
  if (meta && (meta.userId !== user.id || meta.pageId !== pageId)) throw new HttpError(403, "Keine Berechtigung.");
  return meta;
}

// How much of an upload the server has, and whether it is finished.
export async function recordingUploadStatus(user: Identity, pageId: string, recId: string) {
  const page = await notebookPage(user, pageId, true);
  const rid = RECORDING_ID.parse(recId);
  const done = await recordingOf(page.id, rid);
  if (done) return { size: done.size, finished: true, recording: done };
  ownStaging(await readMeta(rid), user, page.id);
  return { size: await stagedBytes(rid), finished: false };
}

// One chunk at `offset`. The first one (offset 0) names the type, which the
// content must match; later ones continue the file. A chunk the server has
// already is ignored; one past the end is refused with the size it has.
export async function storeRecordingChunk(user: Identity, pageId: string, input: { recId: string; offset: number; type: string }, bytes: Uint8Array) {
  const page = await notebookPage(user, pageId, true);
  const rid = RECORDING_ID.parse(input.recId);
  const offset = z.number().int().min(0).max(RECORDING_MAX_BYTES).parse(input.offset);
  if (!bytes.length) throw new HttpError(400, "Ungültige Eingabe.");
  if (bytes.length > RECORDING_CHUNK_BYTES) throw new HttpError(413, "Anfrage zu groß.");
  await sweepRecordingUploads();
  return await serial(rid, async () => {
    if (await recordingOf(page.id, rid)) throw new HttpError(409, "Die Aufnahme ist bereits gespeichert.");
    let meta = ownStaging(await readMeta(rid), user, page.id);
    let mime = meta?.mime;
    if (!meta) {
      if (offset !== 0) throw new HttpError(409, "Die Aufnahme ist unvollständig.");
      mime = recordingMime(input.type, Buffer.from(bytes.subarray(0, 64))) || undefined;
      if (!mime) throw new HttpError(415, "Dieses Audioformat wird nicht unterstützt.");
    }
    const chunks = meta ? await stagedChunks(rid) : [];
    const size = meta ? await stagedSize(rid, chunks) : 0;
    if (offset > size) throw new HttpError(409, "Die Aufnahme ist unvollständig.");
    const total = offset + bytes.length;
    if (total <= size) return { size };
    if (total > RECORDING_MAX_BYTES) throw new HttpError(413, "Die Aufnahme ist zu lang.");
    // The open uploads and the room, counted with everything this person
    // has staged (all instances take turns per person, #493).
    const fresh = !meta;
    await reserveStaged(user, {
      kind: "notebook-audio",
      upload: rid,
      part: "data",
      bytes: total,
      maxOpen: MAX_STAGED_PER_USER,
      staleAfter: STAGING_TTL_MS,
      room: () => recordingRoom(user, page),
      noRoom: "Der Speicher reicht für diese Aufnahme nicht.",
    });
    try {
      if (!meta) {
        meta = { userId: user.id, pageId: page.id, mime: mime!, at: Date.now() };
        await staged().put(`${rid}/meta.json`, Buffer.from(JSON.stringify(meta)));
      }
      // A retry from inside what is there: what lies behind `offset` goes
      // (a chunk across it is cut there), then this chunk continues.
      for (const c of chunks) {
        if (c.offset >= offset) await staged().removeObject(`${rid}/${c.name}`);
        else if (c.offset + c.size > offset) {
          const kept = await staged().get(`${rid}/${c.name}`);
          if (kept) await staged().put(`${rid}/${c.name}`, kept.subarray(0, offset - c.offset));
        }
      }
      await staged().put(`${rid}/${chunkName(offset)}`, bytes);
      await staged().put(`${rid}/meta.json`, Buffer.from(JSON.stringify({ ...meta, at: Date.now() })));
    } catch (error) {
      // A new upload that could not be written is not left open.
      if (fresh) {
        await staged().remove(rid);
        await releaseStaged("notebook-audio", rid);
      }
      throw error;
    }
    return { size: total };
  });
}

// Drops an upload that will not be finished ("Discard").
export async function discardRecordingUpload(user: Identity, pageId: string, recId: string) {
  const page = await notebookPage(user, pageId, true);
  const rid = RECORDING_ID.parse(recId);
  await serial(rid, async () => {
    if (!ownStaging(await readMeta(rid), user, page.id)) return;
    await staged().remove(rid);
    await releaseStaged("notebook-audio", rid);
  });
  return { ok: true };
}

// ---- Finishing ----

const finishSchema = z.object({
  recId: RECORDING_ID,
  name: z.string().max(400).optional(),
  durationMs: z.number().finite().min(0),
});
// The checks of a finished upload: length, size for that length, type.
export function checkRecording(durationMs: number, size: number) {
  if (!(durationMs >= 500) || size < 64) throw new HttpError(400, "Die Aufnahme ist leer.");
  if (durationMs > RECORDING_MAX_MS + RECORDING_GRACE_MS) throw new HttpError(413, "Die Aufnahme ist zu lang.");
  if (size > RECORDING_MAX_BYTES || size > (durationMs / 1000) * RECORDING_MAX_BYTES_PER_SECOND + MB) throw new HttpError(413, "Die Aufnahme ist zu lang.");
}

// The chunks as one local file (the staging keeps them until the
// recording is stored, so a refusal leaves the upload as it was).
async function assemble(recId: string, size: number) {
  const path = assembledPath(recId);
  await mkdir(resolve(path, ".."), { recursive: true });
  const out = createWriteStream(path);
  try {
    let at = 0;
    for (const c of await stagedChunks(recId)) {
      if (c.offset !== at || at >= size) break;
      const data = await staged().get(`${recId}/${c.name}`);
      if (!data) throw new HttpError(409, "Die Aufnahme ist unvollständig.");
      const piece = data.subarray(0, Math.min(data.length, size - at));
      if (!out.write(piece)) await new Promise((r) => out.once("drain", r));
      at += piece.length;
    }
  } finally {
    await new Promise<void>((done, fail) => out.end((error?: Error | null) => (error ? fail(error) : done())));
  }
  return path;
}

export async function finishRecording(user: Identity, pageId: string, input: Parameters<typeof finishSchema.parse>[0]) {
  const page = await notebookPage(user, pageId, true);
  const b = finishSchema.parse(input);
  return await serial(b.recId, async () => {
    // A repeated "finish" (the answer was lost) gets the same recording.
    const existing = await recordingOf(page.id, b.recId);
    if (existing) return { recording: existing };
    const meta = ownStaging(await readMeta(b.recId), user, page.id);
    if (!meta) throw new HttpError(404, "Aufnahme nicht gefunden.");
    const size = await stagedBytes(b.recId);
    const durationMs = Math.round(Math.min(b.durationMs, RECORDING_MAX_MS));
    checkRecording(b.durationMs, size);
    const source = await assemble(b.recId, size);
    try {
      const handle = await open(source, "r");
      const head = Buffer.alloc(Math.min(size, 64 * 1024));
      try {
        await handle.read(head, 0, head.length, 0);
      } finally {
        await handle.close();
      }
      const mime = recordingMime(meta.mime, head);
      if (!mime) throw new HttpError(415, "Dieses Audioformat wird nicht unterstützt.");
      const name = cleanRecordingName(b.name, "Aufnahme");
      const fileName = sanitizeFileName(`${name}.${recordingExt(mime)}`, `aufnahme.${recordingExt(mime)}`);
      const fid = id();
      const dir = resolve(dataDir(), "uploads");
      mkdirSync(dir, { recursive: true });
      const final = resolve(dir, fid),
        part = `${final}.part`;
      // WebM from MediaRecorder has no duration: written into a copy of its
      // start; other files move over as they are.
      const patch = mime === "audio/webm" ? webmDurationPatch(head, durationMs) : null;
      if (patch) {
        const out = createWriteStream(part);
        out.write(patch.head);
        await pipeline(createReadStream(source, { start: patch.skip }), out);
      } else await rename(source, part);
      const stored = (await stat(part)).size;
      try {
        await transaction(async () => {
          await enforceQuota(page.workspace_id, stored);
          await enforceUserStorage(user, stored);
          // Synchronous: a SQLite transaction awaits only the database.
          renameSync(part, final);
          onTransactionRollback(() => {
            try {
              renameSync(final, part);
            } catch {}
          });
          // Cluster mode: into the bucket before the answer (modules/platform/storage.ts).
          await publishUpload(fid);
          await orm.insert(filesTable).values({ id: fid, page_id: page.id, name: fileName, mime, size: stored, created_by: user.id });
          await orm.insert(notebookRecordingsTable).values({
            page_id: page.id,
            id: b.recId,
            file_id: fid,
            name,
            duration_ms: durationMs,
            created_by: user.id,
            created_at: Date.now(),
          });
          await orm.update(notebooksTable).set({ updated_at: Date.now() }).where(eq(notebooksTable.page_id, page.id));
          await audit(user.id, "notebook.recording.add", page.id, name);
        }, user);
      } finally {
        // Refused (quota): the staged upload stays, so it can be finished
        // once there is room.
        await Promise.allSettled([unlink(part)]);
      }
    } finally {
      await Promise.allSettled([rm(source, { force: true })]);
    }
    await staged().remove(b.recId);
    await releaseStaged("notebook-audio", b.recId);
    return { recording: (await recordingOf(page.id, b.recId))! };
  });
}

// ---- Rename, delete ----

export async function renameRecording(user: Identity, pageId: string, recId: string, rawName: Parameters<typeof cleanRecordingName>[0]) {
  const page = await notebookPage(user, pageId, true);
  const recording = await recordingOf(page.id, RECORDING_ID.parse(recId));
  if (!recording) throw new HttpError(404, "Aufnahme nicht gefunden.");
  const name = cleanRecordingName(rawName, recording.name);
  await orm
    .update(notebookRecordingsTable)
    .set({ name })
    .where(and(eq(notebookRecordingsTable.page_id, page.id), eq(notebookRecordingsTable.id, recording.id)));
  // The file keeps the same name (downloads, media library).
  await orm
    .update(filesTable)
    .set({ name: sanitizeFileName(`${name}.${recordingExt(recording.mime)}`) })
    .where(eq(filesTable.id, recording.fileId));
  await audit(user.id, "notebook.recording.rename", page.id, name);
  return { recording: (await recordingOf(page.id, recording.id))! };
}

// Into the trash with its file (modules/files/file-trash.ts): restoring the file in
// the media library brings the recording back; emptying the trash ends it.
export async function deleteRecording(user: Identity, pageId: string, recId: string) {
  const page = await notebookPage(user, pageId, true);
  const recording = await recordingOf(page.id, RECORDING_ID.parse(recId));
  if (!recording) throw new HttpError(404, "Aufnahme nicht gefunden.");
  await transaction(async () => {
    await orm
      .update(filesTable)
      .set({ deleted_at: nowText(), deleted_by: user.id })
      .where(and(eq(filesTable.id, recording.fileId), isNull(filesTable.deleted_at)));
    await orm.insert(searchDirtyTable).values({ page_id: page.id, row_id: `f:${recording.fileId}` }).onConflictDoNothing();
    await audit(user.id, "file.trashed", recording.fileId, recording.name);
  }, user);
  return { ok: true };
}

// The hook for a transcription (not used yet): JSON of modules/transcription/transcribe.ts's
// Transcript, shown nowhere until a client reads it.
const storedTranscript = z.transform((value) => JSON.stringify(value) ?? null);
export async function saveRecordingTranscript(pageId: string, recId: string, transcript: z.input<typeof storedTranscript>) {
  await orm
    .update(notebookRecordingsTable)
    // JSON.stringify(undefined) is undefined, which Drizzle drops ("No values to set"); the raw update stored NULL.
    .set({ transcript: storedTranscript.parse(transcript) })
    .where(and(eq(notebookRecordingsTable.page_id, pageId), eq(notebookRecordingsTable.id, recId)));
}

// ---- Copies, archives, exports ----

export const recordingsArchiveSchema = z
  .array(
    z.object({
      id: z.string().regex(/^[\w-]{1,40}$/),
      file: z.string().max(64),
      name: z.string().max(400),
      durationMs: z.number().finite().min(0).max(RECORDING_MAX_MS + RECORDING_GRACE_MS),
      createdAt: z.number().finite().optional(),
    }),
  )
  .max(1000);
export type RecordingsArchive = z.infer<typeof recordingsArchiveSchema>;
export async function recordingsArchive(pageId: string): Promise<RecordingsArchive> {
  return (await notebookRecordings(pageId)).map((r) => ({ id: r.id, file: r.fileId, name: r.name, durationMs: r.durationMs, createdAt: r.createdAt }));
}
// Recordings onto a notebook whose files came along (`files`: old file id →
// new one); those whose file is missing are left out. The ids stay: the ink
// copied with them refers to them.
export async function restoreRecordings(pageId: string, list: RecordingsArchive | undefined, files: Map<string, string>, by: string | null) {
  for (const r of list || []) {
    const fid = files.get(r.file);
    if (!fid || !(await orm.select({ one: sql`1` }).from(filesTable).where(and(eq(filesTable.id, fid), eq(filesTable.page_id, pageId))).limit(1)).length) continue;
    await orm
      .insert(notebookRecordingsTable)
      .values({
        page_id: pageId,
        id: r.id,
        file_id: fid,
        name: cleanRecordingName(r.name, "Aufnahme"),
        duration_ms: Math.round(Math.min(r.durationMs, RECORDING_MAX_MS)),
        created_by: by,
        created_at: r.createdAt ?? Date.now(),
      })
      .onConflictDoNothing();
  }
}
export async function copyRecordings(fromPage: string, toPage: string, files: Map<string, string>, by: string | null) {
  await restoreRecordings(toPage, await recordingsArchive(fromPage), files, by);
}

