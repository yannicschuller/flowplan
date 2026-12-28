// The parts of an xlsx: its ZIP and just enough XML for reading and writing
// spreadsheets (read.ts, write.ts). Works in the browser and in Node.
import { crc32 } from "@/modules/shared/stored-zip";

export type Bytes = Uint8Array<ArrayBuffer>;
export type Parts = Map<string, Uint8Array>;
const inMemory = (data: Uint8Array): data is Bytes => data.buffer instanceof ArrayBuffer;
// As a Blob takes them: a copy only of shared memory.
export const blobPart = (data: Uint8Array): Bytes => (inMemory(data) ? data : data.slice());
// Unpacked, a file may be this large; a small archive can hold far more.
const LIMIT = 400 * 1024 * 1024;
const text = new TextDecoder();
export const bytesOf = (value: string) => new TextEncoder().encode(value);

async function through(data: Uint8Array, stream: CompressionStream | DecompressionStream, limit = Infinity): Promise<Uint8Array> {
  const reader = new Blob([blobPart(data)]).stream().pipeThrough(stream).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if ((size += value.length) > limit) {
      await reader.cancel();
      throw new Error("zip");
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
export async function unzip(data: Uint8Array): Promise<Parts> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let end = data.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("zip");
  const parts: Parts = new Map();
  let at = view.getUint32(end + 16, true),
    left = LIMIT;
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error("zip");
    const method = view.getUint16(at + 10, true),
      size = view.getUint32(at + 20, true),
      [name, extra, comment] = [28, 30, 32].map((o) => view.getUint16(at + o, true)),
      local = view.getUint32(at + 42, true);
    const path = text.decode(data.subarray(at + 46, at + 46 + name)).replace(/\\/g, "/").replace(/^\//, "");
    at += 46 + name + extra + comment;
    if (path.endsWith("/")) continue;
    const from = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const packed = data.subarray(from, from + size);
    const content = method === 0 ? packed.slice() : method === 8 ? await through(packed, new DecompressionStream("deflate-raw"), left) : null;
    if (!content) throw new Error("zip");
    left -= content.length;
    parts.set(path, content);
  }
  return parts;
}
export async function zip(parts: Parts): Promise<Uint8Array[]> {
  const out: Uint8Array[] = [],
    index: Uint8Array[] = [];
  let at = 0;
  for (const [path, data] of parts) {
    const name = bytesOf(path);
    const packed = data.length > 64 ? await through(data, new CompressionStream("deflate-raw")) : data;
    const shorter = packed.length < data.length;
    const head = new DataView(new ArrayBuffer(26));
    head.setUint16(0, 20, true);
    head.setUint16(2, 0x0800, true);
    head.setUint16(4, shorter ? 8 : 0, true);
    // 1980-01-01: the same content gives the same file.
    head.setUint32(6, 0x00210000, true);
    head.setUint32(10, crc32(data), true);
    head.setUint32(14, shorter ? packed.length : data.length, true);
    head.setUint32(18, data.length, true);
    head.setUint16(22, name.length, true);
    const common = new Uint8Array(head.buffer);
    const local = new Uint8Array(30 + name.length);
    local.set([0x50, 0x4b, 3, 4]);
    local.set(common, 4);
    local.set(name, 30);
    const entry = new Uint8Array(46 + name.length);
    entry.set([0x50, 0x4b, 1, 2, 20, 0]);
    entry.set(common, 6);
    new DataView(entry.buffer).setUint32(42, at, true);
    entry.set(name, 46);
    out.push(local, shorter ? packed : data);
    index.push(entry);
    at += local.length + (shorter ? packed.length : data.length);
  }
  const size = index.reduce((n, e) => n + e.length, 0),
    end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, parts.size, true);
  end.setUint16(10, parts.size, true);
  end.setUint32(12, size, true);
  end.setUint32(16, at, true);
  return [...out, ...index, new Uint8Array(end.buffer)];
}

// ---- XML ----

export interface Attributes {
  [name: string]: string;
}
export type Tag = { name: string; at: Attributes; in: Tag[]; text: string };
const ENTITIES = new Map([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
]);
export const unescape = (s: string) => (s.includes("&") ? s.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => (hex || dec ? String.fromCodePoint(Math.min(0x10ffff, parseInt(hex ?? dec, hex ? 16 : 10))) : (ENTITIES.get(name) ?? all))) : s);
// Characters no XML may hold.
const UNWRITABLE = new RegExp(String.raw`[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]`, "g");
export const escape = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!).replace(UNWRITABLE, "");
export function attributes(s: string): Attributes {
  const out: Attributes = {};
  for (const m of s.matchAll(/([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) out[m[1]] = unescape(m[2] ?? m[3]);
  return out;
}
const PIECE = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!(?:[^>])*>|<(\/?)([\w.:-]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+)/g;
// Names without their prefix; attributes keep theirs (r:id).
export function parse(xml: string): Tag {
  const top: Tag = { name: "", at: {}, in: [], text: "" };
  const open = [top];
  for (const m of xml.matchAll(PIECE)) {
    const here = open[open.length - 1];
    if (m[6] !== undefined) here.text += unescape(m[6]);
    else if (m[1] !== undefined) here.text += m[1];
    else if (m[2]) {
      if (open.length > 1) open.pop();
    } else if (m[3]) {
      const tag: Tag = { name: m[3].slice(m[3].indexOf(":") + 1), at: attributes(m[4]), in: [], text: "" };
      here.in.push(tag);
      if (!m[5]) open.push(tag);
    }
  }
  return top.in[0] ?? top;
}
export const child = (tag: Tag | undefined, name: string) => tag?.in.find((t) => t.name === name);
export const children = (tag: Tag | undefined, name: string) => tag?.in.filter((t) => t.name === name) ?? [];
// The main namespace without a prefix, as nearly every program writes it.
export function unprefixed(xml: string): string {
  const root = /<([\w.-]+):(worksheet|workbook|styleSheet|sst)[\s>]/.exec(xml);
  return root ? xml.replaceAll(`<${root[1]}:`, "<").replaceAll(`</${root[1]}:`, "</").replace(`xmlns:${root[1]}=`, "xmlns=") : xml;
}
// The root's own tag, and what is directly in it, word for word.
export type Pieces = { head: string; root: string; parts: { name: string; raw: string }[] };
export function pieces(xml: string): Pieces {
  const parts: { name: string; raw: string }[] = [];
  let head = "",
    root = "",
    depth = 0,
    from = 0,
    name = "";
  for (const m of xml.matchAll(PIECE)) {
    if (!m[3]) continue;
    const at = m.index;
    if (m[2]) {
      depth--;
      if (depth === 1) parts.push({ name, raw: xml.slice(from, at + m[0].length) });
    } else {
      if (depth === 0) {
        head = xml.slice(0, at);
        root = m[5] ? m[0].slice(0, -2) + ">" : m[0];
      }
      if (depth === 1) {
        from = at;
        name = m[3];
        if (m[5]) parts.push({ name, raw: m[0] });
      }
      if (!m[5]) depth++;
    }
  }
  return { head, root, parts };
}
export const read = (parts: Parts, path: string) => {
  const data = parts.get(path);
  return data ? unprefixed(text.decode(data).replace(/^\ufeff/, "")) : "";
};
// Where a part's relations point.
export function relations(parts: Parts, path: string): Map<string, { type: string; target: string; external: boolean }> {
  const cut = path.lastIndexOf("/") + 1,
    folder = path.slice(0, cut);
  const out = new Map<string, { type: string; target: string; external: boolean }>();
  for (const { at } of children(parse(read(parts, relationsPath(path))), "Relationship")) {
    const external = at.TargetMode === "External";
    out.set(at.Id, { type: at.Type?.split("/").pop() ?? "", external, target: external ? at.Target : resolve(folder, at.Target ?? "") });
  }
  return out;
}
export const relationsPath = (path: string) => path.replace(/([^/]*)$/, "_rels/$1.rels");
function resolve(folder: string, target: string) {
  if (target.startsWith("/")) return target.slice(1);
  const way = folder.split("/").filter(Boolean);
  for (const step of target.split("/")) {
    if (step === "..") way.pop();
    else if (step !== ".") way.push(step);
  }
  return way.join("/");
}
