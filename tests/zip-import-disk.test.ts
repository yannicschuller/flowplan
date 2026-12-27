// ZIP imports read from disk (#673): Obsidian and Confluence ZIPs are read
// where the upload lies – notes at once, attachments only when they are
// written – so a vault may be larger than 100 MB while memory stays flat.
// The zip-bomb checks hold for the lazy entries as well.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createWriteStream, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { crc32, deflateRawSync } from "node:zlib";
import { ZipFile } from "yazl";
import type { Identity } from "../modules/shared/types";
import { liveMemory } from "./helpers/live-memory";

const dataDir = mkdtempSync(join(tmpdir(), "flowplan-zip-disk-"));
process.env.FLOWPLAN_DATA_DIR = dataDir;
const { all, one, run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { bootstrap } = await import("../modules/api/api");
const { writeZip, readZipFile, ARCHIVE_LIMIT } = await import("../modules/import-export/archive");
const { readZipEntrySync, readZipEntryHead } = await import("../modules/import-export/zip-file");
const { importFromSource, parseImport } = await import("../modules/import-export/importers");
const { uploadsDir } = await import("../modules/platform/storage");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "disk", "disk@example.test");
const owner: Identity = { id: uid, name: "disk", email: "disk@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(owner.id, "Große Importe");
const space = (await bootstrap(owner, wid)).spaces[0].id;

// Generated ZIPs go into a folder of their own, removed at the end.
const zips = mkdtempSync(join(tmpdir(), "flowplan-zip-disk-files-"));
test.after(() => rmSync(zips, { recursive: true, force: true }));
const fixtures = join(import.meta.dirname, "fixtures", "import");
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? walk(join(dir, name)) : [join(dir, name)]));
async function fixtureZip(dir: string, name: string) {
  const bytes = await writeZip(new Map(walk(join(fixtures, dir)).map((f): [string, Buffer] => [relative(join(fixtures, dir), f), readFileSync(f)])));
  const path = join(zips, name);
  writeFileSync(path, bytes);
  return { path, bytes };
}
const pageHtml = async (title: string) =>
  (await one<{ html: string }>(
    "SELECT d.html FROM documents d JOIN pages p ON p.id=d.page_id WHERE p.workspace_id=? AND p.title=? AND p.deleted_at IS NULL ORDER BY p.seq DESC LIMIT 1",
    wid,
    title,
  ))!.html;

test("an Obsidian ZIP on disk: notes read at once, attachments when they are written", async () => {
  const { path } = await fixtureZip("obsidian", "Tresor.zip");
  const tree = await parseImport("Tresor.zip", { path });
  assert.equal(tree.source, "obsidian");
  const picture = tree.files.get("Anhänge/diagramm.png")!;
  assert.ok(picture && !("data" in picture) && "zip" in picture && picture.zip, "the attachment stays in the ZIP");
  const original = readFileSync(join(fixtures, "obsidian/Anhänge/diagramm.png"));
  assert.ok(picture.read().equals(original));
  assert.ok(picture.head!().equals(original.subarray(0, 64)));
  // The import (through the worker's tree) stores the same bytes.
  const result = await importFromSource(owner, wid, space, { name: "Tresor.zip", path });
  assert.equal(result.files, 1);
  const file = (await one<{ id: string; mime: string; size: number }>(
    "SELECT f.id,f.mime,f.size FROM files f JOIN pages p ON p.id=f.page_id WHERE p.workspace_id=? AND f.name='diagramm.png'",
    wid,
  ))!;
  assert.match(await pageHtml("Start"), new RegExp(`<img src="/api/files/${file.id}"`));
  assert.equal(file.mime, "image/png");
  assert.equal(file.size, original.length);
  assert.ok(readFileSync(join(uploadsDir(), file.id)).equals(original));
  // A source chosen by hand reads from disk as well.
  assert.equal((await parseImport("Tresor.zip", { path }, "obsidian")).files.size, 1);
});

test("a Confluence ZIP on disk keeps its attachments lazy too", async () => {
  for (const dir of ["confluence-html", "confluence-xml"]) {
    const { path, bytes } = await fixtureZip(dir, `${dir}.zip`);
    const fromDisk = await parseImport("space.zip", { path });
    const inMemory = await parseImport("space.zip", bytes);
    assert.equal(fromDisk.source, "confluence");
    assert.deepEqual(fromDisk.pages.map((p) => p.title), inMemory.pages.map((p) => p.title));
    assert.deepEqual([...fromDisk.files.keys()], [...inMemory.files.keys()]);
    for (const [key, file] of fromDisk.files) {
      assert.ok(!("data" in file), `${dir}: ${key} is lazy`);
      const memory = inMemory.files.get(key)!;
      assert.ok(file.read().equals("data" in memory ? memory.data : memory.read()));
    }
  }
});

test("other sources on disk are still read into memory, up to 100 MB", async () => {
  const { path } = await fixtureZip("google-takeout", "takeout.zip");
  const tree = await parseImport("takeout.zip", { path });
  assert.equal(tree.source, "gdocs");
});

// A ZIP of one stored or deflated entry, written by hand so its central
// directory can say something else than the data.
function oneEntryZip(name: string, data: Buffer, { method = 8, size = data.length, crc }: { method?: number; size?: number; crc?: number } = {}) {
  const body = method === 8 ? deflateRawSync(data) : data;
  const nameBytes = Buffer.from(name);
  const sum = crc ?? crc32(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0x800, 6);
  local.writeUInt16LE(method, 8);
  local.writeUInt32LE(sum >>> 0, 14);
  local.writeUInt32LE(body.length, 18);
  local.writeUInt32LE(size, 22);
  local.writeUInt16LE(nameBytes.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0x800, 8);
  central.writeUInt16LE(method, 10);
  central.writeUInt32LE(sum >>> 0, 16);
  central.writeUInt32LE(body.length, 20);
  central.writeUInt32LE(size, 24);
  central.writeUInt16LE(nameBytes.length, 28);
  central.writeUInt32LE(0, 42);
  const centralStart = 30 + nameBytes.length + body.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + nameBytes.length, 12);
  end.writeUInt32LE(centralStart, 16);
  return Buffer.concat([local, nameBytes, body, central, nameBytes, end]);
}
const lazyOnly = { maxEntries: 10, eager: () => false };
const write = (name: string, bytes: Buffer) => {
  const path = join(zips, name);
  writeFileSync(path, bytes);
  return path;
};

test("lazy entries keep the zip-bomb checks: size, checksum, ratio, names, count", async () => {
  const data = randomBytes(200_000);
  // As stated: read, also its first bytes only.
  const good = await readZipFile(write("good.zip", oneEntryZip("a.bin", data)), lazyOnly);
  const entry = good.get("a.bin")!;
  assert.ok(!Buffer.isBuffer(entry) && entry.read().equals(data));
  assert.ok(!Buffer.isBuffer(entry) && entry.head().equals(data.subarray(0, 64)));
  // More data than the directory states: inflating stops there.
  const small = await readZipFile(write("small.zip", oneEntryZip("a.bin", data, { size: 1000 })), lazyOnly);
  const smallEntry = small.get("a.bin");
  if (!smallEntry || Buffer.isBuffer(smallEntry)) throw new Error("Expected a lazy ZIP entry");
  assert.throws(() => smallEntry.read(), (e: Error & { status?: number }) => e.status === 413);
  // A wrong checksum.
  const crc = await readZipFile(write("crc.zip", oneEntryZip("a.bin", data, { crc: 1234 })), lazyOnly);
  const crcEntry = crc.get("a.bin");
  if (!crcEntry || Buffer.isBuffer(crcEntry)) throw new Error("Expected a lazy ZIP entry");
  assert.throws(() => crcEntry.read(), /Beschädigtes ZIP-Archiv/);
  const ref = entry.zip;
  assert.throws(() => readZipEntrySync({ ...ref, offset: ref.offset + 1 }), /Beschädigtes ZIP-Archiv/);
  assert.throws(() => readZipEntrySync({ ...ref, compressedSize: 10 ** 9 }), /Beschädigtes ZIP-Archiv/);
  assert.equal(readZipEntryHead(ref, 16).length, 16);
  // A zip bomb: 20 MB of zeros in a few KB.
  await assert.rejects(readZipFile(write("bomb.zip", oneEntryZip("zeros.bin", Buffer.alloc(20 * 1024 * 1024))), lazyOnly), (e: Error & { status?: number }) => e.status === 413);
  // Paths out of the ZIP.
  await assert.rejects(readZipFile(write("escape.zip", oneEntryZip("../../etc/x.md", data)), lazyOnly), /Beschädigtes ZIP-Archiv/);
  // The total of everything unpacked and the text read at once.
  await assert.rejects(readZipFile(write("total.zip", oneEntryZip("a.bin", data)), { ...lazyOnly, totalBytes: 1000 }), /Größenlimit/);
  await assert.rejects(readZipFile(write("text.zip", oneEntryZip("a.md", data)), { maxEntries: 10, eager: () => true, textBytes: 1000 }), /Größenlimit/);
  // The number of entries.
  const many = await writeZip(new Map(Array.from({ length: 12 }, (_, i): [string, Buffer] => [`n${i}.md`, Buffer.from("x")])));
  await assert.rejects(readZipFile(write("many.zip", many), lazyOnly), /doppelte oder verschlüsselte/);
});

test("a Notion export on disk whose part ZIP is larger than 100 MB and the largest upload", async () => {
  // Notion splits a large export into part ZIPs of many GB; each part may
  // be as large as the import allows, not only an attachment's limit.
  const { importZip } = await import("../modules/import-export/zip-import");
  const count = 26,
    each = 4 * 1024 * 1024;
  const block = randomBytes(each);
  const part = new ZipFile();
  const partPath = join(zips, "Export-abc-Part-1.zip");
  const partWritten = pipeline(part.outputStream, createWriteStream(partPath));
  let index = "# Anhänge\n\n";
  for (let i = 0; i < count; i++) {
    index += `[Datei ${i}](Anh%C3%A4nge%20${"a".repeat(32)}/datei${i}.bin)\n`;
    part.addBuffer(block, `Anhänge ${"a".repeat(32)}/datei${i}.bin`, { compress: false });
  }
  part.addBuffer(Buffer.from(index), `Anhänge ${"a".repeat(32)}.md`);
  part.end();
  await partWritten;
  assert.ok(statSync(partPath).size > ARCHIVE_LIMIT, "the part is larger than 100 MB");
  const outer = new ZipFile();
  const path = join(zips, "Notion-Export.zip");
  const written = pipeline(outer.outputStream, createWriteStream(path));
  outer.addFile(partPath, "Export-abc-Part-1.zip", { compress: false });
  outer.end();
  await written;
  // The same ZIP as an attachment beside a page is no part: its old limit.
  const attachment = new ZipFile();
  const attachmentPath = join(zips, "Export mit Anhang.zip");
  const attachmentWritten = pipeline(attachment.outputStream, createWriteStream(attachmentPath));
  attachment.addBuffer(Buffer.from("# Seite\n\n[Archiv](archiv.zip)\n"), "Seite.md");
  attachment.addFile(partPath, "archiv.zip", { compress: false });
  attachment.end();
  await attachmentWritten;
  try {
    const result = await importZip(owner, wid, space, { path });
    assert.equal(result.files, count);
    await assert.rejects(importZip(owner, wid, space, { path: attachmentPath }), (e: Error & { status?: number }) => e.status === 413);
  } finally {
    rmSync(attachmentPath, { force: true });
    for (const f of await all<{ id: string }>("SELECT f.id FROM files f JOIN pages p ON p.id=f.page_id WHERE p.workspace_id=? AND f.name LIKE 'datei%.bin'", wid))
      rmSync(join(uploadsDir(), f.id), { force: true });
    rmSync(path, { force: true });
    rmSync(partPath, { force: true });
  }
});

test("Notion's current export: folders named by title alone, spread over part ZIPs", async () => {
  // Notion names a page "Title <id>.md" (a database "Title <id>.csv") and
  // the folder of its subpages, records and files "Title/", without the
  // id; two of one title in a folder are told apart by "Title abcd-wxyz"
  // (the id's first and last four digits). A page and its folder may land
  // in different part ZIPs. Links keep "#", "(" and ")" of a name as they are.
  const { importZip } = await import("../modules/import-export/zip-import");
  const { rows } = await import("../modules/api/api");
  const png = Buffer.from("89504e470d0a1a0a0000000d494844520000000100000001080600000049d8d0a0000000d49444154789c63600002000001e221bc330000000049454e44ae426082", "hex");
  const hex = (n: number) => String(n).repeat(32).slice(0, 32);
  const twinA = `aaaa${"0".repeat(24)}bbbb`,
    twinB = `1234${"0".repeat(24)}5678`;
  const top = "Private & Shared";
  const wiki = `${top}/社内Wiki`;
  const part1 = await writeZip(
    new Map<string, Buffer>(
      Object.entries({
        [`${top}/社内Wiki ${hex(1)}.md`]: `# 社内Wiki\n\n[案件](%E7%A4%BE%E5%86%85Wiki/%E6%A1%88%E4%BB%B6%E3%83%9E%E3%82%B9%E3%82%BF%20${hex(2)}.csv)\n`,
        [`${wiki}/案件マスタ ${hex(2)}.csv`]: "名前,事業部\nアンリアル,Tent事業部\n",
        [`${wiki}/案件マスタ/アンリアル ${hex(4)}.md`]: "# アンリアル\n\n事業部: Tent事業部\n\n案件の**メモ**",
        [`${wiki}/事業部 ${hex(5)}_all.csv`]: "名前\nTent事業部\n",
        [`${wiki}/Untitled ${twinA}.md`]: "# Untitled\n\nA",
        [`${wiki}/Untitled 1234-5678/子B ${hex(8)}.md`]: "# 子B\n\nB",
        [`${wiki}/重複 ${"e".repeat(32)}.md`]: "# 重複\n",
        [`${wiki}/重複 ${"f".repeat(32)}.md`]: "# 重複\n",
        [`${wiki}/重複/孫 ${"98".repeat(16)}.md`]: "# 孫\n",
        [`${wiki}/勉強会 #14 Meetup ${hex(9)}.md`]: "# 勉強会 #14 Meetup\n\n![](%E5%8B%89%E5%BC%B7%E4%BC%9A%20#14%20Meetup/cover.png)\n",
        [`${wiki}/画面（外部ID連携時) ${hex(3)}.md`]: "# 画面（外部ID連携時)\n\n![](%E7%94%BB%E9%9D%A2%EF%BC%88%E5%A4%96%E9%83%A8ID%E9%80%A3%E6%90%BA%E6%99%82)/Untitled.png)\n",
        [`${wiki}/画面（外部ID連携時)/Untitled.png`]: png,
        [`General/${"5954".repeat(8)}/Handbook ${hex(6)}.md`]: "# Handbook\n",
      }).map(([name, data]) => [name, Buffer.isBuffer(data) ? data : Buffer.from(data)]),
    ),
  );
  const part2 = await writeZip(
    new Map<string, Buffer>(
      Object.entries({
        [`${wiki}/案件マスタ ${hex(2)}_all.csv`]: `名前,事業部\nアンリアル,Tent事業部 (../%E4%BA%8B%E6%A5%AD%E9%83%A8/Tent%E4%BA%8B%E6%A5%AD%E9%83%A8%20${hex(7)}.md)\n`,
        [`${wiki}/案件マスタ/アンリアル/議事録 ${hex(0)}.md`]: "# 議事録\n",
        [`${wiki}/事業部 ${hex(5)}.csv`]: "名前\nTent事業部\n",
        [`${wiki}/事業部/Tent事業部 ${hex(7)}.md`]: "# Tent事業部\n",
        [`${wiki}/Untitled ${twinB}.md`]: "# Untitled\n\nB",
        [`${wiki}/Untitled/子A ${"ab".repeat(16)}.md`]: "# 子A\n\nA",
        [`${wiki}/勉強会 #14 Meetup/cover.png`]: png,
        [`General/${"5954".repeat(8)}/Handbook/手順 ${"cd".repeat(16)}.md`]: "# 手順\n",
      }).map(([name, data]) => [name, Buffer.isBuffer(data) ? data : Buffer.from(data)]),
    ),
  );
  const path = join(zips, "Notion-Teile.zip");
  writeFileSync(path, await writeZip(new Map([["ExportBlock-abc-Part-1.zip", part1], ["ExportBlock-abc-Part-2.zip", part2]])));
  try {
    const result = await importZip(owner, wid, space, { path });
    const pages = await all<{ id: string; title: string; parent_id: string | null; parent_row_id: string | null; kind: string }>(
      "SELECT id,title,parent_id,parent_row_id,kind FROM pages WHERE workspace_id=? AND deleted_at IS NULL",
      wid,
    );
    const page = (title: string) => {
      const found = pages.find((p) => p.title === title);
      assert.ok(found, `page ${title}`);
      return found;
    };
    const byId = new Map(pages.map((p) => [p.id, p]));
    const parentTitle = (title: string) => byId.get(page(title).parent_id || "")?.title ?? null;
    assert.equal(parentTitle("社内Wiki"), null);
    assert.equal(parentTitle("案件マスタ"), "社内Wiki");
    assert.equal(parentTitle("事業部"), "社内Wiki");
    assert.equal(parentTitle("Handbook"), null);
    assert.equal(parentTitle("手順"), "Handbook");
    assert.equal(parentTitle("勉強会 #14 Meetup"), "社内Wiki");
    // The twins: "Untitled 1234-5678/" is twinB's, so "Untitled/" is twinA's.
    const twins = pages.filter((p) => p.title === "Untitled");
    assert.equal(twins.length, 2);
    const childA = page("子A"),
      childB = page("子B");
    assert.notEqual(childA.parent_id, childB.parent_id);
    assert.ok(twins.some((t) => t.id === childA.parent_id) && twins.some((t) => t.id === childB.parent_id));
    // A folder that two pages of its title could own: below their parent.
    assert.equal(parentTitle("孫"), "社内Wiki");
    // Record pages in "案件マスタ/" are the database's records, the page
    // in "案件マスタ/アンリアル/" belongs to that record.
    assert.equal(pages.filter((p) => p.title === "アンリアル" || p.title === "Tent事業部").length, 0);
    const projects = page("案件マスタ"),
      divisions = page("事業部");
    assert.equal(projects.kind, "database");
    const [project] = await rows(projects.id);
    const [division] = await rows(divisions.id);
    assert.equal(project.cells.title, "アンリアル");
    assert.deepEqual(Object.values(project.cells).find(Array.isArray), [division.id]);
    const minutes = page("議事録");
    assert.equal(minutes.parent_row_id, project.id);
    // Files whose folder has "#", "(" or ")" in its name.
    assert.match(await pageHtml("勉強会 #14 Meetup"), /<img src="\/api\/files\//);
    assert.match(await pageHtml("画面（外部ID連携時)"), /<img src="\/api\/files\//);
    assert.equal(result.files, 2);
    // The report names that one page, and nothing else (#1719).
    assert.ok(result.report);
    assert.deepEqual([result.report.total, result.report.counts], [1, { other: 1 }]);
    assert.match(await pageHtml(byId.get(result.report.pageId)!.title), /「孫」の親ページを一意に特定できません/);
  } finally {
    rmSync(path, { force: true });
  }
});

// One ZIP of Notion's current export, imported into a workspace of its own.
async function notionImport(name: string, files: Record<string, string | Buffer>) {
  const { importZip } = await import("../modules/import-export/zip-import");
  const workspace = await createWorkspace(owner.id, name);
  const root = (await bootstrap(owner, workspace)).spaces[0].id;
  const path = join(zips, `${name}.zip`);
  writeFileSync(path, await writeZip(new Map(Object.entries(files).map(([file, data]): [string, Buffer] => [file, Buffer.isBuffer(data) ? data : Buffer.from(data)]))));
  try {
    const result = await importZip(owner, workspace, root, { path });
    const pages = await all<{ id: string; title: string; parent_id: string | null; kind: string }>(
      "SELECT id,title,parent_id,kind FROM pages WHERE workspace_id=? AND deleted_at IS NULL",
      workspace,
    );
    const page = (title: string) => {
      const found = pages.find((p) => p.title === title);
      assert.ok(found, `page ${title}`);
      return found;
    };
    const parentTitle = (title: string) => pages.find((p) => p.id === page(title).parent_id)?.title ?? null;
    const html = async (title: string) => (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", page(title).id))?.html ?? "";
    return { result, pages, page, parentTitle, html };
  } finally {
    rmSync(path, { force: true });
  }
}
const notionId = (n: number) => String(n).repeat(32).slice(0, 32);

test("Notion's current export: a page in a database's folder that no record names stays a page", async () => {
  const { rows } = await import("../modules/api/api");
  const { pages, page, parentTitle, html } = await notionImport("Notion-Inventar", {
    [`Inventory ${notionId(1)}.csv`]: "Name\nStock\n",
    [`Inventory/Stock ${notionId(2)}.md`]: "# Stock\n\nOn hand",
    "Inventory/Standalone.md": "# Standalone\n\nKeep me",
  });
  assert.equal(pages.filter((p) => p.title === "Stock").length, 0);
  const [stock] = await rows(page("Inventory").id);
  assert.match(stock.content || "", /On hand/);
  assert.equal(parentTitle("Standalone"), "Inventory");
  assert.match(await html("Standalone"), /Keep me/);
});

test("Notion's current export: a folder of attachments alone claims its page among twins", async () => {
  // A database and a page share the title "Tasks": the page's picture lies
  // in "Tasks bbbb-bbbb/", so "Tasks/" is the database's.
  const { rows } = await import("../modules/api/api");
  const twin = `bbbb${"0".repeat(24)}bbbb`;
  const png = Buffer.from("89504e470d0a1a0a0000000d494844520000000100000001080600000049d8d0a0000000d49444154789c63600002000001e221bc330000000049454e44ae426082", "hex");
  const { pages } = await notionImport("Notion-Tasks", {
    [`Tasks ${notionId(1)}.csv`]: "Name\nRow\n",
    [`Tasks ${twin}.md`]: "# Tasks\n\n![](Tasks%20bbbb-bbbb/pic.png)\n",
    "Tasks bbbb-bbbb/pic.png": png,
    [`Tasks/Row ${notionId(3)}.md`]: "# Row\n\nRow body",
  });
  assert.equal(pages.filter((p) => p.title === "Row").length, 0);
  const database = pages.find((p) => p.title === "Tasks" && p.kind === "database");
  assert.ok(database);
  const [row] = await rows(database.id);
  assert.match(row.content || "", /Row body/);
  const document = pages.find((p) => p.title === "Tasks" && p.kind === "document");
  assert.ok(document);
  assert.match((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", document.id))!.html, /<img src="\/api\/files\//);
});

test("Notion's current export: a title that ends like a short id keeps its folder", async () => {
  const { parentTitle } = await notionImport("Notion-Release", {
    [`Release abcd-1234 ${notionId(1)}.md`]: "# Release abcd-1234\n",
    [`Release abcd-1234/SuffixChild ${notionId(2)}.md`]: "# SuffixChild\n",
  });
  assert.equal(parentTitle("SuffixChild"), "Release abcd-1234");
});

test("Notion's current export: a link to a page's heading stays one", async () => {
  const { page, html } = await notionImport("Notion-Guide", {
    "Guide.md": "# Guide\n\n## Start\n\nHere",
    "Guide.md#Start": "not the heading",
    "Index.md": "# Index\n\n[Guide](Guide.md#Start)\n",
  });
  const index = await html("Index");
  assert.doesNotMatch(index, /\/api\/files\//);
  assert.match(index, new RegExp(`/#page=${page("Guide").id}`));
});

test("Notion's current export: code keeps a link's text as it is", async () => {
  const { html } = await notionImport("Notion-Code", {
    "a#b.txt": "a file",
    "Code.md": "# Code\n\n`[example](a#b.txt)`\n\n```\n[fenced](a#b.txt)\n```\n\n[real](a#b.txt)\n",
  });
  const code = await html("Code");
  assert.doesNotMatch(code, /a%23b\.txt/);
  assert.match(code, /\[example\]\(a#b\.txt\)/);
  assert.match(code, /\[fenced\]\(a#b\.txt\)/);
  assert.match(code, /<a\b[^>]* href="\/api\/files\//);
});

test("Notion's export: a page no row of the database takes stays a page, wherever its folder", async () => {
  // One row "Row": the page in the folder of the database's full name
  // takes it, the one in the folder of its title alone stays a page, and
  // so does a page there that no row names.
  const { rows } = await import("../modules/api/api");
  const { pages, page, parentTitle, html } = await notionImport("Notion-Both", {
    [`Inventory ${notionId(1)}.csv`]: "Name\nRow\n",
    [`Inventory ${notionId(1)}/Row ${notionId(2)}.md`]: "# Row\n\nExplicit body",
    [`Inventory/Row ${notionId(3)}.md`]: "# Row\n\nTitle-only body",
    [`Inventory ${notionId(1)}/Extra ${notionId(4)}.md`]: "# Extra\n\nExtra body",
  });
  const [row, ...more] = await rows(page("Inventory").id);
  assert.equal(more.length, 0);
  assert.match(row.content || "", /Explicit body/);
  assert.equal(pages.filter((p) => p.title === "Row").length, 1);
  assert.equal(parentTitle("Row"), "Inventory");
  assert.match(await html("Row"), /Title-only body/);
  assert.equal(parentTitle("Extra"), "Inventory");
  assert.match(await html("Extra"), /Extra body/);
});

test("Notion's export: a record page's title matches its row in either Unicode form", async () => {
  // The CSV has "Café" with a combining accent (NFD), the file name
  // composed (NFC; the ZIP's names are read as NFC either way).
  const { rows } = await import("../modules/api/api");
  const { pages, page } = await notionImport("Notion-Cafe", {
    [`Menu ${notionId(1)}.csv`]: "Name\nCafe\u0301\n",
    [`Menu/Caf\u00e9 ${notionId(2)}.md`]: "# Caf\u00e9\n\nCoffee body",
  });
  const [row] = await rows(page("Menu").id);
  assert.match(row.content || "", /Coffee body/);
  assert.equal(pages.filter((p) => p.title.normalize("NFC") === "Caf\u00e9").length, 0);
});

test("Notion's export: a record whose file name lost its title still finds its row", async () => {
  // Notion leaves out what a file name cannot hold: a record titled "|||"
  // becomes " <id>.md", beside the database's CSV instead of in its folder
  // (two databases there), and its heading keeps the title. A record without
  // a title is "Untitled <id>.md", its row's title empty.
  const { rows } = await import("../modules/api/api");
  const { pages, page } = await notionImport("Notion-Skills", {
    [`Members/People ${notionId(1)}_all.csv`]: "Name,Role\nAnn,Dev\n",
    [`Members/People/Ann ${notionId(2)}.md`]: "# Ann\n\nRole: Dev\n\nAnn body",
    [`Members/Skills ${notionId(3)}_all.csv`]: "Skip,Level\n|||,1\n|||,2\n,3\n",
    [`Members/ ${notionId(4)}.md`]: "# |||\n\nLevel: 1\n\nFirst skill",
    [`Members/ ${notionId(5)}.md`]: "# |||\n\nLevel: 2\n\nSecond skill",
    [`Members/Skills/Untitled ${notionId(6)}.md`]: "# Untitled\n\nLevel: 3\n\nUntitled skill",
  });
  assert.deepEqual(
    pages.filter((p) => ["", "|||", "Untitled", "Ohne Titel"].includes(p.title)).map((p) => p.title),
    [],
  );
  const skills = await rows(page("Skills").id);
  assert.deepEqual(
    skills.map((row) => (row.content || "").replace(/<[^>]+>/g, "").trim()),
    ["First skill", "Second skill", "Untitled skill"],
  );
  const [ann] = await rows(page("People").id);
  assert.match(ann.content || "", /Ann body/);
});

test("Notion's export: a page whose name holds no title takes its heading, else the reader's “Untitled”", async () => {
  const { withContentLocale } = await import("../modules/platform/content-locale");
  const { pages, parentTitle } = await withContentLocale("en", () =>
    notionImport("Notion-Nameless", {
      [`Notes ${notionId(1)}.md`]: "# Notes\n",
      [`Notes/ ${notionId(2)}.md`]: "# |||\n\nPiped",
      [`Notes/ ${notionId(3)}.md`]: "Nothing but text",
    }),
  );
  assert.equal(parentTitle("|||"), "Notes");
  assert.equal(parentTitle("Untitled"), "Notes");
  assert.equal(pages.filter((p) => p.title === "Ohne Titel").length, 0);
});

test("Notion's export: a database's data sources are named without Notion's ids", async () => {
  // Notion's databases of several data sources: "<DB> <id>_<source> <id>.csv",
  // records in "<DB>/<source>/". "New data source" is Notion's name for an
  // unnamed one; "Untitled <id>_<source>" a linked view of a source. Where
  // the database has its own CSV too, the source of its name is a copy.
  const { rows } = await import("../modules/api/api");
  const ledger = notionId(1),
    plans = notionId(2),
    tasks = notionId(3);
  const { pages, page, parentTitle } = await notionImport("Notion-Sources", {
    [`Team ${notionId(4)}.md`]: "# Team\n",
    [`Team/Ledger ${ledger}_Ledger ${notionId(5)}.csv`]: "Name\nRepo\n",
    [`Team/Ledger ${ledger}_Ledger ${notionId(5)}_all.csv`]: "Name\nRepo\n",
    [`Team/Ledger ${ledger}_New data source ${notionId(6)}_all.csv`]: "Name\n",
    [`Team/Ledger/Ledger/Repo ${notionId(7)}.md`]: "# Repo\n\nRepo body",
    [`Team/Untitled ${notionId(8)}_Ledger ${notionId(5)}.csv`]: "Name\nRepo\n",
    [`Team/Plans ${plans}_Q1 ${notionId(9)}.csv`]: "Name\nA\n",
    [`Team/Plans ${plans}_Q2 ${"a".repeat(32)}.csv`]: "Name\nB\n",
    [`Team/Tasks ${tasks}.csv`]: "Name\nT\n",
    [`Team/Tasks ${tasks}_Tasks ${"b".repeat(32)}_all.csv`]: "Name\nT\n",
    [`Team/Tasks/T ${"c".repeat(32)}.md`]: "# T\n\nTask body",
  });
  assert.deepEqual(pages.filter((p) => /[0-9a-f]{32}/.test(p.title)).map((p) => p.title), []);
  assert.deepEqual(
    pages
      .filter((p) => p.kind === "database")
      .map((p) => `${p.title} < ${parentTitle(p.title)}`)
      .sort(),
    ["Ledger < Team", "Ledger < Team", "Ledger < Team", "Plans – Q1 < Team", "Plans – Q2 < Team", "Tasks < Team"],
  );
  assert.equal(pages.filter((p) => p.title === "Repo" || p.title === "T").length, 0);
  const contents = (await Promise.all(pages.filter((p) => p.title === "Ledger").map((p) => rows(p.id)))).flat().map((row) => row.content || "");
  assert.equal(contents.filter((content) => /Repo body/.test(content)).length, 1);
  const [task] = await rows(page("Tasks").id);
  assert.match(task.content || "", /Task body/);
});

test("Notion's export: a data source named like its database is left out only as a copy of its CSV", async () => {
  const { rows } = await import("../modules/api/api");
  const tasks = notionId(3);
  const bodies = (list: { content?: string | null }[]) => list.map((row) => (row.content || "").replace(/<[^>]+>/g, "").trim());
  // Another value in the source's row: both databases stay.
  const differ = await notionImport("Notion-Source-Differs", {
    [`Team ${notionId(4)}.md`]: "# Team\n",
    [`Team/Tasks ${tasks}.csv`]: "Name,Note\nT,left\n",
    [`Team/Tasks ${tasks}_Tasks ${"b".repeat(32)}_all.csv`]: "Name,Note\nT,right\n",
  });
  const cells = (await Promise.all(differ.pages.filter((p) => p.title === "Tasks").map((p) => rows(p.id)))).flat().map((row) => JSON.stringify(row.cells));
  assert.equal(cells.filter((cell) => cell.includes('"right"')).length, 1, cells.join(" "));
  assert.equal(cells.filter((cell) => cell.includes('"left"')).length, 1, cells.join(" "));
  // The same CSV: one database, and the source's record folder is its.
  const same = await notionImport("Notion-Source-Copy", {
    [`Team ${notionId(4)}.md`]: "# Team\n",
    [`Team/Tasks ${tasks}.csv`]: "Name,Note\nT,left\n",
    [`Team/Tasks ${tasks}_Tasks ${"b".repeat(32)}_all.csv`]: "Name,Note\nT,left\n",
    [`Team/Tasks/Tasks/T ${"c".repeat(32)}.md`]: "# T\n\nNote: left\n\nTask body",
  });
  assert.deepEqual(same.pages.filter((p) => p.kind === "database").map((p) => p.title), ["Tasks"]);
  assert.equal(same.pages.filter((p) => p.title === "T").length, 0);
  assert.deepEqual(bodies(await rows(same.page("Tasks").id)), ["Task body"]);
});

test("a Markdown ZIP: a database's rows take pages by their file names, never by another page's heading", async () => {
  const { rows } = await import("../modules/api/api");
  const { pages, page } = await notionImport("Markdown-Records", {
    "Tasks.csv": "Name,Cost\nBudget,1\n,2\n",
    "Tasks/Notes.md": "# Budget\n\nNotes body",
    "Tasks/Budget.md": "# Budget\n\nBudget body",
    "Tasks/Untitled.md": "# Untitled\n\nLiteral untitled",
  });
  assert.deepEqual(
    (await rows(page("Tasks").id)).map((row) => (row.content || "").replace(/<[^>]+>/g, "").trim()),
    ["Budget body", ""],
  );
  assert.deepEqual(pages.filter((p) => p.title === "Notes" || p.title === "Untitled").map((p) => p.title).sort(), ["Notes", "Untitled"]);
});

test("Notion's export: records without a title in their names take their rows by heading and properties", async () => {
  const { rows } = await import("../modules/api/api");
  const { pages, page } = await notionImport("Notion-Nameless-Rows", {
    // A heading before an empty row title.
    [`A/Skills ${notionId(1)}_all.csv`]: "Skill,Level\n,1\n|||,2\n",
    [`A/ ${notionId(2)}.md`]: "# |||\n\nLevel: 2\n\nPiped body",
    // Two of one title: their properties tell them apart, whatever the ZIP's order.
    [`B/Grades ${notionId(3)}_all.csv`]: "Skill,Level,Note\n|||,3,\n|||,4,two\n",
    [`B/ ${notionId(4)}.md`]: "# |||\n\nLevel: 4\nNote: two\n\nFour",
    [`B/ ${notionId(5)}.md`]: "# |||\n\nLevel: 3\n\nThree",
    // Without properties to tell them apart: both stay pages.
    [`C/Ranks ${notionId(6)}_all.csv`]: "Skill,Level\n|||,5\n|||,6\n",
    [`C/ ${notionId(7)}.md`]: "# |||\n\nFirst rank",
    [`C/ ${notionId(8)}.md`]: "# |||\n\nSecond rank",
    // A value of several lines.
    [`D/Notes ${notionId(9)}_all.csv`]: 'Skill,Comment\n|||,"one\ntwo"\n|||,one\n',
    [`D/ ${"a".repeat(32)}.md`]: "# |||\n\nComment: one\ntwo\n\nTwo lines",
    [`D/ ${"b".repeat(32)}.md`]: "# |||\n\nComment: one\n\nOne line",
  });
  const bodies = async (title: string) => (await rows(page(title).id)).map((row) => (row.content || "").replace(/<[^>]+>/g, "").trim());
  assert.deepEqual(await bodies("Skills"), ["", "Piped body"]);
  assert.deepEqual(await bodies("Grades"), ["Three", "Four"]);
  assert.deepEqual(await bodies("Ranks"), ["", ""]);
  assert.equal(pages.filter((p) => p.title === "|||").length, 2);
  const notes = await bodies("Notes");
  assert.match(notes[0], /Two lines$/);
  assert.equal(notes[1], "One line");
});

test("Notion's export: records of one title take their rows by properties, whatever the ZIP's order", async () => {
  const { rows } = await import("../modules/api/api");
  const { pages, page } = await notionImport("Notion-Same-Title", {
    [`Tasks ${notionId(1)}.csv`]: "Name,Tag\nWork,A\nWork,B\nPlan,C\nPlan,C\nDone,D\nDone,D\n",
    [`Tasks ${notionId(1)}/Work ${notionId(2)}.md`]: "# Work\n\nTag: B\n\nBody B",
    [`Tasks ${notionId(1)}/Work ${notionId(3)}.md`]: "# Work\n\nTag: A\n\nBody A",
    // Rows alike in every cell, as many as their pages: each takes one.
    [`Tasks ${notionId(1)}/Plan ${notionId(4)}.md`]: "# Plan\n\nTag: C\n\nPlan one",
    [`Tasks ${notionId(1)}/Plan ${notionId(5)}.md`]: "# Plan\n\nTag: C\n\nPlan two",
    // Fewer pages than rows alike: no row tells which is the page's.
    [`Tasks ${notionId(1)}/Done ${notionId(6)}.md`]: "# Done\n\nTag: D\n\nDone body",
  });
  assert.deepEqual(
    (await rows(page("Tasks").id)).map((row) => (row.content || "").replace(/<[^>]+>/g, "").trim()),
    ["Body A", "Body B", "Plan one", "Plan two", "", ""],
  );
  assert.deepEqual(pages.filter((p) => ["Work", "Plan", "Done"].includes(p.title)).map((p) => p.title), ["Done"]);
});

test("Notion's export: a nameless record that fits rows alike in every cell stays a page", async () => {
  const { rows } = await import("../modules/api/api");
  const { pages, page } = await notionImport("Notion-Nameless-Twins", {
    [`M/Skills ${notionId(1)}_all.csv`]: "Skill,Tag\n|||,A\n|||,A\n|||,B\n|||,B\n",
    [`M/ ${notionId(2)}.md`]: "# |||\n\nTag: A\n\nOnly body",
    [`M/ ${notionId(3)}.md`]: "# |||\n\nTag: B\n\nFirst B",
    [`M/ ${notionId(4)}.md`]: "# |||\n\nTag: B\n\nSecond B",
  });
  assert.deepEqual(
    (await rows(page("Skills").id)).map((row) => (row.content || "").replace(/<[^>]+>/g, "").trim()),
    ["", "", "First B", "Second B"],
  );
  assert.equal(pages.filter((p) => p.title === "|||").length, 1);
});

test("Notion's export: a nameless record takes the last row of a repeated title only when its properties fit", async () => {
  const { rows } = await import("../modules/api/api");
  const { pages, page } = await notionImport("Notion-Nameless-Last", {
    [`Tasks ${notionId(1)}.csv`]: "Name,Tag\nWork,A\nWork,B\nFix,\nFix,C\n",
    [`Tasks ${notionId(1)}/Work ${notionId(2)}.md`]: "# Work\n\nTag: B\n\nNamed B",
    [`Tasks ${notionId(1)}/ ${notionId(3)}.md`]: "# Work\n\nTag: B\n\nNameless B",
    [`Tasks ${notionId(1)}/Fix ${notionId(4)}.md`]: "# Fix\n\nTag: C\n\nNamed C",
    [`Tasks ${notionId(1)}/ ${notionId(5)}.md`]: "# Fix\n\nTag: C\n\nNameless C",
  });
  assert.deepEqual(
    (await rows(page("Tasks").id)).map((row) => (row.content || "").replace(/<[^>]+>/g, "").trim()),
    ["", "Named B", "", "Named C"],
  );
  assert.deepEqual(pages.filter((p) => ["Work", "Fix"].includes(p.title)).map((p) => p.title).sort(), ["Fix", "Work"]);
});

test("Notion's export: a record page without its database's CSV keeps its properties as page properties", async () => {
  const { pages, page, html } = await notionImport("Notion-Orphan-Record", {
    [`Handbook/Goals/jyoti_2025 ${notionId(1)}.md`]:
      "# jyoti_2025\n\nステータス: 7.振返り面談済\n記入者: jyoti (https://app.notion.com/p/jyoti-d05246a6fd77427891a76bdb2d71e393?pvs=21)\n最終更新日時: June 5, 2026 11:24 AM\n\nBody text",
    [`Handbook/Goals/Note ${notionId(2)}.md`]: "# Note\n\nHinweis: one line\n\nMore",
  });
  const values = await all<{ name: string; value: string }>(
    "SELECT d.name,v.value FROM page_property_values v JOIN page_property_defs d ON d.id=v.property_id WHERE v.page_id=? ORDER BY d.name",
    page("jyoti_2025").id,
  );
  assert.deepEqual(
    values.map((v) => [v.name, JSON.parse(v.value)]),
    [
      ["ステータス", "7.振返り面談済"],
      ["最終更新日時", "2026-06-05T11:24"],
      ["記入者", "jyoti (https://app.notion.com/p/jyoti-d05246a6fd77427891a76bdb2d71e393?pvs=21)"],
    ],
  );
  const body = await html("jyoti_2025");
  assert.match(body, /Body text/);
  assert.doesNotMatch(body, /ステータス/);
  // One "Name: value" line is a page's first paragraph, not properties.
  assert.match(await html("Note"), /Hinweis: one line/);
  assert.equal(pages.filter((p) => p.title === "jyoti_2025").length, 1);
});

test("Notion's export: property lines of a page without its database that no property keeps stay text", async () => {
  const { page, html } = await notionImport("Notion-Orphan-Kept", {
    [`Goals/Plan ${notionId(1)}.md`]:
      "# Plan\r\n\r\nStatus: Draft\r\nStatus: Approved\r\nstatus: Later\r\nOwner: \r\nStart: June 5, 2026 11:99 AM\r\nNote: June 5, 2026 was the deadline\r\nDue: June 5, 2026 → June 9, 2026\r\n\r\nBody",
    [`Goals/Talk ${notionId(2)}.md`]: "# Talk\n\nQuestion: Why?\nThe team discussed this.\nAnswer: Later\n\nMore",
  });
  const values = await all<{ name: string; value: string }>(
    "SELECT d.name,v.value FROM page_property_values v JOIN page_property_defs d ON d.id=v.property_id WHERE v.page_id=? ORDER BY d.name",
    page("Plan").id,
  );
  assert.deepEqual(
    values.map((v) => [v.name, JSON.parse(v.value)]),
    [
      ["Due", "June 5, 2026 → June 9, 2026"],
      ["Note", "June 5, 2026 was the deadline"],
      ["Start", "June 5, 2026 11:99 AM"],
      ["Status", "Draft"],
    ],
  );
  const plan = await html("Plan");
  assert.match(plan, /Status: Approved/);
  assert.match(plan, /Owner:/);
  assert.match(plan, /status: Later/);
  assert.doesNotMatch(plan, /Status: Draft/);
  // Prose between "Name: value" lines is no property block.
  const talk = await html("Talk");
  assert.match(talk, /Question: Why\?/);
  assert.match(talk, /Answer: Later/);
  assert.equal((await all("SELECT 1 FROM page_property_values WHERE page_id=?", page("Talk").id)).length, 0);
});

test("Notion's export: a record beside several databases goes to the one whose row it matches", async () => {
  const { rows } = await import("../modules/api/api");
  const { pages, page } = await notionImport("Notion-Beside", {
    [`M/One ${notionId(1)}_all.csv`]: "Name,Owner\n|||,Ann\n",
    [`M/Two ${notionId(2)}_all.csv`]: "Name,Team\n|||,Red\n",
    [`M/ ${notionId(3)}.md`]: "# |||\n\nTeam: Red\n\nTwo body",
  });
  assert.deepEqual((await rows(page("One").id)).map((row) => row.content || ""), [""]);
  assert.match((await rows(page("Two").id))[0].content || "", /Two body/);
  assert.equal(pages.filter((p) => p.title === "|||").length, 0);
});

test("Notion's export: a record whose file name is another row's title goes to the row of its heading", async () => {
  const { rows } = await import("../modules/api/api");
  const csv = "Name,Owner\nAB,Ann\nA|B,Ben\n";
  // Only "A|B" has a page; Notion leaves the "|" out of its file name.
  const alone = await notionImport("Notion-Heading-Alone", {
    [`Tasks ${notionId(1)}_all.csv`]: csv,
    [`Tasks/AB ${notionId(2)}.md`]: "# A|B\n\nOwner: Ben\n\nBody of the bar",
  });
  const text = async (pageId: string) => (await rows(pageId)).map((row) => (row.content || "").replace(/<[^>]+>/g, "").trim());
  assert.deepEqual(await text(alone.page("Tasks").id), ["", "Body of the bar"]);
  const both = await notionImport("Notion-Heading-Both", {
    [`Tasks ${notionId(1)}_all.csv`]: csv,
    [`Tasks/AB ${notionId(2)}.md`]: "# A|B\n\nOwner: Ben\n\nBody of the bar",
    [`Tasks/AB ${notionId(3)}.md`]: "# AB\n\nOwner: Ann\n\nPlain body",
  });
  assert.deepEqual(await text(both.page("Tasks").id), ["Plain body", "Body of the bar"]);
});

test("Notion's export: thousands of nameless records beside thousands of databases find their rows at once", async () => {
  const { recordRows } = await import("../modules/import-export/zip-import");
  const count = 5000;
  const tables = Array.from({ length: count }, (_, i) => ({ key: `M/T${i} ${notionId(1)}`, folder: "M", data: [["Name", `Id${i}`], ["|||", String(i)]] }));
  const titled = Array.from({ length: count }, (_, i) => ({ key: `M/U${i} ${notionId(2)}`, folder: "M", data: [["Name"], [`Title ${i}`]] }));
  const pages = Array.from({ length: count * 2 }, (_, i) => ({
    key: `M/ ${i.toString(16).padStart(32, "0")}`,
    folder: "M",
    name: "",
    notion: true,
    markdown: () => (i < count ? `# |||\n\nId${i}: ${i}\n\nbody` : `# Title ${i - count}\n\nbody`),
  }));
  const started = process.cpuUsage();
  const found = recordRows([...tables, ...titled], pages);
  const { user, system } = process.cpuUsage(started);
  for (let i = 0; i < count; i += 499) {
    assert.deepEqual(found.get(pages[i].key), { database: tables[i].key, row: 0 });
    assert.deepEqual(found.get(pages[count + i].key), { database: titled[i].key, row: 0 });
  }
  assert.equal(found.size, count * 2);
  assert.ok(user + system < 1_000_000, `used ${Math.round((user + system) / 1000)} ms of CPU`);
});

test("Notion's export: thousands of rows of one title find their records at once", async () => {
  const { recordRows } = await import("../modules/import-export/zip-import");
  const count = 40000;
  const table = (key: string, title: string) => ({ key, folder: "A", data: [["Name", "Id"], ...Array.from({ length: count }, (_, i) => [title, String(i)])] });
  const skills = table(`A/Skills ${notionId(1)}`, "|||"),
    tasks = table(`A/Tasks ${notionId(2)}`, "Work");
  const pages = [
    { key: `A/ ${notionId(3)}`, folder: "A", name: "", notion: true, markdown: () => `# |||\n\nId: ${count - 1}\n\nbody` },
    { key: `A/Tasks/Work ${notionId(4)}`, database: tasks.key, folder: "A/Tasks", name: "Work", notion: true, markdown: () => `# Work\n\nId: ${count - 1}\n\nbody` },
  ];
  const started = process.cpuUsage();
  const found = recordRows([skills, tasks], pages);
  const { user, system } = process.cpuUsage(started);
  assert.deepEqual(found.get(pages[0].key), { database: skills.key, row: count - 1 });
  assert.deepEqual(found.get(pages[1].key), { database: tasks.key, row: count - 1 });
  assert.ok(user + system < 1_000_000, `used ${Math.round((user + system) / 1000)} ms of CPU`);
});

test("Notion's export: thousands of rows of one title and nameless records beside many databases", async () => {
  const { rows } = await import("../modules/api/api");
  const count = 5000,
    beside = 300;
  const hex = (n: number, at: number) => `${at}${n.toString(16).padStart(31, "0")}`;
  const files = Object.fromEntries([
    [`A/Skills ${notionId(1)}_all.csv`, `Skill,Id\n${Array.from({ length: count }, (_, i) => `|||,${i}\n`).join("")}`],
    [`A/ ${hex(0, 1)}.md`, `# |||\n\nId: ${count - 1}\n\nLast body`],
    ...Array.from({ length: beside }, (_, i): [string, string][] => [
      [`B/T${i} ${hex(i, 2)}_all.csv`, `Name,Key${i}\n|||,${i}\n`],
      [`B/ ${hex(i, 3)}.md`, `# |||\n\nKey${i}: ${i}\n\nBody ${i}`],
    ]).flat(),
  ]);
  const { pages, page } = await notionImport("Notion-Scale", files);
  const skills = await rows(page("Skills").id);
  assert.equal(skills.length, count);
  assert.deepEqual(skills.flatMap((row, i) => (row.content ? [i] : [])), [count - 1]);
  assert.match(skills[count - 1].content || "", /Last body/);
  assert.equal(pages.filter((p) => p.title === "|||").length, 0);
  for (let i = 0; i < beside; i += 37) assert.match((await rows(page(`T${i}`).id))[0].content || "", new RegExp(`Body ${i}\\b`));
});

test("Notion's export: a link of a scheme with a hyphen is no missing file", async () => {
  // A PDF opened in a browser extension: Notion keeps its address.
  const { result, html } = await notionImport("Notion-Extension", {
    [`Reading ${notionId(1)}.md`]: "# Reading\n\n[chrome-extension://abc/https://example.com/a.pdf](chrome-extension://abc/https://example.com/a.pdf)\n",
  });
  assert.equal(result.report?.total ?? 0, 0, JSON.stringify(result.report));
  assert.match(await html("Reading"), /chrome-extension:\/\/abc\/https:\/\/example\.com\/a\.pdf/);
});

test("Notion's export: indented code and a fence's closing line keep a link's text", async () => {
  const { html } = await notionImport("Notion-Indented", {
    "a#b.txt": "a file",
    "Code.md": "# Code\n\nIntro\n\n    [indented](a#b.txt)\n\n~~~\n~~~`\n[tilde](a#b.txt)\n~~~\n\n- item\n    - sub\n\n      [listed](a#b.txt)\n",
  });
  const code = await html("Code");
  assert.match(code, /\[indented\]\(a#b\.txt\)/);
  assert.match(code, /\[tilde\]\(a#b\.txt\)/);
  // A paragraph of a nested list item is no code: its link reaches the file.
  assert.match(code, /<a\b[^>]* href="\/api\/files\/[^"]*"[^>]*>listed<\/a>/);
  assert.equal(code.match(/a%23b\.txt/g), null);
});

test("Notion's export: an image whose path begins like a page keeps its path", async () => {
  const png = Buffer.from("89504e470d0a1a0a0000000d494844520000000100000001080600000049d8d0a0000000d49444154789c63600002000001e221bc330000000049454e44ae426082", "hex");
  const { html } = await notionImport("Notion-Image", {
    "Notes/Guide.md": "# Guide\n",
    "Notes/Guide#1/p.png": png,
    "Notes/Doc.md": "# Doc\n\n![x](Guide#1/p.png)\n",
  });
  assert.match(await html("Doc"), /<img src="\/api\/files\//);
});

test("Notion's export: a link's path is repaired where the Markdown parser reads a link", async () => {
  const png = Buffer.from("89504e470d0a1a0a0000000d494844520000000100000001080600000049d8d0a0000000d49444154789c63600002000001e221bc330000000049454e44ae426082", "hex");
  const { html } = await notionImport("Notion-Parser", {
    "Notes/Guide.md": "# Guide\n",
    "Notes/Guide#1/p.png": png,
    // "=" opens a paragraph here (no heading above it): the indented line continues it.
    "Notes/Equals.md": "=\n    ![p](Guide#1/p.png)\n",
    // Five spaces after the marker: indented code inside the list item.
    "Notes/Listed.md": "# Listed\n\n-     ![p](Guide#1/p.png)\n",
    // An escaped "[" is part of the image's text.
    "Notes/Escaped.md": "# Escaped\n\n![left \\[ edge](Guide#1/p.png)\n",
  });
  assert.match(await html("Equals"), /<img src="\/api\/files\//);
  const listed = await html("Listed");
  assert.match(listed, /!\[p\]\(Guide#1\/p\.png\)/);
  assert.doesNotMatch(listed, /%23/);
  assert.match(await html("Escaped"), /<img src="\/api\/files\/[^"]*" alt="left \[ edge"/);
});

test("Notion's current export: thousands of pages of one title find their folders at once", async () => {
  const { folderPages } = await import("../modules/import-export/zip-import");
  const count = 20000;
  const short = (i: number) => i.toString(16).padStart(4, "0");
  const keys = Array.from({ length: count }, (_, i) => `W/Untitled ${short(i)}${"0".repeat(24)}${short(i)}`);
  const children = Array.from({ length: count }, (_, i) => `W/Untitled ${short(i)}-${short(i)}/Child ${notionId(1)}`);
  // One more page of the title, with a folder of its title alone.
  const last = `W/Untitled ${"f".repeat(32)}`;
  const started = process.cpuUsage();
  const folders = folderPages([...keys, last, ...children, "W/Untitled/Child"], [...children, "W/Untitled/Child"].map((key) => `${key}.md`));
  const { user, system } = process.cpuUsage(started);
  for (let i = 0; i < count; i += 997) assert.equal(folders.own(`W/Untitled ${short(i)}-${short(i)}`), keys[i]);
  assert.equal(folders.own("W/Untitled"), last);
  assert.ok(user + system < 1_000_000, `used ${Math.round((user + system) / 1000)} ms of CPU`);
});

test("Notion's current export: a folder of a twin's title alone, one level deeper, finds the twin's page", async () => {
  // Notion names a twin's folder by its short id ("Untitled 1111-1111/"),
  // but a level deeper by its title alone ("Untitled/Team/").
  const { folderPages } = await import("../modules/import-export/zip-import");
  const team = `W/Untitled 1111-1111/Team ${notionId(3)}`;
  const keys = [`W/Untitled ${notionId(1)}`, `W/Untitled ${notionId(2)}`, team, `W/Untitled/Team/Flow ${notionId(4)}`, `W/Untitled/Team/Flow/Step ${notionId(5)}`];
  const folders = folderPages(keys, keys.map((key) => `${key}.md`));
  assert.equal(folders.page("W/Untitled/Team"), team);
  assert.equal(folders.page("W/Untitled/Team/Flow"), `W/Untitled/Team/Flow ${notionId(4)}`);
  // Both twins have a page of the title: the folder stays nobody's.
  const both = [...keys, `W/Untitled 2222-2222/Team ${notionId(6)}`];
  assert.equal(folderPages(both, both.map((key) => `${key}.md`)).own("W/Untitled/Team"), "W/Untitled/Team");
});

test("a name twice in a ZIP: the same content is read once, other content is refused", async () => {
  // Notion's large exports repeat some entries (up to 53 times), byte for byte.
  const twice = async (name: string, second: Buffer) => {
    const zip = new ZipFile();
    const path = join(zips, name);
    const written = pipeline(zip.outputStream, createWriteStream(path));
    zip.addBuffer(Buffer.from("# Seite\n"), "Seite.md");
    zip.addBuffer(Buffer.from("a,b\n1,2\n"), "Untitled.csv");
    zip.addBuffer(second, "Untitled.csv");
    zip.end();
    await written;
    return { path, bytes: readFileSync(path) };
  };
  const same = await twice("same.zip", Buffer.from("a,b\n1,2\n"));
  const fromDisk = await readZipFile(same.path, lazyOnly);
  assert.deepEqual([...fromDisk.keys()].sort(), ["Seite.md", "Untitled.csv"]);
  const { readZip } = await import("../modules/instance/read-zip");
  const inMemory = await readZip(same.bytes, { foreign: true });
  assert.equal(inMemory.get("Untitled.csv")?.toString(), "a,b\n1,2\n");
  const other = await twice("other.zip", Buffer.from("a,b\n3,4\n"));
  await assert.rejects(readZipFile(other.path, lazyOnly), /doppelte oder verschlüsselte/);
  await assert.rejects(readZip(other.bytes, { foreign: true }), /doppelte oder verschlüsselte/);
  rmSync(same.path, { force: true });
  rmSync(other.path, { force: true });
});

test("attachments streamed from disk may be as large as the largest upload, also above 1 GB", async () => {
  const { streamedFileLimit } = await import("../modules/instance/read-zip");
  const { saveInstanceSettings, instanceSettings } = await import("../modules/instance/instance-settings");
  const before = (await instanceSettings()).maxUploadMb;
  await saveInstanceSettings({ maxUploadMb: 2048 });
  try {
    assert.equal(await streamedFileLimit(), 2048 * 1024 * 1024);
  } finally {
    await saveInstanceSettings({ maxUploadMb: before });
  }
  // Beyond the in-memory limit (10 MB here) only for entries never read at once.
  const data = randomBytes(11 * 1024 * 1024);
  const path = write("streamed.zip", oneEntryZip("film.mov", data, { method: 0 }));
  await assert.rejects(readZipFile(path, lazyOnly), /Größenlimit/);
  const film = (await readZipFile(path, { ...lazyOnly, lazyEntryBytes: 20 * 1024 * 1024 })).get("film.mov");
  assert.equal(film && !Buffer.isBuffer(film) ? film.size : 0, data.length);
  const text = write("streamed-text.zip", oneEntryZip("film.md", data, { method: 0 }));
  await assert.rejects(readZipFile(text, { maxEntries: 10, eager: () => true, lazyEntryBytes: 20 * 1024 * 1024 }), /Größenlimit/);
  rmSync(path, { force: true });
  rmSync(text, { force: true });
});

test("a vault ZIP larger than 100 MB imports from disk with flat memory", async () => {
  // Everything on this thread, so the measurement sees it all.
  process.env.FLOWPLAN_WORKERS = "0";
  const count = 36,
    each = 4 * 1024 * 1024;
  const block = randomBytes(1024 * 1024);
  const pdf = (i: number) =>
    Readable.from(
      (function* () {
        const header = Buffer.from(`%PDF-1.4\n% ${i}\n`);
        for (let at = 0; at < each; at += block.length) yield at ? block : Buffer.concat([header, block.subarray(header.length)]);
      })(),
    );
  const zip = new ZipFile();
  const path = join(zips, "Großer Tresor.zip");
  const written = pipeline(zip.outputStream, createWriteStream(path));
  zip.addBuffer(Buffer.from("{}"), "Tresor/.obsidian/app.json");
  for (let i = 0; i < count; i++) {
    zip.addBuffer(Buffer.from(`# Notiz ${i}\n\nSiehe ![[Dokument ${i}.pdf]] und [[Notiz ${(i + 1) % count}]].\n`), `Tresor/Notizen/Notiz ${i}.md`);
    zip.addReadStream(pdf(i), `Tresor/Anhänge/Dokument ${i}.pdf`, { compress: false, size: each });
  }
  zip.end();
  await written;
  assert.ok(statSync(path).size > ARCHIVE_LIMIT, "larger than the in-memory limit");
  // What the import holds alive, not garbage the collector has yet to take
  // (tests/helpers/live-memory.ts): read without collecting, the figure
  // reached the limit on the PostgreSQL runners (97-99 MB, mostly 1 MB
  // chunks read and dropped), while an import that held the ZIP holds its
  // 144 MB live.
  const memory = liveMemory();
  let peak = 0;
  try {
    const preview = await importFromSource(owner, wid, space, { name: "Großer Tresor.zip", path }, { dryRun: true });
    assert.equal(preview.files, count);
    assert.equal(preview.bytes, count * each);
    const result = await importFromSource(owner, wid, space, { name: "Großer Tresor.zip", path });
    assert.equal(result.files, count);
  } finally {
    peak = memory.stop();
    delete process.env.FLOWPLAN_WORKERS;
  }
  const stored = await all<{ id: string; size: number; mime: string }>("SELECT f.id,f.size,f.mime FROM files f JOIN pages p ON p.id=f.page_id WHERE p.workspace_id=? AND f.name LIKE 'Dokument %.pdf'", wid);
  assert.equal(stored.length, count);
  assert.ok(stored.every((f) => f.size === each && f.mime === "application/pdf"));
  const expected = createHash("sha256");
  for await (const chunk of pdf(7)) {
    if (!Buffer.isBuffer(chunk)) throw new Error("Expected PDF bytes");
    expected.update(chunk);
  }
  const seven = (await one<{ id: string }>("SELECT f.id FROM files f JOIN pages p ON p.id=f.page_id WHERE p.workspace_id=? AND f.name='Dokument 7.pdf'", wid))!;
  assert.equal(createHash("sha256").update(readFileSync(join(uploadsDir(), seven.id))).digest("hex"), expected.digest("hex"));
  // The ZIP is 144 MB; what the import held at any time stays far below.
  assert.ok(peak < 96 * 1024 * 1024, `memory grew by ${Math.round(peak / 1024 / 1024)} MB`);
  console.log(`# vault ZIP: ${Math.round(statSync(path).size / 1024 / 1024)} MB imported, live memory grew by at most ${Math.round(peak / 1024 / 1024)} MB`);
  // The stored attachments are this test's: gone with its data folder.
  for (const f of stored) rmSync(join(uploadsDir(), f.id), { force: true });
  rmSync(path, { force: true });
});
