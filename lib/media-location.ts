// The place a picture or film was taken at in TIFF and DNG (and the raw
// formats built the same way, such as CR2, NEF and ARW) and in MP4, MOV, M4V
// and M4A. lib/upload-safety.ts calls this; the other formats are in
// lib/photo-metadata.ts.
//
// Every byte keeps its place: a file of this kind points at its own parts by
// their distance from its start (strips and tiles, stco/co64), so nothing is
// taken out, only overwritten at the same length.
//
// - TIFF, DNG: the GPS directory becomes zeros, in the XMP data the fields
//   naming a position become spaces (a DNG keeps its development there).
// - Films: `©xyz` and `loci` in the user data and the `location` entries of
//   the metadata list (com.apple.quicktime.location.…) become a `free` box,
//   which every reader skips; XMP as above. A track recording the position
//   along the film (GoPro, DJI, some drone and dash cams) stays: its samples
//   hold more than the position.
//
// Only headers and metadata are read. As in lib/photo-metadata.ts, every
// number in a file is checked against the file and every list has a limit;
// what does not fit stays as it is.
import { boxesIn, planOf, type Box, type PhotoPlan, type PhotoSource } from "./photo-metadata";

const LIMITS = { directories: 4_096, entries: 200_000, boxes: 50_000, xmp: 4 * 1024 * 1024, xmpAll: 16 * 1024 * 1024, keys: 1024 * 1024, value: 64 * 1024 };
type Range = { at: number; end: number };
type Change = Range & { data: Buffer };
const text = (data: Buffer, at: number, length: number) => data.subarray(at, at + length).toString("latin1");

// ---- XMP ----

const NAME = String.raw`[\w.-]{0,64}(?:gps|latitude|longt?itude|LocationCreated|LocationShown)[\w.-]{0,64}`;
// The fields of XMP data naming a position overwritten with spaces, the rest
// as it is; null when there are none.
export function clearXmpPosition(data: Buffer): Buffer | null {
  // UTF-16 (never written by a camera): left alone.
  if (data.subarray(0, 256).includes(0)) return null;
  const out = Buffer.from(data);
  let source = out.toString("latin1");
  // As elements, with everything in them.
  let missing = 0;
  let from = 0;
  for (const open of source.matchAll(new RegExp(String.raw`<([\w.-]{1,64}:${NAME})(?=[\s/>])`, "gi"))) {
    if (open.index < from) continue;
    const head = source.indexOf(">", open.index);
    if (head < 0 || missing >= 16) break;
    let end = head + 1;
    if (source[head - 1] !== "/") {
      const close = `</${open[1]}>`;
      const at = source.indexOf(close, end);
      if (at < 0) {
        missing++;
        continue;
      }
      end = at + close.length;
    }
    out.fill(0x20, open.index, end);
    from = end;
  }
  // As attributes.
  source = out.toString("latin1");
  for (const attribute of source.matchAll(new RegExp(String.raw`(?<=\s)[\w.-]{1,64}:${NAME}\s?=\s?(?:"[^"<]*"|'[^'<]*')`, "gi"))) out.fill(0x20, attribute.index, attribute.index + attribute[0].length);
  return out.equals(data) ? null : out;
}

// ---- TIFF, DNG ----

const TYPE_BYTES: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4, 16: 8, 17: 8, 18: 8 };
const GPS = 0x8825,
  EXIF = 0x8769,
  SUB = 0x014a,
  XMP = 0x02bc;
export const isTiffHead = (head: Buffer) => /^(II[*+]\0|MM\0[*+])$/.test(text(head, 0, 4));

type Entry = { tag: number; type: number; count: number; bytes: number; at: number };
export function tiffPlan(file: PhotoSource): PhotoPlan | null {
  const head = file.read(0, 16);
  if (!isTiffHead(head) || head.length < 16) return null;
  const little = head[0] === 0x49;
  const u16 = (data: Buffer, at: number) => (little ? data.readUInt16LE(at) : data.readUInt16BE(at));
  const u32 = (data: Buffer, at: number) => (little ? data.readUInt32LE(at) : data.readUInt32BE(at));
  const u64 = (data: Buffer, at: number) => (little ? u32(data, at + 4) * 2 ** 32 + u32(data, at) : u32(data, at) * 2 ** 32 + u32(data, at + 4));
  // BigTIFF: the same with 8-byte numbers.
  const big = u16(head, 2) === 43;
  if (big && (u16(head, 4) !== 8 || u16(head, 6) !== 0)) return null;
  const width = big ? 8 : 4;
  const offset = big ? u64 : u32;
  const countBytes = big ? 8 : 2;
  const entryBytes = big ? 20 : 12;

  let left = LIMITS.entries;
  // What a directory at `at` lists; null when it does not fit the file.
  const directory = (at: number): { range: Range; entries: Entry[]; next: number } | null => {
    if (at < 8 || at + countBytes > file.size) return null;
    const top = file.read(at, countBytes);
    if (top.length < countBytes) return null;
    const count = big ? u64(top, 0) : u16(top, 0);
    const end = at + countBytes + count * entryBytes;
    if (count > 4_096 || (left -= count) < 0 || end > file.size) return null;
    const table = file.read(at + countBytes, count * entryBytes + width);
    const entries: Entry[] = [];
    for (let i = 0; i < count; i++) {
      const pos = i * entryBytes;
      const type = u16(table, pos + 2);
      const values = offset(table, pos + 4);
      const bytes = (TYPE_BYTES[type] ?? 0) * values;
      // The value itself when it fits, else where it lies.
      entries.push({ tag: u16(table, pos), type, count: values, bytes, at: bytes <= width ? at + countBytes + pos + 4 + width : offset(table, pos + 4 + width) });
    }
    return { range: { at, end }, entries, next: table.length >= count * entryBytes + width ? offset(table, count * entryBytes) : 0 };
  };
  const numbers = (entry: Entry, most: number): number[] => {
    const size = TYPE_BYTES[entry.type];
    if (![3, 4, 13, 16, 18].includes(entry.type) || entry.count > most || entry.at + entry.bytes > file.size) return [];
    const data = file.read(entry.at, entry.bytes);
    const read = size === 2 ? u16 : size === 4 ? u32 : u64;
    return Array.from({ length: Math.floor(data.length / size) }, (_, i) => read(data, i * size));
  };

  // What the file needs: nothing of it may be overwritten, whatever a GPS
  // directory names as its values.
  const taken: Range[] = [{ at: 0, end: big ? 16 : 8 }];
  const positions = new Set<number>();
  const xmp = new Map<number, Entry>();
  const seen = new Set<number>();
  // A set grows while it is walked: every directory once.
  const queue = new Set([offset(head, big ? 8 : 4)]);
  let pieces = LIMITS.entries;
  for (const at of queue) {
    if (seen.size >= LIMITS.directories) break;
    seen.add(at);
    const found = directory(at);
    if (!found) continue;
    taken.push(found.range);
    const lists: Record<number, number[]> = {};
    for (const entry of found.entries) {
      if (entry.tag === GPS) {
        for (const gps of numbers(entry, 1)) if (positions.size < 16) positions.add(gps);
        continue;
      }
      if (entry.bytes > width && entry.at + entry.bytes <= file.size) taken.push({ at: entry.at, end: entry.at + entry.bytes });
      if (entry.tag === EXIF) numbers(entry, 1).forEach((n) => queue.add(n));
      else if (entry.tag === SUB && (pieces -= entry.count) >= 0) numbers(entry, 256).forEach((n) => queue.add(n));
      else if (entry.tag === XMP && entry.bytes > width) xmp.set(entry.at, entry);
      else if ([0x0111, 0x0117, 0x0144, 0x0145].includes(entry.tag) && (pieces -= entry.count) >= 0) lists[entry.tag] = numbers(entry, LIMITS.entries);
    }
    // The picture's strips and tiles.
    for (const [offsets, sizes] of [[lists[0x0111], lists[0x0117]], [lists[0x0144], lists[0x0145]]])
      offsets?.forEach((start, i) => taken.push({ at: start, end: start + (sizes?.[i] ?? 1) }));
    queue.add(found.next);
  }

  const empty: Range[] = [];
  for (const at of positions) {
    const gps = seen.has(at) ? null : directory(at);
    if (!gps || !gps.entries.length || gps.entries.length > 256) continue;
    const ranges = [gps.range, ...gps.entries.filter((e) => e.bytes > width).map((e) => ({ at: e.at, end: e.at + e.bytes }))];
    // Something else than a GPS directory, or values reaching into others.
    if (gps.entries.some((e) => e.tag > 0xff || !e.bytes || e.bytes > LIMITS.value)) continue;
    if (ranges.some((r) => r.end > file.size || taken.some((t) => r.at < t.end && t.at < r.end))) continue;
    empty.push(...ranges);
  }
  const changes: Change[] = joined(empty).map((r) => ({ ...r, data: Buffer.alloc(r.end - r.at) }));
  let xmpLeft = LIMITS.xmpAll;
  for (const { at, bytes } of xmp.values()) {
    if (bytes > LIMITS.xmp || at + bytes > file.size || (xmpLeft -= bytes) < 0) continue;
    const data = clearXmpPosition(file.read(at, bytes));
    if (data) changes.push({ at, end: at + data.length, data });
  }
  return inPlace(file, changes);
}
// Ranges that touch or share bytes as one (two values may be the same bytes).
function joined(ranges: Range[]): Range[] {
  const out: Range[] = [];
  for (const range of [...ranges].sort((a, b) => a.at - b.at)) {
    const last = out.at(-1);
    if (last && range.at <= last.end) last.end = Math.max(last.end, range.end);
    else out.push({ ...range });
  }
  return out;
}
function inPlace(file: PhotoSource, changes: Change[]): PhotoPlan | null {
  changes.sort((a, b) => a.at - b.at);
  if (!changes.length || changes.some((c, i) => i > 0 && c.at < changes[i - 1].end)) return null;
  return planOf(file.size, changes);
}

// ---- MP4, MOV, M4V, M4A ----

export const isMovieHead = (head: Buffer) => /^(ftyp|moov|mdat|wide|skip|free|pnot)$/.test(text(head, 4, 4));
const XMP_BOX = Buffer.from("be7acfcb97a942e89c71999491e3afac", "hex");
// Names in a metadata list: com.apple.quicktime.location.ISO6709 (and
// .name, .accuracy.horizontal …), "location" and "location-eng" of FFmpeg.
const PLACE = /(^|\.)(location|gps)($|[.\-_])/i;

export function moviePlan(file: PhotoSource): PhotoPlan | null {
  if (!isMovieHead(file.read(0, 12))) return null;
  const changes: Change[] = [];
  // Together over all lists: a file could nest millions of empty boxes.
  const budget = { boxes: LIMITS.boxes };
  const list = (start: number, end: number) => boxesIn(file.read, start, end, budget);
  let xmpLeft = LIMITS.xmpAll;
  // The box as one that readers skip, as long as before.
  const free = (box: Box) => {
    if (box.end - box.start > LIMITS.value) return;
    changes.push({ at: box.head + 4, end: box.head + 8, data: Buffer.from("free") });
    if (box.end > box.start) changes.push({ at: box.start, end: box.end, data: Buffer.alloc(box.end - box.start) });
  };
  const xmpAt = (at: number, end: number) => {
    if (end - at > LIMITS.xmp || (xmpLeft -= end - at) < 0) return;
    const data = clearXmpPosition(file.read(at, end - at));
    if (data) changes.push({ at, end: at + data.length, data });
  };
  const other = (box: Box) => {
    if (box.type === "uuid" && box.end - box.start > 16 && file.read(box.start, 16).equals(XMP_BOX)) xmpAt(box.start + 16, box.end);
  };
  // A list of names (keys) and one of values, whose types count into it.
  const meta = (box: Box) => {
    // QuickTime writes the boxes at once, MP4 a version before them.
    const plain = /^[\x20-\x7e]{4}$/.test(text(file.read(box.start, 8), 4, 4));
    const inside = list(box.start + (plain ? 0 : 4), box.end);
    const keys = inside.find((b) => b.type === "keys"),
      values = inside.find((b) => b.type === "ilst");
    if (!values) return;
    const places = new Set<number>();
    if (keys && keys.end - keys.start <= LIMITS.keys) {
      const data = file.read(keys.start, keys.end - keys.start);
      for (let at = 8, index = 1; at + 8 <= data.length; index++) {
        const size = data.readUInt32BE(at);
        if (size < 8 || at + size > data.length) break;
        if (PLACE.test(text(data, at + 8, size - 8))) places.add(index);
        at += size;
      }
    }
    for (const item of list(values.start, values.end))
      if (item.type === "\xa9xyz" || (places.size && places.has(Buffer.from(item.type, "latin1").readUInt32BE(0)))) free(item);
  };
  const userData = (box: Box) => {
    for (const item of list(box.start, box.end)) {
      if (item.type === "\xa9xyz" || item.type === "loci") free(item);
      else if (item.type === "meta") meta(item);
      else if (item.type === "XMP_") xmpAt(item.start, item.end);
    }
  };
  const holder = (box: Box, tracks: boolean) => {
    for (const item of list(box.start, box.end)) {
      if (item.type === "udta") userData(item);
      else if (item.type === "meta") meta(item);
      else if (item.type === "trak" && tracks) holder(item, false);
      else other(item);
    }
  };
  for (const box of list(0, file.size)) {
    if (box.type === "moov") holder(box, true);
    else if (box.type === "meta") meta(box);
    else if (box.type === "udta") userData(box);
    else other(box);
  }
  return inPlace(file, changes);
}
