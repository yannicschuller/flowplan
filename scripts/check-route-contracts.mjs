// Run only against disposable production builds created by the test harness.
import assert from "node:assert/strict"
import { readFile, writeFile } from "node:fs/promises"
import { startProductionServer } from "./production-server.mjs"

const paths = [
  "/",
  "/login",
  "/register",
  "/demo",
  "/email-change",
  "/unsubscribe",
  "/link-account",
  "/passkey-add",
  "/reactivate",
  "/reset",
  "/welcome",
  "/presenter",
  "/share-target",
  "/api/docs",
  "/templates",
  "/templates/invalid",
  "/forms/invalid",
  "/share/invalid",
  "/share/invalid/invalid",
  "/meet/invalid",
  "/meet/r/invalid",
  "/book/invalid",
  "/book/invalid/invalid",
  "/book/m/invalid",
  "/book/link/invalid",
  "/collect/invalid",
  "/office/invalid",
  "/office/00000000-0000-4000-8000-000000000000",
  "/report",
  "/ticket/invalid",
  "/remote/invalid",
  "/remote/00000000-0000-4000-8000-000000000000",
  "/share-screen",
  "/share-screen/7K4M2QXP",
  "/display",
  "/missing-page",
  "/robots.txt",
  "/sitemap.xml",
  "/manifest.webmanifest",
  "/opengraph-image",
  "/api/health",
  "/api/bootstrap",
  "/.well-known/assetlinks.json",
  "/.well-known/apple-app-site-association",
  "/.well-known/flowplan-push",
]
const server = await startProductionServer({ distDir: process.env.CONTRACT_DIST })
try {
  const results = {}
  for (const path of paths) {
    const res = await fetch(server.origin + path, { redirect: "manual", headers: { "accept-language": "en", cookie: "flowplan-lang=en" } })
    const type = res.headers.get("content-type")?.split(";")[0]
    const body = type === "text/html" ? await res.text() : ""
    if (!body) await res.body?.cancel()
    const field = (value) => value?.replaceAll(server.origin, "{origin}") ?? null
    results[path] = {
      status: res.status,
      type,
      location: field(res.headers.get("location")),
      title: field(body.match(/<title[^>]*>([^<]*)<\/title>/)?.[1]),
      canonical: field(body.match(/<link[^>]+rel="canonical"[^>]+href="([^"]+)"/)?.[1]),
      lang: field(body.match(/<html[^>]+lang="([^"]+)"/)?.[1]),
      robots: field(body.match(/<meta[^>]+name="robots"[^>]+content="([^"]+)"/)?.[1])?.replaceAll(" ", "") ?? null,
    }
    if (res.status >= 500) console.error(path, server.log().slice(-1600))
  }
  if (process.env.CONTRACT_OUT) await writeFile(process.env.CONTRACT_OUT, JSON.stringify(results, null, 2))
  // Baseline captured twice from the standalone build of 103efcc9.
  // Redirects have no document in Start. For a 404 Next sometimes omitted
  // the html tag entirely, whereas Start always sets the request language.
  const baseline = JSON.parse(
    await readFile(process.env.CONTRACT_BASE ?? new URL("../tests/fixtures/next-route-contracts.json", import.meta.url), "utf8"),
  )
  for (const [url, expected] of Object.entries(baseline)) {
    const actual = results[url]
    if (expected.status >= 300 && expected.status < 400) {
      assert.equal(actual.status, expected.status, url)
      assert.equal(actual.location, expected.location, url)
    } else {
      if (expected.status === 404 && expected.type === "text/html" && expected.lang === null) expected.lang = "en"
      assert.deepEqual(actual, expected, url)
    }
  }
  const id = "bc8e3aca-5d8f-46dd-a158-aec990664edc"
  const deepLinks = [
    ["/w/home", "/#home"],
    ...[
      "tasks",
      "media",
      "search",
      "new",
      "capture",
      "library/" + id + "/" + id,
      "chat/" + id + "/" + id,
      "space/" + id,
      "collection/" + id,
      "meeting/" + id,
      "admin/roles",
      "tags/" + id,
    ].map((section) => ["/w/" + section, "/#" + section]),
    ["/w/setup?config=secret", null],
    ["/w/search?q=secret", null],
    ["/w/inbox", "/#inbox"],
    ["/w/settings", "/#settings"],
    ["/w/settings/account", "/#settings/account"],
    ["/w/chat/" + id, "/#chat/" + id],
    ["/w/page/" + id + "?view=cards&study=1", "/#page=" + id + "&view=cards&study=1"],
    ["/w/page/" + id + "?row=" + id + "&row=" + id, null],
    ["/w/page/invalid", null],
    ["/w/invalid", null],
  ]
  for (const [url, location] of deepLinks) {
    const res = await fetch(server.origin + url, { redirect: "manual" })
    await res.body?.cancel()
    assert.equal(res.status, location ? 307 : 404, url)
    assert.equal(res.headers.get("location"), location, url)
  }
  assert.ok(Object.values(results).every((r) => r.status < 500))
  // The server compresses its own HTML and JSON (modules/platform/http-compression.ts);
  // fetch decodes the body and keeps the header.
  for (const [encoding, expected] of [["br", "br"], ["gzip", "gzip"], ["identity", null]]) {
    const res = await fetch(server.origin + "/login", { headers: { "accept-encoding": encoding } })
    assert.equal(res.headers.get("content-encoding"), expected, "/login " + encoding)
    assert.match(res.headers.get("vary") ?? "", /accept-encoding/i, "/login Vary")
    assert.match(await res.text(), /<html[^>]+lang=/, "/login " + encoding + " body")
  }
  console.log(paths.length, "baseline HTTP contracts and", deepLinks.length, "workspace links checked")
} finally {
  await server.stop()
}
