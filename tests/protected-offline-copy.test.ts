// Protected pages (#950) never go into the device's offline copy, not even
// while the space is unlocked: the server marks their answers
// (X-Flowplan-No-Copy) and the copy's refresh (modules/offline/ui/offline.ts) does
// not keep them – also a protected page's file that an open page refers to.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { responseEntry, type AppOfflineBridge, type StoredEntry } from "../modules/ui/offline-store";
import { refreshOffline } from "../modules/offline/ui/offline";

class FakeBridge implements AppOfflineBridge {
  version = 1;
  copy = false;
  unreachable = false;
  caches = new Map<string, Map<string, StoredEntry>>();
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

test("the offline copy keeps no answer the server marks as protected", async (t) => {
  const bridge = new FakeBridge();
  const space = "5a1e3c2d-0000-4000-8000-000000000001";
  const open = "5a1e3c2d-0000-4000-8000-0000000000a1";
  const shielded = "5a1e3c2d-0000-4000-8000-0000000000a2";
  const picture = "5a1e3c2d-0000-4000-8000-0000000000f1";
  const secretPicture = "5a1e3c2d-0000-4000-8000-0000000000f2";
  const noCopy = { "X-Flowplan-No-Copy": "1" };
  const win = new Window({
    url: "https://flowplan.example.test/",
    settings: { fetch: { interceptor: {
      async beforeAsyncRequest({ request, window }) {
        const url = new URL(request.url);
        const path = url.pathname + url.search;
        const json = <T extends object>(value: T, headers: Record<string, string> = {}) => window.Response.json(value, { headers });
        if (path.startsWith("/api/bootstrap"))
          return json({ user: { id: "u1" }, workspace: { id: "w1" }, spaces: [{ id: space }], pages: [{ id: open, space_id: space, parent_id: null }, { id: shielded, space_id: space, parent_id: null }] });
        // A server that (wrongly or from an older list) names the protected page too.
        if (path.startsWith("/api/offline/changes")) return json({ now: "2026-12-06T10:00:00.000Z", full: true, pages: [open, shielded], changed: [], rows: {}, study: [] });
        if (path === "/api/offline/assets") return json({ build: "B9", version: "0.13.4", files: [], bytes: 0 });
        // The open page shows its own picture and, by hand, the protected page's.
        if (path === `/api/pages/${open}`) return json({ page: { id: open }, html: `<img src="/api/files/${picture}"><img src="/api/files/${secretPicture}">` });
        if (path === `/api/pages/${shielded}`) return json({ page: { id: shielded }, html: "<p>SECRET</p>" }, noCopy);
        if (path === `/api/files/${secretPicture}`) return new window.Response("SECRET-BYTES", { headers: { "content-type": "image/png", ...noCopy } });
        if (path === "/") return new window.Response("<html></html>", { headers: { "content-type": "text/html" } });
        return new window.Response(`body of ${path}`, { headers: { "content-type": "image/png" } });
      },
    } } },
  });
  t.after(() => win.happyDOM.close());
  const browser = { window: Object.assign(win, { FlowplanApp: { offline: bridge } }), fetch: win.fetch.bind(win), Event: win.Event, localStorage: win.localStorage };
  for (const [key, value] of Object.entries(browser)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  await bridge.put("flowplan-settings", "/__flowplan-offline", await responseEntry(Response.json({ user: "u1", since: 1, workspace: "w1", includeRecords: true })));
  assert.equal((await refreshOffline({ full: true })).status, "done");
  const kept = [...bridge.caches.values()].flatMap((entries) => [...entries.keys()]);
  assert.ok(kept.includes(`/api/pages/${open}`));
  assert.ok(kept.includes(`/api/files/${picture}`), "the open page's own picture is kept");
  assert.ok(!kept.includes(`/api/pages/${shielded}`), "no protected page");
  assert.ok(!kept.includes(`/api/files/${secretPicture}`), "no protected file");
});
