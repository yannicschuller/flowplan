// Offline use on this device: copies of the app, the workspace and pages
// once enabled – in the browser's Cache Storage, served by the service
// worker, or in the iPhone and iPad app's own storage (modules/ui/offline-store.ts),
// served by the app and modules/offline/offline-app.ts. Copies are private data, so they are
// removed when offline use is switched off, on logout and for another user.
// While the app is open the copy follows the workspace (refreshOffline):
// only pages and records that changed are fetched again, pages that are
// gone or no longer readable are dropped together with their files.
import { z } from "zod";
import {
  APP_FILES,
  countsAsUpdate,
  fileRefs,
  isFileKey,
  isPageKey,
  isRowKey,
  pageRows,
  planFiles,
  planReplaced,
  planPages,
  planRecords,
  planStudy,
  isStudyKey,
  recoveredRows,
  withFailed,
  type OfflineFailed,
} from "@/modules/offline/offline-plan";
import type { OfflineChanges } from "@/modules/offline/offline-changes";
import {
  fitsQuota,
  isStaticCache,
  missingAssets,
  staleStaticCaches,
  staticCacheName,
  withoutDeployment,
  type OfflineAssets,
} from "@/modules/offline/offline-assets";
import { catalogPartAddresses } from "@/modules/i18n/catalog-parts-client";
import { installAppOffline } from "@/modules/offline/offline-app";
import { NO_COPY_HEADER, OFFLINE_HEADER } from "@/modules/offline/offline-kind";
import { fileOfKey, pageOfKey, rowOfKey } from "@/modules/shared/offline-keys";
import { DATA_CACHE, OFFLINE_CHANGED, OFFLINE_MARKER, SETTINGS_CACHE, OfflineTooLarge, appOfflineBridge, isStorageRefusal, type OfflineCache } from "@/modules/ui/offline-store";
import { browserSupported, offlineMarker, offlineSupported, store, type OfflineApp, type OfflineMarker } from "@/modules/ui/offline-marker";
import {
  byRank,
  desktopKeptPages,
  desktopOfflineWish,
  keepRank,
  keptPageIds,
  offlineBudget,
  pageBytes,
  planRelease,
  planRoom,
  planTrim,
  rowPage,
  toggleKeep,
  usageBySpace,
  type BudgetEntry,
  type KeepItem,
  type OfflinePlatform,
  type TreePage,
} from "@/modules/shared/offline-keep";
import { desktopApp, inDesktopApp } from "@/modules/ui/native-app";
import { isPendingFile, isPendingPage } from "@/modules/ui/offline-pending";
import { queueKeys } from "@/modules/offline/offline-queue";
import { PERIODIC_SYNC_TAG, disableOffline, notifyWorker, offlineGeneration, type PeriodicSyncRegistration } from "@/modules/ui/offline-disable";

export function warnRefreshFailure(cause: unknown) {
  const kind = cause instanceof Error ? cause.name
    : cause === null || z.util.isObject(cause) || Array.isArray(cause) ? "object"
    : Number.isNaN(cause) ? "number" : z.util.getParsedType(cause);
  console.warn("Offline refresh failed", kind);
}

const noCopy = (response: Response) => response.headers.get(NO_COPY_HEADER) === "1";
// Every request of a refresh: past the copy, to the network (offline-kind.ts OFFLINE_HEADER).
const refreshFetch = (url: string, init: RequestInit = {}) =>
  fetch(url, { ...init, credentials: "same-origin", headers: { [OFFLINE_HEADER]: "1" } });

// In the iPhone and iPad app the page answers from the app's copy itself.
installAppOffline();

// Which default budget applies (modules/shared/offline-keep.ts): the iPhone and iPad
// app, the desktop app, or a browser (the installed web app included).
export function offlinePlatform(): OfflinePlatform {
  if (appOfflineBridge()) return "app";
  return inDesktopApp() || !!desktopApp() ? "desktop" : "browser";
}
export const budgetOf = (marker: Pick<OfflineMarker, "budget" | "desktopLimit"> | null | undefined) =>
  offlineBudget(marker?.budget, offlinePlatform(), marker?.desktopLimit);

// The desktop app's offline bridge (desktop 1.5.0), when it has one.
export function desktopOffline() {
  const bridge = desktopApp()?.offline;
  return bridge && bridge.version === 1 && typeof bridge.pages === "function" && typeof bridge.report === "function" ? bridge : undefined;
}
// What the desktop app wants kept (null: no app, no answer in time, or an
// answer without anything usable – the last one then stays).
async function desktopWish() {
  const bridge = desktopOffline();
  if (!bridge) return null;
  try {
    const answer = await Promise.race([bridge.pages(), new Promise<null>((done) => setTimeout(() => done(null), 5000))]);
    const wish = desktopOfflineWish(answer);
    return wish && (wish.limit !== null || wish.pages.length) ? wish : null;
  } catch {
    return null;
  }
}
// Tells the desktop app where the copy stands: on or off, the items kept
// and the bytes per page – on every change of the marker and after every
// refresh. Nothing in a browser or an older app.
export async function reportDesktopOffline(marker?: OfflineMarker | null) {
  const bridge = desktopOffline();
  if (!bridge) return;
  try {
    const current = marker === undefined ? await offlineMarker() : marker;
    bridge.report({
      enabled: !!current,
      keep: (current?.keep || []).map((k) => ({ kind: k.kind, id: k.id })),
      ...(!!current?.pageBytes && { sizes: current.pageBytes }),
    });
  } catch {}
}

// Persistent storage (#417): asked for when offline use is switched on and
// on every start while it is on, so the browser does not clear the copy
// when the disk runs low. The iPhone and iPad app keeps the copy in its own
// storage, which iOS does not clear. "unknown": the browser cannot say.
export type OfflinePersistence = "persisted" | "best-effort" | "unknown";
export async function persistOffline({ ask = true }: { ask?: boolean } = {}): Promise<OfflinePersistence> {
  if (appOfflineBridge()) return "persisted";
  const storage = globalThis.navigator?.storage;
  if (!storage?.persisted) return "unknown";
  try {
    if (await storage.persisted()) return "persisted";
    if (!ask || !storage.persist) return "best-effort";
    return (await storage.persist()) ? "persisted" : "best-effort";
  } catch {
    return "unknown";
  }
}

export async function registerServiceWorker() {
  // The app serves its copy itself (and its web view has no service worker).
  if (appOfflineBridge() || !browserSupported()) return null;
  await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  return navigator.serviceWorker.ready;
}
async function writeMarker(marker: OfflineMarker) {
  await (await store().open(SETTINGS_CACHE)).put(
    OFFLINE_MARKER,
    new Response(JSON.stringify(marker), { headers: { "Content-Type": "application/json" } }),
  );
  window.dispatchEvent(new Event(OFFLINE_CHANGED));
  reportDesktopOffline(marker).catch(() => console.warn("Desktop offline report failed"));
}
async function offlineOwner(): Promise<string | null> {
  return (await offlineMarker())?.user || null;
}

// Switching offline use off cancels running refreshes (nothing they fetch is
// stored any more): modules/ui/offline-disable.ts, whose generation they read.
// Drops another person's copies, e.g. after a session expired without logout.
export async function checkOfflineOwner(userId: string) {
  const owner = await offlineOwner();
  if (owner && owner !== userId) await disableOffline();
}

export async function enableOffline(
  userId: string,
  workspaceId: string,
  onProgress: (done: number, total: number) => void,
  includeRecords = false,
) {
  await registerServiceWorker();
  const previous = await offlineMarker();
  await writeMarker({
    user: userId,
    since: previous?.user === userId ? previous.since : Date.now(),
    workspace: workspaceId,
    includeRecords: previous?.user === userId ? (previous.includeRecords ?? includeRecords) : includeRecords,
  });
  await notifyWorker();
  await persistOffline();
  // The app's files follow with the refresh: all of them, not only the
  // ones this page loaded (#47).
  const result = await refreshOffline({ full: true, onProgress });
  if (result.status !== "signed-out") registerPeriodicSync().catch(() => console.warn("Offline periodic sync registration failed"));
  return result;
}

// Record contents and files never opened: on or off for this device. Off
// removes them (opened ones come back the next time they are opened) –
// except those of kept items and those with changes not sent yet.
export async function setOfflineRecords(on: boolean) {
  const marker = await offlineMarker();
  if (!marker) return;
  await writeMarker({ ...marker, includeRecords: on });
  if (!on) {
    const data = await store().open(DATA_CACHE);
    const keys = await data.keys();
    const tree = await storedTree(data, marker.workspace);
    const kept = keptPageIds(marker.keep, tree.pages, tree.encrypted);
    const refs = await scanRefs(data, keys);
    const locked = lockedKeys(marker.user);
    for (const key of keys)
      if ((isRowKey(key) || isFileKey(key)) && !locked(key) && !keptKey(key, kept, refs.referrers)) await data.delete(key);
    await writeMarker({ ...((await offlineMarker()) || marker), includeRecords: false, bytes: await cacheBytes(data) });
  }
}
// The budget for record contents and files on this device (bytes, one of
// budgetChoices()). A smaller one frees the rest with the next refresh.
export async function setOfflineBudget(budget: number) {
  const marker = await offlineMarker();
  if (marker) await writeMarker({ ...marker, budget, trim: marker.trim || budget < budgetOf(marker) });
}
// "Keep offline" for a space or a page (with every page below it) on this
// device. Off: what only it kept is freed with the next refresh.
export async function setOfflineKeep(item: KeepItem, on: boolean) {
  const marker = await offlineMarker();
  if (marker) await writeMarker({ ...marker, ...toggleKeep(marker, item, on) });
}

// The page tree of the stored workspace (its bootstrap answer): which
// space each page belongs to, and the encrypted spaces.
type Tree = { pages: TreePage[]; encrypted: Set<string>; spaces: { id: string }[] };
type OfflineBootstrap = {
  user?: { id?: string };
  workspace?: { id?: string };
  pages?: TreePage[];
  spaces?: { id: string; encrypted?: number }[];
};
const identifier = z.string();
function treeOf(data: OfflineBootstrap | null): Tree {
  const pages = Array.isArray(data?.pages) ? data.pages.filter((p) => p && identifier.safeParse(p.id).success && identifier.safeParse(p.space_id).success) : [];
  const spaces = Array.isArray(data?.spaces) ? data.spaces.filter((sp) => sp && identifier.safeParse(sp.id).success) : [];
  return { pages, spaces, encrypted: new Set(spaces.filter((sp) => sp.encrypted).map((sp) => sp.id)) };
}
// Where the workspace's answer is kept: per workspace, and without one for
// the workspace the app opens first.
const bootKey = (workspace?: string) => (workspace ? `/api/bootstrap?workspace=${workspace}` : "/api/bootstrap");
async function storedTree(data: OfflineCache, workspace?: string): Promise<Tree> {
  try {
    const answer = (workspace && (await data.match(bootKey(workspace)))) || (await data.match(bootKey()));
    return treeOf(answer ? await answer.json() : null);
  } catch {
    return treeOf(null);
  }
}
// Which stored page and record answers refer to which files (file id →
// page ids; "cards" for a flashcard deck's pictures).
async function scanRefs(data: OfflineCache, keys: string[]) {
  const referrers = new Map<string, Set<string>>();
  const referenced = new Set<string>(),
    cards = new Set<string>();
  for (const key of keys) {
    if (!key.startsWith("/api/pages/") && !key.startsWith("/api/bootstrap")) continue;
    try {
      const page = isStudyKey(key) ? "cards" : (pageOfKey(key) ?? "");
      for (const ref of fileRefs((await (await data.match(key))?.text()) || "")) {
        (isStudyKey(key) ? cards : referenced).add(ref);
        if (!page) continue;
        const set = referrers.get(ref) || new Set<string>();
        set.add(page);
        referrers.set(ref, set);
      }
    } catch {}
  }
  return { referrers, referenced, cards };
}
// A record of a kept database, or a file a kept page or record refers to.
function keptKey(key: string, kept: ReadonlySet<string>, referrers: ReadonlyMap<string, ReadonlySet<string>>) {
  const page = rowPage(key);
  if (page) return kept.has(page);
  const file = fileOfKey(key);
  return !!file && [...(referrers.get(file) || [])].some((p) => kept.has(p));
}
// Entries the cleanup never drops: records and files with changes on this
// device that are not sent yet (the offline queue, its failed changes and
// conflicts) and anything of a page made offline. Their content waits in
// the queue and IndexedDB (modules/offline/ui/offline-uploads.ts), not in the copy –
// this only keeps the copy they are shown with.
function lockedKeys(userId: string): (key: string) => boolean {
  const rows = new Set<string>(),
    pages = new Set<string>(),
    files = new Set<string>();
  try {
    for (const name of Object.values(queueKeys(userId))) {
      const list = JSON.parse(localStorage.getItem(name) || "[]");
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        const change = z.util.isObject(item) && "change" in item ? item.change : item;
        if (!z.util.isObject(change)) continue;
        const pageId = identifier.safeParse(change.pageId).data;
        const rowId = identifier.safeParse(change.rowId).data;
        const fileId = identifier.safeParse(change.fileId).data;
        if (pageId !== undefined && rowId !== undefined) rows.add(`${pageId}/${rowId}`.toLowerCase());
        if (pageId !== undefined && !change.rowId) pages.add(pageId.toLowerCase());
        if (fileId !== undefined) files.add(fileId.toLowerCase());
      }
    }
  } catch {}
  return (key) => {
    const row = rowOfKey(key);
    if (row) return rows.has(`${row.page}/${row.row}`) || pages.has(row.page) || isPendingPage(row.page);
    const file = fileOfKey(key);
    return !!file && (files.has(file) || isPendingFile(file));
  };
}

async function entryBytes(response: Response | undefined) {
  if (!response) return 0;
  const length = Number(response.headers.get("content-length"));
  if (Number.isFinite(length) && length > 0) return length;
  return (await response.blob()).size;
}
async function cacheBytes(cache: OfflineCache) {
  let total = 0;
  for (const key of await cache.keys()) total += await entryBytes(await cache.match(key));
  return total;
}

class SignedOut extends Error {}

// Stores every file of the build in its own cache (flowplan-static-<build>).
// Files an older build shares (unchanged chunks keep their names) are
// copied from its cache; the others are fetched, four at a time. Once all
// are there and the stored app's page belongs to this build, the caches of
// older builds go.
export async function storeApp(
  assets: OfflineAssets,
  {
    shell,
    live,
    onStart,
    onFile,
    timeoutMs = 30_000,
  }: {
    shell: boolean;
    live: () => Promise<boolean>;
    onStart?: (missing: number) => void;
    onFile?: () => void;
    timeoutMs?: number;
  },
): Promise<OfflineApp> {
  const copies = store();
  const cache = await copies.open(staticCacheName(assets.build));
  const missing = missingAssets(assets.files, await cache.keys());
  const app: OfflineApp = {
    build: assets.build,
    version: assets.version,
    stored: assets.files.length - missing.length,
    total: assets.files.length,
    bytes: assets.bytes,
    complete: false,
    shell,
  };
  onStart?.(missing.length);
  const others = (await copies.names()).filter((name) => isStaticCache(name) && name !== staticCacheName(assets.build));
  // Unchanged files keep their names across builds, but not the deployment
  // id after them (?dpl=…, next.config.ts): an older build's copy is found
  // by the name alone.
  let index: Map<string, { name: string; key: string }> | null = null;
  const reused = async (path: string) => {
    if (!path.startsWith("/assets/") && !path.startsWith("/_next/static/")) return null;
    if (!index) {
      index = new Map();
      for (const name of others)
        for (const key of await (await copies.open(name)).keys().catch(() => [])) if (!index.has(withoutDeployment(key))) index.set(withoutDeployment(key), { name, key });
    }
    const hit = index.get(withoutDeployment(path));
    return hit ? ((await (await copies.open(hit.name)).match(hit.key)) ?? null) : null;
  };
  // Only what is neither stored nor available from an older build counts
  // against the device's room.
  const sizes = new Map(missing.map(({ path, size }) => [path, size]));
  let needed = 0;
  for (const file of missing) if (!(await reused(file.path))) needed += file.size;
  const estimate = await copies.estimate();
  if (!fitsQuota(needed, estimate)) return { ...app, space: true };
  await inQueue(
    missing.map((file) => file.path),
    async (path) => {
      try {
        if (!(await live())) return;
        const old = await reused(path);
        if (old) await cache.put(path, old);
        else {
          // Past the service worker (it would store the file a second time);
          // the browser's HTTP cache may still answer.
          const response = await refreshFetch(path, { signal: AbortSignal.timeout(timeoutMs), redirect: "error" });
          if (response.status !== 200) return;
          const bytes = await response.arrayBuffer();
          if ((path.startsWith("/assets/") || response.headers.has("content-length")) && bytes.byteLength !== sizes.get(path)) return;
          if (!(await live())) return;
          await cache.put(path, new Response(bytes, { headers: response.headers }));
        }
        app.stored++;
      } catch {
        // Counted as missing; the next refresh tries again.
      } finally {
        onFile?.();
      }
    },
  );
  app.complete = app.stored >= app.total;
  if (app.complete && shell && (copies.kind === "app" || !browserSupported()))
    for (const name of staleStaticCaches(await copies.names(), assets.build)) await copies.remove(name);
  return app;
}
// Every part of the catalogue a stored page names (its head scripts and the
// parts screens load later, modules/i18n/catalog-parts-client.ts), into the
// build's cache: screens opened first offline find their texts there. Each
// download – the answer and its body – ends after timeoutMs, so a stalled
// one cannot hold the refresh. True when all are stored. Mirrored in
// public/sw.js (tests/offline-assets.test.ts compares them).
export async function storeCatalogParts(cache: Pick<OfflineCache, "match" | "put">, html: string, { timeoutMs = 15_000 } = {}): Promise<boolean> {
  let complete = true;
  for (const address of catalogPartAddresses(html)) {
    if (await cache.match(address)) continue;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const answer = await refreshFetch(address, { signal: controller.signal });
      if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
      const body = await answer.arrayBuffer();
      await cache.put(address, new Response(body, { status: answer.status, headers: answer.headers }));
    } catch {
      complete = false;
    } finally {
      clearTimeout(timer);
    }
  }
  return complete;
}
// The answer only counts as JSON from a valid session: a 401 or a sign-in
// page (an expired session) must never replace the stored copy.
async function fetchJson(url: string) {
  const response = await refreshFetch(url, { cache: "no-store" });
  if (response.status === 401) throw new SignedOut();
  if (!response.ok) return { response, text: null };
  if (!(response.headers.get("content-type") || "").includes("application/json")) throw new SignedOut();
  return { response, text: await response.text() };
}
const stored = (response: Response, text: string) =>
  new Response(text, { status: response.status, statusText: response.statusText, headers: response.headers });

// A few requests at a time keep the server responsive.
async function inQueue(urls: string[], work: (url: string) => Promise<void>) {
  const queue = [...urls];
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let url = queue.shift(); url; url = queue.shift()) await work(url);
    }),
  );
}

// "done": the copy is up to date, `failed` names the few items that could
// not be stored (modules/offline/offline-plan.ts countsAsUpdate). "incomplete": too much
// is missing, or the server was not reached.
// "storage": the device took nothing – not even the workspace or the
// marker (modules/ui/offline-store.ts OfflineRefused): too little room for the copy.
export type RefreshResult = {
  status: "done" | "incomplete" | "signed-out" | "disabled" | "busy" | "storage";
  fetched: number;
  dropped: number;
  failed?: OfflineFailed[];
};
let running: Promise<RefreshResult> | null = null;
// A refresh of this tab started or ended (#644): Settings → Offline &
// devices shows a run it did not start itself, e.g. the one on opening.
export const OFFLINE_SYNC = "flowplan-offline-sync";
export const offlineRefreshing = () => !!running;
// How the last refresh of this tab ended, whoever started it (another tab's
// says nothing about this one); null: none yet.
let lastRun: RefreshResult["status"] | "failed" | null = null;
export const offlineLastRun = () => lastRun;
const syncChanged = () => {
  if (globalThis.window !== undefined) window.dispatchEvent(new Event(OFFLINE_SYNC));
};
// Brings the device copy up to date. Without full only what changed since
// the last refresh is fetched (GET /api/offline/changes); full fetches every
// readable page again (first copy, "Update now").
// `again`: a refresh already running read the settings before a change
// (budget, kept items, #417) – one more follows it.
export function refreshOffline(
  options: { full?: boolean; again?: boolean; onProgress?: (done: number, total: number) => void } = {},
): Promise<RefreshResult> {
  if (!offlineSupported()) return Promise.resolve({ status: "disabled", fetched: 0, dropped: 0 });
  if (running && options.again) return running.catch(() => console.warn("Previous offline refresh failed")).then(() => refreshOffline({ ...options, again: false }));
  if (running) return running;
  const run = async () => {
    // One refresh at a time across tabs and the service worker.
    const locks = navigator.locks;
    if (!locks) return refreshNow(options);
    return await locks.request("flowplan-offline-refresh", { ifAvailable: true }, (lock): RefreshResult | Promise<RefreshResult> =>
      lock ? refreshNow(options) : { status: "busy", fetched: 0, dropped: 0 },
    );
  };
  running = run()
    .then(
      (result) => {
        if (result.status !== "busy") lastRun = result.status;
        return result;
      },
      (error) => {
        lastRun = "failed";
        throw error;
      },
    )
    .finally(() => {
      running = null;
      syncChanged();
      reportDesktopOffline().catch(() => console.warn("Desktop offline report failed"));
    });
  syncChanged();
  return running;
}

async function refreshNow({
  full = false,
  onProgress,
}: {
  full?: boolean;
  onProgress?: (done: number, total: number) => void;
}): Promise<RefreshResult> {
  const result: RefreshResult = { status: "done", fetched: 0, dropped: 0 };
  // What could not be stored, by key.
  const missed = new Map<string, OfflineFailed>();
  const miss = (url: string, reason: OfflineFailed["reason"], extra: Partial<OfflineFailed> = {}) => {
    missed.set(url, { url, reason, ...extra });
  };
  const missedBy = (url: string, cause: unknown, extra?: Partial<OfflineFailed>) =>
    miss(url, cause instanceof OfflineTooLarge ? "size" : isStorageRefusal(cause) ? "storage" : "failed", extra);
  const marker = await offlineMarker();
  if (!marker) return { ...result, status: "disabled" };
  const started = offlineGeneration();
  const live = async () => started === offlineGeneration() && (await offlineOwner()) === marker.user;
  let done = 0,
    total = 3;
  const progress = () => onProgress?.(done, total);
  progress();
  try {
    // A valid session for the same person first.
    const workspace = marker.workspace || "";
    const boot = await fetchJson(bootKey(workspace));
    done++;
    if (!boot.text) return { ...result, status: "incomplete" };
    const bootData: OfflineBootstrap = JSON.parse(boot.text);
    if (bootData.user?.id !== marker.user) {
      await disableOffline();
      return { ...result, status: "disabled" };
    }
    const workspaceId = workspace || String(bootData.workspace?.id || "");
    const since = full || !marker.cursor ? "" : `&since=${encodeURIComponent(marker.cursor)}`;
    const changesAnswer = await fetchJson(`/api/offline/changes?workspace=${workspaceId}${since}`);
    done++;
    if (!changesAnswer.text) return { ...result, status: "incomplete" };
    const answer: OfflineChanges = JSON.parse(changesAnswer.text);
    // What the last run could not store counts as changed (#1741).
    const before = marker.failed || [];
    const changes = withFailed(answer, before);
    const everything = full || changes.full;
    // The app's files of the running build (one small list).
    const assetsAnswer = await fetchJson("/api/offline/assets").catch((error) => {
      if (error instanceof SignedOut) throw error;
      return null;
    });
    done++;
    const assets: OfflineAssets | null = assetsAnswer?.text ? JSON.parse(assetsAnswer.text) : null;
    // No list (an older server, a failed request): the copy is not complete.
    // An empty one (a development server without a build) has nothing to store.
    if (!assets) miss(APP_FILES, "failed", assetsAnswer ? { reason: "server", status: assetsAnswer.response.status } : {});
    // A new release: the app's page is stored again with its new files.
    const newBuild = !!assets?.files?.length && (marker.app?.build !== assets.build || !marker.app?.shell);
    if (!(await live())) return { ...result, status: "disabled" };
    const copies = store();
    const data = await copies.open(DATA_CACHE);
    await data.put(bootKey(workspaceId), stored(boot.response, boot.text));
    if (!workspace) await data.put(bootKey(), stored(boot.response, boot.text));
    const drop = async (key: string) => {
      if (await data.delete(key)) result.dropped++;
    };
    // A stored copy the device cannot read or remove right now must not end
    // the run: it is planned again by the next one.
    const sweep = async (list: string[]) => {
      for (const key of list) await drop(key).catch(() => console.warn("Offline entry removal failed"));
    };
    const sizeOf = async (key: string) => {
      try {
        return await entryBytes(await data.match(key));
      } catch {
        return 0;
      }
    };
    // 1. Pages: new and changed ones, drop the ones gone.
    let keys = await data.keys();
    const pages = planPages({ keys, readable: changes.pages, changed: changes.changed, full: everything });
    await sweep(pages.drop);
    total += pages.fetch.length;
    progress();
    const fetchInto = async (url: string) => {
      try {
        const answer = await fetchJson(url);
        if (answer.text !== null && noCopy(answer.response)) await drop(url);
        else if (answer.text !== null) {
          if (await live()) await data.put(url, stored(answer.response, answer.text));
          result.fetched++;
        } else if ([403, 404, 410, 423].includes(answer.response.status)) await drop(url);
        else miss(url, "server", { status: answer.response.status });
      } catch (error) {
        if (error instanceof SignedOut) throw error;
        missedBy(url, error);
        // Too large now: the old content is not shown as the current one.
        if (error instanceof OfflineTooLarge) await sweep([url]);
      }
      done++;
      progress();
    };
    await inQueue(pages.fetch, fetchInto);
    if (!(await live())) return { ...result, status: "disabled" };
    // Stage the root in memory. The previous shell remains usable until
    // every file, including lazy chunks and catalogue parts, is present.
    let staged: Response | undefined;
    const rootDue = everything || newBuild || pages.fetch.length > 0 || pages.drop.length > 0 || before.some((item) => item.url === "/");
    // Without the build's list the root waits for the next run: it carries
    // the page tree, and the position in the change log moves on.
    if (rootDue && !assets) miss("/", "failed");
    if (assets?.files?.length && rootDue) {
      total++;
      try {
        const response = await refreshFetch("/", { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(30_000) });
        const html = response.ok && !noCopy(response) ? await response.text() : "";
        if (html.includes('data-signed-out=""')) throw new SignedOut();
        const build = response.headers.get("X-Flowplan-Build");
        const statics = await copies.open(staticCacheName(assets.build));
        const sameBuild = build ? build === assets.build : !assets.files.some(({ path }) => path.startsWith("/assets/"));
        if (html && sameBuild && (await live()) && (await storeCatalogParts(statics, html))) {
          staged = stored(response, html);
        } else miss("/", response.ok ? "failed" : "server", response.ok ? {} : { status: response.status });
      } catch (error) {
        if (error instanceof SignedOut) throw error;
        missedBy("/", error);
      }
      done++;
      progress();
    }

    let app = marker.app;
    if (assets?.files?.length) {
      app = await storeApp(assets, {
        shell: marker.app?.build === assets.build && !!marker.app?.shell,
        live,
        onStart: (missing) => {
          total += missing;
          progress();
        },
        onFile: () => {
          done++;
          progress();
        },
      });
      if (!(await live())) return { ...result, status: "disabled" };
      if (staged && app.complete) {
        try {
          await data.put("/", staged);
          app.shell = true;
        } catch (error) {
          missedBy("/", error);
        }
      } else if (staged) miss("/", app.space ? "storage" : "failed");
      if (!app.shell) app.complete = false;
      // Too little room is no reason to ask for the pages again and again.
      if (!app.complete && !app.space) miss(APP_FILES, "failed");
    }

    // 2. Record documents of the stored databases. Kept items (#417) come
    // first: their records and files are stored even when never opened,
    // ahead of "Also store record contents and files", within the budget.
    keys = await data.keys();
    const rows: Record<string, string[]> = {};
    for (const key of keys.filter(isPageKey)) {
      const id = pageOfKey(key)!;
      try {
        rows[id] = pageRows(await (await data.match(key))?.json());
      } catch (error) {
        // Its changed records are not planned now: with the page in the list
        // the next run fetches it and them again (recoveredRows).
        missedBy(key, error);
      }
    }
    const includeRecords = !!marker.includeRecords;
    const tree = treeOf(bootData);
    // The person's own items, then the pages the desktop app wants kept
    // (desktop 1.5.0, "Available offline"): those are kept alone, without
    // the pages below them, after the person's and before everything else.
    const personal = keptPageIds(marker.keep, tree.pages, tree.encrypted);
    const wish = await desktopWish();
    const desktopPages = wish ? desktopKeptPages(wish.pages, tree.pages, tree.encrypted, personal) : desktopKeptPages(marker.desktopPages || [], tree.pages, tree.encrypted, personal);
    const desktopSet = new Set(desktopPages);
    const kept = new Set([...personal, ...desktopPages]);
    const rank = keepRank(personal, desktopSet);
    const desktopLimit = wish?.limit ?? marker.desktopLimit;
    const budget = budgetOf({ budget: marker.budget, desktopLimit });
    // The desktop app's limit went down while nothing was chosen here.
    const lowered = budget < budgetOf(marker);
    const locked = lockedKeys(marker.user);
    const records = planRecords({ keys, rows, changedRows: recoveredRows(changes.rows, rows, before, [...missed.values()]), full: everything, includeRecords, kept: [...kept] });
    records.add = byRank(records.add, (url) => rank([rowPage(url) || ""]));
    await sweep(records.drop);
    total += records.refresh.length;
    progress();
    await inQueue(records.refresh, fetchInto);
    // What counts against the budget: the records and files of kept items,
    // and with "Also store record contents and files" all of them.
    keys = await data.keys();
    let refs = await scanRefs(data, keys);
    // Switched off since the last refresh: what only those items kept goes.
    const released = marker.released || [];
    // Pages the desktop app no longer wants: freed like a released item.
    const desktopReleased = (marker.desktopPages || []).filter((id) => !kept.has(id));
    if ((released.length || desktopReleased.length) && !includeRecords) {
      const freed = new Set([...keptPageIds(released, tree.pages, tree.encrypted), ...desktopReleased]);
      for (const key of planRelease({ keys, released: freed, kept, referrers: refs.referrers, locked })) await drop(key);
      keys = await data.keys();
      refs = await scanRefs(data, keys);
    }
    const budgeted = new Map<string, BudgetEntry>();
    let used = 0;
    const count = (key: string, size: number) => {
      const isKept = keptKey(key, kept, refs.referrers);
      if (!isKept && !includeRecords) return;
      budgeted.set(key, { key, size, kept: isKept, locked: locked(key) });
      used += size;
    };
    if (includeRecords || kept.size)
      for (const key of keys.filter((k) => isRowKey(k) || isFileKey(k))) count(key, await sizeOf(key));
    const forget = async (key: string) => {
      const entry = budgeted.get(key);
      if (entry) {
        budgeted.delete(key);
        used -= entry.size;
      }
      await drop(key);
    };
    // A smaller budget chosen since the last refresh: the rest goes,
    // outside kept items first (otherwise nothing stored is taken away).
    if (marker.trim || lowered) for (const key of planTrim(budgeted.values(), budget)) await forget(key);
    // Room for one more entry: within the budget – a kept one by dropping
    // entries outside kept items – and within the browser's room.
    const room = async (size: number, isKept: boolean, counted: boolean) => {
      if (counted) {
        const plan = planRoom({ entries: budgeted.values(), used, budget, size, kept: isKept });
        if (!plan.fits) return false;
        for (const key of plan.drop) await forget(key);
      }
      return fitsQuota(size, await copies.estimate());
    };
    if (records.add.length) {
      total += records.add.length;
      progress();
      await inQueue(records.add, async (url) => {
        const isKept = kept.has(rowPage(url) || "");
        // Full: nothing more unless a kept record can make room.
        if (used < budget || (isKept && [...budgeted.values()].some((e) => !e.kept && !e.locked))) {
          const before = result.fetched;
          await fetchInto(url);
          if (result.fetched > before) {
            const size = await sizeOf(url);
            if (await room(size, isKept, true)) {
              budgeted.set(url, { key: url, size, kept: isKept });
              used += size;
            } else await drop(url);
          }
        } else {
          done++;
          progress();
        }
      });
    }

    // 2b. Flashcards: the decks studied in the last 14 days, whole (an
    // older server sends no list: nothing changes).
    let others = records.refresh.length + records.add.length;
    if (Array.isArray(changes.study)) {
      others += changes.study.length;
      keys = await data.keys();
      const study = planStudy({ keys, decks: changes.study });
      await sweep(study.drop);
      total += study.fetch.length;
      progress();
      await inQueue(study.fetch, fetchInto);
    }

    // 3. Files: drop the ones no stored page refers to, add the others –
    // those of kept items first.
    keys = await data.keys();
    refs = await scanRefs(data, keys);
    const keptFiles = [...refs.referrers].filter(([, pages]) => [...pages].some((p) => kept.has(p))).map(([file]) => file);
    const keptFileSet = new Set(keptFiles);
    for (const entry of budgeted.values()) if (isFileKey(entry.key) && keptKey(entry.key, kept, refs.referrers)) entry.kept = true;
    const files = planFiles({ keys, referenced: [...refs.referenced], includeRecords, cards: [...refs.cards], kept: keptFiles });
    files.add = byRank(files.add, (url) => rank(refs.referrers.get(url.slice("/api/files/".length).toLowerCase()) || []));
    for (const key of files.drop) await forget(key);
    // Stored files with a new version (#1659) once more, first; without
    // room for it the old content goes, never shown as the current one.
    const replaced = planReplaced({ keys: await data.keys(), replaced: changes.files ?? [] });
    for (const key of replaced.drop) await forget(key);
    const stale = new Set(replaced.refresh);
    files.add = [...replaced.refresh, ...files.add.filter((url) => !stale.has(url))];
    others += files.add.length;
    if (files.add.length) {
      total += files.add.length;
      progress();
      await inQueue(files.add, async (url) => {
        const id = fileOfKey(url) ?? "";
        const page = [...(refs.referrers.get(id) || [])].find((p) => p !== "cards");
        const named = page ? { page } : {};
        try {
          const isKept = keptFileSet.has(id);
          // A flashcard deck's pictures without "Also store …": outside the budget.
          const counted = isKept || includeRecords;
          if (!counted || used < budget || (isKept && [...budgeted.values()].some((e) => !e.kept && !e.locked))) {
            const response = await refreshFetch(url, { cache: "no-store" });
            if (response.status === 401) throw new SignedOut();
            const length = Number(response.headers.get("content-length")) || 0;
            // A file of a protected page (#950), e.g. one an open page refers to.
            if (response.ok && noCopy(response)) {
              await response.body?.cancel();
              await forget(url);
            } else if (length && response.ok && copies.maxEntry && length > copies.maxEntry) {
              // The iPhone and iPad app never keeps it: not read at all.
              await response.body?.cancel();
              miss(url, "size", named);
            } else if (!response.ok || (length && !(await room(length, isKept, counted)))) {
              await response.body?.cancel();
              if (!response.ok && ![403, 404, 410, 423].includes(response.status)) miss(url, "server", { status: response.status, ...named });
            } else {
              const blob = await response.blob();
              if ((length || (await room(blob.size, isKept, counted))) && (await live())) {
                await data.put(url, new Response(blob, { status: response.status, headers: response.headers }));
                if (counted) {
                  used -= budgeted.get(url)?.size ?? 0;
                  budgeted.set(url, { key: url, size: blob.size, kept: isKept });
                  used += blob.size;
                }
                result.fetched++;
                stale.delete(url);
              }
            }
          }
          if (stale.has(url)) await forget(url);
        } catch (error) {
          if (error instanceof SignedOut) throw error;
          missedBy(url, error, named);
          // Too large now: the old content is not shown as the current one.
          if (stale.has(url) && error instanceof OfflineTooLarge) await forget(url).catch(() => console.warn("Offline entry removal failed"));
        }
        done++;
        progress();
      });
    }
    if (!(await live())) return { ...result, status: "disabled" };
    // Storage per space, for Settings → Offline & devices.
    const sizes: [string, number][] = [];
    for (const key of await data.keys()) sizes.push([key, await sizeOf(key)]);
    const spaceOf = new Map(tree.pages.map((p) => [p.id.toLowerCase(), p.space_id]));
    const fileOwner = new Map([...refs.referrers].map(([file, pages]) => [file, [...pages].find((p) => kept.has(p)) || [...pages][0]]));
    const pageCount = sizes.filter(([key]) => isPageKey(key)).length;
    const current = (await offlineMarker()) || marker;
    // Released items are handled now (with "Also store …" on there is
    // nothing to free); ones switched off meanwhile stay for the next run.
    const handled = released;
    const failed = [...missed.values()];
    const updated = countsAsUpdate({ pages: changes.pages.length, others, failed });
    await writeMarker({
      ...current,
      workspace: workspaceId,
      pages: pageCount,
      bytes: sizes.reduce((sum, [, size]) => sum + size, 0),
      budgetUsed: used,
      spaces: usageBySpace({ sizes, spaceOf, fileOwner }),
      pageBytes: desktopOffline() ? pageBytes({ sizes, fileOwner }) : undefined,
      desktopPages: desktopOffline() ? desktopPages : undefined,
      desktopLimit: desktopOffline() ? (desktopLimit ?? undefined) : undefined,
      released: (current.released || []).filter((item) => !handled.some((h) => h.kind === item.kind && h.id === item.id)),
      // The budget chosen meanwhile may be smaller again.
      trim: current.budget === marker.budget ? undefined : current.trim,
      ...(!!app && { app }),
      // The position always moves on: what failed is in the list, so nothing
      // is skipped and nothing stored is fetched again for it (#1741). The
      // date only when the copy is up to date but for a few items.
      cursor: changes.now,
      failed: failed.length ? failed : undefined,
      ...(updated && { lastRefresh: Date.now() }),
    });
    if (app?.shell && app.complete && browserSupported()) {
      const build = document.querySelector<HTMLMetaElement>('meta[name="flowplan-build"]')?.content;
      if (build === app.build) navigator.serviceWorker.controller?.postMessage({ type: "flowplan-build-ready", build });
    }
    return {
      ...result,
      status: updated ? "done" : failed.some((item) => item.reason === "storage") ? "storage" : "incomplete",
      ...(failed.length > 0 && { failed }),
    };
  } catch (error) {
    if (error instanceof SignedOut) return { ...result, status: "signed-out" };
    if (error instanceof TypeError) return { ...result, status: "incomplete" };
    // The workspace's answer or the marker was refused (#417): in the
    // iPhone and iPad app, which refuses those only for room, the copy stood
    // still without a word – settings unsaved, the app's files of the new
    // build never stored.
    if (isStorageRefusal(error)) return { ...result, status: "storage" };
    throw error;
  } finally {
    // Switched off meanwhile: nothing fetched may stay behind.
    if (started !== offlineGeneration() || !(await offlineMarker().catch(() => {
      console.warn("Offline marker unavailable during cleanup");
      return null;
    }))) {
      const copies = store();
      await copies.remove(DATA_CACHE).catch(() => console.warn("Offline cache removal failed"));
      for (const name of await copies.names().catch(() => [])) if (isStaticCache(name)) await copies.remove(name).catch(() => console.warn("Offline cache removal failed"));
    }
  }
}

// Periodic Background Sync (installed apps in Chromium browsers): the
// service worker refreshes the copy now and then while the app is closed
// (switching it off: modules/ui/offline-disable.ts).
declare global {
  interface Permissions {
    query(descriptor: { name: "periodic-background-sync" }): Promise<PermissionStatus>;
  }
}
export async function registerPeriodicSync() {
  if (!browserSupported() || appOfflineBridge()) return false;
  try {
    const registration: PeriodicSyncRegistration = await navigator.serviceWorker.ready;
    if (!registration.periodicSync) return false;
    const status = await navigator.permissions.query({ name: "periodic-background-sync" });
    if (status.state !== "granted") return false;
    await registration.periodicSync.register(PERIODIC_SYNC_TAG, { minInterval: 6 * 60 * 60 * 1000 });
    return true;
  } catch {
    return false;
  }
}
