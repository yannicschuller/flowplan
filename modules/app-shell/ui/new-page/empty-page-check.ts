// Before "Datenbank" on an empty page puts the page in the trash
// (use-add-page.ts, emptyPageToDatabase): is it still empty on the server –
// no text or other content and no sub-page? Another editor may have added
// some since the chips were shown. Anything but empty paragraphs counts as
// content, so a doubt keeps the page.
export function emptyDocumentHtml(html: string): boolean {
  return html.replace(/<p(?:\s[^>]*)?>(?:\s|&nbsp;|<br\s*\/?>)*<\/p>/gi, "").trim() === "";
}

export function pageStillEmpty(html: string, pages: readonly { id: string; parent_id: string | null; deleted_at?: string | null }[], pageId: string): boolean {
  return emptyDocumentHtml(html) && !pages.some((p) => p.parent_id === pageId && !p.deleted_at);
}
