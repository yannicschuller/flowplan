// Small versions of uploaded pictures (`?small=<edge>`,
// lib/small-picture-address.ts): drawn with sharp when one is first asked
// for and kept in <data>/tmp/small-pictures. A tile of 180 px then loads a
// few dozen kilobytes instead of a photo of 5 MB, and the browser unpacks a
// fraction of its pixels.
//
// Rights: a small version is part of an answer to the file's own address,
// drawn or read after the same checks as the file itself
// (lib/file-response.ts). Nobody gets one without the original, and the
// folder is never served by name. Files of encrypted spaces have none: the
// server holds only their ciphertext.
//
// Null means "send the original": an animation, a picture too large or
// damaged, one that would hardly get smaller, no sharp, a long queue. What
// stays so is remembered with an empty file, so it is not decoded again.
//
// The content behind a content key never changes (lib/storage.ts), so a
// small version is never out of date: a new version of a file has another
// key. It goes with the content it was made from (dropSmallPictures).
import { mkdir, open, readFile, readdir, rename, rm, stat, statfs, utimes, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { dirname, resolve } from "node:path";
import { all, one } from "./db";
import { MAX_REQUEST_VIEW_PIXELS } from "./image-view-render";
import { sharpModule } from "./sharp-module";
import { contentKey, contentSource, validKey, type StoredContent } from "./storage";
import { smallPictureKey, smallPicturePath, smallPicturesDir } from "./small-picture-files";
import type { SmallEdge } from "./small-picture-address";

export const SMALL_MIME = "image/webp";
// GIFs stay as they are: most of them move.
export const hasSmallPicture = (mime: string) => /^image\/(png|jpeg|webp|avif)$/.test(mime);

// Drawn at the same time in one process. Node reads files and resolves names
// on the same four threads as sharp, so two stay free.
const DRAWN_AT_ONCE = 2;
// Opening a grid asks for dozens at once: they wait for their turn. Beyond
// this many the original is sent, never an error.
const WAITING = 500;
const DRAW_SECONDS = 30;
// A camera's JPEG is read at a fraction of its size and line by line, the
// other formats (and progressive JPEGs) are held in memory as a whole.
const MAX_CAMERA_PIXELS = 200_000_000;
const QUALITY = 78;
// A panorama's longer side, in edges.
const LONGEST = 8;
// Saves less than this, or as few pixels in a file this size: not worth a
// second copy.
const WORTH_IT = 0.8;
const SMALL_FILE = 100_000;

type Sharp = NonNullable<Awaited<ReturnType<typeof sharpModule>>>;
type Job = { wanted: number; done: Promise<Buffer | null> };
type State = { running: number; waiting: (() => void)[]; jobs: Map<string, Job>; slow: Set<string>; added: number; tidied: boolean; timer?: ReturnType<typeof setTimeout>; busy?: Promise<unknown> };
// One per process (route bundles share it).
const holder = globalThis as unknown as { flowplanSmallPictures?: State };
const state = (): State => (holder.flowplanSmallPictures ??= { running: 0, waiting: [], jobs: new Map(), slow: new Set(), added: 0, tidied: false });

// Bytes of the small version, or null for the original. `signal`: the
// request's – a picture nobody waits for any more is not drawn.
export async function smallPicture(file: StoredContent, edge: SmallEdge, signal?: AbortSignal): Promise<Buffer | null> {
  const key = file.content_key === undefined ? await contentKey(file.id) : (file.content_key ?? file.id);
  if (!validKey(key)) return null;
  const path = smallPicturePath(key, edge);
  const kept = await readKept(path);
  if (kept) return kept.length ? kept : null;
  const s = state();
  const name = `${key}-${edge}`;
  let job = s.jobs.get(name);
  if (!job) {
    if (s.waiting.length >= WAITING) return null;
    const mine: Job = { wanted: 0, done: Promise.resolve(null) };
    // Not before the count below: a free turn starts right away.
    mine.done = Promise.resolve()
      .then(() => inTurn(async () => (mine.wanted ? await draw({ id: file.id, content_key: key }, path, edge) : null)))
      .catch((error) => {
        console.error("Small picture not drawn:", (error as Error).message);
        return null;
      })
      .finally(() => s.jobs.delete(name));
    s.jobs.set(name, (job = mine));
  }
  const waiting = job;
  waiting.wanted++;
  return await new Promise<Buffer | null>((done) => {
    const leave = () => {
      waiting.wanted--;
      done(null);
    };
    if (signal?.aborted) return leave();
    signal?.addEventListener("abort", leave, { once: true });
    void waiting.done.then((bytes) => {
      signal?.removeEventListener("abort", leave);
      done(bytes);
    });
  });
}

async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const s = state();
  if (s.running < DRAWN_AT_ONCE) s.running++;
  // The turn is handed over by the one that ends.
  else await new Promise<void>((resolve) => s.waiting.push(resolve));
  try {
    return await work();
  } finally {
    const next = s.waiting.shift();
    if (next) next();
    else s.running--;
  }
}

// One kept earlier, or null; marked as used once a day, for the clean-up.
async function readKept(path: string): Promise<Buffer | null> {
  try {
    const bytes = await readFile(path);
    const { mtimeMs } = await stat(path);
    const now = Date.now();
    if (now - mtimeMs > DAY) await utimes(path, now / 1000, now / 1000).catch(() => {});
    return bytes;
  } catch {
    return null;
  }
}

const encrypted = async (fileId: string) =>
  !!(await one(
    "SELECT 1 FROM files f LEFT JOIN pages p ON p.id=f.page_id LEFT JOIN chat_channels c ON c.id=f.chat_channel_id JOIN spaces s ON s.id=COALESCE(p.space_id,c.space_id) WHERE f.id=? AND s.encrypted=1",
    fileId,
  ));

async function draw(file: StoredContent, path: string, edge: SmallEdge): Promise<Buffer | null> {
  // Another process of the host was faster.
  const kept = await readKept(path);
  if (kept) return kept.length ? kept : null;
  if (await encrypted(file.id)) return null;
  const sharp = await sharpModule();
  if (!sharp) return null;
  const source = await contentSource(file);
  let bytes: Buffer | null = null;
  try {
    bytes = await shrink(sharp, source, edge);
  } catch (error) {
    if (!(await stat(source).catch(() => null)) || !staysSo(error as NodeJS.ErrnoException, path)) return null;
  }
  await keep(path, bytes ?? Buffer.alloc(0));
  return bytes;
}

// Whether a picture that could not be drawn is remembered as one without a
// small version. Not for what the machine lacked just now (files, memory):
// tried again next time. Too slow may be a busy machine as well, but only
// once: each attempt takes its turn for DRAW_SECONDS.
export function staysSo(error: NodeJS.ErrnoException, path: string): boolean {
  if (error.code || /memory|(unix|system) error/i.test(error.message)) return false;
  if (!/time.?out/i.test(error.message)) return true;
  const { slow } = state();
  if (slow.delete(path)) return true;
  slow.add(path);
  return false;
}

// The picture upright (EXIF), filling a square of `edge`, as WebP (keeps
// transparency) in sRGB without metadata: no place where a photo was taken.
// Null: the original serves better.
async function shrink(sharp: Sharp, source: string, edge: SmallEdge): Promise<Buffer | null> {
  const size = await stillPicture(source);
  if (!size) return null;
  const options = { limitInputPixels: MAX_CAMERA_PIXELS, animated: false, sequentialRead: true, failOn: "error" } as const;
  const meta = await sharp(source, options).metadata();
  const width = meta.autoOrient?.width ?? meta.width,
    height = meta.autoOrient?.height ?? meta.height;
  if (!width || !height || (meta.pages ?? 1) > 1) return null;
  if (width * height > (meta.format === "jpeg" && !meta.isProgressive ? MAX_CAMERA_PIXELS : MAX_REQUEST_VIEW_PIXELS)) return null;
  const scale = Math.min(1, edge / Math.min(width, height), (edge * LONGEST) / Math.max(width, height));
  if (scale === 1 && size < SMALL_FILE) return null;
  const bytes = await sharp(source, options)
    .autoOrient()
    .resize({ width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), fit: "fill" })
    .webp({ quality: QUALITY, effort: 3 })
    .timeout({ seconds: DRAW_SECONDS })
    .toBuffer();
  return bytes.length < size * WORTH_IT ? bytes : null;
}

// The size of a file whose first bytes are those of a PNG, JPEG, WebP or
// AVIF that does not move; null for anything else, whatever it is called:
// only these reach sharp, never a drawing or a document under a picture's
// name. sharp reads an animated PNG as its first frame without a word.
async function stillPicture(source: string): Promise<number | null> {
  const handle = await open(source, "r");
  try {
    const { size } = await handle.stat();
    const head = Buffer.alloc(16);
    if ((await handle.read(head, 0, 16, 0)).bytesRead < 16) return null;
    if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return size;
    if (head.toString("latin1", 0, 4) === "RIFF" && head.toString("latin1", 8, 12) === "WEBP") return size;
    if (head.toString("latin1", 4, 8) === "ftyp") return head.toString("latin1", 8, 12) === "avif" ? size : null;
    if (head.readUInt32BE(0) !== 0x89504e47) return null;
    // PNG: the animation's chunk comes before the first picture data.
    for (let at = 8, chunks = 0; chunks < 1000; chunks++) {
      if ((await handle.read(head, 0, 8, at)).bytesRead < 8) return null;
      const chunk = head.toString("latin1", 4, 8);
      if (chunk === "acTL") return null;
      if (chunk === "IDAT") return size;
      at += 12 + head.readUInt32BE(0);
    }
    return null;
  } finally {
    await handle.close();
  }
}

// Whole or not at all: the process may end while it writes, and another one
// of the host may write the same. Keeping is a help, no condition: on a full
// disk the picture is sent all the same.
async function keep(path: string, bytes: Buffer) {
  const part = `${path}.${randomUUID()}.part`;
  try {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    await writeFile(part, bytes, { mode: 0o600 });
    await rename(part, path);
  } catch {
    await rm(part, { force: true }).catch(() => {});
    return;
  }
  const s = state();
  s.added += bytes.length;
  // The folder's size is looked at after the first write of a process and
  // each time this one added a tenth of what may lie there.
  if (!s.timer && (!s.tidied || s.added > SMALL_PICTURES_BYTES / 10)) {
    s.timer = setTimeout(() => {
      s.timer = undefined;
      void tidySmallPictures().catch((error) => console.error("Small pictures not tidied:", (error as Error).message));
    }, 30_000);
    s.timer.unref?.();
  }
}

// ---- The folder's size ----

const DAY = 86_400_000;
// The least recently used go beyond this, or beyond a tenth of the disk's
// free room, if that is less.
export const SMALL_PICTURES_BYTES = 512 * 1024 * 1024;
const UNUSED_MS = 30 * DAY;

// `orphans`: also those of contents that are gone (deleted on another
// instance of a cluster, each of which has a folder of its own).
export async function tidySmallPictures(options: { now?: number; limit?: number; orphans?: boolean } = {}): Promise<{ removed: number; bytes: number }> {
  const s = state();
  while (s.busy) await s.busy;
  const work = tidy(options.now ?? Date.now(), options.limit, !!options.orphans);
  s.busy = work.catch(() => {}).finally(() => (s.busy = undefined));
  return await work;
}

async function tidy(now: number, wanted: number | undefined, orphans: boolean) {
  const s = state();
  s.tidied = true;
  s.added = 0;
  const root = smallPicturesDir();
  let files: { path: string; key: string; size: number; at: number }[] = [];
  let removed = 0,
    total = 0;
  const remove = async (path: string) => {
    await rm(path, { force: true }).catch(() => {});
    removed++;
  };
  for (const folder of await readdir(root).catch(() => [] as string[]))
    for (const name of await readdir(resolve(root, folder)).catch(() => [] as string[])) {
      const path = resolve(root, folder, name);
      const info = await stat(path).catch(() => null);
      if (!info?.isFile()) continue;
      const key = smallPictureKey(name);
      if (now - info.mtimeMs > (key ? UNUSED_MS : 3_600_000)) await remove(path);
      else if (key) files.push({ path, key, size: info.size, at: info.mtimeMs });
    }
  if (orphans) {
    const keys = [...new Set(files.map((file) => file.key))];
    const used = new Set<string>();
    for (let i = 0; i < keys.length; i += 300) {
      const part = keys.slice(i, i + 300);
      const marks = part.map(() => "?").join(",");
      for (const row of await all<{ key: string }>(
        `SELECT id AS key FROM files WHERE id IN (${marks}) AND content_key IS NULL UNION ALL SELECT content_key AS key FROM files WHERE content_key IN (${marks}) UNION ALL SELECT content_key AS key FROM file_versions WHERE content_key IN (${marks})`,
        ...part,
        ...part,
        ...part,
      ))
        used.add(String(row.key));
    }
    for (const file of files) if (!used.has(file.key)) await remove(file.path);
    files = files.filter((file) => used.has(file.key));
  }
  for (const file of files) total += file.size;
  const limit = wanted ?? (await limitFor(root, total));
  if (total > limit)
    for (const file of files.sort((a, b) => a.at - b.at)) {
      if (total <= limit * 0.8) break;
      await remove(file.path);
      total -= file.size;
    }
  return { removed, bytes: total };
}

async function limitFor(root: string, total: number) {
  const disk = await statfs(root).catch(() => null);
  return disk ? Math.min(SMALL_PICTURES_BYTES, (disk.bavail * disk.bsize + total) / 10) : SMALL_PICTURES_BYTES;
}
