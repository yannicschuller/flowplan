// Apple Pages documents (.pages, #799) for the tests, built at test time:
// a small Protocol Buffers and Snappy (literals only) encoder writes the
// IWA files the reader (modules/files/pages-reader.ts) expects – a body storage with
// its text, paragraph and list styles, list levels and pictures anchored
// in the text – into a zip with yazl. No Pages and no fixture file.
import { ZipFile } from "yazl";

/* ---------- Protocol Buffers ---------- */

export function varint(value: number) {
  const out: number[] = [];
  let v = value;
  while (v >= 128) {
    out.push((v % 128) | 128);
    v = Math.floor(v / 128);
  }
  out.push(v);
  return Buffer.from(out);
}
const key = (no: number, wire: number) => varint(no * 8 + wire);
export const pb = {
  int: (no: number, value: number) => Buffer.concat([key(no, 0), varint(value)]),
  bytes: (no: number, data: Buffer) => Buffer.concat([key(no, 2), varint(data.length), data]),
  str: (no: number, text: string) => pb.bytes(no, Buffer.from(text, "utf8")),
  msg: (no: number, ...parts: Buffer[]) => pb.bytes(no, Buffer.concat(parts)),
  packed: (no: number, values: number[]) => pb.bytes(no, Buffer.concat(values.map(varint))),
};

/* ---------- Snappy and IWA ---------- */

// A raw Snappy block of literals only (valid Snappy, not compressed).
export function snappyLiterals(data: Buffer) {
  const parts: Buffer[] = [varint(data.length)];
  for (let p = 0; p < data.length; p += 65536) {
    const piece = data.subarray(p, p + 65536);
    const n = piece.length - 1;
    if (n < 60) parts.push(Buffer.from([n << 2]));
    else if (n < 256) parts.push(Buffer.from([60 << 2, n]));
    else parts.push(Buffer.from([61 << 2, n & 255, n >> 8]));
    parts.push(piece);
  }
  return Buffer.concat(parts);
}
// An IWA chunk: type 0, a 3-byte length, the Snappy block.
export function iwaChunk(block: Buffer) {
  return Buffer.concat([Buffer.from([0, block.length & 255, (block.length >> 8) & 255, block.length >> 16]), block]);
}
export type IwaObjectSpec = { id: number; type: number; message: Buffer; refs?: number[]; dataRefs?: number[] };
// The records of an .iwa file, unpacked.
export function iwaRecords(objects: IwaObjectSpec[]) {
  return Buffer.concat(
    objects.map((o) => {
      const info = Buffer.concat([
        pb.int(1, o.type),
        pb.packed(2, [1, 0, 5]),
        pb.int(3, o.message.length),
        ...(o.refs?.length ? [pb.packed(5, o.refs)] : []),
        ...(o.dataRefs?.length ? [pb.packed(6, o.dataRefs)] : []),
      ]);
      const archive = Buffer.concat([pb.int(1, o.id), pb.msg(2, info)]);
      return Buffer.concat([varint(archive.length), archive, o.message]);
    }),
  );
}
// An .iwa file: the records in Snappy chunks of at most 64 KiB.
export function iwaFile(objects: IwaObjectSpec[]) {
  const raw = iwaRecords(objects);
  const chunks: Buffer[] = [];
  for (let p = 0; p < raw.length || !chunks.length; p += 65536) chunks.push(iwaChunk(snappyLiterals(raw.subarray(p, p + 65536))));
  return Buffer.concat(chunks);
}

export async function zipOf(entries: Record<string, Buffer>, options: { compress?: boolean } = {}) {
  const z = new ZipFile();
  for (const [name, content] of Object.entries(entries)) z.addBuffer(content, name, { compress: options.compress ?? true });
  z.end();
  const chunks: Buffer[] = [];
  for await (const chunk of z.outputStream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks);
}

/* ---------- A Pages document ---------- */

export type PagesParagraph = {
  text: string;
  // The paragraph style's name ("Title", "Heading", "Heading 2", "Body" …).
  style?: string;
  list?: "bullet" | "number";
  level?: number;
  // A picture (a name in `pictures`) anchored at the paragraph's end.
  picture?: string;
};
export type PagesOptions = {
  pictures?: Record<string, Buffer>;
  // The package folder (a package zipped by the browser).
  folder?: string;
  // Pages 5 packages: the .iwa files in Index.zip.
  indexZip?: boolean;
  // The storage's kind (0 body, 3 text box).
  kind?: number;
  // Between paragraphs ("\n" or the paragraph separator U+2029).
  separator?: string;
  preview?: Buffer;
  // Extra entries (by full name).
  extra?: Record<string, Buffer>;
  // Pictures named without their identifier (found through Metadata.iwa).
  plainNames?: boolean;
  // Replace Document.iwa (a broken one).
  documentIwa?: Buffer;
};

export function pagesParts(paragraphs: PagesParagraph[], options: PagesOptions = {}) {
  const STYLE_IDS: Record<string, number> = {};
  const sep = options.separator ?? "\n";
  // Paragraph styles (a "Heading 2" variation with no name of its own
  // below the named one, as Pages writes them), list styles.
  const styleNames = [...new Set(["Body", ...paragraphs.map((p) => p.style ?? "Body")])];
  const sheet: IwaObjectSpec[] = [];
  let next = 100;
  for (const name of styleNames) {
    const id = next++;
    STYLE_IDS[name] = id;
    sheet.push({ id, type: 2022, message: pb.msg(1, pb.str(1, name), pb.str(2, `style-${id}`)) });
  }
  const variation = new Map<string, number>();
  for (const name of styleNames) {
    const id = next++;
    variation.set(name, id);
    sheet.push({ id, type: 2022, message: pb.msg(1, pb.int(4, 1), pb.msg(3, pb.int(1, STYLE_IDS[name]))), refs: [STYLE_IDS[name]] });
  }
  const LIST = { none: 200, bullet: 201, number: 202 };
  sheet.push({ id: LIST.none, type: 2023, message: Buffer.concat([pb.msg(1, pb.str(1, "None")), pb.packed(11, [0, 0, 0])]) });
  sheet.push({ id: LIST.bullet, type: 2023, message: Buffer.concat([pb.msg(1, pb.str(1, "Bullet")), pb.packed(11, [2, 2, 2])]) });
  sheet.push({ id: LIST.number, type: 2023, message: Buffer.concat([pb.msg(1, pb.str(1, "Numbered")), pb.packed(11, [3, 3, 3])]) });

  // The text with its tables.
  let text = "";
  const styles: Buffer[] = [],
    data: Buffer[] = [],
    lists: Buffer[] = [],
    attachments: Buffer[] = [];
  const doc: IwaObjectSpec[] = [];
  const files: Record<string, Buffer> = {};
  const datas: Buffer[] = [];
  let pictureNo = 0;
  const entry = (at: number, two: Buffer) => pb.msg(1, pb.int(1, at), two);
  paragraphs.forEach((p, i) => {
    if (i) text += sep;
    const at = text.length;
    const style = p.style ?? "Body";
    // Every other paragraph through the variation.
    styles.push(entry(at, pb.msg(2, pb.int(1, i % 2 ? variation.get(style)! : STYLE_IDS[style]))));
    data.push(entry(at, pb.int(2, p.level ?? 0)));
    lists.push(entry(at, pb.msg(2, pb.int(1, p.list ? LIST[p.list] : LIST.none))));
    text += p.text;
    if (p.picture) {
      const n = pictureNo++;
      const dataId = 500 + n;
      const ext = p.picture.slice(p.picture.lastIndexOf("."));
      const stem = p.picture.slice(0, p.picture.lastIndexOf("."));
      const fileName = options.plainNames ? p.picture : `${stem}-${dataId}${ext}`;
      files[`Data/${fileName}`] = options.pictures?.[p.picture] ?? Buffer.from("not a picture");
      // A smaller copy that should not be picked.
      files[`Data/${stem}-small-${dataId + 50}${ext}`] = Buffer.from("x");
      datas.push(pb.msg(3, pb.int(1, dataId), pb.str(3, p.picture), pb.str(4, fileName)));
      attachments.push(entry(text.length, pb.msg(2, pb.int(1, 300 + n))));
      text += "\ufffc";
      doc.push({ id: 300 + n, type: 2003, message: pb.msg(1, pb.int(1, 400 + n)), refs: [400 + n] });
      doc.push({ id: 400 + n, type: 3005, message: pb.msg(11, pb.int(1, dataId)), dataRefs: [dataId + 50, dataId] });
    }
  });
  const storage = Buffer.concat([
    pb.int(1, options.kind ?? 0),
    pb.str(3, text),
    pb.msg(5, ...styles),
    pb.msg(6, ...data),
    pb.msg(7, ...lists),
    ...(attachments.length ? [pb.msg(9, ...attachments)] : []),
  ]);
  doc.unshift({ id: 1, type: 10000, message: pb.msg(3, pb.int(1, 10)), refs: [10] }, { id: 10, type: 2001, message: storage, refs: Object.values(STYLE_IDS) });
  const iwa = {
    "Index/Document.iwa": options.documentIwa ?? iwaFile(doc),
    "Index/DocumentStylesheet.iwa": iwaFile(sheet),
    "Index/Metadata.iwa": iwaFile([{ id: 2, type: 11006, message: Buffer.concat([pb.int(1, 1), ...datas]) }]),
  };
  return { iwa, files };
}

export async function pagesFile(paragraphs: PagesParagraph[], options: PagesOptions = {}) {
  const { iwa, files } = pagesParts(paragraphs, options);
  const folder = options.folder ? `${options.folder}/` : "";
  const entries: Record<string, Buffer> = {};
  if (options.indexZip) entries[`${folder}Index.zip`] = await zipOf(iwa, { compress: false });
  else for (const [name, data] of Object.entries(iwa)) entries[`${folder}${name}`] = data;
  for (const [name, data] of Object.entries(files)) entries[`${folder}${name}`] = data;
  if (options.preview) entries[`${folder}preview.jpg`] = options.preview;
  entries[`${folder}Metadata/Properties.plist`] = Buffer.from("bplist00");
  for (const [name, data] of Object.entries(options.extra ?? {})) entries[name] = data;
  return await zipOf(entries);
}

// A short letter: a title, text, a heading, a numbered list with a
// sub-item, a bulleted item and a picture.
export const LETTER: PagesParagraph[] = [
  { text: "Protokoll der Sitzung", style: "Title" },
  { text: "Anwesend waren alle, die eingeladen waren." },
  { text: "Beschlüsse", style: "Heading 2" },
  { text: "Das Budget wird freigegeben.", list: "number" },
  { text: "Die Planung beginnt im Januar.", list: "number" },
  { text: "Zuerst die Räume", list: "number", level: 1 },
  { text: "Offene Fragen sammeln", list: "bullet" },
  { text: "Die Skizze:", picture: "skizze.png" },
];
