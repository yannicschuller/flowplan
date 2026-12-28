// ZIP archives for pptx files, in the browser and in Node: entries nobody
// touched are copied as they are packed, so they come out byte for byte.
type Bytes = Uint8Array<ArrayBuffer>;
type Entry = { method: number; crc: number; size: number; packed: Bytes };

const through = async (data: Bytes, stream: CompressionStream | DecompressionStream): Promise<Bytes> => new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(stream)).arrayBuffer());
// The same bytes; only shared memory, which a Blob does not take, is copied.
export const own = (data: Uint8Array): Bytes => (data.buffer instanceof ArrayBuffer ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data));
let table: Uint32Array | null = null;
function crc32(data: Uint8Array) {
  table ??= Uint32Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n >>> 0;
  });
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = table[(c ^ data[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export class Zip {
  private entries = new Map<string, Entry | Bytes>();

  static read(input: ArrayBuffer | Uint8Array): Zip {
    const data = input instanceof Uint8Array ? own(input) : new Uint8Array(input);
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let end = data.length - 22;
    while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) throw new Error("ZIP");
    const zip = new Zip(),
      decoder = new TextDecoder();
    let at = view.getUint32(end + 16, true);
    for (let i = view.getUint16(end + 10, true); i > 0; i--) {
      if (view.getUint32(at, true) !== 0x02014b50) throw new Error("ZIP");
      const nameLength = view.getUint16(at + 28, true),
        local = view.getUint32(at + 42, true);
      const name = decoder.decode(data.subarray(at + 46, at + 46 + nameLength)).replace(/^\//, "");
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      if (!name.endsWith("/"))
        zip.entries.set(name, { method: view.getUint16(at + 10, true), crc: view.getUint32(at + 16, true), size: view.getUint32(at + 24, true), packed: data.subarray(start, start + view.getUint32(at + 20, true)) });
      at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    }
    return zip;
  }
  copy(): Zip {
    const zip = new Zip();
    zip.entries = new Map(this.entries);
    return zip;
  }
  get names() {
    return [...this.entries.keys()];
  }
  has(name: string) {
    return this.entries.has(name);
  }
  async bytes(name: string): Promise<Bytes | null> {
    const entry = this.entries.get(name);
    if (!entry) return null;
    if (entry instanceof Uint8Array) return entry;
    if (entry.method === 0) return entry.packed;
    if (entry.method !== 8) throw new Error("ZIP");
    return await through(entry.packed, new DecompressionStream("deflate-raw"));
  }
  async text(name: string): Promise<string | null> {
    const data = await this.bytes(name);
    if (!data) return null;
    return new TextDecoder(data[0] === 0xff && data[1] === 0xfe ? "utf-16le" : data[0] === 0xfe && data[1] === 0xff ? "utf-16be" : "utf-8").decode(data);
  }
  set(name: string, data: Uint8Array | string) {
    this.entries.set(name, data instanceof Uint8Array ? own(data) : new TextEncoder().encode(data));
  }
  // The same packed bytes under another name.
  link(from: string, to: string) {
    const entry = this.entries.get(from);
    if (entry) this.entries.set(to, entry);
  }
  delete(name: string) {
    this.entries.delete(name);
  }
  async write(pack = true): Promise<Blob> {
    const parts: Bytes[] = [],
      directory: Bytes[] = [],
      encoder = new TextEncoder();
    let offset = 0;
    // The content types come first, as Office writes them.
    const names = this.names.sort((a, b) => Number(b === "[Content_Types].xml") - Number(a === "[Content_Types].xml"));
    for (const name of names) {
      let entry = this.entries.get(name)!;
      if (entry instanceof Uint8Array) {
        const packed = pack && !/\.(png|jpe?g|gif|mp4|m4v|mov|mp3|m4a|wmv)$/i.test(name) ? await through(entry, new CompressionStream("deflate-raw")) : null;
        entry = packed && packed.length < entry.length ? { method: 8, crc: crc32(entry), size: entry.length, packed } : { method: 0, crc: crc32(entry), size: entry.length, packed: entry };
      }
      const label = encoder.encode(name);
      // Version, flags (UTF-8 names), method, date (1 January 1980), CRC, sizes, name.
      const common = new DataView(new ArrayBuffer(26));
      common.setUint16(0, 20, true);
      common.setUint16(2, 0x0800, true);
      common.setUint16(4, entry.method, true);
      common.setUint16(8, 33, true);
      common.setUint32(10, entry.crc, true);
      common.setUint32(14, entry.packed.length, true);
      common.setUint32(18, entry.size, true);
      common.setUint16(22, label.length, true);
      const fields = new Uint8Array(common.buffer);
      const local = new Uint8Array(30 + label.length);
      local.set([0x50, 0x4b, 3, 4]);
      local.set(fields, 4);
      local.set(label, 30);
      const central = new Uint8Array(46 + label.length);
      central.set([0x50, 0x4b, 1, 2, 20, 0]);
      central.set(fields, 6);
      new DataView(central.buffer).setUint32(42, offset, true);
      central.set(label, 46);
      parts.push(local, entry.packed);
      directory.push(central);
      offset += local.length + entry.packed.length;
    }
    const size = directory.reduce((n, d) => n + d.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, names.length, true);
    end.setUint16(10, names.length, true);
    end.setUint32(12, size, true);
    end.setUint32(16, offset, true);
    return new Blob([...parts, ...directory, end.buffer]);
  }
}

// ---- The package's relationships ----
export type Rel = { id: string; type: string; target: string; external: boolean };
const dirOf = (part: string) => part.slice(0, part.lastIndexOf("/") + 1);
export const relsOf = (part: string) => `${dirOf(part)}_rels/${part.slice(dirOf(part).length)}.rels`;
export function resolveTarget(target: string, part: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const out = dirOf(part).split("/").slice(0, -1);
  for (const step of target.split("/")) {
    if (step === "..") out.pop();
    else if (step && step !== ".") out.push(step);
  }
  return out.join("/");
}
