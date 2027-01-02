// Which entries of a device's offline copy to fetch again and which to
// drop (components/offline.ts). Pure functions over cache keys (path plus
// query) so the plan is testable; public/sw.js repeats them for Periodic
// Background Sync (tests/offline-plan.test.ts checks both agree).
import { wholePictureKey } from "./offline-kind";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const PAGE_KEY = new RegExp(`^/api/pages/(${UUID})(?:[/?]|$)`, "i");
const PAGE_EXACT = new RegExp(`^/api/pages/(${UUID})$`, "i");
const ROW_KEY = new RegExp(`^/api/pages/(${UUID})/rows/(${UUID})(?:[/?]|$)`, "i");
const ROW_EXACT = new RegExp(`^/api/pages/(${UUID})/rows/(${UUID})$`, "i");
const FILE_KEY = new RegExp(`^/api/files/(${UUID})(?:[/?]|$)`, "i");
const FILE_REF = new RegExp(`/api/files/(${UUID})`, "gi");

export const pageUrl = (id: string) => `/api/pages/${id}`;
export const rowUrl = (pageId: string, rowId: string) => `/api/pages/${pageId}/rows/${rowId}`;
export const fileUrl = (id: string) => `/api/files/${id}`;
export const isPageKey = (key: string) => PAGE_EXACT.test(key);
export const isRowKey = (key: string) => ROW_EXACT.test(key);
export const isFileKey = (key: string) => FILE_KEY.test(key);

// Files (/api/files/<id>) a stored answer refers to: images in documents,
// file cells, covers, the page's file list.
export function fileRefs(text: string): string[] {
  return [...new Set([...text.matchAll(FILE_REF)].map((m) => m[1].toLowerCase()))];
}

export type PagePlanInput = {
  // Keys of the data cache.
  keys: string[];
  // Pages readable now and the changed ones (GET /api/offline/changes).
  readable: string[];
  changed: string[];
  // Fetch every readable page again (first copy, "Update now").
  full: boolean;
};
// Pages: new and changed ones are fetched; everything stored for a page
// that is gone or no longer readable (its records too) is dropped.
export function planPages({ keys, readable, changed, full }: PagePlanInput) {
  const allowed = new Set(readable.map((id) => id.toLowerCase()));
  const touched = new Set(changed.map((id) => id.toLowerCase()));
  const stored = new Set<string>();
  const drop: string[] = [];
  for (const key of keys) {
    const page = PAGE_KEY.exec(key)?.[1]?.toLowerCase();
    if (!page) continue;
    if (!allowed.has(page)) drop.push(key);
    else if (PAGE_EXACT.test(key)) stored.add(page);
  }
  const fetch = readable
    .filter((id) => full || !stored.has(id.toLowerCase()) || touched.has(id.toLowerCase()))
    .map(pageUrl);
  return { fetch, drop };
}

export type RecordPlanInput = {
  keys: string[];
  // Visible records per stored page (from its stored /api/pages/<id>).
  rows: Record<string, string[]>;
  // Records whose cells or document changed (GET /api/offline/changes).
  changedRows: Record<string, string[]>;
  full: boolean;
  // Also store records never opened on this device.
  includeRecords: boolean;
  // Databases kept offline (#417, lib/offline-keep.ts): their records are
  // added without includeRecords too, and before all others.
  kept?: string[];
};
// Record documents: changed ones are fetched again, records that are gone
// or hidden now are dropped; with includeRecords every record is stored,
// those of kept databases always and first.
export function planRecords({ keys, rows, changedRows, full, includeRecords, kept = [] }: RecordPlanInput) {
  const keep = new Set(kept.map((id) => id.toLowerCase()));
  const drop: string[] = [];
  const stored = new Set<string>();
  for (const key of keys) {
    const match = ROW_KEY.exec(key);
    if (!match) continue;
    const [page, row] = [match[1].toLowerCase(), match[2].toLowerCase()];
    const visible = rows[page];
    if (!visible) continue;
    if (!visible.some((id) => id.toLowerCase() === row)) drop.push(key);
    else if (ROW_EXACT.test(key)) stored.add(`${page}/${row}`);
  }
  const refresh: string[] = [];
  const first: string[] = [];
  const add: string[] = [];
  for (const [page, list] of Object.entries(rows)) {
    const changed = new Set((changedRows[page] || []).map((id) => id.toLowerCase()));
    const isKept = keep.has(page.toLowerCase());
    for (const row of list) {
      const has = stored.has(`${page.toLowerCase()}/${row.toLowerCase()}`);
      if (has && (full || changed.has(row.toLowerCase()))) refresh.push(rowUrl(page, row));
      else if (!has && isKept) first.push(rowUrl(page, row));
      else if (!has && includeRecords) add.push(rowUrl(page, row));
    }
  }
  return { refresh, add: [...first, ...add], drop };
}

export type FilePlanInput = {
  keys: string[];
  // Files referred to by the stored pages and records.
  referenced: string[];
  includeRecords: boolean;
  // Files the stored flashcard decks show (the pictures of image occlusion
  // cards): added without includeRecords too – a card without its picture
  // cannot be studied.
  cards?: string[];
  // Files of kept items (#417): added without includeRecords too, first.
  kept?: string[];
};
// Files: those no stored page refers to any more are dropped; with
// includeRecords the referred ones not yet stored are added (the cards'
// and kept items' always, kept ones first).
export function planFiles({ keys, referenced, includeRecords, cards = [], kept = [] }: FilePlanInput) {
  const keep = new Set(kept.map((id) => id.toLowerCase()));
  const wanted = new Set([...kept, ...referenced, ...cards].map((id) => id.toLowerCase()));
  const always = new Set([...cards, ...kept].map((id) => id.toLowerCase()));
  const stored = new Set<string>();
  const drop: string[] = [];
  for (const key of keys) {
    const file = FILE_KEY.exec(key)?.[1]?.toLowerCase();
    if (!file) continue;
    if (!wanted.has(file)) drop.push(key);
    // A small version of a picture seen in a list is not the picture.
    else if (!wholePictureKey(key)) stored.add(file);
  }
  const missing = [...wanted].filter((id) => !stored.has(id) && (includeRecords || always.has(id)));
  const add = [...missing.filter((id) => keep.has(id)), ...missing.filter((id) => !keep.has(id))].map(fileUrl);
  return { add, drop };
}

// Files with a new version (GET /api/offline/changes `files`, #1659): the
// stored ones are fetched again; what was made from the old content (a cut
// picture, a preview) goes.
export type ReplacedPlanInput = { keys: string[]; replaced: string[] };
export function planReplaced({ keys, replaced }: ReplacedPlanInput) {
  const changed = new Set(replaced.map((id) => id.toLowerCase()));
  const refresh: string[] = [];
  const drop: string[] = [];
  for (const key of keys) {
    const file = FILE_KEY.exec(key)?.[1]?.toLowerCase();
    if (!file || !changed.has(file)) continue;
    if (key.toLowerCase() === `/api/files/${file}`) refresh.push(key);
    else drop.push(key);
  }
  return { refresh, drop };
}

// Flashcards (docs/specs/flashcards.md §10.4): the decks the person studied
// in the last 14 days (GET /api/offline/changes `study`) are stored whole
// for studying offline – fetched again on every refresh (the learning
// state changes with each rating, which the change log does not see) and
// dropped once the deck is no longer among them.
const STUDY_KEY = new RegExp(`^/api/pages/(${UUID})/study\\?offline=1$`, "i");
export const studyUrl = (pageId: string) => `/api/pages/${pageId}/study?offline=1`;
export const isStudyKey = (key: string) => STUDY_KEY.test(key);
export type StudyPlanInput = { keys: string[]; decks: string[] };
export function planStudy({ keys, decks }: StudyPlanInput) {
  const wanted = new Set(decks.map((id) => id.toLowerCase()));
  const drop = keys.filter((key) => {
    const deck = STUDY_KEY.exec(key)?.[1]?.toLowerCase();
    return !!deck && !wanted.has(deck);
  });
  return { fetch: decks.map(studyUrl), drop };
}

// What a refresh could not store (#1741): remembered in the marker, asked for
// again by the next refresh and named in Settings → Offline & devices. One
// such item no longer holds up the whole copy: the position in the change
// log moves on, because the item is in this list instead.
export type OfflineFailed = {
  // Its key in the copy; APP_FILES for the app's own files.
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
export const APP_FILES = "/api/offline/assets";

// The changes since the last refresh plus what that refresh could not store.
type Changed = { changed: string[]; rows: Record<string, string[]>; files?: string[] };
export function withFailed<T extends Changed>(changes: T, failed: readonly { url: string }[]): T {
  const changed = new Set(changes.changed);
  const rows: Record<string, string[]> = { ...changes.rows };
  const files = new Set(changes.files ?? []);
  for (const { url } of failed) {
    const page = PAGE_EXACT.exec(url);
    const row = ROW_EXACT.exec(url);
    const file = FILE_KEY.exec(url);
    if (page) changed.add(page[1]);
    else if (row) rows[row[1]] = [...new Set([...(rows[row[1]] || []), row[2]])];
    else if (file) files.add(file[1]);
  }
  return { ...changes, changed: [...changed], rows, files: [...files] };
}
// A database that failed before and is stored now: its records may have
// changed while it was missing, so all stored ones are fetched again.
export function recoveredRows(changedRows: Record<string, string[]>, rows: Record<string, string[]>, before: readonly { url: string }[], now: readonly { url: string }[]) {
  const still = new Set(now.map((item) => item.url.toLowerCase()));
  const result = { ...changedRows };
  for (const { url } of before) {
    const page = PAGE_EXACT.exec(url)?.[1];
    if (page && rows[page] && !still.has(url.toLowerCase())) result[page] = rows[page];
  }
  return result;
}
// Whether a refresh brought the copy up to date although some items failed:
// at most a tenth of what it holds and asked for (three in a small one), and
// not every page. Items too large for the app never count – they fail each
// time – nor do files the server cannot deliver: their pages are current.
export function countsAsUpdate({ pages, others, failed }: { pages: number; others: number; failed: readonly OfflineFailed[] }) {
  if (pages > 0 && failed.filter((item) => PAGE_EXACT.test(item.url)).length >= pages) return false;
  const missed = failed.filter((item) => item.reason !== "size" && !(item.reason === "server" && FILE_KEY.test(item.url)));
  return missed.length <= Math.max(3, Math.floor((pages + others) / 10));
}

// How far a refresh is. `share` is for a bar: none until it knows which pages
// to fetch (`planned`), and never less than before although later steps
// (records, files) add to the total.
export type OfflineProgress = { done: number; total: number; share: number | null };
export function advanced(before: OfflineProgress | null, done: number, total: number, planned: boolean): OfflineProgress {
  const share = planned && total > 0 ? Math.max(before?.share ?? 0, Math.min(1, done / total)) : (before?.share ?? null);
  return { done, total, share };
}

// Visible record ids of a stored page answer (databases only).
export function pageRows(data: unknown): string[] {
  const rows = (data as { rows?: { id?: unknown }[] } | null)?.rows;
  return Array.isArray(rows) ? rows.map((r) => String(r?.id || "")).filter(Boolean) : [];
}
