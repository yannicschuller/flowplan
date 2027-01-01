// #1741: one item that could not be stored kept the whole offline copy at its
// old date, on every refresh and with "Update now". What failed is now
// remembered and asked for again; the copy counts as updated without it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { APP_MAX_ENTRY, responseEntry, type AppOfflineBridge, type StoredEntry } from "../lib/offline-store";
import { offlineLastRun, offlineMarker, refreshOffline, type OfflineMarker, type RefreshResult } from "../components/offline";
import { offlineCopyHint, OLD_COPY } from "../lib/offline-copy-hint";
import { countsAsUpdate, recoveredRows, withFailed, type OfflineFailed } from "../lib/offline-plan";
import { missedItems } from "../lib/offline-missed";

const ORIGIN = "https://flowplan.example";
const SPACE = "5a1e3c2d-0000-4000-8000-000000000001";
const id = (n: number) => `5a1e3c2d-0000-4000-8000-${String(n).padStart(12, "0")}`;
const FILE = id(900);
const ROW = id(800);
const BUILD_FILE = "/_next/static/chunks/editor.js";

// The app's side of the bridge: refuses what is larger than one answer may
// be, as flowplan-app src/offline/policy.ts does.
class FakeBridge implements AppOfflineBridge {
  version = 1;
  copy = false;
  unreachable = false;
  caches = new Map<string, Map<string, StoredEntry>>();
  handed: string[] = [];
  read: string[] = [];
  async names() {
    return [...this.caches.keys()];
  }
  async keys(cache: string) {
    return [...(this.caches.get(cache)?.keys() || [])];
  }
  async match(cache: string | null, key: string) {
    this.read.push(key);
    if (cache !== null) return this.caches.get(cache)?.get(key) ?? null;
    for (const entries of this.caches.values()) if (entries.has(key)) return entries.get(key)!;
    return null;
  }
  async put(cache: string, key: string, entry: StoredEntry) {
    this.handed.push(key);
    if ((entry.body.length * 3) / 4 > APP_MAX_ENTRY + 2) return false;
    if (!this.caches.has(cache)) this.caches.set(cache, new Map());
    this.caches.get(cache)!.set(key, { ...entry });
    return true;
  }
  async delete(cache: string, key: string) {
    return !!this.caches.get(cache)?.delete(key);
  }
  async remove(cache: string) {
    return this.caches.delete(cache);
  }
  async estimate() {
    return { quota: 1e10, usage: 0 };
  }
}

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });

// A server with `count` pages; `fail` answers in place of it (an Error: the
// connection went). `since` seen by /api/offline/changes and every request.
class Server {
  asked: string[] = [];
  since: (string | null)[] = [];
  clock = 1;
  changed: string[] = [];
  changedRows: Record<string, string[]> = {};
  bodies = new Map<string, unknown>();
  fail: (path: string) => Response | Error | null = () => null;
  constructor(public count: number) {}
  pages = () => Array.from({ length: this.count }, (_, i) => id(i + 1));
  fetch = async (input: string | Request) => {
    const url = new URL(typeof input === "string" ? input : input.url, ORIGIN);
    const path = url.pathname + url.search;
    this.asked.push(path);
    const instead = this.fail(path);
    if (instead instanceof Error) throw instead;
    if (instead) return instead;
    if (path.startsWith("/api/bootstrap"))
      return json({ user: { id: "u1" }, workspace: { id: "w1" }, spaces: [{ id: SPACE }], pages: this.pages().map((page) => ({ id: page, space_id: SPACE, parent_id: null })) });
    if (path.startsWith("/api/offline/changes")) {
      const since = url.searchParams.get("since");
      this.since.push(since);
      return json({ now: `T${this.clock++}`, full: !since, pages: this.pages(), changed: since ? this.changed : this.pages(), rows: since ? this.changedRows : {}, study: [], files: [] });
    }
    if (path === "/api/offline/assets") return json({ build: "B1", version: "0.17.0", files: [{ path: BUILD_FILE, size: 10 }], bytes: 10 });
    if (path === "/") return new Response("<html></html>", { headers: { "content-type": "text/html" } });
    if (path.startsWith("/api/pages/")) return json(this.bodies.get(path) ?? { page: path });
    return new Response(`body of ${path}`);
  };
}
const SINCE = Date.now() - 20 * 24 * 60 * 60_000;
const START: OfflineMarker = { user: "u1", since: SINCE, workspace: "w1" };
const lost = () => new TypeError("Load failed");
const pagesAsked = (server: Server) => server.asked.filter((path) => /^\/api\/pages\/[^/]+$/.test(path));

type Copy = { run: (full?: boolean) => Promise<RefreshResult["status"] | undefined>; marker: () => Promise<OfflineMarker>; has: (key: string) => Promise<boolean>; bridge?: FakeBridge };
type Runner = (server: Server, start: OfflineMarker, work: (copy: Copy) => Promise<void>) => Promise<void>;

// The iPhone app: components/offline.ts through the app's bridge …
const inApp: Runner = async (server, start, work) => {
  const bridge = new FakeBridge();
  const g = globalThis as Record<string, unknown>;
  const saved = { window: g.window, fetch: g.fetch };
  g.window = { FlowplanApp: { offline: bridge }, isSecureContext: true, addEventListener() {}, dispatchEvent() {} };
  g.fetch = server.fetch;
  try {
    await bridge.put("flowplan-settings", "/__flowplan-offline", await responseEntry(json(start)));
    await work({
      bridge,
      run: async (full = false) => (await refreshOffline({ full })).status,
      marker: async () => (await offlineMarker())!,
      has: async (key) => !!(await bridge.match("flowplan-data-v1", key)),
    });
  } finally {
    g.window = saved.window;
    g.fetch = saved.fetch;
  }
};
// … and public/sw.js (Periodic Background Sync).
const inWorker: Runner = async (server, start, work) => {
  const stores = new Map<string, Map<string, Response>>();
  const keyOf = (key: string | Request) => {
    const url = new URL(typeof key === "string" ? key : key.url, ORIGIN);
    return url.pathname + url.search;
  };
  const cache = (entries: Map<string, Response>) => ({
    match: async (key: string | Request) => entries.get(keyOf(key))?.clone(),
    put: async (key: string | Request, response: Response) => void entries.set(keyOf(key), response),
    delete: async (key: string | Request) => entries.delete(keyOf(key)),
    keys: async () => [...entries.keys()].map((key) => new Request(ORIGIN + key)),
  });
  const open = async (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    return cache(stores.get(name)!);
  };
  const context: Record<string, unknown> = {
    self: { addEventListener() {}, location: { origin: ORIGIN }, navigator: {} },
    caches: { open, keys: async () => [...stores.keys()], delete: async (name: string) => stores.delete(name) },
    fetch: server.fetch,
    URL,
    URLSearchParams,
    Request,
    Response,
  };
  runInNewContext(`${readFileSync("public/sw.js", "utf8")}\nself.run = backgroundRefresh;`, context);
  const settings = await open("flowplan-settings");
  await settings.put("/__flowplan-offline", json(start));
  await work({
    run: async () => void (await (context.self as { run: () => Promise<void> }).run()),
    marker: async () => (await (await settings.match("/__flowplan-offline"))!.json()) as OfflineMarker,
    has: async (key) => !!(await (await open("flowplan-data-v1")).match(key)),
  });
};

for (const [name, within] of [
  ["the app", inApp],
  ["the service worker", inWorker],
] as [string, Runner][]) {
  test(`${name}: a page the server cannot deliver does not hold the copy at its old date`, async () => {
    const server = new Server(12);
    const broken = `/api/pages/${id(3)}`;
    server.fail = (path) => (path === broken ? json({ error: "boom" }, 500) : null);
    await within(server, START, async (copy) => {
      await copy.run(true);
      let marker = await copy.marker();
      assert.ok((marker.lastRefresh || 0) > SINCE + OLD_COPY, "the date moves on");
      assert.deepEqual(marker.failed, [{ url: broken, reason: "server", status: 500 }]);
      assert.ok(await copy.has(`/api/pages/${id(4)}`));

      // The next refresh asks for what changed and for the failed page only.
      server.asked = [];
      await copy.run();
      assert.equal(server.since.at(-1), "T1");
      assert.deepEqual(pagesAsked(server), [broken]);

      // The server is well again: stored, nothing left over.
      server.fail = () => null;
      await copy.run();
      marker = await copy.marker();
      assert.ok(await copy.has(broken));
      assert.equal(marker.failed, undefined);
      server.asked = [];
      await copy.run();
      assert.deepEqual(pagesAsked(server), []);
    });
  });

  test(`${name}: a changed page that fails keeps being asked for although its old copy is stored`, async () => {
    const server = new Server(12);
    await within(server, START, async (copy) => {
      await copy.run(true);
      const page = `/api/pages/${id(5)}`;
      server.changed = [id(5)];
      server.fail = (path) => (path === page ? lost() : null);
      await copy.run();
      // The change is behind the position now, only the list knows of it.
      server.changed = [];
      server.fail = () => null;
      server.asked = [];
      await copy.run();
      assert.deepEqual(pagesAsked(server), [page]);
      assert.equal((await copy.marker()).failed, undefined);
    });
  });

  test(`${name}: a connection that goes keeps the old date, and the next refresh goes on where it stopped`, async () => {
    const server = new Server(40);
    let left = 15;
    server.fail = (path) => (path.startsWith("/api/pages/") && left-- <= 0 ? lost() : null);
    await within(server, START, async (copy) => {
      await copy.run(true);
      let marker = await copy.marker();
      assert.equal(marker.lastRefresh, undefined, "25 of 40 pages missing is no update");
      assert.equal(marker.failed?.filter((item) => item.url.startsWith("/api/pages/")).length, 25);
      server.fail = () => null;
      server.asked = [];
      await copy.run();
      assert.equal(pagesAsked(server).length, 25, "not all 40 again");
      marker = await copy.marker();
      assert.ok(marker.lastRefresh);
      assert.equal(marker.failed, undefined);
    });
  });

  test(`${name}: nothing essential worked is no update`, async () => {
    const server = new Server(2);
    server.fail = (path) => (path.startsWith("/api/pages/") ? json({}, 502) : null);
    await within(server, START, async (copy) => {
      await copy.run(true);
      assert.equal((await copy.marker()).lastRefresh, undefined);
    });
  });

  test(`${name}: the app's page and one of its files failing are tried again, the pages count as updated`, async () => {
    const server = new Server(5);
    server.fail = (path) => (path === "/" ? json({}, 503) : path === BUILD_FILE ? new Response("", { status: 404 }) : null);
    await within(server, START, async (copy) => {
      await copy.run(true);
      let marker = await copy.marker();
      assert.ok(marker.lastRefresh);
      assert.equal(marker.app?.complete, false);
      assert.equal(missedItems(marker.failed).open.count, 1);
      server.fail = () => null;
      await copy.run();
      marker = await copy.marker();
      assert.ok(await copy.has("/"));
      assert.equal(marker.app?.complete, true);
      assert.equal(marker.failed, undefined);
    });
  });
}

// Every read of the app's copy goes through the bridge as base64, and the app
// asks for a refresh at every return to it.
test("the app: a refresh without news reads nothing back, one with news reads each entry once", async () => {
  const server = new Server(6);
  const base = `/api/pages/${id(1)}`;
  const row = `${base}/rows/${ROW}`;
  const file = `/api/files/${FILE}`;
  server.bodies.set(base, { rows: [{ id: ROW }] });
  server.bodies.set(row, { html: `<img src="${file}">` });
  await inApp(server, { ...START, includeRecords: true }, async (copy) => {
    const bridge = copy.bridge!;
    const content = () => bridge.read.filter((key) => key !== "/__flowplan-offline" && !key.startsWith("/_next/"));
    const refresh = async () => {
      bridge.read = [];
      server.asked = [];
      assert.equal(await copy.run(), "done");
      return copy.marker();
    };
    await copy.run(true);
    const first = await copy.marker();
    assert.ok(await copy.has(file));
    // Nothing new: the date and the position move on, the rest stays as it was.
    const second = await refresh();
    assert.deepEqual(content(), []);
    assert.deepEqual({ ...second, lastRefresh: 0, cursor: "", settled: "" }, { ...first, lastRefresh: 0, cursor: "", settled: "" });
    assert.notEqual(second.cursor, first.cursor);
    // A changed page: each entry once.
    server.changed = [id(2)];
    await refresh();
    assert.deepEqual(pagesAsked(server), [`/api/pages/${id(2)}`]);
    assert.deepEqual(content().sort(), [...new Set(content())].sort());
    server.changed = [];
    await refresh();
    assert.deepEqual(content(), []);
    // The sizes come from the app where it knows them.
    (bridge as AppOfflineBridge).sizes = async (cache) => [...(bridge.caches.get(cache) || [])].map(([key, entry]) => [key, (entry.body.length / 4) * 3 - (entry.body.match(/=*$/)?.[0].length ?? 0)]);
    const bytes = (await copy.marker()).bytes;
    server.changed = [id(2)];
    const counted = await refresh();
    server.changed = [];
    assert.ok(!content().includes(file));
    assert.equal(counted.bytes, bytes);
  });
});

test("the app: whatever is missing or set differently ends the quiet refreshes", async () => {
  const server = new Server(4);
  await inApp(server, START, async (copy) => {
    const bridge = copy.bridge!;
    const again = async () => {
      server.asked = [];
      assert.equal(await copy.run(), "done");
      return server.asked;
    };
    const change = async (next: Partial<OfflineMarker>) => bridge.put("flowplan-settings", "/__flowplan-offline", await responseEntry(json({ ...(await copy.marker()), ...next })));
    await copy.run(true);
    assert.equal((await again()).length, 3, "the workspace, the changes and the list of files");
    // An entry the app lost (it was ended before it had noted it).
    await bridge.delete("flowplan-data-v1", `/api/pages/${id(3)}`);
    assert.ok((await again()).includes(`/api/pages/${id(3)}`));
    await bridge.delete("flowplan-static-B1", BUILD_FILE);
    assert.ok((await again()).includes(BUILD_FILE));
    // "Also store record contents and files", switched on just now.
    server.bodies.set(`/api/pages/${id(1)}`, { html: `<img src="/api/files/${FILE}">` });
    server.changed = [id(1)];
    await again();
    server.changed = [];
    await again();
    assert.ok(!(await copy.has(`/api/files/${FILE}`)));
    await change({ includeRecords: true });
    assert.ok((await again()).includes(`/api/files/${FILE}`));
    // The service worker (or an older version of this page) refreshed in between.
    await again();
    const before = (await copy.marker()).settled;
    await change({ cursor: "elsewhere" });
    await again();
    assert.notEqual((await copy.marker()).settled, before);
    // A page moved to another space.
    const pages = server.pages;
    server.pages = () => pages().slice(0, 3);
    await again();
    assert.ok(!(await copy.has(`/api/pages/${id(4)}`)));
  });
});

// The reporter's case as the iPhone app makes it: "Also store record contents
// and files" with a file over the app's 25 MB. Every run was incomplete, so
// the sidebar went on showing the day offline use was switched on; removing
// the copy only set that day anew.
test("the app: a file over 25 MB no longer holds the copy at its old date", async () => {
  for (const known of [true, false]) {
    const server = new Server(12);
    server.bodies.set(`/api/pages/${id(2)}`, { html: `<a href="/api/files/${FILE}">Film</a>` });
    const film = new Uint8Array(APP_MAX_ENTRY + 1);
    server.fail = (path) => (path === `/api/files/${FILE}` ? new Response(film, { headers: known ? { "content-length": String(film.length) } : {} }) : null);
    await inApp(server, { ...START, includeRecords: true }, async (copy) => {
      assert.equal(await copy.run(true), "done");
      assert.equal(await copy.run(true), "done");
      const marker = await copy.marker();
      const age = Date.now() - (marker.lastRefresh || marker.since);
      assert.equal(offlineCopyHint(offlineLastRun(), age), null, "no hint in the sidebar");
      assert.deepEqual(marker.failed, [{ url: `/api/files/${FILE}`, reason: "size", page: id(2) }]);
      assert.deepEqual(missedItems(marker.failed), { open: { count: 0, pages: [] }, large: { count: 1, pages: [{ page: id(2) }] } });
      assert.ok(!copy.bridge!.handed.includes(`/api/files/${FILE}`), "not encoded for the app at all");
    });
  }
});

test("the app: the records of a database that was missing are fetched again once it is back", async () => {
  const server = new Server(6);
  const base = `/api/pages/${id(1)}`;
  const row = `${base}/rows/${ROW}`;
  server.bodies.set(base, { rows: [{ id: ROW }] });
  await inApp(server, { ...START, includeRecords: true }, async (copy) => {
    await copy.run(true);
    assert.ok(await copy.has(row));
    // The record changes while its database cannot be read at all.
    await copy.bridge!.delete("flowplan-data-v1", base);
    server.fail = (path) => (path === base ? json({}, 500) : null);
    server.changed = [id(1)];
    server.changedRows = { [id(1)]: [ROW] };
    await copy.run();
    server.fail = () => null;
    server.changed = [];
    server.changedRows = {};
    server.asked = [];
    await copy.run();
    assert.ok(server.asked.includes(row));
  });
});

test("what failed counts as changed; few failures are an update, all pages or many are not", () => {
  const failed: OfflineFailed[] = [
    { url: `/api/pages/${id(1)}`, reason: "failed" },
    { url: `/api/pages/${id(2)}/rows/${ROW}`, reason: "failed" },
    { url: `/api/files/${FILE}`, reason: "failed" },
    { url: "/", reason: "failed" },
  ];
  assert.deepEqual(withFailed({ changed: [id(1), id(3)], rows: {}, files: [] }, failed), { changed: [id(1), id(3)], rows: { [id(2)]: [ROW] }, files: [FILE] });
  assert.deepEqual(recoveredRows({}, { [id(1)]: [ROW] }, failed, []), { [id(1)]: [ROW] });
  assert.deepEqual(recoveredRows({}, { [id(1)]: [ROW] }, failed, failed), {});

  const pages = (n: number, reason: OfflineFailed["reason"] = "server") => Array.from({ length: n }, (_, i): OfflineFailed => ({ url: `/api/pages/${id(i + 1)}`, reason }));
  assert.equal(countsAsUpdate({ pages: 1, others: 0, failed: pages(1) }), false);
  assert.equal(countsAsUpdate({ pages: 5, others: 0, failed: pages(3) }), true);
  assert.equal(countsAsUpdate({ pages: 100, others: 0, failed: pages(10) }), true);
  assert.equal(countsAsUpdate({ pages: 100, others: 0, failed: pages(11) }), false);
  const files = (reason: OfflineFailed["reason"]) => Array.from({ length: 50 }, (_, i): OfflineFailed => ({ url: `/api/files/${id(i + 1)}`, reason }));
  assert.equal(countsAsUpdate({ pages: 10, others: 50, failed: files("size") }), true);
  assert.equal(countsAsUpdate({ pages: 10, others: 50, failed: files("server") }), true);
  assert.equal(countsAsUpdate({ pages: 10, others: 50, failed: files("failed") }), false);
});

test("the settings name each page once, the app once, with the server's error", () => {
  const { open } = missedItems([
    { url: `/api/pages/${id(1)}/rows/${ROW}`, reason: "failed" },
    { url: `/api/pages/${id(1)}`, reason: "server", status: 500 },
    { url: "/", reason: "failed" },
    { url: "/api/offline/assets", reason: "failed" },
  ]);
  assert.deepEqual(open, { count: 3, pages: [{ page: id(1), status: 500 }, { page: null }] });
  assert.equal(missedItems(undefined).open.count, 0);
});
