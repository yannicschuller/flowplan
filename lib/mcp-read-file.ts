// read_file (#1932): what is in a file on a page, for an assistant – a
// picture as a picture, a PDF as the text of its pages or as pictures of
// them (scans, layouts), Office files, spreadsheets and plain text as text.
// Who may open the file in Flowplan may read it here (readableFile,
// lib/file-access.ts); nothing from encrypted spaces, whose files the
// server cannot read. Pictures lose their metadata (place, device) and are
// drawn no larger than asked for. A text comes in parts.
//
// The text of Office files and the one recognised in pictures and scans is
// the one of the search (file_texts, lib/file-text.ts).
import { open, readFile, stat } from "node:fs/promises";
import { z } from "zod";
import { HttpError } from "./auth";
import { one } from "./db";
import { requirePlaintext } from "./e2ee-server";
import { readableFile, type StoredFile } from "./file-access";
import { withViewSlot } from "./file-response";
import { officeTextNow } from "./file-text";
import { viewableMime } from "./image-view-render";
import { Parts, ToolPicture } from "./mcp-answers";
import { pdfPagesPictures, pdfPagesText } from "./pdf-pages";
import { sharpModule } from "./sharp-module";
import { contentSource } from "./storage";
import type { Identity, Page } from "./types";

// Characters of text per call.
export const READ_FILE_CHARS = 50_000;
export const READ_FILE_PICTURES = 4;
const TEXT_PAGES = 50;
const WIDTH = 1400;
const MAX_FILE_BYTES = 100 * 1024 * 1024;
const MAX_PLAIN_BYTES = 10 * 1024 * 1024;
const MAX_PIXELS = 100_000_000;
const PLAIN = /\.(txt|text|md|markdown|csv|tsv|json|jsonl|xml|ya?ml|toml|ini|log|html?|svg|srt|vtt|ics|vcf|tex|bib|sql|css|js|ts|py|sh)$/i;

export const readFileInput = z.object({
  fileId: z.uuid().describe("The file's ID: from its address /api/files/<ID>, a ::file block of read_page or list_folder"),
  as: z
    .enum(["text", "picture"])
    .optional()
    .describe("Default: pictures as picture, everything else as text. picture for a PDF draws its pages (scans, slides, forms, plans); text for a picture gives the text recognised in it"),
  page: z.number().int().min(1).max(100_000).optional().describe("PDF: the first page to read, default 1"),
  pages: z.number().int().min(1).max(TEXT_PAGES).optional().describe(`PDF: how many pages; as text default and at most ${TEXT_PAGES}, as picture default 1 and at most ${READ_FILE_PICTURES}`),
  width: z.number().int().min(200).max(2000).optional().describe(`Pictures: width in pixels, default ${WIDTH}; larger for small print`),
  offset: z.number().int().min(0).optional().describe("Texts without pages: start at this character (nextOffset of the previous call)"),
});
export const READ_FILE_DESCRIPTION =
  "Reads the content of a file on a page (an uploaded photo, scan, PDF, Office file, spreadsheet or text file): pictures as an image, PDFs as text page by page or, with as: picture, as images of the pages, Office files (docx, xlsx, pptx, odt, ods, odp, numbers, pages) and plain text files as text. " +
  "Use it when the content matters, not only the name. For a PDF start with the text; if the answer names pages without text (scans) or the layout matters, read those with as: picture. " +
  `Long texts come in parts of ${READ_FILE_CHARS.toLocaleString("en-US")} characters: nextPage or nextOffset says where to go on. You can read the files you may open in Flowplan; not video or audio.`;

type Args = z.infer<typeof readFileInput>;
type File = StoredFile & { deleted_at?: string | null };
type Facts = Record<string, unknown>;

export async function readFileContent(user: Identity, args: Args) {
  const file = (await readableFile(user, args.fileId)) as File;
  if (file.deleted_at) throw new HttpError(404, "Datei fehlt.");
  if (file.page_id) await requirePlaintext(await one<Page>("SELECT * FROM pages WHERE id=?", file.page_id));
  const path = await contentSource(file);
  const size = await stat(path).then(
    (s) => s.size,
    () => {
      throw new HttpError(404, "Datei fehlt.");
    },
  );
  const facts: Facts = { id: file.id, name: file.name, mime: file.mime, size };
  if (size > MAX_FILE_BYTES) throw new HttpError(413, "Diese Datei ist zu groß zum Lesen (höchstens 100 MB).");
  if (file.mime === "application/pdf") return args.as === "picture" ? await pdfPictures(path, facts, args) : await pdfTexts(file, path, facts, args);
  if (viewableMime(file.mime) && args.as !== "text") return await picture(path, facts, args);
  if (args.as === "picture") throw new HttpError(400, "Nur Bilder und PDF-Dateien lassen sich als Bild lesen.");
  if (viewableMime(file.mime)) {
    const recognised = await recognisedText(file.id);
    if (recognised === null) throw new HttpError(422, "In diesem Bild wurde noch kein Text erkannt, oder die Texterkennung ist aus. Lies es als Bild.");
    return part(recognised, { ...facts, recognised: true }, args.offset);
  }
  const office = await officeTextNow(file, path);
  if (office !== null) return part(office, facts, args.offset);
  if (file.mime.startsWith("text/") || file.mime === "application/json" || PLAIN.test(file.name)) {
    const text = await plainText(path, size);
    if (text !== null) return part(text, { ...facts, ...(size > MAX_PLAIN_BYTES ? { onlyFirstBytes: MAX_PLAIN_BYTES } : {}) }, args.offset);
  }
  throw new HttpError(415, "Den Inhalt dieser Dateiart kann read_file nicht lesen (nur Bilder, PDF, Office- und Textdateien).");
}

const answer = (text: string, facts: Facts) => new Parts([text, JSON.stringify(facts, null, 2)]);
// A text without pages from `offset` on.
function part(text: string, facts: Facts, offset = 0) {
  let end = Math.min(text.length, offset + READ_FILE_CHARS);
  // Never half an emoji.
  if (end < text.length && /[\ud800-\udbff]/.test(text[end - 1])) end--;
  return answer(text.slice(offset, end), { ...facts, characters: text.length, ...(offset ? { offset } : {}), ...(end < text.length ? { nextOffset: end } : {}) });
}
async function recognisedText(fileId: string) {
  const row = await one<{ text: string; status: string }>("SELECT text,status FROM file_texts WHERE file_id=?", fileId);
  return row && ["ocr", "device-ocr"].includes(row.status) && row.text.trim() ? row.text : null;
}
async function plainText(path: string, size: number) {
  const bytes = Buffer.alloc(Math.min(size, MAX_PLAIN_BYTES));
  const handle = await open(path, "r");
  try {
    await handle.read(bytes, 0, bytes.length, 0);
  } finally {
    await handle.close();
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  // Not a text, whatever the name says.
  if (bytes.includes(0)) return null;
  return new TextDecoder("utf-8").decode(bytes);
}

const noSuchPage = (page: number, total: number) => new HttpError(400, `Die Datei hat keine Seite ${page} (Seiten: ${total}).`);
async function pdfTexts(file: File, path: string, facts: Facts, args: Args) {
  const from = args.page ?? 1;
  const { total, pages } = await pdfPagesText(path, from, args.pages ?? TEXT_PAGES, READ_FILE_CHARS);
  if (from > total) throw noSuchPage(from, total);
  const last = pages[pages.length - 1].page;
  const empty = pages.filter((p) => !p.text).map((p) => p.page);
  const cut = pages.filter((p) => p.cut).map((p) => p.page);
  const more = { pageCount: total, pages: from === last ? `${from}` : `${from}-${last}`, ...(last < total ? { nextPage: last + 1 } : {}) };
  // A scan: the text recognised for the search, when there is one. It has no pages.
  if (empty.length === pages.length) {
    const recognised = await recognisedText(file.id);
    if (recognised !== null && from === 1)
      return part(recognised, { ...facts, pageCount: total, recognised: true, note: "The text was recognised in the scanned pages and may have mistakes. Use as: picture to see a page." }, args.offset);
  }
  return answer(pages.map((p) => `--- Page ${p.page} ---\n${p.text}`).join("\n\n"), {
    ...facts,
    ...more,
    ...(cut.length ? { pagesCut: cut } : {}),
    ...(empty.length ? { pagesWithoutText: empty, note: "Pages without text are probably scans or pictures: read them with as: picture." } : {}),
  });
}
async function pdfPictures(path: string, facts: Facts, args: Args) {
  const from = args.page ?? 1;
  const { total, pages } = await pdfPagesPictures(path, from, Math.min(args.pages ?? 1, READ_FILE_PICTURES), args.width ?? WIDTH);
  if (from > total) throw noSuchPage(from, total);
  const last = pages[pages.length - 1].page;
  const [first, ...rest] = pages.map((p) => ({ bytes: Buffer.from(p.bytes), mime: "image/jpeg" }));
  return new ToolPicture(
    { ...facts, pageCount: total, shown: pages.map(({ page, width, height }) => ({ page, width, height })), ...(last < total ? { nextPage: last + 1 } : {}) },
    first.bytes,
    first.mime,
    rest,
  );
}
async function picture(path: string, facts: Facts, args: Args) {
  const sharp = await sharpModule();
  if (!sharp) throw new HttpError(501, "Dieser Server kann keine Bilder verkleinern.");
  return await withViewSlot(async () => {
    try {
      const { data, info } = await sharp(await readFile(path), { limitInputPixels: MAX_PIXELS, animated: false, failOn: "error" })
        .autoOrient()
        .resize({ width: args.width ?? WIDTH, height: 3000, fit: "inside", withoutEnlargement: true })
        .flatten({ background: "#ffffff" })
        .jpeg({ quality: 85 })
        .toBuffer({ resolveWithObject: true });
      return new ToolPicture({ ...facts, width: info.width, height: info.height }, data, "image/jpeg");
    } catch {
      throw new HttpError(422, "Dieses Bild lässt sich nicht lesen; es ist vielleicht beschädigt oder zu groß.");
    }
  });
}
