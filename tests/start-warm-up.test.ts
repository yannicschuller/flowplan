// Warm-up after a start (scripts/start-server.mjs, warmUpAfterListen; called
// by the standalone server, scripts/start-entry.mjs): once the server
// listens, the start page and the API are requested once through the app,
// without a session, so the first real request no longer waits while Node
// reads and compiles their chunks. Listening and other requests never wait
// for it, and a failing warm-up stays quiet.
import assert from "node:assert/strict"
import { once } from "node:events"
import { mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test, type TestContext } from "node:test"
import { createStartServer, drainServer, warmUpAfterListen } from "../scripts/start-server.mjs"

async function start(t: TestContext, handler: (request: Request) => Response | Promise<Response>, delay: number) {
  const root = mkdtempSync(join(tmpdir(), "flowplan-start-warm-up-"))
  const client = join(root, "client")
  mkdirSync(client, { recursive: true })
  const app = { fetch: handler }
  const server = createStartServer(app, client, [])
  warmUpAfterListen(server, app, delay)
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  t.after(async () => {
    await drainServer(server, Date.now() + 1000)
    rmSync(root, { recursive: true, force: true })
  })
  const address = server.address()
  assert.ok(address instanceof Object)
  return { origin: "http://127.0.0.1:" + address.port, port: address.port }
}
// Resolves once `count` requests reached the app.
function requests<T>(count: number) {
  const seen: T[] = []
  const { promise, resolve } = Promise.withResolvers<T[]>()
  return { seen, done: promise, add: (request: T) => seen.push(request) === count && resolve(seen) }
}

test("after listening, the start page and the API are requested once, without a session, after the first real request", async (t) => {
  const previous = process.env.APP_URL
  delete process.env.APP_URL
  t.after(() => {
    if (previous !== undefined) process.env.APP_URL = previous
  })
  const calls = requests<{ url: string; cookie: string | null }>(3)
  const { origin, port } = await start(
    t,
    (request) => {
      calls.add({ url: request.url, cookie: request.headers.get("cookie") })
      return new Response("<html>" + "x".repeat(100_000) + "</html>", { headers: { "content-type": "text/html" } })
    },
    200,
  )
  // Listening came first; nothing was requested yet.
  assert.deepEqual(calls.seen, [])
  assert.equal((await fetch(origin + "/first")).status, 200)
  const seen = await calls.done
  assert.deepEqual(
    seen.map((r) => r.url),
    [origin + "/first", `http://localhost:${port}/`, `http://localhost:${port}/api/health`],
  )
  assert.ok(seen.slice(1).every((r) => r.cookie === null))
})

test("the warm-up uses the app's address and stays quiet when it fails", async (t) => {
  const previous = process.env.APP_URL
  process.env.APP_URL = "https://app.example.org"
  const logged: unknown[] = []
  for (const method of ["error", "warn", "log"] as const) t.mock.method(console, method, (...args: unknown[]) => logged.push(args))
  t.after(() => {
    if (previous === undefined) delete process.env.APP_URL
    else process.env.APP_URL = previous
  })
  const calls = requests<string>(2)
  const { origin } = await start(
    t,
    (request) => {
      calls.add(request.url)
      if (request.url.startsWith("https://app.example.org/api/")) return Promise.reject(new Error("API down"))
      if (request.url.startsWith("https://app.example.org/")) throw new Error("render failed")
      return new Response("ok")
    },
    0,
  )
  assert.deepEqual(await calls.done, ["https://app.example.org/", "https://app.example.org/api/health"])
  assert.equal(await (await fetch(origin + "/after")).text(), "ok")
  assert.deepEqual(logged, [])
})
