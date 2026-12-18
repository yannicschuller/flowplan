import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { brotliDecompressSync, gunzipSync } from "node:zlib"

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-http-compression-"))
process.env.APP_URL = "https://app.example.org"
const { handleHttp } = await import("../app/http-entry")
const { compressionFor } = await import("../modules/platform/http-compression")

const app = (path: string, init?: RequestInit) => new Request(new URL(path, process.env.APP_URL), init)
const json = JSON.stringify({ pages: Array.from({ length: 400 }, (_, i) => ({ id: `page-${i}`, title: `Seite ${i}`, parent_id: null })) })
const bytes = async (res: Response) => Buffer.from(await res.arrayBuffer())
const decoded = async (res: Response) => {
  const body = await bytes(res)
  const encoding = res.headers.get("content-encoding")
  return (encoding === "br" ? brotliDecompressSync(body) : encoding === "gzip" ? gunzipSync(body) : body).toString("utf8")
}
const serve = (response: () => Response, headers: Record<string, string> = {}, init: RequestInit = {}) =>
  handleHttp(app("/", { ...init, headers: { "accept-encoding": "gzip, deflate, br, zstd", ...headers } }), async () => response())
const jsonAnswer = (headers: Record<string, string> = {}, body = json) =>
  new Response(body, { headers: { "Content-Type": "application/json", ETag: 'W/"abc"', ...headers } })

test("HTML and JSON above the threshold come compressed by Accept-Encoding, with Vary and the ETag kept", async () => {
  const br = await serve(() => jsonAnswer())
  assert.equal(br.status, 200)
  assert.equal(br.headers.get("content-encoding"), "br")
  assert.match(br.headers.get("vary") ?? "", /accept-encoding/i)
  assert.equal(br.headers.get("etag"), 'W/"abc"')
  assert.equal(br.headers.get("content-length"), null)
  assert.equal(br.headers.get("cache-control"), "private, no-store")
  assert.equal(await decoded(br), json)

  const gzip = await serve(() => jsonAnswer(), { "accept-encoding": "gzip, deflate" })
  assert.equal(gzip.headers.get("content-encoding"), "gzip")
  assert.equal(await decoded(gzip), json)

  // A refused encoding is not chosen; the server's preference breaks ties.
  const refused = await serve(() => jsonAnswer(), { "accept-encoding": "br;q=0, gzip;q=0.5" })
  assert.equal(refused.headers.get("content-encoding"), "gzip")
  const preferred = await serve(() => jsonAnswer(), { "accept-encoding": "gzip;q=1, br;q=0.4" })
  assert.equal(preferred.headers.get("content-encoding"), "gzip")
  const star = await serve(() => jsonAnswer(), { "accept-encoding": "*" })
  assert.equal(star.headers.get("content-encoding"), "br")

  // A strong ETag names the bytes: the compressed answer carries it as a weak one.
  const strong = await serve(() => jsonAnswer({ ETag: '"abc"' }))
  assert.equal(strong.headers.get("etag"), 'W/"abc"')

  const html = "<!doctype html><html><body>" + "<p>Absatz</p>".repeat(400) + "</body></html>"
  const nonces: string[] = []
  const page = await handleHttp(app("/", { headers: { "accept-encoding": "br" } }), async (request) => {
    nonces.push(request.headers.get("x-nonce") ?? "")
    return new Response(html + nonces[0], { headers: { "Content-Type": "text/html; charset=utf-8" } })
  })
  assert.equal(page.headers.get("content-encoding"), "br")
  assert.ok(nonces[0] && page.headers.get("content-security-policy")?.includes("'nonce-" + nonces[0] + "'"))
  assert.equal(await decoded(page), html + nonces[0])
})

test("identity when not asked for, small, not modified, HEAD or turned off", async () => {
  const none = await serve(() => jsonAnswer(), { "accept-encoding": "" })
  assert.equal(none.headers.get("content-encoding"), null)
  assert.match(none.headers.get("vary") ?? "", /accept-encoding/i)
  assert.equal(await decoded(none), json)

  const identity = await serve(() => jsonAnswer(), { "accept-encoding": "identity, gzip;q=0, br;q=0" })
  assert.equal(identity.headers.get("content-encoding"), null)

  const small = await serve(() => jsonAnswer({}, '{"ok":true}'))
  assert.equal(small.headers.get("content-encoding"), null)
  assert.equal(await small.text(), '{"ok":true}')

  const notModified = await serve(() => new Response(null, { status: 304, headers: { ETag: 'W/"abc"' } }))
  assert.equal(notModified.status, 304)
  assert.equal(notModified.headers.get("content-encoding"), null)
  assert.equal(notModified.headers.get("etag"), 'W/"abc"')
  assert.match(notModified.headers.get("vary") ?? "", /accept-encoding/i)

  const head = await serve(() => jsonAnswer(), {}, { method: "HEAD" })
  assert.equal(head.headers.get("content-encoding"), null)
  assert.equal(head.body, null)

  process.env.FLOWPLAN_COMPRESS = "off"
  try {
    const off = await serve(() => jsonAnswer())
    assert.equal(off.headers.get("content-encoding"), null)
    assert.equal(off.headers.get("vary"), null)
    assert.equal(await off.text(), json)
  } finally {
    delete process.env.FLOWPLAN_COMPRESS
  }
})

test("streams, downloads, other types and encoded answers stay as they are", async () => {
  const keep = async (response: Response) => {
    const res = await serve(() => response)
    assert.equal(res.headers.get("content-encoding"), response.headers.get("content-encoding"))
    return res
  }
  const events = await keep(new Response(json, { headers: { "Content-Type": "text/event-stream" } }))
  assert.equal(await events.text(), json)
  await keep(jsonAnswer({ "Content-Disposition": 'attachment; filename="export.json"' }))
  await keep(jsonAnswer({ "Cache-Control": "no-cache, no-transform" }))
  await keep(jsonAnswer({ "X-Accel-Buffering": "no" }))
  await keep(new Response(json, { headers: { "Content-Type": "image/svg+xml" } }))
  await keep(new Response(json, { headers: { "Content-Type": "application/zip" } }))
  await keep(jsonAnswer({ "Content-Encoding": "gzip" }))
  await keep(new Response(json, { status: 206, headers: { "Content-Type": "application/json", "Content-Range": "bytes 0-9/100" } }))

  const decide = (path: string, headers: Record<string, string> = {}) =>
    compressionFor(
      new Request("https://app.example.org" + path, { headers: { "accept-encoding": "br" } }),
      new Response("x", { headers: { "Content-Type": "application/json", ...headers } }),
    )
  assert.equal(decide("/api/bootstrap"), "br")
  assert.equal(decide("/api/files/abc/html", { "Content-Type": "text/html" }), null)
  assert.equal(decide("/api/share/token/files/abc"), null)
  assert.equal(decide("/api/live"), null)
  assert.equal(decide("/api/calls/stream"), null)
})

test("a streamed page reaches the browser chunk by chunk, and a cancel reaches the source", { timeout: 10_000 }, async () => {
  let release!: () => void
  const later = new Promise<void>((resolve) => (release = resolve))
  let cancelled!: (reason: string) => void
  const cancel = new Promise<string>((resolve) => (cancelled = resolve))
  const shell = "<!doctype html><html><head><title>t</title></head><body>" + "<div>Shell</div>".repeat(200)
  const source = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(new TextEncoder().encode(shell))
      await later
      controller.enqueue(new TextEncoder().encode("<p>late</p></body></html>"))
      controller.close()
    },
  })
  const res = await serve(() => new Response(source, { headers: { "Content-Type": "text/html" } }), { "accept-encoding": "gzip" })
  assert.equal(res.headers.get("content-encoding"), "gzip")
  const reader = res.body!.pipeThrough(new DecompressionStream("gzip")).pipeThrough(new TextDecoderStream()).getReader()
  let text = ""
  // The shell arrives in full before the rest of the page is released.
  while (text.length < shell.length) {
    // Unflushed, this read waits for the release below and the test times out.
    const chunk = await reader.read()
    assert.equal(chunk.done, false)
    text += chunk.value
  }
  assert.equal(text, shell)
  release()
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) text += chunk.value
  assert.equal(text, shell + "<p>late</p></body></html>")

  const endless = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(new TextEncoder().encode("<p>more</p>".repeat(200)))
    },
    cancel(reason) {
      cancelled(String(reason))
    },
  })
  const open = await serve(() => new Response(endless, { headers: { "Content-Type": "text/html" } }))
  assert.equal(open.headers.get("content-encoding"), "br")
  const body = open.body!.getReader()
  await body.read()
  await body.cancel("gone")
  assert.equal(await cancel, "gone")
})

test("a page that pauses below the threshold sends its shell at once, and an abort meanwhile reaches the source", { timeout: 5_000 }, async () => {
  let release!: () => void
  const later = new Promise<void>((resolve) => (release = resolve))
  let cancelled!: (reason: string) => void
  const cancel = new Promise<string>((resolve) => (cancelled = resolve))
  const source = () =>
    new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(new TextEncoder().encode("<!doctype x"))
        await later
        controller.enqueue(new TextEncoder().encode("<p>late</p>"))
        controller.close()
      },
      cancel(reason) {
        cancelled(String(reason))
      },
    })
  const res = await serve(() => new Response(source(), { headers: { "Content-Type": "text/html" } }), { "accept-encoding": "gzip" })
  const reader = res.body!.pipeThrough(new DecompressionStream("gzip")).pipeThrough(new TextDecoderStream()).getReader()
  // Before the source goes on: the shell is already there.
  const first = await reader.read()
  assert.equal(first.value, "<!doctype x")
  await reader.cancel("gone")
  assert.equal(await cancel, "gone")
  release()
})

test("an HTML answer keeps its own no-transform and goes out as it is", async () => {
  const html = "<!doctype html><p>" + "x".repeat(2048) + "</p>"
  const res = await serve(() => new Response(html, { headers: { "Content-Type": "text/html", "Cache-Control": "private, no-store, no-transform" } }))
  assert.equal(res.headers.get("content-encoding"), null)
  assert.equal(res.headers.get("cache-control"), "private, no-store, no-transform")
  assert.equal(await res.text(), html)
})
