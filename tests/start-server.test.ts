import assert from "node:assert/strict"
import { once } from "node:events"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test, type TestContext } from "node:test"
import { gzipSync } from "node:zlib"
import { clientAddress } from "../modules/platform/client-address"
import { createStartServer, drainServer } from "../scripts/start-server.mjs"

const after = Symbol.for("flowplan.registerAfter")
type NodeRequest = Request & { [after]: (run: () => Promise<void>) => void }

async function start(t: TestContext, handler: (request: NodeRequest) => Response | Promise<Response>) {
  const root = mkdtempSync(join(tmpdir(), "flowplan-start-http-"))
  const client = join(root, "client")
  mkdirSync(join(client, "assets"), { recursive: true })
  mkdirSync(join(root, "compressed/assets"), { recursive: true })
  writeFileSync(join(root, "compressed/assets/main-a.js.gz"), gzipSync("app()"))
  writeFileSync(join(client, "assets/main-a.js"), "app()")
  writeFileSync(join(client, "assets/manifest.json"), "private")
  const server = createStartServer({ fetch: handler }, client, ["assets/main-a.js"], ["assets/main-a.js"])
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  t.after(async () => {
    await drainServer(server, Date.now() + 1000)
    rmSync(root, { recursive: true, force: true })
  })
  const address = server.address()
  assert.ok(address instanceof Object)
  return "http://127.0.0.1:" + address.port
}

test("Start honors the standalone keep-alive timeout in milliseconds", (t) => {
  const previous = process.env.KEEP_ALIVE_TIMEOUT
  t.after(() => {
    if (previous === undefined) delete process.env.KEEP_ALIVE_TIMEOUT
    else process.env.KEEP_ALIVE_TIMEOUT = previous
  })
  const timeout = () => {
    const server = createStartServer({ fetch: () => new Response() }, "", [])
    assert.ok("keepAliveTimeout" in server)
    return server.keepAliveTimeout
  }
  delete process.env.KEEP_ALIVE_TIMEOUT
  const defaultTimeout = timeout()
  process.env.KEEP_ALIVE_TIMEOUT = "65000"
  assert.equal(timeout(), 65_000)
  for (const invalid of ["0", "-1", "invalid"]) {
    process.env.KEEP_ALIVE_TIMEOUT = invalid
    assert.equal(timeout(), defaultTimeout)
  }
})

test("Start keeps proxy hop selection and the zero-trust setting for direct requests", async (t) => {
  const previous = process.env.FLOWPLAN_TRUSTED_PROXIES
  t.after(() => {
    if (previous === undefined) delete process.env.FLOWPLAN_TRUSTED_PROXIES
    else process.env.FLOWPLAN_TRUSTED_PROXIES = previous
  })
  const url = await start(t, (request) => new Response(clientAddress(request.headers)))
  const read = async (headers: Record<string, string>) => (await fetch(url, { headers })).text()
  const proxy = { "x-forwarded-for": "192.0.2.1, 192.0.2.2, 192.0.2.3", "x-real-ip": "192.0.2.4" }
  process.env.FLOWPLAN_TRUSTED_PROXIES = "2"
  assert.equal(await read(proxy), "192.0.2.2")
  assert.equal(await read({ "x-real-ip": "192.0.2.4" }), "")
  assert.equal(await read({ "x-forwarded-for": ", ", "x-real-ip": "" }), "127.0.0.1")
  process.env.FLOWPLAN_TRUSTED_PROXIES = "0"
  assert.equal(await read(proxy), "")
  assert.equal(await read({}), "")
})

test("Start serves only allowlisted client assets with MIME, ETag and HEAD support", async (t) => {
  const url = await start(t, () => new Response("route"))
  const response = await fetch(url + "/assets/main-a.js")
  assert.match(response.headers.get("content-type") || "", /javascript/)
  assert.equal(response.headers.get("content-encoding"), "gzip")
  assert.equal(response.headers.get("vary"), "Accept-Encoding")
  assert.equal(response.headers.get("x-content-type-options"), "nosniff")
  assert.equal(await response.text(), "app()")
  const etag = response.headers.get("etag")
  assert.ok(etag)
  const headers = { "if-none-match": etag }
  assert.equal((await fetch(url + "/assets/main-a.js", { headers })).status, 304)
  const head = await fetch(url + "/assets/main-a.js", { method: "HEAD", headers: { "accept-encoding": "gzip;q=0" } })
  assert.equal(head.headers.get("content-encoding"), null)
  assert.equal(head.headers.get("content-length"), "5")
  assert.equal(await head.text(), "")
  assert.equal((await fetch(url + "/assets/manifest.json")).status, 404)
  assert.equal(await (await fetch(url + "/server/server.js")).text(), "route")
})

test("Start forwards cloneable streaming requests, DAV methods and multiple cookies", { timeout: 5000 }, async (t) => {
  const received = Promise.withResolvers<void>()
  const url = await start(t, async (request) => {
    const copy = new Request(request, { headers: request.headers })
    received.resolve()
    const headers = new Headers()
    headers.append("set-cookie", "one=1")
    headers.append("set-cookie", "two=2")
    return new Response(copy.method + " " + (await copy.text()), { headers })
  })
  const body = new TransformStream<Uint8Array>()
  const writer = body.writable.getWriter()
  const upload = { method: "POST", body: body.readable, duplex: "half" }
  const result = fetch(url + "/upload", upload)
  await writer.write(new TextEncoder().encode("first"))
  await received.promise
  await writer.write(new TextEncoder().encode("last"))
  await writer.close()
  const response = await result
  assert.equal(await response.text(), "POST firstlast")
  assert.deepEqual(response.headers.getSetCookie(), ["one=1", "two=2"])
  for (const method of ["PROPFIND", "REPORT"]) {
    const dav = await fetch(url + "/dav", { method, body: "data" })
    assert.equal(await dav.text(), method + " data")
  }
})

test("Start streams events, aborts on disconnect and runs after work once", { timeout: 5000 }, async (t) => {
  const closed = Promise.withResolvers<void>()
  const settled = Promise.withResolvers<void>()
  let count = 0
  const url = await start(t, (request) => {
    request.signal.addEventListener("abort", () => closed.resolve())
    request[after](async () => {
      count++
      settled.resolve()
    })
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("data: event\n\n"))
        },
      }),
      { headers: { "Content-Type": "text/event-stream" } },
    )
  })
  const response = await fetch(url + "/events")
  assert.ok(response.body)
  const reader = response.body.getReader()
  assert.equal(new TextDecoder().decode((await reader.read()).value), "data: event\n\n")
  assert.equal(count, 0)
  await reader.cancel()
  await Promise.all([closed.promise, settled.promise])
  assert.equal(count, 1)
})

test("Start hands WebSocket upgrades to the mail relay and refuses the others", async (t) => {
  const { installMailRelay } = await import("../modules/mail/mail-relay-install")
  const http = await import("node:http")
  installMailRelay(http.Server)
  let handled = 0
  const origin = await start(t, () => {
    handled++
    return new Response("app")
  })
  const upgrade = (path: string) =>
    new Promise<string>((resolve, reject) => {
      const request = http.request(origin + path, { headers: { Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==" } })
      request.on("response", (response) => {
        let body = ""
        response.on("data", (chunk) => (body += chunk))
        response.on("end", () => resolve(`${response.statusCode} ${body}`))
      })
      request.on("upgrade", (response, socket) => {
        socket.destroy()
        resolve(String(response.statusCode))
      })
      request.on("error", reject)
      request.end()
    })
  // The relay answers with a reason (here: the mail client is off), the
  // server's own refusal without; the app never sees either.
  assert.equal(await upgrade("/api/mail/relay"), "404 Not Found")
  assert.equal(await upgrade("/api/other"), "404 ")
  assert.equal(handled, 0)
})
