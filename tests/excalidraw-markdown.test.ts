// Drawings of the Obsidian Excalidraw plugin (*.excalidraw.md) as
// whiteboards (#935): the LZ-String decompressor and its limits, the
// detection, the plugin's Markdown, and vault and ZIP imports with a plain
// and a compressed drawing, a note linking to them and a broken one.
// Fixtures are built at runtime (tests/helpers/lz-string.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { lzCompressToBase64 } from "./helpers/lz-string";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-excalidraw-md-"));
const { all, one, run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { requirePage } = await import("../modules/workspaces/permissions");
const { bootstrap } = await import("../modules/api/api");
const { writeZip } = await import("../modules/import-export/archive");
const { importFromSource } = await import("../modules/import-export/importers");
const { importZip } = await import("../modules/import-export/zip-import");
const { parseObsidian } = await import("../modules/import-export/importers/obsidian");
const { whiteboardSnapshotItems } = await import("../modules/whiteboards/whiteboard");
const { BoardImportError } = await import("../modules/whiteboards/whiteboard-import");
const { lzDecompressFromBase64, isExcalidrawMarkdown, readExcalidrawMarkdown, drawingTitle } = await import("../modules/import-export/excalidraw-markdown");
const { enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected: content outside of a request in German, not in the default language.
enterContentLocale("de");

// A 1×1 PNG.
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
const FILE_ID = "6f2b0c8e9a1d4b3c5e7f9a0b1c2d3e4f5a6b7c8d";
const scene = (label: string) =>
  JSON.stringify({
    type: "excalidraw",
    version: 2,
    source: "https://github.com/zsviczian/obsidian-excalidraw-plugin",
    elements: [
      { id: "r1", type: "rectangle", x: 0, y: 0, width: 200, height: 100, strokeColor: "#1e1e1e", backgroundColor: "transparent" },
      { id: "t1", type: "text", x: 10, y: 10, width: 100, height: 20, text: label, originalText: label, fontSize: 20 },
      { id: "i1", type: "image", x: 300, y: 0, width: 50, height: 50, fileId: FILE_ID },
    ],
    appState: { viewBackgroundColor: "#ffffff" },
    files: {},
  });
// A drawing as the plugin saves it; the compressed scene wrapped like the
// plugin wraps it.
const drawing = (json: string, compressed: boolean, embedded = `${FILE_ID}: [[pic.png]]`) =>
  [
    "---",
    "",
    "excalidraw-plugin: parsed",
    "tags: [excalidraw]",
    "",
    "---",
    "==⚠  Switch to EXCALIDRAW VIEW in the MORE OPTIONS menu of this document. ⚠==",
    "",
    "",
    "# Excalidraw Data",
    "",
    "## Text Elements",
    "Hello ^t1",
    "",
    "## Embedded Files",
    embedded,
    "",
    "%%",
    "## Drawing",
    compressed ? "```compressed-json" : "```json",
    compressed ? lzCompressToBase64(json).replace(/(.{256})/g, "$1\n\n") : json,
    "```",
    "%%",
  ].join("\n");

test("LZ-String: round trips of compressToBase64 output, wrapped or not", () => {
  // "a" as lz-string 1.5 writes it: 2 bits "8-bit char", 8 bits, the end marker.
  assert.equal(lzCompressToBase64("a"), "IZA=");
  assert.equal(lzDecompressFromBase64("IZA="), "a");
  const samples = ["Hello, world", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "äöü ß 漢字 😀 ".repeat(40), scene("Plan"), JSON.stringify({ list: Array.from({ length: 2000 }, (_, i) => ({ i, s: "x".repeat(i % 40) })) })];
  let seed = 7;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  for (let n = 0; n < 30; n++) samples.push(Array.from({ length: 1 + Math.floor(random() * 2000) }, () => String.fromCharCode(random() < 0.9 ? 32 + Math.floor(random() * 30) : Math.floor(random() * 0xffff))).join(""));
  for (const text of samples) {
    const packed = lzCompressToBase64(text);
    assert.equal(lzDecompressFromBase64(packed), text);
    assert.equal(lzDecompressFromBase64(packed.replace(/(.{64})/g, "$1\n\n")), text, "line wrapping is ignored");
  }
});

test("LZ-String: malformed input and the size limit fail with a BoardImportError", () => {
  const packed = lzCompressToBase64(scene("Plan"));
  for (const bad of ["", "   ", "IZA*", "not base64!", packed.slice(0, Math.floor(packed.length / 2)), "////////////"]) {
    assert.throws(() => lzDecompressFromBase64(bad), BoardImportError, JSON.stringify(bad.slice(0, 20)));
  }
  // A small input that unpacks to a lot (zip-bomb style) stops at the limit.
  const bomb = lzCompressToBase64("x".repeat(200_000));
  assert.ok(bomb.length < 2000);
  assert.throws(() => lzDecompressFromBase64(bomb, 100_000), /entpackte Zeichnung ist zu groß/);
  assert.equal(lzDecompressFromBase64(bomb, 200_000).length, 200_000);
});

test("detection: by name or by the plugin's front matter key", () => {
  assert.equal(isExcalidrawMarkdown("Plan.excalidraw.md", ""), true);
  assert.equal(isExcalidrawMarkdown("Folder/PLAN.Excalidraw.MD", "# x"), true);
  assert.equal(isExcalidrawMarkdown("Drawing 2024.md", "---\nexcalidraw-plugin: parsed\n---\n"), true);
  assert.equal(isExcalidrawMarkdown("Drawing.md", "﻿---\r\ntags: [a]\r\nexcalidraw-plugin: raw\r\n---\r\ntext"), true);
  assert.equal(isExcalidrawMarkdown("Note.md", "---\ntags: [a]\n---\nexcalidraw-plugin: parsed\n"), false, "only in the front matter");
  assert.equal(isExcalidrawMarkdown("Note.md", "# Note\n\nexcalidraw-plugin: parsed"), false);
  assert.equal(isExcalidrawMarkdown("Plan.excalidraw", "---\nexcalidraw-plugin: parsed\n---\n"), false, "plain .excalidraw files are the other importer's");
  assert.equal(drawingTitle("Plan.excalidraw.md"), "Plan");
  assert.equal(drawingTitle("Drawing 2024.md"), "Drawing 2024");
});

test("the plugin's Markdown: plain and compressed scenes, embedded files, broken blocks", () => {
  const plain = readExcalidrawMarkdown(drawing(scene("A"), false, `${FILE_ID}: [[assets/pic.png|100]]\nabc123: https://example.org/x.png\nf00: $$x^2$$\n`));
  assert.equal(JSON.parse(plain.scene).elements.length, 3);
  assert.deepEqual(
    plain.files.map((f) => [f.id, f.target]),
    [
      [FILE_ID, "assets/pic.png"],
      ["abc123", null],
      ["f00", null],
    ],
  );
  assert.equal(readExcalidrawMarkdown(drawing(scene("B"), true)).scene, scene("B"));
  // Older files: "# Drawing" and the block closed by ```%%.
  assert.equal(readExcalidrawMarkdown(`---\nexcalidraw-plugin: parsed\n---\n%%\n# Drawing\n\`\`\`json\n${scene("C")}\n\`\`\`%%`).scene, scene("C"));
  assert.throws(() => readExcalidrawMarkdown("---\nexcalidraw-plugin: parsed\n---\n# Text Elements\nHi\n"), /keine Zeichnung/);
  assert.throws(() => readExcalidrawMarkdown("## Drawing\n```compressed-json\nN4Ig"), /nicht abgeschlossen/);
  assert.throws(() => readExcalidrawMarkdown("## Drawing\n```compressed-json\nN4Ig!!\n```"), /beschädigt/);
});

const vault = (files: Record<string, string | Buffer>) => new Map(Object.entries(files).map(([k, v]) => [k, Buffer.isBuffer(v) ? v : Buffer.from(v)]));
const files = () =>
  vault({
    ".obsidian/app.json": "{}",
    "Start.md": "# Start\n\nSee [[Plan.excalidraw]], [[Sketches/Sketch.excalidraw.md|the sketch]] and [[Broken.excalidraw]].\n\n![[Plan.excalidraw]]\n",
    "Plan.excalidraw.md": drawing(scene("Plan"), false),
    "Sketches/Sketch.excalidraw.md": drawing(scene("Sketch"), true, `${FILE_ID}: [[gone.png]]`),
    "Broken.excalidraw.md": "---\nexcalidraw-plugin: parsed\n---\n# Excalidraw Data\n\n%%\n## Drawing\n```compressed-json\nN4Ig%%%%\n```\n%%\n",
    "Attachments/pic.png": png,
  });

test("Obsidian: drawings become whiteboards with their pictures; links lead to them; a broken one stays a page", () => {
  const tree = parseObsidian(files(), "Vault", { embeds: true });
  const plan = tree.pages.find((p) => p.key === "Plan.excalidraw.md")!;
  assert.equal(plan.kind, "whiteboard");
  assert.equal(plan.title, "Plan");
  assert.equal(plan.board!.images.length, 1, "the embedded picture of the vault");
  assert.ok(plan.board!.items.some((i) => i.type === "image" && i.src === "import:img1"));
  assert.ok(plan.board!.items.some((i) => i.text === "Plan"));
  const sketch = tree.pages.find((p) => p.key === "Sketches/Sketch.excalidraw.md")!;
  assert.equal(sketch.kind, "whiteboard", "the compressed drawing");
  assert.equal(sketch.title, "Sketch");
  assert.equal(sketch.parent, "folder:Sketches");
  assert.equal(sketch.board!.images.length, 0);
  const broken = tree.pages.find((p) => p.key === "Broken.excalidraw.md")!;
  assert.notEqual(broken.kind, "whiteboard", "a drawing that cannot be read stays a page");
  const start = tree.pages.find((p) => p.key === "Start.md")!;
  assert.match(start.html, /<a href="fp-import:\/\/page\/Plan\.excalidraw\.md">Plan<\/a>/);
  assert.match(start.html, /<a href="fp-import:\/\/page\/Sketches%2FSketch\.excalidraw\.md">the sketch<\/a>/);
  assert.match(start.html, /fp-import:\/\/page\/Broken\.excalidraw\.md/);
  assert.doesNotMatch(start.html, /data-page-embed|Excalidraw Data/, "an embedded drawing stays a link, its text is not inserted");
  const details = tree.report!.entries.map((e) => `${e.kind} ${e.page} ${e.detail}`);
  assert.ok(details.some((d) => d.startsWith("other Broken.excalidraw.md Zeichnung nicht lesbar, als Seite übernommen: Die komprimierte Zeichnung ist beschädigt.")), details.join("\n"));
  assert.ok(details.some((d) => d.startsWith("file Sketches/Sketch.excalidraw.md Bild „gone.png“ der Zeichnung nicht gefunden")), details.join("\n"));
  assert.ok(details.some((d) => d.startsWith("block Sketches/Sketch.excalidraw.md 1 Elemente der Zeichnung als Notiz")), details.join("\n"));
  assert.ok(!details.some((d) => / Plan\.excalidraw\.md /.test(d)), "nothing to report about the readable drawing");
});

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
type PageRow = { id: string; title: string; kind: string };
const check = async (owner: Identity, wid: string, label: string) => {
  const pages = await all<PageRow>("SELECT id,title,kind FROM pages WHERE workspace_id=? AND deleted_at IS NULL", wid);
  const plan = pages.find((p) => p.title === "Plan")!;
  const sketch = pages.find((p) => p.title === "Sketch")!;
  assert.equal(plan?.kind, "whiteboard", `${label}: the plain drawing is a whiteboard`);
  assert.equal(sketch?.kind, "whiteboard", `${label}: the compressed drawing is a whiteboard`);
  const items = await whiteboardSnapshotItems(await requirePage(owner, plan.id));
  assert.ok(items.some((i) => i.type === "image" && (i.src || "").startsWith("/api/files/")), `${label}: the picture is stored`);
  assert.ok(items.some((i) => i.text === "Plan"), `${label}: the text came along`);
  const broken = pages.find((p) => p.title.startsWith("Broken"))!;
  assert.equal(broken?.kind, "document", `${label}: the broken drawing stays a page`);
  const html = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pages.find((p) => p.title === "Start")!.id))!.html;
  assert.match(html, new RegExp(`#page=${plan.id}`), `${label}: the link leads to the whiteboard`);
  assert.match(html, new RegExp(`#page=${sketch.id}`), `${label}: the link leads to the whiteboard`);
  const report = pages.find((p) => p.title.startsWith("Importbericht"))!;
  const reportHtml = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", report.id))!.html;
  assert.match(reportHtml, /Zeichnung nicht lesbar, als Seite übernommen/, `${label}: the broken drawing is reported`);
  assert.match(reportHtml, /gone\.png/, `${label}: the missing picture is reported`);
};

test("a zipped Obsidian vault with drawings imports them as whiteboards", async () => {
  const owner = await account("excalidraw-vault");
  const wid = await createWorkspace(owner.id, "Drawings");
  const space = (await bootstrap(owner, wid)).spaces[0].id;
  const bytes = await writeZip(files());
  await importFromSource(owner, wid, space, { name: "Vault.zip", bytes }, { source: "obsidian" });
  await check(owner, wid, "Obsidian");
});

test("the ZIP/Markdown import recognises the plugin's drawings too", async () => {
  const owner = await account("excalidraw-zip");
  const wid = await createWorkspace(owner.id, "Drawings ZIP");
  const space = (await bootstrap(owner, wid)).spaces[0].id;
  const entries = files();
  entries.delete(".obsidian/app.json");
  entries.set("Start.md", Buffer.from("# Start\n\nSee [Plan](Plan.excalidraw) and [Sketch](Sketches/Sketch.excalidraw.md).\n"));
  await importZip(owner, wid, space, await writeZip(entries));
  await check(owner, wid, "ZIP");
});
