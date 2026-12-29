// "PDF herunterladen" (#1205): the document as Typst (lib/export-typst.ts),
// formulas (lib/latex-typst.ts), what goes in for whom (lib/export-content.ts
// with lib/export-native-pdf.ts) and the PDF the compiler makes in its child
// process (lib/typst-pdf.ts).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync, crc32 } from "node:zlib";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-native-pdf-"));
process.env.APP_URL = "https://flowplan.example.test";
const { run, id } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, database } = await import("../lib/api");
const { htmlState } = await import("../lib/document-server");
const { replaceRowDocument } = await import("../lib/row-documents");
const { documentTypst, typstString, typstText } = await import("../lib/export-typst");
const { latexToTypst } = await import("../lib/latex-typst");
const { nativePdfSource, exportNativePdf, typstDocument, typstPreamble } = await import("../lib/export-native-pdf");
const { compileTypst, stopTypstChild } = await import("../lib/typst-pdf");
const { DEFAULT_PRINT_OPTIONS } = await import("../lib/print-options");
const { englishMessage } = await import("../lib/i18n-errors");

after(() => stopTypstChild());

// A real (tiny) PNG: the compiler decodes pictures.
function pngImage(width: number, height: number, rgb: [number, number, number]) {
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([head, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, () => rgb).flat())]);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const png = pngImage(40, 20, [30, 120, 200]);

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const owner = await person("Autor"),
  viewer = await person("Leserin");
const wid = await createWorkspace(owner.id, "PDF-Werkstatt");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const space = ((await command(owner, { action: "space.create", workspaceId: wid, name: "Dokumentation" })) as { id: string }).id;
const privateSpace = ((await command(owner, { action: "space.create", workspaceId: wid, name: "Privat", private: true })) as { id: string }).id;
const page = async (title: string, kind = "document", parentId?: string) =>
  ((await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title, kind, parentId })) as { id: string }).id;
const write = async (pageId: string, html: string) => await run("UPDATE documents SET html=?,state=? WHERE page_id=?", html, htmlState(html), pageId);
async function file(pageId: string, name: string, mime: string, bytes: Buffer) {
  const fid = id();
  mkdirSync(join(process.env.FLOWPLAN_DATA_DIR!, "uploads"), { recursive: true });
  writeFileSync(join(process.env.FLOWPLAN_DATA_DIR!, "uploads", fid), bytes);
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fid, pageId, name, mime, bytes.length, owner.id);
  return { id: fid, url: `/api/files/${fid}` };
}

const root = await page("Handbuch"),
  chapter = await page("Kapitel 1", "document", root),
  hidden = await page("Geheim", "document", root),
  table = await page("Kunden", "database");
await run("UPDATE pages SET space_id=? WHERE id=?", privateSpace, hidden);
const picture = await file(root, "bild.png", "image/png", png);
const secretPicture = await file(hidden, "geheim.png", "image/png", pngImage(4, 4, [200, 0, 0]));
const broken = await file(root, "kaputt.png", "image/png", Buffer.concat([png.subarray(0, 40), Buffer.from("damaged")]));
await write(
  root,
  `<h2>Einführung</h2><p>Hallo <strong>fett</strong> <em>kursiv</em> <a href="/#page=${chapter}">Kapitel</a> <a href="https://example.org/">extern</a> <a href="/#page=${hidden}">geheim</a> <span data-mention="${viewer.id}" class="mention">@Leserin</span></p>` +
    `<p>Formel <span data-math="\\frac{a}{b}"></span> und #read("/etc/passwd") ]</p>` +
    `<img src="${picture.url}" alt="Bild"><img src="${secretPicture.url}" alt="Geheimes Bild"><img src="${broken.url}" alt="Kaputt">`,
);
await write(chapter, `<p>Kapiteltext.</p>`);
await write(hidden, `<p>Nur für den Autor.</p>`);
const schema = await database(table);
await command(owner, {
  action: "database.update",
  pageId: table,
  version: schema.version,
  fields: [...schema.fields, { id: "amount", name: "Betrag", type: "number" }, { id: "salary", name: "Gehalt", type: "text", access: { read: "owners", write: "owners" } }],
  views: [
    ...schema.views,
    { id: "big", name: "Große", type: "table", filters: [{ field: "amount", op: "gt", value: "10" }], sorts: [{ field: "amount", direction: "desc" }] },
  ],
});
const record = async (title: string, amount: number, body: string) => {
  const row = (await command(owner, { action: "row.create", pageId: table, cells: { title, amount, salary: `GEHALT-${title}` } })) as { id: string };
  await replaceRowDocument(row.id, body, owner.id);
  return row.id;
};
const small = await record("Klein GmbH", 5, "<p>Kleiner Kunde.</p>"),
  medium = await record("Mittel AG", 50, "<p>Mittlerer Kunde.</p>"),
  large = await record("Groß KG", 500, "<p>Großer Kunde.</p>"),
  secret = await record("Geheim SE", 999, "<p>Privater Eintrag.</p>");
await command(owner, { action: "row.access", pageId: table, rowId: secret, access: "private", grants: [] });

// ---- The document as Typst ----

const noLinks = { url: (raw: string) => (/^https?:/.test(raw) ? raw : null), image: () => null, svg: () => "/pictures/1.svg" };

test("blocks become Typst: headings, lists, tasks, tables, code, math, callouts, mentions and links", async () => {
  const html =
    `<h2>Über&shy;sicht</h2><p><strong>fett</strong> <em>kursiv</em> <code>x()</code> <a href="https://example.org/a?b=1">Link</a> <span data-mention="u1" class="mention">@Ada</span></p>` +
    `<ul><li><p>Eins</p><ul><li><p>Zwei</p></li></ul></li></ul><ol start="3"><li><p>Drei</p></li></ol>` +
    `<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>Erledigt</p></li><li data-type="taskItem" data-checked="false" data-due="2026-05-04"><p>Offen</p></li></ul>` +
    `<table><tr><th colspan="2"><p>Kopf</p></th></tr><tr><td rowspan="2"><p>A</p></td><td><p>B</p></td></tr><tr><td><p>C</p></td></tr></table>` +
    `<pre><code class="language-js">const x = "1" &lt; 2;</code></pre>` +
    `<div data-math="\\sum_{i=0}^n i"></div><p><span data-math="\\alpha^2"></span></p>` +
    `<aside data-callout="warning"><p>Vorsicht</p></aside><blockquote><p>Zitat</p></blockquote><hr><div data-type="page-break"></div>`;
  const out = documentTypst(html, noLinks);
  assert.match(out, /#heading\(level: 2, outlined: false\)\[#"Über\u00adsicht"\]/);
  assert.match(out, /#strong\[#"fett"\]/);
  assert.match(out, /#emph\[#"kursiv"\]/);
  assert.match(out, /#raw\("x\(\)"\)/);
  assert.match(out, /#link\("https:\/\/example\.org\/a\?b=1"\)\[#"Link"\]/);
  assert.match(out, /#"@Ada"/);
  assert.match(out, /#list\(\[#"Eins"\n\n#list\(\[#"Zwei"\]\)\]\)/);
  assert.match(out, /#enum\(start: 3, \[#"Drei"\]\)/);
  assert.match(out, /#fp-task\("done", "☑"\)\[#"Erledigt"\]/);
  assert.match(out, /#fp-task\("open", "☐"\)\[#"Offen" #fp-muted\[#"· 2026-05-04"\]\]/);
  assert.match(out, /#fp-table\(2, table\.header\(table\.cell\(colspan: 2, rowspan: 1\)\[#strong\[#"Kopf"\]\]\), table\.cell\(colspan: 1, rowspan: 2\)\[#"A"\], \[#"B"\], \[#"C"\]\)/);
  assert.match(out, /#raw\("const x = \\"1\\" < 2;", block: true, lang: "javascript"\)/);
  assert.match(out, /\$ sum _\(i\s+=\s+0\) \^n\s+i \$/);
  assert.match(out, /\$alpha \^2\$/);
  assert.match(out, /#fp-callout\(rgb\("#b06000"\), rgb\("#fef7e0"\), "Warnung"\)\[#"Vorsicht"\]/);
  assert.match(out, /#fp-quote\[#"Zitat"\]/);
  assert.match(out, /#fp-rule\(\)/);
  // And it compiles.
  const compiled = await compileTypst({ main: `${typstPreamble(DEFAULT_PRINT_OPTIONS, "T", "A")}\n\n${out}`, files: [] });
  assert.ok(compiled.pages >= 1);
});

test("everything a person wrote is a Typst string, never markup or code", () => {
  const out = documentTypst(`<h1>= #read("/etc/passwd") $x$ ] [ // \\ "quoted"</h1><p>*_\`@label &lt;tag&gt; 1. -- 😀 Text</p>`, noLinks);
  assert.equal(out.split("\n\n")[0], `#heading(level: 1, outlined: false)[#"= #read(\\"/etc/passwd\\") $x$ ] [ // \\\\ \\"quoted\\""]`);
  // Emoji have no font: they are left out, the text stays.
  assert.match(out, /#"\*_`@label <tag> 1\. --  Text"/);
  assert.equal(typstString('a"b\\c\nd'), '"a\\"b\\\\c\\nd"');
  assert.equal(typstText(""), "");
  // A link only where the caller allows it: a Typst label for a chapter, an address otherwise.
  const links = documentTypst(`<p><a href="javascript:alert(1)">x</a> <a href="/#page=1">y</a></p>`, { ...noLinks, url: (raw) => (raw.includes("page=") ? "#p-00000000-0000-0000-0000-000000000001" : null) });
  assert.match(links, /^#"x "#link\(label\("p-00000000-0000-0000-0000-000000000001"\)\)\[#"y"\]$/);
});

test("pictures only through the caller, unreadable ones as a placeholder", () => {
  const html = `<img src="/api/files/11111111-1111-1111-1111-111111111111" alt="Frei" width="340"><img src="/api/files/22222222-2222-2222-2222-222222222222" alt="Gesperrt"><img src="https://example.org/x.png" alt="Fremd">`;
  const out = documentTypst(html, { ...noLinks, image: (raw) => (raw.includes("1111") ? "/files/1111.png" : null) });
  assert.match(out, /#figure\(fp-image\("\/files\/1111\.png", width: 50%, alt: "Frei"\)\)/);
  assert.match(out, /#fp-placeholder\[#"Gesperrt \(nicht verfügbar\)"\]/);
  assert.match(out, /#fp-placeholder\[#"Fremd \(nicht verfügbar\)"\]/);
  assert.doesNotMatch(out, /2222|example\.org/);
});

test("LaTeX formulas become Typst math, anything unknown stays code", () => {
  assert.equal(latexToTypst("\\frac{a+b}{c}")?.replace(/\s+/g, " ").trim(), "frac(a + b, c)");
  assert.equal(latexToTypst("\\sqrt[3]{x}")?.replace(/\s+/g, " ").trim(), "root(3, x)");
  assert.equal(latexToTypst("\\mathbb{R} \\to \\infty")?.replace(/\s+/g, " ").trim(), "bb(R) arrow.r infinity");
  assert.equal(latexToTypst("\\text{if } x")?.replace(/\s+/g, " ").trim(), '"if " x');
  assert.match(latexToTypst("\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}")!, /mat\(delim: "\(", 1, 2; 3, 4\)/);
  // Typst's own characters stay characters: no code, no comment, no fraction.
  assert.equal(latexToTypst('a/b # $ " //')?.replace(/\s+/g, " ").trim(), 'a \\/ b \\# \\$ \\" \\/ \\/');
  assert.equal(latexToTypst("\\input{/etc/passwd}"), null);
  assert.equal(latexToTypst("\\frac{a}{b"), null);
  assert.equal(latexToTypst("x".repeat(5000)), null);
});

// ---- What goes in, for whom ----

test("a reader's PDF holds only what they may read: pages, links and pictures", async () => {
  const source = await nativePdfSource(viewer, { pageId: root, children: true });
  assert.equal(source.name, "Handbuch.pdf");
  assert.match(source.main, /#"Hallo "/);
  assert.match(source.main, /#"Kapiteltext\."/);
  assert.doesNotMatch(source.main, /Nur für den Autor/, "the private sub-page stays out");
  assert.doesNotMatch(source.main, new RegExp(hidden), "and so does any link to it");
  assert.doesNotMatch(source.main, new RegExp(secretPicture.id), "the picture of the private page is not named");
  assert.ok(!source.files.some(([path]) => path.includes(secretPicture.id)), "nor handed to the compiler");
  assert.ok(source.files.some(([path]) => path === `/files/${picture.id}.png`));
  assert.match(source.main, /#fp-placeholder\[#"Geheimes Bild \(nicht verfügbar\)"\]/);
  // The link to the chapter jumps within the PDF.
  assert.match(source.main, new RegExp(`#link\\(label\\("p-${chapter}"\\)\\)\\[#"Kapitel"\\]`));
  assert.match(source.main, new RegExp(`<p-${chapter}>`));
  // The text of the page cannot become a command.
  assert.match(source.main, /#" und #read\(\\"\/etc\/passwd\\"\) \]"/);
  // The owner reads the private page.
  const own = await nativePdfSource(owner, { pageId: root, children: true });
  assert.match(own.main, /Nur für den Autor/);
  assert.ok(own.files.some(([path]) => path.includes(secretPicture.id)));
});

test("records: chosen ones in their order, a view filtered and sorted – never a private record or a hidden property", async () => {
  const chosen = await nativePdfSource(viewer, { pageId: table, rowIds: [large, secret, small] });
  const order = ["Groß KG", "Klein GmbH"].map((title) => chosen.main.indexOf(`#"${title}"]`));
  assert.ok(order.every((at) => at > 0) && order[0] < order[1], "in the chosen order");
  assert.doesNotMatch(chosen.main, /Geheim SE|Privater Eintrag/, "a private record stays out, also when named");
  assert.doesNotMatch(chosen.main, /GEHALT-|Gehalt/, "a property only owners read stays out");
  assert.match(chosen.main, /#fp-properties\(\("Betrag", "500"\)/);
  assert.match(chosen.main, /#"Großer Kunde\."/);
  assert.match(chosen.main, /#outline\(/, "several records: a table of contents");
  const view = await nativePdfSource(viewer, { pageId: table, view: { id: "big" } });
  const shown = ["Groß KG", "Mittel AG"].map((title) => view.main.indexOf(`#"${title}"]`));
  assert.ok(shown.every((at) => at > 0) && shown[0] < shown[1], "the view's filter and sort");
  assert.doesNotMatch(view.main, /Klein GmbH|Geheim SE/);
  const searched = await nativePdfSource(viewer, { pageId: table, view: { id: "big", query: "Mittel" } });
  assert.match(searched.main, /Mittel AG/);
  assert.doesNotMatch(searched.main, /Groß KG/);
  // The owner sees the private record and the property.
  const own = await nativePdfSource(owner, { pageId: table, rowIds: [secret] });
  assert.match(own.main, /Geheim SE/);
  assert.match(own.main, /GEHALT-Geheim SE/);
  // One record alone: no title page.
  const one = await nativePdfSource(viewer, { pageId: table, rowId: medium });
  assert.equal(one.name, "Mittel AG.pdf");
  assert.doesNotMatch(one.main, /#outline\(/);
  await assert.rejects(nativePdfSource(viewer, { pageId: table, rowIds: [secret] }), { status: 404 });
  await assert.rejects(nativePdfSource(viewer, { pageId: root, rowIds: [small] }), { status: 400 });
  await assert.rejects(nativePdfSource(viewer, { pageId: table, view: { id: "nope" } }), { status: 404 });
  await assert.rejects(nativePdfSource(viewer, { spaceId: privateSpace }), { status: 403 });
});

test("the print options shape the document", () => {
  const page = { id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", kind: "document", title: "T", cover: "" };
  const content = {
    root: page,
    space: null,
    name: "T",
    pages: [{ page, depth: 0, title: "T", html: "<p>x</p>", svg: null, cover: null, tags: ["intern"], properties: [{ name: "Status", value: "Aktiv" }] }],
    fileInfo: () => null,
    file: () => null,
    readable: () => null,
    pageUrl: (pid: string) => `https://x/#page=${pid}`,
    boardSvg: () => null,
    ink: () => null,
  } as unknown as Parameters<typeof typstDocument>[0];
  const full = typstDocument(content, "Ada").main;
  assert.match(full, /paper: "a4"/);
  assert.match(full, /numbering: "1"/);
  assert.match(full, /#fp-tags\("intern"\)/);
  assert.match(full, /#fp-properties\(\("Status", "Aktiv"\),\)/);
  const clean = typstDocument(content, "Ada", { ...DEFAULT_PRINT_OPTIONS, paper: "letter", pageNumbers: false, tags: false, properties: false, links: "underline", bodyFont: "sans" }).main;
  assert.match(clean, /paper: "us-letter"/);
  assert.doesNotMatch(clean, /numbering: "1"/);
  assert.doesNotMatch(clean, /fp-tags\("|fp-properties\(\(/);
  assert.match(clean, /#show link: it => underline\(it\)/);
  assert.match(clean, /#set text\(font: \("Liberation Sans"/);
});

// ---- The PDF ----

const pageCount = (pdf: Uint8Array) => Number(/\/Type\s*\/Pages\b[^>]*?\/Count\s+(\d+)/.exec(Buffer.from(pdf).toString("latin1"))?.[1]);

test("the server makes a valid PDF: a page tree with title page, contents and chapters; a damaged picture is a placeholder", async () => {
  const result = await exportNativePdf(viewer, { pageId: root, children: true });
  assert.equal(result.bytes.subarray(0, 5).toString("latin1"), "%PDF-");
  assert.equal(result.name, "Handbuch.pdf");
  // Title page, contents, two chapters.
  assert.equal(result.pages, 4);
  assert.equal(pageCount(result.bytes), 4);
  assert.match(result.bytes.toString("latin1"), /%%EOF\s*$/);
  const record = await exportNativePdf(viewer, { pageId: table, rowId: large }, { ...DEFAULT_PRINT_OPTIONS, paper: "letter" });
  assert.equal(record.pages, 1);
  assert.match(record.bytes.toString("latin1"), /\/MediaBox\s*\[\s*0\s+0\s+612(\.0+)?\s+792/);
});

test("a document that does not compile is refused, the child keeps working, and files outside the job are not there", async () => {
  const bad = await compileTypst({ main: "#let x = (", files: [] }).catch((error: Error) => error);
  assert.ok(bad instanceof Error && bad.name === "Error" && /expected|unclosed/i.test(bad.message), String(bad));
  // The child is still there for the next document.
  const ok = await compileTypst({ main: `#image("/a.png")`, files: [["/a.png", new Uint8Array(png)]] });
  assert.equal(ok.pages, 1);
  // A damaged picture is named and shown as a placeholder (lib/workers/typst-child.mjs).
  const damaged = Buffer.concat([png.subarray(0, 40), Buffer.from("damaged")]);
  const placeholder = await compileTypst({
    main: `${typstPreamble(DEFAULT_PRINT_OPTIONS, "T", "A")}\n\n#fp-image("/b.png", alt: "Kaputt")\n\n#fp-image("/a.png")`,
    files: [["/b.png", new Uint8Array(damaged)], ["/a.png", new Uint8Array(png)]],
    images: ["/b.png", "/a.png"],
  });
  assert.deepEqual(placeholder.broken, ["/b.png"]);
  // Files outside the job are not there.
  const outside = await compileTypst({ main: `#read("/etc/hostname")`, files: [] }).catch((error: Error) => error);
  assert.ok(outside instanceof Error);
});

test("the messages are in English too", () => {
  for (const message of [
    "Das PDF braucht zu lange. Bitte wähle weniger Seiten oder Einträge.",
    "Das PDF hätte mehr als 2500 Seiten. Bitte wähle weniger Seiten oder Einträge.",
    "Bitte höchstens 1.000 Einträge je PDF-Export auswählen.",
    "Keine Einträge zum Exportieren.",
  ])
    assert.notEqual(englishMessage(message), message, message);
});

test("CJK fonts (#1207): the preamble names Noto Sans SC/TC/KR after the Latin fonts (TC first for zh-Hant, KR for ko); without the files the PDF still compiles", async () => {
  const { withContentLocale } = await import("../lib/content-locale");
  const de = typstPreamble(DEFAULT_PRINT_OPTIONS, "T", "A");
  assert.match(de, /set text\(font: \("Libertinus Serif", "Liberation Sans", "Noto Sans SC", "Noto Sans TC", "Noto Sans KR", "Noto Sans Devanagari", "DejaVu Sans Mono"\)/);
  assert.match(de, /show heading: set text\(font: \("Liberation Sans", "Liberation Sans", "Noto Sans SC", "Noto Sans TC", "Noto Sans KR", "Noto Sans Devanagari"\)\)/);
  const hant = withContentLocale("zh-Hant", () => typstPreamble(DEFAULT_PRINT_OPTIONS, "T", "A"));
  assert.match(hant, /"Noto Sans TC", "Noto Sans SC", "Noto Sans KR", "Noto Sans Devanagari"/);
  assert.match(hant, /region: "TW"/);
  const ko = withContentLocale("ko", () => typstPreamble(DEFAULT_PRINT_OPTIONS, "T", "A"));
  assert.match(ko, /"Liberation Sans", "Noto Sans KR", "Noto Sans SC", "Noto Sans TC", "Noto Sans Devanagari", "DejaVu Sans Mono"\), size: 11pt, lang: "ko"/);
  // In the tests the fonts are not there (vendor/fonts/noto-cjk is the
  // image's): the names are skipped, Chinese text does not fail the PDF.
  const compiled = await compileTypst({ main: `${de}\n\n${typstText("会议纪要 會議紀要")}`, files: [] });
  assert.ok(compiled.pages >= 1);
  // #1919: with the Korean fonts (FLOWPLAN_CJK_FONT_DIR) Hangul is set in them.
  const korean = await compileTypst({ main: `${ko}\n\n= ${typstText("회의록")}\n\n${typstText("다음 회의는 금요일입니다.")}`, files: [] });
  assert.ok(korean.pages >= 1);
  const dir = process.env.FLOWPLAN_CJK_FONT_DIR;
  if (dir && existsSync(join(dir, "NotoSansKR-Regular.otf"))) {
    const pdf = Buffer.from(korean.pdf).toString("latin1");
    assert.match(pdf, /NotoSansKR-Regular/);
    assert.match(pdf, /NotoSansKR-Bold/);
  }
});

test("Devanagari font (#1251): the preamble names Noto Sans Devanagari for text and headings in Hindi too; without the files the PDF still compiles, with them Hindi is set in it", async () => {
  const { withContentLocale } = await import("../lib/content-locale");
  const hi = withContentLocale("hi", () => typstPreamble(DEFAULT_PRINT_OPTIONS, "T", "A"));
  assert.match(hi, /set text\(font: \([^)]*"Noto Sans Devanagari", "DejaVu Sans Mono"\), size: 11pt, lang: "hi"\)/);
  assert.match(hi, /show heading: set text\(font: \([^)]*"Noto Sans Devanagari"\)\)/);
  // vendor/fonts/noto-devanagari is the image's: in the tests the font is
  // there only when FLOWPLAN_DEVANAGARI_FONT_DIR names a folder with it
  // (the Typst child inherits the environment).
  const compiled = await compileTypst({ main: `${hi}\n\n= ${typstText("बैठक के नोट्स")}\n\n${typstText("काम पूरा हुआ। कम समय में।")}`, files: [] });
  assert.ok(compiled.pages >= 1);
  const dir = process.env.FLOWPLAN_DEVANAGARI_FONT_DIR;
  if (dir && existsSync(join(dir, "NotoSansDevanagari-Regular.otf"))) {
    const pdf = Buffer.from(compiled.pdf).toString("latin1");
    assert.match(pdf, /NotoSansDevanagari-Regular/);
    assert.match(pdf, /NotoSansDevanagari-Bold/);
  }
});
