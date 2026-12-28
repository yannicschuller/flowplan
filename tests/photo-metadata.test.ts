// Photos in WebP, HEIC and AVIF lose the place they were taken at and nothing
// else (modules/files/photo-metadata.ts), in memory and on disk alike.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { losesLocation, stripLocation, stripLocationFile, uploadMime } from "../modules/files/upload-safety";
import { clearGps } from "../modules/files/photo-metadata";
import { box, heif, LATITUDE, tiff, webp, XMP } from "./helpers/located-photos";

const dir = mkdtempSync(join(tmpdir(), "flowplan-photos-"));
let serial = 0;
async function onDisk(data: Buffer, mime: string) {
  const path = join(dir, `photo-${++serial}`);
  writeFileSync(path, data);
  const changed = await stripLocationFile(path, mime);
  const at = statSync(path).mtimeMs;
  assert.equal(await stripLocationFile(path, mime), false, "nothing left to remove");
  assert.equal(statSync(path).mtimeMs, at);
  return { changed, data: readFileSync(path) };
}
async function cleaned(data: Buffer, mime: string) {
  assert.ok(data.includes(LATITUDE));
  const before = Buffer.from(data);
  const out = stripLocation(data, mime);
  assert.ok(data.equals(before), "the input is not touched");
  const disk = await onDisk(data, mime);
  assert.equal(disk.changed, true);
  assert.ok(disk.data.equals(out), "the same bytes on disk and in memory");
  assert.ok(!out.includes(LATITUDE));
  assert.ok(!out.includes("GPSLatitude"));
  return out;
}
const untouched = async (data: Buffer, mime: string) => {
  assert.ok(stripLocation(data, mime).equals(data));
  assert.equal((await onDisk(data, mime)).changed, false);
};
// What stays of the EXIF data: everything but the GPS directory.
const withoutGps = () => {
  const data = tiff();
  data.fill(0, 38, 38 + 2 + 24);
  data.fill(0, 68, 68 + 24);
  return data;
};

test("WebP: the EXIF position is emptied, XMP goes, sizes and flags fit", async () => {
  const picture = Buffer.alloc(501, 9);
  assert.ok((await cleaned(webp({ picture }), "image/webp")).equals(webp({ exif: withoutGps(), xmp: null, picture })));
  // Without XMP nothing moves; with JPEG's marker in front of the EXIF data.
  const marked = (exif: Buffer) => webp({ exif: Buffer.concat([Buffer.from("Exif\0\0"), exif]), xmp: null, picture });
  assert.ok((await cleaned(marked(tiff()), "image/webp")).equals(marked(withoutGps())));
  // Something behind the picture stays.
  const tail = Buffer.from([0, 1, 2]);
  assert.ok((await cleaned(Buffer.concat([webp({ picture }), tail]), "image/webp")).subarray(-3).equals(tail));
});

for (const [name, options, mime] of [
  ["HEIC", {}, "image/heic"],
  ["HEIF with 8-byte offsets", { brand: "mif1", wide: true }, "image/heif"],
  ["AVIF", { brand: "avif" }, "image/avif"],
  ["HEIC with its metadata in idat", { where: "idat" }, "image/heic"],
  ["AVIF with EXIF in two pieces", { brand: "avif", where: "pieces" }, "image/avif"],
] as const)
  test(`${name}: position gone, every byte else in its place`, async () => {
    const data = heif(options);
    const out = await cleaned(data, mime);
    assert.equal(out.length, data.length);
    // Only bytes of the GPS directory and of the XMP item differ.
    const exif = withoutGps();
    if (!("where" in options) || options.where !== "pieces") assert.ok(out.includes(exif), "orientation and the rest of EXIF stay");
    const xmpAt = data.indexOf(XMP);
    let gps = 0;
    for (let i = 0; i < data.length; i++) if (data[i] !== out[i] && (i < xmpAt || i >= xmpAt + XMP.length)) gps++;
    assert.ok(gps > 0 && gps <= 2 + 24 + 24);
    assert.match(out.subarray(xmpAt, xmpAt + XMP.length).toString("latin1"), /^<x:xmpmeta [^<>]*\/> +$/);
  });

test("XMP that names no place stays (depth and brightness pictures)", async () => {
  const xmp = Buffer.from('<x:xmpmeta><rdf:Description HDRGainMap:HDRGainMapVersion="65536"/></x:xmpmeta>');
  assert.ok((await cleaned(heif({ xmp }), "image/heic")).includes(xmp));
});

test("the format is seen by its content: a .heic the browser sent without a type", async () => {
  const data = heif();
  for (const type of ["", "application/octet-stream"]) {
    const mime = uploadMime(type, "IMG_0001.heic", data);
    assert.equal(mime, "application/octet-stream");
    assert.equal(losesLocation(mime, data.subarray(0, 512)), true);
    await cleaned(data, mime);
  }
  // A main brand of its own with a known one behind it.
  await cleaned(heif({ brand: "abcd" }), "application/octet-stream");
  // Films and other files are none.
  assert.equal(losesLocation("application/octet-stream", box("ftyp", Buffer.from("isom\0\0\0\0isommp42"))), false);
  await untouched(data, "video/mp4");
});

test("a large file: only its metadata is read and rewritten", async () => {
  await cleaned(heif({ picture: Buffer.alloc(20 * 1024 * 1024, 3) }), "image/heic");
  await cleaned(webp({ picture: Buffer.alloc(20 * 1024 * 1024, 3) }), "image/webp");
});

test("broken and hostile files stay whole and end quickly", async () => {
  for (const [data, mime] of [[webp(), "image/webp"], [heif(), "image/heic"], [heif({ where: "idat" }), "image/avif"]] as const) {
    // Cut off anywhere, and with any single byte wrong: never an error, never
    // another length than the format's own, the same on both ways.
    for (let length = 0; length < data.length; length += 13) stripLocation(data.subarray(0, length), mime);
    const head = Math.min(data.length, 420);
    for (let i = 0; i < head; i++)
      for (const value of [0, 0x7f, 0xff]) {
        const broken = Buffer.from(data);
        broken[i] = value;
        const out = stripLocation(broken, mime);
        assert.ok(out.length <= broken.length);
        if (mime !== "image/webp") assert.equal(out.length, broken.length);
      }
  }
  const cut = heif().subarray(0, 300);
  assert.ok((await onDisk(cut, "image/heic")).data.equals(stripLocation(cut, "image/heic")));
  // Millions of empty boxes and chunks.
  const started = Date.now();
  const empty = box("free");
  const boxes = Buffer.concat([box("ftyp", Buffer.from("heic\0\0\0\0")), Buffer.alloc(16 * 1024 * 1024, empty)]);
  assert.ok(stripLocation(boxes, "image/heic").equals(boxes));
  const chunks = Buffer.concat([Buffer.from("RIFF\0\0\0\0WEBP"), Buffer.alloc(16 * 1024 * 1024, Buffer.from("JUNK\0\0\0\0"))]);
  await untouched(chunks, "image/webp");
  // An EXIF block of GPS directories that name the whole block again and again.
  const loops = Buffer.alloc(8 * 1024 * 1024, 0);
  loops.write("MM\0*", 0, "latin1");
  loops.writeUInt32BE(8, 4);
  loops.writeUInt16BE(65_535, 8);
  for (let i = 0; i < 65_535; i++) {
    loops.writeUInt16BE(0x8825, 10 + i * 12);
    loops.writeUInt32BE(1_000_000 + i, 10 + i * 12 + 8);
  }
  for (let at = 1_000_000; at + 12 < 2_000_000; at += 12) {
    loops.writeUInt16BE(1, at + 4);
    loops.writeUInt32BE(6_000_000, at + 6);
    loops.writeUInt32BE(2_000_000, at + 10);
  }
  clearGps(loops, 0);
  assert.ok(Date.now() - started < 5_000, `${Date.now() - started} ms`);
});
