// TIFF, DNG and films lose the place they were taken at and nothing else
// (lib/media-location.ts), in memory and on disk alike.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, openSync, readFileSync, statSync, truncateSync, writeFileSync, writeSync, closeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hasLocation, stripLocation, stripLocationFile, uploadMime } from "../lib/upload-safety";
import { clearXmpPosition } from "../lib/media-location";
import { DEVELOPED, film, PLACE, tiffFile } from "./helpers/located-media";
import { box } from "./helpers/located-photos";

const dir = mkdtempSync(join(tmpdir(), "flowplan-media-"));
let serial = 0;
async function cleaned(data: Buffer, mime: string) {
  const before = Buffer.from(data);
  const out = stripLocation(data, mime);
  assert.ok(data.equals(before), "the input is not touched");
  assert.equal(out.length, data.length);
  const path = join(dir, `media-${++serial}`);
  writeFileSync(path, data);
  const changes = !out.equals(data);
  assert.equal(hasLocation(path, mime), changes);
  assert.equal(await stripLocationFile(path, mime), changes);
  assert.ok(readFileSync(path).equals(out), "the same bytes on disk and in memory");
  assert.equal(await stripLocationFile(path, mime), false, "nothing left to remove");
  return out;
}
// Where two files of the same length differ.
const differences = (a: Buffer, b: Buffer) => [...a.keys()].filter((i) => a[i] !== b[i]);

test("XMP: the fields of the position become spaces, the others stay", () => {
  const out = clearXmpPosition(DEVELOPED)!.toString("latin1");
  assert.equal(out.length, DEVELOPED.length);
  assert.equal(
    out.replace(/\s+/g, " "),
    `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><rdf:Description crs:Exposure2012="+0.50" dc:title="A B"> <crs:Look>Soft</crs:Look></rdf:Description></rdf:RDF></x:xmpmeta>`,
  );
  assert.equal(clearXmpPosition(Buffer.from(out, "latin1")), null);
  assert.equal(clearXmpPosition(Buffer.from('<a:GPSLatitude>52')), null);
});

for (const [name, options] of [
  ["big-endian", {}],
  ["little-endian", { little: true }],
  ["BigTIFF", { big: true }],
  ["BigTIFF, little-endian", { big: true, little: true }],
] as const)
  test(`TIFF (${name}): only the GPS directory and the XMP position go`, async () => {
    const { data, places, latitude } = tiffFile(options);
    assert.ok(data.includes(latitude));
    const out = await cleaned(data, "image/tiff");
    assert.ok(!out.includes(latitude));
    assert.ok(!/GPS|LocationShown|Berlin/.test(out.toString("latin1")));
    assert.ok(out.includes("Exposure2012"));
    for (const at of differences(data, out)) assert.ok((at >= places.gps && at < places.tail) || (at >= places.xmp && at < places.sub), `byte ${at}`);
    // The empty directory: no entries, zeros up to the end of its values.
    assert.ok(out.subarray(places.gps, places.tail).every((byte) => byte === 0));
  });

test("DNG: recognised without a type, a TIFF without a position stays", async () => {
  const { data, latitude } = tiffFile({ little: true });
  const mime = uploadMime("", "IMG_0001.dng", data);
  assert.equal(mime, "application/octet-stream");
  assert.ok(!(await cleaned(data, mime)).includes(latitude));
  assert.ok(!stripLocation(data, "image/x-adobe-dng").includes(latitude));
  // Something that says it is another kind of file.
  assert.ok(stripLocation(data, "application/pdf").equals(data));
});

test("TIFF: a GPS directory naming the picture as its value is left alone", async () => {
  const { data, places } = tiffFile({ xmp: Buffer.from("<x:xmpmeta/>") });
  // The latitude's offset (second entry) into the strip, and to the header.
  for (const target of [places.picture + 20, 2, places.first + 4]) {
    const wrong = Buffer.from(data);
    wrong.writeUInt32BE(target, places.gps + 2 + 12 + 8);
    assert.ok((await cleaned(wrong, "image/tiff")).equals(wrong));
  }
  // The GPS pointer to the first directory.
  const loop = Buffer.from(data);
  loop.writeUInt32BE(places.first, places.first + 2 + 5 * 12 + 8);
  assert.ok((await cleaned(loop, "image/tiff")).equals(loop));
});

for (const [name, options, mime] of [
  ["MP4", { version: true }, "video/mp4"],
  ["MOV", {}, "video/quicktime"],
  ["MOV of old without a brand", { ftyp: false }, "video/quicktime"],
  ["M4V for streaming (moov first)", { atEnd: false }, "video/x-m4v"],
  ["MOV without a type", {}, "application/octet-stream"],
  ["M4A", {}, "audio/mp4"],
] as const)
  test(`${name}: the position is gone, every other byte in its place`, async () => {
    const data = film(options);
    const out = await cleaned(data, mime);
    const text = out.toString("latin1");
    assert.ok(!text.includes(PLACE) && !/GPS|\xa9xyz|loci/.test(text));
    for (const kept of ["Apple", "Track", "\xa9mak", "com.apple.quicktime.make", "Exposure2012"]) assert.ok(text.includes(kept), kept);
    // The film itself, and the lists around it: the same boxes, the same sizes.
    assert.ok(out.includes(box("mdat", Buffer.alloc(900, 5))));
    assert.equal(text.match(/free/g)?.length, 5);
    assert.ok(differences(data, out).length < 700);
  });

test("a large film: only its metadata is read and written", async () => {
  const path = join(dir, "large.mov");
  // 6 GB, sparse: a mdat box with a 64-bit size, then the metadata.
  const media = 6 * 1024 ** 3;
  const small = film({ media: Buffer.alloc(0) });
  const moov = small.subarray(small.indexOf("moov") - 4);
  const head = Buffer.alloc(16);
  head.writeUInt32BE(1);
  head.write("mdat", 4);
  head.writeBigUInt64BE(BigInt(media), 8);
  const fd = openSync(path, "w");
  writeSync(fd, head, 0, 16, 0);
  writeSync(fd, moov, 0, moov.length, media);
  closeSync(fd);
  const started = Date.now();
  assert.equal(await stripLocationFile(path, "video/quicktime"), true);
  assert.ok(Date.now() - started < 2_000);
  assert.equal(statSync(path).size, media + moov.length);
  assert.equal(hasLocation(path, "video/quicktime"), false);
  truncateSync(path, 0);
});

test("broken and hostile files stay whole and end quickly", async () => {
  for (const [data, mime] of [[tiffFile().data, "image/tiff"], [tiffFile({ big: true }).data, "image/tiff"], [film({ media: Buffer.alloc(9) }), "video/mp4"]] as const) {
    for (let length = 0; length < data.length; length += 7) assert.equal(stripLocation(data.subarray(0, length), mime).length, length);
    for (let i = 0; i < data.length; i++)
      for (const value of [0, 0x7f, 0xff]) {
        const broken = Buffer.from(data);
        broken[i] = value;
        assert.equal(stripLocation(broken, mime).length, broken.length);
      }
  }
  const started = Date.now();
  // Millions of empty boxes, tracks in tracks.
  const boxes = Buffer.concat([box("ftyp", Buffer.from("isom\0\0\0\0")), box("moov", Buffer.alloc(16 * 1024 * 1024, box("trak")))]);
  assert.ok(stripLocation(boxes, "video/mp4").equals(boxes));
  const nested = box("moov", ...Array.from({ length: 2_000 }, () => box("trak", Buffer.alloc(8 * 1024, box("udta")))));
  assert.ok(stripLocation(nested, "video/mp4").equals(nested));
  // Directories in a ring, each with thousands of entries.
  const ring = Buffer.alloc(8 * 1024 * 1024);
  ring.write("MM\0*", 0, "latin1");
  ring.writeUInt32BE(8, 4);
  for (let at = 8, n = 0; n < 150; n++, at += 49_160) {
    ring.writeUInt16BE(4_096, at);
    for (let i = 0; i < 4_096; i++) {
      ring.writeUInt16BE(0x014a, at + 2 + i * 12);
      ring.writeUInt16BE(4, at + 4 + i * 12);
      ring.writeUInt32BE(200, at + 6 + i * 12);
      ring.writeUInt32BE(8, at + 10 + i * 12);
    }
    ring.writeUInt32BE(at + 49_160, at + 2 + 4_096 * 12);
  }
  assert.equal(stripLocation(ring, "image/tiff").length, ring.length);
  // Names without an end, and elements that are never closed.
  for (const word of ["gps", "<a:gps ", "<a:gps>", ' x:gps="', " x:", "<a:gpsgpslatitude"]) clearXmpPosition(Buffer.alloc(4 * 1024 * 1024, word));
  assert.ok(Date.now() - started < 8_000, `${Date.now() - started} ms`);
});
