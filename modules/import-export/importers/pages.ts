// Apple Pages (.pages, #799) for the Word import (modules/import-export/importers/word.ts):
// a document becomes a page with what the Office preview shows of it
// (modules/files/pages-reader.ts) – headings, paragraphs, bulleted and numbered
// lists with their levels and the pictures placed in the text. Not the
// layout, tables, text boxes beside the body, headers, footers or
// footnotes. The pictures are read one by one with a cap each and their
// type sniffed from the bytes (PNG, JPEG, GIF, WebP).
import { sniffImage } from "@/modules/auth/avatars";
import { HttpError } from "@/modules/platform/http-error";
import { ct } from "@/modules/platform/content-locale";
import { PagesError, readPages, type PagesFailure } from "@/modules/files/pages-reader";
import { zipParts } from "@/modules/viewers/ooxml-zip";
import { esc, fileRef, nestedList, type ListItem } from "./html";
import { importLookup, type ImportFile } from "./types";

// One picture, all of a document's pictures together.
const IMAGE_BYTES = 20 * 1024 * 1024;
const IMAGES_BYTES = 200 * 1024 * 1024;

// (Only to stop reading; the import goes on without the pictures.)
const imageErrors = {
  tooLarge: () => new HttpError(413, ct("Die Datei konnte nicht gelesen werden.", "The file could not be read.")),
  unreadable: () => new HttpError(422, ct("Die Datei konnte nicht gelesen werden.", "The file could not be read.")),
};
const EXT = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };

// Why a Pages file in an import was not taken (German, translated by
// modules/i18n/i18n-errors.ts).
export const PAGES_LOCKED = "Pages-Dateien mit Passwort kann Flowplan nicht lesen. Entferne in Pages das Passwort (Ablage → Passwort festlegen) oder exportiere das Dokument als Word-Datei (.docx).";
export const PAGES_OLD = "Pages-Dateien aus iWork ’09 und älter kann Flowplan nicht lesen. Öffne die Datei in einer aktuellen Pages-Version und sichere sie erneut oder exportiere sie als Word-Datei (.docx).";
export const pagesSkipped = (name: string, reason: PagesFailure | null) =>
  reason === "locked"
    ? `${name}: Pages-Datei mit Passwort übersprungen.`
    : reason === "old"
      ? `${name}: Pages-Datei aus iWork ’09 übersprungen – bitte in einer aktuellen Pages-Version sichern.`
      : reason === "too-large"
        ? `${name}: Pages-Datei ist entpackt zu groß.`
        : `${name}: Pages-Datei konnte nicht gelesen werden.`;
export const pagesFailure = (cause: unknown): PagesFailure | null => (cause instanceof PagesError ? cause.reason : null);

const paragraph = (text: string) => esc(text).replace(/\n/g, "<br>");

export async function pagesToHtml(bytes: Buffer, key: string, name: string) {
  const read = await readPages(bytes);
  const files = new Map<string, ImportFile>();
  const warnings: string[] = [];
  // The pictures the text shows, read only now.
  const wanted = new Set(read.blocks.flatMap((b) => (b.type === "image" ? [b.image] : [])));
  const images = wanted.size
    ? await zipParts(bytes, (name) => (wanted.has(name) ? { max: IMAGE_BYTES } : null), { left: IMAGES_BYTES }, imageErrors).catch(() => {
        warnings.push(`${name}: Bilder des Pages-Dokuments konnten nicht gelesen werden.`);
        return null;
      })
    : new Map();
  let html = "";
  let list: ListItem[] = [];
  const flush = () => {
    if (list.length) html += nestedList(list);
    list = [];
  };
  let n = 0;
  for (const block of read.blocks) {
    if (block.type === "paragraph" && block.list) {
      // A bulleted list right after a numbered one (or the reverse) is a
      // list of its own.
      const top = list.findLast((item) => item.level === 0);
      if (block.level === 0 && top && top.ordered !== (block.list === "number")) flush();
      list.push({ level: block.level, ordered: block.list === "number", html: paragraph(block.text) });
      continue;
    }
    flush();
    if (block.type === "heading") html += `<h${block.level}>${paragraph(block.text)}</h${block.level}>`;
    else if (block.type === "paragraph") html += `<p>${paragraph(block.text)}</p>`;
    else if (block.type === "image") {
      const data = images?.get(block.image)?.data;
      const mime = data && sniffImage(data);
      if (!data || !mime) continue;
      const fileKey = `${key}/image-${++n}.${importLookup(EXT, mime)}`;
      files.set(fileKey, { key: fileKey, name: block.image.slice(block.image.lastIndexOf("/") + 1), mime, data });
      html += `<p><img src="${fileRef(fileKey)}" alt=""></p>`;
    }
  }
  flush();
  if (read.truncated) warnings.push(`${name}: Das Pages-Dokument ist sehr umfangreich, nur der Anfang wurde übernommen.`);
  if (read.fallback) warnings.push(`${name}: Der Text des Pages-Dokuments konnte nicht gelesen werden, nur sein Vorschaubild wurde übernommen.`);
  return { html, files, warnings };
}
