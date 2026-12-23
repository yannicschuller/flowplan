// The address of an uploaded file in the browser: /api/files/<id> (or the
// one behind a share link), and with `?fileVersion=<id>` an earlier version
// of it (#1659, lib/file-versions.ts) for the viewers. What is read below
// it – the preview of a document, the annotations of a PDF – keeps the
// version.
export const VERSION_QUERY = String.raw`(?:\?fileVersion=[0-9a-f-]{36})?`;

export const versionAddress = (src: string, versionId: string | null) => (versionId ? `${src}?fileVersion=${versionId}` : src);
export const isVersionAddress = (src: string) => /[?&]fileVersion=/.test(src);

// `sub` (with a query of its own) below the file: fileSubAddress(src, "/ink").
export function fileSubAddress(src: string, sub: string) {
  const [path, query] = src.split("?");
  return `${path}${sub}${query ? `${sub.includes("?") ? "&" : "?"}${query}` : ""}`;
}
