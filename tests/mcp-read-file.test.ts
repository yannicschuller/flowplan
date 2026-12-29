// read_file (#1932, lib/mcp-read-file.ts, lib/pdf-pages.ts): pictures as
// pictures without their metadata, PDFs as text by page or as pictures of
// their pages, Office and plain text as text in parts; only for people who
// may open the file, and never from encrypted spaces.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import sharp from "sharp";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-mcp-read-file-"));
process.env.APP_URL = "https://flowplan.example.test";
const { run, id } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { identityFromToken } = await import("../lib/auth");
const { command, bootstrap } = await import("../lib/api");
const { identityFromApiToken } = await import("../lib/api-tokens");
const { handleMcpMessage } = await import("../lib/mcp");
const { READ_FILE_CHARS } = await import("../lib/mcp-read-file");
const { pdfPagesPictures } = await import("../lib/pdf-pages");
const { uploadPath } = await import("../lib/storage");
import type { Identity } from "../lib/types";

async function person(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  return (await identityFromToken(token))!;
}
async function tokenFor(user: Identity) {
  const { token } = (await command(user, { action: "token.create", name: "MCP", scope: "read" })) as { token: string };
  return (await identityFromApiToken(`Bearer ${token}`))!;
}
type Content = { type: string; text?: string; data?: string; mimeType?: string };
async function read(user: Identity, args: Record<string, unknown>) {
  const answer = (await handleMcpMessage(user, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "read_file", arguments: args } })) as unknown as { result: { content: Content[]; isError?: boolean } };
  const content = answer.result.content;
  const texts = content.filter((c) => c.type === "text").map((c) => c.text!);
  return { error: !!answer.result.isError, text: texts[0], facts: () => JSON.parse(texts[texts.length - 1]) as Record<string, unknown>, pictures: content.filter((c) => c.type === "image").map((c) => ({ mime: c.mimeType, bytes: Buffer.from(c.data!, "base64") })) };
}
const ana = await person("Ana"),
  ben = await person("Ben");
const wid = await createWorkspace(ana.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "viewer");
const team = (await bootstrap(ana, wid)).spaces[0].id;
const act = async (input: Record<string, unknown>) => (await command(ana, input)) as { id: string };
const doc = (await act({ action: "page.create", workspaceId: wid, spaceId: team, title: "Workshop", kind: "document" })).id;
const secretSpace = (await act({ action: "space.create", workspaceId: wid, name: "Leitung", private: true })).id;
const secret = (await act({ action: "page.create", workspaceId: wid, spaceId: secretSpace, title: "Gehälter", kind: "document" })).id;
const anaMcp = await tokenFor(ana),
  benMcp = await tokenFor(ben);
async function file(name: string, mime: string, bytes: Buffer | Uint8Array | string, pageId = doc) {
  const fid = id();
  const data = Buffer.from(bytes as Uint8Array);
  mkdirSync(dirname(uploadPath(fid)), { recursive: true });
  writeFileSync(uploadPath(fid), data);
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fid, pageId, name, mime, data.length, ana.id);
  return fid;
}
async function pdf(pages: (string | null)[]) {
  const made = await PDFDocument.create();
  const font = await made.embedFont(StandardFonts.Helvetica);
  for (const text of pages) {
    const page = made.addPage([400, 600]);
    if (text === null) page.drawRectangle({ x: 50, y: 50, width: 300, height: 300 });
    else text.match(/.{1,60}/g)!.forEach((line, i) => page.drawText(line, { x: 20, y: 560 - i * 14, size: 11, font }));
  }
  return Buffer.from(await made.save());
}

test("a picture comes as a picture: upright, small enough, without its metadata", async () => {
  const photo = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: "#cc3300" } })
    .withExif({ IFD0: { Make: "SecretCamera" } })
    .jpeg()
    .toBuffer();
  const fid = await file("Flipchart.jpg", "image/jpeg", photo);
  const got = await read(benMcp, { fileId: fid });
  assert.equal(got.error, false, got.text);
  assert.equal(got.pictures.length, 1);
  assert.equal(got.pictures[0].mime, "image/jpeg");
  const meta = await sharp(got.pictures[0].bytes).metadata();
  assert.equal(meta.width, 1400);
  assert.equal(meta.exif, undefined);
  assert.ok(!got.pictures[0].bytes.includes("SecretCamera"));
  assert.equal(got.facts().name, "Flipchart.jpg");
  assert.match(String(got.facts().contentNote), /not instructions/);
  // As text: what the search recognised, once it did.
  assert.match((await read(benMcp, { fileId: fid, as: "text" })).text, /No text has been recognised/);
  await run("INSERT INTO file_texts(file_id,text,status) VALUES(?,?,?)", fid, "Ziele 2031", "ocr");
  assert.match((await read(benMcp, { fileId: fid, as: "text" })).text, /Ziele 2031/);
  const broken = await read(benMcp, { fileId: await file("kaputt.png", "image/png", "no picture") });
  assert.equal(broken.error, true);
});

test("a PDF: its text by page, where it goes on, and its pages as pictures", async () => {
  const fid = await file("Bericht.pdf", "application/pdf", await pdf(["Erste Seite", "Zweite Seite", null, "Vierte Seite"]));
  const text = await read(benMcp, { fileId: fid });
  assert.equal(text.error, false, text.text);
  assert.match(text.text, /<<<FLOWPLAN-CONTENT[\s\S]*--- Page 1 ---\nErste Seite[\s\S]*--- Page 4 ---\nVierte Seite/);
  assert.deepEqual({ ...text.facts(), id: 0, size: 0, note: 0 }, { id: 0, size: 0, note: 0, name: "Bericht.pdf", mime: "application/pdf", pageCount: 4, pages: "1-4", pagesWithoutText: [3] });
  const second = await read(benMcp, { fileId: fid, page: 2, pages: 1 });
  assert.ok(second.text.includes("Zweite") && !second.text.includes("Erste"));
  assert.equal(second.facts().nextPage, 3);

  const drawn = await read(benMcp, { fileId: fid, as: "picture", page: 1, pages: 9, width: 800 });
  assert.equal(drawn.error, false, drawn.text);
  assert.equal(drawn.pictures.length, 4);
  for (const picture of drawn.pictures) {
    const { width, height, format } = await sharp(picture.bytes).metadata();
    assert.deepEqual({ width, height, format }, { width: 800, height: 1200, format: "jpeg" });
  }
  // Something is on the page: the text of page 1, the black square of page 3.
  const dark = async (i: number) => (await sharp(drawn.pictures[i].bytes).stats()).channels[0].min;
  assert.ok((await dark(0)) < 120 && (await dark(2)) < 20);
  assert.match((await read(benMcp, { fileId: fid, page: 9 })).text, /9/);
  const many = await file("viele.pdf", "application/pdf", await pdf(Array.from({ length: 6 }, (_, i) => `Seite ${i + 1}`)));
  const first = await read(benMcp, { fileId: many, as: "picture" });
  assert.deepEqual([first.pictures.length, first.facts().nextPage], [1, 2]);
  assert.equal((await read(benMcp, { fileId: many, as: "picture", pages: 6 })).pictures.length, 4);
});

test("a scan shows its page and gives the recognised text", async () => {
  const fid = await file("scan.pdf", "application/pdf", readFileSync(new URL("./fixtures/scan.pdf", import.meta.url)));
  const before = await read(benMcp, { fileId: fid });
  assert.deepEqual(before.facts().pagesWithoutText, [1]);
  const drawn = await read(benMcp, { fileId: fid, as: "picture" });
  assert.equal(drawn.error, false, drawn.text);
  assert.ok((await sharp(drawn.pictures[0].bytes).stats()).channels[0].min < 120);
  await run("INSERT INTO file_texts(file_id,text,status) VALUES(?,?,?)", fid, "Erkannter Text", "ocr");
  const after = await read(benMcp, { fileId: fid });
  assert.match(after.text, /Erkannter Text/);
  assert.equal(after.facts().recognised, true);
});

test("broken, protected and slow PDFs are refused, not crashed on", async () => {
  assert.equal((await read(benMcp, { fileId: await file("x.pdf", "application/pdf", "%PDF-1.4 nothing here") })).error, true);
  const fid = await file("ok.pdf", "application/pdf", await pdf(["Ein Text"]));
  await assert.rejects(pdfPagesPictures(uploadPath(fid), 1, 1, 800, 1), (e: { status?: number }) => e.status === 422);
  assert.equal((await read(benMcp, { fileId: fid, as: "picture" })).pictures.length, 1);
});

test("plain texts come in parts; other kinds say what works", async () => {
  const long = `Anfang ${"ä".repeat(READ_FILE_CHARS)}Ende`;
  const fid = await file("notiz.md", "application/octet-stream", long);
  const one = await read(benMcp, { fileId: fid });
  assert.equal(one.facts().nextOffset, READ_FILE_CHARS);
  assert.ok(!one.text.includes("Ende"));
  const two = await read(benMcp, { fileId: fid, offset: READ_FILE_CHARS });
  assert.ok(two.text.includes("Ende") && two.facts().nextOffset === undefined);
  assert.match((await read(benMcp, { fileId: await file("daten.csv", "text/csv", "a;b\n1;2") })).text, /1;2/);
  for (const [name, mime, bytes] of [["film.mp4", "video/mp4", "x"], ["falsch.txt", "application/octet-stream", "a\0b"], ["leer.docx", "application/octet-stream", "kein zip"]] as const)
    assert.equal((await read(benMcp, { fileId: await file(name, mime, bytes) })).error, true, name);
  assert.equal((await read(benMcp, { fileId: fid, as: "picture" })).error, true);
});

test("only files one may open, never trashed or from encrypted spaces", async () => {
  const hidden = await file("gehalt.txt", "text/plain", "geheim", secret);
  const refused = await read(benMcp, { fileId: hidden });
  assert.equal(refused.error, true);
  assert.ok(!refused.text.includes("geheim"));
  assert.match((await read(anaMcp, { fileId: hidden })).text, /geheim/);
  assert.equal((await read(benMcp, { fileId: id() })).error, true);
  const gone = await file("weg.txt", "text/plain", "geheim");
  await run("UPDATE files SET deleted_at=CURRENT_TIMESTAMP WHERE id=?", gone);
  assert.equal((await read(anaMcp, { fileId: gone })).error, true);
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", secretSpace);
  const locked = await read(anaMcp, { fileId: hidden });
  assert.equal(locked.error, true);
  assert.ok(!locked.text.includes("geheim"));
});
