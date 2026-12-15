// The offline copy's cleanup keeps what changes on this device still need
// (modules/offline/ui/offline.ts lockedKeys, with the queue's storage names
// of modules/offline/offline-queue.ts queueKeys), and the cache keys are read
// alike everywhere (modules/shared/offline-keys.ts).
import { test } from "node:test";
import { Storage } from "happy-dom";
import assert from "node:assert/strict";
import { setOfflineRecords } from "../modules/offline/ui/offline";
import { queueKeys } from "../modules/offline/offline-queue";
import { DATA_CACHE, SETTINGS_CACHE, OFFLINE_MARKER, responseEntry, type AppOfflineBridge, type StoredEntry } from "../modules/ui/offline-store";
import { fileOfKey, pageOfKey, rowOfKey } from "../modules/shared/offline-keys";

class MemoryBridge implements AppOfflineBridge {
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
    this.caches.get(cache)!.set(key, entry);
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

const id = (n: number) => `5a1e3c2d-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("switching record contents off keeps the records and files that changes on this device name", async () => {
  const [page, made, r1, r2, r3, r4, r5, f1, f2] = [1, 2, 11, 12, 13, 14, 15, 21, 22].map(id);
  const keys = queueKeys("u1");
  const storage = new Storage();
  for (const [key, value] of [
    [keys.queue, JSON.stringify([
      { id: "c1", kind: "update", pageId: page, rowId: r1, version: 1, cells: {}, base: {}, at: 1 },
      { id: "c2", kind: "page", pageId: made, workspaceId: "w1", spaceId: "s1", parentId: null, pageKind: "database", title: "", icon: "", at: 1 },
      { id: "c3", kind: "upload", pageId: made, fileId: f1, name: "a.png", type: "image/png", size: 1, at: 1 },
    ])],
    [keys.failed, JSON.stringify([{ change: { id: "c4", kind: "delete", pageId: page, rowId: r2, at: 1 }, reason: "", at: 1 }])],
    [keys.conflicts, JSON.stringify([{ change: { id: "c5", kind: "update", pageId: page, rowId: r3, version: 1, cells: {}, base: {}, at: 1 }, current: null, fields: [] }])],
  ]) storage.setItem(key, value);
  const bridge = new MemoryBridge();
  const window = Object.assign(new EventTarget(), { FlowplanApp: { offline: bridge }, isSecureContext: true });
  const globals = { window, localStorage: storage };
  const saved = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  try {
    await bridge.put(SETTINGS_CACHE, OFFLINE_MARKER, await responseEntry(Response.json({ user: "u1", since: 1, workspace: "w1", includeRecords: true })));
    const stored = [`/api/pages/${page}`, ...[r1, r2, r3, r4].map((r) => `/api/pages/${page}/rows/${r}`), `/api/pages/${made}/rows/${r5}`, `/api/files/${f1}`, `/api/files/${f2}`];
    for (const key of stored) await bridge.put(DATA_CACHE, key, await responseEntry(Response.json({})));

    await setOfflineRecords(false);

    assert.deepEqual(
      [...bridge.caches.get(DATA_CACHE)!.keys()],
      stored.filter((key) => !key.endsWith(r4) && !key.endsWith(f2)),
    );
  } finally {
    for (const [key, descriptor] of saved) Object.defineProperty(globalThis, key, descriptor ?? { value: undefined, configurable: true, writable: true });
  }
});

test("cache keys name a page, record or file in lower case, and nothing else", () => {
  const page = "5A1E3C2D-0000-4000-8000-0000000000A1";
  const row = "5a1e3c2d-0000-4000-8000-0000000000b2";
  assert.equal(pageOfKey(`/api/pages/${page}`), page.toLowerCase());
  assert.equal(pageOfKey(`/api/pages/${page}?rows=slim`), page.toLowerCase());
  assert.equal(pageOfKey(`/api/pages/${page}/rows/${row}`), page.toLowerCase());
  assert.equal(pageOfKey(`/api/pages/${page}x`), null);
  assert.equal(pageOfKey("/api/pages/not-a-page"), null);
  assert.deepEqual(rowOfKey(`/api/pages/${page}/rows/${row}`), { page: page.toLowerCase(), row });
  assert.equal(rowOfKey(`/api/pages/${page}/rows`), null);
  assert.equal(fileOfKey(`/api/files/${row}?download=1`), row);
  assert.equal(fileOfKey(`/api/pages/${page}`), null);
});
