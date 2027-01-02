// The files a page may use in its own content: those uploaded to it and those
// of another page linked to it (#947, lib/file-links.ts) – picked from the
// media library, or reused because the same file was uploaded again.
// For a query on `files`; takes the page's id twice.
export const PAGE_FILE = "(page_id=? OR id IN (SELECT file_id FROM file_links WHERE page_id=?))";
