// Small TIFF, DNG and film files with a position, built by hand
// (lib/media-location.ts); the picture and the film are filler bytes.
import { box, LATITUDE, XMP } from "./located-photos";

// `XMP` of a photo with fields that have to stay.
export const DEVELOPED = Buffer.from(
  `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><rdf:Description crs:Exposure2012="+0.50" exif:GPSLatitude="52,31.2N"\n exif:GPSLongitude='13,24.1E' dc:title="A B">` +
    `<Iptc4xmpExt:LocationShown><rdf:Bag><rdf:li>Berlin</rdf:li></rdf:Bag></Iptc4xmpExt:LocationShown><exif:GPSAltitude>34/1</exif:GPSAltitude><crs:Look>Soft</crs:Look></rdf:Description></rdf:RDF></x:xmpmeta>`,
  "latin1",
);

type Tiff = { little?: boolean; big?: boolean; xmp?: Buffer; picture?: Buffer };
// A picture with its data in one strip, an EXIF directory, a second picture
// in a SubIFD (as in a DNG), XMP and a GPS directory.
export function tiffFile({ little = false, big = false, xmp = DEVELOPED, picture = Buffer.alloc(301, 9) }: Tiff = {}) {
  const num = (n: number, bytes: number) => {
    const out = Buffer.alloc(bytes);
    if (bytes === 8) little ? out.writeBigUInt64LE(BigInt(n)) : out.writeBigUInt64BE(BigInt(n));
    else if (little) out.writeUIntLE(n, 0, bytes);
    else out.writeUIntBE(n, 0, bytes);
    return out;
  };
  const width = big ? 8 : 4;
  const padded = (data: Buffer) => Buffer.concat([data, Buffer.alloc(width - data.length)]);
  const entry = (tag: number, type: number, count: number, value: Buffer) => Buffer.concat([num(tag, 2), num(type, 2), num(count, width), padded(value)]);
  const directory = (...entries: Buffer[]) => Buffer.concat([num(entries.length, big ? 8 : 2), ...entries, num(0, width)]);
  const latitude = little ? Buffer.from(LATITUDE).swap32() : LATITUDE;
  const build = (at: Record<string, number>) => {
    const to = (name: string) => num(at[name] ?? 0, width);
    const parts: [string, Buffer][] = [
      ["head", Buffer.concat([Buffer.from(little ? "II" : "MM"), num(big ? 43 : 42, 2), ...(big ? [num(8, 2), num(0, 2)] : []), to("first")])],
      ["picture", picture],
      [
        "first",
        directory(
          entry(0x0111, 4, 1, to("picture").subarray(big && !little ? 4 : 0).subarray(0, 4)),
          entry(0x0117, 4, 1, num(picture.length, 4)),
          entry(0x014a, 4, 1, to("sub").subarray(big && !little ? 4 : 0).subarray(0, 4)),
          entry(0x02bc, 1, xmp.length, to("xmp")),
          entry(0x8769, 4, 1, to("exif").subarray(big && !little ? 4 : 0).subarray(0, 4)),
          entry(0x8825, 4, 1, to("gps").subarray(big && !little ? 4 : 0).subarray(0, 4)),
        ),
      ],
      ["xmp", xmp],
      ["sub", directory(entry(0x0112, 3, 1, num(6, 2)))],
      ["exif", directory(entry(0x829a, 5, 1, big ? num(1, 8) : to("exposure")))],
      ["exposure", num(1, 8)],
      ["gps", directory(entry(1, 2, 2, Buffer.from("N\0")), entry(2, 5, 3, to("latitude")))],
      ["latitude", latitude],
      ["tail", Buffer.from("tail")],
    ];
    const places: Record<string, number> = {};
    let length = 0;
    for (const [name, data] of parts) {
      places[name] = length;
      length += data.length;
    }
    return { data: Buffer.concat(parts.map(([, data]) => data)), places };
  };
  const { places } = build({});
  return { ...build(places), latitude };
}

export const PLACE = "+52.5200+013.4050/";
const u32 = (n: number) => {
  const out = Buffer.alloc(4);
  out.writeUInt32BE(n);
  return out;
};
const keyName = (name: string) => Buffer.concat([u32(8 + name.length), Buffer.from("mdta" + name)]);
const value = (s: string) => box("data", u32(1), u32(0), Buffer.from(s));
const item = (index: number, s: string) => {
  const out = box("free", value(s));
  out.writeUInt32BE(index, 4);
  return out;
};
const XMP_ID = Buffer.from("be7acfcb97a942e89c71999491e3afac", "hex");
// The metadata list as QuickTime writes it, and the one of an MP4 (with a
// version in front).
export const list = (version = false) =>
  box(
    "meta",
    ...(version ? [u32(0)] : []),
    box("hdlr", Buffer.alloc(8), Buffer.from("mdta"), Buffer.alloc(12)),
    box("keys", u32(0), u32(3), keyName("com.apple.quicktime.make"), keyName("com.apple.quicktime.location.ISO6709"), keyName("com.apple.quicktime.location.name")),
    box("ilst", item(1, "Apple"), item(2, PLACE), item(3, PLACE)),
  );
const located = () => box("\xa9xyz", Buffer.from([0, PLACE.length, 0x15, 0xc7]), Buffer.from(PLACE));
export function film({ ftyp = true, version = false, atEnd = true, media = Buffer.alloc(900, 5) } = {}) {
  const track = box("trak", box("tkhd", Buffer.alloc(20, 1)), box("udta", box("name", Buffer.from("Track")), located()), box("mdia", box("stco", u32(0), u32(1), u32(48))));
  const moov = box(
    "moov",
    box("mvhd", Buffer.alloc(30, 2)),
    track,
    box("udta", box("\xa9mak", Buffer.from("\0\x05\0\0Apple")), located(), box("loci", u32(0), Buffer.from(PLACE)), box("XMP_", DEVELOPED), u32(0)),
    list(version),
  );
  const head = ftyp ? [box("ftyp", Buffer.from("isom\0\0\0\0isommp42"))] : [];
  const data = box("mdat", media);
  return Buffer.concat([...head, ...(atEnd ? [data, moov] : [moov, data]), box("uuid", XMP_ID, XMP)]);
}
