// What a file sent through a collect link really is (#1661): the kinds a
// link can be limited to (modules/collect/collect-config.ts), told by the content on the
// server, never by the name or the type the browser claims. Both have to
// agree: a program called "photo.jpg" is no picture, and a picture called
// "photo.exe" is not taken either.
import { closeSync, openSync, readSync } from "node:fs";
import { open as openZip } from "yauzl";
import { extensionOf, typeOfName, type CollectType } from "./collect-config";

const text = (b: Buffer, from: number, to: number) => b.subarray(from, to).toString("latin1");
const starts = (b: Buffer, hex: string) => b.subarray(0, hex.length / 2).toString("hex") === hex;

// The kinds the content can be; none when it is nothing we know.
export async function typesOfContent(path: string): Promise<CollectType[]> {
  const fd = openSync(path, "r");
  let b: Buffer;
  let ole: CollectType[] | null = null;
  try {
    const buffer = Buffer.alloc(8192);
    b = buffer.subarray(0, readSync(fd, buffer, 0, buffer.length, 0));
    if (starts(b, "d0cf11e0a1b11ae1")) ole = oleTypes(fd, b);
  } finally {
    closeSync(fd);
  }
  if (ole) return ole;
  if (starts(b, "89504e470d0a1a0a") || starts(b, "ffd8ff") || text(b, 0, 4) === "GIF8" || starts(b, "49492a00") || starts(b, "4d4d002a")) return ["image"];
  if (text(b, 0, 2) === "BM" && b.length > 26 && b.readUInt32LE(6) === 0) return ["image"];
  if (text(b, 0, 5) === "%PDF-") return ["pdf"];
  if (text(b, 0, 5) === "{\\rtf") return ["document"];
  if (text(b, 0, 4) === "RIFF") return { WEBP: ["image" as const], WAVE: ["audio" as const], "AVI ": ["video" as const] }[text(b, 8, 12)] ?? [];
  if (text(b, 4, 8) === "ftyp") {
    const brand = text(b, 8, 12);
    if (/^(avif|avis|heic|heix|heim|heis|hevc|hevx|mif1|msf1)$/.test(brand)) return ["image"];
    if (/^(M4A |M4B |M4P )$/.test(brand)) return ["audio"];
    // A recording and a film can carry the same brand.
    return ["video", "audio"];
  }
  if (starts(b, "1a45dfa3") || text(b, 0, 4) === "OggS") return ["video", "audio"];
  if (/^(moov|mdat|wide|free)$/.test(text(b, 4, 8))) return ["video"];
  if (starts(b, "000001ba") || starts(b, "000001b3")) return ["video"];
  if (text(b, 0, 3) === "ID3" || text(b, 0, 4) === "fLaC" || (text(b, 0, 4) === "FORM" && /^AIF[FC]$/.test(text(b, 8, 12)))) return ["audio"];
  // MPEG audio and AAC frames: the sync word with a version and a layer that exist.
  if (b.length > 4 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && ((b[1] >> 3) & 3) !== 1 && b[2] >> 4 !== 15) return ["audio"];
  if (starts(b, "504b0304")) return await zipTypes(path);
  if (starts(b, "504b0506") || starts(b, "377abcaf271c") || starts(b, "526172211a07") || starts(b, "1f8b") || text(b, 0, 3) === "BZh" || starts(b, "fd377a585a00") || text(b, 257, 262) === "ustar")
    return ["archive"];
  return isText(b) ? ["document", "table"] : [];
}

// Text without control characters; a program or a script for a shell
// ("#!") and markup a browser would run is none of the kinds.
function isText(b: Buffer) {
  if (!b.length || starts(b, "7f454c46") || text(b, 0, 2) === "MZ" || text(b, 0, 2) === "#!") return false;
  const wide = starts(b, "fffe") || starts(b, "feff");
  if (!wide && b.some((c) => c < 9 || (c > 13 && c < 32 && c !== 27))) return false;
  const start = (wide ? b.toString("utf16le") : b.toString("utf8")).replace(/^\ufeff/, "").trimStart().slice(0, 200).toLowerCase();
  return !/^<(!doctype|html|svg|script|\?xml|\?php)/.test(start);
}

// ZIP: an office file by what is in it (OOXML, OpenDocument, iWork, EPUB),
// anything else an archive. Only the names are read, at most 5000.
async function zipTypes(path: string): Promise<CollectType[]> {
  return await new Promise((resolve) => {
    openZip(path, { lazyEntries: true, autoClose: true }, (error, zip) => {
      // Damaged or cut off: nothing we know.
      if (error) return resolve([]);
      let seen = 0,
        first = "";
      const names = new Set<string>();
      const finish = (types: CollectType[]) => {
        zip.close();
        resolve(types);
      };
      zip.on("error", () => finish([]));
      zip.on("end", () => finish(names.has("META-INF/container.xml") ? ["document"] : ["archive"]));
      zip.on("entry", (entry: { fileName: string; uncompressedSize: number }) => {
        const name = entry.fileName;
        first ||= name;
        names.add(name);
        if (names.has("[Content_Types].xml") && /^xl\//.test(name)) return finish(["table"]);
        if (names.has("[Content_Types].xml") && /^(word|ppt)\//.test(name)) return finish(["document"]);
        // iWork: three programs, one structure; the name tells which.
        if (name === "Index/Document.iwa" || name === "Index.zip") return finish(["document", "table"]);
        if (first === "mimetype" && name === "mimetype" && entry.uncompressedSize < 200)
          return zip.openReadStream(entry as never, (failed, stream) => {
            if (failed) return finish([]);
            let value = "";
            stream.on("data", (chunk: Buffer) => (value += chunk.toString("latin1")));
            stream.on("error", () => finish([]));
            stream.on("end", () => finish(/spreadsheet/.test(value) ? ["table"] : /opendocument\.(text|presentation)|epub/.test(value) ? ["document"] : []));
          });
        if (++seen >= 5000) return finish(["archive"]);
        zip.readEntry();
      });
      zip.readEntry();
    });
  });
}

// The old Office files (and installers) share one container; the names of
// its streams tell them apart.
function oleTypes(fd: number, head: Buffer): CollectType[] {
  if (head.length < 512) return [];
  const size = 1 << head.readUInt16LE(30);
  if (size !== 512 && size !== 4096) return [];
  const sector = (index: number) => {
    const buffer = Buffer.alloc(size);
    return buffer.subarray(0, readSync(fd, buffer, 0, size, (index + 1) * size));
  };
  let at = head.readUInt32LE(48);
  for (let i = 0; i < 16 && at < 0xfffffff0; i++) {
    const names = sector(at).toString("utf16le");
    if (names.includes("Workbook") || names.includes("Book\0")) return ["table"];
    if (names.includes("WordDocument") || names.includes("PowerPoint Document")) return ["document"];
    const table = Math.floor(at / (size / 4));
    if (table >= 109) return [];
    const next = sector(head.readUInt32LE(76 + table * 4));
    const offset = (at % (size / 4)) * 4;
    if (offset + 4 > next.length) return [];
    at = next.readUInt32LE(offset);
  }
  return [];
}

// Whether the link takes the file. Without a choice of kinds everything goes
// that Flowplan takes from its own people (modules/files/upload-safety.ts decides then
// what is only downloaded).
export async function acceptsFile(types: readonly CollectType[], name: string, path: string): Promise<boolean> {
  if (!types.length) return true;
  const content = await typesOfContent(path);
  const named = typeOfName(name);
  if (named) return types.includes(named) && content.includes(named);
  // Without an ending: the content alone. Another ending: not one of them.
  return !extensionOf(name) && content.some((type) => types.includes(type));
}
