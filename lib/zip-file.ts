// Entries of a ZIP on disk, read when they are needed (#673): the ZIP
// imports from other tools (lib/archive.ts readZipFile) leave attachments
// where they are and inflate one only when it is written
// (lib/importers/write.ts) – never more than its stated size, and only with
// the stated size and checksum. An entry's place in the ZIP is plain data,
// so a file crosses the worker thread (lib/importers/parse-transfer.ts)
// without its bytes.
import { closeSync, createReadStream, createWriteStream, fstatSync, openSync, readSync, rmSync, statSync, writeFileSync } from "node:fs";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { constants as zlibConstants, crc32, createInflateRaw, inflateRawSync } from "node:zlib";
import { HttpError } from "./auth";
import { ZIP_DAMAGED, zipEntryCut, zipEntryInflate, zipEntryMismatch, zipEntryMoved, zipError } from "./zip-errors";
import { stripLocationFile } from "./upload-safety";

// Where an entry lies: its local header, sizes, method (0 stored,
// 8 deflated) and CRC-32, as the central directory states them; its name
// in the ZIP for the error messages (lib/zip-errors.ts, #1088).
export type ZipEntryRef = { path: string; name?: string; offset: number; compressedSize: number; size: number; method: number; crc: number };
export type LazyZipEntry = { size: number; read: () => Buffer; head: () => Buffer; zip: ZipEntryRef };
// An entry's data: read already, or read when it is needed.
export type ZipData = Buffer | LazyZipEntry;
export const zipText = (data: ZipData) => (Buffer.isBuffer(data) ? data : data.read()).toString("utf8");

// What is wrong with the entry, named when its name is known.
const damaged = (ref: ZipEntryRef, message: (name: string) => string) => new HttpError(400, ref.name === undefined ? ZIP_DAMAGED : message(ref.name));
// Where the entry's data begins (after its local header), checked against
// the file's size. The local header's sizes are not used: a ZIP written as
// a stream (Go's archive/zip, Java's ZipOutputStream) has zeros there and
// the sizes in a data descriptor after the data (general purpose bit 3);
// the central directory's sizes count.
function entryStart(fd: number, ref: ZipEntryRef) {
  const header = Buffer.alloc(30);
  if (readSync(fd, header, 0, 30, ref.offset) !== 30 || header.readUInt32LE(0) !== 0x04034b50) throw damaged(ref, zipEntryMoved);
  const start = ref.offset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
  if (start + ref.compressedSize > fstatSync(fd).size) throw damaged(ref, zipEntryCut);
  return start;
}
function readAt(fd: number, at: number, length: number, ref: ZipEntryRef) {
  const raw = Buffer.allocUnsafe(length);
  for (let done = 0; done < length; ) {
    const n = readSync(fd, raw, done, length - done, at + done);
    if (n <= 0) throw damaged(ref, zipEntryCut);
    done += n;
  }
  return raw;
}

export function readZipEntrySync(ref: ZipEntryRef): Buffer {
  const fd = openSync(ref.path, "r");
  try {
    const raw = readAt(fd, entryStart(fd, ref), ref.compressedSize, ref);
    let data: Buffer;
    if (ref.method === 0) data = raw;
    else
      try {
        // More than the stated size is a zip bomb: zlib stops there.
        data = inflateRawSync(raw, { maxOutputLength: Math.max(1, ref.size) });
      } catch (error) {
        if ((error as { code?: string }).code === "ERR_BUFFER_TOO_LARGE") throw new HttpError(413, "Entpacktes Archiv überschreitet das Größenlimit.");
        throw damaged(ref, zipEntryInflate);
      }
    if (data.length !== ref.size || crc32(data) >>> 0 !== ref.crc >>> 0) throw damaged(ref, zipEntryMismatch);
    return data;
  } finally {
    closeSync(fd);
  }
}

// The first bytes of an entry (to check a file's type) without inflating
// all of it.
export function readZipEntryHead(ref: ZipEntryRef, bytes = 64): Buffer {
  const fd = openSync(ref.path, "r");
  try {
    const raw = readAt(fd, entryStart(fd, ref), Math.min(ref.compressedSize, ref.method === 0 ? bytes : 64 * 1024), ref);
    if (ref.method === 0) return raw;
    try {
      return inflateRawSync(raw, { finishFlush: zlibConstants.Z_SYNC_FLUSH, maxOutputLength: Math.max(1, Math.min(ref.size, 1024 * 1024)) }).subarray(0, bytes);
    } catch {
      return Buffer.alloc(0);
    }
  } finally {
    closeSync(fd);
  }
}

export const lazyZipEntry = (zip: ZipEntryRef): LazyZipEntry => ({ size: zip.size, read: () => readZipEntrySync(zip), head: () => readZipEntryHead(zip), zip });

// An entry streamed into a file (an attachment written to the uploads, a
// part ZIP of a Notion export opened from disk): never more than a block
// of it in memory, never more than its stated size, and only with the
// stated size and checksum – a damaged or oversized entry leaves no file.
export async function extractZipEntry(ref: ZipEntryRef, target: string): Promise<number> {
  const fd = openSync(ref.path, "r");
  let start: number;
  try {
    start = entryStart(fd, ref);
  } finally {
    closeSync(fd);
  }
  let size = 0,
    sum = 0;
  const check = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      size += chunk.length;
      if (size > ref.size) return done(new HttpError(413, "Entpacktes Archiv überschreitet das Größenlimit."));
      sum = crc32(chunk, sum);
      done(null, chunk);
    },
  });
  const out = createWriteStream(target, { flags: "wx", mode: 0o600 });
  try {
    if (!ref.compressedSize) {
      check.end();
      await pipeline(check, out);
    } else {
      const source = createReadStream(ref.path, { start, end: start + ref.compressedSize - 1, highWaterMark: 1024 * 1024 });
      if (ref.method === 0) await pipeline(source, check, out);
      else await pipeline(source, createInflateRaw(), check, out);
    }
    if (size !== ref.size || sum >>> 0 !== ref.crc >>> 0) throw damaged(ref, zipEntryMismatch);
    return size;
  } catch (error) {
    out.destroy();
    rmSync(target, { force: true });
    throw error instanceof HttpError ? error : ref.name === undefined ? new HttpError(400, ZIP_DAMAGED) : zipError(error, ref.name);
  }
}
// The file of an import (lib/importers/types.ts ImportFile or a ZIP
// entry) written to `target`: an entry of a ZIP on disk streamed, bytes
// in memory as they are. Returns its size.
export async function writeZipData(data: Buffer | LazyZipEntry | { read: () => Buffer; zip?: ZipEntryRef }, target: string): Promise<number> {
  if (!Buffer.isBuffer(data) && data.zip) return await extractZipEntry(data.zip, target);
  const bytes = Buffer.isBuffer(data) ? data : data.read();
  writeFileSync(target, bytes);
  return bytes.length;
}
// The same for a file kept in the uploads: without the place a photo or film
// was taken at, as an upload (lib/upload-safety.ts). Returns the size it has
// then.
export async function writeImportedFile(data: Parameters<typeof writeZipData>[0], target: string, mime: string): Promise<number> {
  const size = await writeZipData(data, target);
  return (await stripLocationFile(target, mime)) ? statSync(target).size : size;
}
