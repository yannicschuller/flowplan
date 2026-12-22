import { localUpload, uploadPath } from "@/modules/platform/storage";
import { open, readFile } from "node:fs/promises";
import { isPlainView, viewFromParams } from "@/modules/shared/image-view";
import { drawImageView, MAX_REQUEST_VIEW_PIXELS, viewableMime } from "./image-view-render";
import { webReadable } from "@/modules/platform/web-readable";
import { HttpError } from "@/modules/platform/http-error";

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
  file: { id: string; name: string; mime: string },
) {
  // A picture cropped or turned (#804, "?crop=…&rotate=90&flip=h"): drawn
  // as shown, for the exports and print views; nothing of it is stored.
  // A few at a time (withViewSlot); a picture over MAX_REQUEST_VIEW_PIXELS
  // is sent as it is.
  const view = viewFromParams(new URL(req.url, "http://localhost").searchParams);
  if (!isPlainView(view) && viewableMime(file.mime)) {
    const picture = await withViewSlot(async () => {
      let bytes: Buffer;
      try {
        bytes = await readFile((await localUpload(file.id)) ?? uploadPath(file.id));
      } catch {
        throw new HttpError(404, "Datei fehlt.");
      }
      return await drawImageView(bytes, file.mime, view, MAX_REQUEST_VIEW_PIXELS);
    });
    if (picture) {
      const name = file.name.replace(/\.[a-z0-9]{2,5}$/i, "") + (picture.mime === "image/jpeg" ? ".jpg" : ".png");
      return new Response(req.method === "HEAD" ? null : new Uint8Array(picture.bytes), {
        headers: {
          "Content-Type": picture.mime,
          "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(name)}`,
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
          "Cross-Origin-Resource-Policy": "same-origin",
          "Content-Length": String(picture.bytes.length),
        },
      });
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
    const { size } = await handle.stat();
    const inline =
      /^(image\/(png|jpeg|gif|webp|avif)|video\/(mp4|webm)|audio\/(mpeg|ogg|wav|mp4|webm))$/.test(
        file.mime,
      );
    const headers: HeadersInit = {
      "Content-Type": inline ? file.mime : "application/octet-stream",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      // Opened directly, a file can never run anything (defence in depth).
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Accept-Ranges": "bytes",
    };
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
    return new Response(webReadable(stream), { status, headers });
  } finally {
    // A stream closes the file itself when it ends or is cancelled.
    if (!streaming) await handle.close();
  }
}
