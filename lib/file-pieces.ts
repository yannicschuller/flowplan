// A file read in pieces (a large PDF, lib/pdf-pieces.ts): what server and
// browser agree on. Loaded in the browser as well: nothing of Node here.
//
// The content an answer was taken from goes along under a name of its own.
// The tag cannot say it: it changes with the file's name, and with the time of
// the local copy, which each instance of a cluster has its own of. A piece is
// asked for with that name in the address (?content=…): another content
// answers 412, and the browser's cache never holds pieces of two contents
// under one address.
export const CONTENT_HEADER = "X-Flowplan-Content";
export const CONTENT_PARAM = "content";
// The offline copy is taking the whole file at this moment (public/sw.js).
export const KEPT_HEADER = "X-Flowplan-Kept";

// Several pieces in one request ("bytes=0-99,500-599"), at most this many: a
// scan's hundred pages are described in a hundred places of the file, and each
// request costs the server the session and the rights.
export const MAX_RANGES = 64;
export type ByteRange = { start: number; end: number };

// Several pieces of a file of `size` bytes, both ends named, one after the
// other without overlap. null: not that, or not to be had.
export function severalRanges(header: string, size: number): ByteRange[] | null {
  const named = /^bytes=(.+,.+)$/.exec(header)?.[1].split(",");
  if (!named || named.length > MAX_RANGES) return null;
  const ranges: ByteRange[] = [];
  for (const text of named) {
    const m = /^\s*(\d{1,15})-(\d{1,15})\s*$/.exec(text);
    if (!m) return null;
    const start = Number(m[1]),
      end = Math.min(Number(m[2]), size - 1);
    if (end < start || start <= (ranges.at(-1)?.end ?? -1)) return null;
    ranges.push({ start, end });
  }
  return ranges;
}

// "bytes 0-99/5000"
export function contentRange(header: string | null): (ByteRange & { size: number }) | null {
  const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(header ?? "");
  return m && { start: Number(m[1]), end: Number(m[2]), size: Number(m[3]) };
}

// The pieces of a multipart/byteranges answer, in its order.
export function readParts(body: Uint8Array): (ByteRange & { size: number; bytes: Uint8Array })[] {
  const parts: (ByteRange & { size: number; bytes: Uint8Array })[] = [];
  const text = new TextDecoder("latin1");
  let at = 0;
  for (;;) {
    // The head of the next part ends with an empty line; what is left after
    // the last one is the closing line.
    let blank = at;
    while (blank + 4 <= body.length && !(body[blank] === 13 && body[blank + 1] === 10 && body[blank + 2] === 13 && body[blank + 3] === 10)) blank++;
    if (blank + 4 > body.length) return parts;
    const head = text.decode(body.subarray(at, blank));
    const range = contentRange(/^content-range:\s*(.+?)\s*$/im.exec(head)?.[1] ?? null);
    if (!range) return parts;
    const from = blank + 4,
      to = from + range.end - range.start + 1;
    if (to > body.length) return parts;
    parts.push({ ...range, bytes: body.subarray(from, to) });
    at = to;
  }
}
