// A ZIP without compression, written in the browser: several PDFs chosen at
// once for the GoodNotes import (modules/import-export/ui/import-wizard.tsx) go to the
// server as one archive, which modules/import-export/archive.ts readZip reads with its usual
// limits. Names are UTF-8 (flag bit 11); a name chosen twice gets " (2)".
// A folder dropped as a package (a Pages document, modules/files/package-zip.ts,
// #799) keeps its paths ("Bericht.pages/Index/Document.iwa").
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
export function crc32(data: Uint8Array) {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

// Plain file names (with `paths` in their folders, without "." or "..") and
// no characters a ZIP reader refuses.
function entryName(name: string, taken: Set<string>, paths = false) {
  const segments = name
    .split(/[\\/]/)
    .map((s) => s.replace(new RegExp(String.raw`[\u0000-\u001f]`, "g"), "").trim())
    .filter((s) => s && s !== "." && s !== "..");
  const clean = segments.pop() || "datei";
  const folder = paths && segments.length ? `${segments.join("/")}/` : "";
  const dot = clean.lastIndexOf(".");
  const [stem, ext] = dot > 0 ? [clean.slice(0, dot), clean.slice(dot)] : [clean, ""];
  let candidate = folder + clean;
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${folder}${stem} (${n})${ext}`;
  taken.add(candidate.toLowerCase());
  return candidate;
}

export function storedZip(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const parts = storedZipParts(files);
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

// The archive's parts in order, for a Blob without one more copy.
export function storedZipParts(files: { name: string; data: Uint8Array }[], options: { paths?: boolean } = {}): Uint8Array[] {
  const encoder = new TextEncoder();
  const taken = new Set<string>();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(entryName(file.name, taken, options.paths));
    const crc = crc32(file.data);
    const size = file.data.length;
    const local = new Uint8Array(30 + name.length);
    const l = new DataView(local.buffer);
    l.setUint32(0, 0x04034b50, true);
    l.setUint16(4, 20, true);
    l.setUint16(6, 0x0800, true);
    l.setUint16(8, 0, true);
    l.setUint32(14, crc, true);
    l.setUint32(18, size, true);
    l.setUint32(22, size, true);
    l.setUint16(26, name.length, true);
    local.set(name, 30);
    const central = new Uint8Array(46 + name.length);
    const c = new DataView(central.buffer);
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);
    c.setUint16(6, 20, true);
    c.setUint16(8, 0x0800, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, size, true);
    c.setUint32(24, size, true);
    c.setUint16(28, name.length, true);
    c.setUint32(42, offset, true);
    central.set(name, 46);
    locals.push(local, file.data);
    centrals.push(central);
    offset += local.length + size;
  }
  const directory = centrals.reduce((n, part) => n + part.length, 0);
  const end = new Uint8Array(22);
  const e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true);
  e.setUint16(8, files.length, true);
  e.setUint16(10, files.length, true);
  e.setUint32(12, directory, true);
  e.setUint32(16, offset, true);
  return [...locals, ...centrals, end];
}
