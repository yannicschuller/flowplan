import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { Window } from "happy-dom";
import { z } from "zod";
import { appRowsKeys, offlineKind } from "../modules/offline/offline-kind";
import { appOfflineFetch } from "../modules/offline/offline-app";
import {
  appStore,
  browserStore,
  entryResponse,
  fromBase64,
  isStorageRefusal,
  OfflineRefused,
  responseEntry,
  toBase64,
  type AppOfflineBridge,
  type StoredEntry,
} from "../modules/ui/offline-store";
import { refreshOffline, setOfflineBudget, setOfflineKeep, storeApp } from "../modules/offline/ui/offline";
import { offlineMarker } from "../modules/ui/offline-marker";
import { appCopyHolds } from "../modules/offline/offline-assets";
import { GB } from "../modules/shared/offline-keep";
import { pageOrigin } from "./helpers/page-origin";

const ORIGIN = "https://flowplan.example";

function installGlobals(window: EventTarget, fetch: Awaited<ReturnType<typeof pageOrigin>>["fetch"]) {
  const before = ["window", "fetch"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  Object.assign(globalThis, { window });
  Object.defineProperty(globalThis, "fetch", { configurable: true, writable: true, value: fetch });
  return () => {
    for (const [key, descriptor] of before) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  };
}

class WorkerScope extends EventTarget {
  location = { origin: ORIGIN };
  offlineKind?: (request: { method: string; mode: string; headers: Pick<Headers, "get"> }, url: URL) => ReturnType<typeof offlineKind>;
  appRows?: typeof appRowsKeys;
  networkFirst?: (request: Pick<Request, "method" | "mode" | "url">, cache: string, key: string) => Promise<Response>;
}

// The app's side of the bridge, in memory (flowplan-app keeps it in files).
class FakeBridge implements AppOfflineBridge {
  version = 1;
  copy = false;
  unreachable = false;
  caches = new Map<string, Map<string, StoredEntry>>();
  refuse = (_cache: string, _key: string) => false;
  async names() {
    return [...this.caches.keys()];
  }
  async keys(cache: string) {
    return [...(this.caches.get(cache)?.keys() || [])];
  }
  async match(cache: string | null, key: string) {
    if (cache !== null) return this.caches.get(cache)?.get(key) ?? null;
    for (const entries of this.caches.values()) if (entries.has(key)) return entries.get(key)!;
    return null;
  }
  async put(cache: string, key: string, entry: StoredEntry) {
    if (this.refuse(cache, key)) return false;
    if (!this.caches.has(cache)) this.caches.set(cache, new Map());
    this.caches.get(cache)!.set(key, JSON.parse(JSON.stringify(entry)));
    return true;
  }
  async delete(cache: string, key: string) {
    return !!this.caches.get(cache)?.delete(key);
  }
  async remove(cache: string) {
    return this.caches.delete(cache);
  }
  async estimate() {
    return { quota: 1e9, usage: 0 };
  }
}
const text = (body: string, type = "application/json") => new Response(body, { headers: { "content-type": type } });
const enable = async (bridge: FakeBridge) =>
  bridge.put("flowplan-settings", "/__flowplan-offline", await responseEntry(text(JSON.stringify({ user: "u1", since: 1 }))));

test("the page asks for the same requests the service worker answers", () => {
  const context = { self: new WorkerScope(), URL };
  runInNewContext(`${readFileSync("public/sw.js", "utf8")}\nself.offlineKind = offlineKind;`, context);
  const worker = context.self.offlineKind;
  if (!worker) throw new Error("Missing service worker request classifier");
  const cases: { method?: string; url: string; navigate?: boolean; header?: string }[] = [
    { url: "/" , navigate: true },
    { url: "/settings", navigate: true },
    { url: "/_next/static/chunks/a.js" },
    { url: "/fonts.css" },
    { url: "/fonts/sans.woff2" },
    { url: "/icons/icon-192.png" },
    { url: "/api/bootstrap?workspace=w" },
    { url: "/api/pages/0b7f7c56-0f3d-4f39-8d4c-8a2b9c3d4e5f/rows/0b7f7c56-0f3d-4f39-8d4c-8a2b9c3d4e5f" },
    { url: "/api/files/0b7f7c56-0f3d-4f39-8d4c-8a2b9c3d4e5f?thumb=1" },
    { url: "/api/command", method: "POST" },
    { url: "/api/pages/x", method: "POST" },
    { url: "/api/search?q=a" },
    { url: "/api/bootstrap", header: "1" },
    // The app's page request and a large database's windows (modules/databases/row-delta.ts, modules/api/row-window.ts).
    { url: "/api/pages/0b7f7c56-0f3d-4f39-8d4c-8a2b9c3d4e5f?rows=window&rowsSince=3.abcdefghijklmnop" },
    { url: "/api/pages/0b7f7c56-0f3d-4f39-8d4c-8a2b9c3d4e5f/rows?view=v&offset=200&limit=200" },
    { url: "/api/pages/0b7f7c56-0f3d-4f39-8d4c-8a2b9c3d4e5f/rows?format=csv&view=v" },
    { url: "https://elsewhere.example/_next/static/chunks/a.js" },
  ];
  for (const c of cases) {
    const url = new URL(c.url, ORIGIN);
    const request = {
      method: c.method || "GET",
      mode: c.navigate ? "navigate" : "cors",
      headers: { get: (name: string) => (name.toLowerCase() === "x-flowplan-offline" ? c.header ?? null : null) },
    };
    assert.equal(
      offlineKind({ method: c.method || "GET", url: url.href, navigate: c.navigate, offlineHeader: c.header ?? null }, ORIGIN),
      worker(request, url),
      c.url,
    );
  }
});

test("the app's page requests are kept and found under the same keys as by the service worker", () => {
  const context = { self: new WorkerScope(), URL, URLSearchParams };
  runInNewContext(`${readFileSync("public/sw.js", "utf8")}\nself.appRows = appRows;`, context);
  const worker = context.self.appRows;
  if (!worker) throw new Error("Missing service worker row keys");
  const page = "/api/pages/0b7f7c56-0f3d-4f39-8d4c-8a2b9c3d4e5f";
  for (const key of [page, `${page}?rows=window`, `${page}?rows=slim&rowsSince=4.abcdefghijklmnop`, `${page}/rows/x?rows=1`, "/api/bootstrap?rows=1"]) {
    const ours = appRowsKeys(key),
      theirs = worker(key);
    assert.equal(!!ours, !!theirs, key);
    if (!ours || !theirs) continue;
    assert.deepEqual(ours.lookups, [...theirs.lookups], key);
    for (const header of [null, "all", "delta", "window"]) assert.equal(ours.keep(header), theirs.keep(header), `${key} ${header}`);
  }
  const keys = appRowsKeys(`${page}?rows=window`)!;
  // A document (no header) under its plain address, every record as ?rows=slim, a delta or window never.
  assert.deepEqual([keys.keep(null), keys.keep("all"), keys.keep("delta"), keys.keep("window")], [page, `${page}?rows=slim`, null, null]);
  assert.deepEqual(keys.lookups, [page, `${page}?rows=slim`]);
});

test("entries keep status, headers and every byte", async () => {
  const bytes = new Uint8Array(70000).map((_, i) => (i * 7) % 256);
  assert.deepEqual(fromBase64(toBase64(bytes)), bytes);
  const entry = await responseEntry(new Response(bytes, { status: 200, statusText: "OK", headers: { "content-type": "image/png" } }));
  const back = entryResponse(entry);
  assert.equal(back.status, 200);
  assert.equal(back.headers.get("content-type"), "image/png");
  assert.deepEqual(new Uint8Array(await back.arrayBuffer()), bytes);
});

test("the app's store and the browser's hold the same caches under the same keys", async () => {
  const bridge = new FakeBridge();
  const store = appStore(bridge);
  const data = await store.open("flowplan-data-v1");
  await data.put("/api/pages/p1", text('{"id":"p1"}'));
  assert.deepEqual(await data.keys(), ["/api/pages/p1"]);
  assert.equal(await (await data.match("/api/pages/p1"))?.text(), '{"id":"p1"}');
  assert.equal(await store.match("/api/pages/p1").then((r) => r?.text()), '{"id":"p1"}');
  assert.deepEqual(await store.names(), ["flowplan-data-v1"]);
  assert.equal(await data.delete("/api/pages/p1"), true);
  assert.equal(await store.remove("flowplan-data-v1"), true);
  assert.deepEqual(await store.names(), []);
  // What the app refuses fails like a request.
  bridge.refuse = () => true;
  await assert.rejects(data.put("/api/pages/p2", text("{}")), /refused/);

  // The browser's Cache Storage answers with Requests; the store with keys.
  const requests = new Map<string, Response>();
  const key = (input: RequestInfo | URL) => {
    if (input instanceof Request || input instanceof URL) throw new TypeError("Expected a cache key");
    return input;
  };
  const cache: Cache = {
    match: async (k) => requests.get(key(k)),
    put: async (k, r) => { requests.set(key(k), r); },
    delete: async (k) => requests.delete(key(k)),
    keys: async () => [...requests.keys()].map((k) => new Request(ORIGIN + k)),
    matchAll: async (k) => {
      if (k === undefined) return [...requests.values()];
      const hit = requests.get(key(k));
      return hit ? [hit] : [];
    },
    add: async () => { throw new Error("Unexpected network request"); },
    addAll: async () => { throw new Error("Unexpected network requests"); },
  };
  const storage: CacheStorage = {
    open: async () => cache,
    keys: async () => ["flowplan-data-v1"],
    has: async (name) => name === "flowplan-data-v1",
    delete: async () => true,
    match: async () => undefined,
  };
  const browser = await browserStore(storage).open("flowplan-data-v1");
  await browser.put("/api/bootstrap?workspace=w", text("{}"));
  assert.deepEqual(await browser.keys(), ["/api/bootstrap?workspace=w"]);
});

test("the app's page goes to the network first, keeps what it fetched and answers from the copy offline", async () => {
  const bridge = new FakeBridge();
  let network = true;
  const calls: string[] = [];
  const original = async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input);
    calls.push(url);
    if (!network) throw new TypeError("Load failed");
    return text(`{"from":"network","url":${JSON.stringify(url)}}`);
  };
  const shim = appOfflineFetch(bridge, original, ORIGIN);
  const page = `${ORIGIN}/api/pages/p1`;
  const writes: string[] = [];
  let wrote = Promise.withResolvers<void>();
  const put = bridge.put.bind(bridge);
  bridge.put = async (cache, key, entry) => {
    const taken = await put(cache, key, entry);
    writes.push(key);
    wrote.resolve();
    return taken;
  };

  // Off: nothing is kept, nothing answered from the copy.
  await shim.fetch(page);
  assert.equal(bridge.caches.size, 0);

  await enable(bridge);
  assert.deepEqual(writes.splice(0), ["/__flowplan-offline"]);
  wrote = Promise.withResolvers<void>();
  shim.reset();
  assert.equal(await (await shim.fetch(page)).json().then((b) => b.from), "network");
  await wrote.promise;
  assert.deepEqual(writes, ["/api/pages/p1"]);
  assert.ok(bridge.caches.get("flowplan-data-v1")?.has("/api/pages/p1"));
  // Writes and requests the copy has no part in pass through untouched.
  await shim.fetch(`${ORIGIN}/api/command`, { method: "POST", body: "{}" });
  await shim.fetch(`${ORIGIN}/api/search?q=x`);
  wrote = Promise.withResolvers<void>();
  await shim.fetch(page);
  await wrote.promise;
  assert.deepEqual(writes, ["/api/pages/p1", "/api/pages/p1"]);
  assert.deepEqual([...bridge.caches.get("flowplan-data-v1")!.keys()], ["/api/pages/p1"]);

  network = false;
  assert.equal(await (await shim.fetch(page)).json().then((b) => b.from), "network");
  await assert.rejects(shim.fetch(`${ORIGIN}/api/pages/never-opened`), TypeError);
  await assert.rejects(shim.fetch(`${ORIGIN}/api/search?q=x`), TypeError);

  // The app's files are looked up in every build's cache.
  await bridge.put("flowplan-static-B1", "/_next/static/chunks/editor.js", await responseEntry(text("editor()", "text/javascript")));
  assert.equal(await (await shim.fetch(`${ORIGIN}/_next/static/chunks/editor.js`)).text(), "editor()");

  // A cancelled request is no reason to answer from the copy.
  const aborting = appOfflineFetch(bridge, async () => {
    throw new DOMException("aborted", "AbortError");
  }, ORIGIN);
  await assert.rejects(aborting.fetch(page), /aborted/);

  // The stored copy of a server that is down: the copy first, no waiting.
  network = true;
  calls.length = 0;
  bridge.unreachable = true;
  const stored = await (await shim.fetch(page)).json();
  assert.equal(stored.from, "network");
  assert.deepEqual(calls, []);
});

test("pictures of the copy that fail to load are shown from it", async (t) => {
  const bridge = new FakeBridge();
  await enable(bridge);
  await bridge.put("flowplan-data-v1", "/api/files/f1", await responseEntry(new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/png" } })));
  const shim = appOfflineFetch(bridge, fetch, ORIGIN, () => "blob:flowplan/1");
  const win = new Window({ url: ORIGIN, settings: { enableImageFileLoading: false } });
  t.after(() => win.happyDOM.close());
  const image = z.custom<HTMLImageElement>((node) => node instanceof win.HTMLImageElement);
  const img = (src: string) => {
    const element = image.parse(win.document.createElement("img"));
    element.src = src;
    return element;
  };
  const picture = img(`${ORIGIN}/api/files/f1`);
  const removal = t.mock.method(picture, "removeAttribute");
  assert.equal(await shim.image(picture), true);
  assert.equal(picture.src, "blob:flowplan/1");
  assert.deepEqual(removal.mock.calls.map((call) => call.arguments[0]), ["srcset"]);
  // Once per picture; foreign pictures and ones the copy lacks stay.
  assert.equal(await shim.image(picture), false);
  assert.equal(await shim.image(img("https://elsewhere.example/a.png")), false);
  assert.equal(await shim.image(img(`${ORIGIN}/api/files/f2`)), false);
});

test("the app's files are stored through the app's bridge like into Cache Storage", async () => {
  const bridge = new FakeBridge();
  const server = await pageOrigin((path) => new Response(`body of ${path}`));
  const restore = installGlobals(Object.assign(new EventTarget(), { FlowplanApp: { offline: bridge }, isSecureContext: true }), server.fetch);
  try {
    await bridge.put("flowplan-static-B1", "/_next/static/chunks/shared.js", await responseEntry(new Response("shared")));
    const app = await storeApp(
      { build: "B2", version: "0.7.0", files: ["shared.js", "editor.js"].map((f) => ({ path: `/_next/static/chunks/${f}`, size: 10 })), bytes: 20 },
      { shell: true, live: async () => true },
    );
    assert.equal(app.complete, true);
    assert.deepEqual(await bridge.names(), ["flowplan-static-B2"]);
    assert.equal(entryResponse((await bridge.match("flowplan-static-B2", "/_next/static/chunks/shared.js"))!).status, 200);
    assert.equal(await entryResponse((await bridge.match(null, "/_next/static/chunks/editor.js"))!).text(), "body of /_next/static/chunks/editor.js");
  } finally {
    restore();
    await server.close();
  }
});

// #370/#417 in the iPhone app: the refresh fills the storage per space and
// stores the running build's files; a device the app refuses every write on
// (no room) says so – the refresh, the budget and "Keep offline" – instead
// of a copy that stands still while the settings jump back.
test("a refresh through the app's bridge, and a device without room for it", async () => {
  const bridge = new FakeBridge();
  const space = "5a1e3c2d-0000-4000-8000-000000000001";
  const page = "5a1e3c2d-0000-4000-8000-0000000000a1";
  const server = await pageOrigin((path) => {
    if (path.startsWith("/api/bootstrap")) return Response.json({ user: { id: "u1" }, workspace: { id: "w1" }, spaces: [{ id: space }], pages: [{ id: page, space_id: space, parent_id: null }] });
    if (path.startsWith("/api/offline/changes")) return Response.json({ now: "2026-11-22T10:00:00.000Z", full: true, pages: [page], changed: [], rows: {}, study: [] });
    if (path === "/api/offline/assets") return Response.json({ build: "B9", version: "0.11.0", files: [{ path: "/_next/static/chunks/editor.js", size: 10 }], bytes: 10 });
    if (path === `/api/pages/${page}`) return Response.json({ page: { id: page }, html: "<p>Hallo</p>" });
    if (path === "/") return new Response("<html></html>", { headers: { "content-type": "text/html" } });
    return new Response(`body of ${path}`);
  });
  const restore = installGlobals(Object.assign(new EventTarget(), { FlowplanApp: { offline: bridge }, isSecureContext: true }), server.fetch);
  try {
    await bridge.put("flowplan-settings", "/__flowplan-offline", await responseEntry(Response.json({ user: "u1", since: 1, workspace: "w1" })));
    // With room: the storage per space and this build's files.
    assert.equal((await refreshOffline({ full: true })).status, "done");
    let marker = (await offlineMarker())!;
    assert.ok(marker.spaces?.[space]?.pages && marker.spaces[space].pages > 0);
    assert.equal(marker.app?.version, "0.11.0");
    assert.equal(appCopyHolds(marker.app, "B9"), true);
    await setOfflineBudget(GB);
    await setOfflineKeep({ kind: "space", id: space }, true);
    marker = (await offlineMarker())!;
    assert.equal(marker.budget, GB);
    assert.deepEqual(marker.keep, [{ kind: "space", id: space }]);

    // No room: the app refuses every write (flowplan-app policy "full").
    bridge.refuse = () => true;
    assert.equal((await refreshOffline({ full: true })).status, "storage");
    await assert.rejects(setOfflineBudget(200 * 1024 * 1024), (error) => isStorageRefusal(error) && error instanceof OfflineRefused);
    await assert.rejects(setOfflineKeep({ kind: "space", id: space }, false), isStorageRefusal);
    // Nothing changed behind the settings' back.
    marker = (await offlineMarker())!;
    assert.equal(marker.budget, GB);
    assert.deepEqual(marker.keep, [{ kind: "space", id: space }]);
  } finally {
    restore();
    await server.close();
  }
});

test("the copy holds the running build only when it is complete and of that build", () => {
  assert.equal(appCopyHolds({ build: "B2", complete: true }, "B2"), true);
  // The reporter's case: the copy is of an older release.
  assert.equal(appCopyHolds({ build: "B1", complete: true }, "B2"), false);
  assert.equal(appCopyHolds({ build: "B2", complete: false }, "B2"), false);
  assert.equal(appCopyHolds(undefined, "B2"), false);
  assert.equal(appCopyHolds({ build: "B2", complete: true }, null), false);
  assert.equal(isStorageRefusal(Object.assign(new Error("full"), { name: "QuotaExceededError" })), true);
  assert.equal(isStorageRefusal(new TypeError("Failed to fetch")), false);
});

test("a copy the browser refuses to keep doesn't fail the answer", async () => {
  const body = "%PDF-1.4 large deck";
  let refused = false;
  const context = {
    self: new WorkerScope(),
    URL,
    fetch: () => fetch(`data:application/pdf,${encodeURIComponent(body)}`),
    caches: {
      open: async () => ({
        put: async () => {
          refused = true;
          throw new Error("NetworkError: Failed to execute 'put' on 'Cache': Cache.put() encountered a network error");
        },
        match: async () => undefined,
      }),
      match: async () => undefined,
    },
  };
  runInNewContext(`${readFileSync("public/sw.js", "utf8")}\nself.networkFirst = networkFirst;`, context);
  const networkFirst = context.self.networkFirst;
  if (!networkFirst) throw new Error("Missing service worker network handler");
  const request = { method: "GET", mode: "cors" as const, url: `${ORIGIN}/api/files/0b7f7c56-0f3d-4f39-8d4c-8a2b9c3d4e5f` };
  const response = await networkFirst(request, "flowplan-data", "/api/files/0b7f7c56-0f3d-4f39-8d4c-8a2b9c3d4e5f");
  assert.equal(await response.text(), body);
  assert.equal(refused, true);
});
