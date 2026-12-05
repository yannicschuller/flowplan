// How much HTML one document may be turned into a page from on a request:
// the import of a text (command page.import) and of files (lib/importers).
// Converting HTML into the editor's state takes time in proportion to its
// elements, on the thread that answers everyone (or a worker thread, when
// one is free); without a limit one person's paste or ZIP held the whole
// instance for minutes. The limits are far above real documents (a book of
// 300 pages has some 10,000 paragraphs): 50,000 elements – paragraphs,
// headings, list items, table cells, images, links, emphasis … – and 4 MB of
// HTML.
import { HttpError } from "./auth";

export const MAX_DOCUMENT_ELEMENTS = 50_000;
export const MAX_DOCUMENT_HTML = 4_000_000;
export const DOCUMENT_TOO_LARGE =
  "Das Dokument ist zu umfangreich für eine Seite (höchstens 50.000 Absätze, Listeneinträge, Links und andere Elemente und 4 MB). Teile es auf mehrere Seiten auf.";
export const importedDocumentTooLarge = (title: string) =>
  `„${title.slice(0, 200)}“ ist zu umfangreich für eine Seite (höchstens 50.000 Absätze, Listeneinträge, Links und andere Elemente und 4 MB). Teile die Datei auf und importiere sie erneut.`;

// The elements of the HTML (their start tags), counted up to one past the
// limit – a single pass over the text, before anything is parsed.
export function documentElements(html: string, stopAfter = MAX_DOCUMENT_ELEMENTS) {
  const tag = /<[a-zA-Z]/g;
  let count = 0;
  while (count <= stopAfter && tag.exec(html)) count++;
  return count;
}
export function documentFits(html: string) {
  return html.length <= MAX_DOCUMENT_HTML && documentElements(html) <= MAX_DOCUMENT_ELEMENTS;
}
// 413 with `message` when the HTML is beyond the limits.
export function assertDocumentFits(html: string, message = DOCUMENT_TOO_LARGE) {
  if (!documentFits(html)) throw new HttpError(413, message);
}
