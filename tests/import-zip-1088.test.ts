// ZIPs as other programs write them (#1088): an Anytype space export made
// on Windows by Go's archive/zip – entries streamed with data descriptors
// (bit 3, zeros in the local header), ZIP64 extra fields and end records,
// backslashes between folders – and the other features of common writers:
// stored entries with data descriptors, an archive comment, directory
// entries, names without the UTF-8 flag, more than 65535 entries. What the
// reader cannot read is named: the end missing, data after it, split
// archives, the table of contents, an unsupported method (Deflate64), an
// entry cut off or with a wrong checksum. Older Anytype exports: snapshots
// at the top, "SubObject"s, no sbType, an unreadable export. The fixtures
// are written here at runtime (and by Python's zipfile when there is one).
import { test } from "node:test";
import assert from "node:assert/strict";
import type { JSONType } from "zod";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-zip-1088-"));
const { readZip, readZipFile } = await import("../modules/import-export/archive");
const { parseImport, detectSource, zipEntries, zipFileEntries } = await import("../modules/import-export/importers");
const { zipSource } = await import("../modules/import-export/import-wizard");
const { englishMessage } = await import("../modules/i18n/i18n-errors");
const { ANYTYPE_UNREADABLE } = await import("../modules/import-export/importers/anytype");
const { zipText } = await import("../modules/import-export/zip-file");

/* ---------- a minimal ZIP writer, Go's archive/zip by default ---------- */

type Entry = {
  name: string | Buffer;
  data?: Buffer;
  // 0 stored, 8 deflated (default), or any other number written as it is.
  method?: number;
  // Go's streaming: bit 3, CRC and sizes 0 in the local header, a data
  // descriptor after the data (default true).
  stream?: boolean;
  // ZIP64 extra field in the central directory, sizes there 0xFFFFFFFF, a
  // 24-byte data descriptor (as Go writes for sizes ≥ 4 GB).
  zip64?: boolean;
  utf8?: boolean;
  // A CRC written wrong on purpose.
  badCrc?: boolean;
};
type Options = { comment?: string; zip64End?: boolean; disk?: number };
function goZip(entries: Entry[], options: Options = {}) {
  const parts: Buffer[] = [],
    central: Buffer[] = [];
  let offset = 0;
  const push = (b: Buffer) => {
    parts.push(b);
    offset += b.length;
  };
  for (const e of entries) {
    const name = Buffer.isBuffer(e.name) ? e.name : Buffer.from(e.name, "utf8");
    const data = e.data ?? Buffer.alloc(0);
    const method = e.method ?? 8;
    const body = method === 8 ? deflateRawSync(data) : data;
    const crc = e.badCrc ? (crc32(data) ^ 1) >>> 0 : crc32(data);
    const stream = e.stream ?? true;
    const flags = (stream ? 0x8 : 0) | (e.utf8 ? 0x800 : 0);
    // Go writes an extended timestamp (0x5455) in both headers.
    const time = Buffer.alloc(9);
    time.writeUInt16LE(0x5455, 0);
    time.writeUInt16LE(5, 2);
    time.writeUInt8(1, 4);
    time.writeUInt32LE(1765580852, 5);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0x6000, 10);
    local.writeUInt16LE(0x5b8c, 12);
    if (!stream) {
      local.writeUInt32LE(crc, 14);
      local.writeUInt32LE(body.length, 18);
      local.writeUInt32LE(data.length, 22);
    }
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(time.length, 28);
    const at = offset;
    push(Buffer.concat([local, name, time, body]));
    if (stream) {
      const dd = Buffer.alloc(e.zip64 ? 24 : 16);
      dd.writeUInt32LE(0x08074b50, 0);
      dd.writeUInt32LE(crc, 4);
      if (e.zip64) {
        dd.writeBigUInt64LE(BigInt(body.length), 8);
        dd.writeBigUInt64LE(BigInt(data.length), 16);
      } else {
        dd.writeUInt32LE(body.length, 8);
        dd.writeUInt32LE(data.length, 12);
      }
      push(dd);
    }
    let extra = time;
    if (e.zip64) {
      // As Go: all three values, although the offset fits in 32 bits.
      const z = Buffer.alloc(28);
      z.writeUInt16LE(0x0001, 0);
      z.writeUInt16LE(24, 2);
      z.writeBigUInt64LE(BigInt(data.length), 4);
      z.writeBigUInt64LE(BigInt(body.length), 12);
      z.writeBigUInt64LE(BigInt(at), 20);
      extra = Buffer.concat([z, time]);
    }
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(0x0014, 4);
    c.writeUInt16LE(e.zip64 ? 45 : 20, 6);
    c.writeUInt16LE(flags, 8);
    c.writeUInt16LE(method, 10);
    c.writeUInt16LE(0x6000, 12);
    c.writeUInt16LE(0x5b8c, 14);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(e.zip64 ? 0xffffffff : body.length, 20);
    c.writeUInt32LE(e.zip64 ? 0xffffffff : data.length, 24);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt16LE(extra.length, 30);
    c.writeUInt32LE(name.at(-1) === 0x2f ? 0x10 : 0, 38);
    c.writeUInt32LE(at, 42);
    central.push(Buffer.concat([c, name, extra]));
  }
  const directory = Buffer.concat(central);
  const cdOffset = offset;
  push(directory);
  const zip64 = options.zip64End || entries.length > 0xfffe;
  if (zip64) {
    const record = Buffer.alloc(56);
    record.writeUInt32LE(0x06064b50, 0);
    record.writeBigUInt64LE(44n, 4);
    record.writeUInt16LE(45, 12);
    record.writeUInt16LE(45, 14);
    record.writeUInt32LE(options.disk ?? 0, 16);
    record.writeBigUInt64LE(BigInt(entries.length), 24);
    record.writeBigUInt64LE(BigInt(entries.length), 32);
    record.writeBigUInt64LE(BigInt(directory.length), 40);
    record.writeBigUInt64LE(BigInt(cdOffset), 48);
    const locator = Buffer.alloc(20);
    locator.writeUInt32LE(0x07064b50, 0);
    locator.writeBigUInt64LE(BigInt(offset), 8);
    locator.writeUInt32LE(1, 16);
    push(Buffer.concat([record, locator]));
  }
  const comment = Buffer.from(options.comment ?? "", "latin1");
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(zip64 ? 0 : (options.disk ?? 0), 4);
  end.writeUInt16LE(zip64 ? 0xffff : entries.length, 8);
  end.writeUInt16LE(zip64 ? 0xffff : entries.length, 10);
  end.writeUInt32LE(zip64 ? 0xffffffff : directory.length, 12);
  end.writeUInt32LE(zip64 ? 0xffffffff : cdOffset, 16);
  end.writeUInt16LE(comment.length, 20);
  push(Buffer.concat([end, comment]));
  return Buffer.concat(parts);
}

let serial = 0;
const onDisk = (zip: Buffer) => {
  const path = join(process.env.FLOWPLAN_DATA_DIR!, `fixture-${++serial}.zip`);
  writeFileSync(path, zip);
  return path;
};
const lazy = { maxEntries: 100, eager: (name: string) => /\.(json|md)$/.test(name) };
// Both readers: in memory (readZip) and on disk (readZipFile, #673).
async function bothRead(zip: Buffer) {
  const memory = await readZip(zip, { foreign: true });
  const disk = await readZipFile(onDisk(zip), lazy);
  return { memory, disk };
}
async function bothFail(zip: Buffer, expected: RegExp, englishExpected?: RegExp) {
  for (const read of [() => readZip(zip, { foreign: true }), () => readZipFile(onDisk(zip), lazy)])
    await assert.rejects(read(), (error: Error & { status?: number }) => {
      assert.match(error.message, expected);
      assert.equal(error.status, 400);
      if (englishExpected) assert.match(englishMessage(error.message), englishExpected);
      assert.ok(!error.message.includes(process.env.FLOWPLAN_DATA_DIR!), "no server path in the message");
      return true;
    });
}

/* ---------- an Anytype space as Anytype writes it on Windows ---------- */

const restrictions = { read: false, edit: false, remove: false, drag: false, dropOn: false };
const block = (id: string, content: Record<string, JSONType>, childrenIds: string[] = []) => ({ id, fields: null, restrictions, childrenIds, ...content });
const snapshot = (sbType: string | undefined, details: Record<string, JSONType>, blocks: unknown[] = []) =>
  Buffer.from(JSON.stringify({ ...(!!sbType && { sbType }), snapshot: { data: { blocks, details, objectTypes: ["ot-page"], collections: null } } }, null, " "));
const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex");
const pageBlocks = (id: string, text: string) => [
  block(id, { smartblock: {} }, ["p1", "img"]),
  block("p1", { text: { text, style: "Paragraph", marks: { marks: [] } } }),
  block("img", { file: { targetObjectId: "bafyfileimg", type: "Image", name: "bild.png", mime: "image/png" } }),
];
// The names of a space export; `sep` between folder and name.
function anytypeEntries(sep: string): [string, Buffer][] {
  return [
    [`objects${sep}bafyworkspace.pb.json`, snapshot("Workspace", { id: "bafyworkspace", name: "Alter Raum" })],
    [`types${sep}bafytypepage.pb.json`, snapshot("STType", { id: "bafytypepage", name: "Page", uniqueKey: "ot-page" })],
    [`filesObjects${sep}bafyfileimg.pb.json`, snapshot("FileObject", { id: "bafyfileimg", name: "bild", fileExt: "png", fileMimeType: "image/png", source: "files/bild.png" })],
    [`objects${sep}bafypage.pb.json`, snapshot("Page", { id: "bafypage", name: "Tagebuch", type: "bafytypepage", layout: 0 }, pageBlocks("bafypage", "Hallo aus Anytype 0.50"))],
    [`files${sep}bild.png`, PNG],
    ["profile", Buffer.from([0x0a, 0x03, 0x41, 0x64, 0x61])],
  ];
}

test("Go's archive/zip on Windows: streamed entries, ZIP64 extra fields and end records, backslashes – an Anytype export imports", async () => {
  const zip = goZip(
    anytypeEntries("\\").map(([name, data]) => ({ name, data, zip64: true })),
    { zip64End: true },
  );
  const { memory, disk } = await bothRead(zip);
  const names = [...memory.keys()].sort();
  assert.deepEqual(names, anytypeEntries("/").map(([n]) => n).sort(), "backslashes become folders");
  assert.deepEqual([...disk.keys()].sort(), names);
  assert.equal(zipText(disk.get("objects/bafypage.pb.json")!), anytypeEntries("/")[3][1].toString());
  // The assistant in the browser and the server agree on the source.
  assert.deepEqual(zipSource(anytypeEntries("\\").map(([n]) => n.replaceAll("\\", "/"))), { source: "anytype", sure: true });
  assert.equal(detectSource("Anytype.20261212.232732.09.zip", zip, await zipEntries(zip)), "anytype");
  // Imported in memory and from disk (the usual upload).
  for (const input of [zip, { path: onDisk(zip) }]) {
    const tree = await parseImport("Anytype.20261212.232732.09.zip", input, "anytype");
    assert.equal(tree.source, "anytype");
    assert.equal(tree.title, "Alter Raum");
    const page = tree.pages.find((p) => p.title === "Tagebuch");
    assert.ok(page && /Hallo aus Anytype 0\.50/.test(page.html));
    assert.ok([...tree.files.values()].some((f) => f.name === "bild.png"), "the picture is found in files\\");
  }
  // Also chosen automatically, from disk.
  assert.equal((await parseImport("Anytype.zip", { path: onDisk(zip) })).source, "anytype");
});

test("other features of common writers are read: stored with data descriptor, comment, folders, names without UTF-8 flag", async () => {
  const cp437 = Buffer.from([0x4e, 0x81, 0x73, 0x73, 0x65, 0x2e, 0x6d, 0x64]); // "Nüsse.md" in CP437, invalid UTF-8
  const zip = goZip(
    [
      { name: "notes/", stream: false, method: 0 },
      { name: "notes/stored.md", data: Buffer.from("# Stored\n"), method: 0 },
      { name: "notes/deflated.md", data: Buffer.from("# Deflated\n".repeat(50)) },
      { name: "notes/plain.md", data: Buffer.from("# Plain\n"), stream: false },
      { name: "notes/Größe.md", data: Buffer.from("x"), utf8: true },
      { name: Buffer.from("notes/Café.md", "utf8"), data: Buffer.from("y") },
      { name: cp437, data: Buffer.from("z"), method: 0, stream: false },
      { name: "empty.md", data: Buffer.alloc(0) },
    ],
    { comment: "Made by a test – with a comment" },
  );
  const { memory, disk } = await bothRead(zip);
  for (const entries of [memory, disk]) {
    assert.deepEqual([...entries.keys()], ["notes/stored.md", "notes/deflated.md", "notes/plain.md", "notes/Größe.md", "notes/Café.md", "Nüsse.md", "empty.md"]);
    assert.equal(zipText(entries.get("notes/stored.md")!), "# Stored\n");
    assert.equal(zipText(entries.get("notes/deflated.md")!), "# Deflated\n".repeat(50));
    assert.equal(zipText(entries.get("empty.md")!), "");
  }
});

test("more than 65535 entries: the ZIP64 end records", async () => {
  const entries: Entry[] = Array.from({ length: 65540 }, (_, i) => ({ name: `n/${i}.txt`, data: Buffer.from(String(i)), method: 0, stream: false }));
  const read = await readZipFile(onDisk(goZip(entries)), { maxEntries: 70000, eager: () => false });
  assert.equal(read.size, 65540);
  assert.equal(zipText(read.get("n/65539.txt")!), "65539");
});

test("a ZIP64 archive written by Python's zipfile (force_zip64) is read", { skip: spawnSync("python3", ["--version"]).status !== 0 && "no python3" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "flowplan-zip-py-"));
  const target = join(dir, "py.zip");
  const script = [
    "import sys, zipfile",
    "with zipfile.ZipFile(sys.argv[1], 'w', zipfile.ZIP_DEFLATED) as z:",
    "  with z.open('a/one.md', 'w', force_zip64=True) as f: f.write(b'# One\\n' * 100)",
    "  with z.open('a/two.md', 'w', force_zip64=True) as f: f.write(b'# Two\\n')",
    "  z.writestr('b\\\\three.md', '# Three')",
    "  z.comment = b'python'",
  ].join("\n");
  const run = spawnSync("python3", ["-I", "-c", script, target]);
  assert.equal(run.status, 0, run.stderr.toString());
  const zip = readFileSync(target);
  const { memory, disk } = await bothRead(zip);
  for (const entries of [memory, disk]) {
    assert.deepEqual([...entries.keys()].sort(), ["a/one.md", "a/two.md", "b/three.md"]);
    assert.equal(zipText(entries.get("a/one.md")!), "# One\n".repeat(100));
  }
});

test("what cannot be read is named – in German and English, with the entry's name only", async () => {
  const good = goZip([{ name: "a.md", data: Buffer.from("# A\n".repeat(200)) }, { name: "b.md", data: Buffer.from("# B\n") }]);
  // An incomplete download: the end is missing.
  await bothFail(good.subarray(0, Math.floor(good.length / 2)), /unvollständig: Sein Ende fehlt/, /incomplete: its end is missing/);
  // Not a ZIP at all.
  await assert.rejects(readZip(Buffer.from("just some text, no zip"), { foreign: true }), /^Error: Ungültige ZIP-Datei\.$|Ungültige ZIP-Datei/);
  // Data after the end.
  await bothFail(Buffer.concat([good, Buffer.from("garbage after the end")]), /Hinter seinem Ende stehen weitere Daten/, /more data after its end/);
  // A split archive (disk number ≠ 0).
  await bothFail(goZip([{ name: "a.md", data: Buffer.from("x") }], { disk: 1 }), /Mehrteilige ZIP-Archive/, /Split ZIP archives/);
  // ZIP64 records that point nowhere.
  const zip64 = goZip([{ name: "a.md", data: Buffer.from("x"), zip64: true }], { zip64End: true });
  const broken = Buffer.from(zip64);
  broken.writeUInt32LE(0x12345678, broken.length - 22 - 20 - 56);
  await bothFail(broken, /ZIP64-Angaben sind nicht lesbar/, /ZIP64 records are not readable/);
  // A preamble before the archive (a self-extractor glued in front): the
  // table of contents is not where the end says.
  await bothFail(Buffer.concat([Buffer.from("MZ self-extractor stub".padEnd(200, "\0")), good]), /Inhaltsverzeichnis ist nicht lesbar/, /table of contents is not readable/);
  // Deflate64 (Windows Explorer for large files) and others: named.
  await bothFail(goZip([{ name: "big\\video.mp4", data: Buffer.from("x"), method: 9 }]), /„big\/video\.mp4“: Das Komprimierungsverfahren 9 \(Deflate64\) wird nicht unterstützt/, /entry “big\/video\.mp4”: the compression method 9 \(Deflate64\) is not supported/);
  // A wrong checksum.
  await bothFail(goZip([{ name: "x.md", data: Buffer.from("hello"), badCrc: true }]), /Prüfsumme oder Größe des Eintrags „x\.md“ stimmen nicht/, /checksum or size of the entry “x\.md” does not match/);
  // An entry whose data was overwritten.
  const smashed = Buffer.from(good);
  smashed.write("XXXX", 0, "latin1");
  await bothFail(smashed, /Der Eintrag „a\.md“ steht nicht dort/, /the entry “a\.md” is not where the table of contents places it/);
  // An unsafe path, backslashes or not.
  await bothFail(goZip([{ name: "a\\..\\..\\evil.md", data: Buffer.from("x") }]), /Beschädigtes ZIP-Archiv: Der Eintrag „a\/\.\.\/\.\.\/evil\.md“ hat einen unzulässigen Pfad/, /has a path that is not allowed/);
  // A deflate stream that is not one (written lazily, read when needed).
  const bad = goZip([{ name: "pic.png", data: Buffer.alloc(4000, 7) }]);
  const start = 30 + "pic.png".length + 9;
  bad.fill(0xff, start, start + 20);
  const lazyRead = await readZipFile(onDisk(bad), lazy);
  const picture = lazyRead.get("pic.png");
  if (!picture || Buffer.isBuffer(picture)) throw new Error("Expected a lazy picture");
  assert.throws(() => picture.read(), /Der Eintrag „pic\.png“ lässt sich nicht entpacken/);
  assert.equal(englishMessage("Beschädigtes ZIP-Archiv: Der Eintrag „pic.png“ lässt sich nicht entpacken."), "Damaged ZIP archive: the entry “pic.png” cannot be unpacked.");
  assert.equal(englishMessage("Beschädigtes ZIP-Archiv: Der Eintrag „a.md“ ist unvollständig."), "Damaged ZIP archive: the entry “a.md” is incomplete.");
});

/* ---------- older Anytype exports ---------- */

test("older Anytype exports: snapshots at the top, SubObjects, no sbType, a bare snapshot – and an unreadable one is refused", async () => {
  // Before anytype-heart 0.36: no folders, the home as index.pb.json; types
  // as SubObjects of the workspace.
  const flat = new Map<string, Buffer>([
    ["bafyworkspace.pb.json", snapshot("Workspace", { id: "bafyworkspace", name: "Ganz alt" })],
    ["bafytypebook.pb.json", snapshot("SubObject", { id: "bafytypebook", name: "Buch", uniqueKey: "ot-book", layout: 4 })],
    ["bafyfileimg.pb.json", snapshot("FileObject", { id: "bafyfileimg", name: "bild", fileExt: "png", source: "files\\bild.png" })],
    ["bafypage.pb.json", snapshot("Page", { id: "bafypage", name: "Alte Seite", layout: 0 }, pageBlocks("bafypage", "Früher"))],
    ["bafybook.pb.json", snapshot("Page", { id: "bafybook", name: "Der Hobbit", type: "bafytypebook", layout: 0 }, pageBlocks("bafybook", "Tolkien"))],
    ["files/bild.png", PNG],
    ["profile", Buffer.from([0x0a])],
  ]);
  const flatZip = goZip([...flat].map(([name, data]) => ({ name, data })));
  assert.deepEqual(zipSource([...flat.keys()]), { source: "anytype", sure: true });
  const tree = await parseImport("Anytype.zip", flatZip);
  assert.equal(tree.source, "anytype");
  assert.equal(tree.title, "Ganz alt");
  assert.ok(tree.pages.some((p) => p.title === "Alte Seite" && /Früher/.test(p.html)));
  assert.ok(tree.pages.some((p) => p.kind === "database" && p.title === "Buch"), "a SubObject type becomes the type's database");
  assert.ok([...tree.files.values()].some((f) => f.name === "bild.png"));

  // Snapshots without sbType: their kind from their folder; a bare
  // ChangeSnapshot ({data}) too.
  const bare = (details: Record<string, JSONType>, blocks: unknown[] = []) => Buffer.from(JSON.stringify({ data: { blocks, details } }));
  const untyped = goZip([
    { name: "objects/bafypage.pb.json", data: snapshot(undefined, { id: "bafypage", name: "Ohne Typ", layout: 0 }, pageBlocks("bafypage", "Inhalt")) },
    { name: "objects/bafyother.pb.json", data: bare({ id: "bafyother", name: "Nackt", layout: 0 }, pageBlocks("bafyother", "Auch da")) },
    { name: "templates/bafytpl.pb.json", data: snapshot(undefined, { id: "bafytpl", name: "Vorlage" }, pageBlocks("bafytpl", "Muster")) },
  ]);
  const second = await parseImport("Anytype.zip", untyped, "anytype");
  assert.ok(second.pages.some((p) => p.title === "Ohne Typ"));
  assert.ok(second.pages.some((p) => p.title === "Nackt" && /Auch da/.test(p.html)));
  assert.equal(second.templates?.length, 1);

  // Nothing readable: refused with what to do.
  const unreadable = goZip([
    { name: "objects/a.pb.json", data: Buffer.from("not json") },
    { name: "objects/b.pb.json", data: Buffer.from('"a string"') },
  ]);
  await assert.rejects(parseImport("Anytype.zip", unreadable, "anytype"), (error: Error & { status?: number }) => {
    assert.equal(error.message, ANYTYPE_UNREADABLE);
    assert.match(englishMessage(error.message), /cannot read\. Please update Anytype and export the space again/);
    return true;
  });
  // An older protobuf export (snapshots at the top beside `profile`).
  await assert.rejects(parseImport("Anytype.zip", goZip([{ name: "bafyx.pb", data: Buffer.from([8, 16]) }, { name: "profile", data: Buffer.from([10]) }]), "anytype"), /Protobuf-Format/);
  // A person's own file called *.pb.json in files/ is no snapshot.
  assert.equal((await zipFileEntries(onDisk(goZip([{ name: "files/x.pb.json", data: Buffer.from("{}") }])))).size, 1);
  assert.notEqual(zipSource(["files/x.pb.json"]).source, "anytype");
});
