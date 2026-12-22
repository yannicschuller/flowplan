// Loading ahead: when someone is about to open a page or a record – the
// pointer rests on it (80 ms), a finger touches it, the keyboard focus lands
// on it – its data is loaded into the cache (modules/shared/swr-cache.ts), so the click
// shows it at once. One listener for the whole app (installPrefetch) finds
// what is about to be opened:
//   [data-prefetch-page]                 page tree, search results, lists
//   a[href*="#page="]                    links to pages in documents
//   [data-database-page] [data-row-id]   records in database views
// At most two requests at a time, none with the data saver on or on a 2G
// connection, none for notebooks (their PDFs are large) and nothing larger
// than 1.5 MB is kept. Prefetch requests say so (X-Flowplan-Prefetch): the
// server does not count them as a visit or as presence on the page.
import { elementOf } from "@/modules/ui/dom-target";
import { appCache, DOCUMENT_PERSIST_BYTES, onAppCacheClear, pageKey, recordCachePolicy, rowKey, type CachePolicy, type PolicyData } from "@/modules/shared/swr-cache";
import { parsePageLocation } from "@/modules/ui/page-location";
import { pageRequest, withPageRows } from "@/modules/database-model/ui/page-rows";

export const PREFETCH_HEADER = "X-Flowplan-Prefetch";
export const INTENT_DELAY = 80;
// A copy younger than this is not loaded again.
const FRESH_MS = 30_000;
const MAX_BYTES = 1_500_000;
const MAX_ACTIVE = 2;
const MAX_QUEUED = 8;

type Job = { pageId: string; key: string; url: string; policy: (value: PolicyData) => CachePolicy; version?: string };
type Context = {
  // How a page's data may be kept (pageCachePolicy with the workspace's pages).
  policy: (value: PolicyData) => CachePolicy;
  // The page's version as the page list knows it (updated_at), and its kind.
  page: (pageId: string) => { version: string; kind: string } | null;
  // Warms the code of a view (whiteboard, notebook …) before it is opened.
  preload?: (kind: string) => void;
};
let context: Context | null = null;
const queue: Job[] = [];
const inflight = new Map<string, Promise<unknown>>();
let active = 0;
let session: AbortController | undefined;
let stopClear: (() => void) | undefined;

export function configurePrefetch(next: Context | null) {
  stopClear?.();
  session?.abort();
  queue.length = 0;
  inflight.clear();
  context = next;
  session = next ? new AbortController() : undefined;
  stopClear = next ? onAppCacheClear(() => configurePrefetch(null)) : undefined;
}

declare global { interface Navigator { connection?: Connection } }
type Connection = { saveData?: boolean; effectiveType?: string };
// Data saver or a very slow connection: nothing is loaded ahead.
export function prefetchAllowed(connection: Connection | undefined = typeof navigator === "undefined" ? undefined : navigator.connection) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
  if (!connection) return true;
  return !connection.saveData && !/(^|-)2g$/.test(connection.effectiveType || "");
}

async function load(job: Job) {
  const signal = session?.signal;
  const cache = appCache();
  const owner = cache.owner();
  const previous = cache.get(job.key);
  if (!signal || !owner || !context?.page(job.pageId)) return;
  const response = await fetch(job.url, { signal, cache: "no-store", headers: { [PREFETCH_HEADER]: "1" } });
  if (!response.ok) return;
  const length = Number(response.headers.get("content-length") || 0);
  if (length > MAX_BYTES) {
    response.body?.cancel().catch((error) => {
      if (!signal.aborted && error?.name !== "AbortError") console.debug("Prefetch cancellation failed");
    });
    return;
  }
  const text = await response.text();
  if (text.length > MAX_BYTES) return;
  // Opening or live sync may already have replaced the snapshot while
  // this speculative request was on the wire. A revocation also wins.
  const page = context?.page(job.pageId);
  if (signal.aborted || owner !== cache.owner() || !page || page.version !== job.version || cache.get(job.key) !== previous) return;
  // A database's records as the app loads them (modules/database-model/ui/page-rows.ts).
  const value = withPageRows(JSON.parse(text), null);
  cache.set(job.key, value, { version: job.version, policy: job.policy(value), ...(value?.page?.kind === "document" && { maxBytes: DOCUMENT_PERSIST_BYTES }) });
  return value;
}

function pump() {
  while (active < MAX_ACTIVE && queue.length) {
    const job = queue.shift()!;
    active++;
    const run = Promise.allSettled([load(job)]).then(([result]) => {
      active--;
      if (inflight.get(job.key) === run) inflight.delete(job.key);
      pump();
      return result.status === "fulfilled" ? result.value : undefined;
    });
    inflight.set(job.key, run);
  }
}

function enqueue(job: Job) {
  if (!prefetchAllowed() || !appCache().owner()) return;
  if (inflight.has(job.key) || queue.some((j) => j.key === job.key)) return;
  if (appCache().fresh(job.key, job.version, FRESH_MS)) return;
  // The newest intent first; old ones fall off.
  queue.unshift(job);
  queue.length = Math.min(queue.length, MAX_QUEUED);
  pump();
}

// A request already running for this key (e.g. the page being opened was
// prefetched a moment ago): opening waits for it instead of asking twice.
export const pendingPrefetch = (key: string) => inflight.get(key);

export function prefetchPage(pageId: string) {
  const info = context?.page(pageId);
  if (!context || !info || info.kind === "notebook") return;
  context.preload?.(info.kind);
  // Workflow pages are not kept for offline use: only their code loads ahead.
  if (info.kind === "workflow") return;
  enqueue({ pageId, key: pageKey(pageId), url: pageRequest(pageId, null), policy: context.policy, version: info.version });
}

export function prefetchRecord(pageId: string, rowId: string) {
  const info = context?.page(pageId);
  if (!info) return;
  // Kept like its database (modules/shared/swr-cache.ts); nothing without a copy of it.
  if (recordCachePolicy(appCache(), pageId) === "none") return;
  enqueue({ pageId, version: info.version, key: rowKey(pageId, rowId), url: `/api/pages/${pageId}/rows/${rowId}`, policy: () => recordCachePolicy(appCache(), pageId) });
}

// What an element leads to, if anything.
export function prefetchTarget(el: Element | null): { pageId: string; rowId?: string } | null {
  if (!el) return null;
  const marked = el.closest<HTMLElement>("[data-prefetch-page]");
  if (marked?.dataset.prefetchPage)
    return { pageId: marked.dataset.prefetchPage, rowId: marked.dataset.prefetchRow || undefined };
  const record = el.closest<HTMLElement>("[data-row-id]");
  const database = record?.closest<HTMLElement>("[data-database-page]");
  if (record?.dataset.rowId && database?.dataset.databasePage)
    return { pageId: database.dataset.databasePage, rowId: record.dataset.rowId };
  const link = el.closest<HTMLAnchorElement>('a[href*="#page="]');
  if (link) {
    const target = parsePageLocation(new URL(link.href, location.href).hash);
    if (target) return { pageId: target.pageId, rowId: target.rowId };
  }
  return null;
}

function prefetchElement(el: Element | null) {
  const target = prefetchTarget(el);
  if (!target) return;
  if (target.rowId) prefetchRecord(target.pageId, target.rowId);
  else prefetchPage(target.pageId);
}

// The app-wide listener; returns its removal.
export function installPrefetch(root: Document | HTMLElement = document) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let hovered: Element | null = null;
  const over = (event: Event) => {
    if ("pointerType" in event && event.pointerType && event.pointerType !== "mouse") return;
    const el = elementOf(event.target);
    if (!el?.closest) return;
    const target = el.closest('[data-prefetch-page], [data-row-id], a[href*="#page="]');
    if (target === hovered) return;
    hovered = target;
    clearTimeout(timer);
    if (target) timer = setTimeout(() => prefetchElement(target), INTENT_DELAY);
  };
  const out = (e: Event) => {
    const related = "relatedTarget" in e && e.relatedTarget instanceof Element ? e.relatedTarget : null;
    if (hovered && related && hovered.contains(related)) return;
    hovered = null;
    clearTimeout(timer);
  };
  const touch = (e: Event) => prefetchElement(elementOf(e.target));
  const focus = (e: Event) => {
    clearTimeout(timer);
    const el = elementOf(e.target);
    timer = setTimeout(() => prefetchElement(el), INTENT_DELAY);
  };
  root.addEventListener("pointerover", over, { passive: true });
  root.addEventListener("pointerout", out, { passive: true });
  root.addEventListener("touchstart", touch, { passive: true, capture: true });
  root.addEventListener("focusin", focus);
  return () => {
    clearTimeout(timer);
    root.removeEventListener("pointerover", over);
    root.removeEventListener("pointerout", out);
    root.removeEventListener("touchstart", touch, { capture: true });
    root.removeEventListener("focusin", focus);
  };
}
