// Photos and films an import brings in lose the place they were taken at, as
// an upload does (lib/zip-file.ts writeImportedFile): a ZIP of pages, another
// tool's export, records, Flowplan's own archive.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
import type { ImportTree } from "../lib/importers/types";
import { film, PLACE, tiffFile } from "./helpers/located-media";
import { LATITUDE, tiff, webp } from "./helpers/located-photos";
const data = (process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-import-location-")));
const { all, one, run, id } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap } = await import("../lib/api");
const { writeZip, exportArchive, importArchive } = await import("../lib/archive");
const { importZip } = await import("../lib/zip-import");
const { writeImport } = await import("../lib/importers/write");
const { importMarkdownRecords, markdownEntries } = await import("../lib/markdown-records");
const { stripLocation } = await import("../lib/upload-safety");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Ana", "ana@example.test");
const ana = { id: uid, name: "Ana", email: "ana@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
const wid = await createWorkspace(uid, "Fotos");
const space = (await bootstrap(ana, wid)).spaces[0].id;

const exif = Buffer.concat([Buffer.from("Exif\0\0"), tiff()]);
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, exif.length + 2]), exif, Buffer.from([0xff, 0xda, 0, 2, 1, 2, 3, 0xff, 0xd9])]);
const files: [string, Buffer][] = [
  ["foto.jpg", jpeg],
  ["foto.webp", webp()],
  ["scan.tif", tiffFile().data],
  ["IMG_1.dng", tiffFile({ little: true }).data],
  ["film.mov", film()],
  ["film.mp4", film({ version: true })],
  ["notiz.txt", Buffer.from(`kein Foto ${PLACE}`)],
];
const expected = new Map(files.map(([name, bytes]) => [name, name.endsWith(".txt") ? bytes : stripLocation(bytes, "")]));
const located = (bytes: Buffer) => bytes.includes(LATITUDE) || bytes.includes(Buffer.from(LATITUDE).swap32()) || (bytes.includes(PLACE) && !bytes.includes("kein Foto"));
// The files stored since `known`, each as it should be.
async function stored(known: Set<string>, count = files.length) {
  const rows = (await all<{ id: string; name: string; size: number }>("SELECT id,name,size FROM files")).filter((f) => !known.has(f.id));
  assert.equal(rows.length, count);
  for (const row of rows) {
    const bytes = readFileSync(join(data, "uploads", row.id));
    assert.ok(!located(bytes), row.name);
    assert.ok(bytes.equals(expected.get(row.name)!), row.name);
    assert.equal(row.size, bytes.length, row.name);
  }
}
const known = async () => new Set((await all<{ id: string }>("SELECT id FROM files")).map((f) => f.id));
const markdown = files.map(([name]) => (/\.(jpg|webp)$/.test(name) ? `![](${name})` : `[${name}](${name})`)).join("\n\n");

test("the samples hold a position", () => {
  for (const [name, bytes] of files) if (!name.endsWith(".txt")) assert.ok(located(bytes), name);
});

test("a ZIP with Markdown, in memory and from disk", async () => {
  const zip = await writeZip([["Reise.md", Buffer.from(markdown)], ...files] as never);
  let before = await known();
  await importZip(ana, wid, space, zip as never);
  await stored(before);
  const path = join(data, "reise.zip");
  writeFileSync(path, zip);
  before = await known();
  await importZip(ana, wid, space, { path } as never);
  await stored(before);
});

test("another tool's export (Notion, Obsidian …)", async () => {
  const before = await known();
  const tree: ImportTree = {
    source: "notion",
    title: "Notion",
    warnings: [],
    files: new Map(files.map(([key, bytes]) => [key, { key, name: key, mime: "", data: bytes }])),
    pages: [{ key: "a", title: "Reise", html: files.map(([name]) => `<p><a href="fp-import://file/${name}">${name}</a></p>`).join(""), kind: "document" } as ImportTree["pages"][number]],
  };
  await writeImport(ana, wid, space, tree);
  await stored(before);
});

test("records from Markdown files", async () => {
  const { id: page } = (await command(ana, { action: "page.create", workspaceId: wid, spaceId: space, title: "Fotos", kind: "database" })) as { id: string };
  const before = await known();
  const zip = await writeZip([["Reise.md", Buffer.from(markdown)], ...files] as never);
  await importMarkdownRecords(ana, page, await markdownEntries("records.zip", zip));
  await stored(before);
});

test("Flowplan's own archive with files of before", async () => {
  // Stored without looking, as imports did.
  const page = (await one<{ page_id: string }>("SELECT page_id FROM files LIMIT 1"))!.page_id;
  await run("DELETE FROM files");
  for (const [name, bytes] of files) {
    const fid = id();
    writeFileSync(join(data, "uploads", fid), bytes);
    await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fid, page, name, name.endsWith(".jpg") ? "image/jpeg" : "application/octet-stream", bytes.length, uid);
  }
  const archive = await exportArchive(ana, wid);
  const before = await known();
  const other = await createWorkspace(uid, "Ziel");
  await importArchive(ana, other, archive as Buffer);
  await stored(before);
});
