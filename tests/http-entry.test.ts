import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, cookies, headers } from "../modules/platform/http-context"

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-http-entry-"))
process.env.APP_URL = "https://app.example.org"
process.env.PUBLIC_PAGES_URL = "https://share.example.org"
const { handleHttp } = await import("../app/http-entry")
const { PUBLIC_HOST_HEADER } = await import("../modules/publishing/public-pages")
const { CUSTOM_HOST_HEADER } = await import("../modules/publishing/custom-domain-routing")

const app = (path: string, init?: RequestInit) => new Request(new URL(path, process.env.APP_URL), init)
const unexpected = () => new Response("Unexpected renderer", { status: 599 })

test("concurrent renders have separate sessions and nonces, including redirects and failures", async () => {
  const run = (user: string, status: number) =>
    handleHttp(
      app("/", {
        headers: {
          cookie: "flowplan_session=" + user,
          "x-nonce": "forged",
          [PUBLIC_HOST_HEADER]: "1",
          [CUSTOM_HOST_HEADER]: "bad",
          rsc: "1",
          "next-router-prefetch": "1",
        },
      }),
      async (request) => {
        await new Promise((resolve) => setImmediate(resolve))
        const jar = await cookies()
        const nonce = (await headers()).get("x-nonce")
        if (
          !nonce ||
          nonce === "forged" ||
          nonce !== request.headers.get("x-nonce") ||
          request.headers.has(PUBLIC_HOST_HEADER) ||
          request.headers.has(CUSTOM_HOST_HEADER)
        )
          return unexpected()
        jar.set("user", jar.get("flowplan_session")!.value, { httpOnly: true, secure: true, sameSite: "lax" })
        jar.delete({ name: "challenge", path: "/api/auth" })
        jar.set("nonce", nonce)
        if (status === 307) throw Response.redirect("https://app.example.org/login", 307)
        if (status === 500) throw new Error("secret")
        return new Response(nonce, { status, headers: { "Set-Cookie": "initial=value", "Content-Type": "text/html" } })
      },
    )
  const results = await Promise.all([run("alice", 200), run("bob", 307), run("carol", 500)])
  const nonces = new Set<string>()
  for (const [index, res] of results.entries()) {
    assert.equal(res.status, [200, 307, 500][index])
    const changes = res.headers.getSetCookie()
    assert.equal(changes.length, index === 0 ? 4 : 3)
    const user = ["alice", "bob", "carol"][index]
    assert.ok(changes.includes("user=" + user + "; Path=/; HttpOnly; Secure; SameSite=Lax"))
    assert.match(
      changes.find((cookie) => cookie.startsWith("challenge="))!,
      /Max-Age=0; Path=\/api\/auth; Expires=Thu, 01 Jan 1970/,
    )
    const nonce = decodeURIComponent(
      changes
        .find((cookie) => cookie.startsWith("nonce="))!
        .split(";")[0]
        .slice(6),
    )
    nonces.add(nonce)
    assert.ok(res.headers.get("content-security-policy")?.includes("'nonce-" + nonce + "'"))
    assert.equal(res.headers.get("cache-control"), "private, no-store")
    assert.equal(res.headers.get("x-frame-options"), "SAMEORIGIN")
    assert.equal(res.headers.get("x-content-type-options"), "nosniff")
    assert.equal(await res.text(), [nonce, "", "Internal Server Error"][index])
  }
  assert.equal(nonces.size, 3)
})

test("a separate Flowlet host serves only extension files, without session credentials or the app policy", async () => {
  const previous = process.env.FLOWPLAN_EXTENSION_ORIGIN
  process.env.FLOWPLAN_EXTENSION_ORIGIN = "https://ext.example.org"
  try {
    const extension = (path: string) =>
      new Request("https://ext.example.org" + path, {
        headers: { cookie: "flowplan_session=private", authorization: "Bearer private", "x-nonce": "forged" },
      })
    for (const path of ["/", "/api/me", "/ext/../login"]) {
      const denied = await handleHttp(extension(path), unexpected)
      assert.equal(denied.status, 404)
      assert.match(denied.headers.get("content-security-policy")!, /frame-ancestors 'none'/)
    }
    const policy = "default-src 'none'; sandbox allow-scripts"
    const file = await handleHttp(extension("/ext/sdk/1/flowlet.js"), async (request) => {
      const scoped = await headers()
      for (const key of ["cookie", "authorization", "x-nonce"]) {
        assert.equal(request.headers.has(key), false)
        assert.equal(scoped.has(key), false)
      }
      return new Response("sdk", { headers: { "Content-Security-Policy": policy } })
    })
    assert.equal(await file.text(), "sdk")
    assert.equal(file.headers.get("content-security-policy"), policy)
  } finally {
    if (previous === undefined) delete process.env.FLOWPLAN_EXTENSION_ORIGIN
    else process.env.FLOWPLAN_EXTENSION_ORIGIN = previous
  }
})

test("public host only forwards public credentials and rejects Start server functions", async () => {
  const onPublic = (path: string, method = "GET") =>
    new Request("https://share.example.org" + path, {
      method,
      headers: { cookie: "flowplan_session=private; flowplan_share=ok; flowplan-lang=en", authorization: "Bearer private" },
    })
  for (const method of ["GET", "POST"]) {
    assert.equal((await handleHttp(onPublic("/_serverFn/abc", method), unexpected)).status, 404)
    assert.equal((await handleHttp(onPublic("/api/bootstrap", method), unexpected)).status, 404)
  }
  const page = await handleHttp(onPublic("/share/token"), async () => Response.json(Object.fromEntries(await headers())))
  assert.equal(page.status, 200)
  const forwarded = await page.json()
  assert.equal(forwarded.cookie, "flowplan_share=ok; flowplan-lang=en")
  assert.equal(forwarded.authorization, undefined)
  assert.equal(forwarded[PUBLIC_HOST_HEADER], "1")
  assert.ok(page.headers.get("content-security-policy")?.includes(forwarded["x-nonce"]))
})

test("after work follows stream completion, cancellation and socket close exactly once", async () => {
  for (const action of ["read", "cancel", "abort", "close"]) {
    const controller = new AbortController()
    const request = app("/", { signal: controller.signal, headers: { cookie: "user=" + action } })
    let close!: () => Promise<void>
    if (action === "close")
      Reflect.set(request, Symbol.for("flowplan.registerAfter"), (fn: typeof close) => {
        close = fn
      })
    const log: string[] = []
    const result = await handleHttp(request, () => {
      after(async () => {
        log.push((await cookies()).get("user")!.value)
        after(() => log.push("nested"))
      })
      return new Response("stream", { headers: { "content-type": "text/event-stream" } })
    })
    assert.equal(result.headers.get("cache-control"), "private, no-store, no-transform")
    assert.deepEqual(log, [])
    if (action === "close") {
      await result.text()
      assert.deepEqual(log, [])
      await Promise.all([close(), close()])
    } else if (action === "read") {
      assert.equal(await result.text(), "stream")
    } else {
      if (action === "abort") controller.abort()
      await result.body!.cancel()
    }
    await new Promise((resolve) => setImmediate(resolve))
    assert.deepEqual(log, [action, "nested"])
  }
})

test("the catch-all retains HEAD, OPTIONS, method errors, decoding and HTML docs priority", async () => {
  const on = (path: string, method = "GET") => handleHttp(app(path, { method }), unexpected)
  const options = await on("/api/%68ealth/live/", "OPTIONS")
  assert.equal(options.status, 204)
  assert.equal(options.headers.get("allow"), "GET, HEAD, OPTIONS")
  assert.equal((await on("/api/health/live", "POST")).status, 405)
  const head = await on("/api/health/live", "HEAD")
  assert.equal(head.status, 200)
  assert.equal(head.body, null)
  assert.equal((await on("/api/%XX")).status, 400)
  const docs = await handleHttp(app("/api/docs"), () => new Response("docs"))
  assert.equal(await docs.text(), "docs")
  assert.match(docs.headers.get("content-security-policy")!, /'nonce-/)
  assert.equal((await on("/docs/guide?lang=en")).headers.get("location"), "https://docs.flowplan.org/guide?lang=en")
})

test("DAV discovery and non-standard verbs work on the wire", async (t) => {
  const { createAdaptorServer } = await import("@hono/node-server")
  const { once } = await import("node:events")
  const server = createAdaptorServer({ overrideGlobalObjects: false, fetch: (req) => handleHttp(req, unexpected) })
  t.after(() => server.close())
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const address = server.address()
  assert.ok(address instanceof Object)
  const origin = "http://127.0.0.1:" + address.port
  for (const dav of ["caldav", "carddav"]) {
    const url = origin + "/api/" + dav + "/"
    const discovery = await fetch(origin + "/.well-known/" + dav, { redirect: "manual" })
    assert.equal(discovery.status, 301)
    assert.equal(discovery.headers.get("location"), url)
    const options = await fetch(url, { method: "OPTIONS" })
    assert.equal(options.status, 200)
    assert.match(options.headers.get("allow")!, /PROPFIND, REPORT/)
    for (const method of ["PROPFIND", "REPORT"]) {
      const unauthorized = await fetch(url, { method, body: "<d:propfind xmlns:d='DAV:'/>" })
      assert.equal(unauthorized.status, 401)
      assert.match(unauthorized.headers.get("www-authenticate")!, /Basic/i)
      await unauthorized.body?.cancel()
    }
  }
})

test("real session cookies survive SSR, reject foreign origins and stop working on logout or expiry", async () => {
  const { run, id } = await import("../modules/platform/db")
  const { cookieName, currentUser, hash, issueSession } = await import("../modules/auth/auth")
  const create = async (name: string) => {
    const uid = id()
    await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, "sub-" + uid, name, name + "@example.org")
    const signedIn = await handleHttp(app("/"), async () => {
      await issueSession(uid, [])
      return new Response(null)
    })
    assert.equal(signedIn.status, 200)
    const value = signedIn.headers.getSetCookie().find((cookie) => cookie.startsWith(cookieName + "="))
    assert.ok(value)
    assert.match(value, /Max-Age=\d+; Path=\/; HttpOnly; Secure; SameSite=Lax/)
    return value.split(";")[0]
  }
  const identify = async (cookie: string) => {
    const response = await handleHttp(app("/", { headers: { cookie } }), async () => Response.json((await currentUser())?.name ?? null))
    return response.json()
  }
  const logout = (cookie: string, origin: string) => handleHttp(app("/api/auth/logout", { method: "POST", headers: { cookie, origin } }), unexpected)
  const alice = await create("Alice")
  const bob = await create("Bob")
  assert.deepEqual(await Promise.all([identify(alice), identify(bob)]), ["Alice", "Bob"])
  assert.equal((await logout(alice, "https://share.example.org")).status, 403)
  assert.equal(await identify(alice), "Alice")
  const out = await logout(alice, "https://app.example.org")
  assert.equal(out.status, 200)
  assert.match(out.headers.getSetCookie()[0], /Max-Age=0; Path=\//)
  assert.deepEqual(await Promise.all([identify(alice), identify(bob)]), [null, "Bob"])
  await run("UPDATE sessions SET expires=? WHERE token=?", Date.now() - 1000, hash(bob.slice(cookieName.length + 1)))
  assert.equal(await identify(bob), null)
})

test("custom domains hydrate the same publication as SSR without changing the visible URL", async () => {
  const { publicationToken, publicationRewrite } = await import("../modules/publishing/custom-domain-routing")
  const token = "public-token"
  const host = new Headers({ [CUSTOM_HOST_HEADER]: "blog.example.org" })
  assert.equal(publicationToken(new Headers(), "/share/private"), undefined)
  assert.equal(publicationToken(host, "/api/domains/sitemap"), undefined)
  assert.equal(publicationRewrite("../private"), undefined)
  for (const path of ["/", "/0f8fad5b-d9cb-469f-a165-70867728950e"]) {
    const server = "/share/" + token + (path === "/" ? "" : path)
    const rewrite = publicationRewrite(publicationToken(host, server))!
    const url = new URL("https://blog.example.org" + path + "?view=list#heading")
    const href = url.href
    assert.equal(rewrite.input({ url }).pathname, server)
    assert.equal(rewrite.output({ url }).href, href)
    for (const other of ["/share/another", "/api/bootstrap", "/login", "/robots.txt", "/_serverFn/action"]) {
      const url = new URL(other, href)
      assert.equal(rewrite.input({ url }).pathname, other)
      assert.equal(rewrite.output({ url }).pathname, other)
    }
  }
})
