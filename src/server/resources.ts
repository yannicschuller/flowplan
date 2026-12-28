import * as apple from "@/app/.well-known/apple-app-site-association/route"
import * as android from "@/app/.well-known/assetlinks.json/route"
import * as push from "@/app/.well-known/flowplan-push/route"
import * as llms from "@/app/llms.txt/route"
import * as calls from "@/app/calls-media/[file]/route"
import * as drawio from "@/app/drawio/[...path]/route"
import * as flowlets from "@/app/ext/[...path]/route"
import * as dwg from "@/app/libredwg/[...path]/route"
import * as ironcalc from "@/app/ironcalc/[...path]/route"
import * as pdf from "@/app/pdfjs/[...path]/route"
import * as typst from "@/app/typst/[file]/route"
import * as occt from "@/app/occt/[file]/route"
import * as locale from "@/app/i18n/[locale]/route"
import * as part from "@/app/i18n/[locale]/[part]/route"
import * as display from "@/app/display/route"
import * as displayTexts from "@/app/display/texts/[locale]/route"
import manifest from "@/app/manifest"
import sitemap from "@/app/sitemap"
import robots from "@/app/robots"
import { apiRoutes, matchApiRoute, routeMethod } from "@/modules/platform/api-routes"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
const resources = apiRoutes([
  [
    "opengraph-image",
    {
      GET: async () =>
        new Response(
          await readFile(join(process.env.FLOWPLAN_START_DIST ? join(process.env.FLOWPLAN_START_DIST, "client") : "public", "opengraph-image.png")),
          { headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" } },
        ),
    },
  ],
  [".well-known/apple-app-site-association", apple],
  [".well-known/assetlinks.json", android],
  [".well-known/flowplan-push", push],
  ["llms.txt", llms],
  ["calls-media/[file]", calls],
  ["drawio/[...path]", drawio],
  ["ext/[...path]", flowlets],
  ["libredwg/[...path]", dwg],
  ["ironcalc/[...path]", ironcalc],
  ["pdfjs/[...path]", pdf],
  ["typst/[file]", typst],
  ["occt/[file]", occt],
  ["display", display],
  ["display/texts/[locale]", displayTexts],
  ["i18n/[locale]", locale],
  ["i18n/[locale]/[part]", part],
  [
    "manifest.webmanifest",
    {
      GET: async () =>
        Response.json(await manifest(), {
          // Name and icons follow the host's branding (#1127, app/manifest.ts).
          headers: { "Content-Type": "application/manifest+json", "Cache-Control": "private, no-store", Vary: "Host" },
        }),
    },
  ],
  [
    "sitemap.xml",
    {
      GET: async () => {
        const entries = await sitemap()
        const links = entries.map(
          (x) =>
            "<url><loc>" +
            x.url.replaceAll("&", "&amp;").replaceAll("<", "&lt;") +
            "</loc><changefreq>" +
            x.changeFrequency +
            "</changefreq><priority>" +
            x.priority +
            "</priority></url>",
        )
        return new Response(
          '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + links.join("") + "</urlset>",
          { headers: { "Content-Type": "application/xml" } },
        )
      },
    },
  ],
  [
    "robots.txt",
    {
      GET: () => {
        const { rules, host, sitemap } = robots()
        const lines = (Array.isArray(rules) ? rules : [rules]).flatMap((r) => [
          "User-agent: " + r.userAgent,
          ...[r.allow ?? []].flat().map((x) => "Allow: " + x),
          ...[r.disallow ?? []].flat().map((x) => "Disallow: " + x),
        ])
        return new Response([...lines, "Host: " + host, "Sitemap: " + sitemap, ""].join("\n"))
      },
    },
  ],
])

export async function serveResource(request: Request) {
  const { pathname } = new URL(request.url)
  let path: string[]
  try {
    path = pathname.slice(1).split("/").map(decodeURIComponent)
  } catch {
    return new Response(null, { status: 400 })
  }
  // The slash in /drawio/<version>/ sets the base for relative assets, not a file name.
  if (path[0] === "drawio" && path.length === 3 && path[2] === "") path.pop()
  const match = matchApiRoute(resources, path)
  if (!match) return
  const response = await routeMethod(match.route.module, request.method)(request, { params: Promise.resolve(match.params) })
  return request.method === "HEAD" ? new Response(null, { headers: response.headers, status: response.status }) : response
}
