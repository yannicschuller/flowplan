import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-http-loopback-"))
const app = "http://localhost:3428"
const alias = "http://127.0.0.1:3428"
process.env.APP_URL = app
const { handleHttp } = await import("../app/http-entry")
const render = () => new Response("rendered")

test("loopback entry pages move to the configured host before rendering or changing cookies", async () => {
  for (const method of ["GET", "HEAD"]) {
    for (const path of ["/", "/login", "/register"]) {
      const query = "?returnTo=%2Fw%2Fa%23b&next=//example.org&tag=a+%20b&tag=2"
      const request = new Request(alias + path + query, {
        method,
        headers: { host: "127.0.0.1:3428", cookie: "flowplan_session=old", "sec-fetch-mode": "navigate" },
      })
      const response = await handleHttp(request, render)
      assert.equal(response.status, 307)
      assert.equal(response.headers.get("location"), app + path + query)
      assert.equal(response.body, null)
      assert.equal(response.headers.get("set-cookie"), null)
      assert.equal(response.headers.get("cache-control"), "private, no-store")
      assert.match(response.headers.get("content-security-policy")!, /'nonce-/)
      assert.equal(response.headers.get("x-frame-options"), "SAMEORIGIN")
      assert.equal(response.headers.get("x-content-type-options"), "nosniff")
    }
  }
})

test("only same-port HTTP entry navigations from 127.0.0.1 redirect", async () => {
  for (const request of [
    new Request(app + "/login"),
    new Request("http://127.0.0.1:3427/login"),
    new Request("https://127.0.0.1:3428/login"),
    new Request("http://example.org:3428/login"),
    new Request(alias + "/login", { headers: { host: "example.org:3428" } }),
    new Request(alias + "/login", { headers: { "x-forwarded-host": "example.org" } }),
    new Request(alias + "/login", { headers: { "x-forwarded-proto": "https" } }),
    new Request(alias + "/login", { headers: { "sec-fetch-mode": "cors" } }),
    new Request(alias + "/login", { method: "POST" }),
    new Request(alias + "/register", { method: "OPTIONS" }),
    new Request(alias + "/login/other"),
    new Request(alias + "/api/docs"),
  ]) {
    const response = await handleHttp(request, render)
    assert.equal(await response.text(), "rendered", request.method + " " + request.url)
  }
  const health = await handleHttp(new Request(alias + "/api/health/live"), render)
  assert.equal(health.status, 200)
  assert.equal(health.headers.get("location"), null)
  const login = await handleHttp(new Request(alias + "/api/auth/password", { method: "POST", headers: { origin: alias } }), render)
  assert.equal(login.status, 403)
  assert.equal(login.headers.get("location"), null)
})

test("redirect requires an explicit localhost HTTP origin, never the default or reverse direction", async (t) => {
  t.after(() => {
    process.env.APP_URL = app
  })
  delete process.env.APP_URL
  assert.equal((await handleHttp(new Request("http://127.0.0.1:3000/login"), render)).status, 200)
  for (const origin of ["https://localhost:3428", "http://example.org:3428", app + "/subpath", "invalid"]) {
    process.env.APP_URL = origin
    assert.equal((await handleHttp(new Request(alias + "/login"), render)).status, 200, origin)
  }
  process.env.APP_URL = alias
  assert.equal((await handleHttp(new Request(app + "/login"), render)).status, 200)
  process.env.APP_URL = app + "/"
  assert.equal((await handleHttp(new Request(alias + "/login"), render)).headers.get("location"), app + "/login")
})
