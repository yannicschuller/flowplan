// Which requests the offline copy answers, and from which part: "static"
// (the app's own files, looked up in every build's cache) or "data" (the
// app's page, workspace, pages, records and files). Mirrors offlineKind in
// public/sw.js (tests/offline-app.test.ts compares them); modules/offline/offline-app.ts
// uses it where no service worker runs (the iPhone and iPad app).
import { PAGE_EXACT } from "@/modules/shared/offline-keys";
import { workspaceFragment } from "@/modules/ui/workspace-path";

// A request of a refresh of the copy (modules/offline/ui/offline.ts) carries
// this header: the copy lets it through to the network and stores the
// answer itself; the server skips presence for it. Header names are
// case-insensitive (public/sw.js and app/api/[...path]/handler.ts write
// it in lower case).
export const OFFLINE_HEADER = "X-Flowplan-Offline";
// An answer about a protected page (#950): never kept on the device, not
// even while the space is unlocked (app/api/[...path]/handler.ts withNoCopy).
export const NO_COPY_HEADER = "X-Flowplan-No-Copy";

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
  if (request.offlineHeader === "1") return null;
  if (request.navigate) return url.pathname === "/" || workspaceFragment(url.pathname, url.search) ? "data" : null;
  const path = url.pathname;
  // Windows of a large database and its CSV export (modules/api/row-window.ts):
  // never kept – each window and query would be an entry of its own.
  if (/^\/api\/pages\/[^/]+\/rows$/.test(path)) return null;
  if (path.startsWith("/assets/") || path.startsWith("/i18n/") || path.startsWith("/_next/static/") || path.startsWith("/icons/") || path === "/fonts.css" || path.startsWith("/fonts/")) return "static";
  if (path === "/api/bootstrap" || path.startsWith("/api/pages/") || path.startsWith("/api/files/")) return "data";
  return null;
}

// The app asks for pages with `?rows=…` (modules/databases/row-delta.ts,
// modules/database-model/ui/page-rows.ts). Where such an answer is kept and looked up (mirrored by
// appRows in public/sw.js): a page that is no database answers as without
// it (no X-Flowplan-Rows) and is kept under its plain address; a database's
// answer with every record ("all") as `?rows=slim`; deltas and windows not
// at all. Offline, the plain address (the offline copy's full answer)
// comes first. null: not such a request – kept and looked up by its key.
export function appRowsKeys(key: string): { keep: (rowsHeader: string | null) => string | null; lookups: string[] } | null {
  const [path, search = ""] = key.split("?");
  if (!PAGE_EXACT.test(path) || !new URLSearchParams(search).has("rows")) return null;
  return {
    keep: (rowsHeader) => (!rowsHeader ? path : rowsHeader === "all" ? `${path}?rows=slim` : null),
    lookups: [path, `${path}?rows=slim`],
  };
}
