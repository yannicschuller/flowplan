import { z } from "zod";
// Which toggles someone closed, per person and device (#230): a closed
// toggle stays closed after a reload. Like folded headings (#71,
// modules/ui/heading-folds.ts) this is a way of looking at the document, never part
// of it – others, exports and published pages see toggles open, as before
// (#137). Stored in localStorage under one key, one entry per person and
// document, with block ids only (no document text). A toggle without a
// block id gets one when it is closed (modules/document-model/toggle-view.ts), imported ones on
// import (modules/document-model/block-ids.ts withToggleIds). Bounded: the documents changed
// last, and a limited number of toggles per document.

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export const TOGGLE_STORAGE_KEY = "flowplan.toggles";
export const MAX_TOGGLE_DOCUMENTS = 300;
export const MAX_CLOSED_TOGGLES = 500;
// Block ids (modules/document-model/block-ids.ts); positional identities ("@12") never.
const ID = /^[A-Za-z0-9_-]{1,64}$/;

// The entry of a document: the person, the page and the record in it.
export const toggleDocumentKey = (userId: string, pageId: string, rowId?: string | null) =>
  `${userId}:${rowId ? `${pageId}/${rowId}` : pageId}`;

export function browserStorage(): StorageLike | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function readStore(storage: StorageLike | null) {
  try {
    const raw = storage?.getItem(TOGGLE_STORAGE_KEY);
    const value = raw ? JSON.parse(raw) : null;
    return z.util.isObject(value) ? value : {};
  } catch {
    return {};
  }
}

const toggleId = z.string().regex(ID);
export function readClosedToggles(storage: StorageLike | null, key: string): string[] {
  const entry = readStore(storage)[key];
  if (!z.util.isObject(entry) || !Array.isArray(entry.ids)) return [];
  return entry.ids.filter((id) => toggleId.safeParse(id).success).slice(0, MAX_CLOSED_TOGGLES);
}

export function writeClosedToggles(storage: StorageLike | null, key: string, ids: Iterable<string>, now = Date.now()) {
  if (!storage) return;
  const store = readStore(storage);
  const list = [...new Set(ids)].filter((id) => ID.test(id)).slice(0, MAX_CLOSED_TOGGLES);
  if (list.length) store[key] = { ids: list, at: now };
  else delete store[key];
  const kept = Object.entries(store)
    .filter((entry): entry is [string, { ids: unknown[]; at?: unknown }] => z.util.isObject(entry[1]) && Array.isArray(entry[1].ids))
    .sort(([, a], [, b]) => Number(b.at || 0) - Number(a.at || 0))
    .slice(0, MAX_TOGGLE_DOCUMENTS);
  try {
    if (!kept.length) storage.removeItem(TOGGLE_STORAGE_KEY);
    else storage.setItem(TOGGLE_STORAGE_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // Full or blocked storage: the toggles simply open again next time.
  }
}
