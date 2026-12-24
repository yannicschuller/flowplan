// HTTP adapter for the standalone Start build. Only paths emitted by the
// asset build are served directly. Everything else goes through the app.
import { createAdaptorServer } from "@hono/node-server"
import { createReadStream } from "node:fs"
import { stat } from "node:fs/promises"
import { join } from "node:path"
import { Readable } from "node:stream"
import mime from "mime-types"

function securityHeaders(outgoing) {
  outgoing.setHeader("X-Content-Type-Options", "nosniff")
  outgoing.setHeader("Referrer-Policy", "strict-origin-when-cross-origin")
  outgoing.setHeader("X-Frame-Options", "SAMEORIGIN")
  outgoing.setHeader("Permissions-Policy", "camera=(self), microphone=(self), display-capture=(self)")
}

function acceptsGzip(request) {
  const encodings = request.headers.get("accept-encoding") || ""
  return encodings.split(",").some((value) => {
    const match = /^gzip(?:\s*;\s*q=([\d.]+))?$/i.exec(value.trim())
    return match && Number(match[1] ?? 1) > 0
  })
}

async function staticFile(request, client, file, hasGzip) {
  const gzip = hasGzip && acceptsGzip(request)
  const location = gzip ? join(client, "..", "compressed", file + ".gz") : join(client, file)
  const metadata = await stat(location)
  const etag = 'W/"' + metadata.size.toString(16) + "-" + Math.floor(metadata.mtimeMs).toString(16) + '"'
  const headers = new Headers({
    "Content-Type": mime.contentType(mime.lookup(file) || "application/octet-stream"),
    "Cache-Control": file.startsWith("assets/") ? "public, max-age=31536000, immutable" : "public, max-age=0, must-revalidate",
    ETag: etag,
    "Last-Modified": metadata.mtime.toUTCString(),
  })
  // The display's service worker (#1474) looks after /display, one level
  // above its own folder.
  if (file === "display/sw.js") {
    headers.set("Service-Worker-Allowed", "/display")
    headers.set("Cache-Control", "no-cache")
  }
  if (hasGzip) headers.set("Vary", "Accept-Encoding")
  if (gzip) headers.set("Content-Encoding", "gzip")
  if (request.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers })
  headers.set("Content-Length", String(metadata.size))
  const body = request.method === "HEAD" ? null : Readable.toWeb(createReadStream(location))
  return new Response(body, { headers })
}

// Keep the trigger on the original request so the request adapter can
// attach side effects without forcing a read of a streamed response.
function registerAfter(outgoing, fn) {
  const run = () =>
    Promise.resolve()
      .then(fn)
      .catch((error) => console.error("After response failed", error))
  if (outgoing.closed || outgoing.destroyed) return run()
  outgoing.once("close", run)
}

export function createStartServer(entry, client, publicFiles, gzipFiles = []) {
  const assets = new Map(publicFiles.map((file) => ["/" + file.split("/").map(encodeURIComponent).join("/"), file]))
  const compressed = new Set(gzipFiles)
  const keepAliveTimeout = Number.parseInt(process.env.KEEP_ALIVE_TIMEOUT, 10)
  const server = createAdaptorServer({
    serverOptions: Number.isFinite(keepAliveTimeout) && keepAliveTimeout > 0 ? { keepAliveTimeout } : {},
    overrideGlobalObjects: false,
    async fetch(request, { incoming, outgoing }) {
      securityHeaders(outgoing)
      // installPeerStamp writes to Node's headers. A Fetch adapter may
      // materialize rawHeaders instead, so explicitly carry the TCP peer.
      const peer = incoming.socket.remoteAddress
      const stamp = globalThis[Symbol.for("flowplan.peerHeader")]
      if (stamp) {
        request.headers.delete(stamp)
        if (peer) request.headers.set(stamp, peer)
      }
      const url = new URL(request.url)
      if (request.method === "GET" || request.method === "HEAD") {
        const file = assets.get(url.pathname)
        if (file) return staticFile(request, client, file, compressed.has(file))
        if (url.pathname.startsWith("/assets/")) return new Response(null, { status: 404 })
      }
      // The adapter's lazy Request lacks Undici's internal slots. The SSR
      // handler clones the incoming request before forwarding it.
      if (request.method === "TRACE") return new Response(null, { status: 405 })
      const forwarded = new Request(request.url, {
        method: request.method,
        headers: request.headers,
        body: request.body,
        duplex: "half",
        signal: request.signal,
      })
      // Refusal tracking reads Node headers, while the app reads Fetch headers.
      // Leave proxy selection (including zero trusted hops) to clientAddress.
      if (peer && !/[^,\s]/.test(forwarded.headers.get("x-forwarded-for") || "") && !forwarded.headers.get("x-real-ip")) {
        incoming.headers["x-forwarded-for"] = peer
        forwarded.headers.set("x-forwarded-for", peer)
      }
      forwarded[Symbol.for("flowplan.registerAfter")] = (fn) => registerAfter(outgoing, fn)
      const response = await entry.fetch(forwarded)
      // Left out by the app only for a booking page that other websites may
      // show (app/http-entry.ts, withDefaults).
      if (!response.headers.has("X-Frame-Options")) outgoing.removeHeader("X-Frame-Options")
      return response
    },
  })
  // Node emits "upgrade" only to a server that listens for it, else the
  // request handler answers it. The mail relay (modules/mail/mail-relay-install.ts)
  // takes its upgrades in `emit` before any listener; every other one is refused.
  server.on("upgrade", (_request, socket) => {
    socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n")
  })
  return server
}

// The first request after a start waited 4–17 s while Node read and
// compiled the server's chunks: the route tree, and the API's (5.6 MB).
// Once the server listens, the start page and the API are requested once
// through the app, in the background and without a session (the sign-in
// page, the health check: both only read). Nothing waits for it; when it
// fails, the first real request loads the chunks as before, so it says
// nothing. Only the standalone server calls it (scripts/start-entry.mjs).
const WARM_UP_PATHS = ["/", "/api/health"]
export function warmUpAfterListen(server, handler, delay = 1000) {
  server.once("listening", () => {
    const timer = setTimeout(async () => {
      const origin = process.env.APP_URL || "http://localhost:" + (server.address()?.port ?? 80)
      for (const path of WARM_UP_PATHS) {
        try {
          await (await handler.fetch(new Request(new URL(path, origin)))).arrayBuffer()
        } catch {}
      }
    }, delay)
    timer.unref()
  })
}

export function drainServer(server, deadline) {
  return new Promise((resolve) => {
    // Reserve time for pending writes and shutdown tasks after HTTP drain.
    const timeout = setTimeout(() => server.closeAllConnections(), Math.max(0, Math.floor((deadline - Date.now()) / 2)))
    timeout.unref()
    server.close(() => {
      clearTimeout(timeout)
      resolve()
    })
  })
}
