// An own address for public pages (#819, PUBLIC_PAGES_URL, lib/public-pages.ts):
// routing on both hosts, no session cookie on the public one, the origin
// check, links built with it, the operator's note and the link question.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-public-pages-"));
process.env.APP_URL = "https://app.example.org";
process.env.PUBLIC_PAGES_URL = "https://share.example.org/";
const pages = await import("../lib/public-pages");
const { externalTarget } = await import("../lib/external-links");
const { checkOrigin } = await import("../lib/auth");
const { reportHref } = await import("../lib/content-reports");
const { loginReturnPath } = await import("../lib/page-location");
const { NextRequest } = await import("next/server");
const { proxy } = await import("../proxy");
const { renderToStaticMarkup } = await import("react-dom/server");
const { createElement } = await import("react");
const { LegalFooter } = await import("../components/legal-footer");

const T = "0f8fad5b-d9cb-469f-a165-70867728950e";

test("the address: valid, not the app's own, and the base of public links", () => {
  assert.equal(pages.publicPagesOrigin(), "https://share.example.org");
  assert.equal(pages.publicPagesHost(), "share.example.org");
  assert.equal(pages.publicUrl(`/share/${T}`), `https://share.example.org/share/${T}`);
  assert.equal(pages.publicPagesOrigin({ APP_URL: "https://app.example.org", PUBLIC_PAGES_URL: "https://app.example.org/x" }), null);
  assert.equal(pages.publicPagesOrigin({ APP_URL: "https://app.example.org", PUBLIC_PAGES_URL: "javascript:alert(1)" }), null);
  assert.equal(pages.publicBase({ APP_URL: "https://app.example.org/" }), "https://app.example.org");
  assert.equal(pages.onPublicHost("Share.Example.org:443"), true);
  assert.equal(pages.onPublicHost("app.example.org"), false);
  // The report form and reported addresses live there too.
  assert.equal(reportHref({ share: T }, true), `https://share.example.org/report?share=${T}`);
});

test("routes: only public pages on the public host, public pages move from the app", () => {
  const route = pages.publicHostRoute;
  for (const path of [`/share/${T}`, `/share/${T}/${T}`, `/forms/${T}`, "/book/anna", "/book/anna/intro", "/book/m/token", "/api/book/slots", "/report", `/api/share/${T}`, `/api/share/${T}/files/${T}`, `/api/forms/${T}`, "/api/report", "/_next/static/chunks/a.js", "/fonts.css", "/pdfjs/build/pdf.mjs"])
    assert.deepEqual(route(path, "GET"), { kind: "next" }, path);
  assert.deepEqual(route(`/api/share/${T}/unlock`, "POST"), { kind: "next" });
  for (const path of ["/", "/book", "/login", "/templates", "/settings"]) assert.deepEqual(route(path, "GET"), { kind: "app" }, path);
  for (const path of ["/api/bootstrap", "/api/command", "/api/auth/login", "/api/mcp"]) assert.deepEqual(route(path, "GET"), { kind: "notFound" }, path);
  assert.deepEqual(route("/login", "POST"), { kind: "notFound" });
  assert.deepEqual(route("/robots.txt", "GET"), { kind: "robots" });
  assert.deepEqual(route(`/share/${T}/../../api/command`, "GET"), { kind: "notFound" });

  assert.equal(pages.appHostRedirect(`/share/${T}`, "?row=1", "GET"), `https://share.example.org/share/${T}?row=1`);
  assert.equal(pages.appHostRedirect("/report", `?share=${T}`, "GET"), `https://share.example.org/report?share=${T}`);
  assert.equal(pages.appHostRedirect(`/share/${T}`, "?copy=1", "GET"), null, "copying needs the app's session");
  assert.equal(pages.appHostRedirect("/book/anna/intro", "", "GET"), "https://share.example.org/book/anna/intro");
  assert.equal(pages.appHostRedirect(`/forms/${T}`, "", "GET"), null, "forms decide on their page");
  assert.equal(pages.appHostRedirect(`/share/${T}`, "", "POST"), null);
  assert.equal(pages.appHostRedirect("/", "", "GET"), null);
  assert.equal(pages.appHostRedirect(`/share/${T}`, "", "GET", { APP_URL: "https://app.example.org" }), null, "nothing moves without the setting");
  assert.equal(pages.publicHostCookies("flowplan_session=abc; flowplan_share=u1; flowplan-lang=en; other=1"), "flowplan_share=u1; flowplan-lang=en");
  assert.equal(pages.publicHostCookies("flowplan_session=abc"), "");
  const h = (o: Record<string, string>) => new Headers(o);
  assert.equal(pages.framedByApp(h({ "sec-fetch-dest": "iframe", "sec-fetch-site": "same-origin" })), true);
  assert.equal(pages.framedByApp(h({ "sec-fetch-dest": "iframe", "sec-fetch-site": "same-site" })), false);
  assert.equal(pages.framedByApp(h({ "sec-fetch-dest": "document", "sec-fetch-site": "same-origin" })), false);
  assert.equal(pages.framedByApp(h({})), false);
});

test("the proxy: no session on the public host, redirects both ways", async () => {
  const on = (host: string, path: string, headers: Record<string, string> = {}, method = "GET") =>
    proxy(new NextRequest(`https://${host}${path}`, { method, headers: { host, ...headers } }));
  const page = await on("share.example.org", `/share/${T}`, { cookie: "flowplan_session=abc; flowplan_share=u1", authorization: "Bearer fp_x" });
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("x-middleware-request-cookie"), "flowplan_share=u1");
  assert.equal(page.headers.get("x-middleware-request-authorization"), null);
  assert.equal(page.headers.get(`x-middleware-request-${pages.PUBLIC_HOST_HEADER}`), "1");
  assert.match(page.headers.get("Content-Security-Policy") || "", /script-src 'self' 'nonce-/);
  assert.equal(page.headers.get("set-cookie"), null);
  // Without any cookie worth keeping, none reaches the app.
  const bare = await on("share.example.org", `/forms/${T}`, { cookie: "flowplan_session=abc" });
  const overridden = (bare.headers.get("x-middleware-override-headers") || "").split(",");
  // The request headers are replaced: those not listed (the cookie) are dropped.
  assert.ok(overridden.includes("host") && !overridden.includes("cookie"));
  assert.equal(bare.headers.get("x-middleware-request-cookie"), null);
  const api = await on("share.example.org", `/api/share/${T}`, { cookie: "flowplan_session=abc" });
  assert.equal(api.headers.get("x-middleware-request-cookie"), null);

  const login = await on("share.example.org", "/login?x=1");
  assert.equal(login.status, 308);
  assert.equal(login.headers.get("location"), "https://app.example.org/login?x=1");
  assert.equal((await on("share.example.org", "/api/bootstrap", { cookie: "flowplan_session=abc" })).status, 404);
  const robots = await on("share.example.org", "/robots.txt");
  assert.match(await robots.text(), /Disallow: \//);

  const moved = await on("app.example.org", `/share/${T}/${T}?view=v`);
  assert.equal(moved.status, 308);
  assert.equal(moved.headers.get("location"), `https://share.example.org/share/${T}/${T}?view=v`);
  assert.equal((await on("app.example.org", "/report")).headers.get("location"), "https://share.example.org/report");
  assert.notEqual((await on("app.example.org", `/share/${T}?copy=1`)).status, 308);
  // Framed by the app itself (the guest page of a call, 0.14.1): stays on the
  // app's host, where the frame is allowed and the guest's unlock cookie is.
  const framed = await on("app.example.org", `/share/${T}`, { "sec-fetch-dest": "iframe", "sec-fetch-site": "same-origin" });
  assert.equal(framed.status, 200);
  assert.match(framed.headers.get("Content-Security-Policy") || "", /frame-ancestors 'self'/);
  // A frame on another site, or a link followed in the browser, still moves.
  assert.equal((await on("app.example.org", `/share/${T}`, { "sec-fetch-dest": "iframe", "sec-fetch-site": "cross-site" })).status, 308);
  assert.equal((await on("app.example.org", `/share/${T}`, { "sec-fetch-dest": "document", "sec-fetch-site": "same-origin" })).status, 308);
  // The marker cannot be brought along on the app's host.
  const forged = await on("app.example.org", "/", { [pages.PUBLIC_HOST_HEADER]: "1" });
  assert.equal(forged.headers.get(`x-middleware-request-${pages.PUBLIC_HOST_HEADER}`), null);
});

test("requests with a body (not seen by the proxy): on the public host every other API answers 404", async () => {
  const route = await import("../app/api/[...path]/route");
  const post = (host: string, path: string) => {
    const body = JSON.stringify({ x: 1 });
    const request = new NextRequest(`https://${host}/api/${path}`, {
      method: "POST",
      headers: { host, origin: `https://${host}`, "content-type": "application/json", "content-length": String(body.length), cookie: "flowplan_session=abc" },
      body,
    });
    return route.POST(request, { params: Promise.resolve({ path: path.split("/") }) });
  };
  // The separately handled APIs too: sign-in, uploads, MCP, files, SCIM, commands.
  for (const path of ["auth/login", "uploads", "uploads/x/part", "mcp", `files/${T}`, `files/${T}/office`, "scim/v2/Users", "command", "transcribe", "import/zip"]) {
    const res = await post("share.example.org", path);
    assert.equal(res.status, 404, path);
    assert.equal(await res.text(), "Not found");
  }
  // The public APIs reach their handlers.
  assert.notEqual((await post("share.example.org", "report")).status, 404);
});

test("the origin check: the public host sends only to the public APIs", async () => {
  const from = (origin: string, path: string) =>
    checkOrigin(new Request(`https://app.example.org${path}`, { method: "POST", headers: { origin } })).then(
      () => 200,
      (e: { status?: number }) => e.status,
    );
  assert.equal(await from("https://share.example.org", `/api/share/${T}`), 200);
  assert.equal(await from("https://share.example.org", `/api/forms/${T}`), 200);
  assert.equal(await from("https://share.example.org", "/api/report"), 200);
  assert.equal(await from("https://share.example.org", "/api/command"), 403);
  assert.equal(await from("https://app.example.org", "/api/command"), 200);
  assert.equal(await from("https://evil.example.net", `/api/share/${T}`), 403);
});

test("copying a publication returns to it on the app's address", () => {
  assert.equal(loginReturnPath(`/share/${T}?copy=1`), `/share/${T}?copy=1`);
  assert.equal(loginReturnPath(`/share/${T}?copy=1&x=//evil`), "/");
  assert.equal(loginReturnPath("//evil.example.net/share"), "/");
});

test("the operator's note: with the legal links, under user content only", () => {
  const html = (links: { imprint?: string; privacy?: string }, userContent: boolean, report?: string) =>
    renderToStaticMarkup(createElement(LegalFooter, { links, locale: "de", userContent, report }));
  const note = "Inhalt von Nutzer:innen erstellt – der Betreiber ist nicht Verfasser.";
  assert.ok(html({ imprint: "https://example.com/i" }, true).includes(note));
  assert.ok(!html({ imprint: "https://example.com/i" }, false).includes(note), "not on the sign-in page");
  assert.ok(!html({}, true, "/report?share=x").includes(note), "only with legal links");
  assert.ok(
    renderToStaticMarkup(createElement(LegalFooter, { links: { privacy: "https://example.com/p" }, locale: "en", userContent: true })).includes(
      "Content created by users – the operator is not its author.",
    ),
  );
});

test("which links ask before they open", () => {
  const here = `https://share.example.org/share/${T}`;
  assert.equal(externalTarget("https://evil.example.net/login", here), "https://evil.example.net/login");
  assert.equal(externalTarget("//evil.example.net/x", here), "https://evil.example.net/x");
  assert.equal(externalTarget(`/share/${T}/${T}`, here), null);
  assert.equal(externalTarget("https://share.example.org/report", here), null);
  assert.equal(externalTarget("mailto:a@example.com", here), null);
  assert.equal(externalTarget("tel:+491234", here), null);
  assert.equal(externalTarget("#top", here), null);
});
