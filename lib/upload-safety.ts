// Checks for everything that is uploaded (members, guests, forms): sizes the
// server can rely on, file names without path or control characters, a
// type that matches the content, and photos and films without their location.
import { closeSync, createReadStream, createWriteStream, fstatSync, openSync, readSync, renameSync, rmSync, writeSync } from "node:fs";
import { pipeline } from "node:stream/promises";
import { HttpError } from "./auth";
import { modelUploadMime } from "./model-formats";
import { isMovieHead, isTiffHead, moviePlan, tiffPlan } from "./media-location";
import { clearGps, photoFormat, photoPlan, type PhotoPlan, type PhotoSource } from "./photo-metadata";

// Uploads must say how large they are; a body without Content-Length
// (chunked) would be read into memory before any limit applies.
export function requireBodySize(req: Request, max: number, message: string) {
  const header = req.headers.get("content-length");
  if (!header || !/^\d+$/.test(header))
    throw new HttpError(411, "Die Größe der Anfrage fehlt.");
  if (Number(header) > max) throw new HttpError(413, message);
}

export { sanitizeFileName } from "./file-name";

const signatures: [RegExp, (b: Buffer) => boolean][] = [
  [/^image\/png$/, (b) => b.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))],
  [/^image\/jpeg$/, (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  [/^image\/gif$/, (b) => b.subarray(0, 4).toString("latin1") === "GIF8"],
  [/^image\/webp$/, (b) => b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP"],
  [/^image\/avif$/, (b) => b.subarray(4, 8).toString("latin1") === "ftyp" && /avi[fs]/.test(b.subarray(8, 12).toString("latin1"))],
  [/^application\/pdf$/, (b) => b.subarray(0, 5).toString("latin1") === "%PDF-"],
  [/^video\/mp4$|^audio\/mp4$/, (b) => b.subarray(4, 8).toString("latin1") === "ftyp"],
  [/^video\/webm$|^audio\/webm$/, (b) => b.subarray(0, 4).equals(Buffer.from("1a45dfa3", "hex"))],
  [/^audio\/mpeg$/, (b) => b.subarray(0, 3).toString("latin1") === "ID3" || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)],
  [/^audio\/ogg$/, (b) => b.subarray(0, 4).toString("latin1") === "OggS"],
  [/^audio\/wav$/, (b) => b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WAVE"],
];
// The type to store: the claimed one when the content matches it (for the
// types shown in the browser), otherwise a plain download.
export function verifiedMime(claimed: string, data: Buffer) {
  const type = (claimed || "").toLowerCase().slice(0, 200);
  const check = signatures.find(([pattern]) => pattern.test(type));
  if (check) return check[1](data) ? type : "application/octet-stream";
  // Anything a browser could run or render as a page is never kept as such.
  if (/html|svg|xml|javascript|ecmascript/.test(type) || !type) return "application/octet-stream";
  return type;
}

// The type of an upload with its name: 3D and CAD files (#384, by their
// extension – browsers send no or differing types for them) get their
// model/* type when the content fits, everything else verifiedMime.
export function uploadMime(claimed: string, name: string, data: Buffer) {
  return modelUploadMime(name, data.subarray(0, 512)) ?? verifiedMime(claimed, data);
}

// Notebook recordings (lib/notebook-audio.ts) take only what MediaRecorder
// writes: Opus in WebM or Ogg, AAC in MP4 (Safari). The claimed type may
// carry codecs ("audio/webm;codecs=opus"); the content must match it, or
// the recording is refused (null) – never stored as a plain download.
export const RECORDING_MIMES = ["audio/webm", "audio/ogg", "audio/mp4"] as const;
export type RecordingMime = (typeof RECORDING_MIMES)[number];
export function recordingMime(claimed: string, head: Buffer): RecordingMime | null {
  const base = (claimed || "").toLowerCase().split(";")[0].trim();
  if (!(RECORDING_MIMES as readonly string[]).includes(base)) return null;
  return verifiedMime(base, head) === base ? (base as RecordingMime) : null;
}

/* ---------- Location in photos and films ---------- */

const PNG_HEAD = Buffer.from("89504e470d0a1a0a", "hex");
type LocatedKind = "jpeg" | "png" | "photo" | "tiff" | "movie";
// What of a file can hold a position, by its first bytes: many browsers send
// a .heic or .dng without a type. A type saying something else (a PDF, a
// text) is believed.
function locatedKind(mime: string, head: Buffer): LocatedKind | null {
  const untyped = !mime || mime === "application/octet-stream";
  if (untyped || mime.startsWith("image/")) {
    if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "jpeg";
    if (head.subarray(0, 8).equals(PNG_HEAD)) return "png";
    if (photoFormat(head)) return "photo";
    if (isTiffHead(head)) return "tiff";
  }
  return (untyped || /^(video|audio)\//.test(mime)) && !photoFormat(head) && isMovieHead(head) ? "movie" : null;
}
const metadataPlan = (kind: LocatedKind, file: PhotoSource) => (kind === "photo" ? photoPlan(file) : kind === "tiff" ? tiffPlan(file) : kind === "movie" ? moviePlan(file) : null);

// Removes the GPS position from JPEG (EXIF GPS data and XMP), PNG (eXIf
// chunk), WebP, HEIC/HEIF and AVIF (lib/photo-metadata.ts), TIFF, DNG, MP4
// and MOV (lib/media-location.ts), without re-encoding: orientation and
// colours stay.
export function stripLocation(data: Buffer, mime: string): Buffer {
  try {
    const kind = locatedKind(mime, data.subarray(0, 256));
    if (kind === "jpeg") return stripJpeg(data);
    if (kind === "png") return stripPng(data);
    const plan = kind && metadataPlan(kind, { size: data.length, read: (at, length) => data.subarray(at, at + length) });
    if (plan) return Buffer.concat(plan.ranges.map((range) => (Buffer.isBuffer(range) ? range : data.subarray(...range))));
  } catch {
    // An unusual file stays as it is rather than failing the upload.
  }
  return data;
}

function filePlan(path: string, mime: string): PhotoPlan | null {
  const fd = openSync(path, "r");
  try {
    const kind = locatedKind(mime, readAt(fd, 0, 256));
    if (!kind) return null;
    if (kind === "jpeg") return jpegPlan(fd);
    if (kind === "png") return pngPlan(fd);
    return metadataPlan(kind, { size: fstatSync(fd).size, read: (at, length) => readAt(fd, at, length) });
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}
// Whether stripLocationFile will change the file.
export const hasLocation = (path: string, mime: string) => filePlan(path, mime) !== null;

// The same for a file on disk of any size (large uploads, lib/multipart-
// stream.ts; the files of an import): only the metadata is read (JPEG
// segments before the image data, the headers of PNG chunks, the lists of
// the other formats). Where every byte keeps its place, only the changed
// ones are written; otherwise the file is rewritten – copied range by range,
// never held in memory – only when there is a location to remove. Gives the
// same bytes as stripLocation; true when the file changed.
export async function stripLocationFile(path: string, mime: string): Promise<boolean> {
  const plan = filePlan(path, mime);
  if (!plan) return false;
  if (plan.patches) return patchFile(path, plan.patches);
  const temporary = `${path}.strip`;
  try {
    const out = createWriteStream(temporary, { flags: "wx" });
    await pipeline(async function* () {
      for (const range of plan.ranges) {
        if (Buffer.isBuffer(range)) yield range;
        else if (range[1] > range[0]) yield* createReadStream(path, { start: range[0], end: range[1] - 1, highWaterMark: 1024 * 1024 });
      }
    }, out);
    renameSync(temporary, path);
    return true;
  } catch {
    // An unusual file stays as it is rather than failing the upload.
    rmSync(temporary, { force: true });
    return false;
  }
}
function patchFile(path: string, patches: NonNullable<PhotoPlan["patches"]>): boolean {
  let fd: number;
  try {
    fd = openSync(path, "r+");
  } catch {
    return false;
  }
  try {
    for (const { at, data } of patches) writeSync(fd, data, 0, data.length, at);
  } catch {
    // Written in part: each piece leaves a file that can be read.
  } finally {
    closeSync(fd);
  }
  return true;
}
const readAt = (fd: number, at: number, length: number) => {
  const buffer = Buffer.alloc(length);
  return buffer.subarray(0, readSync(fd, buffer, 0, length, at));
};
// What stripJpeg keeps, as file ranges and changed segments (null: nothing
// to change).
function jpegPlan(fd: number) {
  const size = fstatSync(fd).size;
  const start = readAt(fd, 0, 2);
  if (start[0] !== 0xff || start[1] !== 0xd8) return null;
  const ranges: ([number, number] | Buffer)[] = [[0, 2]];
  let changed = false;
  let pos = 2;
  for (;;) {
    const top = readAt(fd, pos, 4);
    if (pos + 4 > size || top.length < 4 || top[0] !== 0xff) break;
    const marker = top[1];
    if (marker === 0xda) break;
    const length = top.readUInt16BE(2);
    const end = Math.min(size, pos + 2 + length);
    if (marker === 0xe1) {
      const segment = readAt(fd, pos, end - pos);
      const header = segment.subarray(4, 33).toString("latin1");
      if (header.startsWith("http://ns.adobe.com/xap/1.0/")) {
        changed = true;
        pos += 2 + length;
        continue;
      }
      if (header.startsWith("Exif\0\0")) {
        const copy = Buffer.from(segment);
        clearGps(copy, 10);
        if (!copy.equals(segment)) {
          changed = true;
          ranges.push(copy);
          pos += 2 + length;
          continue;
        }
      }
    }
    ranges.push([pos, end]);
    pos += 2 + length;
  }
  ranges.push([Math.min(pos, size), size]);
  return changed ? { ranges } : null;
}
// What stripPng keeps: every chunk but eXIf, up to IEND.
function pngPlan(fd: number) {
  const size = fstatSync(fd).size;
  if (!readAt(fd, 0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return null;
  const ranges: ([number, number] | Buffer)[] = [[0, 8]];
  let changed = false;
  let pos = 8;
  while (pos + 12 <= size) {
    const top = readAt(fd, pos, 8);
    const length = top.readUInt32BE(0);
    const type = top.subarray(4, 8).toString("latin1");
    if (type !== "eXIf") ranges.push([pos, Math.min(size, pos + 12 + length)]);
    else changed = true;
    pos += 12 + length;
    if (type === "IEND") break;
  }
  // stripPng drops what follows IEND (or a cut-off chunk): only when it
  // rewrites anyway, as here.
  return changed ? { ranges } : null;
}

function stripJpeg(input: Buffer): Buffer {
  if (input[0] !== 0xff || input[1] !== 0xd8) return input;
  const data = Buffer.from(input);
  const keep: Buffer[] = [data.subarray(0, 2)];
  let pos = 2;
  while (pos + 4 <= data.length && data[pos] === 0xff) {
    const marker = data[pos + 1];
    // Start of scan: the image data follows, copy the rest unchanged.
    if (marker === 0xda) break;
    const length = data.readUInt16BE(pos + 2);
    const segment = data.subarray(pos, pos + 2 + length);
    if (marker === 0xe1) {
      const header = segment.subarray(4, 33).toString("latin1");
      // XMP can repeat the position: dropped as a whole.
      if (header.startsWith("http://ns.adobe.com/xap/1.0/")) {
        pos += 2 + length;
        continue;
      }
      if (header.startsWith("Exif\0\0")) clearGps(segment, 10);
    }
    keep.push(segment);
    pos += 2 + length;
  }
  keep.push(data.subarray(pos));
  return Buffer.concat(keep);
}
function stripPng(data: Buffer): Buffer {
  if (!data.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return data;
  const keep: Buffer[] = [data.subarray(0, 8)];
  let pos = 8;
  while (pos + 12 <= data.length) {
    const length = data.readUInt32BE(pos);
    const type = data.subarray(pos + 4, pos + 8).toString("latin1");
    const chunk = data.subarray(pos, pos + 12 + length);
    if (type !== "eXIf") keep.push(chunk);
    pos += 12 + length;
    if (type === "IEND") break;
  }
  return Buffer.concat(keep);
}
