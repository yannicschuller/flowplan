// The keys of the offline copy's data cache (path plus query) and what they
// name: a page (/api/pages/<id>), a record (/api/pages/<id>/rows/<id>) or a
// file (/api/files/<id>). The planning (modules/offline/offline-plan.ts),
// the kept items and budget (modules/shared/offline-keep.ts) and the
// refresh (modules/offline/ui/offline.ts) read keys only through these;
// public/sw.js repeats them (tests/offline-plan.test.ts compares).
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

// "…KEY": the page, record or file and anything below or after it
// (`?rows=slim`, `/study?offline=1`); "…EXACT": that answer itself.
const PAGE_KEY = new RegExp(`^/api/pages/(${UUID})(?:[/?]|$)`, "i");
export const PAGE_EXACT = new RegExp(`^/api/pages/(${UUID})$`, "i");
const ROW_KEY = new RegExp(`^/api/pages/(${UUID})/rows/(${UUID})(?:[/?]|$)`, "i");
export const ROW_EXACT = new RegExp(`^/api/pages/(${UUID})/rows/(${UUID})$`, "i");
export const FILE_KEY = new RegExp(`^/api/files/(${UUID})(?:[/?]|$)`, "i");
// Every file a stored answer refers to (images, file cells, covers).
export const FILE_REF = new RegExp(`/api/files/(${UUID})`, "gi");
export const STUDY_KEY = new RegExp(`^/api/pages/(${UUID})/study\\?offline=1$`, "i");

// What a refresh could not store (#1741): remembered in the marker
// (modules/ui/offline-marker.ts), asked for again by the next refresh and
// named in Settings → Offline & devices. One such item no longer holds up the
// whole copy: the position in the change log moves on, because the item is in
// this list instead.
export type OfflineFailed = {
  // Its key in the copy; APP_FILES (modules/offline/offline-plan.ts) for the
  // app's own files.
  url: string;
  //   server  – answered with an error (`status`)
  //   failed  – no usable answer (the connection went, a time-out)
  //   storage – the device had no room for it
  //   size    – larger than the iPhone and iPad app keeps of one answer
  reason: "server" | "failed" | "storage" | "size";
  status?: number;
  // The page a file belongs to.
  page?: string;
};

// Ids in lower case, or null when the key names no such entry.
export const pageOfKey = (key: string) => PAGE_KEY.exec(key)?.[1]?.toLowerCase() ?? null;
export const fileOfKey = (key: string) => FILE_KEY.exec(key)?.[1]?.toLowerCase() ?? null;
export function rowOfKey(key: string): { page: string; row: string } | null {
  const match = ROW_KEY.exec(key);
  return match ? { page: match[1].toLowerCase(), row: match[2].toLowerCase() } : null;
}
