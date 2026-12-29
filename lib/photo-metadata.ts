// The place a photo was taken at in WebP, HEIC/HEIF and AVIF (for JPEG and
// PNG see lib/upload-safety.ts, which calls this, for TIFF, DNG and films
// lib/media-location.ts). Nothing is encoded again:
// the EXIF data stays, with its orientation, only its GPS directory is
// emptied.
//
// - WebP: chunks in a RIFF file. "EXIF" is changed in place, "XMP " (which
//   can repeat the position) is left out, with the file's size and the flag
//   for it corrected.
// - HEIC, HEIF, AVIF: items in an ISO base media file, found through the
//   lists of the `meta` box (iinf: what, iloc: where, in one or more pieces).
//   Everything keeps its size and its place, so no offset has to change: the
//   GPS directory becomes zeros, an XMP item naming a position an empty one.
//
// Only headers and metadata are read, so a file may have any size. The
// numbers in a file are whatever its sender wrote: every length is checked
// against the file, every list and the bytes read have a limit. What does
// not fit stays as it is.

// The file: in memory or on disk. `read` gives less at its end.
export type PhotoSource = { size: number; read(at: number, length: number): Buffer };
// What the new file is made of: ranges of the old one and changed bytes.
// `patches`: the same when every byte keeps its place – only these are
// written into the file, whatever its size.
export type PhotoPlan = { ranges: ([number, number] | Buffer)[]; patches?: { at: number; data: Buffer }[] };

const LIMITS = { boxes: 20_000, chunks: 100_000, meta: 32 * 1024 * 1024, item: 16 * 1024 * 1024, items: 64 * 1024 * 1024, extents: 4_096 };
const text = (data: Buffer, at: number, length: number) => data.subarray(at, at + length).toString("latin1");

// Empties the GPS directory of a TIFF block (EXIF) starting at `tiff`.
export function clearGps(segment: Buffer, tiff: number) {
  const little = text(segment, tiff, 2) === "II";
  const u16 = (at: number) => (little ? segment.readUInt16LE(at) : segment.readUInt16BE(at));
  const u32 = (at: number) => (little ? segment.readUInt32LE(at) : segment.readUInt32BE(at));
  const ifd0 = tiff + u32(tiff + 4);
  const entries = u16(ifd0);
  const seen = new Set<number>();
  // Directories pointing to each other's bytes end here.
  let left = segment.length + 65_536;
  for (let i = 0; i < entries && seen.size < 16; i++) {
    const entry = ifd0 + 2 + i * 12;
    if (u16(entry) !== 0x8825) continue;
    const gps = tiff + u32(entry + 8);
    if (gps + 2 > segment.length) return;
    if (seen.has(gps)) continue;
    seen.add(gps);
    const count = u16(gps);
    const sizes: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };
    for (let k = 0; k < count; k++) {
      const field = gps + 2 + k * 12;
      if (field + 12 > segment.length) break;
      const bytes = (sizes[u16(field + 2)] || 1) * u32(field + 4);
      // Values longer than four bytes live elsewhere: zero them too.
      if (bytes > 4) {
        const at = tiff + u32(field + 8);
        if (at + bytes <= segment.length && (left -= bytes) >= 0) segment.fill(0, at, at + bytes);
      }
      segment.fill(0, field, field + 12);
    }
    segment.fill(0, gps, gps + 2);
  }
}
const isTiff = (data: Buffer, at: number) => /^(II\*\0|MM\0\*)$/.test(text(data, at, 4));
// The block without its position; null when it has none.
function withoutGps(data: Buffer, tiff: number): Buffer | null {
  if (!isTiff(data, tiff)) return null;
  const copy = Buffer.from(data);
  try {
    clearGps(copy, tiff);
  } catch {
    // A directory pointing out of the block: what was emptied counts.
  }
  return copy.equals(data) ? null : copy;
}

// ---- Which files ----

const HEIF_BRAND = /^(hei[cxms]|hev[cxms]|mif[12]|msf1|miaf|avi[fso])$/;
export type PhotoFormat = "webp" | "heif";
// By the content: browsers often name no type for a .heic, and it is then
// stored as application/octet-stream.
export function photoFormat(head: Buffer): PhotoFormat | null {
  if (text(head, 0, 4) === "RIFF" && text(head, 8, 4) === "WEBP") return "webp";
  if (text(head, 4, 4) !== "ftyp" || head.length < 12) return null;
  // The main brand, then (after a version) the compatible ones.
  const end = Math.min(head.length, head.readUInt32BE(0), 256);
  for (let at = 8; at + 4 <= end; at += at === 8 ? 8 : 4) if (HEIF_BRAND.test(text(head, at, 4))) return "heif";
  return null;
}

export function photoPlan(file: PhotoSource): PhotoPlan | null {
  const format = photoFormat(file.read(0, 256));
  return format === "webp" ? webpPlan(file) : format === "heif" ? heifPlan(file) : null;
}

// ---- WebP ----

function webpPlan(file: PhotoSource): PhotoPlan | null {
  type Change = { at: number; end: number; data: Buffer | null };
  const changes: Change[] = [];
  const riff = file.read(4, 4).readUInt32LE(0);
  const riffEnd = 8 + riff;
  let flags: { at: number; value: number } | null = null;
  let removed = 0;
  let dropped = false;
  let left = LIMITS.items;
  let pos = 12;
  for (let n = 0; pos + 8 <= file.size; n++) {
    if (n >= LIMITS.chunks) return null;
    const top = file.read(pos, 8);
    const type = text(top, 0, 4);
    if (!/^[\x20-\x7e]{4}$/.test(type)) break;
    const length = top.readUInt32LE(4);
    const end = Math.min(file.size, pos + 8 + length + (length % 2));
    if (type === "VP8X" && !flags && length >= 1) flags = { at: pos + 8, value: file.read(pos + 8, 1)[0] ?? 0 };
    else if (type === "XMP ") {
      changes.push({ at: pos, end, data: null });
      dropped = true;
      if (pos < riffEnd) removed += Math.min(end, riffEnd) - pos;
    } else if (type === "EXIF" && length <= LIMITS.item && (left -= length) >= 0) {
      const data = file.read(pos + 8, length);
      // Some writers put JPEG's marker in front.
      const clean = withoutGps(data, text(data, 0, 6) === "Exif\0\0" ? 6 : 0);
      if (clean) changes.push({ at: pos + 8, end: pos + 8 + clean.length, data: clean });
    }
    pos = end;
  }
  if (!changes.length) return null;
  if (dropped) {
    const size = Buffer.alloc(4);
    size.writeUInt32LE(riff - removed);
    changes.push({ at: 4, end: 8, data: size });
    if (flags) changes.push({ at: flags.at, end: flags.at + 1, data: Buffer.from([flags.value & ~0x04]) });
  }
  return planOf(file.size, changes);
}

export function planOf(size: number, changes: { at: number; end: number; data: Buffer | null }[]): PhotoPlan {
  const ranges: PhotoPlan["ranges"] = [];
  let pos = 0;
  for (const change of [...changes].sort((a, b) => a.at - b.at)) {
    if (change.at > pos) ranges.push([pos, change.at]);
    if (change.data) ranges.push(change.data);
    pos = change.end;
  }
  if (pos < size) ranges.push([pos, size]);
  const patches = changes.flatMap(({ at, end, data }) => (data?.length === end - at ? [{ at, data }] : []));
  return patches.length === changes.length ? { ranges, patches } : { ranges };
}

// ---- HEIC, HEIF, AVIF ----

// `start`: of its content, behind its header at `head`.
export type Box = { type: string; head: number; start: number; end: number };
// The box at `at` in a list ending at `end`; null when it does not fit.
function boxAt(read: (at: number, length: number) => Buffer, at: number, end: number): Box | null {
  const top = read(at, 16);
  if (top.length < 8) return null;
  let size = top.readUInt32BE(0),
    header = 8;
  if (size === 1) {
    if (top.length < 16) return null;
    size = top.readUInt32BE(8) * 2 ** 32 + top.readUInt32BE(12);
    header = 16;
  } else if (size === 0) size = end - at;
  if (size < header || at + size > end) return null;
  return { type: text(top, 4, 4), head: at, start: at + header, end: at + size };
}
export function boxesIn(read: (at: number, length: number) => Buffer, start: number, end: number, budget = { boxes: LIMITS.boxes }): Box[] {
  const boxes: Box[] = [];
  for (let at = start; at + 8 <= end && budget.boxes-- > 0; ) {
    const box = boxAt(read, at, end);
    if (!box) break;
    boxes.push(box);
    at = box.end;
  }
  return boxes;
}

const POSITION = /gps|latitude|longitude|LocationCreated|LocationShown/i;
const EMPTY_XMP = '<x:xmpmeta xmlns:x="adobe:ns:meta/"/>';
// An XMP item without anything in it, as long as before. Others stay: they
// also describe a photo's depth and brightness pictures.
function withoutPosition(data: Buffer): Buffer | null {
  // UTF-16 too: without the zeros between its letters.
  if (!POSITION.test(data.toString("latin1").replaceAll("\0", ""))) return null;
  const empty = Buffer.alloc(data.length, " ");
  if (data.length >= EMPTY_XMP.length) empty.write(EMPTY_XMP, "latin1");
  return empty;
}
// An EXIF item starts with the distance from here to its TIFF header.
function exifItem(data: Buffer): Buffer | null {
  if (data.length < 12) return null;
  const stated = 4 + data.readUInt32BE(0);
  if (isTiff(data, stated)) return withoutGps(data, stated);
  for (let at = 0; at <= 64; at++) if (isTiff(data, at)) return withoutGps(data, at);
  return null;
}

type Kind = "exif" | "xmp";
// iinf: the items with metadata, by their number.
function metadataItems(meta: Buffer, box: Box): Map<number, Kind> {
  const found = new Map<number, Kind>();
  const read = (at: number, length: number) => meta.subarray(at, at + length);
  const first = box.start + 4 + (meta[box.start] === 0 ? 2 : 4);
  for (const entry of boxesIn(read, first, box.end)) {
    const version = meta[entry.start];
    if (entry.type !== "infe" || (version !== 2 && version !== 3)) continue;
    let at = entry.start + 4;
    if (at + (version === 2 ? 8 : 10) > entry.end) continue;
    const item = version === 2 ? meta.readUInt16BE(at) : meta.readUInt32BE(at);
    at += (version === 2 ? 2 : 4) + 2;
    const type = text(meta, at, 4);
    if (type === "Exif") found.set(item, "exif");
    else if (type === "mime") {
      const [, content = "", encoding = ""] = text(meta, at + 4, Math.min(entry.end - at - 4, 4096)).split("\0");
      if (/^application\/rdf\+xml/i.test(content) && !encoding) found.set(item, "xmp");
    }
  }
  return found;
}

type Extent = { at: number; length: number };
// iloc: where these items lie in the file.
function placesOf(meta: Buffer, box: Box, wanted: ReadonlyMap<number, Kind>, size: number, idat: Extent | null): Map<number, Extent[]> {
  const places = new Map<number, Extent[]>();
  const version = meta[box.start];
  if (version > 2) return places;
  let at = box.start + 4;
  const number = (bytes: number) => {
    if (at + bytes > box.end) throw new RangeError();
    const value = bytes === 0 ? 0 : bytes === 2 ? meta.readUInt16BE(at) : bytes === 4 ? meta.readUInt32BE(at) : meta.readUInt32BE(at) * 2 ** 32 + meta.readUInt32BE(at + 4);
    at += bytes;
    return value;
  };
  const sizes = number(2);
  const width = (shift: number) => (sizes >> shift) & 15;
  const offsetSize = width(12),
    lengthSize = width(8),
    baseSize = width(4),
    indexSize = version ? width(0) : 0;
  if ([offsetSize, lengthSize, baseSize, indexSize].some((n) => n !== 0 && n !== 4 && n !== 8)) return places;
  const items = number(version < 2 ? 2 : 4);
  let extents = 0;
  for (let i = 0; i < items; i++) {
    const item = number(version < 2 ? 2 : 4);
    const method = version ? number(2) & 15 : 0;
    const elsewhere = number(2);
    const base = number(baseSize);
    const count = number(2);
    // 0: from the start of the file, 1: in the `idat` box. Relative to
    // another item (2) or in another file: not written by any camera.
    const area = method === 0 ? { at: 0, length: size } : method === 1 ? idat : null;
    if (!wanted.has(item) || elsewhere || !area || (extents += count) > LIMITS.extents) {
      at += count * (indexSize + offsetSize + lengthSize);
      continue;
    }
    const list: Extent[] = [];
    for (let k = 0; k < count; k++) {
      number(indexSize);
      const offset = base + number(offsetSize);
      // Without a length: all there is.
      const length = number(lengthSize) || area.length - offset;
      if (length <= 0 || offset + length > area.length) {
        list.length = 0;
        at += (count - k - 1) * (indexSize + offsetSize + lengthSize);
        break;
      }
      list.push({ at: area.at + offset, length });
    }
    if (list.length) places.set(item, list);
  }
  return places;
}

function heifPlan(file: PhotoSource): PhotoPlan | null {
  const changes: { at: number; end: number; data: Buffer }[] = [];
  let left = LIMITS.items;
  for (const box of boxesIn(file.read, 0, file.size)) {
    if (box.type !== "meta" || box.end - box.start > LIMITS.meta) continue;
    try {
      const meta = file.read(box.start, box.end - box.start);
      const inside = boxesIn((at, length) => meta.subarray(at, at + length), 4, meta.length);
      const iinf = inside.find((b) => b.type === "iinf"),
        iloc = inside.find((b) => b.type === "iloc"),
        idat = inside.find((b) => b.type === "idat");
      if (!iinf || !iloc) continue;
      const kinds = metadataItems(meta, iinf);
      if (!kinds.size) continue;
      for (const [item, extents] of placesOf(meta, iloc, kinds, file.size, idat ? { at: box.start + idat.start, length: idat.end - idat.start } : null)) {
        const length = extents.reduce((sum, e) => sum + e.length, 0);
        if (length > LIMITS.item || length > left) continue;
        left -= length;
        const data = Buffer.concat(extents.map((e) => file.read(e.at, e.length)));
        if (data.length !== length) continue;
        const clean = kinds.get(item) === "exif" ? exifItem(data) : withoutPosition(data);
        if (!clean) continue;
        let from = 0;
        for (const extent of extents) {
          const part = clean.subarray(from, from + extent.length);
          if (!part.equals(data.subarray(from, from + extent.length))) changes.push({ at: extent.at, end: extent.at + extent.length, data: part });
          from += extent.length;
        }
      }
    } catch {
      // Lists that end too early: this one stays as it is.
    }
  }
  // Two items in the same bytes: no photo looks like this.
  changes.sort((a, b) => a.at - b.at);
  if (!changes.length || changes.some((change, i) => i > 0 && change.at < changes[i - 1].end)) return null;
  return planOf(file.size, changes);
}
