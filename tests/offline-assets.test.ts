import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import * as assets from "../modules/offline/offline-assets";
import { buildOfflineAssets, readBuildId, versionLabel } from "../modules/offline/offline-assets-server";
import { storeApp } from "../modules/offline/ui/offline";
import type { OfflineApp } from "../modules/ui/offline-marker";

// Only public client assets listed by the Start packager can go offline.
function fakeBuild(buildId?: string) {
  const dir = mkdtempSync(join(tmpdir(), "offline-assets-"));
  mkdirSync(join(dir, "client/assets"), { recursive: true });
  const assets = [
    ["assets/main-0abc.js", 100],
    ["assets/base-1def.css", 20],
    ["assets/font-1ryv.woff2", 30],
    ["assets/pdf.worker.min-35m0.mjs", 70],
    ["assets/a space.png", 5],
  ] as const;
  for (const [name, size] of assets) writeFileSync(join(dir, "client", name), "x".repeat(size));
  writeFileSync(join(dir, "client/assets/main-0abc.js.map"), "private");
  writeFileSync(join(dir, "start-build.json"), JSON.stringify({ assets: [...assets.map(([name]) => name), "sw.js"] }));
  if (buildId) writeFileSync(join(dir, "BUILD_ID"), buildId + "\n");
  return dir;
}

test("the asset list names the deployed client files and omits source maps and server metadata", (t) => {
  const dir = fakeBuild("Bld123");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const list = buildOfflineAssets(dir, "0.6.0");
  assert.deepEqual(list.files, [
    { path: "/assets/main-0abc.js", size: 100 },
    { path: "/assets/base-1def.css", size: 20 },
    { path: "/assets/font-1ryv.woff2", size: 30 },
    { path: "/assets/pdf.worker.min-35m0.mjs", size: 70 },
    { path: "/assets/a%20space.png", size: 5 },
  ]);
  assert.equal(list.build, "Bld123");
  assert.equal(list.version, "0.6.0");
  // A :beta image is built from the release before it and says so.
  assert.equal(versionLabel("0.16.1", "beta"), "0.16.1 Beta");
  assert.deepEqual([versionLabel("0.16.1", "release"), versionLabel("0.16.1", ""), versionLabel("", "beta")], ["0.16.1", "0.16.1", ""]);
  assert.equal(list.bytes, 5 + 100 + 20 + 30 + 70);
});

test("without BUILD_ID the build is named after its files", (t) => {
  const dir = fakeBuild();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const files = buildOfflineAssets(dir, "0.6.0").files;
  const id = readBuildId(dir, files);
  assert.match(id, /^files-[0-9a-z]+$/);
  assert.equal(readBuildId(dir, files), id);
  assert.notEqual(readBuildId(dir, [...files, { path: "/_next/static/chunks/new.js", size: 1 }]), id);
  // An unusable BUILD_ID counts as none.
  writeFileSync(join(dir, "BUILD_ID"), "../../etc");
  assert.equal(readBuildId(dir, files), id);
});

test("caches of other builds and the shared one before #47 are stale", () => {
  const names = ["flowplan-settings", "flowplan-data-v1", "flowplan-static-v1", "flowplan-static-A", "flowplan-static-B"];
  assert.equal(assets.staticCacheName("B"), "flowplan-static-B");
  assert.deepEqual(assets.staleStaticCaches(names, "B"), ["flowplan-static-v1", "flowplan-static-A"]);
  assert.deepEqual(assets.staleStaticCaches(names, "C"), ["flowplan-static-v1", "flowplan-static-A", "flowplan-static-B"]);
  const files = [
    { path: "/_next/static/a.js", size: 1 },
    { path: "/_next/static/b.js", size: 2 },
  ];
  assert.deepEqual(assets.missingAssets(files, ["/_next/static/a.js", "/other"]), [files[1]]);
  assert.equal(assets.fitsQuota(10, null), true);
  assert.equal(assets.fitsQuota(10, { quota: 0 }), true);
  assert.equal(assets.fitsQuota(1024 * 1024, { quota: 100 * 1024 * 1024, usage: 50 * 1024 * 1024 }), true);
  assert.equal(assets.fitsQuota(40 * 1024 * 1024, { quota: 100 * 1024 * 1024, usage: 50 * 1024 * 1024 }), false);
});

test("the service worker plans the same way", () => {
  type WorkerAssets = Pick<typeof assets, "staleStaticCaches" | "staticCacheName" | "missingAssets" | "fitsQuota">;
  const self: EventTarget & { location: { origin: string }; offlineAssets?: WorkerAssets } =
    Object.assign(new EventTarget(), { location: { origin: ORIGIN } });
  runInNewContext(`${readFileSync("public/sw.js", "utf8")}\nself.offlineAssets = offlineAssets;`, { self });
  const worker = self.offlineAssets;
  if (!worker) throw new Error("Missing service worker asset planner");
  const names = ["flowplan-data-v1", "flowplan-static-v1", "flowplan-static-A", "flowplan-static-B"];
  assert.deepEqual(worker.staleStaticCaches(names, "B"), assets.staleStaticCaches(names, "B"));
  assert.equal(worker.staticCacheName("B"), assets.staticCacheName("B"));
  const files = [{ path: "/x", size: 1 }, { path: "/y", size: 1 }];
  assert.deepEqual(JSON.parse(JSON.stringify(worker.missingAssets(files, ["/x"]))), assets.missingAssets(files, ["/x"]));
  for (const estimate of [null, { quota: 100e6, usage: 90e6 }, { quota: 100e6, usage: 10e6 }])
    assert.equal(worker.fitsQuota(5e6, estimate), assets.fitsQuota(5e6, estimate));
});

// In-memory Cache Storage, enough for storing the app's files.
const ORIGIN = "https://example.test";
const keyOf = (r: string | Request) => {
  const url = new URL(r instanceof Request ? r.url : r, ORIGIN);
  return url.pathname + url.search;
};
class FakeCache {
  entries = new Map<string, Response>();
  async match(r: string | Request, options?: { ignoreSearch?: boolean }) {
    if (!options?.ignoreSearch) return this.entries.get(keyOf(r))?.clone();
    const path = keyOf(r).replace(/\?.*$/, "");
    for (const [key, response] of this.entries) if (key.replace(/\?.*$/, "") === path) return response.clone();
    return undefined;
  }
  async put(r: string | Request, response: Response) {
    this.entries.set(keyOf(r), response);
  }
  async keys() {
    return [...this.entries.keys()].map((k) => new Request(ORIGIN + k));
  }
  async delete(r: string | Request) {
    return this.entries.delete(keyOf(r));
  }
}
class FakeCaches {
  stores = new Map<string, FakeCache>();
  async open(name: string) {
    if (!this.stores.has(name)) this.stores.set(name, new FakeCache());
    return this.stores.get(name)!;
  }
  async keys() {
    return [...this.stores.keys()];
  }
  async delete(name: string) {
    return this.stores.delete(name);
  }
  async match(r: string | Request) {
    for (const store of this.stores.values()) {
      const hit = await store.match(r);
      if (hit) return hit;
    }
    return undefined;
  }
}

type Store = (
  list: assets.OfflineAssets,
  shell: boolean,
  env: { caches: FakeCaches; fetch: (path: string) => Promise<Response>; estimate?: { quota: number; usage: number } },
) => Promise<OfflineApp | undefined>;

function assetPath(input: RequestInfo | URL) {
  if (input instanceof Request || input instanceof URL) throw new TypeError("Expected an asset path");
  return input;
}

// modules/offline/ui/offline.ts (the open app) …
const fromPage: Store = async (list, shell, env) => {
  const saved = { caches: globalThis.caches, fetch: globalThis.fetch };
  const previousStorage = Object.getOwnPropertyDescriptor(navigator, "storage");
  const storage = env.estimate ? { estimate: async () => env.estimate } : undefined;
  Object.defineProperty(globalThis.navigator, "storage", { value: storage, configurable: true });
  Object.assign(globalThis, { caches: env.caches });
  globalThis.fetch = (path) => env.fetch(assetPath(path));
  try {
    return await storeApp(list, { shell, live: async () => true });
  } finally {
    globalThis.caches = saved.caches;
    globalThis.fetch = saved.fetch;
    Object.defineProperty(navigator, "storage", previousStorage ?? { value: undefined, configurable: true });
  }
};
// … and public/sw.js (Periodic Background Sync).
const fromWorker: Store = async (list, shell, env) => {
  type StoreApp = (assets: assets.OfflineAssets, shell: boolean, owner: () => Promise<boolean>) => Promise<OfflineApp>;
  const scope = Object.assign(new EventTarget(), {
    location: { origin: ORIGIN },
    navigator: { storage: env.estimate ? { estimate: async () => env.estimate } : undefined },
  });
  const self: typeof scope & { storeApp?: StoreApp } = scope;
  const context = {
    self,
    caches: env.caches,
    fetch: (path: string) => env.fetch(path),
    URL,
    Request,
    Response,
  };
  runInNewContext(`${readFileSync("public/sw.js", "utf8")}\nself.storeApp = storeApp;`, context);
  const run = self.storeApp;
  if (!run) throw new Error("Missing service worker asset storage");
  return structuredClone(await run(list, shell, async () => true));
};

for (const [name, store] of [
  ["the app", fromPage],
  ["the service worker", fromWorker],
] as const) {
  test(`${name} stores every file of a new build and removes older builds once its page is stored`, async () => {
    const caches = new FakeCaches();
    await (await caches.open("flowplan-data-v1")).put("/", new Response("<html>"));
    await (await caches.open("flowplan-static-v1")).put("/_next/static/chunks/ancient.js", new Response("old"));
    // An unchanged chunk keeps its name: copied from the older build.
    await (await caches.open("flowplan-static-B1")).put("/_next/static/chunks/shared.js", new Response("shared"));
    const fetched: string[] = [];
    const env = {
      caches,
      fetch: async (path: string) => {
        fetched.push(path);
        return path.includes("broken") ? new Response("", { status: 404 }) : new Response(`body of ${path}`);
      },
    };
    const list: assets.OfflineAssets = {
      build: "B2",
      version: "0.7.0",
      files: ["shared.js", "editor.js", "calendar.js", "dashboard.js"].map((f) => ({ path: `/_next/static/chunks/${f}`, size: 10 })),
      bytes: 40,
    };
    // The app's page of the new build is not stored yet: older builds stay
    // (the stored page still needs their files).
    let app = await store(list, false, env);
    assert.deepEqual(app, { build: "B2", version: "0.7.0", stored: 4, total: 4, bytes: 40, complete: true, shell: false });
    assert.deepEqual(fetched.sort(), ["/_next/static/chunks/calendar.js", "/_next/static/chunks/dashboard.js", "/_next/static/chunks/editor.js"]);
    assert.equal(await (await caches.open("flowplan-static-B2")).match("/_next/static/chunks/shared.js").then((r) => r?.text()), "shared");
    assert.deepEqual((await caches.keys()).sort(), ["flowplan-data-v1", "flowplan-static-B1", "flowplan-static-B2", "flowplan-static-v1"]);
    // With its page: nothing is fetched again, the older builds go.
    fetched.length = 0;
    app = await store(list, true, env);
    assert.equal(app?.complete, true);
    assert.deepEqual(fetched, []);
    assert.deepEqual((await caches.keys()).sort(), ["flowplan-data-v1", "flowplan-static-B2"]);
    assert.equal((await (await caches.open("flowplan-static-B2")).keys()).length, 4);

    // A file that fails: incomplete, and the older build is kept.
    await (await caches.open("flowplan-static-B2")).put("/_next/static/chunks/keep.js", new Response("x"));
    const next = { ...list, build: "B3", files: [...list.files, { path: "/_next/static/chunks/broken.js", size: 10 }] };
    app = await store(next, true, env);
    assert.equal(app?.complete, false);
    assert.equal(app?.stored, 4);
    assert.equal(app?.total, 5);
    assert.deepEqual((await caches.keys()).sort(), ["flowplan-data-v1", "flowplan-static-B2", "flowplan-static-B3"]);
  });

  // With Next.js's deployment id (next.config.ts) the page asks for
  // /_next/static/…?dpl=<id>: the list names the files so, and an
  // unchanged file of the previous deployment is copied, not fetched again.
  test(`${name} copies unchanged files from a build of another deployment id`, async () => {
    const caches = new FakeCaches();
    await (await caches.open("flowplan-static-B1")).put("/_next/static/chunks/shared.js?dpl=v1-aaa", new Response("shared"));
    const fetched: string[] = [];
    const list: assets.OfflineAssets = {
      build: "B2",
      version: "0.7.1",
      files: ["shared.js", "new.js"].map((f) => ({ path: `/_next/static/chunks/${f}?dpl=v2-bbb`, size: 10 })),
      bytes: 20,
    };
    const app = await store(list, false, {
      caches,
      fetch: async (path) => {
        fetched.push(path);
        return new Response(`body of ${path}`);
      },
    });
    assert.equal(app?.complete, true);
    assert.deepEqual(fetched, ["/_next/static/chunks/new.js?dpl=v2-bbb"]);
    const copy = await caches.open("flowplan-static-B2");
    assert.equal(await copy.match("/_next/static/chunks/shared.js?dpl=v2-bbb").then((r) => r?.text()), "shared", "under the address the page asks for");
  });

  test(`${name} rejects a truncated Vite asset and retains the previous build`, async () => {
    const caches = new FakeCaches();
    await (await caches.open("flowplan-static-old")).put("/assets/old.js", new Response("old"));
    const app = await store(
      { build: "new", version: "1", files: [{ path: "/assets/main.js", size: 20 }], bytes: 20 },
      true,
      { caches, fetch: async () => new Response("short") },
    );
    assert.equal(app?.complete, false);
    assert.equal(app?.stored, 0);
    assert.ok(await caches.match("/assets/old.js"));
    assert.equal(await caches.match("/assets/main.js"), undefined);
  });

  test(`${name} stores nothing when the device lacks room`, async () => {
    const caches = new FakeCaches();
    const fetched: string[] = [];
    const list: assets.OfflineAssets = {
      build: "B9",
      version: "0.7.0",
      files: [{ path: "/_next/static/chunks/big.js", size: 30 * 1024 * 1024 }],
      bytes: 30 * 1024 * 1024,
    };
    const app = await store(list, true, {
      caches,
      fetch: async (path) => {
        fetched.push(path);
        return new Response("x");
      },
      estimate: { quota: 100 * 1024 * 1024, usage: 60 * 1024 * 1024 },
    });
    assert.equal(app?.space, true);
    assert.equal(app?.complete, false);
    assert.deepEqual(fetched, []);
  });
}

test("the public fonts and icons the app's page loads are listed after the build's files", (t) => {
  const dir = fakeBuild("Bld123");
  const pub = join(dir, "client");
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  mkdirSync(join(pub, "fonts"));
  mkdirSync(join(pub, "icons"));
  writeFileSync(join(pub, "fonts.css"), "x".repeat(7));
  writeFileSync(join(pub, "fonts", "sans normal.woff2"), "x".repeat(11));
  writeFileSync(join(pub, "fonts", "LICENSE.txt"), "x");
  writeFileSync(join(pub, "icons", "icon-192.png"), "x".repeat(13));
  writeFileSync(join(pub, "sw.js"), "x");
  const list = buildOfflineAssets(dir, "0.6.0");
  assert.deepEqual(list.files.slice(-3), [
    { path: "/fonts.css", size: 7 },
    { path: "/fonts/sans%20normal.woff2", size: 11 },
    { path: "/icons/icon-192.png", size: 13 },
  ]);
  // The build id stays the build's.
  assert.equal(list.build, "Bld123");
  assert.equal(list.bytes, 5 + 100 + 20 + 30 + 70 + 7 + 11 + 13);
  // Legacy deployments may still carry ?dpl in their cached addresses.
  assert.equal(assets.withoutDeployment("/_next/static/chunks/a.js?dpl=v0-6-0-abc123"), "/_next/static/chunks/a.js");
  assert.equal(assets.withoutDeployment("/_next/static/chunks/a.js?v=1&dpl=x"), "/_next/static/chunks/a.js?v=1");
  assert.equal(assets.withoutDeployment("/fonts.css"), "/fonts.css");
});

// The catalogue parts a stored page names (modules/offline/ui/offline.ts
// storeCatalogParts, mirrored in public/sw.js offlineCatalog): all stored, or
// the page does not count as stored; a stalled download ends.
const partsPage = `<html><head><script src="/i18n/ja/base.js?v=aaa"></script><script>self.__next_f.push([1,"globalThis.flowplanCatalogParts={\\"all\\":[\\"/i18n/ja/x.json\\"]};"])</script><script>globalThis.flowplanCatalogParts={"locale":"ja","lazy":{"settings":"/i18n/ja/settings.json?v=bbb"},"all":["/i18n/ja/base.js?v=aaa","/i18n/ja/settings.json?v=bbb"]};</script></head></html>`;
type PartsEnv = { caches: FakeCaches; fetch: (path: string, init?: RequestInit) => Promise<Response> };
const partsFromPage = async (env: PartsEnv, timeoutMs: number) => {
  const { storeCatalogParts } = await import("../modules/offline/ui/offline");
  const saved = globalThis.fetch;
  globalThis.fetch = (path, init) => env.fetch(assetPath(path), init);
  try {
    return await storeCatalogParts(await env.caches.open("flowplan-static-B"), partsPage, { timeoutMs });
  } finally {
    globalThis.fetch = saved;
  }
};
const partsFromWorker = async (env: PartsEnv, timeoutMs: number) => {
  type Catalog = {
    store: (cache: FakeCache, html: string, timeoutMs: number) => Promise<boolean>;
    addresses: (html: string) => string[];
  };
  const self: EventTarget & { location: { origin: string }; offlineCatalog?: Catalog } =
    Object.assign(new EventTarget(), { location: { origin: ORIGIN } });
  const context = { self, caches: env.caches, fetch: env.fetch, URL, Request, Response, AbortController, setTimeout, clearTimeout };
  runInNewContext(`${readFileSync("public/sw.js", "utf8")}\nself.offlineCatalog = offlineCatalog;`, context);
  const worker = self.offlineCatalog;
  if (!worker) throw new Error("Missing service worker catalogue");
  const { catalogPartAddresses } = await import("../modules/i18n/catalog-parts-client");
  assert.deepEqual([...worker.addresses(partsPage)], catalogPartAddresses(partsPage));
  return worker.store(await env.caches.open("flowplan-static-B"), partsPage, timeoutMs);
};
// A body that never ends, until the request is aborted.
const stalled = (init?: RequestInit) =>
  new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("{"));
        init?.signal?.addEventListener("abort", () => controller.error(new Error("aborted")));
      },
    }),
  );
for (const [name, run] of [
  ["the app", partsFromPage],
  ["the service worker", partsFromWorker],
] as const) {
  test(`${name} stores every catalogue part the stored page names`, async () => {
    const caches = new FakeCaches();
    const asked: string[] = [];
    const ok = await run({ caches, fetch: async (path) => (asked.push(path), new Response(`{"p":"${path}"}`)) }, 1000);
    assert.equal(ok, true);
    assert.deepEqual(asked.sort(), ["/i18n/ja/base.js?v=aaa", "/i18n/ja/settings.json?v=bbb"]);
    const cache = await caches.open("flowplan-static-B");
    assert.equal(await (await cache.match("/i18n/ja/settings.json?v=bbb"))!.text(), '{"p":"/i18n/ja/settings.json?v=bbb"}');
    // Stored ones are not asked for again.
    asked.length = 0;
    assert.equal(await run({ caches, fetch: async (path) => (asked.push(path), new Response("{}")) }, 1000), true);
    assert.deepEqual(asked, []);
  });

  test(`${name}: a catalogue part that fails or stalls leaves the page incomplete, without waiting for good`, async () => {
    const failing = new FakeCaches();
    assert.equal(await run({ caches: failing, fetch: async (path) => (path.includes("settings") ? new Response("", { status: 500 }) : new Response("{}")) }, 1000), false);
    assert.ok(await (await failing.open("flowplan-static-B")).match("/i18n/ja/base.js?v=aaa"));
    const stalling = new FakeCaches();
    const started = Date.now();
    assert.equal(await run({ caches: stalling, fetch: async (path, init) => (path.includes("settings") ? stalled(init) : new Response("{}")) }, 100), false);
    assert.ok(Date.now() - started < 5000);
    assert.equal(await (await stalling.open("flowplan-static-B")).match("/i18n/ja/settings.json?v=bbb"), undefined);
  });
}
