import type { z } from "zod";
import { useSyncExternalStore } from "react";
import {
  DEFAULT_PAGE_COMMENTS,
  DEFAULT_SUBPAGE_LIST,
  pageCommentsOf,
  subpageListOf,
  type PageCommentsPlace,
  type SubpageListPref,
} from "@/modules/shared/page-layout-prefs";
import { linkedPages, NOTHING_LINKED, sameLinked, type LinkedPages } from "./linked-pages";

// "Unterseiten-Liste" (#1283) and "Seitenkommentare" (#1282,
// modules/shared/page-layout-prefs.ts) in the browser: set from the bootstrap
// (modules/app-shell/ui/workspace-app.tsx) and by the settings
// (modules/settings/ui/user/appearance.tsx); the sub-page lists
// (modules/documents/ui/page-chrome.tsx, modules/databases/ui/record-sub-pages.tsx) and the
// page's comments read them.
function store<T>(initial: T, of: (value: z.JSONType | undefined) => T) {
  const listeners = new Set<() => void>();
  let current = initial;
  return {
    get: () => current,
    set(value: z.JSONType | undefined) {
      const next = of(value);
      if (next === current) return;
      current = next;
      listeners.forEach((listener) => listener());
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const subpageList = store<SubpageListPref>(DEFAULT_SUBPAGE_LIST, subpageListOf);
export const subpageListPref = subpageList.get;
export const setSubpageListLocal = (value: z.JSONType | undefined) => subpageList.set(value);
export function useSubpageList(): SubpageListPref {
  return useSyncExternalStore(subpageList.subscribe, subpageList.get, () => DEFAULT_SUBPAGE_LIST);
}

const pageComments = store<PageCommentsPlace>(DEFAULT_PAGE_COMMENTS, pageCommentsOf);
export const pageCommentsPlace = pageComments.get;
export const setPageCommentsLocal = (value: z.JSONType | undefined) => pageComments.set(value);
export function usePageCommentsPlace(): PageCommentsPlace {
  return useSyncExternalStore(pageComments.subscribe, pageComments.get, () => DEFAULT_PAGE_COMMENTS);
}

// What the open document's text points to (modules/documents/linked-pages.ts), per
// document: the page's ("<page>") or a record's ("<database>:<record>").
// The editor's owner hands on the HTML as it loads and while it is typed
// (workspace-app for pages, modules/databases/ui/row-document.tsx for records).
const linked = new Map<string, LinkedPages>();
const linkedListeners = new Set<() => void>();
export const documentKey = (pageId: string, rowId?: string | null) => (rowId ? `${pageId}:${rowId}` : pageId);
export function publishDocumentLinks(key: string, html: string | null | undefined) {
  const next = linkedPages(html);
  const before = linked.get(key);
  if (before && sameLinked(before, next)) return;
  linked.set(key, next);
  linkedListeners.forEach((listener) => listener());
}
export function forgetDocumentLinks(key: string) {
  if (!linked.delete(key)) return;
  linkedListeners.forEach((listener) => listener());
}
export function documentLinks(key: string): LinkedPages {
  return linked.get(key) ?? NOTHING_LINKED;
}
function subscribeLinked(listener: () => void) {
  linkedListeners.add(listener);
  return () => {
    linkedListeners.delete(listener);
  };
}
export function useDocumentLinks(key: string): LinkedPages {
  return useSyncExternalStore(subscribeLinked, () => documentLinks(key), () => NOTHING_LINKED);
}
