// Is a document empty – nothing but empty paragraphs? "Datenbank" on an empty
// page (use-add-page.ts, emptyPageToDatabase) trashes the page only then; the
// server checks it in the deletion's transaction (page.delete with
// onlyIfEmpty). Anything else counts as content, so a doubt keeps the page.
export function emptyDocumentHtml(html: string): boolean {
  return html.replace(/<p(?:\s[^>]*)?>(?:\s|&nbsp;|<br\s*\/?>)*<\/p>/gi, "").trim() === "";
}
