import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { appRowsKeys, offlineKind, wholePictureKey } from "../lib/offline-kind";
import { smallPictureUrl, SMALL_EDGES } from "../lib/small-picture-address";
import { appOfflineFetch } from "../lib/offline-app";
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
} from "../lib/offline-store";
import { offlineMarker, refreshOffline, setOfflineBudget, setOfflineKeep, storeApp } from "../components/offline";
import { appCopyHolds } from "../lib/offline-assets";
import { GB } from "../lib/offline-keep";

const ORIGIN = "https://flowplan.example";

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
  const context: Record<string, unknown> = { self: { addEventListener() {}, location: { origin: ORIGIN } }, URL };
  runInNewContext(`${readFileSync("public/sw.js", "utf8")}\nself.offlineKind = offlineKind;`, context);
  const worker = (context.self as { offlineKind: (r: unknown, u: URL) => string | null }).offlineKind;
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
    // The app's page request and a large database's windows (lib/row-delta.ts, lib/row-window.ts).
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
  const context: Record<string, unknown> = { self: { addEventListener() {}, location: { origin: ORIGIN } }, URL, URLSearchParams };
  runInNewContext(`${readFileSync("public/sw.js", "utf8")}\nself.appRows = appRows;`, context);
  const worker = (context.self as { appRows: typeof appRowsKeys }).appRows;
  const page = "/api/pages/0b7f7c56-0f3d-4f39-8d4c-8a2b9c3d4e5f";
  for (const key of [page, `${page}?rows=window`, `${page}?rows=slim&rowsSince=4.abcdefghijklmnop`, `${page}/rows/x?rows=1`, "/api/bootstrap?rows=1"]) {
    const ours = appRowsKeys(key),
      theirs = worker(key);
    assert.equal(!!ours, !!theirs, key);
    if (!ours || !theirs) continue;
    assert.deepEqual(ours.lookups, [...theirs.lookups], key);
    for (const header of [null, "all", "delta", "window", "none"]) assert.equal(ours.keep(header), theirs.keep(header), `${key} ${header}`);
  }
  const keys = appRowsKeys(`${page}?rows=window`)!;
  // A document (no header) under its plain address, every record as ?rows=slim, a delta, a window or the properties alone never.
  assert.deepEqual([keys.keep(null), keys.keep("all"), keys.keep("delta"), keys.keep("window"), keys.keep("none")], [page, `${page}?rows=slim`, null, null, null]);
  assert.deepEqual(keys.lookups, [page, `${page}?rows=slim`]);
});

test("without a connection the small version of a picture comes from the copy, else the picture itself", async () => {
  const context: Record<string, unknown> = { self: { addEventListener() {}, location: { origin: ORIGIN } }, URL, URLSearchParams };
  const kept = new Map<string, string>();
  context.caches = { open: async () => ({ match: async (key: string) => kept.get(key) }) };
  runInNewContext(`${readFileSync("public/sw.js", "utf8")}\nself.api = { wholePictureKey, storedAnswer };`, context);
  const worker = (context.self as { api: { wholePictureKey: typeof wholePictureKey; storedAnswer: (r: unknown, c: string, k: string) => Promise<string | undefined> } }).api;
  const picture = "/api/files/0b7f7c56-0f3d-4f39-8d4c-8a2b9c3d4e5f";
  for (const edge of SMALL_EDGES) assert.equal(wholePictureKey(smallPictureUrl(picture, edge)), picture);
  for (const key of [...SMALL_EDGES.map((edge) => smallPictureUrl(picture, edge)), picture, `${picture}?rotate=90`, `${picture}/preview?small=480`, "/api/bootstrap?small=480"])
    assert.equal(worker.wholePictureKey(key), wholePictureKey(key), key);
  const ask = (key: string) => worker.storedAnswer({ mode: "no-cors" }, "flowplan-data-v1", key);
  assert.equal(await ask(`${picture}?small=480`), undefined);
  kept.set(picture, "whole");
  assert.equal(await ask(`${picture}?small=480`), "whole");
  kept.set(`${picture}?small=480`, "small");
  assert.equal(await ask(`${picture}?small=480`), "small");
  assert.equal(await ask(picture), "whole", "never a small version for the picture");

  // The iPhone and iPad app.
  const bridge = new FakeBridge();
  await enable(bridge);
  bridge.unreachable = true;
  const { fetch: answer } = appOfflineFetch(bridge, async () => text("net"), ORIGIN);
  await bridge.put("flowplan-data-v1", picture, await responseEntry(text("whole", "image/jpeg")));
  assert.equal(await (await answer(`${ORIGIN}${picture}?small=480`)).text(), "whole");
});

test("the app keeps nothing of protected pages, and what was kept before goes", async () => {
  const bridge = new FakeBridge();
  await enable(bridge);
  const page = "/api/pages/0b7f7c56-0f3d-4f39-8d4c-8a2b9c3d4e5f",
    picture = "/api/files/0b7f7c56-0f3d-4f39-8d4c-8a2b9c3d4e5f";
  const open = "/api/pages/1b7f7c56-0f3d-4f39-8d4c-8a2b9c3d4e5f";
  for (const key of [page, picture]) await bridge.put("flowplan-data-v1", key, await responseEntry(text("kept")));
  const { fetch: answer } = appOfflineFetch(
    bridge,
    async (input) => new Response("net", { headers: String(input).includes(open) ? {} : { "X-Flowplan-No-Copy": "1" } }),
    ORIGIN,
  );
  for (const asked of [`${page}?rows=window`, `${picture}?small=480`, open]) assert.equal(await (await answer(`${ORIGIN}${asked}`)).text(), "net");
  for (let i = 0; i < 50 && ((await bridge.keys("flowplan-data-v1")).join() !== open); i++) await new Promise((done) => setTimeout(done, 5));
  assert.deepEqual(await bridge.keys("flowplan-data-v1"), [open]);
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
  const cache = {
    match: async (k: string) => requests.get(k),
    put: async (k: string, r: Response) => void requests.set(k, r),
    delete: async (k: string) => requests.delete(k),
    keys: async () => [...requests.keys()].map((k) => new Request(ORIGIN + k)),
  };
  const storage = { open: async () => cache, keys: async () => ["flowplan-data-v1"], delete: async () => true, match: async () => undefined } as unknown as CacheStorage;
  const browser = await browserStore(storage).open("flowplan-data-v1");
  await browser.put("/api/bootstrap?workspace=w", text("{}"));
  assert.deepEqual(await browser.keys(), ["/api/bootstrap?workspace=w"]);
});

test("the app's page goes to the network first, keeps what it fetched and answers from the copy offline", async () => {
  const bridge = new FakeBridge();
  let network = true;
  const calls: string[] = [];
  const original = (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    if (!network) throw new TypeError("Load failed");
    return text(`{"from":"network","url":${JSON.stringify(url)}}`);
  }) as typeof fetch;
  const shim = appOfflineFetch(bridge, original, ORIGIN);
  const page = `${ORIGIN}/api/pages/p1`;

  // Off: nothing is kept, nothing answered from the copy.
  await shim.fetch(page);
  assert.equal(bridge.caches.size, 0);

  await enable(bridge);
  shim.reset();
  assert.equal(await (await shim.fetch(page)).json().then((b) => b.from), "network");
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(bridge.caches.get("flowplan-data-v1")?.has("/api/pages/p1"));
  // Writes and requests the copy has no part in pass through untouched.
  await shim.fetch(`${ORIGIN}/api/command`, { method: "POST", body: "{}" });
  await shim.fetch(`${ORIGIN}/api/search?q=x`);
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual([...bridge.caches.get("flowplan-data-v1")!.keys()], ["/api/pages/p1"]);

  network = false;
  assert.equal(await (await shim.fetch(page)).json().then((b) => b.from), "network");
  await assert.rejects(shim.fetch(`${ORIGIN}/api/pages/never-opened`), TypeError);
  await assert.rejects(shim.fetch(`${ORIGIN}/api/search?q=x`), TypeError);

  // The app's files are looked up in every build's cache.
  await bridge.put("flowplan-static-B1", "/_next/static/chunks/editor.js", await responseEntry(text("editor()", "text/javascript")));
  assert.equal(await (await shim.fetch(`${ORIGIN}/_next/static/chunks/editor.js`)).text(), "editor()");

  // A cancelled request is no reason to answer from the copy.
  const aborting = appOfflineFetch(bridge, (async () => {
    throw new DOMException("aborted", "AbortError");
  }) as typeof fetch, ORIGIN);
  await assert.rejects(aborting.fetch(page), /aborted/);

  // The stored copy of a server that is down: the copy first, no waiting.
  network = true;
  calls.length = 0;
  bridge.unreachable = true;
  const stored = await (await shim.fetch(page)).json();
  assert.equal(stored.from, "network");
  assert.deepEqual(calls, []);
});

test("pictures of the copy that fail to load are shown from it", async () => {
  const bridge = new FakeBridge();
  await enable(bridge);
  await bridge.put("flowplan-data-v1", "/api/files/f1", await responseEntry(new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/png" } })));
  const shim = appOfflineFetch(bridge, fetch, ORIGIN, () => "blob:flowplan/1");
  const img = (src: string) => {
    const element = { src, currentSrc: src, removed: [] as string[], removeAttribute(name: string) { this.removed.push(name); } };
    return element as unknown as HTMLImageElement & { removed: string[] };
  };
  const picture = img(`${ORIGIN}/api/files/f1`);
  assert.equal(await shim.image(picture), true);
  assert.equal(picture.src, "blob:flowplan/1");
  assert.deepEqual(picture.removed, ["srcset"]);
  // Once per picture; foreign pictures and ones the copy lacks stay.
  assert.equal(await shim.image(picture), false);
  assert.equal(await shim.image(img("https://elsewhere.example/a.png")), false);
  assert.equal(await shim.image(img(`${ORIGIN}/api/files/f2`)), false);
});

test("the app's files are stored through the app's bridge like into Cache Storage", async () => {
  const bridge = new FakeBridge();
  const g = globalThis as Record<string, unknown>;
  const saved = { window: g.window, fetch: g.fetch };
  g.window = { FlowplanApp: { offline: bridge }, isSecureContext: true, addEventListener() {}, dispatchEvent() {} };
  g.fetch = async (path: string) => new Response(`body of ${path}`);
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
    g.window = saved.window;
    g.fetch = saved.fetch;
  }
});

// #370/#417 in the iPhone app: the refresh fills the storage per space and
// stores the running build's files; a device the app refuses every write on
// (no room) says so – the refresh, the budget and "Keep offline" – instead
// of a copy that stands still while the settings jump back.
test("a refresh through the app's bridge, and a device without room for it", async () => {
  const bridge = new FakeBridge();
  const g = globalThis as Record<string, unknown>;
  const saved = { window: g.window, fetch: g.fetch };
  g.window = { FlowplanApp: { offline: bridge }, isSecureContext: true, addEventListener() {}, dispatchEvent() {} };
  const space = "5a1e3c2d-0000-4000-8000-000000000001";
  const page = "5a1e3c2d-0000-4000-8000-0000000000a1";
  const json = (value: unknown) => new Response(JSON.stringify(value), { headers: { "content-type": "application/json" } });
  g.fetch = async (input: string) => {
    const path = String(input);
    if (path.startsWith("/api/bootstrap")) return json({ user: { id: "u1" }, workspace: { id: "w1" }, spaces: [{ id: space }], pages: [{ id: page, space_id: space, parent_id: null }] });
    if (path.startsWith("/api/offline/changes")) return json({ now: "2026-11-22T10:00:00.000Z", full: true, pages: [page], changed: [], rows: {}, study: [] });
    if (path === "/api/offline/assets") return json({ build: "B9", version: "0.11.0", files: [{ path: "/_next/static/chunks/editor.js", size: 10 }], bytes: 10 });
    if (path === `/api/pages/${page}`) return json({ page: { id: page }, html: "<p>Hallo</p>" });
    if (path === "/") return new Response("<html></html>", { headers: { "content-type": "text/html" } });
    return new Response(`body of ${path}`);
  };
  try {
    await bridge.put("flowplan-settings", "/__flowplan-offline", await responseEntry(json({ user: "u1", since: 1, workspace: "w1" })));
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
    g.window = saved.window;
    g.fetch = saved.fetch;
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
  const context: Record<string, unknown> = {
    self: { addEventListener() {}, location: { origin: ORIGIN } },
    URL,
    fetch: async () => new Response(body, { headers: { "content-type": "application/pdf" } }),
    caches: {
      open: async () => ({
        put: async () => {
          throw new Error("NetworkError: Failed to execute 'put' on 'Cache': Cache.put() encountered a network error");
        },
        match: async () => undefined,
      }),
      match: async () => undefined,
    },
  };
  runInNewContext(`${readFileSync("public/sw.js", "utf8")}\nself.networkFirst = networkFirst;`, context);
  const networkFirst = (context.self as { networkFirst: (r: unknown, c: string, k: string) => Promise<Response> }).networkFirst;
  const request = { method: "GET", mode: "cors", url: `${ORIGIN}/api/files/0b7f7c56-0f3d-4f39-8d4c-8a2b9c3d4e5f` };
  const response = await networkFirst(request, "flowplan-data", "/api/files/0b7f7c56-0f3d-4f39-8d4c-8a2b9c3d4e5f");
  assert.equal(await response.text(), body);
});

// A large PDF shows its first page before all of it is there
// (lib/pdf-pieces.ts), also where an offline copy is kept: the answer goes to
// the page while the copy takes all of it, and the page is told. A piece of a
// file is never taken for the file, and finds the whole one offline.
test("a large file goes to the page while it is being kept, and a piece of one is not kept", async () => {
  const id = "0b7f7c56-0f3d-4f39-8d4c-8a2b9c3d4e5f";
  const size = 3 * 1024 * 1024;
  const file = new Uint8Array(size).fill(7);
  const kept: { key: string; bytes: number }[] = [];
  let release = () => {};
  const space = new Promise<void>((resolve) => (release = resolve));
  let answer: () => Response = () => new Response(null);
  const context: Record<string, unknown> = {
    self: { addEventListener() {}, location: { origin: ORIGIN } },
    URL,
    Response,
    Headers,
    fetch: async () => Object.defineProperty(answer(), "type", { value: "basic" }),
    caches: {
      open: async () => ({
        put: async (key: string, response: Response) => {
          await space;
          kept.push({ key, bytes: (await response.arrayBuffer()).byteLength });
        },
        match: async () => undefined,
      }),
      match: async () => undefined,
    },
  };
  runInNewContext(`${readFileSync("public/sw.js", "utf8")}\nself.networkFirst = networkFirst; self.fileKey = fileKey;`, context);
  const { networkFirst, fileKey } = context.self as { networkFirst: (r: unknown, c: string, k: string, a: boolean, later: (work: Promise<unknown>) => void) => Promise<Response>; fileKey: (url: URL) => string };
  const later: Promise<unknown>[] = [];
  const ask = (query = "", destination = "") => {
    const url = new URL(`${ORIGIN}/api/files/${id}${query}`);
    return networkFirst({ method: "GET", mode: "cors", destination, url: url.href }, "flowplan-data", fileKey(url), false, (work) => later.push(work));
  };
  answer = () => new Response(file, { headers: { "content-length": String(size), "x-flowplan-content": "c1" } });
  const shown = await ask();
  assert.equal(shown.headers.get("x-flowplan-kept"), "1");
  assert.equal(shown.headers.get("x-flowplan-content"), "c1");
  // The page takes the beginning and no more; the copy gets everything.
  const reader = shown.body!.getReader();
  assert.ok((await reader.read()).value!.length > 0);
  // (Settles only once the copy is done as well.)
  void reader.cancel();
  assert.deepEqual(kept, []);
  release();
  await Promise.all(later);
  assert.deepEqual(kept, [{ key: `/api/files/${id}`, bytes: size }]);
  // A picture the page shows itself is not told.
  assert.equal((await ask("", "image")).headers.get("x-flowplan-kept"), null);
  await Promise.all(later);

  answer = () => new Response(file.subarray(0, 100), { status: 206, headers: { "content-length": "100", "content-range": `bytes 0-99/${size}` } });
  const before = kept.length;
  assert.equal((await ask("?content=c1")).status, 206);
  await Promise.all(later);
  assert.equal(kept.length, before);
  assert.equal(fileKey(new URL(`${ORIGIN}/api/files/${id}?content=c1&v=2&small=480`)), `/api/files/${id}?small=480`);
});
