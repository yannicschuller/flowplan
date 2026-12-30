// "PDF herunterladen" (#1205, part 1 of #1203): a real PDF file made on the
// server, without the browser's print dialog – for a page, a page with its
// sub-pages, a space, a record, chosen records or the records of a view,
// in the standard layout with the print options and presets (#215,
// lib/print-options.ts). Design: docs/specs/pdf-export.md.
//
// Two steps:
//   1. In a worker thread (lib/worker-pool.ts): what the person may read
//      (lib/export-content.ts, the rights of every export) becomes one Typst
//      document (lib/export-typst.ts) and the pictures it shows, in memory.
//   2. The Typst compiler turns it into the PDF in a child process with
//      limits of time and memory and no access to files or the network
//      (lib/typst-pdf.ts).
// A formula Typst cannot set makes the second try print every formula as
// code; a PDF beyond NATIVE_PDF_MAX_PAGES pages is refused.
import { audit } from "./db";
import { HttpError } from "./auth";
import { offThread, type PoolJobOptions } from "./worker-pool";
import { ct, contentLocale } from "./content-locale";
import { localeTag } from "./i18n";
import { exportName } from "./export-name";
import { collectExportContent, withExportLookups, imageExtension, type ExportContent, type ExportPage } from "./export-content";
import { exportUrl } from "./export-docx";
import { creditPieces, type CoverCredit } from "./cover-credit";
import { DEFAULT_PRINT_OPTIONS, type PrintFont, type PrintOptions } from "./print-options";
import { documentTypst, typstString, typstText, type TypstContext } from "./export-typst";
import { PDF_MAX_PAGES } from "./export-pdf";
import { compileTypst, TypstCompileError, TypstLimitError, type TypstResult } from "./typst-pdf";
import type { Identity } from "./types";

// Pages of the finished PDF: enough for the most records (each on a page
// of its own) with title page and contents.
export const NATIVE_PDF_MAX_PAGES = 2500;
export type NativePdfSelection = {
  pageId?: string;
  spaceId?: string;
  children?: boolean;
  rowId?: string;
  rowIds?: string[];
  view?: { id: string; query?: string };
};
export type NativePdfSource = { main: string; plain: string | null; files: [string, Uint8Array][]; name: string };

// The fonts of the PDF (lib/workers/typst-child.mjs loads them).
export const TYPST_SERIF = "Libertinus Serif",
  TYPST_SANS = "Liberation Sans",
  TYPST_MONO = "DejaVu Sans Mono";
// Chinese and Japanese kana (#1207) and Korean (#1919): Noto Sans CJK
// SC/TC/KR, shipped in the Docker image (lib/workers/typst-child.mjs);
// Traditional first for zh-Hant, Korean first for ko (characters all three
// have, such as Hanja and the punctuation, look different in each).
// Without the files (local development) Typst skips the names.
export const TYPST_CJK = ["Noto Sans SC", "Noto Sans TC", "Noto Sans KR"];
// Hindi and the other languages in Devanagari (#1251): Noto Sans
// Devanagari, shipped and skipped the same way, after the CJK fonts.
export const TYPST_DEVANAGARI = "Noto Sans Devanagari";
const FIRST_CJK: Record<string, string> = { "zh-Hant": "Noto Sans TC", ko: "Noto Sans KR" };
const cjkFamilies = (locale: string) => [...new Set([FIRST_CJK[locale] ?? TYPST_CJK[0], ...TYPST_CJK, TYPST_DEVANAGARI])].map(typstString);
// Default: the look of the combined print view, a serif text with sans
// headings. The workspace's typefaces are web fonts the compiler cannot
// read: they print as the default.
const family = (font: PrintFont, slot: "body" | "heading") => (font === "sans" || (font !== "serif" && slot === "heading") ? TYPST_SANS : TYPST_SERIF);
const TITLE_SCALE = { small: 0.8, normal: 1, large: 1.25 } as const;
// Typst knows these languages' hyphenation and quotes (Hindi: its shaping
// only – no hyphenation; the font is TYPST_DEVANAGARI).
const LANGUAGES = new Set(["de", "en", "fr", "pl", "pt", "ru", "zh", "es", "hi", "ko"]);
// Pictures the compiler draws.
const TYPST_IMAGES = new Set(["png", "jpg", "gif", "webp", "svg"]);

// The set and show rules of the standard look, without "#" (a document
// starts each with "#", the template library puts them in a function).
// `book`: several pages or records, where links show their address by
// default (as in the combined print view).
export function typstRules(options: PrintOptions, title: string, author: string, book = false) {
  const scale = TITLE_SCALE[options.titleSize];
  const pt = (size: number) => `${Math.round(size * scale * 10) / 10}pt`;
  const body = family(options.bodyFont, "body"),
    heading = family(options.headingFont, "heading");
  const locale = contentLocale();
  const lang = locale.split("-")[0];
  const links = options.links === "auto" && book ? "address" : options.links;
  const link =
    links === "plain"
      ? "it"
      : links === "underline"
        ? "underline(it)"
        : links === "dashed"
          ? "underline(stroke: (dash: \"dashed\"), it)"
          : links === "address"
            ? 'if type(it.dest) == str and it.dest.starts-with("http") { it + text(size: 0.8em, fill: luma(102))[ (#it.dest)] } else { it }'
            : 'text(fill: rgb("#1f3fbf"), it)';
  return [
    `set document(title: ${typstString(title)}, author: ${typstString(author)})`,
    `set page(paper: ${options.paper === "letter" ? '"us-letter"' : '"a4"'}, margin: (top: 18mm, x: 16mm, bottom: 20mm)${options.pageNumbers ? ", numbering: \"1\", number-align: center + bottom" : ""})`,
    `set text(font: (${[body, TYPST_SANS].map(typstString).join(", ")}, ${cjkFamilies(locale).join(", ")}, ${typstString(TYPST_MONO)}), size: 11pt${LANGUAGES.has(lang) ? `, lang: ${typstString(lang)}` : ""}${locale === "zh-Hant" ? ', region: "TW"' : locale === "pt-BR" ? ', region: "BR"' : ""})`,
    `set par(leading: 0.65em, spacing: 0.9em)`,
    `show heading: set text(font: (${typstString(heading)}, ${typstString(TYPST_SANS)}, ${cjkFamilies(locale).join(", ")}))`,
    `show heading: set block(above: 1.3em, below: 0.6em)`,
    `show heading.where(outlined: false, level: 1): set text(size: ${pt(20)})`,
    `show heading.where(outlined: false, level: 2): set text(size: ${pt(15)})`,
    `show heading.where(outlined: false, level: 3): set text(size: ${pt(13)})`,
    `show heading.where(outlined: false): it => block(sticky: true, it)`,
    `show heading.where(outlined: true): set text(size: ${pt(24)})`,
    `show raw: set text(font: ${typstString(TYPST_MONO)}, size: 9pt)`,
    `show raw.where(block: true): it => block(width: 100%, fill: luma(244), inset: 8pt, radius: 4pt, it)`,
    `show raw.where(block: false): it => box(fill: rgb("#87837826"), inset: (x: 3pt), outset: (y: 2.5pt), radius: 2pt, text(fill: rgb("#bd2931"), it))`,
    `show link: it => ${link}`,
    `show figure.caption: set text(size: 9pt, fill: luma(85))`,
    `set figure(numbering: none)`,
    `show figure: set block(breakable: true)`,
    `set table(stroke: 0.5pt + luma(204), inset: (x: 5pt, y: 4pt))`,
    `show table: set text(size: 9.5pt)`,
    `show table: set par(justify: false)`,
    `show footnote.entry: set text(size: 9pt)`,
  ];
}
// The helpers the walker's markup uses (lib/export-typst.ts), without "#".
export function typstHelpers(options: PrintOptions = DEFAULT_PRINT_OPTIONS) {
  const heading = family(options.headingFont, "heading");
  return [
    `let fp-placeholder(body) = text(fill: luma(85), style: "italic", body)`,
    `let fp-muted(body) = text(fill: luma(102), size: 0.9em, body)`,
    `let fp-rule() = line(length: 100%, stroke: 0.5pt + luma(204))`,
    // Pictures the compiler cannot read (lib/workers/typst-child.mjs fills
    // in the list) as placeholders.
    `let fp-broken = ()`,
    `let fp-image(path, alt: "", ..args) = if path in fp-broken { fp-placeholder[#alt ${typstText(ct("(nicht verfügbar)", "(not available)"))}] } else { image(path, alt: alt, ..args) }`,
    `let fp-picture(path) = align(center, fp-image(path, width: 100%))`,
    `let fp-task(status, mark, body) = grid(columns: (1.4em, 1fr), column-gutter: 0.1em, text(font: ${typstString(TYPST_MONO)}, fill: if status == "open" { black } else { luma(102) }, mark), if status == "cancelled" { strike(text(fill: luma(102), body)) } else if status == "done" { text(fill: luma(102), body) } else { body })`,
    `let fp-quote(body) = block(inset: (left: 1em, y: 0.2em), stroke: (left: 3pt + luma(204)), text(fill: luma(68), body))`,
    `let fp-callout(stroke, fill, title, body) = block(width: 100%, inset: (x: 1em, y: 0.7em), fill: fill, stroke: (left: 4pt + stroke))[#text(font: ${typstString(heading)}, weight: "bold", title) #parbreak() #body]`,
    `let fp-box(title, body) = block(width: 100%, inset: (x: 1em, y: 0.6em), stroke: 0.5pt + luma(204), radius: 4pt)[#text(font: ${typstString(heading)}, weight: "bold", title) #parbreak() #body]`,
    `let fp-tab(title, body, color: none) = block(inset: (left: 1em), stroke: (left: 2pt + luma(204)))[#text(font: ${typstString(heading)}, weight: "bold", if color == none { title } else { text(fill: color, title) }) #parbreak() #body]`,
    `let fp-table(columns, ..cells) = table(columns: (1fr,) * columns, ..cells)`,
    `let fp-tags(..tags) = tags.pos().map(t => box(fill: luma(235), inset: (x: 5pt, y: 2pt), outset: (y: 1pt), radius: 3pt, text(size: 9pt, t))).join(h(4pt))`,
    `let fp-properties(..rows) = table(columns: (auto, 1fr), stroke: none, inset: (x: 0pt, y: 3pt), column-gutter: 1.2em, ..rows.pos().map(r => (text(fill: luma(85), r.at(0)), r.at(1))).flatten())`,
  ];
}
// The settings and helpers every document starts with.
export function typstPreamble(options: PrintOptions, title: string, author: string, book = false) {
  return [...typstRules(options, title, author, book), ...typstHelpers(options)].map((line) => `#${line}`).join("\n");
}

// The attribution of a cover from the image library (#831).
const creditTypst = (credit: CoverCredit | null | undefined) =>
  credit
    ? `#fp-muted[${creditPieces(credit, ct)
        .map((piece) => (piece.href ? `#link(${typstString(piece.href)})[${typstText(piece.text)}]` : typstText(piece.text)))
        .join("")}]`
    : "";

// The pictures, links and block lookups of a document (the standard
// layout's and a PDF template's, #1206): pictures only through
// content.file() – what the person may read –, kept in `files` under the
// paths the markup names. `chapters`: pages that are chapters of this PDF
// (links to them jump inside it).
export function typstMedia(content: ExportContent, math = true, chapters = true) {
  const files = new Map<string, Uint8Array>();
  let svgs = 0;
  const chapterIds = new Set(chapters ? content.pages.filter((entry) => !entry.rowId).map((entry) => entry.page.id) : []);
  const image = (raw: string) => {
    const file = content.file(raw);
    if (!file) return null;
    const ext = imageExtension(file.mime);
    if (!ext || !TYPST_IMAGES.has(ext)) return null;
    const path = `/files/${file.id}.${ext}`;
    files.set(path, new Uint8Array(file.bytes.buffer, file.bytes.byteOffset, file.bytes.byteLength));
    return path;
  };
  const svg = (text: string) => {
    const path = `/pictures/${++svgs}.svg`;
    files.set(path, new TextEncoder().encode(text));
    return path;
  };
  const url = (raw: string) => {
    const target = content.readable(raw);
    if (target && chapterIds.has(target.id) && /#page=/.test(raw) && !/[&?]row=/.test(raw)) return `#p-${target.id}`;
    return exportUrl(raw, content.readable, content.pageUrl, content.fileInfo);
  };
  const context = (entry: ExportPage): TypstContext => ({
    url,
    image,
    svg,
    math,
    captionNumbers: !!entry.page.caption_numbers,
    whiteboard: (pageId) => {
      const page = content.readable(pageId);
      if (!page || page.kind !== "whiteboard") return null;
      const picture = content.boardSvg(page.id);
      return { title: page.title, image: picture ? svg(picture) : null, url: chapterIds.has(page.id) ? `#p-${page.id}` : content.pageUrl(page.id) };
    },
    linked: (source) => {
      const db = content.readable(source);
      return db && db.kind === "database" ? { title: db.title, url: chapterIds.has(db.id) ? `#p-${db.id}` : content.pageUrl(db.id) } : null;
    },
    ink: (attrs) => {
      const picture = content.ink(entry.page.id, attrs);
      return picture && { image: picture.svg ? svg(picture.svg) : null, text: picture.text };
    },
  });
  return { files, image, svg, context };
}

// The whole document as Typst, with the pictures it uses.
export function typstDocument(content: ExportContent, author: string, options: PrintOptions = DEFAULT_PRINT_OPTIONS, math = true) {
  const { files, image, svg, context } = typstMedia(content, math);
  // Several pages or records: title page, contents and chapters.
  const book = content.pages.length > 1 || !!content.space;
  // Chapter numbers like 1, 1.1, 2 from the depth of every page.
  const counters: number[] = [];
  const numbers = content.pages.map((entry) => {
    counters.length = entry.depth + 1;
    counters[entry.depth] = (counters[entry.depth] || 0) + 1;
    return counters.join(".");
  });
  const cover = (entry: ExportPage, height: string) => {
    const path = entry.cover && options.cover ? image(entry.cover) : null;
    return path ? `#align(center, fp-image(${typstString(path)}, width: 100%, height: ${height}, fit: "cover"))\n${creditTypst(entry.coverCredit)}\n\n` : "";
  };
  const chapter = (entry: ExportPage, index: number) => {
    const title = entry.title || ct("Ohne Titel", "Untitled");
    // The label of a page, for links to it (records have none).
    const label = entry.rowId ? "" : ` <p-${entry.page.id}>`;
    const number = book ? `#text(fill: luma(153))[${typstText(numbers[index])}]#h(0.4em)` : "";
    let out = book ? "#pagebreak(weak: true)\n" : "";
    out += cover(entry, book ? "5cm" : "6cm");
    out += `#heading(level: ${Math.min(6, entry.depth + 1)}, outlined: true)[${number}${typstText(title)}]${label}\n\n`;
    if (options.tags && entry.tags?.length) out += `#fp-tags(${entry.tags.map(typstString).join(", ")})\n\n`;
    // The properties with a value (an empty one says nothing on paper).
    const properties = entry.properties?.filter((p) => p.value.trim()) || [];
    if (options.properties && properties.length)
      out += `#fp-properties(${properties.map((p) => `(${typstString(p.name)}, ${typstString(p.value)})`).join(", ")},)\n\n#fp-rule()\n\n`;
    if (entry.page.kind === "whiteboard" && !entry.rowId)
      out += entry.svg
        ? `#figure(fp-image(${typstString(svg(entry.svg))}, width: 100%))`
        : `#fp-placeholder[${typstText(ct("Dieses Whiteboard ist leer.", "This whiteboard is empty."))}]`;
    else out += documentTypst(entry.body ?? entry.html, context(entry));
    return out;
  };
  const name = content.name || ct("Ohne Titel", "Untitled");
  let main = typstPreamble(options, name, author, book) + "\n\n";
  if (book) {
    const records = content.pages.every((entry) => entry.rowId);
    if (options.titlePage) {
      const date = new Date().toLocaleDateString(localeTag(contentLocale()), { year: "numeric", month: "long", day: "numeric" });
      const kind = content.space ? ct("Bereich", "Space") : records ? ct("Einträge", "Records") : ct("Seite mit Unterseiten", "Page with sub-pages");
      const pageCount = content.pages.filter((entry) => !entry.part).length;
      const count = records
        ? `${content.pages.length} ${content.pages.length === 1 ? ct("Eintrag", "record") : ct("Einträge", "records")}`
        : `${pageCount} ${pageCount === 1 ? ct("Seite", "page") : ct("Seiten", "pages")}`;
      const first = content.pages[0];
      const titleCover = options.cover && !records && content.root?.cover && first?.cover ? image(first.cover) : null;
      main +=
        `#page(numbering: none)[#align(center + horizon)[` +
        `#text(size: 9pt, tracking: 0.1em, fill: luma(102), font: ${typstString(family(options.headingFont, "heading"))})[${typstText(kind.toUpperCase())}]\n\n` +
        `#text(size: ${Math.round(30 * TITLE_SCALE[options.titleSize])}pt, weight: "bold", font: ${typstString(family(options.headingFont, "heading"))})[${typstText(name)}]\n\n` +
        (titleCover ? `#fp-image(${typstString(titleCover)}, width: 60%, height: 9cm, fit: "contain")\n\n${creditTypst(first.coverCredit)}\n\n` : "") +
        `#text(fill: luma(102))[${typstText(`${author} · ${date} · ${count}`)}]]]\n\n`;
    }
    if (options.toc) main += `#page(numbering: none)[#outline(title: [${typstText(ct("Inhalt", "Contents"))}], depth: 6)]\n\n`;
  }
  main += content.pages.map(chapter).join("\n\n");
  return { main, files: [...files.entries()] as [string, Uint8Array][], hasMath: /\$/.test(main) };
}

// Step 1, in a worker thread: the Typst document and its pictures.
export async function nativePdfSource(user: Identity, selection: NativePdfSelection, print: PrintOptions = DEFAULT_PRINT_OPTIONS, job: PoolJobOptions = {}): Promise<NativePdfSource> {
  return await offThread("export.nativePdf", [user, selection, print], () => sourceHere(user, selection, print), job);
}
async function sourceHere(user: Identity, selection: NativePdfSelection, print: PrintOptions): Promise<NativePdfSource> {
  const content = await collectExportContent(user, { ...selection, maxPages: PDF_MAX_PAGES, format: "PDF", meta: true });
  if (!content.pages.length) throw new HttpError(404, "Keine Einträge zum Exportieren.");
  const document = await withExportLookups(content, (c) => typstDocument(c, user.name, print));
  // Every formula as code: the second try when one does not compile.
  const plain = document.hasMath ? (await withExportLookups(content, (c) => typstDocument(c, user.name, print, false))).main : null;
  if (content.space) await audit(user.id, "space.pdf.export", content.space.id);
  else await audit(user.id, "page.pdf.export", content.root!.id);
  return { main: document.main, plain: plain !== document.main ? plain : null, files: document.files, name: `${exportName(content.name)}.pdf` };
}

// The compiler's limits as answers for the person.
function refusal(error: unknown): never {
  if (error instanceof TypstLimitError) {
    if (error.reason === "timeout") throw new HttpError(413, "Das PDF braucht zu lange. Bitte wähle weniger Seiten oder Einträge.");
    if (error.reason === "memory") throw new HttpError(413, "Das PDF braucht zu viel Arbeitsspeicher. Bitte wähle weniger Seiten oder Einträge.");
    throw new HttpError(503, "Die PDF-Erstellung ist auf diesem Server gerade nicht verfügbar.");
  }
  if (error instanceof TypstCompileError) {
    console.error("PDF: Typst did not compile:", error.diagnostics.filter((d) => d.severity === "error").map((d) => `${d.range} ${d.message}`).join("; "));
    throw new HttpError(500, "Das PDF ließ sich nicht erstellen.");
  }
  throw error;
}

// Both steps: the PDF as bytes, with its file name.
export async function exportNativePdf(user: Identity, selection: NativePdfSelection, print: PrintOptions = DEFAULT_PRINT_OPTIONS, job: PoolJobOptions = {}) {
  const source = await nativePdfSource(user, selection, print, job);
  let result: TypstResult;
  try {
    result = await compileTypst({ main: source.main, files: source.files, images: source.files.map(([path]) => path) }, { owner: job.owner, signal: job.signal });
  } catch (error) {
    if (!(error instanceof TypstCompileError) || !source.plain) refusal(error);
    try {
      result = await compileTypst({ main: source.plain, files: source.files, images: source.files.map(([path]) => path) }, { owner: job.owner, signal: job.signal });
    } catch (again) {
      refusal(again);
    }
  }
  if (result.pages > NATIVE_PDF_MAX_PAGES) throw new HttpError(413, `Das PDF hätte mehr als ${NATIVE_PDF_MAX_PAGES} Seiten. Bitte wähle weniger Seiten oder Einträge.`);
  return { bytes: Buffer.from(result.pdf.buffer, result.pdf.byteOffset, result.pdf.byteLength), name: source.name, pages: result.pages };
}
