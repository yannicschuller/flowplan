import assert from "node:assert/strict"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"

const work = mkdtempSync(join(tmpdir(), "flowplan-drawio-resource-"))
process.env.FLOWPLAN_DATA_DIR = work
process.env.FLOWPLAN_DRAWIO_DIR = work
process.env.APP_URL = "https://app.example.org"
const { handleHttp } = await import("../app/http-entry")
const { serveResource } = await import("../src/server/resources")

function request(path: string, method = "GET") {
  return handleHttp(
    new Request(new URL(path, process.env.APP_URL), { method }),
    async (req) => (await serveResource(req)) ?? new Response("Unexpected renderer", { status: 599 }),
  )
}

test("Start serves the bundled draw.io editor at its version directory", async () => {
  const html = "<!doctype html><title>draw.io</title>"
  writeFileSync(join(work, "index.html"), html)
  writeFileSync(join(work, ".flowplan-drawio.json"), JSON.stringify({ version: "32.6.9" }))

  const editor = await request("/drawio/32.6.9/?embed=1")
  assert.equal(editor.status, 200)
  assert.equal(editor.headers.get("x-flowplan-drawio"), "32.6.9")
  assert.equal(await editor.text(), html)

  const head = await request("/drawio/32.6.9/", "HEAD")
  assert.equal(head.status, 200)
  assert.equal(head.body, null)

  const redirect = await request("/drawio/32.6.9?embed=1")
  assert.equal(redirect.status, 308)
  assert.equal(redirect.headers.get("location"), "/drawio/32.6.9/?embed=1")
  assert.equal((await request("/drawio/32.6.9/index.html/")).status, 404)
  assert.equal((await request("/drawio/32.6.9//")).status, 404)
  assert.equal((await request("/drawio/32.6.8/")).status, 404)
})
