import { onShutdownTask, SHUTDOWN_PHASE } from "@/modules/platform/cluster/runtime"
import { createHttpScope } from "@/modules/platform/http-context"
import { compressResponse } from "@/modules/platform/http-compression"
import { httpRedirect } from "@/modules/platform/http-redirect"
import { withReadMemo } from "@/modules/platform/read-memo"
import { serverError } from "@/modules/platform/request-context"
import { BUILD_HEADER } from "@/modules/platform/stale-copy"
import { routeHttp } from "../proxy"

type Render = (request: Request) => Response | Promise<Response>
type Scope = ReturnType<typeof createHttpScope>
const REGISTER_AFTER = Symbol.for("flowplan.registerAfter")
type NodeRequest = Request & { [REGISTER_AFTER]?: (work: () => Promise<void>) => void }

const pending = new Set<Promise<void>>()
onShutdownTask("http-after-work", SHUTDOWN_PHASE.work, async () => {
  while (pending.size) await Promise.allSettled(pending)
})

// The Node adapter knows when the socket finishes or closes. In the Fetch-only
// dev server, wait instead for the response stream to finish or be cancelled.
function afterResponse(request: NodeRequest, response: Response, scope: Scope) {
  if (!scope.hasWork()) return response
  const register = request[REGISTER_AFTER]
  let job: Promise<void> | undefined
  function finish() {
    if (!job) {
      request.signal.removeEventListener("abort", finish)
      job = scope.settle().then((results) => {
        for (const result of results) {
          if (result.status === "rejected") console.error("After response failed", result.reason)
        }
      })
      const active = job
      pending.add(active)
      active.finally(() => pending.delete(active)).catch((error) => {
        throw error
      })
    }
    return job
  }
  if (register) {
    register(finish)
    return response
  }
  if (!response.body || request.signal.aborted || request.method === "HEAD") {
    finish().catch(() => console.debug("After response work failed"))
    return response
  }
  request.signal.addEventListener("abort", finish, { once: true })
  const reader = response.body.getReader()
  return new Response(
    new ReadableStream(
      {
        async pull(controller) {
          try {
            const chunk = await reader.read()
            if (chunk.done) {
              controller.close()
              finish().catch(() => console.debug("After response work failed"))
            } else controller.enqueue(chunk.value)
          } catch (error) {
            controller.error(error)
            finish().catch(() => console.debug("After response work failed"))
          }
        },
        cancel(reason) {
          finish().catch(() => console.debug("After response work failed"))
          return reader.cancel(reason)
        },
      },
      { highWaterMark: 0 },
    ),
    response,
  )
}

async function dispatch(request: Request, render: Render) {
  const url = new URL(request.url)
  const path = url.pathname
  if (
    (request.method === "GET" || request.method === "HEAD") &&
    (path === "/" || path === "/login" || path === "/register") &&
    url.protocol === "http:" &&
    url.hostname === "127.0.0.1" &&
    (request.headers.get("host") ?? url.host) === url.host &&
    (request.headers.get("x-forwarded-host") ?? url.host) === url.host &&
    (request.headers.get("x-forwarded-proto") ?? "http") === "http" &&
    (request.headers.get("sec-fetch-mode") ?? "navigate") === "navigate"
  ) {
    const appOrigin = process.env.APP_URL?.replace(/\/$/, "")
    if (appOrigin === `http://localhost:${url.port || "80"}`) return httpRedirect(appOrigin + path + url.search)
  }
  if (path === "/docs" || path.startsWith("/docs/")) {
    const target = new URL("https://docs.flowplan.org")
    target.pathname = path.slice("/docs".length)
    target.search = url.search
    return httpRedirect(target, { status: 308 })
  }
  // The SSR loaders (src/server/) remember permission lookups for their
  // request, as the API routes do (modules/platform/content-locale.ts,
  // withRequestLocale): one memo per request, emptied by every write.
  if (!path.startsWith("/api/") || /^\/api\/docs\/?$/.test(path)) return withReadMemo(() => render(request))
  let segments: string[]
  try {
    // Split first: an encoded slash belongs to a single route parameter.
    segments = path.slice(5).replace(/\/$/, "").split("/").map(decodeURIComponent)
  } catch {
    return new Response("Bad request", { status: 400 })
  }
  const { dispatchApi } = await import("./api/[...path]/route")
  return dispatchApi(request, { params: Promise.resolve({ path: segments }) })
}

const STREAM = /^\/api\/(live|documents\/live|display\/events|displays\/present\/[^/]+\/events|whiteboards\/[^/]+\/cursors|share\/[^/]+\/(live|board)|calls\/stream)\/?$/
// A booking page its owner allows on other websites (proxy.ts, bookingFraming):
// frame-ancestors names them, X-Frame-Options cannot, so it is left out there.
const ON_WEBSITES = /(?:^|;)\s*frame-ancestors [^;]*https?:\/\//
const HTML_FILE = /^\/api\/(share\/[^/]+\/)?files\/[^/]+\/html\/?$/

async function withDefaults(request: Request, original: Response) {
  const path = new URL(request.url).pathname
  const headers = original.headers
  const type = headers.get("content-type") ?? ""
  headers.set("X-Content-Type-Options", "nosniff")
  headers.set("Permissions-Policy", "camera=(self), microphone=(self), display-capture=(self)")
  const onWebsites = path.startsWith("/book/") && ON_WEBSITES.test(headers.get("content-security-policy") ?? "")
  // The pages that take files (#1661) are never framed.
  if (path.startsWith("/collect/")) headers.set("X-Frame-Options", "DENY")
  if (!headers.has("X-Frame-Options") && !onWebsites) headers.set("X-Frame-Options", "SAMEORIGIN")
  if (HTML_FILE.test(path)) headers.set("Referrer-Policy", "no-referrer")
  else if (!headers.has("Referrer-Policy")) headers.set("Referrer-Policy", "strict-origin-when-cross-origin")
  if (STREAM.test(path) || type.startsWith("text/event-stream")) {
    headers.set("Cache-Control", "private, no-store, no-transform")
  } else if (
    type.startsWith("text/html") ||
    path.startsWith("/_serverFn/") ||
    headers.has("set-cookie") ||
    !headers.has("Cache-Control") ||
    (path.startsWith("/api/") && headers.get("Cache-Control") === "no-store")
  ) {
    // An explicit no-transform stays: it also keeps the answer uncompressed.
    const keep = /(?:^|,)\s*no-transform\s*(?:,|$)/i.test(headers.get("cache-control") ?? "")
    headers.set("Cache-Control", keep ? "private, no-store, no-transform" : "private, no-store")
  }
  const response = await compressResponse(request, original)
  if (request.method === "HEAD" && response.body) {
    response.body.cancel().catch(() => console.debug("HEAD response body cancel failed"))
    return new Response(null, response)
  }
  return response
}

function failure(cause: unknown) {
  return new Response("Internal Server Error", { status: serverError(cause) })
}

export async function handleHttp(request: Request, render: Render): Promise<Response> {
  try {
    const result = await routeHttp(request, async ({ headers, rewrite, auth, build }) => {
      // Vite supplies a Web-compatible request that Undici cannot clone
      // by identity. Forward the original stream without buffering uploads.
      const init: RequestInit & { duplex?: "half" } = {
        method: request.method,
        headers,
        signal: request.signal,
      }
      if (!rewrite && request.method !== "GET" && request.method !== "HEAD" && request.body) {
        init.body = request.body
        init.duplex = "half"
      }
      const forwarded = new Request(rewrite ?? request.url, init)
      const scope = createHttpScope(forwarded)
      auth?.response(scope)
      const result = await scope
        .run(() => dispatch(forwarded, render))
        .catch((cause: unknown) => (cause instanceof Response ? cause : failure(cause)))
      // Response.redirect and fetch can return immutable headers.
      const response = new Response(result.body, result)
      scope.cookies.apply(response.headers)
      if (build) response.headers.set(BUILD_HEADER, build)
      return afterResponse(request, response, scope)
    })
    // DAV discovery uses Response.redirect, whose headers are immutable.
    return withDefaults(request, new Response(result.body, result))
  } catch (error) {
    return withDefaults(request, failure(error))
  }
}
