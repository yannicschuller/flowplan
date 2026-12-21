import { localUpload, uploadPath } from "./storage";
import { open, readFile, stat } from "node:fs/promises";
import { isPlainView, viewFromParams } from "./image-view";
import { drawImageView, viewableMime } from "./image-view-render";
import { Readable } from "node:stream";
import { HttpError } from "./auth";
import { createHash } from "node:crypto";

// Files may be kept by the browser, but are asked for again every time
// ("no-cache"): the read permission is checked on every request (the caller
// does that before), and unchanged files answer 304 without their bytes. The
// tag covers what makes the answer: the file (id, name, type, size and time
// of the stored bytes) and the view it is drawn in (#804).
export const FILE_CACHE_CONTROL = "private, no-cache";
export function fileTag(file: { id: string; name: string; mime: string }, stored: { size: number; mtimeMs: number }, view: string) {
  const digest = createHash("sha256").update([file.id, file.name, file.mime, stored.size, Math.floor(stored.mtimeMs), view].join("\n")).digest("base64url").slice(0, 27);
  return `"f-${digest}"`;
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
  const { "Content-Length": _length, "Content-Range": _range, ...rest } = headers;
  return new Response(null, { status: 304, headers: rest });
}

export async function fileResponse(
  req: Request,
  file: { id: string; name: string; mime: string },
) {
  // A picture cropped or turned (#804, "?crop=…&rotate=90&flip=h"): drawn
  // as shown, for the exports and print views; nothing of it is stored.
  const view = viewFromParams(new URL(req.url, "http://localhost").searchParams);
  const ifNoneMatch = req.headers.get("if-none-match");
  if (!isPlainView(view) && viewableMime(file.mime)) {
    let bytes: Buffer;
    const path = (await localUpload(file.id)) ?? uploadPath(file.id);
    let tag: string;
    try {
      tag = fileTag(file, await stat(path), JSON.stringify(view));
      // Unchanged: not drawn again.
      if (tagNamed(ifNoneMatch, tag)) return notModified({ "Cache-Control": FILE_CACHE_CONTROL, ETag: tag, "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "same-origin" });
      bytes = await readFile(path);
    } catch {
      throw new HttpError(404, "Datei fehlt.");
    }
    const picture = await drawImageView(bytes, file.mime, view);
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
        "Content-Length": String(picture.bytes.length),
      };
      return new Response(req.method === "HEAD" ? null : new Uint8Array(picture.bytes), { headers });
    }
  }
  let handle;
  // A new container (or another instance) may not have the file yet; the
  // bucket has it.
  try {
    handle = await open((await localUpload(file.id)) ?? uploadPath(file.id), "r");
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
    };
    if (tagNamed(req.headers.get("if-none-match"), tag)) return notModified(headers);
    let start = 0,
      end = size - 1,
      status = 200;
    const range = req.headers.get("range");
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
    headers["Content-Length"] = String(Math.max(0, end - start + 1));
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
