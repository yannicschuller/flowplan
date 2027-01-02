// Which requests the offline copy answers, and from which part: "static"
// (the app's own files, looked up in every build's cache) or "data" (the
// app's page, workspace, pages, records and files). Mirrors offlineKind in
// public/sw.js (tests/offline-app.test.ts compares them); lib/offline-app.ts
// uses it where no service worker runs (the iPhone and iPad app).
export type OfflineKind = "static" | "data";

export function offlineKind(
  request: { method: string; url: string; navigate?: boolean; offlineHeader?: string | null },
  origin: string,
): OfflineKind | null {
  let url: URL;
  try {
    url = new URL(request.url, origin);
  } catch {
    return null;
  }
  if (request.method.toUpperCase() !== "GET" || url.origin !== origin) return null;
  // Refreshes of the copy (components/offline.ts) store answers themselves.
  if (request.offlineHeader === "1") return null;
  if (request.navigate) return url.pathname === "/" ? "data" : null;
  const path = url.pathname;
  // Windows of a large database and its CSV export (lib/row-window.ts):
  // never kept – each window and query would be an entry of its own.
  if (/^\/api\/pages\/[^/]+\/rows$/.test(path)) return null;
  if (path.startsWith("/_next/static/") || path.startsWith("/icons/") || path === "/fonts.css" || path.startsWith("/fonts/")) return "static";
  if (path === "/api/bootstrap" || path.startsWith("/api/pages/") || path.startsWith("/api/files/")) return "data";
  return null;
}

// The app asks for pages with `?rows=…` (lib/row-delta.ts, components/
// page-rows.ts). Where such an answer is kept and looked up (mirrored by
// appRows in public/sw.js): a page that is no database answers as without
// it (no X-Flowplan-Rows) and is kept under its plain address; a database's
// answer with every record ("all") as `?rows=slim`; deltas and windows not
// at all. Offline, the plain address (the offline copy's full answer)
// comes first. null: not such a request – kept and looked up by its key.
const PAGE_EXACT = /^\/api\/pages\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function appRowsKeys(key: string): { keep: (rowsHeader: string | null) => string | null; lookups: string[] } | null {
  const [path, search = ""] = key.split("?");
  if (!PAGE_EXACT.test(path) || !new URLSearchParams(search).has("rows")) return null;
  return {
    keep: (rowsHeader) => (!rowsHeader ? path : rowsHeader === "all" ? `${path}?rows=slim` : null),
    lookups: [path, `${path}?rows=slim`],
  };
}

// A small version of a picture (`?small=480`, lib/small-picture-address.ts)
// that is not in the copy: the address of the picture itself, which the copy
// may hold ("Also store record contents and files"). Mirrored in
// public/sw.js. null: no such address.
const SMALL_PICTURE = /^(\/api\/files\/[0-9a-f-]{36})\?small=\d+$/i;
export const wholePictureKey = (key: string) => SMALL_PICTURE.exec(key)?.[1] ?? null;
