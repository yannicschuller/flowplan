// Apple Pages documents (.pages, #799) for the Office preview
// (modules/viewers/office-preview.ts), the search text (modules/files/file-text.ts) and the
// import (modules/import-export/importers/pages.ts): the body text's paragraphs, headings
// (from the paragraph styles' names), bulleted and numbered list items
// with their levels, and pictures placed in the text – never the layout.
// Tables, text boxes beside the body, headers, footers, footnotes,
// comments and pictures fixed on the page are left out; a page layout
// document (no body) shows its text boxes instead. Only here, on the
// server.
//
// Pages keeps its content in "IWA" files: a zip (or, from older versions,
// a package folder with Index.zip inside, which browsers upload zipped)
// whose Index/*.iwa files are chunks of Snappy-compressed Protocol Buffers.
// The format is not published; what is read here follows public
// reverse-engineering notes (obriensp/iWorkFileFormat, SheetJS's notes on
// IWA) – the message type numbers and fields below. No code of theirs is
// used: the zip, Snappy and protobuf readers here are our own and bounded
// throughout, since the file is untrusted input:
// - The zip is read with yauzl: only the Index parts are unpacked, each
//   counted by its real bytes (the declared sizes are not trusted), with a
//   cap per entry, for all together and on the number of entries. Pictures
//   are only listed here and read one at a time when shown or imported.
//   Encrypted entries and password-protected documents (.iwpv2) are
//   refused, so are the XML files of iWork '09.
// - Every Snappy chunk declares how much it unpacks to; that is checked
//   against a cap per chunk and against what is left of the total before
//   anything is allocated, and the unpacked bytes must match it exactly.
// - The protobuf reader checks every length against the end of its
//   message, reads varints of at most ten bytes, nests at most `depth`
//   messages deep (nothing recurses without that count), and the whole
//   parse visits at most `fields` fields and runs at most `ms`
//   milliseconds.
// - The answer holds at most OFFICE_LIMITS' blocks, characters and
//   pictures (`truncated` beyond).
import { fromBuffer, type Entry } from "yauzl";
import { HttpError } from "@/modules/platform/http-error";
import { ct } from "@/modules/platform/content-locale";
import { OFFICE_LIMITS, type OfficeBlock } from "./office-files";

export type PagesLimits = {
  // Entries in the zip (and in an Index.zip inside it).
  entries: number;
  // Unpacked bytes of any one Index part, and of all of them together.
  entryBytes: number;
  totalBytes: number;
  // What the Snappy chunks unpack to: one chunk, all files together.
  chunkBytes: number;
  dataBytes: number;
  // Objects (archive records) of all .iwa files together.
  objects: number;
  // Protobuf fields visited in all, and messages nested in one another.
  fields: number;
  depth: number;
  // Time for the whole parse.
  ms: number;
  // What the answer holds (OFFICE_LIMITS).
  blocks: number;
  chars: number;
  images: number;
};
export const PAGES_LIMITS: PagesLimits = {
  entries: 10_000,
  entryBytes: 64 * 1024 * 1024,
  totalBytes: 96 * 1024 * 1024,
  chunkBytes: 16 * 1024 * 1024,
  dataBytes: 96 * 1024 * 1024,
  objects: 500_000,
  fields: 20_000_000,
  depth: 8,
  ms: 10_000,
  blocks: OFFICE_LIMITS.blocks,
  chars: OFFICE_LIMITS.chars,
  images: OFFICE_LIMITS.images,
};

// Why a file was refused; the status and message follow the Office
// preview's (413 too large, 415 not shown, 422 unreadable).
export type PagesFailure = "not-pages" | "locked" | "old" | "unreadable" | "too-large";
export class PagesError extends HttpError {
  constructor(
    readonly reason: PagesFailure,
    status: number,
    message: string,
  ) {
    super(status, message);
  }
}
const tooLarge = () =>
  new PagesError("too-large", 413, ct("Die Datei ist entpackt zu groß für die Vorschau. Du kannst sie herunterladen.", "Unpacked, the file is too large for the preview. You can download it."));
const unreadable = () => new PagesError("unreadable", 422, ct("Die Datei konnte nicht gelesen werden.", "The file could not be read."));
const notPages = () => new PagesError("not-pages", 415, ct("Keine Pages-Datei.", "Not a Pages file."));
const locked = () =>
  new PagesError(
    "locked",
    415,
    ct("Pages-Dateien mit Passwort zeigt die Vorschau nicht – du kannst sie herunterladen.", "The preview does not show password-protected Pages files – you can download them."),
  );
const old = () =>
  new PagesError(
    "old",
    415,
    ct(
      "Pages-Dateien aus iWork ’09 und älter zeigt die Vorschau nicht – öffne sie in einer aktuellen Pages-Version und sichere sie erneut.",
      "The preview does not show Pages files from iWork ’09 and older – open them in a current version of Pages and save them again.",
    ),
  );

// Malformed data inside the parse; turned into `unreadable` at the end.
class Invalid extends Error {}

/* ---------- Work and time ---------- */

class Guard {
  fields = 0;
  objects = 0;
  data = 0;
  readonly deadline: number;
  constructor(readonly limits: PagesLimits) {
    this.deadline = Date.now() + limits.ms;
  }
  tick() {
    if (++this.fields > this.limits.fields) throw tooLarge();
    if ((this.fields & 4095) === 0) this.clock();
  }
  // Work outside the fields (Snappy): only the clock.
  steps = 0;
  step() {
    if ((++this.steps & 65535) === 0) this.clock();
  }
  clock() {
    if (Date.now() > this.deadline) throw tooLarge();
  }
}

/* ---------- Snappy ---------- */

// What a raw Snappy block (no framing, no checksum) in src[s, e) declares
// it unpacks to (a varint of at most five bytes), and where its data starts.
function snappyHead(src: Uint8Array, s: number, e: number) {
  let p = s,
    declared = 0,
    shift = 1;
  for (let i = 0; ; i++) {
    if (p >= e || i >= 5) throw new Invalid();
    const b = src[p++];
    declared += (b & 0x7f) * shift;
    shift *= 128;
    if (!(b & 0x80)) break;
  }
  return { declared, start: p };
}
// The block's data from src[p, e) into out[base, base + declared); it must
// fill exactly that.
function snappyInto(src: Uint8Array, p: number, e: number, out: Uint8Array, base: number, declared: number, guard?: Guard) {
  const end = base + declared;
  let o = base;
  while (p < e) {
    const tag = src[p] & 3;
    if (tag === 0) {
      let n = src[p++] >> 2;
      if (n < 60) n++;
      else {
        const c = n - 59;
        if (p + c > e) throw new Invalid();
        n = 0;
        for (let i = 0; i < c; i++) n += src[p + i] * 256 ** i;
        n++;
        p += c;
      }
      if (p + n > e || o + n > end) throw new Invalid();
      out.set(src.subarray(p, p + n), o);
      o += n;
      p += n;
    } else {
      let length: number, offset: number;
      if (tag === 1) {
        if (p + 2 > e) throw new Invalid();
        length = ((src[p] >> 2) & 7) + 4;
        offset = ((src[p] & 0xe0) << 3) | src[p + 1];
        p += 2;
      } else if (tag === 2) {
        if (p + 3 > e) throw new Invalid();
        length = (src[p] >> 2) + 1;
        offset = src[p + 1] | (src[p + 2] << 8);
        p += 3;
      } else {
        if (p + 5 > e) throw new Invalid();
        length = (src[p] >> 2) + 1;
        offset = (src[p + 1] | (src[p + 2] << 8) | (src[p + 3] << 16) | (src[p + 4] << 24)) >>> 0;
        p += 5;
      }
      // A reference back into what this block has unpacked so far.
      if (offset === 0 || offset > o - base || o + length > end) throw new Invalid();
      // Byte by byte: source and target may overlap (a repeated run).
      for (let i = 0; i < length; i++, o++) out[o] = out[o - offset];
    }
    guard?.step();
  }
  if (o !== end) throw new Invalid();
}
// One raw Snappy block into a new buffer of exactly the length it declares,
// which must be at most `max`.
export function unsnappy(src: Uint8Array, s: number, e: number, max: number, guard?: Guard) {
  const { declared, start } = snappyHead(src, s, e);
  if (declared > max) throw tooLarge();
  const out = new Uint8Array(declared);
  snappyInto(src, start, e, out, 0, declared, guard);
  return out;
}

// An .iwa file unpacked: chunks of a type byte 0, a 3-byte length and a
// Snappy block each, joined. What every chunk declares is checked against
// the caps first; then one buffer of exactly that size takes them all.
export function unpackIwa(data: Uint8Array, guard: Guard) {
  const chunks: { start: number; end: number; declared: number }[] = [];
  let total = 0,
    p = 0;
  while (p < data.length) {
    if (data[p] !== 0 || p + 4 > data.length) throw new Invalid();
    const len = data[p + 1] | (data[p + 2] << 8) | (data[p + 3] << 16);
    p += 4;
    if (p + len > data.length) throw new Invalid();
    const { declared, start } = snappyHead(data, p, p + len);
    if (declared > guard.limits.chunkBytes || guard.data + total + declared > guard.limits.dataBytes) throw tooLarge();
    chunks.push({ start, end: p + len, declared });
    total += declared;
    p += len;
    guard.step();
  }
  guard.data += total;
  const out = new Uint8Array(total);
  let o = 0;
  for (const chunk of chunks) {
    snappyInto(data, chunk.start, chunk.end, out, o, chunk.declared, guard);
    o += chunk.declared;
    guard.clock();
  }
  return out;
}

/* ---------- Protocol Buffers (the wire format only) ---------- */

export type Field = {
  no: number;
  // 0 varint, 1 fixed64, 2 length-delimited, 5 fixed32.
  wire: number;
  // A varint's value (exact up to 2^53).
  num: number;
  // A length-delimited field's bytes: buf[s, e).
  s: number;
  e: number;
};
const at = { p: 0 };
// A varint at buf[p] before `end`, at most ten bytes; the position after it
// goes to at.p.
function varint(buf: Uint8Array, p: number, end: number) {
  let value = 0,
    scale = 1;
  for (let i = 0; ; i++) {
    if (p >= end || i >= 10) throw new Invalid();
    const b = buf[p++];
    if (i === 9 && b > 1) throw new Invalid();
    value += (b & 0x7f) * scale;
    scale *= 128;
    if (!(b & 0x80)) break;
  }
  at.p = p;
  return value;
}
// The fields of the message in buf[s, e) at nesting `depth`, in order.
export function fields(buf: Uint8Array, s: number, e: number, depth: number, guard: Guard, visit: (f: Field) => void) {
  if (depth > guard.limits.depth) throw new Invalid();
  if (s < 0 || e > buf.length || s > e) throw new Invalid();
  let p = s;
  const f: Field = { no: 0, wire: 0, num: 0, s: 0, e: 0 };
  while (p < e) {
    guard.tick();
    const key = varint(buf, p, e);
    p = at.p;
    const no = Math.floor(key / 8);
    if (no < 1 || no > 536_870_911) throw new Invalid();
    f.no = no;
    f.wire = key % 8;
    f.num = 0;
    f.s = f.e = p;
    switch (f.wire) {
      case 0:
        f.num = varint(buf, p, e);
        p = at.p;
        break;
      case 1:
        if (p + 8 > e) throw new Invalid();
        f.s = p;
        p = f.e = p + 8;
        break;
      case 2: {
        const len = varint(buf, p, e);
        p = at.p;
        if (len > e - p) throw new Invalid();
        f.s = p;
        p = f.e = p + len;
        break;
      }
      case 5:
        if (p + 4 > e) throw new Invalid();
        f.s = p;
        p = f.e = p + 4;
        break;
      default:
        // Groups (3, 4) and the unused wire types.
        throw new Invalid();
    }
    visit(f);
  }
}
// A repeated varint field, packed or not.
function varints(buf: Uint8Array, f: Field, guard: Guard, out: number[], max = 4096) {
  if (f.wire === 0) {
    if (out.length < max) out.push(f.num);
    return;
  }
  if (f.wire !== 2) return;
  let p = f.s;
  while (p < f.e) {
    guard.tick();
    const v = varint(buf, p, f.e);
    p = at.p;
    if (out.length < max) out.push(v);
  }
}
const utf8 = new TextDecoder("utf-8");
const str = (buf: Uint8Array, f: Field) => (f.wire === 2 ? utf8.decode(buf.subarray(f.s, f.e)) : "");
// A TSP.Reference: { identifier = 1 }.
function reference(buf: Uint8Array, f: Field, depth: number, guard: Guard): number | null {
  if (f.wire !== 2) return null;
  let id: number | null = null;
  fields(buf, f.s, f.e, depth, guard, (g) => {
    if (g.no === 1 && g.wire === 0) id = g.num;
  });
  return id;
}

/* ---------- The objects of the IWA files ---------- */

export type IwaObject = {
  type: number;
  // The message itself.
  buf: Uint8Array;
  s: number;
  e: number;
  // Objects and data (pictures) it refers to.
  refs: number[];
  dataRefs: number[];
  file: string;
};
// Each record: a varint length and a TSP.ArchiveInfo { identifier = 1,
// message_infos = 2 }, each MessageInfo { type = 1, length = 3,
// object_references = 5, data_references = 6 } followed by its message.
// The first message is the object.
export function iwaObjects(data: Uint8Array, file: string, guard: Guard, objects = new Map<number, IwaObject>()) {
  let p = 0;
  while (p < data.length) {
    guard.clock();
    const len = varint(data, p, data.length);
    p = at.p;
    if (len > data.length - p) throw new Invalid();
    let id: number | null = null;
    const infos: { type: number; length: number; refs: number[]; dataRefs: number[] }[] = [];
    fields(data, p, p + len, 0, guard, (f) => {
      if (f.no === 1 && f.wire === 0) id = f.num;
      else if (f.no === 2 && f.wire === 2) {
        const info: (typeof infos)[number] = { type: 0, length: 0, refs: [], dataRefs: [] };
        fields(data, f.s, f.e, 1, guard, (g) => {
          if (g.no === 1 && g.wire === 0) info.type = g.num;
          else if (g.no === 3 && g.wire === 0) info.length = g.num;
          else if (g.no === 5) varints(data, g, guard, info.refs);
          else if (g.no === 6) varints(data, g, guard, info.dataRefs);
        });
        if (infos.length >= 64) throw new Invalid();
        infos.push(info);
      }
    });
    p += len;
    if (id === null) throw new Invalid();
    for (const [i, info] of infos.entries()) {
      if (info.length > data.length - p) throw new Invalid();
      if (i === 0) {
        if (++guard.objects > guard.limits.objects) throw tooLarge();
        if (!objects.has(id)) objects.set(id, { type: info.type, buf: data, s: p, e: p + info.length, refs: info.refs, dataRefs: info.dataRefs, file });
      }
      p += info.length;
    }
  }
  return objects;
}

/* ---------- The zip ---------- */

type Kept = { name: string; data: Buffer };
type Listed = { name: string; size: number };
// Outer and inner (Index.zip) zips alike: `keep` entries are unpacked and
// counted, `list` ones only noted with their declared size.
function readZip(
  bytes: Buffer,
  pick: (name: string) => "keep" | "list" | "old" | null,
  limits: PagesLimits,
  budget: { left: number },
) {
  return new Promise<{ kept: Kept[]; listed: Listed[]; locked: boolean; old: boolean }>((resolve, reject) =>
    fromBuffer(bytes, { lazyEntries: true, validateEntrySizes: true, strictFileNames: false }, (error, zip) => {
      if (error || !zip) return reject(notPages());
      const kept: Kept[] = [];
      const listed: Listed[] = [];
      let failed = false,
        count = 0,
        isLocked = false,
        isOld = false;
      const fail = (cause: unknown) => {
        if (failed) return;
        failed = true;
        zip.close();
        reject(cause instanceof HttpError ? cause : unreadable());
      };
      zip.on("error", fail);
      zip.on("end", () => {
        if (!failed) resolve({ kept, listed, locked: isLocked, old: isOld });
      });
      zip.on("entry", (entry: Entry) => {
        if (failed) return;
        if (++count > limits.entries) return fail(tooLarge());
        const name = entry.fileName;
        if (/\.iwpv2$/i.test(name)) isLocked = true;
        if (entry.isEncrypted()) return fail(locked());
        if (name.endsWith("/")) return zip.readEntry();
        const what = pick(name);
        if (what === "old") isOld = true;
        if (what === "list") listed.push({ name, size: entry.uncompressedSize });
        if (what !== "keep") return zip.readEntry();
        if (entry.uncompressedSize > limits.entryBytes || entry.uncompressedSize > budget.left) return fail(tooLarge());
        zip.openReadStream(entry, (err, stream) => {
          if (err || !stream) return fail(err);
          const chunks: Buffer[] = [];
          let size = 0,
            done = false;
          stream.on("error", (e) => {
            if (!done) fail(e);
          });
          stream.on("data", (chunk: Buffer) => {
            if (done || failed) return;
            size += chunk.length;
            budget.left -= chunk.length;
            if (size > limits.entryBytes || budget.left < 0) {
              done = true;
              stream.destroy();
              return fail(tooLarge());
            }
            chunks.push(chunk);
          });
          stream.on("end", () => {
            if (done || failed) return;
            done = true;
            kept.push({ name, data: Buffer.concat(chunks) });
            zip.readEntry();
          });
        });
      });
      zip.readEntry();
    }),
  );
}

// A part's name without the package folder around it (a package zipped by
// the browser: "Bericht.pages/Index/…"), and that folder.
const SPLIT = /^(?:([^/]+)\/)?((?:Index\/.+\.iwa)|Index\.zip|Data\/[^/]+|preview\.jpg|index\.xml(?:\.gz)?)$/i;
function split(name: string) {
  const m = SPLIT.exec(name);
  if (!m) return null;
  return { folder: m[1] ?? "", rest: m[2] };
}

export type PagesPackage = {
  // The .iwa parts by their name below the package ("Index/Document.iwa").
  iwa: Map<string, Buffer>;
  // Pictures and other data by their full name in the zip, with their size.
  data: Map<string, number>;
  // The thumbnail Pages saves ("preview.jpg"), its full name.
  preview: string | null;
  // The package folder around the parts, with its "/" ("" without one).
  prefix: string;
};

export async function pagesPackage(bytes: Buffer, limits: PagesLimits = PAGES_LIMITS): Promise<PagesPackage> {
  if (bytes.subarray(0, 4).toString("latin1") !== "PK\x03\x04") throw notPages();
  const budget = { left: limits.totalBytes };
  const outer = await readZip(
    bytes,
    (name) => {
      const part = split(name);
      if (!part) return null;
      if (/^index\.xml/i.test(part.rest)) return "old";
      return /^Index\//i.test(part.rest) || /^Index\.zip$/i.test(part.rest) ? "keep" : "list";
    },
    limits,
    budget,
  );
  if (outer.locked) throw locked();
  // The package: where the document is, either as Index/Document.iwa or
  // (Pages 5 packages) in Index.zip.
  const folders = new Map<string, { iwa: Map<string, Buffer>; zip?: Buffer }>();
  const folder = (name: string) => {
    let f = folders.get(name);
    if (!f) folders.set(name, (f = { iwa: new Map() }));
    return f;
  };
  for (const { name, data } of outer.kept) {
    const part = split(name)!;
    if (/^Index\.zip$/i.test(part.rest)) folder(part.folder).zip = data;
    else folder(part.folder).iwa.set(part.rest.replace(/^Index\//i, "Index/"), data);
  }
  const hasDocument = (f: { iwa: Map<string, Buffer> }) => [...f.iwa.keys()].some((n) => /^Index\/Document\.iwa$/i.test(n));
  let chosen = [...folders.entries()].find(([, f]) => hasDocument(f));
  if (!chosen) {
    const withZip = [...folders.entries()].find(([, f]) => f.zip);
    if (withZip) {
      const [, f] = withZip;
      if (f.zip!.subarray(0, 4).toString("latin1") !== "PK\x03\x04") throw unreadable();
      const inner = await readZip(f.zip!, (name) => (/\.iwa$/i.test(name) ? "keep" : null), limits, budget);
      if (inner.locked) throw locked();
      for (const { name, data } of inner.kept) f.iwa.set(`Index/${name.replace(/^\/+/, "").replace(/^Index\//i, "")}`, data);
      f.zip = undefined;
      if (hasDocument(f)) chosen = withZip;
    }
  }
  if (!chosen) throw outer.old ? old() : notPages();
  const [name, f] = chosen;
  const prefix = name ? `${name}/` : "";
  const data = new Map<string, number>();
  let preview: string | null = null;
  for (const entry of outer.listed) {
    const part = split(entry.name)!;
    if (part.folder !== name) continue;
    if (/^Data\//i.test(part.rest)) data.set(entry.name, entry.size);
    else if (/^preview\.jpg$/i.test(part.rest)) preview = entry.name;
  }
  return { iwa: f.iwa, data, preview, prefix };
}

/* ---------- Text ---------- */

// Message types (TSPRegistry of Pages, per the public notes).
const STORAGE = new Set([2001, 2005]); // TSWP.StorageArchive
const PARAGRAPH_STYLE = 2022; // TSWP.ParagraphStyleArchive
const LIST_STYLE = 2023; // TSWP.ListStyleArchive
// StorageArchive.kind: BODY 0, HEADER 1, FOOTNOTE 2, TEXTBOX 3 (default),
// NOTE 4, CELL 5, UNCLASSIFIED 6, TABLEOFCONTENTS 7.
const BODY = 0,
  TEXTBOX = 3;

type Attr = { at: number; ref: number | null; first: number };
type Storage = {
  kind: number;
  text: string;
  // StorageArchive table_para_style = 5, table_para_data = 6 (list level
  // in `first`), table_list_style = 7, table_attachment = 9 – each
  // { entries = 1: { character_index = 1, object = 2 | first = 2 } }.
  styles: Attr[];
  data: Attr[];
  lists: Attr[];
  attachments: Attr[];
};
function table(buf: Uint8Array, f: Field, guard: Guard, depth: number, out: Attr[], objectRef: boolean) {
  if (f.wire !== 2) return;
  fields(buf, f.s, f.e, depth, guard, (g) => {
    if (g.no !== 1 || g.wire !== 2) return;
    const entry: Attr = { at: 0, ref: null, first: 0 };
    fields(buf, g.s, g.e, depth + 1, guard, (h) => {
      if (h.no === 1 && h.wire === 0) entry.at = h.num;
      else if (h.no === 2 && objectRef) entry.ref = reference(buf, h, depth + 2, guard);
      else if (h.no === 2 && h.wire === 0) entry.first = h.num;
    });
    out.push(entry);
  });
}
function storage(o: IwaObject, guard: Guard): Storage {
  const s: Storage = { kind: TEXTBOX, text: "", styles: [], data: [], lists: [], attachments: [] };
  const parts: string[] = [];
  fields(o.buf, o.s, o.e, 0, guard, (f) => {
    if (f.no === 1 && f.wire === 0) s.kind = f.num;
    else if (f.no === 3) parts.push(str(o.buf, f));
    else if (f.no === 5) table(o.buf, f, guard, 1, s.styles, true);
    else if (f.no === 6) table(o.buf, f, guard, 1, s.data, false);
    else if (f.no === 7) table(o.buf, f, guard, 1, s.lists, true);
    else if (f.no === 9) table(o.buf, f, guard, 1, s.attachments, true);
  });
  s.text = parts.join("");
  for (const list of [s.styles, s.data, s.lists, s.attachments]) list.sort((a, b) => a.at - b.at);
  return s;
}
// The last entry at or before character `i`.
// The index of the first entry at or after character `i`.
function firstAt(list: Attr[], i: number) {
  let lo = 0,
    hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].at < i) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
function entryAt(list: Attr[], i: number) {
  let lo = 0,
    hi = list.length - 1,
    found: Attr | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].at <= i) {
      found = list[mid];
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

// A style: TSS.StyleArchive super = 1 { name = 1, style_identifier = 2,
// parent = 3 }; a list style's label_types = 11 (per level: none 0,
// image 1, bullet 2, number 3).
type Style = { name: string; ident: string; parent: number | null; labels: number[] };
function styleOf(objects: Map<number, IwaObject>, id: number, guard: Guard, cache: Map<number, Style | null>) {
  if (cache.has(id)) return cache.get(id)!;
  const o = objects.get(id);
  let style: Style | null = null;
  if (o && (o.type === PARAGRAPH_STYLE || o.type === LIST_STYLE)) {
    const s: Style = { name: "", ident: "", parent: null, labels: [] };
    fields(o.buf, o.s, o.e, 0, guard, (f) => {
      if (f.no === 1 && f.wire === 2)
        fields(o.buf, f.s, f.e, 1, guard, (g) => {
          if (g.no === 1) s.name = str(o.buf, g).slice(0, 200);
          else if (g.no === 2) s.ident = str(o.buf, g).slice(0, 200);
          else if (g.no === 3) s.parent = reference(o.buf, g, 2, guard);
        });
      else if (f.no === 11 && o.type === LIST_STYLE) varints(o.buf, f, guard, s.labels, 16);
    });
    style = s;
  }
  cache.set(id, style);
  return style;
}
// A style and the ones it is a variation of, at most a few steps.
function chain(objects: Map<number, IwaObject>, id: number | null, guard: Guard, cache: Map<number, Style | null>) {
  const out: Style[] = [];
  const seen = new Set<number>();
  for (let i = 0; id !== null && i < 8 && !seen.has(id); i++) {
    seen.add(id);
    const style = styleOf(objects, id, guard, cache);
    if (!style) break;
    out.push(style);
    id = style.parent;
  }
  return out;
}
// Headings by the style's name, in the languages Pages names its styles
// in: "Title", "Heading", "Heading 2" … (a subtitle is no heading).
const HEADING =
  /^(?:title|heading|titel|überschrift|titre|en-tête|intertitre|título|encabezado|titolo|intestazione|tytuł|nagłówek|заголовок|название|标题|標題|見出し|タイトル|제목)\s*([1-9])?$/i;
export function headingLevel(styles: readonly { name: string; ident: string }[]) {
  for (const style of styles) {
    const name = (style.name || style.ident.replace(/^.*[-_.]/, "")).trim();
    if (!name) continue;
    const m = HEADING.exec(name);
    // The first named style decides.
    return m ? Math.min(6, Number(m[1] ?? 1)) : 0;
  }
  return 0;
}
const NO_LIST = /^(?:none|ohne|aucun|aucune|ninguno|ninguna|nessuno|brak|нет|无|無|なし|없음)$/i;
const BULLETS = /bullet|dash|aufzählung|punkt|strich|puce|tiret|viñeta|guion|punto|elenco|punktor|маркер|项目符号|項目符號|箇条書き/i;
const NUMBERS = /number|numbered|harvard|legal|lettered|nummer|numerier|buchstab|numér|numer|lettre|número|numerad|numerat|нумер|编号|編號|番号/i;
export function listKind(styles: readonly Style[], level: number): "bullet" | "number" | undefined {
  for (const style of styles) {
    if (!style.labels.length) continue;
    const label = style.labels[Math.min(level, style.labels.length - 1)];
    return label === 3 ? "number" : label === 1 || label === 2 ? "bullet" : undefined;
  }
  const name = styles.find((s) => s.name)?.name.trim() ?? "";
  if (!name || NO_LIST.test(name)) return undefined;
  return NUMBERS.test(name) ? "number" : BULLETS.test(name) ? "bullet" : undefined;
}

// Paragraph ends: line feed, the paragraph separator, page, column and
// section breaks. A line separator (U+2028) or vertical tab is a line
// break inside the paragraph; the object replacement character (U+FFFC)
// marks an attachment; other control characters are dropped.
const PARAGRAPH_END = new Set([0x0a, 0x0d, 0x2029, 0x0c, 0x0e, 0x04, 0x05]);
const clean = (text: string) =>
  text
    .replace(/[\u2028\v]/g, "\n")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000e-\u001f\u007f\ufffc\ufeff]/g, "");
// Runs of spaces and tabs as one space, lines trimmed, no blank lines at
// the ends or more than one in a row (as the Office preview's).
const tidy = (text: string) =>
  text
    .replace(/[ \t\u00a0]+/g, " ")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
// Pictures the browser shows safely, by the part's name (sniffed when
// served or imported).
export const PAGES_SHOWN = /\.(png|jpe?g|gif|webp)$/i;

class Collector {
  chars = 0;
  images = 0;
  truncated = false;
  readonly blocks: OfficeBlock[] = [];
  constructor(readonly limits: PagesLimits) {}
  text(raw: string) {
    const text = tidy(raw);
    const room = this.limits.chars - this.chars;
    if (text.length > room) {
      this.truncated = true;
      this.chars = this.limits.chars;
      return text.slice(0, Math.max(0, room));
    }
    this.chars += text.length;
    return text;
  }
  add(block: OfficeBlock) {
    if (this.blocks.length >= this.limits.blocks || (block.type === "image" && this.images >= this.limits.images)) {
      this.truncated = true;
      return;
    }
    if (block.type === "image") this.images++;
    this.blocks.push(block);
  }
  get full() {
    return this.blocks.length >= this.limits.blocks || this.chars >= this.limits.chars;
  }
}

// The data (pictures) by identifier: Data/<name>-<id>.<ext>, else the
// file name the package's metadata (Metadata.iwa: DataInfo { identifier
// = 1, preferred_file_name = 3, file_name = 4 }) gives it.
function dataNames(pkg: PagesPackage, objects: Map<number, IwaObject>, guard: Guard) {
  const byId = new Map<number, string>();
  const byName = new Map<string, string>();
  for (const name of pkg.data.keys()) {
    const base = name.slice(name.lastIndexOf("/") + 1);
    byName.set(base.toLowerCase(), name);
    const m = /-(\d{1,15})\.[^./]+$/.exec(base);
    if (m && !byId.has(Number(m[1]))) byId.set(Number(m[1]), name);
  }
  for (const o of objects.values()) {
    if (!/(?:^|\/)Metadata\.iwa$/i.test(o.file)) continue;
    fields(o.buf, o.s, o.e, 0, guard, (f) => {
      if (f.wire !== 2) return;
      let id: number | null = null,
        file = "",
        preferred = "";
      try {
        fields(o.buf, f.s, f.e, 1, guard, (g) => {
          if (g.no === 1 && g.wire === 0) id = g.num;
          else if (g.no === 3 && g.wire === 2) preferred = str(o.buf, g).slice(0, 512);
          else if (g.no === 4 && g.wire === 2) file = str(o.buf, g).slice(0, 512);
        });
      } catch (e) {
        // A string or other bytes, not a message.
        if (e instanceof Invalid) return;
        throw e;
      }
      if (id === null || byId.has(id)) return;
      const hit = byName.get(file.toLowerCase()) ?? byName.get(preferred.toLowerCase());
      if (hit) byId.set(id, hit);
    });
  }
  return byId;
}

export type PagesContent = {
  blocks: OfficeBlock[];
  truncated: boolean;
  // Only the thumbnail Pages saved (the text could not be read).
  fallback: boolean;
};

function content(pkg: PagesPackage, limits: PagesLimits): PagesContent {
  const guard = new Guard(limits);
  const objects = new Map<number, IwaObject>();
  // The document first (its objects win), then the style sheet, the
  // metadata and the rest.
  const order = [...pkg.iwa.keys()].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  for (const name of order) {
    const data = pkg.iwa.get(name)!;
    if (!data.length) continue;
    iwaObjects(unpackIwa(data, guard), name, guard, objects);
  }
  const out = new Collector(limits);
  const styles = new Map<number, Style | null>();
  let names: Map<number, string> | null = null;
  const shown = new Set<string>();
  const picture = (id: number | null) => {
    if (id === null) return null;
    names ??= dataNames(pkg, objects, guard);
    const o = objects.get(id);
    if (!o) return null;
    // The attachment and what it holds (the drawable): their data.
    const ids = [...o.dataRefs];
    for (const ref of o.refs.slice(0, 32)) ids.push(...(objects.get(ref)?.dataRefs.slice(0, 32) ?? []));
    let best: string | null = null;
    for (const data of ids) {
      guard.tick();
      const name = names.get(data);
      if (!name || !PAGES_SHOWN.test(name)) continue;
      if (!best || pkg.data.get(name)! > pkg.data.get(best)!) best = name;
    }
    return best;
  };
  // The storages of the document: the body, else the text boxes in order.
  const storages: { id: number; s: Storage }[] = [];
  for (const [id, o] of objects) {
    if (!STORAGE.has(o.type) || !/(?:^|\/)Document\.iwa$/i.test(o.file)) continue;
    storages.push({ id, s: storage(o, guard) });
  }
  const bodies = storages.filter((x) => x.s.kind === BODY).sort((a, b) => b.s.text.length - a.s.text.length);
  const shownStorages = bodies.length && bodies[0].s.text.trim() ? [bodies[0]] : storages.filter((x) => x.s.kind === TEXTBOX).sort((a, b) => a.id - b.id);
  for (const { s } of shownStorages) {
    const text = s.text;
    let start = 0,
      paragraphs = 0;
    for (let i = 0; i <= text.length; i++) {
      if (i < text.length && !PARAGRAPH_END.has(text.charCodeAt(i))) continue;
      if ((++paragraphs & 1023) === 0) guard.clock();
      if (out.full) {
        out.truncated = true;
        break;
      }
      const raw = text.slice(start, i);
      const from = start;
      start = i + 1;
      const paraStyles = chain(objects, entryAt(s.styles, from)?.ref ?? null, guard, styles);
      const listStyles = chain(objects, entryAt(s.lists, from)?.ref ?? null, guard, styles);
      const level = Math.min(8, entryAt(s.data, from)?.first ?? 0);
      const body = out.text(clean(raw));
      if (body) {
        const heading = headingLevel(paraStyles);
        const list = heading ? undefined : listKind(listStyles, level);
        if (heading) out.add({ type: "heading", level: heading, text: body });
        else if (list) out.add({ type: "paragraph", text: body, level, list });
        else out.add({ type: "paragraph", text: body, level: 0 });
      }
      // The pictures anchored in the paragraph, after its text.
      if (raw.includes("\ufffc")) {
        // The attachments are sorted: from the first one in the paragraph.
        for (let k = firstAt(s.attachments, from); k < s.attachments.length && s.attachments[k].at < i; k++) {
          if (out.images >= limits.images) {
            out.truncated = true;
            break;
          }
          const image = picture(s.attachments[k].ref);
          if (image && !shown.has(image)) {
            shown.add(image);
            out.add({ type: "image", image });
          }
        }
      }
    }
  }
  return { blocks: out.blocks, truncated: out.truncated, fallback: false };
}
const rank = (name: string) => (/^Index\/Document\.iwa$/i.test(name) ? 0 : /DocumentStylesheet\.iwa$/i.test(name) ? 1 : /Metadata\.iwa$/i.test(name) ? 2 : 3);

// The content of a Pages file. A file whose text cannot be read but that
// has the thumbnail Pages saves shows that (`fallback`).
export async function readPages(bytes: Buffer, limits: PagesLimits = PAGES_LIMITS): Promise<PagesContent> {
  const pkg = await pagesPackage(bytes, limits);
  try {
    const read = content(pkg, limits);
    if (!read.blocks.length && pkg.preview) return { blocks: [{ type: "image", image: pkg.preview }], truncated: false, fallback: true };
    return read;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    if (!(e instanceof Invalid) && !(e instanceof RangeError)) throw e;
    if (pkg.preview) return { blocks: [{ type: "image", image: pkg.preview }], truncated: false, fallback: true };
    throw unreadable();
  } finally {
    pkg.iwa.clear();
  }
}

// The text for the search index (modules/files/file-text.ts): headings, paragraphs
// and list items, one per line, at most `max` characters.
export async function pagesText(bytes: Buffer, max: number, limits: PagesLimits = PAGES_LIMITS) {
  const { blocks, fallback } = await readPages(bytes, limits);
  if (fallback) return "";
  let text = "";
  for (const block of blocks) {
    if (text.length >= max) break;
    if (block.type === "heading" || block.type === "paragraph") text += `${block.text}\n`;
  }
  return text.slice(0, max);
}
