import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { rejectionStatus } from "./helpers/rejection";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-domains-"));
process.env.APP_URL = "https://app.example.org";
const { id, one, run } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command } = await import("../modules/api/api");
const { saveInstanceSettings } = await import("../modules/instance/instance-settings");
const domains = await import("../modules/publishing/custom-domains");
const { setTxtResolver } = await import("../modules/publishing/dns-txt");
const { customHostRoute, customHostPolicy, CUSTOM_HOST_HEADER } = await import("../modules/publishing/custom-domain-routing");
// The path of the former verification file (no longer served or checked).
const VERIFY_PATH = "/.well-known/flowplan-verify.txt";
const { proxy } = await import("./helpers/http-proxy");

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const addedDomain = z.object({
  domain: z.object({ host: z.string(), verified: z.boolean(), record: z.object({ name: z.string(), value: z.string() }) }),
});
const status = async <T>(fn: () => T) => {
  try {
    await fn();
  } catch (error) {
    return rejectionStatus(error) ?? 400;
  }
  return 200;
};
async function rejectsWith<T>(fn: () => Promise<T>, code: number) {
  await assert.rejects(fn, (error: { status?: number }) => error.status === code);
}
const owner = await person("domain-owner"),
  viewer = await person("domain-viewer");
const wid = await createWorkspace(owner.id, "Wiki");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
const create = async (title: string, parentId?: string) =>
  createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title, parentId })).id;
const root = await create("Handbuch");
const child = await create("Kapitel 1", root);
const other = await create("Anderes");
const token = async () => (await one<{ public_token: string }>("SELECT public_token FROM pages WHERE id=?", root))!.public_token;

// DNS answers for the tests.
const txt = new Map<string, string[][]>();
setTxtResolver(async (name) => {
  const records = txt.get(name);
  if (!records) throw Object.assign(new Error("not found"), { code: "ENOTFOUND" });
  return records;
});

test("host names: normalised, no IPs, ports, local names or the instance itself", () => {
  assert.equal(domains.normalizeHost("Docs.Example.ORG."), "docs.example.org");
  assert.equal(domains.normalizeHost("https://docs.example.org/some/path"), "docs.example.org");
  for (const bad of ["localhost", "127.0.0.1", "docs", "docs.example.org:8443", "-docs.example.org", "docs..example.org", "do cs.example.org", "intranet.local", "app.example.org", "x".repeat(64) + ".example.org", "[::1]"])
    assert.throws(() => domains.normalizeHost(bad), Error, bad);
});

test("adding a domain: switched on by admins, published pages, editors only", async () => {
  assert.equal(await status(async () => await command(owner, { action: "domain.add", pageId: root, host: "docs.example.org" })), 403);
  await saveInstanceSettings({ customDomains: true });
  assert.equal(await status(async () => await command(owner, { action: "domain.add", pageId: root, host: "docs.example.org" })), 400, "not published");
  await command(owner, { action: "page.publish", pageId: root, enabled: true, includeChildren: true });
  assert.equal(await status(async () => await command(viewer, { action: "domain.add", pageId: root, host: "docs.example.org" })), 403);
  const added = addedDomain.parse(await command(owner, { action: "domain.add", pageId: root, host: "Docs.Example.org" }));
  assert.equal(added.domain?.host, "docs.example.org");
  assert.equal(added.domain?.verified, false);
  assert.equal(added.domain?.record.name, "_flowplan-verify.docs.example.org");
  assert.match(added.domain!.record.value, /^flowplan-verify-[0-9a-f]{32}$/);
  // Another publication cannot take the same host.
  await command(owner, { action: "page.publish", pageId: other, enabled: true });
  assert.equal(await status(async () => await command(owner, { action: "domain.add", pageId: other, host: "docs.example.org" })), 409);
  // Password-protected publications stay off custom domains.
  await command(owner, { action: "publication.protect", pageId: other, password: "geheim-12345" });
  assert.equal(await status(async () => await command(owner, { action: "domain.add", pageId: other, host: "other.example.org" })), 400);
  // Viewers see the status, without changing anything.
  assert.equal((await domains.domainSettings(viewer, root)).domain?.host, "docs.example.org");
});

test("verification: only the TXT record (also chunked)", async (t) => {
  const value = (await domains.domainSettings(owner, root)).domain!.record.value;
  assert.equal("file" in (await domains.domainSettings(owner, root)).domain!, false, "no verification file is offered");
  // Unverified: nothing is served under the host, least of all the token.
  assert.deepEqual(await domains.hostState("docs.example.org"), { status: "pending" });
  assert.deepEqual(customHostRoute(await domains.hostState("docs.example.org"), VERIFY_PATH, "GET"), { kind: "notFound" });
  assert.deepEqual(customHostRoute(await domains.hostState("docs.example.org"), "/", "GET"), { kind: "notFound" });
  assert.equal(await domains.domainAllowed("docs.example.org"), false);
  await rejectsWith(() => domains.verifyDomain(viewer, { pageId: root }), 403);
  txt.set("_flowplan-verify.docs.example.org", [["something-else"]]);
  const failed = await domains.verifyDomain(owner, { pageId: root });
  assert.equal(failed.method, null);
  assert.equal(failed.domain?.verified, false);
  assert.ok(failed.domain?.lastError);
  txt.set("_flowplan-verify.docs.example.org", [["v=other"], [value.slice(0, 20), value.slice(20)]]);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const verified = await domains.verifyDomain(owner, { pageId: root });
  assert.equal(verified.method, "dns");
  assert.equal(verified.domain?.verified, true);
  assert.equal(verified.domain?.lastError, null);
  // A later check keeps the first verification time.
  t.mock.timers.tick(5);
  const again = await domains.verifyDomain(owner, { pageId: root });
  assert.equal(again.domain?.verifiedAt, verified.domain?.verifiedAt);
  assert.ok(again.domain!.checkedAt! > verified.domain!.verifiedAt!);
  assert.equal(await domains.domainAllowed("docs.example.org"), true);
  assert.equal(await domains.domainAllowed("DOCS.example.org"), true);
  assert.equal(await domains.domainAllowed("unknown.example.org"), false);
  assert.equal(await domains.domainAllowed("app.example.org"), false);
  assert.equal(await domains.domainAllowed(""), false);
});

test("a host that already points at the instance cannot verify itself over HTTP", async (t) => {
  await command(owner, { action: "publication.protect", pageId: other, password: null });
  await command(owner, { action: "domain.add", pageId: other, host: "other.example.org" });
  const otherValue = (await domains.domainSettings(owner, other)).domain!.record.value;
  // The host's DNS points here: the proxy does not hand out the token …
  const served = await proxy(new Request(`https://other.example.org${VERIFY_PATH}`, { headers: { host: "other.example.org" } }));
  assert.equal(served.status, 404);
  assert.ok(!(await served.text()).includes(otherValue));
  // … and even a file with the token under the host verifies nothing: no
  // HTTP request is made at all.
  const requests = t.mock.method(globalThis, "fetch", async () =>
    new Response(otherValue, { status: 200, headers: { "Content-Type": "text/plain" } }),
  );
  try {
    const result = await domains.verifyDomain(owner, { pageId: other });
    assert.equal(result.method, null);
    assert.equal(result.domain?.verified, false);
    assert.equal(result.domain?.lastError, "Kein passender TXT-Eintrag gefunden.");
  } finally {
    requests.mock.restore();
  }
  assert.equal(requests.mock.callCount(), 0);
  assert.equal(await domains.domainAllowed("other.example.org"), false);
  // The TXT record does it.
  txt.set("_flowplan-verify.other.example.org", [[otherValue]]);
  assert.equal((await domains.verifyDomain(owner, { pageId: other })).method, "dns");
  assert.equal(await domains.domainAllowed("other.example.org"), true);
  await command(owner, { action: "domain.remove", pageId: other });
  assert.equal((await domains.hostState("other.example.org")).status, "none");
});

test("domains verified earlier (also by the former file check) stay verified", async () => {
  const legacy = await create("Altes Handbuch");
  await command(owner, { action: "page.publish", pageId: legacy, enabled: true });
  await run(
    "INSERT INTO custom_domains(host,page_id,token,created_by,created_at,verified_at,checked_at) VALUES(?,?,?,?,?,?,?)",
    "legacy.example.org",
    legacy,
    "flowplan-verify-0123456789abcdef0123456789abcdef",
    owner.id,
    Date.now() - 86_400_000,
    Date.now() - 86_400_000,
    Date.now() - 86_400_000,
  );
  assert.equal((await domains.hostState("legacy.example.org")).status, "verified");
  assert.equal(await domains.domainAllowed("legacy.example.org"), true);
  assert.equal((await domains.domainSettings(owner, legacy)).domain?.verified, true);
  // A later check without the record does not take the verification back.
  await domains.verifyDomain(owner, { pageId: legacy });
  assert.equal(await domains.domainAllowed("legacy.example.org"), true);
  await command(owner, { action: "domain.remove", pageId: legacy });
});

test("routing under a verified domain: the publication and nothing else", async () => {
  const state = await domains.hostState("docs.example.org");
  assert.equal(state.status, "verified");
  const t = await token();
  const route = (path: string, method = "GET") => customHostRoute(state, path, method);
  assert.deepEqual(route("/"), { kind: "rewrite", path: `/share/${t}` });
  assert.deepEqual(route(`/${child}`), { kind: "rewrite", path: `/share/${t}/${child}` });
  assert.deepEqual(route(`/share/${t}/${child}`), { kind: "redirect", path: `/${child}` });
  assert.deepEqual(route(`/share/${t}`), { kind: "redirect", path: "/" });
  assert.deepEqual(route("/sitemap.xml"), { kind: "rewrite", path: "/api/domains/sitemap" });
  assert.deepEqual(route("/robots.txt"), { kind: "rewrite", path: "/api/domains/robots" });
  assert.deepEqual(route("/assets/app.js"), { kind: "next" });
  assert.deepEqual(route("/fonts.css"), { kind: "next" });
  assert.deepEqual(route(`/api/share/${t}/files/${child}`), { kind: "next" });
  assert.deepEqual(route(`/api/share/${t}`), { kind: "next" });
  assert.deepEqual(route(`/api/share/${t}/live`), { kind: "next" });
  for (const path of [
    "/login",
    "/register",
    "/api/command",
    "/api/bootstrap",
    "/api/auth/login",
    "/api/files/" + child,
    `/api/share/${t}/unlock`,
    `/api/share/other-token/files/${child}`,
    `/share/other-token/${child}`,
    "/templates",
    "/manifest.webmanifest",
    "/sw.js",
    "/demo",
    // Booking pages (#1655) live on the app's and the public address only.
    "/book/anna",
    "/book/m/token",
    "/api/book/slots",
    "/assets/../../api/command",
  ])
    assert.deepEqual(route(path), { kind: "notFound" }, path);
  // Nothing is written through a custom domain.
  assert.deepEqual(route("/", "POST"), { kind: "notFound" });
  assert.deepEqual(route(`/api/share/${t}/files/${child}`, "POST"), { kind: "notFound" });
  assert.match(customHostPolicy("default-src 'self'; frame-ancestors 'self'"), /frame-ancestors 'none'/);
});

test("the proxy: Host spoofing never reaches the app, no cookies or credentials pass", async () => {
  const request = (path: string, headers: Record<string, string> = {}, method = "GET") =>
    new Request(`https://docs.example.org${path}`, { method, headers: { host: "docs.example.org", ...headers } });
  for (const path of ["/login", "/api/bootstrap", "/api/command", "/templates", "/_serverFn/test"]) {
    const response = await proxy(request(path, { cookie: "flowplan_session=abc" }));
    assert.equal(response.status, 404, path);
    assert.equal(response.headers.get("set-cookie"), null);
  }
  const page = await proxy(request("/", { cookie: "flowplan_session=abc", authorization: "Bearer fp_x" }));
  assert.equal(page.status, 200);
  assert.match(page.rewrite?.href || "", new RegExp(`/share/${await token()}$`));
  assert.match(page.headers.get("Content-Security-Policy") || "", /frame-ancestors 'none'/);
  assert.equal(page.headers.get("X-Frame-Options"), "DENY");
  assert.equal(page.forwarded?.get("cookie"), null);
  assert.equal(page.forwarded?.get("authorization"), null);
  assert.equal(page.forwarded?.get(`${CUSTOM_HOST_HEADER}`), "docs.example.org");
  // On the instance's own host the marker cannot be forged.
  const own = await proxy(
    new Request("https://app.example.org/", { headers: { host: "app.example.org", [CUSTOM_HOST_HEADER]: "docs.example.org" } }),
  );
  assert.equal(own.forwarded?.get(`${CUSTOM_HOST_HEADER}`), null);
  // Unknown hosts are the app as before (other proxies in front of it).
  const unknown = await proxy(new Request("https://unknown.example.net/login", { headers: { host: "unknown.example.net" } }));
  assert.notEqual(unknown.status, 404);
});

test("sitemap, robots and canonical addresses for the custom host", async () => {
  const sitemap = (await domains.domainSitemap("docs.example.org"))!;
  assert.match(sitemap, /<loc>https:\/\/docs\.example\.org\/<\/loc>/);
  assert.ok(sitemap.includes(`<loc>https://docs.example.org/${child}</loc>`));
  assert.ok(!sitemap.includes(await token()), "no share token in the sitemap");
  assert.match((await domains.domainRobots("docs.example.org"))!, /Sitemap: https:\/\/docs\.example\.org\/sitemap\.xml/);
  // The drawn preview images are fetched by messengers that keep to robots.txt (#1547).
  assert.match((await domains.domainRobots("docs.example.org"))!, /Allow: \/api\/share\/\*\/share-image\/\nDisallow: \/api\/\n/);
  assert.equal(await domains.domainSitemap("app.example.org"), null);
  assert.equal(await domains.domainRobots("unknown.example.org"), null);
  assert.equal(await domains.publicationHost(root), "docs.example.org");
  assert.equal(await domains.customHostFor("docs.example.org", await token()), "docs.example.org");
  assert.equal(await domains.customHostFor("docs.example.org", "another-token"), null);
  assert.equal(await domains.customHostFor(null, await token()), null);
});

test("the look of a publication: validated, files only when published", async () => {
  assert.equal(await status(async () => await command(owner, { action: "publication.theme", pageId: root, theme: { accent: "red" } })), 400);
  assert.equal(await status(async () => await command(owner, { action: "publication.theme", pageId: root, theme: { logo: "javascript:alert(1)" } })), 400);
  assert.equal(await status(async () => await command(owner, { action: "publication.theme", pageId: root, theme: { logo: "http://example.org/a.png" } })), 400);
  assert.equal(await status(async () => await command(viewer, { action: "publication.theme", pageId: root, theme: {} })), 403);
  const fileId = id();
  await command(owner, {
    action: "publication.theme",
    pageId: root,
    theme: { accent: "#ff6600", logo: `/api/files/${fileId}`, favicon: "https://example.org/icon.png", footer: "© Beispiel", hideBranding: true },
  });
  const theme = await domains.renderedTheme(await token(), root);
  assert.equal(theme.accent, "#ff6600");
  assert.equal(theme.logo, undefined, "an unpublished file is not shown");
  assert.equal(theme.favicon, "https://example.org/icon.png");
  assert.equal(theme.footer, "© Beispiel");
  assert.equal(theme.hideBranding, true);
  // Saving again replaces the look.
  await command(owner, { action: "publication.theme", pageId: root, theme: { footer: "Neu" } });
  assert.deepEqual(await domains.publicationTheme(root), { footer: "Neu" });
});

test("ending the publication or switching the feature off ends the domain", async () => {
  await command(owner, { action: "page.publish", pageId: root, enabled: false });
  assert.equal((await domains.hostState("docs.example.org")).status, "gone");
  assert.deepEqual(customHostRoute(await domains.hostState("docs.example.org"), "/", "GET"), { kind: "notFound" });
  assert.equal(await domains.domainAllowed("docs.example.org"), false);
  await command(owner, { action: "page.publish", pageId: root, enabled: true });
  assert.equal((await domains.hostState("docs.example.org")).status, "verified");
  await saveInstanceSettings({ customDomains: false });
  assert.equal((await domains.hostState("docs.example.org")).status, "none");
  assert.equal(await domains.domainAllowed("docs.example.org"), false);
  await saveInstanceSettings({ customDomains: true });
});

test("an unverified claim expires: a squatter cannot keep the rightful owner out", async () => {
  const squatter = await person("domain-squatter");
  const theirs = await createWorkspace(squatter.id, "Squat");
  const theirSpace = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", theirs))!.id;
  const squat = createdResult(await command(squatter, { action: "page.create", workspaceId: theirs, spaceId: theirSpace, title: "Squat" })).id;
  await command(squatter, { action: "page.publish", pageId: squat, enabled: true });
  const mine = await create("Firmenseite");
  await command(owner, { action: "page.publish", pageId: mine, enabled: true });
  // The squatter enters the host first and never verifies it.
  await command(squatter, { action: "domain.add", pageId: squat, host: "brand.example.org" });
  assert.equal(await status(async () => await command(owner, { action: "domain.add", pageId: mine, host: "brand.example.org" })), 409);
  // Within the week the claim stands, also through the sweep.
  const week = domains.PENDING_DOMAIN_TTL;
  await run("UPDATE custom_domains SET created_at=? WHERE host=?", Date.now() - week + 60_000, "brand.example.org");
  assert.equal(await domains.sweepPendingDomains(), 0);
  assert.equal((await domains.hostState("brand.example.org")).status, "pending");
  // A week later the leader's sweep removes it …
  await run("UPDATE custom_domains SET created_at=? WHERE host=?", Date.now() - week - 60_000, "brand.example.org");
  assert.equal(await domains.sweepPendingDomains(), 1);
  assert.equal((await domains.hostState("brand.example.org")).status, "none");
  assert.equal((await domains.domainSettings(squatter, squat)).domain, null);
  // … and adding it again takes over an expired claim even before the sweep.
  await command(squatter, { action: "domain.add", pageId: squat, host: "brand.example.org" });
  await run("UPDATE custom_domains SET created_at=? WHERE host=?", Date.now() - week - 60_000, "brand.example.org");
  const added = addedDomain.parse(await command(owner, { action: "domain.add", pageId: mine, host: "brand.example.org" }));
  assert.equal(added.domain?.host, "brand.example.org");
  assert.equal(added.domain?.verified, false);
  assert.equal((await domains.domainSettings(squatter, squat)).domain, null);
  // Verified domains never expire.
  await run("UPDATE custom_domains SET created_at=? WHERE host=?", 0, "docs.example.org");
  await domains.sweepPendingDomains();
  assert.equal((await domains.domainSettings(owner, root)).domain?.verified, true);
});
