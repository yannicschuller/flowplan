// A ZIP sent while it is made, of files that go on living meanwhile (the
// instance backup, the workspace archive): each file is opened when its turn
// comes, one at a time, so one deleted during a long download is noticed
// before its entry is begun. A failure ends the stream with an error – the
// download fails instead of standing still – and a download that is cancelled
// closes the file that is open. Begun by the first read: until somebody takes
// the ZIP and listens for its errors, nothing is open and nothing can fail.
// (A folder's ZIP, lib/zip-stream.ts, stores everything as it is.)
import { closeSync, createReadStream, fstatSync, openSync, read } from "node:fs";
import { Readable } from "node:stream";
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
  const write = async () => {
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
  };
  const take = out._read.bind(out);
  out._read = (size) => {
    out._read = take;
    void write().catch((error) => out.destroy(error));
    take(size);
  };
  return out;
}

// A download as the body of its answer, ended with its request. A request
// that is gone before the answer begins never reads its body, and nothing
// else would end the stream then: the backup's copy of the database stayed.
export function downloadBody(stream: Readable, signal: AbortSignal) {
  const gone = () => void stream.destroy();
  if (signal.aborted) gone();
  else {
    signal.addEventListener("abort", gone, { once: true });
    stream.once("close", () => signal.removeEventListener("abort", gone));
  }
  return Readable.toWeb(stream) as ReadableStream;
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
