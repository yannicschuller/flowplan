// A ZIP sent while it is made, of files that go on living meanwhile (the
// instance backup, the workspace archive): each file is opened when its turn
// comes, one at a time, so one deleted during a long download is noticed
// before its entry is begun. A failure ends the stream with an error – the
// download fails instead of standing still – and a download that is cancelled
// closes the file that is open.
// (A folder's ZIP, lib/zip-stream.ts, stores everything as it is.)
import { closeSync, createReadStream, fstatSync, openSync, read } from "node:fs";
import type { Readable } from "node:stream";
import { finished } from "node:stream/promises";
import { promisify } from "node:util";
import { deflateRaw } from "node:zlib";
import { ZipFile } from "yazl";

// `open`: a file descriptor, closed here; null leaves the entry out.
export type ZipPart = { name: string; bytes: Buffer } | { name: string; open: () => number | null | Promise<number | null> };
export const openForZip = (path: string) => openSync(path, "r");

export function zipOf(parts: Iterable<ZipPart>): Readable {
  const zip = new ZipFile();
  const out = zip.outputStream as Readable;
  let current: Readable | null = null;
  zip.once("error", (error) => out.destroy(error as Error));
  out.once("close", () => current?.destroy());
  void (async () => {
    for (const part of parts) {
      if (out.destroyed) return;
      if ("bytes" in part) {
        zip.addBuffer(part.bytes, part.name);
        continue;
      }
      const fd = await part.open();
      if (fd === null) continue;
      let options: { size: number; mtime: Date; compress: boolean };
      try {
        const { size, mtime } = fstatSync(fd);
        options = { size, mtime, compress: await compressible(fd, size) };
      } catch (error) {
        closeSync(fd);
        throw error;
      }
      current = createReadStream("", { fd, start: 0, highWaterMark: 256 * 1024 });
      if (out.destroyed) return void current.destroy();
      zip.addReadStream(current, part.name, options);
      await finished(current);
    }
    zip.end();
  })().catch((error) => out.destroy(error));
  return out;
}

// Photos, films, PDFs and Office files are compressed already: once more
// costs a core for hours on a large instance and saves nothing. Told by a
// piece from the middle, where a film has its pictures and no tables.
const SAMPLE = 64 * 1024;
async function compressible(fd: number, size: number) {
  if (size <= SAMPLE) return true;
  const { bytesRead, buffer } = await promisify(read)(fd, Buffer.alloc(SAMPLE), 0, SAMPLE, Math.floor((size - SAMPLE) / 2));
  return (await promisify(deflateRaw)(buffer.subarray(0, bytesRead))).length < bytesRead * 0.9;
}
