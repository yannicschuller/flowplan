// Apple Pages documents (.pages, #799): the reader (modules/files/pages-reader.ts –
// paragraphs, headings from the paragraph styles, bulleted and numbered
// lists with levels, pictures anchored in the text, the single file and
// the zipped package with Index.zip, text boxes of a page layout document,
// the thumbnail as a fallback), its bounds on untrusted input (zip and
// Snappy bombs, entry and object counts, huge declared lengths, truncated
// varints, bad Snappy, nesting, fields and time), encrypted, password-
// protected and iWork '09 files refused; the Office preview's routes with
// the pictures sniffed; the search text; the Word import of .pages files.
// The files are written at test time (tests/helpers/pages-fixture.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { LETTER, iwaChunk, iwaFile, pagesFile, pagesParts, pb, snappyLiterals, varint, zipOf } from "./helpers/pages-fixture";
import { diagramPng } from "./helpers/png";
import { createdResult } from "./helpers/created-result";

const dir = mkdtempSync(join(tmpdir(), "flowplan-pages-"));
process.env.FLOWPLAN_DATA_DIR = dir;
const { run, id, one } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { readableFile } = await import("../modules/files/file-access");
const { readOffice, officePreviewResponse, officeImageResponse, shownImages } = await import("../modules/viewers/office-preview");
const { PAGES_LIMITS, PagesError, fields, headingLevel, pagesPackage, pagesText, readPages, unsnappy } = await import("../modules/files/pages-reader");
const { importFromSource, parseImport, detectSource, zipEntries } = await import("../modules/import-export/importers");
const { PAGES_LOCKED, PAGES_OLD } = await import("../modules/import-export/importers/pages");
const { englishMessage } = await import("../modules/i18n/i18n-errors");
const { extractPendingFileTexts } = await import("../modules/files/file-text");
const files = await import("../modules/files/office-files");
const { HttpError } = await import("../modules/platform/http-error");
const { enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected: content outside of a request in German, not in the default language.
enterContentLocale("de");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}-${uid}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, disabled: 0, created_at: "", groups: [], isAdmin: false };
}
const owner = await user("Owner"),
  stranger = await user("Stranger");
const wid = await createWorkspace(owner.id, "Pages");
const team = (await bootstrap(owner, wid)).spaces[0].id;
const doc = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: team, title: "Briefe", kind: "document" })).id;
const uploads = join(dir, "uploads");
mkdirSync(uploads, { recursive: true });
async function file(name: string, bytes: Buffer) {
  const fid = id();
  writeFileSync(join(uploads, fid), bytes);
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fid, doc, name, "application/vnd.apple.pages", bytes.length, owner.id);
  return fid;
}
const refused = async (promise: Promise<unknown>, status: number | number[], reason?: string) =>
  await assert.rejects(promise, (e) => e instanceof HttpError && [status].flat().includes(e.status) && (!reason || (e instanceof PagesError && e.reason === reason)));
const PNG = diagramPng(40, 30);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)]);
const letter = (options: Parameters<typeof pagesFile>[1] = {}) => pagesFile(LETTER, { pictures: { "skizze.png": PNG }, ...options });

const EXPECTED = [
  { type: "heading", level: 1, text: "Protokoll der Sitzung" },
  { type: "paragraph", text: "Anwesend waren alle, die eingeladen waren.", level: 0 },
  { type: "heading", level: 2, text: "Beschlüsse" },
  { type: "paragraph", text: "Das Budget wird freigegeben.", level: 0, list: "number" },
  { type: "paragraph", text: "Die Planung beginnt im Januar.", level: 0, list: "number" },
  { type: "paragraph", text: "Zuerst die Räume", level: 1, list: "number" },
  { type: "paragraph", text: "Offene Fragen sammeln", level: 0, list: "bullet" },
  { type: "paragraph", text: "Die Skizze:", level: 0 },
];

// n zero bytes as one Snappy block: a literal, then copies of 64 bytes.
function snappyRun(n: number, declared = n) {
  const parts: Buffer[] = [varint(declared), Buffer.from([0, 0])];
  let left = n - 1;
  while (left > 0) {
    const len = Math.min(64, Math.max(4, left));
    parts.push(Buffer.from([((len - 1) << 2) | 2, 1, 0]));
    left -= len;
  }
  return Buffer.concat(parts);
}
const withDocument = async (documentIwa: Buffer, extra: Record<string, Buffer> = {}) => await pagesFile(LETTER, { documentIwa, extra });

test("kinds and names: .pages is a previewable text document", () => {
  assert.equal(files.officeKindOf("Brief.pages"), "pages");
  assert.equal(files.officeKindOf("BRIEF.PAGES "), "pages");
  assert.ok(files.isPreviewableOffice("Brief.pages"));
  assert.ok(!files.isPresentationKind("pages"));
  assert.equal(headingLevel([{ name: "Überschrift 3", ident: "" }]), 3);
  assert.equal(headingLevel([{ name: "", ident: "" }, { name: "Title", ident: "" }]), 1);
  assert.equal(headingLevel([{ name: "Subtitle", ident: "" }, { name: "Heading", ident: "" }]), 0);
});

test("text, headings, lists with levels and pictures: the single file, the zipped package, the metadata's names", async () => {
  const single = await readPages(await letter());
  assert.deepEqual(single.blocks, [...EXPECTED, { type: "image", image: "Data/skizze-500.png" }]);
  assert.equal(single.truncated, false);
  assert.equal(single.fallback, false);
  // A package folder zipped by the browser, its parts in Index.zip,
  // paragraphs ended by U+2029.
  const pkg = await readPages(await letter({ folder: "Brief.pages", indexZip: true, separator: "\u2029" }));
  assert.deepEqual(pkg.blocks, [...EXPECTED, { type: "image", image: "Brief.pages/Data/skizze-500.png" }]);
  // Pictures named without their identifier: through Metadata.iwa.
  assert.deepEqual((await readPages(await letter({ plainNames: true }))).blocks.at(-1), { type: "image", image: "Data/skizze.png" });
  // Line breaks, tabs, controls; a picture the browser cannot show (HEIC)
  // is left out.
  const mixed = await readPages(
    await pagesFile(
      [
        { text: "Zeile eins\u2028Zeile  zwei\tTab\u0007" },
        { text: "Foto", picture: "foto.heic" },
        { text: "" },
        { text: "Ende" },
      ],
      { pictures: { "foto.heic": JPEG } },
    ),
  );
  assert.deepEqual(mixed.blocks, [
    { type: "paragraph", text: "Zeile eins\nZeile zwei Tab", level: 0 },
    { type: "paragraph", text: "Foto", level: 0 },
    { type: "paragraph", text: "Ende", level: 0 },
  ]);
  // A page layout document: its text boxes.
  const layout = await readPages(await pagesFile([{ text: "Plakat", style: "Title" }, { text: "Am Freitag" }], { kind: 3 }));
  assert.deepEqual(layout.blocks, [
    { type: "heading", level: 1, text: "Plakat" },
    { type: "paragraph", text: "Am Freitag", level: 0 },
  ]);
  // The answer's caps.
  const many = await readPages(await pagesFile(Array.from({ length: 30 }, (_, i) => ({ text: `Absatz ${i}` }))), { ...PAGES_LIMITS, blocks: 10 });
  assert.equal(many.blocks.length, 10);
  assert.equal(many.truncated, true);
  const short = await readPages(await letter(), { ...PAGES_LIMITS, chars: 30 });
  assert.equal(short.truncated, true);
  assert.equal(short.blocks.map((b) => ("text" in b ? b.text : "")).join("").length, 30);
});

test("bounds: zip bombs, entry counts, Snappy bombs and bad Snappy fail fast and safely", async () => {
  const started = Date.now();
  // An .iwa that unpacks (zip) beyond the cap per entry: counted, not trusted.
  await refused(readPages(await zipOf({ "Index/Document.iwa": Buffer.alloc(70 * 1024 * 1024) })), 413, "too-large");
  await refused(readPages(await letter(), { ...PAGES_LIMITS, totalBytes: 100 }), 413);
  // Too many entries.
  const crowd: Record<string, Buffer> = {};
  for (let i = 0; i < 60; i++) crowd[`Data/x${i}.png`] = Buffer.from("x");
  await refused(readPages(await letter({ extra: crowd }), { ...PAGES_LIMITS, entries: 50 }), 413);
  // Snappy: a chunk declaring more than the cap per chunk – refused before
  // anything is allocated – and chunks together beyond the total.
  await refused(withDocument(iwaChunk(Buffer.concat([varint(2 ** 31), Buffer.from([0, 0])]))).then((f) => readPages(f)), 413);
  await refused(withDocument(iwaChunk(snappyRun(17 * 1024 * 1024))).then((f) => readPages(f)), 413);
  const chunks = Buffer.concat(Array.from({ length: 4 }, () => iwaChunk(snappyRun(4 * 1024 * 1024))));
  await refused(readPages(await withDocument(chunks), { ...PAGES_LIMITS, dataBytes: 12 * 1024 * 1024 }), 413);
  // Bad Snappy: a copy before the start, a length that does not match, a
  // literal past the end, a chunk longer than the file, no chunk type 0.
  for (const bad of [
    iwaChunk(Buffer.concat([varint(10), Buffer.from([(9 << 2) | 2, 1, 0])])),
    iwaChunk(Buffer.concat([varint(10), Buffer.from([0, 65])])),
    iwaChunk(Buffer.concat([varint(10), Buffer.from([9 << 2, 1, 2])])),
    Buffer.from([0, 255, 255, 0, 1]),
    Buffer.from([1, 1, 0, 0, 0]),
  ])
    await refused(readPages(await withDocument(bad)), 422, "unreadable");
  assert.throws(() => unsnappy(Buffer.from([0x80, 0x80, 0x80, 0x80, 0x80, 0x01]), 0, 6, 100));
  assert.ok(Date.now() - started < 15_000, `the bombs took ${Date.now() - started} ms`);
});

test("bounds: huge declared lengths, truncated varints, nesting, objects, fields and time", async () => {
  const chunk = (records: Buffer) => iwaChunk(snappyLiterals(records));
  // A record declaring more bytes than there are; a message length past
  // its record; a truncated and an overlong varint; a group.
  for (const records of [
    Buffer.concat([varint(2 ** 40), Buffer.from([8, 1])]),
    Buffer.concat([varint(6), pb.int(1, 5), pb.msg(2, pb.int(1, 2001), pb.int(3, 2 ** 30))]),
    Buffer.from([0xff, 0xff]),
    Buffer.concat([varint(11), Buffer.from([8, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x7f])]),
    Buffer.concat([varint(2), Buffer.from([0x0b, 0x0c])]),
  ])
    await refused(readPages(await withDocument(chunk(records))), 422);
  // Nesting: the storage's tables are three messages deep.
  await refused(readPages(await letter(), { ...PAGES_LIMITS, depth: 1 }), 422);
  const guard = {
    limits: PAGES_LIMITS, fields: 0, objects: 0, data: 0, steps: 0, deadline: Date.now() + PAGES_LIMITS.ms,
    tick() {}, clock() {}, step() {},
  } satisfies Parameters<typeof fields>[4];
  assert.throws(() => fields(Buffer.from([8, 1]), 0, 2, PAGES_LIMITS.depth + 1, guard, () => {}));
  // Objects, fields and time.
  await refused(readPages(await letter(), { ...PAGES_LIMITS, objects: 5 }), 413);
  await refused(readPages(await letter(), { ...PAGES_LIMITS, fields: 50 }), 413);
  await refused(readPages(await letter(), { ...PAGES_LIMITS, ms: -1 }), 413);
  // A large but honest document stays well within the time.
  const started = Date.now();
  const big = await readPages(await pagesFile(Array.from({ length: 5000 }, (_, i) => ({ text: `Absatz ${i} `.repeat(5), list: i % 3 ? "bullet" : undefined, level: i % 2 }))));
  assert.equal(big.blocks.length, 5000);
  // Many pictures: each attachment found once, at most OFFICE_LIMITS' many.
  const pictures = Object.fromEntries(Array.from({ length: 800 }, (_, i) => [`p${i}.png`, PNG]));
  const gallery = await readPages(await pagesFile(Array.from({ length: 800 }, (_, i) => ({ text: `Bild ${i}`, picture: `p${i}.png` })), { pictures }));
  assert.equal(gallery.blocks.filter((b) => b.type === "image").length, 500);
  assert.equal(gallery.truncated, true);
  assert.ok(Date.now() - started < 8000, `took ${Date.now() - started} ms`);
});

test("refused: not a zip, no document, iWork '09, password-protected, encrypted entries", async () => {
  await refused(readPages(Buffer.from("kein zip")), 415, "not-pages");
  await refused(readPages(await zipOf({ "hallo.txt": Buffer.from("x") })), 415, "not-pages");
  await refused(readPages(await zipOf({ "index.xml.gz": Buffer.from("x"), "QuickLook/Thumbnail.jpg": JPEG })), 415, "old");
  await refused(readPages(await letter({ extra: { ".iwpv2": Buffer.from("x") } })), 415, "locked");
  const encrypted = Buffer.from(await letter());
  encrypted.writeUInt16LE(encrypted.readUInt16LE(6) | 1, 6);
  const central = encrypted.indexOf(Buffer.from("PK\x01\x02", "latin1"));
  encrypted.writeUInt16LE(encrypted.readUInt16LE(central + 8) | 1, central + 8);
  await refused(readPages(encrypted), [415, 422]);
  // Unreadable text: the thumbnail Pages saved instead, else 422.
  const broken = iwaChunk(Buffer.concat([varint(10), Buffer.from([0, 65])]));
  const fallback = await readPages(await pagesFile(LETTER, { documentIwa: broken, preview: JPEG }));
  assert.deepEqual(fallback, { blocks: [{ type: "image", image: "preview.jpg" }], truncated: false, fallback: true });
  assert.equal(await pagesText(await pagesFile(LETTER, { documentIwa: broken, preview: JPEG }), 1000), "");
  // The parts the reader keeps: only Index; pictures listed, not unpacked.
  const pkg = await pagesPackage(await letter({ preview: JPEG }));
  assert.deepEqual([...pkg.iwa.keys()].sort(), ["Index/Document.iwa", "Index/DocumentStylesheet.iwa", "Index/Metadata.iwa"]);
  assert.deepEqual([...pkg.data.keys()].sort(), ["Data/skizze-500.png", "Data/skizze-small-550.png"]);
  assert.equal(pkg.preview, "preview.jpg");
});

test("the Office preview's routes: content, permissions, pictures only when shown and sniffed; search text", async () => {
  const get = (path: string, q = "") => new Request(`http://localhost/api/files/x/${path}${q}`);
  const preview = async (as: Identity, fid: string) => await officePreviewResponse(get("office"), await readableFile(as, fid));
  const image = async (as: Identity, fid: string, name: string) => await officeImageResponse(get("office/image", `?name=${encodeURIComponent(name)}`), await readableFile(as, fid));
  const fid = await file("Protokoll.pages", await letter());
  const response = await preview(owner, fid);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.kind, "pages");
  assert.deepEqual(body.blocks, [...EXPECTED, { type: "image", image: "Data/skizze-500.png" }]);
  assert.deepEqual([...shownImages(await readOffice(await letter(), "Protokoll.pages"))], ["Data/skizze-500.png"]);
  await refused(preview(stranger, fid), 403);
  const shown = await image(owner, fid, "Data/skizze-500.png");
  assert.equal(shown.headers.get("content-type"), "image/png");
  assert.match(shown.headers.get("content-security-policy") || "", /sandbox/);
  assert.deepEqual(Buffer.from(await shown.arrayBuffer()), PNG);
  for (const name of ["Data/skizze-small-550.png", "Index/Document.iwa", "../Data/skizze-500.png"]) await refused(image(owner, fid, name), 404);
  // A "picture" whose bytes are none: 415.
  const tricky = await file("Trick.pages", await pagesFile([{ text: "Bild", picture: "bild.png" }], { pictures: { "bild.png": Buffer.from("<svg/>") } }));
  await refused(image(owner, tricky, "Data/bild-500.png"), 415);
  // Password-protected: 415 with the reason.
  const lockedFile = await file("Geheim.pages", await letter({ extra: { ".iwpv2": Buffer.from("x") } }));
  await assert.rejects(preview(owner, lockedFile), (e) => e instanceof HttpError && e.status === 415 && /Passwort/.test(e.message));
  // The search text.
  assert.equal((await pagesText(await letter(), 1000)).split("\n")[0], "Protokoll der Sitzung");
  await extractPendingFileTexts(50);
  const text = await one<{ text: string; status: string }>("SELECT text,status FROM file_texts WHERE file_id=?", fid);
  assert.equal(text?.status, "ok");
  assert.match(text!.text, /Die Planung beginnt im Januar\./);
  assert.equal((await one<{ status: string }>("SELECT status FROM file_texts WHERE file_id=?", lockedFile))?.status, "error");
});

test("the Word import takes .pages: a page with headings, lists and pictures; ZIPs and packages; refusals", async () => {
  const bytes = await letter();
  assert.equal(detectSource("Protokoll.pages", bytes, await zipEntries(bytes)), "word");
  assert.equal(detectSource("Protokoll.pages", bytes), "word");
  const tree = await parseImport("Protokoll.pages", bytes);
  assert.equal(tree.source, "word");
  assert.deepEqual(tree.pages.map((p) => p.title), ["Protokoll"]);
  const html = tree.pages[0].html;
  assert.match(html, /^<h1>Protokoll der Sitzung<\/h1><p>Anwesend waren alle, die eingeladen waren\.<\/p><h2>Beschlüsse<\/h2>/);
  assert.match(html, /<ol><li><p>Das Budget wird freigegeben\.<\/p><\/li><li><p>Die Planung beginnt im Januar\.<\/p><ol><li><p>Zuerst die Räume<\/p><\/li><\/ol><\/li><\/ol><ul><li><p>Offene Fragen sammeln<\/p><\/li><\/ul>/);
  assert.match(html, /<img src="fp-import:\/\/file\//);
  assert.equal(tree.files.size, 1);
  const [picture] = tree.files.values();
  assert.equal(picture.mime, "image/png");
  assert.deepEqual(tree.warnings, []);
  // Written: the page with the picture uploaded.
  const result = await importFromSource(owner, wid, team, { name: "Protokoll.pages", bytes }, { source: "word" });
  assert.equal(result.rootIds.length, 1);
  const written = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", result.rootIds[0]))!.html;
  assert.match(written, /<img src="\/api\/files\//);
  assert.match(written, /Zuerst die Räume/);
  // A package folder zipped by the browser, and a ZIP of several documents
  // with a broken and a locked one among them.
  const pkg = await letter({ folder: "Brief.pages", indexZip: true });
  const fromPkg = await parseImport("Brief.pages.zip", pkg);
  assert.deepEqual(fromPkg.pages.map((p) => p.title), ["Brief"]);
  assert.match(fromPkg.pages[0].html, /<h2>Beschlüsse<\/h2>/);
  const archive = await zipOf({
    "Ablage/Sitzungen/Mai.pages": bytes,
    "Ablage/Kaputt.pages": Buffer.from("kein zip"),
    "Ablage/Geheim.pages": await letter({ extra: { ".iwpv2": Buffer.from("x") } }),
  });
  const many = await parseImport("Ablage.zip", archive);
  assert.equal(many.source, "word");
  assert.deepEqual(many.pages.map((p) => p.title).sort(), ["Geheim", "Kaputt", "Mai", "Sitzungen"]);
  assert.deepEqual(many.warnings.sort(), ["Geheim.pages: Pages-Datei mit Passwort übersprungen.", "Kaputt.pages: Pages-Datei konnte nicht gelesen werden."]);
  assert.equal(englishMessage("Geheim.pages: Pages-Datei mit Passwort übersprungen."), "Geheim.pages: password-protected Pages file skipped.");
  // A single locked or old document: what to do instead.
  await assert.rejects(parseImport("Geheim.pages", await letter({ extra: { ".iwpv2": Buffer.from("x") } })), (e: Error & { status?: number }) => e.message === PAGES_LOCKED && e.status === 400);
  await assert.rejects(parseImport("Alt.pages", await zipOf({ "index.xml.gz": Buffer.from("x") }), "word"), (e: Error) => e.message === PAGES_OLD);
  assert.notEqual(englishMessage(PAGES_LOCKED), PAGES_LOCKED);
  // Just the parts of a document, as the fixture builds them.
  assert.ok(pagesParts(LETTER).iwa["Index/Document.iwa"].length > 0);
  assert.ok(iwaFile([]).length > 0);
});
