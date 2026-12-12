import test from "node:test"
import assert from "node:assert/strict"
import { QueryClient } from "@tanstack/react-query"
import { createSwrCache, pageKey, rowKey, bootKey, snapshotKey } from "../modules/shared/swr-cache"

test("workspace snapshots share the router QueryClient and respect policy and account changes", () => {
  const client = new QueryClient()
  const cache = createSwrCache()
  const page = pageKey("a")
  const row = rowKey("a", "r")
  const boot = bootKey("workspace")
  cache.scope("member", client)
  for (const key of [page, row, boot]) {
    const value = { key }
    cache.set(key, value, { policy: "memory", version: "1" })
    const data = client.getQueryData(snapshotKey("member", key))
    assert.ok(data)
    assert.equal(data, cache.get(key))
    assert.equal(cache.get(key)?.value, value)
  }
  client.removeQueries({ queryKey: snapshotKey("member", row) })
  assert.equal(cache.get(row), undefined)
  cache.set(page, { locked: true }, { policy: "none" })
  assert.equal(client.getQueryData(snapshotKey("member", page)), undefined)
  cache.scope("other", client)
  assert.equal(client.getQueryData(snapshotKey("member", boot)), undefined)
  assert.equal(cache.get(boot), undefined)
  cache.set(page, { data: "memory" }, { policy: "memory" })
  cache.clear()
  assert.equal(client.getQueryCache().getAll().length, 0)
})

test("late prefetch cannot overwrite live data or leave a snapshot after logout", async (t) => {
  const { appCache, clearAppCache } = await import("../modules/shared/swr-cache")
  const { configurePrefetch, pendingPrefetch, prefetchPage, PREFETCH_HEADER } = await import("../modules/app-shell/ui/prefetch")
  const client = new QueryClient()
  const cache = appCache()
  cache.scope("member", client)
  const headers: Headers[] = []
  const signals: (AbortSignal | null | undefined)[] = []
  let reply!: (response: Response) => void
  t.mock.method(globalThis, "fetch", (_url: string, init: RequestInit) => {
    headers.push(new Headers(init.headers))
    signals.push(init.signal)
    return new Promise<Response>((resolve) => {
      reply = resolve
    })
  })
  configurePrefetch({ policy: () => "memory", page: () => ({ version: "1", kind: "document" }) })
  prefetchPage("a")
  const pending = pendingPrefetch(pageKey("a"))
  assert.ok(pending)
  assert.equal(headers[0].get(PREFETCH_HEADER), "1")
  cache.set(pageKey("a"), { html: "live" }, { version: "2", policy: "memory" })
  reply(Response.json({ html: "stale" }))
  await pending
  assert.deepEqual(cache.get(pageKey("a"))?.value, { html: "live" })
  prefetchPage("b")
  const late = pendingPrefetch(pageKey("b"))
  clearAppCache()
  assert.ok(signals[1]?.aborted)
  cache.scope("next", client)
  reply(Response.json({ html: "should not survive" }))
  await late
  assert.equal(cache.get(pageKey("b")), undefined)
  clearAppCache()
})

test("a language change or a stricter page policy cannot restore old tab data", () => {
  const items = new Map<string, string>()
  const storage = {
    get length() {
      return items.size
    },
    key: (index: number) => [...items.keys()][index] ?? null,
    getItem: (key: string) => items.get(key) ?? null,
    setItem(key: string, value: string) {
      items.set(key, value)
    },
    removeItem(key: string) {
      items.delete(key)
    },
  }
  const client = new QueryClient()
  const cache = createSwrCache({ storage })
  const page = pageKey("database")
  const row = rowKey("database", "row")
  cache.scope("account", client, "de")
  cache.set(page, "title", { policy: "persist" })
  assert.ok(client.getQueryData(snapshotKey("account", page, "de")))
  cache.scope("account", client, "ja")
  assert.equal(client.getQueryData(snapshotKey("account", page, "de")), undefined)
  assert.equal(cache.get(page), undefined)
  for (const policy of ["memory", "none"] as const) {
    cache.set(page, "public", { policy: "persist" })
    cache.set(row, "record", { policy: "persist" })
    cache.set(page, "private", { policy })
    const reloaded = createSwrCache({ storage })
    reloaded.scope("account", undefined, "ja")
    assert.equal(reloaded.get(page), undefined)
    assert.equal(reloaded.get(row), undefined)
    assert.equal(cache.get(row), undefined)
  }
  cache.clear()
})

test("the combined record request cannot outlive sign-out or leak across accounts", async () => {
  const { appCache, clearAppCache } = await import("../modules/shared/swr-cache")
  const { recordPart } = await import("../modules/databases/record-context-client")
  let reads = 0
  const load = async () => Response.json({ related: ++reads })
  const related = () => recordPart("page", "row", "related", async () => 0, load)
  appCache().scope("first")
  assert.equal(await related(), 1)
  assert.equal(await related(), 1)
  appCache().scope("other")
  assert.equal(await related(), 2)
  clearAppCache()
  appCache().scope("first")
  assert.equal(await related(), 3)
  clearAppCache()
})
