// Pure file name helpers, safe to import in the browser (no node: modules).
// sanitizeFileName: a file name safe to store and to put in a download
// header; modules/files/upload-safety.ts re-exports it.

// The same name comes out when it goes through again (idempotent): no
// half of an emoji at the cut (the download's encodeURIComponent would
// throw), no space before it, no dot after leading spaces (" .htaccess").
export function sanitizeFileName(name: string, fallback = "datei") {
  let clean = name
    // As toWellFormed(), which Firefox knows only since 119.
    .replace(/\p{Surrogate}/gu, "\ufffd")
    .normalize("NFC")
    // Path separators and control characters (C0, DEL and C1).
    .replace(/[\p{Cc}/\\]/gu, "")
    // Not hidden, not "." or "..".
    .replace(/^[\s.]+/, "");
  if (clean.length > 200) clean = clean.slice(0, /[\ud800-\udbff]/.test(clean[199]) ? 199 : 200);
  return clean.trimEnd() || fallback;
}
// The same for a network drive (#1663): ".gitignore" keeps its dot, or a
// program that compares both sides would take it for another file.
export function sanitizeDriveName(name: string) {
  const clean = sanitizeFileName(name, "");
  return clean && /^\.[^.\s]/.test(name) ? `.${clean}`.slice(0, 200) : clean;
}
