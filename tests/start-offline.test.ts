import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { runInNewContext } from "node:vm"
import { offlineKind } from "../modules/offline/offline-kind"
import { storeApp } from "../modules/offline/ui/offline"

const origin = "https://app.example.test"
const worker: {
  offlineKind(request: { method: string; mode: string; headers: Headers }, url: URL): string | null
  notificationTarget(target: string): string
} = runInNewContext(readFileSync("public/sw.js", "utf8") + "\n({ offlineKind, notificationTarget });", {
  self: { location: { origin }, addEventListener() {} },
  URL,
  URLSearchParams,
})

test("Start native and service worker copies agree on navigation and notification targets", () => {
  const page = "/w/page/3fc222a8-a004-4a7a-bbfd-8278fd9bb266"
  const id = "c1508df7-6bee-41e0-8f0d-8836e7ddccae"
  const allowed = [
    "/w/home",
    ...["new", "search", "capture", "tasks", "study", "media", "chat", "graph", "tags", "trash", "library", "meetings", "admin/roles"].map(
      (section) => "/w/" + section,
    ),
    ...["tags", "space", "collection", "meeting", "meetings"].map((section) => "/w/" + section + "/" + id),
    "/w/library/" + id + "/" + id + "/" + id,
    "/w/chat/" + id + "/" + id,
    "/w/inbox",
    "/w/settings/notifications/push",
    "/w/chat/" + id,
    page,
    page + "?row=" + id + "&full=1",
    page + "?view=cards&study=1",
    page + "?thread=" + id,
  ]
  const refused = [
    "https://other.example.test/w/home",
    "/share/" + id,
    "/login",
    "/w/settings?invite=secret",
    "/w/chat/abc",
    "/w/chat/" + id + "/" + id + "/" + id,
    "/w/tasks/" + id,
    "/w/setup?config=secret",
    "/w/search?q=secret",
    "/w/collection/invalid",
    "/w/space/" + id + "/",
    page + "?full=1",
    page + "?page=" + id,
    page + "?row=" + id + "&row=" + id,
  ]
  for (const path of [...allowed, ...refused]) {
    const url = new URL(path, origin)
    const request = { method: "GET", mode: "navigate", headers: new Headers() }
    const expected = allowed.includes(path) ? "data" : null
    assert.equal(offlineKind({ method: "GET", url: url.href, navigate: true }, origin), expected, path)
    assert.equal(worker.offlineKind(request, url), expected, path)
    assert.equal(worker.notificationTarget(path), expected ? path : "/#inbox", path)
  }
  assert.equal(worker.notificationTarget("/#page=" + id), "/#page=" + id)
})

test("periodic refresh after upgrade stores changed pages and discards protected copies", async () => {
  const page = "3fc222a8-a004-4a7a-bbfd-8278fd9bb266"
  const key = "/api/pages/" + page
  const marker = "/__flowplan-offline"
  const entries = new Map([[marker, Response.json({ user: "me", workspace: "ws" })]])
  const cache = {
    keys: async () => [...entries.keys()].filter((key) => key !== marker).map((key) => new Request(new URL(key, origin))),
    match: async (key: string | Request) => entries.get(key instanceof Request ? key.url.slice(origin.length) : key)?.clone(),
    put: async (key: string, response: Response) => entries.set(key, response),
    delete: async (key: string) => entries.delete(key),
  }
  let protectedPage = false
  const refresh: () => Promise<void> = runInNewContext(readFileSync("public/sw.js", "utf8") + "\nbackgroundRefresh", {
    self: { location: { origin }, addEventListener() {} },
    URL,
    Response,
    caches: { open: async () => cache },
    fetch: async (url: string) => {
      if (url === "/api/bootstrap?workspace=ws") return Response.json({ user: { id: "me" } })
      if (url.startsWith("/api/offline/changes?")) return Response.json({ pages: [page], changed: [page], rows: [], now: 1 })
      if (url === "/api/offline/assets") return Response.json({ files: [] })
      assert.equal(url, key)
      return Response.json({ text: "updated" }, protectedPage ? { headers: { "X-Flowplan-No-Copy": "1" } } : {})
    },
  })
  await refresh()
  assert.deepEqual(await (await cache.match(key))?.json(), { text: "updated" })
  const refreshed = await cache.match(marker)
  assert.ok(refreshed)
  assert.equal((await refreshed.json()).cursor, 1)
  protectedPage = true
  await refresh()
  assert.equal(entries.has(key), false)
})

test("a stalled Vite chunk body is cancelled before the offline refresh can block", { timeout: 3000 }, async (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "caches")
  const cache = { keys: async () => [], put: async () => assert.fail("truncated asset stored") }
  const caches = { open: async () => cache, keys: async () => [] }
  Object.defineProperty(globalThis, "caches", { configurable: true, value: caches })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "caches", original)
    else Reflect.deleteProperty(globalThis, "caches")
  })
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: string, { signal }: { signal: AbortSignal }) =>
      new Response(
        new ReadableStream({
          start(controller) {
            signal.addEventListener("abort", () => controller.error(signal.reason))
          },
        }),
      ),
  )
  const result = await storeApp(
    { build: "test", version: "1", files: [{ path: "/assets/chunk.js", size: 20 }], bytes: 20 },
    { shell: true, live: async () => true, timeoutMs: 20 },
  )
  assert.equal(result.complete, false)
  assert.equal(result.stored, 0)
})
