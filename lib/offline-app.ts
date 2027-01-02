// What public/sw.js does in a browser, for the iPhone and iPad app: its web
// view runs no service worker for an instance's address, so the page itself
// answers from the app's copy (lib/offline-store.ts) once offline use is on.
// - Requests the copy holds (lib/offline-kind.ts) go to the network first;
//   pages, records and files that arrive are kept, as the service worker
//   keeps them, and the copy answers when the network fails. While the app
//   shows its stored copy and has not reached the instance since (a server
//   that is down rather than no network), the copy answers first.
// - Pictures of the copy (<img src="/api/files/…">) that fail to load are
//   shown from it.
// The app's own files of a stored page load through the app's bridge
// (src/offline/loader.ts in flowplan-app), before any of this runs.
import { appRowsKeys, offlineKind, wholePictureKey } from "./offline-kind";
import {
  DATA_CACHE,
  OFFLINE_CHANGED,
  OFFLINE_MARKER,
  SETTINGS_CACHE,
  appOfflineBridge,
  appStore,
  type AppOfflineBridge,
  type OfflineStore,
} from "./offline-store";

const OFFLINE_HEADER = "x-flowplan-offline";

export type AppOfflineFetch = {
  fetch: typeof fetch;
  // Pictures that failed (the error listener).
  image: (img: HTMLImageElement) => Promise<boolean>;
};

// The fetch that answers from the copy; `original` is the browser's.
export function appOfflineFetch(
  bridge: AppOfflineBridge,
  original: typeof fetch,
  origin: string,
  createUrl: (blob: Blob) => string = (blob) => URL.createObjectURL(blob),
): AppOfflineFetch & { reset: () => void } {
  const store: OfflineStore = appStore(bridge);
  // Whose copy it is, null while offline use is off.
  const readOwner = async (): Promise<string | null> => {
    const marker = await (await store.open(SETTINGS_CACHE)).match(OFFLINE_MARKER);
    return marker ? String(((await marker.json().catch(() => null)) as { user?: unknown } | null)?.user ?? "") : null;
  };
  // Asked once and again after every change.
  let owner: Promise<string | null> | null = null;
  const on = () => (owner ??= readOwner().catch(() => null));
  const lookup = async (kind: "static" | "data", key: string) => {
    if (kind === "static") return store.match(key);
    const data = await store.open(DATA_CACHE);
    const whole = wholePictureKey(key);
    return (await data.match(key)) ?? (whole ? data.match(whole) : undefined);
  };
  // `user`: whose copy it was when the page asked. Signed out meanwhile, the
  // answer must not make the copy anew (as in public/sw.js).
  const keep = async (key: string, response: Response, user: string) => {
    try {
      await (await store.open(DATA_CACHE)).put(key, response);
      const now = await readOwner();
      if (now === null) await store.remove(DATA_CACHE);
      else if (now !== user) await (await store.open(DATA_CACHE)).delete(key);
    } catch {}
  };
  const drop = async (keys: string[]) => {
    try {
      const data = await store.open(DATA_CACHE);
      for (const key of keys) await data.delete(key);
    } catch {}
  };

  const answer: typeof fetch = async (input, init) => {
    let request: Request;
    try {
      request = new Request(input, init);
    } catch {
      return original(input, init);
    }
    const kind = offlineKind({ method: request.method, url: request.url, offlineHeader: request.headers.get(OFFLINE_HEADER) }, origin);
    const user = kind ? await on() : null;
    if (!kind || user === null) return original(input, init);
    const url = new URL(request.url);
    const key = url.pathname + url.search;
    // A page asked for with the app's records (lib/offline-kind.ts appRowsKeys).
    const rows = appRowsKeys(key);
    const stored = async () => {
      for (const lookupKey of rows ? rows.lookups : [key]) {
        const hit = await lookup(kind, lookupKey).catch(() => undefined);
        if (hit) return hit;
      }
      return undefined;
    };
    if (bridge.unreachable) {
      const hit = await stored();
      if (hit) return hit;
    }
    try {
      const response = await original(input, init);
      const keptAs = rows ? rows.keep(response.headers.get("X-Flowplan-Rows")) : key;
      // Protected pages (#950): never in the copy, and one kept earlier goes.
      if (response.headers.get("X-Flowplan-No-Copy") === "1") void drop(rows ? rows.lookups : [key, wholePictureKey(key) ?? key]);
      else if (kind === "data" && keptAs && response.ok && response.status === 200) void keep(keptAs, response.clone(), user);
      return response;
    } catch (error) {
      // Only a failed network, not a cancelled request.
      if (!(error instanceof TypeError)) throw error;
      const hit = await stored();
      if (hit) return hit;
      throw error;
    }
  };

  const tried = new WeakSet<HTMLImageElement>();
  const image = async (img: HTMLImageElement) => {
    if (tried.has(img)) return false;
    const src = img.currentSrc || img.src;
    const kind = offlineKind({ method: "GET", url: src }, origin);
    if (!kind || (await on()) === null) return false;
    tried.add(img);
    const url = new URL(src, origin);
    const stored = await lookup(kind, url.pathname + url.search).catch(() => undefined);
    if (!stored?.ok) return false;
    img.removeAttribute("srcset");
    img.src = createUrl(await stored.blob());
    return true;
  };
  return { fetch: answer, image, reset: () => (owner = null) };
}

let installed = false;
// Once per page, when the app offers its storage. Imported by
// components/offline.ts, so it is in place before the workspace loads.
export function installAppOffline() {
  if (installed || typeof window === "undefined") return;
  const bridge = appOfflineBridge();
  if (!bridge) return;
  installed = true;
  const shim = appOfflineFetch(bridge, window.fetch.bind(window), location.origin);
  window.fetch = shim.fetch;
  window.addEventListener(OFFLINE_CHANGED, shim.reset);
  document.addEventListener(
    "error",
    (event) => {
      if (event.target instanceof HTMLImageElement) void shim.image(event.target);
    },
    true,
  );
}
