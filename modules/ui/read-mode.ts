import { useSyncExternalStore } from "react";
import type { PageMode } from "@/modules/shared/page-mode";

// Pages and records the person switched to reading or editing on this
// device (the reading mode button, Mod+Alt+E): their choice beats the
// defaults of the space and the personal setting (#938, modules/shared/page-mode.ts).
// One list of [id, "read" | "edit"], the latest switch last, at most
// MAX_PAGE_MODES. Before #938 only pages opened for reading were kept, as
// a list of ids under READ_MODE_KEY; that list becomes "read" entries the
// first time it is read.
export const PAGE_MODES_KEY = "flowplan-page-modes";
export const READ_MODE_KEY = "flowplan-read-pages";
export const MAX_PAGE_MODES = 200;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export type PageModeOverrides = Readonly<Record<string, PageMode>>;

function storage(): Store | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

// The stored list, newest last (the old list of ids is taken over).
export function loadPageModes(store: Store | null = storage()): [string, PageMode][] {
  if (!store) return [];
  try {
    const stored = store.getItem(PAGE_MODES_KEY);
    if (stored !== null) {
      const list = JSON.parse(stored);
      return Array.isArray(list)
        ? list.filter((e): e is [string, PageMode] => Array.isArray(e) && typeof e[0] === "string" && (e[1] === "read" || e[1] === "edit")).slice(-MAX_PAGE_MODES)
        : [];
    }
    const old = JSON.parse(store.getItem(READ_MODE_KEY) || "[]");
    const migrated: [string, PageMode][] = Array.isArray(old)
      ? old.filter((id): id is string => typeof id === "string").slice(-MAX_PAGE_MODES).map((id) => [id, "read"])
      : [];
    try {
      store.setItem(PAGE_MODES_KEY, JSON.stringify(migrated));
      store.removeItem(READ_MODE_KEY);
    } catch {}
    return migrated;
  } catch {
    return [];
  }
}
// Keeps the person's switch of one page or record; the list is read again
// first, so switches made in another tab in the meantime stay in it.
export function savePageMode(id: string, mode: PageMode, store: Store | null = storage()): [string, PageMode][] {
  const next = [...loadPageModes(store).filter(([x]) => x !== id), [id, mode] satisfies [string, PageMode]].slice(-MAX_PAGE_MODES);
  try {
    store?.setItem(PAGE_MODES_KEY, JSON.stringify(next));
  } catch {}
  return next;
}

// The list in the browser, shared by the page, the split view and the
// database's records.
const EMPTY: PageModeOverrides = Object.freeze({});
let current: PageModeOverrides | null = null;
const listeners = new Set<() => void>();
const asRecord = (list: [string, PageMode][]): PageModeOverrides => Object.freeze(Object.fromEntries(list));
export function pageModeOverrides(): PageModeOverrides {
  if (!current) current = asRecord(loadPageModes());
  return current;
}
export function setPageModeOverride(id: string, mode: PageMode) {
  current = asRecord(savePageMode(id, mode));
  listeners.forEach((listener) => listener());
}
// Another tab switched a page: read the list again.
function onStorage(event: StorageEvent) {
  if (event.key !== PAGE_MODES_KEY && event.key !== null) return;
  current = null;
  listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void) {
  if (!listeners.size && typeof window !== "undefined") window.addEventListener("storage", onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size && typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
}
export function usePageModeOverrides(): PageModeOverrides {
  return useSyncExternalStore(subscribe, pageModeOverrides, () => EMPTY);
}
// For tests: forget the list read so far.
export function resetPageModeOverrides() {
  current = null;
}
