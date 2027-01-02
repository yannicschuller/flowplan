import { contentKey, contentSource } from "./storage";
import { BODY_LENGTH_HEADER, bodyLength } from "./body-length";
import { open, readFile, stat } from "node:fs/promises";
import { isPlainView, viewFromParams } from "./image-view";
import { drawImageView, MAX_REQUEST_VIEW_PIXELS, viewableMime } from "./image-view-render";
import { smallEdge } from "./small-picture-address";
import { hasSmallPicture, smallPicture, SMALL_MIME } from "./small-pictures";
import { Readable } from "node:stream";
import { HttpError } from "./auth";
import { createHash, randomBytes } from "node:crypto";
import type { FileHandle } from "node:fs/promises";
import { CONTENT_HEADER, CONTENT_PARAM, severalRanges, type ByteRange } from "./file-pieces";

// Files may be kept by the browser, but are asked for again every time
// ("no-cache"): the read permission is checked on every request (the caller
// does that before), and unchanged files answer 304 without their bytes. The
// tag covers what makes the answer: the file (its content's key – a new one
// with each version, #1659 –, name, type, size and time
// of the stored bytes) and the view it is drawn in (#804).
export const FILE_CACHE_CONTROL = "private, no-cache";
export function fileTag(file: { id: string; name: string; mime: string; content_key?: string | null }, stored: { size: number; mtimeMs: number }, view: string) {
  const digest = createHash("sha256").update([file.content_key || file.id, file.name, file.mime, stored.size, Math.floor(stored.mtimeMs), view].join("\n")).digest("base64url").slice(0, 27);
  return `"f-${digest}"`;
}
// The content alone, whatever the file is called (lib/file-pieces.ts): its key
// is a new one with each version.
function contentName(file: { id: string; content_key?: string | null }, size: number) {
  return createHash("sha256").update(`content\n${file.content_key || file.id}\n${size}`).digest("base64url").slice(0, 22);
}
function tagNamed(header: string | null, tag: string) {
  if (!header) return false;
  return header.split(",").some((t) => {
    const v = t.trim();
    return v === "*" || v === tag || v.replace(/^W\//, "") === tag;
  });
}
// The 304 for a file the browser has (same headers as the full answer, no body).
function notModified(headers: Record<string, string>) {
  const { "Content-Length": _length, [BODY_LENGTH_HEADER]: _own, "Content-Range": _range, ...rest } = headers;
  return new Response(null, { status: 304, headers: rest });
}

// Several pieces of a file in one answer (multipart/byteranges, RFC 9110
// 14.6), read from the disk while they are sent.
function partsResponse(handle: FileHandle, ranges: ByteRange[], size: number, headers: Record<string, string>, head: boolean) {
  const boundary = `flowplan-${randomBytes(12).toString("hex")}`;
  const heads = ranges.map(({ start, end }) => Buffer.from(`\r\n--${boundary}\r\nContent-Type: ${headers["Content-Type"]}\r\nContent-Range: bytes ${start}-${end}/${size}\r\n\r\n`));
  const last = Buffer.from(`\r\n--${boundary}--\r\n`);
  const length = ranges.reduce((sum, { start, end }, i) => sum + heads[i].length + end - start + 1, last.length);
  const own = { ...headers, "Content-Type": `multipart/byteranges; boundary=${boundary}`, ...bodyLength(length) };
  if (head) return { response: new Response(null, { status: 206, headers: own }), streaming: false };
  async function* body() {
    for (const [i, { start, end }] of ranges.entries()) {
      yield heads[i];
      for (let at = start; at <= end; ) {
        const { bytesRead, buffer } = await handle.read(Buffer.allocUnsafe(Math.min(65_536, end - at + 1)), 0, undefined, at);
        // Shorter than it was: the answer must not pass for a whole one.
        if (!bytesRead) throw new Error("file ended");
        yield buffer.subarray(0, bytesRead);
        at += bytesRead;
      }
    }
    yield last;
  }
  // Closed with the stream, also when nobody read any of it.
  const stream = Readable.from(body(), { objectMode: false });
  stream.once("close", () => void handle.close().catch(() => {}));
  return { response: new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, { status: 206, headers: own }), streaming: true };
}

// Views drawn at the same time, and how many more may wait for their turn;
// beyond that the server is busy (503). One per process (route bundles
// share it).
const VIEW_RENDERS = 2;
const VIEW_WAITING = 8;
type ViewSlots = { running: number; waiting: (() => void)[] };
const holder = globalThis as unknown as { flowplanViewSlots?: ViewSlots };
const slots = (): ViewSlots => (holder.flowplanViewSlots ??= { running: 0, waiting: [] });
export async function withViewSlot<T>(work: () => Promise<T>): Promise<T> {
  const s = slots();
  if (s.running < VIEW_RENDERS) s.running++;
  else {
    if (s.waiting.length >= VIEW_WAITING) throw new HttpError(503, "Der Server ist gerade ausgelastet. Bitte versuche es gleich noch einmal.");
    // The slot is handed over by the one that ends.
    await new Promise<void>((resolve) => s.waiting.push(resolve));
  }
  try {
    return await work();
  } finally {
    const next = s.waiting.shift();
    if (next) next();
    else s.running--;
  }
}

export async function fileResponse(
  req: Request,
  file: { id: string; name: string; mime: string; content_key?: string | null },
) {
  // A picture cropped or turned (#804, "?crop=…&rotate=90&flip=h"): drawn
  // as shown, for the exports and print views; nothing of it is stored.
  // A few at a time (withViewSlot); a picture over MAX_REQUEST_VIEW_PIXELS
  // is sent as it is.
  const params = new URL(req.url, "http://localhost").searchParams;
  const view = viewFromParams(params);
  const ifNoneMatch = req.headers.get("if-none-match");
  if (!isPlainView(view) && viewableMime(file.mime)) {
    const path = await contentSource(file);
    let tag: string;
    try {
      tag = fileTag(file, await stat(path), JSON.stringify(view));
    } catch {
      throw new HttpError(404, "Datei fehlt.");
    }
    // Unchanged: not drawn again.
    if (tagNamed(ifNoneMatch, tag)) return notModified({ "Cache-Control": FILE_CACHE_CONTROL, ETag: tag, "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "same-origin" });
    const picture = await withViewSlot(async () => {
      let bytes: Buffer;
      try {
        bytes = await readFile(path);
      } catch {
        throw new HttpError(404, "Datei fehlt.");
      }
      return await drawImageView(bytes, file.mime, view, MAX_REQUEST_VIEW_PIXELS);
    });
    if (picture) {
      const name = file.name.replace(/\.[a-z0-9]{2,5}$/i, "") + (picture.mime === "image/jpeg" ? ".jpg" : ".png");
      const headers: Record<string, string> = {
        "Content-Type": picture.mime,
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(name)}`,
        "Cache-Control": FILE_CACHE_CONTROL,
        ETag: tag,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
        "Cross-Origin-Resource-Policy": "same-origin",
        ...bodyLength(picture.bytes.length),
      };
      return new Response(req.method === "HEAD" ? null : new Uint8Array(picture.bytes), { headers });
    }
  }
  // A tile, a table's thumbnail (?small=480, lib/small-pictures.ts): the
  // small version, where there is one, else the file as below. The content
  // behind a key never changes, so the tag needs no look at the disk.
  const edge = isPlainView(view) && hasSmallPicture(file.mime) ? smallEdge(params) : null;
  if (edge) {
    const content = { ...file, content_key: file.content_key === undefined ? await contentKey(file.id) : file.content_key };
    const headers: Record<string, string> = {
      "Content-Type": SMALL_MIME,
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(file.name.replace(/\.[a-z0-9]{2,5}$/i, "") + ".webp")}`,
      "Cache-Control": FILE_CACHE_CONTROL,
      ETag: fileTag(content, { size: 0, mtimeMs: 0 }, `small ${edge} 1`),
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
      "Cross-Origin-Resource-Policy": "same-origin",
    };
    if (tagNamed(ifNoneMatch, headers.ETag)) return notModified(headers);
    const small = await smallPicture(content, edge, req.signal);
    // Nobody waits for it any more.
    if (!small && req.signal?.aborted) return new Response(null, { status: 499 });
    if (small) return new Response(req.method === "HEAD" ? null : new Uint8Array(small), { headers: { ...headers, ...bodyLength(small.length) } });
  }
  let handle;
  // A new container (or another instance) may not have the file yet; the
  // bucket has it.
  try {
    handle = await open(await contentSource(file), "r");
  } catch {
    throw new HttpError(404, "Datei fehlt.");
  }
  let streaming = false;
  try {
    const stored = await handle.stat();
    const { size } = stored;
    const tag = fileTag(file, stored, "");
    const inline =
      /^(image\/(png|jpeg|gif|webp|avif)|video\/(mp4|webm)|audio\/(mpeg|ogg|wav|mp4|webm))$/.test(
        file.mime,
      );
    const headers: Record<string, string> = {
      "Content-Type": inline ? file.mime : "application/octet-stream",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      "Cache-Control": FILE_CACHE_CONTROL,
      ETag: tag,
      "X-Content-Type-Options": "nosniff",
      // Opened directly, a file can never run anything (defence in depth).
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Accept-Ranges": "bytes",
      [CONTENT_HEADER]: contentName(file, size),
    };
    // A piece of a content that is not the file's any more.
    const wanted = params.get(CONTENT_PARAM);
    if (wanted && wanted !== headers[CONTENT_HEADER]) return new Response(null, { status: 412, headers: { [CONTENT_HEADER]: headers[CONTENT_HEADER], "Cache-Control": "no-store" } });
    if (tagNamed(req.headers.get("if-none-match"), tag)) return notModified(headers);
    let start = 0,
      end = size - 1,
      status = 200;
    const range = req.headers.get("range");
    const several = range && size ? severalRanges(range, size) : null;
    if (several) {
      const parts = partsResponse(handle, several, size, headers, req.method === "HEAD");
      streaming = parts.streaming;
      return parts.response;
    }
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!m || (!m[1] && !m[2]) || !size)
        return new Response(null, {
          status: 416,
          headers: { ...headers, "Content-Range": `bytes */${size}` },
        });
      if (!m[1]) start = Math.max(0, size - Number(m[2]));
      else {
        start = Number(m[1]);
        if (m[2]) end = Math.min(Number(m[2]), size - 1);
      }
      if (
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end) ||
        start < 0 ||
        start >= size ||
        end < start
      )
        return new Response(null, {
          status: 416,
          headers: { ...headers, "Content-Range": `bytes */${size}` },
        });
      status = 206;
      headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
    }
    Object.assign(headers, bodyLength(Math.max(0, end - start + 1)));
    if (req.method === "HEAD") return new Response(null, { status, headers });
    if (end < start) return new Response(new Uint8Array(0), { status, headers });
    // Streamed from the disk: long recordings and videos are never read
    // into memory as a whole (a player asks for "bytes=0-" first).
    const stream = handle.createReadStream({ start, end, autoClose: true });
    streaming = true;
    return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, { status, headers });
  } finally {
    // A stream closes the file itself when it ends or is cancelled.
    if (!streaming) await handle.close();
  }
}
