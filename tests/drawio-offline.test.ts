import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { bundledDrawioUrl, DRAWIO_OFFLINE_LIST } from "../modules/document-model/drawio";
import * as client from "../modules/drawio/drawio-offline";

const ORIGIN = "https://example.test";
const keyOf = (r: string | Request) => {
  const url = new URL(r instanceof Request ? r.url : r, ORIGIN);
  return url.pathname + url.search;
};
class FakeCache {
  entries = new Map<string, Response>();
  async match(r: string | Request) {
    return this.entries.get(keyOf(r))?.clone();
  }
  async put(r: string | Request, response: Response) {
    this.entries.set(keyOf(r), response);
  }
  async keys() {
    return [...this.entries.keys()].map((k) => new Request(new URL(k, ORIGIN)));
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
  async match(r: string | Request, options?: { cacheName?: string }) {
    const names = options?.cacheName ? [options.cacheName] : [...this.stores.keys()];
    for (const name of names) {
      const hit = await this.stores.get(name)?.match(r);
      if (hit) return hit;
    }
    return undefined;
  }
}

type WorkerPlan = {
  drawioRequest(path: string): { version: string; key: string; fresh: boolean } | null;
  staleDrawioCaches(names: string[], version: string): string[];
  drawioCacheName(version: string): string;
};

type WorkerReply = { answer?: Promise<Response> };
type WorkerFetchEvent = { request: Request; respondWith(response: Promise<Response>): void };
type WorkerScope = {
  addEventListener(type: string, listener: (event: WorkerFetchEvent) => void): void;
  location: { origin: string };
  drawioOffline?: WorkerPlan;
};

function worker(caches: FakeCaches, fetch: (request: Request) => Promise<Response>) {
  const listeners = new Map<string, (event: WorkerFetchEvent) => void>();
  const scope: WorkerScope = {
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    location: { origin: ORIGIN },
  };
  const context = {
    self: scope,
    caches,
    fetch,
    URL,
    Request,
    Response,
  };
  runInNewContext(`${readFileSync("public/sw.js", "utf8")}\nself.drawioOffline = drawioOffline;`, context);
  assert.ok(scope.drawioOffline);
  const onFetch = listeners.get("fetch");
  assert.ok(onFetch);
  // A request as the browser hands it to the worker: answered or passed on.
  const request = async (path: string, mode: RequestMode | "navigate" = "cors") => {
    const req = new Request(new URL(path, ORIGIN));
    Object.defineProperty(req, "mode", { value: mode });
    const reply: WorkerReply = {};
    onFetch({ request: req, respondWith: (response) => (reply.answer = response) });
    return reply.answer ? await reply.answer : null;
  };
  return { request, plan: scope.drawioOffline };
}

test("worker cache names match offline settings and cleanup preserves unrelated caches", () => {
  const { plan } = worker(new FakeCaches(), async () => new Response(""));
  const version = "32.6.9";
  const name = plan.drawioCacheName(version);
  assert.equal(name, "flowplan-drawio-32.6.9");
  assert.equal(name, client.drawioCacheName(version));
  assert.ok(client.isDrawioCache(name));
  assert.equal(client.isDrawioCache("flowplan-static-B"), false);
  assert.deepEqual(plan.staleDrawioCaches(["flowplan-data-v1", "flowplan-static-A", "flowplan-drawio-32.6.8", name], version), ["flowplan-drawio-32.6.8"]);
});

test("the worker refreshes mutable files and recognizes versioned editor paths only", () => {
  const { plan } = worker(new FakeCaches(), async () => new Response(""));
  for (const [file, fresh] of [["", true], ["index.html", true], ["js/PreConfig.js", true], [DRAWIO_OFFLINE_LIST, true], ["img/a b.svg", false]] as const) {
    const key = bundledDrawioUrl("32.6.9") + file;
    const request = plan.drawioRequest(key);
    assert.ok(request);
    assert.equal(request.key, key);
    assert.equal(request.version, "32.6.9");
    assert.equal(request.fresh, fresh);
  }
  for (const path of ["/drawio/", "/drawio/x/app.js", "/api/drawio/32.6.9/a.js", "/drawio/32.6.9"]) assert.equal(plan.drawioRequest(path), null, path);
});

test("warm-up requests draw.io's language resource", () => {
  assert.equal(client.drawioLanguageFile("de"), "resources/dia_de.txt");
  assert.equal(client.drawioLanguageFile("en"), "resources/dia.txt");
  assert.equal(client.drawioLanguageFile(undefined), "resources/dia.txt");
  assert.equal(client.drawioLanguageFile("zh"), "resources/dia_zh.txt");
});

test("warm-up follows the device offline setting and fetches only missing files once", async (t) => {
  const storage = new FakeCaches();
  const fetched: string[] = [];
  const config = (version: string) => ({ url: bundledDrawioUrl(version), origin: ORIGIN, external: false, bundled: version });
  const globals = {
    caches: storage,
    navigator: { onLine: true, serviceWorker: { controller: {} } },
    window: { isSecureContext: true, caches: storage },
    location: new URL(ORIGIN),
    fetch: async (url: string) => {
      fetched.push(url);
      return url.endsWith(DRAWIO_OFFLINE_LIST) ? Response.json({ files: ["", "js/app.min.js"] }) : new Response("");
    },
  };
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (old) Object.defineProperty(globalThis, key, old);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  await client.warmDrawio(config("1.0.0"), "de");
  assert.deepEqual(fetched, []);
  await (await storage.open("flowplan-settings")).put("/__flowplan-offline", Response.json({ user: "u" }));
  const current = config("2.0.0");
  const cache = await storage.open(client.drawioCacheName(current.bundled));
  await cache.put(current.url, new Response(""));
  assert.equal(await client.drawioKeptOffline(current), false);
  await client.warmDrawio(current, "de");
  await client.warmDrawio(current, "de");
  assert.deepEqual(fetched, [DRAWIO_OFFLINE_LIST, "js/app.min.js", "resources/dia_de.txt"].map(file => current.url + file));
  await cache.put(current.url + "js/app.min.js", new Response(""));
  assert.equal(await client.drawioKeptOffline(current), true);
});

// A same-origin answer as the browser's fetch gives it (type "basic").
const basic = (response: Response) => Object.defineProperty(response, "type", { value: "basic" });
const drawio = (version: string, body: string) => basic(new Response(body, { headers: { "X-Flowplan-Drawio": version } }));

test("the service worker keeps draw.io's files only with offline use on, and serves them offline", async () => {
  const caches = new FakeCaches();
  let online = true;
  const fetched: string[] = [];
  const fetch = async (request: Request) => {
    const path = new URL(request.url).pathname;
    fetched.push(path);
    if (!online) throw new TypeError("Failed to fetch");
    if (path.endsWith("/foreign.js")) return basic(new Response("not draw.io"));
    return drawio(path.split("/")[2], `body of ${path}`);
  };
  // Offline use off: passed on, nothing kept.
  let sw = worker(caches, fetch);
  assert.equal(await (await sw.request("/drawio/32.6.9/js/app.min.js"))!.text(), "body of /drawio/32.6.9/js/app.min.js");
  assert.deepEqual(await caches.keys(), ["flowplan-settings"]);

  // On: the frame's page (a navigation, with draw.io's parameters) and its files are kept.
  await (await caches.open("flowplan-settings")).put("/__flowplan-offline", new Response(JSON.stringify({ user: "u" })));
  await (await caches.open("flowplan-drawio-32.6.8")).put("/drawio/32.6.8/js/app.min.js", drawio("32.6.8", "old"));
  sw = worker(caches, fetch);
  await sw.request("/drawio/32.6.9/?embed=1&proto=json&lang=de", "navigate");
  await sw.request("/drawio/32.6.9/js/app.min.js");
  await sw.request("/drawio/32.6.9/foreign.js");
  const kept = await caches.open("flowplan-drawio-32.6.9");
  assert.deepEqual([...kept.entries.keys()].sort(), ["/drawio/32.6.9/", "/drawio/32.6.9/js/app.min.js"]);
  // The older version is gone, nothing else was touched.
  assert.deepEqual((await caches.keys()).sort(), ["flowplan-drawio-32.6.9", "flowplan-settings"]);

  // Files of a version come from the cache, the page from the network first.
  fetched.length = 0;
  await sw.request("/drawio/32.6.9/js/app.min.js");
  assert.deepEqual(fetched, []);
  await sw.request("/drawio/32.6.9/?embed=1", "navigate");
  assert.deepEqual(fetched, ["/drawio/32.6.9/"]);

  // Offline: the editor still loads; what was never loaded fails.
  online = false;
  assert.equal(await (await sw.request("/drawio/32.6.9/?embed=1&dark=1", "navigate"))!.text(), "body of /drawio/32.6.9/");
  assert.equal(await (await sw.request("/drawio/32.6.9/js/app.min.js"))!.text(), "body of /drawio/32.6.9/js/app.min.js");
  await assert.rejects(sw.request("/drawio/32.6.9/js/extensions.min.js"));
  // Other requests are not answered differently.
  assert.equal(await sw.request("/somewhere/else.js"), null);
});
