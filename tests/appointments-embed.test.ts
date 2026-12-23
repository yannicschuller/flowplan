// Booking pages on other websites (#1657, lib/appointments/embed.ts): what
// counts as a website, the headers proxy.ts and next.config.ts give a page,
// its private links and everything else, and the code to embed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { NextRequest } from "next/server";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-appt-embed-"));
process.env.APP_URL = "https://app.example.org";
process.env.SMTP_HOST = "smtp.example.test";
process.env.SMTP_FROM = "Flowplan <flowplan@example.test>";
const { id, run, one } = await import("../lib/db");
const { command } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { ownAppointments, exportAppointments } = await import("../lib/appointments/manage");
const { teamAppointments } = await import("../lib/appointments/team");
const { bookingAddress, embedCode, framing, readEmbed, readWebsites, websiteOrigin } = await import("../lib/appointments/embed");
const { proxy } = await import("../proxy");
const { THEME_SCRIPT } = await import("../lib/theme");

test("a website is an origin and nothing else", () => {
  for (const [raw, origin] of [
    ["https://www.example.com", "https://www.example.com"],
    [" https://Example.com/ ", "https://example.com"],
    ["https://example.com:8443", "https://example.com:8443"],
    ["https://example.com:443", "https://example.com"],
    ["https://münchen.example", "https://xn--mnchen-3ya.example"],
    ["http://localhost:3000", "http://localhost:3000"],
    ["http://127.0.0.1:8080", "http://127.0.0.1:8080"],
  ])
    assert.equal(websiteOrigin(raw), origin, raw);
  for (const raw of [
    "", "example.com", "http://example.com", "http://localhost.example.com", "ftp://example.com", "javascript:alert(1)", "data:text/html,x", "null", "*", "'self'", "'none'", "https:", "https://", "https:example.com",
    "https://*", "https://*.example.com", "https://example.com/path", "https://example.com//", "https://example.com?x=1", "https://example.com#x", "https://user@example.com", "https://user:pw@example.com",
    "https://example.com; script-src *", "https://example.com;script-src", "https://a;b.example", "https://a'b.example", "https://a,b.example", "https://a$b.example", "https://a_b.example", "https://-a.example", "https://example.com.",
    "https://example.com https://evil.example", "https://exa\nmple.com", "https://example.com\r\nX-Evil: 1", "https://exa\tmple.com", "https://example.com\\evil", "https://[::1]", "http://[::1]:3000", "https://example.com:99999", `https://${"a".repeat(64)}.example`, `https://${"a.".repeat(140)}example`,
    null, 5, ["https://example.com"], { toString: () => "https://example.com" },
  ])
    assert.equal(websiteOrigin(raw), null, String(raw));
  // Whatever got into the database is checked again before it is a header.
  assert.deepEqual(readWebsites(JSON.stringify(["https://a.example", "https://b.example; script-src *", 7, "https://a.example/"])), ["https://a.example"]);
  for (const broken of ["", "x", "{}", "null", null, undefined]) assert.deepEqual(readWebsites(broken), []);
});

test("only a page and its types can be framed", () => {
  assert.deepEqual(bookingAddress("/book/anna"), { page: "anna" });
  assert.deepEqual(bookingAddress("/book/anna/intro"), { page: "anna" });
  for (const path of ["/book", "/book/", "/book/m/token", "/book/m", "/book/link/token", "/book/link", "/book/team/x", "/book/anna/intro/more", "/book/Anna", "/BOOK/anna", "/book/anna/%69ntro", "/book/an%6Ea", "/book//anna"]) assert.deepEqual(bookingAddress(path), { page: null }, path);
  for (const path of ["/", "/booking", "/share/x", "/api/book/slots"]) assert.equal(bookingAddress(path), null, path);
  assert.deepEqual(framing({ page: null }, ["https://a.example"]), { ancestors: "'none'", options: "DENY" });
  assert.deepEqual(framing({ page: "anna" }, []), { ancestors: "'self'", options: "SAMEORIGIN" });
  assert.deepEqual(framing({ page: "anna" }, ["https://a.example"]), { ancestors: "'self' https://a.example", options: null });
});

test("next.config.ts leaves X-Frame-Options of booking pages to the proxy, but not of private links", async () => {
  const config = (await import("../next.config")).default as { headers: () => Promise<{ source: string; headers: { key: string; value: string }[] }[]> };
  const { pathToRegexp } = (await import("next/dist/compiled/path-to-regexp" as string)) as { pathToRegexp: (source: string, keys: unknown[], o: object) => RegExp };
  const rules = (await config.headers()).map((r) => ({ match: pathToRegexp(r.source, [], { delimiter: "/", sensitive: false, strict: false }), headers: r.headers }));
  const options = (path: string) => rules.filter((r) => r.match.test(path)).flatMap((r) => r.headers.filter((h) => h.key === "X-Frame-Options").map((h) => h.value)).at(-1);
  for (const path of ["/", "/login", "/share/x", "/book", "/booking", "/api/book/slots", "/admin/book/x", "/forms/x"]) assert.equal(options(path), "SAMEORIGIN", path);
  for (const path of ["/book/anna", "/book/anna/intro"]) assert.equal(options(path), undefined, path);
  for (const path of ["/book/m/token", "/book/link/token"]) assert.equal(options(path), "DENY", path);
});

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Anna", "anna@example.com");
const anna = { id: uid, name: "Anna", email: "anna@example.com", groups: [], isAdmin: false, disabled: 0, created_at: "" } as unknown as Identity;
const wid = await createWorkspace(uid, "Company");
const act = async (body: Record<string, unknown>): Promise<any> => await command(anna, body);
const headersOf = async (path: string, over: Record<string, string> = {}, host = "app.example.org") => {
  const response = await proxy(new NextRequest(`https://${host}${path}`, { headers: { host, ...over } }));
  return { ancestors: /frame-ancestors ([^;]+)/.exec(response.headers.get("Content-Security-Policy") ?? "")?.[1], options: response.headers.get("X-Frame-Options"), policy: response.headers.get("Content-Security-Policy") };
};

test("the websites of a page reach its headers, and only its own", async () => {
  await act({ action: "workspace.modules", workspaceId: wid, turnOn: ["scheduling", "appointments"] });
  await act({ action: "appointments.create", workspaceId: wid, name: "Intro", slug: "intro", place: { kind: "address", value: "Main Street 1" } });
  const saved = await act({ action: "appointments.page", workspaceId: wid, slug: "anna", enabled: true });
  assert.deepEqual(saved.websites, []);
  assert.deepEqual([(await headersOf("/book/anna")).ancestors, (await headersOf("/book/anna")).options], ["'self'", "SAMEORIGIN"]);
  // A path, or anything that is no website, changes nothing.
  await assert.rejects(() => act({ action: "appointments.page", workspaceId: wid, websites: ["https://www.example.com", "https://x.example/; script-src *"] }));
  await assert.rejects(() => act({ action: "appointments.page", workspaceId: wid, websites: Array.from({ length: 21 }, (_, i) => `https://s${i}.example`) }));
  assert.deepEqual((await ownAppointments(anna, wid)).page.websites, []);
  const set = await act({ action: "appointments.page", workspaceId: wid, websites: ["https://www.example.com/", "https://www.example.com", "http://localhost:3000"] });
  assert.deepEqual(set.websites, ["https://www.example.com", "http://localhost:3000"]);

  for (const path of ["/book/anna", "/book/anna/intro", "/book/anna?embed=page"]) {
    const h = await headersOf(path);
    assert.equal(h.ancestors, "'self' https://www.example.com http://localhost:3000", path);
    assert.equal(h.options, null, path);
    // The rest of the policy is as strict as before.
    assert.match(h.policy!, /script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
    assert.equal(h.policy!.match(/script-src/g)!.length, 1);
  }
  // Private links never, whatever is allowed, nor the router's own requests.
  for (const path of ["/book/m/abc", "/book/link/abc"]) assert.deepEqual([(await headersOf(path)).ancestors, (await headersOf(path)).options], ["'none'", "DENY"], path);
  assert.equal((await headersOf("/book/anna", { rsc: "1", "next-router-prefetch": "1" })).options, "DENY");
  // Another page, one that is not there, the app.
  assert.equal((await headersOf("/book/ben")).ancestors, "'self'");
  assert.equal((await headersOf("/")).ancestors, "'self'");
  // Off: nobody any more.
  await act({ action: "appointments.page", workspaceId: wid, enabled: false });
  assert.deepEqual([(await headersOf("/book/anna")).ancestors, (await headersOf("/book/anna")).options], ["'self'", "SAMEORIGIN"]);
  await act({ action: "appointments.page", workspaceId: wid, enabled: true });
  // Written into the database past the check: left out.
  await run("UPDATE appt_pages SET websites=? WHERE slug='anna'", JSON.stringify(["https://ok.example", "* ; script-src *"]));
  assert.equal((await headersOf("/book/anna")).ancestors, "'self' https://ok.example");
  assert.deepEqual((await exportAppointments(anna, wid))!.page!.websites, ["https://ok.example"]);
  assert.match((await one<{ detail: string }>("SELECT detail FROM audit WHERE action='appointments.page' AND detail LIKE '%websites%' LIMIT 1"))!.detail, /https:\/\/www\.example\.com/);
});

test("the address for public pages gives the same headers", async () => {
  process.env.PUBLIC_PAGES_URL = "https://share.example.org";
  try {
    const h = await headersOf("/book/anna", {}, "share.example.org");
    assert.deepEqual([h.ancestors, h.options], ["'self' https://ok.example", null]);
    const m = await headersOf("/book/m/abc", {}, "share.example.org");
    assert.deepEqual([m.ancestors, m.options], ["'none'", "DENY"]);
  } finally {
    delete process.env.PUBLIC_PAGES_URL;
  }
});

test("a team page has its own list", async () => {
  const team = await act({ action: "appointments.team", workspaceId: wid, title: "Sales" });
  const set = await act({ action: "appointments.team", teamId: team.id, enabled: true, websites: ["https://team.example"] });
  assert.deepEqual(set.websites, ["https://team.example"]);
  assert.deepEqual((await teamAppointments(anna, team.id)).page.websites, ["https://team.example"]);
  assert.equal((await headersOf(`/book/${team.slug}`)).ancestors, "'self' https://team.example");
});

test("the code to embed: nothing breaks out of it, no script", () => {
  const code = embedCode("https://app.example.org/book/anna", `"><script>alert(1)</script>&`, { type: "intro", theme: "dark", clear: true, height: 99999 });
  assert.equal(
    code,
    '<iframe src="https://app.example.org/book/anna/intro?embed=type&amp;theme=dark&amp;background=none" title="&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;&amp;" width="100%" height="2000" style="border:0" loading="lazy" referrerpolicy="strict-origin"></iframe>',
  );
  assert.match(embedCode("https://a.example/book/anna", "A", { type: null, theme: "auto", clear: false, height: 600 }), /anna\?embed=page" .*height="600"/);
  // What the page reads back; anything else is ignored.
  assert.deepEqual(readEmbed({ embed: "type", theme: "dark", background: "none" }), { one: true, theme: "dark", clear: true, query: "?embed=type&theme=dark&background=none" });
  assert.deepEqual(readEmbed({ embed: "page", theme: "x", background: ["none"] }), { one: false, theme: "auto", clear: false, query: "?embed=page" });
  assert.equal(readEmbed({ embed: "1" }), null);
  assert.equal(readEmbed({}), null);
});

test("the colours an embedded page asks for, also where the browser gives a frame no storage", () => {
  const themeAt = (pathname: string, search: string, stored: string | null | Error, systemDark = false) => {
    const document = { head: { querySelector: () => ({ content: "" }) }, body: null, documentElement: { dataset: {} as Record<string, string> }, addEventListener: () => {} };
    const matchMedia = () => ({ matches: systemDark, addEventListener: () => {} });
    const context: Record<string, unknown> = { document, matchMedia, addEventListener: () => {}, location: { pathname, search }, getComputedStyle: () => ({ backgroundColor: "" }) };
    context.window = context;
    Object.defineProperty(context, "localStorage", { get: () => { if (stored instanceof Error) throw stored; return { getItem: () => stored }; } });
    vm.runInNewContext(THEME_SCRIPT, context);
    return document.documentElement.dataset.theme;
  };
  assert.equal(themeAt("/book/anna", "?embed=page&theme=dark", "light"), "dark");
  assert.equal(themeAt("/book/anna", "?embed=page&theme=light", null, true), "light");
  assert.equal(themeAt("/book/anna", "?embed=page", new Error("SecurityError"), true), "dark");
  assert.equal(themeAt("/book/anna", "?theme=darker", "light"), "light");
  assert.equal(themeAt("/", "?theme=dark", "light"), "light");
  assert.equal(themeAt("/", "", "dark"), "dark");
});
