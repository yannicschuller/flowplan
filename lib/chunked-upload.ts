// Uploads in parts (#862). Proxies in front of Flowplan refuse large
// request bodies – Cloudflare everything over 100 MB – so the web app sends
// a file above a threshold (CHUNKED_THRESHOLD, 64 MB) in parts of at most
// 50 MB, each a request of its own, and resumes after a dropped connection
// instead of starting over:
//
//   POST   /api/uploads                 start: purpose, name, size, type, fields
//                                       → { id, partSize, received: 0, size }
//   PUT    /api/uploads/{id}?offset=N   one part, the raw body → { received, size }
//   GET    /api/uploads/{id}            → { id, name, size, received, partSize, purpose }
//   POST   /api/uploads/{id}/complete   { size } → the answer of the target
//   DELETE /api/uploads/{id}            cancels
//
// The person's limits are checked at the start, before anything is sent
// (the route, app/api/uploads/[[...path]]/handler.ts), and again when the
// file is handed on. This module only keeps the parts:
//
// - In a single container on disk, data/tmp/uploads/<owner>-<id>/ (owner:
//   a hash of the person's id, so nobody else finds the folder): `meta.json`
//   and `file`, into which every part is streamed at its offset – never
//   buffered. In cluster mode each request may reach another instance, so
//   meta.json and the parts live in the bucket's staging (lib/staging.ts,
//   pieces of 16 MB sealed one by one, as the import staging does) and the
//   file is put together on the instance that completes it.
// - Parts come in order: a part starts at the bytes received so far or
//   repeats an earlier one (a part whose answer was lost) – then what came
//   after it is dropped and sent again. Every part but the last has exactly
//   the part size. Nothing is checked byte by byte beyond the sizes: TLS
//   protects the content on the way, and a hash would have to be computed
//   in the browser over gigabytes without an incremental SubtleCrypto
//   digest (a JavaScript SHA-256 costs seconds per GB on a phone).
// - At most MAX_OPEN_UPLOADS unfinished uploads per person and, together,
//   no more than the route allows; unfinished ones are swept after six
//   hours (on every start), like the import staging. One that got nothing
//   for half an hour (a closed tab, a lost connection) makes room when a new
//   one would be refused. A start counts, checks
//   and writes its meta.json under a lock per person (lockFor in a
//   transaction: an advisory lock on PostgreSQL, the single writer on
//   SQLite), so parallel starts – also on other instances – take turns. No
//   IP addresses, no database rows.
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { open, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { HttpError } from "./auth";
import { lockFor, transaction } from "./db";
import { HEAD_BYTES } from "./multipart-stream";
import { staging, stagingInBucket } from "./staging";

const MB = 1024 * 1024;
// Parts well below Cloudflare's 100 MB (and a proxy limit of 64 MB).
export const DEFAULT_PART_BYTES = 50 * MB;
// The smallest part a client may ask for (a slow line, the browser specs).
export const MIN_PART_BYTES = MB;
// Files above this go in parts (the web app; smaller ones in one request).
export const CHUNKED_THRESHOLD = 64 * MB;
export const MAX_OPEN_UPLOADS = 3;
export const KEEP_MS = 6 * 3600e3;
// Far longer than a part takes on a slow line.
export const IDLE_MS = 30 * 60_000;
// The pieces of a part in the bucket (cluster mode).
const PIECE_BYTES = 16 * MB;

export const UPLOAD_PURPOSES = ["upload", "import"] as const;
export type UploadPurpose = (typeof UPLOAD_PURPOSES)[number];

export type UploadMeta = {
  v: 1;
  id: string;
  purpose: UploadPurpose;
  name: string;
  type: string;
  size: number;
  partSize: number;
  received: number;
  // The target's fields (pageId, purpose, spaceId … or workspaceId, spaceId, source).
  fields: Record<string, string>;
  created: number;
  updated: number;
  // Cluster mode: pieces per part, by the part's index.
  pieces?: number[];
};

const GONE = "Dieser Upload ist nicht mehr vorhanden. Bitte wähle die Datei erneut aus.";
const UPLOAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const area = () => staging("uploads");
const root = () => resolve(process.env.FLOWPLAN_DATA_DIR || "./data", "tmp", "uploads");
const owner = (userId: string) => createHash("sha256").update(userId).digest("hex").slice(0, 16);
const folderOf = (userId: string, id: string) => {
  if (!UPLOAD_ID.test(id)) throw new HttpError(404, GONE);
  return `${owner(userId)}-${id}`;
};
const localFile = (folder: string) => resolve(root(), folder, "file");
const pieceName = (folder: string, index: number, piece: number) => `${folder}/d-${String(index).padStart(6, "0")}-${String(piece).padStart(4, "0")}`;

// One request at a time per upload (in this process).
const state = globalThis as unknown as { flowplanChunkedBusy?: Set<string>; flowplanChunkedSweep?: number };
const busy = (state.flowplanChunkedBusy ??= new Set<string>());
async function exclusive<T>(folder: string, work: () => Promise<T>) {
  if (busy.has(folder)) throw new HttpError(409, "Dieser Upload nimmt gerade schon einen Teil an.");
  busy.add(folder);
  try {
    return await work();
  } finally {
    busy.delete(folder);
  }
}

async function readMeta(folder: string): Promise<UploadMeta> {
  const raw = await area().get(`${folder}/meta.json`);
  if (!raw) throw new HttpError(404, GONE);
  try {
    return JSON.parse(raw.toString("utf8")) as UploadMeta;
  } catch {
    throw new HttpError(404, GONE);
  }
}
const writeMeta = async (folder: string, meta: UploadMeta) => await area().put(`${folder}/meta.json`, Buffer.from(JSON.stringify(meta)));

// Unfinished uploads older than six hours. In the bucket at most every ten
// minutes per instance.
export async function sweepChunkedUploads(now = Date.now()) {
  if (stagingInBucket()) {
    if (now - (state.flowplanChunkedSweep ?? 0) < 10 * 60_000) return;
    state.flowplanChunkedSweep = now;
    // Files put together here by a completion that never ended.
    for (const name of await readdir(root()).catch(() => []))
      try {
        if (now - statSync(resolve(root(), name)).mtimeMs > KEEP_MS && !busy.has(name)) rmSync(resolve(root(), name), { recursive: true, force: true });
      } catch {
        /* gone meanwhile */
      }
  }
  for (const folder of await area().folders("").catch(() => []))
    if (now - folder.at > KEEP_MS && !busy.has(folder.name)) await area().remove(folder.name);
}

// The person's unfinished uploads. On disk read synchronously: the start
// counts them inside a transaction, which on SQLite holds the one
// connection and must not wait for I/O.
// `at`: when it last got something.
type OpenUpload = UploadMeta & { at: number };
function openOnDisk(userId: string, now: number) {
  const prefix = `${owner(userId)}-`;
  const out: OpenUpload[] = [];
  let names: string[] = [];
  try {
    names = readdirSync(root());
  } catch {
    return out;
  }
  for (const name of names)
    if (name.startsWith(prefix))
      try {
        const dir = resolve(root(), name);
        const at = Math.max(statSync(dir).mtimeMs, ...readdirSync(dir).map((file) => statSync(resolve(dir, file)).mtimeMs));
        if (now - at <= KEEP_MS) out.push({ ...(JSON.parse(readFileSync(resolve(dir, "meta.json"), "utf8")) as UploadMeta), at });
      } catch {
        /* removed meanwhile, or not yet written */
      }
  return out;
}
export async function openUploads(userId: string, now = Date.now()) {
  if (!stagingInBucket()) return openOnDisk(userId, now);
  const prefix = `${owner(userId)}-`;
  const out: OpenUpload[] = [];
  for (const folder of await area().folders("").catch(() => []))
    if (folder.name.startsWith(prefix) && now - folder.at <= KEEP_MS)
      try {
        out.push({ ...(await readMeta(folder.name)), at: folder.at });
      } catch {
        /* removed meanwhile */
      }
  return out;
}

export const partBytes = (requested?: number | null) =>
  Number.isInteger(requested) && requested! > 0 ? Math.min(DEFAULT_PART_BYTES, Math.max(MIN_PART_BYTES, requested!)) : DEFAULT_PART_BYTES;

const field = /^[A-Za-z][A-Za-z0-9]{0,39}$/;
export type StartInput = { purpose: UploadPurpose; name: string; size: number; type: string; fields: Record<string, string>; partSize?: number | null };

const restores = (upload: Pick<StartInput, "purpose" | "fields">) => upload.purpose === "import" && ["archive", "instance"].includes(upload.fields?.target);

// A new upload, after the route checked the person's rights and limits
// for the whole file. `maxBytes`: the largest file for this purpose,
// `maxOpenBytes`: all unfinished uploads of the person together (those of a
// restore, which may be far larger, apart from the others). `room`,
// asked under the lock with the bytes of the person's unfinished uploads
// of purpose "upload": throws when the file and those would not fit into
// what the person may still store.
export async function startUpload(
  userId: string,
  input: StartInput,
  limits: { maxBytes: number; tooLarge: () => HttpError; maxOpenBytes: number; room?: (openUploadBytes: number) => Promise<void> },
  now = Date.now(),
) {
  if (!UPLOAD_PURPOSES.includes(input.purpose)) throw new HttpError(400, "Ungültige Eingabe.");
  if (!Number.isSafeInteger(input.size) || input.size < 1) throw new HttpError(400, "Datei fehlt.");
  if (input.size > limits.maxBytes) throw limits.tooLarge();
  const fields = Object.entries(input.fields || {});
  if (fields.length > 20 || fields.some(([k, v]) => !field.test(k) || typeof v !== "string" || v.length > 300)) throw new HttpError(400, "Ungültige Eingabe.");
  await sweepChunkedUploads(now);
  // Count, check and write in turns with the person's other starts.
  return await transaction(async () => {
    await lockFor(`chunked-upload:${userId}`);
    // In the bucket (cluster mode: PostgreSQL) the advisory lock is held
    // across the requests to it.
    const open = await openUploads(userId, now);
    const check = async (open: OpenUpload[]) => {
      if (open.length >= MAX_OPEN_UPLOADS)
        throw new HttpError(429, "Du hast schon drei unfertige Uploads. Warte, bis einer fertig ist, oder brich einen ab.");
      if (open.filter((u) => restores(u) === restores(input)).reduce((sum, u) => sum + u.size, 0) + input.size > limits.maxOpenBytes)
        throw new HttpError(413, "Deine unfertigen Uploads sind zusammen zu groß. Warte, bis einer fertig ist, oder brich einen ab.");
      await limits.room?.(open.filter((u) => u.purpose === "upload").reduce((sum, u) => sum + u.size, 0));
    };
    try {
      await check(open);
    } catch (refusal) {
      // Left behind by a closed tab or a lost connection: they make room.
      const idle = open.filter((u) => now - u.at > IDLE_MS && !busy.has(folderOf(userId, u.id)));
      if (!idle.length) throw refusal;
      await check(open.filter((u) => !idle.includes(u)));
      for (const { id } of idle) {
        if (stagingInBucket()) await area().remove(folderOf(userId, id));
        rmSync(resolve(root(), folderOf(userId, id)), { recursive: true, force: true });
      }
    }
    return await createUpload(userId, input, fields, now);
  });
}

async function createUpload(userId: string, input: StartInput, fields: [string, string][], now: number) {
  const id = randomUUID();
  const folder = folderOf(userId, id);
  const meta: UploadMeta = {
    v: 1,
    id,
    purpose: input.purpose,
    name: String(input.name || "datei").slice(0, 300),
    type: String(input.type || "").slice(0, 200),
    size: input.size,
    partSize: partBytes(input.partSize),
    received: 0,
    fields: Object.fromEntries(fields),
    created: now,
    updated: now,
    ...(stagingInBucket() ? { pieces: [] } : {}),
  };
  if (stagingInBucket()) await writeMeta(folder, meta);
  else {
    // Synchronously, as openOnDisk() reads.
    mkdirSync(resolve(root(), folder), { recursive: true, mode: 0o700 });
    writeFileSync(resolve(root(), folder, "meta.json"), JSON.stringify(meta));
  }
  return { id, partSize: meta.partSize, received: 0, size: meta.size };
}

export async function uploadStatus(userId: string, id: string) {
  const meta = await readMeta(folderOf(userId, id));
  return { id: meta.id, name: meta.name, size: meta.size, received: meta.received, partSize: meta.partSize, purpose: meta.purpose };
}

// The bytes of a body, refusing more than `max`.
async function* limited(body: ReadableStream<Uint8Array>, max: number) {
  const reader = body.getReader();
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      total += value.byteLength;
      if (total > max) throw new HttpError(413, "Der Teil ist größer als erwartet.");
      yield value;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}

// One part at `offset`; `length` is the request's Content-Length.
export async function putPart(userId: string, id: string, offset: number, length: number | null, body: ReadableStream<Uint8Array> | null) {
  const folder = folderOf(userId, id);
  return await exclusive(folder, async () => {
    const meta = await readMeta(folder);
    if (length === null || !Number.isSafeInteger(length) || length < 0) throw new HttpError(411, "Die Größe der Anfrage fehlt.");
    if (!Number.isSafeInteger(offset) || offset < 0 || offset % meta.partSize !== 0 || offset > meta.received || offset >= meta.size)
      throw new HttpError(409, "Der Teil passt nicht an diese Stelle der Datei.");
    const expected = Math.min(meta.partSize, meta.size - offset);
    if (length > expected) throw new HttpError(413, "Der Teil ist größer als erwartet.");
    if (length !== expected || !body) throw new HttpError(400, "Der Teil hat nicht die erwartete Größe.");
    const index = offset / meta.partSize;
    let written = 0;
    if (!stagingInBucket()) {
      const path = localFile(folder);
      if (!existsSync(resolve(root(), folder))) throw new HttpError(404, GONE);
      const handle = await open(path, existsSync(path) ? "r+" : "w+", 0o600);
      try {
        // A repeated part: what came after it is sent again.
        await handle.truncate(offset);
        for await (const chunk of limited(body, expected)) {
          await handle.write(chunk, 0, chunk.byteLength, offset + written);
          written += chunk.byteLength;
        }
      } finally {
        await handle.close();
      }
    } else {
      // Pieces of 16 MB into the bucket as they fill up.
      let pending: Uint8Array[] = [];
      let pendingBytes = 0;
      let piece = 0;
      const flush = async () => {
        if (!pendingBytes) return;
        await area().put(pieceName(folder, index, piece++), Buffer.concat(pending));
        pending = [];
        pendingBytes = 0;
      };
      for await (const chunk of limited(body, expected)) {
        pending.push(chunk);
        pendingBytes += chunk.byteLength;
        written += chunk.byteLength;
        if (pendingBytes >= PIECE_BYTES) await flush();
      }
      await flush();
      meta.pieces = [...(meta.pieces ?? []).slice(0, index), piece];
    }
    // A part cut off on the way: nothing counts, it is sent again.
    if (written !== expected) throw new HttpError(400, "Der Teil hat nicht die erwartete Größe.");
    meta.received = offset + expected;
    meta.updated = Date.now();
    await writeMeta(folder, meta);
    return { received: meta.received, size: meta.size };
  });
}

export async function cancelUpload(userId: string, id: string) {
  const folder = folderOf(userId, id);
  await area().remove(folder);
  rmSync(resolve(root(), folder), { recursive: true, force: true });
  return { ok: true };
}

// The whole file, once every part is there and the size the client states
// matches: on disk in the upload's folder, with its first bytes for the
// type checks. The caller moves `path` away and calls discard().
export async function takeUpload(userId: string, id: string, size: number) {
  const folder = folderOf(userId, id);
  return await exclusive(folder, async () => {
    const meta = await readMeta(folder);
    if (size !== meta.size) throw new HttpError(400, "Die Größe der Datei stimmt nicht.");
    if (meta.received !== meta.size) throw new HttpError(409, "Die Datei ist noch nicht vollständig angekommen.");
    const path = localFile(folder);
    mkdirSync(resolve(root(), folder), { recursive: true, mode: 0o700 });
    if (stagingInBucket()) {
      const handle = await open(path, "w", 0o600);
      try {
        let at = 0;
        const parts = Math.ceil(meta.size / meta.partSize);
        for (let index = 0; index < parts; index++)
          for (let piece = 0; piece < (meta.pieces?.[index] ?? 0); piece++) {
            const data = await area().get(pieceName(folder, index, piece));
            if (!data) throw new HttpError(410, GONE);
            await handle.write(data, 0, data.length, at);
            at += data.length;
          }
      } finally {
        await handle.close();
      }
    }
    const handle = await open(path, "r").catch(() => null);
    if (!handle) throw new HttpError(410, GONE);
    let head: Buffer;
    try {
      if ((await handle.stat()).size !== meta.size) throw new HttpError(409, "Die Datei ist noch nicht vollständig angekommen.");
      const buffer = Buffer.alloc(Math.min(HEAD_BYTES, meta.size));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      head = buffer.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
    return {
      meta,
      file: { name: meta.name, type: meta.type, size: meta.size, path, head },
      discard: async () => {
        rmSync(resolve(root(), folder), { recursive: true, force: true });
        if (stagingInBucket()) await area().remove(folder).catch(() => {});
      },
    };
  });
}
