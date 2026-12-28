// Small photos with a position, built by hand: the containers of WebP, HEIC
// and AVIF around EXIF and XMP data; the picture itself is random bytes.
import { randomBytes } from "node:crypto";

const u16 = (n: number) => Buffer.from([n >> 8, n & 255]);
const u32 = (n: number) => {
  const out = Buffer.alloc(4);
  out.writeUInt32BE(n);
  return out;
};
const latin = (s: string) => Buffer.from(s, "latin1");

// The bytes of the latitude in `tiff()`: 52° 31' 12".
export const LATITUDE = Buffer.from([0, 0, 0, 52, 0, 0, 0, 1, 0, 0, 0, 31, 0, 0, 0, 1, 0, 0, 0, 12, 0, 0, 0, 1]);
// An orientation (6) and a GPS directory with its latitude outside the entry.
export function tiff() {
  const entry = (tag: number, type: number, count: number, value: Buffer) => Buffer.concat([u16(tag), u16(type), u32(count), value]);
  return Buffer.concat([
    latin("MM\0*"),
    u32(8),
    u16(2),
    entry(0x0112, 3, 1, Buffer.from([0, 6, 0, 0])),
    entry(0x8825, 4, 1, u32(38)),
    u32(0),
    u16(2),
    entry(1, 2, 2, latin("N\0\0\0")),
    entry(2, 5, 3, u32(68)),
    u32(0),
    LATITUDE,
  ]);
}
export const XMP = latin(`<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><rdf:Description exif:GPSLatitude="52,31.2N"/></rdf:RDF></x:xmpmeta>`);

type Webp = { exif?: Buffer; xmp?: Buffer | null; picture?: Buffer };
export function webp({ exif = tiff(), xmp = XMP, picture = randomBytes(501) }: Webp = {}) {
  const chunk = (type: string, data: Buffer) => {
    const size = Buffer.alloc(4);
    size.writeUInt32LE(data.length);
    return Buffer.concat([latin(type), size, data, Buffer.alloc(data.length % 2)]);
  };
  const vp8x = Buffer.from([0x20 | 0x08 | (xmp ? 0x04 : 0), 0, 0, 0, 9, 0, 0, 9, 0, 0]);
  const body = Buffer.concat([latin("WEBP"), chunk("VP8X", vp8x), chunk("ICCP", Buffer.alloc(7, 1)), chunk("VP8 ", picture), chunk("EXIF", exif), ...(xmp ? [chunk("XMP ", xmp)] : [])]);
  const size = Buffer.alloc(4);
  size.writeUInt32LE(body.length);
  return Buffer.concat([latin("RIFF"), size, body]);
}

export const box = (type: string, ...parts: Buffer[]) => {
  const data = Buffer.concat(parts);
  return Buffer.concat([u32(8 + data.length), latin(type), data]);
};
type Heif = { brand?: string; where?: "mdat" | "idat" | "pieces"; xmp?: Buffer; wide?: boolean; picture?: Buffer };
// `where`: the metadata behind the picture in mdat, in the idat box, or in
// mdat in two pieces with others between them.
export function heif({ brand = "heic", where = "mdat", xmp = XMP, wide = false, picture = randomBytes(700) }: Heif = {}) {
  const exif = Buffer.concat([u32(6), latin("Exif\0\0"), tiff()]);
  const infe = (id: number, type: string, more = "") => box("infe", Buffer.from([2, 0, 0, 0]), u16(id), u16(0), latin(`${type}\0${more}`));
  const iinf = box("iinf", u32(0), u16(3), infe(1, "hvc1"), infe(2, "Exif"), infe(3, "mime", "application/rdf+xml\0"));
  const offset = (n: number) => (wide ? Buffer.concat([u32(0), u32(n)]) : u32(n));
  const cut = 60;
  // Built twice: the offsets depend on the length of the lists.
  const build = (start: number) => {
    const at = where === "idat" ? 0 : start + picture.length;
    const pieces: [number, number][] = where === "pieces" ? [[at, cut], [at + cut + 9, exif.length - cut]] : [[at, exif.length]];
    const xmpAt = at + exif.length + (where === "pieces" ? 9 : 0);
    const item = (id: number, method: number, extents: [number, number][]) => Buffer.concat([u16(id), u16(method), u16(0), u16(extents.length), ...extents.flatMap(([from, length]) => [offset(from), u32(length)])]);
    const method = where === "idat" ? 1 : 0;
    const iloc = box("iloc", Buffer.from([1, 0, 0, 0, wide ? 0x84 : 0x44, 0x00]), u16(3), item(1, 0, [[start, picture.length]]), item(2, method, pieces), item(3, method, [[xmpAt, xmp.length]]));
    const metadata = where === "pieces" ? Buffer.concat([exif.subarray(0, cut), Buffer.alloc(9, 7), exif.subarray(cut), xmp]) : Buffer.concat([exif, xmp]);
    const meta = box("meta", u32(0), box("hdlr", Buffer.alloc(24)), box("pitm", u32(0), u16(1)), iinf, iloc, ...(where === "idat" ? [box("idat", metadata)] : []));
    const head = Buffer.concat([box("ftyp", latin(brand), u32(0), latin("mif1"), latin(brand)), meta]);
    return { head, file: Buffer.concat([head, box("mdat", picture, ...(where === "idat" ? [] : [metadata]))]) };
  };
  return build(build(0).head.length + 8).file;
}
