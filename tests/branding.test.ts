// Instance and workspace branding and domain profiles (#1127,
// modules/publishing/branding.ts): SVGs cleaned, types checked by their bytes, the icon
// sizes drawn, hosts only from the configured list, the manifest per host,
// a workspace's own logo and icon on its public pages and link previews,
// "Mit Flowplan" still in their footer, and only administrators and owners
// changing anything.
import { createdResult } from "./helpers/created-result";
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-branding-"));
process.env.APP_URL = "https://flowplan.example.test";
process.env.PUBLIC_PAGES_URL = "https://share.example.test";
process.env.APP_ALIASES = "https://team-a.example.test, https://team-b.example.test/ ,not a url,https://user:pw@evil.example.test";
const { inRequestScope } = await import("./helpers/next-request");
const { id, run, one } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { checkOrigin } = await import("../modules/auth/auth");
const { HttpError } = await import("../modules/platform/http-error");
const { sanitizeBrandSvg } = await import("../modules/publishing/brand-svg");
const { sniffBrandImage, prepareBrandUpload, ICON_SIZES } = await import("../modules/publishing/brand-images");
const hosts = await import("../modules/instance/branding-hosts");
const branding = await import("../modules/publishing/branding");
const { webManifest } = await import("../modules/publishing/web-manifest");
const { signInCss } = await import("../modules/publishing/branding-css");
const { publicationMetadata, publicBranding } = await import("../modules/publishing/publication-meta");
const { sharpModule } = await import("../modules/platform/sharp-module");
const { customHostRoute } = await import("../modules/publishing/custom-domain-routing");
const { publicHostRoute } = await import("../modules/publishing/public-pages");
const brandingRoute = await import("../app/api/branding/[...path]/handler");

async function user(name: string, extra: Partial<Identity> = {}): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "", ...extra } satisfies Identity;
}
const admin = await user("brand-admin", { isAdmin: true });
const owner = await user("brand-owner");
const editor = await user("brand-editor");
const wid = await createWorkspace(owner.id, "Muster GmbH");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
const sharp = (await sharpModule())!;
const png = (size: number, height = size) => sharp({ create: { width: size, height, channels: 4, background: "#3366ff" } }).png().toBuffer();
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#c00"/></svg>';
const refuses = async <Result>(fn: () => Promise<Result>, status: number) =>
  await assert.rejects(fn, (cause) => (cause instanceof HttpError && cause.status === status) || (status === 400 && cause instanceof Error && cause.name === "ZodError"));

// ---- SVG and types ----

test("an uploaded SVG loses scripts, handlers, foreignObject, entities and every outside reference", () => {
  const dirty = `<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]>
<svg viewBox="0 0 10 10" onload="alert(1)"><style>@import url(https://evil.test/a.css);.a{fill:url(https://evil.test/x)}.b{fill:red}</style>
<script>alert(1)</script><foreignObject><div xmlns="http://www.w3.org/1999/xhtml">hi</div></foreignObject>
<a href="javascript:alert(1)"><path class="a" d="M0 0h10v10z"/></a><image href="https://evil.test/p.png"/><use href="https://evil.test/s.svg#a"/>
<use href="#p"/><animate attributeName="href" to="javascript:alert(1)"/><rect fill="url(http://evil.test/f)" style="fill:url(#g);background:url(//evil.test)" width="1" height="1"/>&x;</svg>`;
  const clean = sanitizeBrandSvg(dirty)!;
  assert.ok(clean.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'));
  for (const bad of ["script", "onload", "foreignObject", "javascript:", "evil.test", "@import", "animate", "<a ", "ENTITY", "passwd"]) assert.ok(!clean.includes(bad), `${bad} in ${clean}`);
  // What draws stays: the path (out of the link), the internal reference, the style sheet.
  assert.match(clean, /<path class="a" d="M0 0h10v10z"/);
  assert.match(clean, /<use href="#p"/);
  assert.match(clean, /\.b\{fill:red\}/);
  assert.match(clean, /fill:url\(#g\)/);
  // No root, markup before it, nothing to draw: refused.
  assert.equal(sanitizeBrandSvg("<html><svg><rect/></svg></html>"), null);
  assert.equal(sanitizeBrandSvg("<svg xmlns='http://www.w3.org/2000/svg'><script>x</script></svg>"), null);
  assert.equal(sanitizeBrandSvg("x".repeat(600_000)), null);
});

test("a picture's type comes from its bytes, never its name", async () => {
  assert.equal(sniffBrandImage(await png(16)), "png");
  assert.equal(sniffBrandImage(await sharp({ create: { width: 4, height: 4, channels: 3, background: "#fff" } }).webp().toBuffer()), "webp");
  assert.equal(sniffBrandImage(await sharp({ create: { width: 4, height: 4, channels: 3, background: "#fff" } }).jpeg().toBuffer()), "jpeg");
  assert.equal(sniffBrandImage(Buffer.from(`<?xml version="1.0"?>\n<!-- logo -->\n${SVG}`)), "svg");
  assert.equal(sniffBrandImage(Buffer.from("<html><body>not a picture</body></html>")), null);
  assert.equal(sniffBrandImage(Buffer.from("GIF89a....")), null);
  // A JPEG is not a logo; an HTML file named .svg is nothing.
  await refuses(() => prepareBrandUpload("logo", Buffer.from("<html><script>alert(1)</script></html>")), 400);
  await refuses(async () => prepareBrandUpload("logo", await sharp({ create: { width: 8, height: 8, channels: 3, background: "#fff" } }).jpeg().toBuffer()), 400);
  await refuses(() => prepareBrandUpload("logo", Buffer.alloc(1024 * 1024 + 1, 1)), 413);
});

test("an icon is drawn in every size the browser and installed apps need", async () => {
  for (const source of [await png(600), Buffer.from(SVG)]) {
    const files = await prepareBrandUpload("icon", source);
    for (const [slot, size] of Object.entries(ICON_SIZES)) {
      const file = Object.entries(files).find(([key]) => key === slot)?.[1];
      assert.ok(file);
      assert.equal(file.mime, "image/png", slot);
      const meta = await sharp(file.data).metadata();
      assert.equal(meta.width, size, slot);
      assert.equal(meta.height, size, slot);
    }
    assert.equal(files.icon!.mime, source.toString("latin1", 1, 4) === "PNG" ? "image/png" : "image/svg+xml");
  }
  // The apple-touch-icon and the maskable one have no transparent corners.
  const files = await prepareBrandUpload("icon", Buffer.from(SVG));
  const corner = await sharp(files["icon-maskable"]!.data).extract({ left: 0, top: 0, width: 1, height: 1 }).raw().toBuffer();
  assert.equal(corner[3], 255);
  // Below 512 px a raster icon is refused (an SVG has no size).
  await refuses(async () => prepareBrandUpload("icon", await png(256)), 400);
  await refuses(async () => prepareBrandUpload("icon", await png(800, 300)), 400);
});

// ---- Hosts ----

test("only the configured hosts can carry a profile; any other Host header gets the default", () => {
  assert.deepEqual(hosts.appAliasOrigins(), ["https://team-a.example.test", "https://team-b.example.test"]);
  assert.deepEqual(hosts.brandableHosts(), ["flowplan.example.test", "share.example.test", "team-a.example.test", "team-b.example.test"]);
  assert.equal(hosts.brandableHost("TEAM-A.example.test:443"), "team-a.example.test");
  assert.equal(hosts.brandableHost("evil.example.test"), null);
  assert.equal(hosts.brandableHost(""), null);
  assert.equal(hosts.brandableHost(null), null);
  // An alias may send changes only to itself.
  assert.equal(hosts.aliasOriginAllowed("https://team-a.example.test", "team-a.example.test"), true);
  assert.equal(hosts.aliasOriginAllowed("https://team-a.example.test", "flowplan.example.test"), false);
  assert.equal(hosts.aliasOriginAllowed("https://evil.example.test", "evil.example.test"), false);
  assert.equal(hosts.aliasOriginAllowed(null, "team-a.example.test"), false);
});

test("the origin check accepts an alias only on that alias", async () => {
  const req = (origin: string, host: string) => new Request(`https://${host}/api/command`, { method: "POST", headers: { origin, host } });
  await checkOrigin(req("https://team-a.example.test", "team-a.example.test"));
  await checkOrigin(req("https://flowplan.example.test", "flowplan.example.test"));
  await refuses(() => checkOrigin(req("https://team-a.example.test", "flowplan.example.test")), 403);
  await refuses(() => checkOrigin(req("https://evil.example.test", "evil.example.test")), 403);
});

test("a profile applies on its host only; unknown and unlisted hosts get the instance branding", async () => {
  await command(admin, { action: "admin.branding.save", brandingId: "instance", settings: { appName: "Muster Cloud", accent: "#0A7A50" } });
  await command(admin, { action: "admin.settings", settings: { name: "Muster Instanz" } });
  const view = z.looseObject({ profiles: z.array(z.looseObject({ id: z.string(), host: z.string() })) }).parse(await command(admin, { action: "admin.branding.profile.create", host: "https://Team-A.example.test/", name: "Team A" }));
  const profile = view.profiles.find((p) => p.host === "team-a.example.test")!;
  await command(admin, { action: "admin.branding.save", brandingId: profile.id, settings: { name: "Team A", appName: "Team A Plan", shortName: "TeamA", workspaceId: wid } });
  // A row for a host nobody configured (a database edited by hand) is never used.
  await run("INSERT INTO brandings(id,kind,host,settings,updated_at) VALUES(?,?,?,?,?)", id(), "host", "evil.example.test", JSON.stringify({ name: "Evil", appName: "Evil" }), Date.now());

  const onProfile = await branding.brandFor("team-a.example.test");
  assert.equal(onProfile.host, "team-a.example.test");
  assert.equal(onProfile.name, "Team A");
  assert.equal(onProfile.appName, "Team A Plan");
  assert.equal(onProfile.shortName, "TeamA");
  assert.equal(onProfile.workspaceId, wid);
  // The instance's accent where the profile has none.
  assert.equal(onProfile.accent, "#0a7a50");
  for (const host of ["evil.example.test", "flowplan.example.test", "", null]) {
    const brand = await branding.brandFor(host);
    assert.equal(brand.host, null, String(host));
    assert.equal(brand.appName, "Muster Cloud");
    assert.equal(brand.name, "Muster Instanz");
    assert.equal(brand.workspaceId, null);
  }
  // A host the instance does not answer, a second profile for one host, no name.
  await refuses(() => command(admin, { action: "admin.branding.profile.create", host: "evil.example.test", name: "X" }), 400);
  await refuses(() => command(admin, { action: "admin.branding.profile.create", host: "team-a.example.test", name: "X" }), 409);
  await refuses(() => command(admin, { action: "admin.branding.profile.create", host: "team-b.example.test", name: " " }), 400);
  await refuses(() => command(admin, { action: "admin.branding.save", brandingId: profile.id, settings: { name: "" } }), 400);
  await refuses(() => command(admin, { action: "admin.branding.save", brandingId: "instance", settings: { accent: "red" } }), 400);
  await refuses(() => command(admin, { action: "admin.branding.save", brandingId: "instance", settings: { css: "body{}" } }), 400);
});

test("the manifest names and draws the installed app per host", async () => {
  await branding.uploadBranding(admin, { brandingId: "instance", slot: "icon", bytes: await png(512) });
  const t = (de: string, en: string) => en || de;
  const instance = webManifest(t, await branding.brandFor("evil.example.test"));
  const profile = webManifest(t, await branding.brandFor("team-a.example.test"));
  const flowplan = webManifest(t, null);
  assert.equal(flowplan.name, "K-Note");
  assert.deepEqual(flowplan.icons!.map((i) => i.src), ["/icons/icon-192.png", "/icons/icon-512.png"]);
  assert.equal(instance.name, "Muster Cloud");
  assert.equal(instance.theme_color, "#0a7a50");
  assert.equal(profile.name, "Team A Plan");
  assert.equal(profile.short_name, "TeamA");
  // The profile has no icon of its own: the instance's, in every size, maskable too.
  assert.deepEqual(
    profile.icons!.map((i) => [i.sizes, i.purpose]),
    [["192x192", "any"], ["512x512", "any"], ["512x512", "maskable"]],
  );
  for (const icon of profile.icons!) assert.match(icon.src, /^\/api\/branding\/instance\/icon-(192|512|maskable)\?v=[0-9a-f]{16}$/);
  assert.equal(profile.shortcuts![0].icons![0].src, profile.icons![0].src);
});

test("the pictures are served by their address, kept for a year with their version", async () => {
  const brand = await branding.brandFor("flowplan.example.test");
  const url = new URL(brand.icons!.png32, "https://flowplan.example.test");
  const params = { params: Promise.resolve({ path: url.pathname.split("/").slice(3) }) };
  const response = await brandingRoute.GET(new Request(url), params);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "image/png");
  assert.match(response.headers.get("cache-control") || "", /immutable/);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.match(response.headers.get("content-security-policy") || "", /sandbox/);
  const stale = await brandingRoute.GET(new Request(url.origin + url.pathname + "?v=old"), { params: Promise.resolve({ path: url.pathname.split("/").slice(3) }) });
  assert.doesNotMatch(stale.headers.get("cache-control") || "", /immutable/);
  assert.equal((await brandingRoute.GET(new Request("https://x/api/branding/instance/passwd"), { params: Promise.resolve({ path: ["instance", "passwd"] }) })).status, 404);
  assert.equal((await brandingRoute.GET(new Request("https://x/api/branding/../db"), { params: Promise.resolve({ path: ["..", "db"] }) })).status, 404);
  // Reachable from the address for public pages and from custom domains (reading only).
  assert.equal(publicHostRoute(url.pathname, "GET").kind, "next");
  const apiRoute = await import("../app/api/[...path]/route");
  const onPublic = new Request(`https://share.example.test${url.pathname}${url.search}`, { headers: { host: "share.example.test" } });
  assert.equal((await apiRoute.GET(onPublic, { params: Promise.resolve({ path: url.pathname.split("/").slice(2) }) })).status, 200);
  const otherApi = new Request("https://share.example.test/api/bootstrap", { headers: { host: "share.example.test" } });
  assert.equal((await apiRoute.GET(otherApi, { params: Promise.resolve({ path: ["bootstrap"] }) })).status, 404);
  assert.equal(customHostRoute({ status: "verified", token: "tok" }, url.pathname, "GET").kind, "next");
  assert.equal(customHostRoute({ status: "verified", token: "tok" }, "/api/branding/upload", "POST").kind, "notFound");
});

test("the sign-in look: accent for light and dark, the background only as the branding's own address", () => {
  const css = signInCss({ accent: "#0a7a50", background: "/api/branding/instance/background?v=abc123" });
  assert.match(css, /^\.auth-split\{[^}]*--blue:#/m);
  assert.match(css, /html\[data-theme="dark"\] \.auth-split\{/);
  assert.match(css, /url\("\/api\/branding\/instance\/background\?v=abc123"\)/);
  assert.equal(signInCss({ accent: "red;}body{x", background: "https://evil.test/x.png" }), "");
});

// ---- Workspaces ----

test("only administrators change the instance and profiles, only owners their workspace", async () => {
  const icon = await png(512);
  // Not an administrator; an administrator with an API token; a demo.
  await refuses(() => branding.uploadBranding(owner, { brandingId: "instance", slot: "logo", bytes: Buffer.from(SVG) }), 403);
  await refuses(() => branding.uploadBranding({ ...admin, apiScope: "write" }, { brandingId: "instance", slot: "logo", bytes: Buffer.from(SVG) }), 403);
  await refuses(() => command(owner, { action: "admin.branding" }), 403);
  await refuses(() => command(owner, { action: "admin.branding.save", brandingId: "instance", settings: { appName: "X" } }), 403);
  await refuses(() => command(owner, { action: "admin.branding.profile.create", host: "team-b.example.test", name: "B" }), 403);
  // An editor of the workspace, an administrator who is no member.
  await refuses(() => branding.uploadBranding(editor, { workspaceId: wid, slot: "logo", bytes: Buffer.from(SVG) }), 403);
  await refuses(() => branding.uploadBranding(admin, { workspaceId: wid, slot: "icon", bytes: icon }), 403);
  await refuses(() => command(editor, { action: "workspace.branding.remove", workspaceId: wid, slot: "logo" }), 403);
  // No sign-in background for a workspace.
  await refuses(() => branding.uploadBranding(owner, { workspaceId: wid, slot: "background", bytes: icon }), 400);
  // The owner may; members read it, the audit log has it.
  await branding.uploadBranding(owner, { workspaceId: wid, slot: "logo", bytes: Buffer.from(SVG) });
  await branding.uploadBranding(owner, { workspaceId: wid, slot: "icon", bytes: icon });
  const seen = z.looseObject({ assets: z.looseObject({ logo: z.string().optional(), icon: z.string().optional() }) }).parse(await command(editor, { action: "workspace.branding", workspaceId: wid }));
  assert.match(seen.assets.logo!, /^\/api\/branding\/[0-9a-f-]{36}\/logo\?v=/);
  assert.match(seen.assets.icon!, /icon-192/);
  assert.ok(await one("SELECT 1 FROM audit WHERE action='workspace.branding' AND resource_id=?", wid));
  assert.ok(await one("SELECT 1 FROM audit WHERE action='admin.branding' AND resource_id='team-a.example.test'"));
  // The bootstrap carries it for the sidebar and the tab.
  const boot = await bootstrap(editor, wid);
  assert.equal(boot.branding?.logo, seen.assets.logo);
  assert.match(boot.branding?.icons?.png32 ?? "", /icon-32/);
});

test("a workspace's own logo and icon show on its shared pages and link previews, with Flowplan still named", async () => {
  const space = (await bootstrap(owner, wid)).spaces[0].id;
  const page = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title: "Preisliste" })).id;
  await command(owner, { action: "page.publish", pageId: page, enabled: true, includeChildren: false });
  const token = String((await one<{ public_token: string }>("SELECT public_token FROM pages WHERE id=?", page))?.public_token);
  const own = await branding.workspaceBrand(wid);
  const req = new Request(`https://flowplan.example.test/share/${token}`, { headers: { host: "flowplan.example.test" } });
  const { value: meta } = await inRequestScope(req, () => publicationMetadata(token));
  const icons = z.looseObject({ icon: z.string(), apple: z.string().optional() }).parse(meta.icons);
  assert.equal(icons.icon, own!.icons!.svg ?? own!.icons!.png32);
  assert.equal(icons.apple, own!.icons!.png180);
  const og = z.looseObject({ siteName: z.string(), images: z.array(z.looseObject({ url: z.string() })) }).parse(meta.openGraph);
  assert.equal(og.siteName, "Muster GmbH");
  // No cover: the workspace's icon as the preview picture, an absolute address on the public host.
  assert.equal(og.images[0].url, `https://share.example.test${own!.icons!.png512}`);
  const { value: shown } = await inRequestScope(req, () => publicBranding(wid));
  assert.equal(shown.logo, own!.logo);
  // Another workspace without branding: the instance's logo (none here) and name.
  const plain = await createWorkspace(owner.id, "Ohne Logo");
  const { value: fallback } = await inRequestScope(req, () => publicBranding(plain));
  assert.equal(fallback.icon, null);
  assert.equal(fallback.siteName, "Muster Instanz");
  assert.match(fallback.previewImage!, /^\/api\/branding\/instance\/icon-512/);
  // "Mit Flowplan" stays in the footer of shared pages and records, whatever the branding.
  for (const file of ["modules/publishing/ui/public-page.tsx", "modules/publishing/ui/public-record.tsx"]) {
    const source = readFileSync(file, "utf8");
    assert.match(source, /className="home-footnote">\{t\("Mit K-Note (veröffentlicht|geteilt)"/, file);
  }
  const page2 = readFileSync("modules/publishing/ui/public-page.tsx", "utf8");
  // Only the older per-publication switch of custom domains hides it; branding adds none.
  assert.equal([...page2.matchAll(/hideBranding/g)].length, 1);
  assert.ok(!readFileSync("modules/publishing/branding.ts", "utf8").includes("hideBranding"));
});

test("removing a picture and a profile, and a deleted workspace takes its branding along", async () => {
  await command(owner, { action: "workspace.branding.remove", workspaceId: wid, slot: "icon" });
  assert.equal((await branding.workspaceBrand(wid))?.icons, null);
  const view = z.looseObject({ profiles: z.array(z.looseObject({ id: z.string() })) }).parse(await command(admin, { action: "admin.branding" }));
  for (const profile of view.profiles) await command(admin, { action: "admin.branding.profile.delete", brandingId: profile.id });
  assert.equal((await branding.brandFor("team-a.example.test")).host, null);
  const gone = await createWorkspace(owner.id, "Weg");
  await branding.uploadBranding(owner, { workspaceId: gone, slot: "logo", bytes: Buffer.from(SVG) });
  const row = await one<{ id: string }>("SELECT id FROM brandings WHERE workspace_id=?", gone);
  await run("DELETE FROM workspaces WHERE id=?", gone);
  assert.equal(await one("SELECT 1 FROM branding_assets WHERE branding_id=?", row!.id), undefined);
});
