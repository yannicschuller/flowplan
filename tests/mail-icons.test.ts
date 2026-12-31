// Website icons beside mail (#1903, lib/mail-icons.ts, POST /api/mail/icons):
// the domains come from strangers' mail, so what is asked at all, that no
// private address ever is – by name, by redirect, by an icon's address –,
// that only raster pictures come through, drawn anew, what is kept and for
// how long, per person, who may ask, and the limits.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import dns from "node:dns";
import { syncBuiltinESMExports } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-mail-icons-"));
process.env.APP_URL = "https://flowplan.example.test";
const ORIGIN = "https://flowplan.example.test";

// Names of the tests, answered without a name server.
const realLookup = dns.lookup;
const asked: string[] = [];
// The database of the PostgreSQL run is reached by name, too.
const database = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL).hostname : "";
dns.lookup = ((host: string, options: unknown, callback: (...args: unknown[]) => void) => {
  if (database && host === database) return (realLookup as unknown as (...args: unknown[]) => void)(host, options, callback);
  asked.push(host);
  if (host === "gone.example.com") return callback(Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" }));
  if (host === "slow.example.com") return callback(Object.assign(new Error("EAI_AGAIN"), { code: "EAI_AGAIN" }));
  if (host === "rebind.example.com") return callback(null, [{ address: "10.0.0.7", family: 4 }]);
  if (host === "mixed.example.com") return callback(null, [{ address: "93.184.216.34", family: 4 }, { address: "::ffff:169.254.169.254", family: 6 }]);
  if (host !== "127.0.0.1") throw new Error(`asked for ${host}`);
  return (realLookup as unknown as (...args: unknown[]) => void)(host, options, callback);
}) as typeof dns.lookup;
syncBuiltinESMExports();
after(() => {
  dns.lookup = realLookup;
  syncBuiltinESMExports();
});

const { all, id, one, run } = await import("../lib/db");
const { saveInstanceSettings } = await import("../lib/instance-settings");
const icons = await import("../lib/mail-icons");
const { putMailVault, deleteMailVault } = await import("../lib/mail-vault-server");
const { createVault } = await import("../lib/mail-vault");
const { emptyContents } = await import("../lib/mail-app/accounts");
const handler = await import("../app/api/mail/icons/handler");
const sharp = (await import("sharp")).default;

const picture = (edge: number, format: "png" | "jpeg" = "png") => sharp({ create: { width: edge, height: edge, channels: 4, background: "#c03" } }).withMetadata({ exif: { IFD0: { Copyright: "secret-note" } } })[format]().toBuffer();
const PNG = await picture(128);
const BIG = await picture(2300);
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';

// A website of the tests. `pages` says what a path answers.
type Answer = { status?: number; type?: string; body?: string | Buffer; location?: string; endless?: boolean; silent?: boolean };
async function website(pages: Record<string, Answer>) {
  const requests: { url: string; headers: IncomingMessage["headers"] }[] = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    requests.push({ url: req.url!, headers: req.headers });
    const answer = pages[req.url!] ?? { status: 404 };
    if (answer.silent) return;
    res.writeHead(answer.status ?? (answer.location ? 302 : 200), { ...(answer.type ? { "content-type": answer.type } : {}), ...(answer.location ? { location: answer.location } : {}), "set-cookie": "seen=1" });
    if (answer.endless) {
      const timer = setInterval(() => res.write("x".repeat(20_000)), 1);
      return void res.on("close", () => clearInterval(timer));
    }
    res.end(answer.body ?? "");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  after(() => (server.closeAllConnections(), server.close()));
  const origin = `http://127.0.0.1:${port}`;
  return { origin, requests, find: (timeout?: number) => icons.fetchDomainIcon("example.com", { origin, timeout, allowPrivate: (url) => url.port === String(port) }) };
}
const html = (head: string): Answer => ({ type: "text/html; charset=utf-8", body: `<!doctype html><html><head>${head}</head><body><link rel="icon" href="/body.png"></body></html>` });
const png = (body = PNG): Answer => ({ type: "image/png", body });

test("which domains are asked at all", () => {
  assert.equal(icons.iconDomain("Notify.Example.COM"), "notify.example.com");
  assert.equal(icons.iconDomain("bücher.de"), "xn--bcher-kva.de");
  assert.equal(icons.iconDomain("someone.github.io"), "someone.github.io");
  for (const bad of ["", "localhost", "router.local", "mail.internal", "nas.lan", "10.0.0.1", "[::1]", "::1", "2130706433", "127.1", "0x7f.1", "co.uk", "github.io", "com", "host.test", "intranet.corp", "a_b.example.com", "example.com:8080", "example.com/x", "user@example.com", "exa mple.com", "example.com#x", "example..com", `${"a".repeat(64)}.com`, `${"a.".repeat(130)}com`])
    assert.equal(icons.iconDomain(bad), null, bad);
});

test("an icon the page names: the best size, drawn anew at 64 px, without cookies or a referrer", async () => {
  const site = await website({
    "/": html('<link rel="icon" sizes="16x16" href="/16.png"><link rel="icon" type="image/svg+xml" href="/icon.svg"><link rel="shortcut icon" sizes="192x192" href="/192.png?a=1&amp;b=2"><link rel="apple-touch-icon" sizes="512x512" href="/512.png">'),
    "/192.png?a=1&b=2": png(),
  });
  const found = await site.find();
  assert.equal(found.kind, "icon");
  const data = (found as { png: Buffer }).png;
  const meta = await sharp(data).metadata();
  assert.deepEqual([meta.format, meta.width, meta.height, meta.exif], ["png", 64, 64, undefined]);
  assert.deepEqual(site.requests.map((r) => r.url), ["/", "/192.png?a=1&b=2"]);
  for (const { headers } of site.requests) for (const name of ["cookie", "authorization", "referer", "origin"]) assert.equal(headers[name], undefined, name);
  assert.doesNotMatch(String(site.requests[0].headers["user-agent"]), /example\.test/);
});

test("without one, /favicon.ico; an icon elsewhere is not asked for", async () => {
  const ico = Buffer.concat([Buffer.from([0, 0, 1, 0, 1, 0, 64, 64, 0, 0, 1, 0, 32, 0]), Buffer.alloc(8), PNG]);
  ico.writeUInt32LE(PNG.length, 14);
  ico.writeUInt32LE(22, 18);
  const site = await website({ "/": html('<link rel="icon" href="http://icons.example.org/i.png">'), "/favicon.ico": { type: "image/x-icon", body: ico } });
  assert.equal((await site.find()).kind, "icon");
  assert.deepEqual(site.requests.map((r) => r.url), ["/", "/favicon.ico"]);
  assert.ok(!asked.some((host) => host === "icons.example.org"));
});

test("no private address: written out, by name, behind a redirect, as an icon", async () => {
  const secret = await website({ "/": png(), "/favicon.ico": png(), "/i.png": png() });
  for (const origin of ["https://127.0.0.1", "https://[::1]", "https://169.254.169.254", "https://[::ffff:10.0.0.1]", "https://rebind.example.com", "https://mixed.example.com"])
    assert.deepEqual(await icons.fetchDomainIcon("example.com", { origin }), { kind: "none" }, origin);
  for (const location of [`${secret.origin}/`, "https://169.254.169.254/latest/meta-data/", "https://rebind.example.com/", "https://93.184.216.34:22/", "https://user:pw@example.com/", "http://example.com/", "file:///etc/passwd"]) {
    const site = await website({ "/": { location } });
    assert.deepEqual(await site.find(), { kind: "none" }, location);
    assert.equal(site.requests.length, 1, location);
    const icon = await website({ "/": html('<link rel="icon" href="/i.png">'), "/i.png": { location } });
    assert.deepEqual(await icon.find(), { kind: "none" }, location);
  }
  const linked = await website({ "/": html(`<link rel="icon" href="${secret.origin}/i.png">`) });
  assert.deepEqual(await linked.find(), { kind: "none" });
  assert.equal(secret.requests.length, 0);
  // Nothing of it, and so no domain, in the security log.
  assert.equal((await all("SELECT 1 FROM security_events")).length, 0);
});

test("SVG, HTML, broken, huge and endless answers are no icon", async () => {
  const bad: Record<string, Answer> = {
    svg: { type: "image/svg+xml", body: SVG },
    "svg called png": { type: "image/png", body: SVG },
    html: { type: "text/html", body: "<script>alert(1)</script>" },
    broken: { type: "image/png", body: PNG.subarray(0, 60) },
    "too many pixels": { type: "image/png", body: BIG },
    "too many bytes": { type: "image/png", body: Buffer.concat([PNG, Buffer.alloc(300_000)]) },
    endless: { type: "image/png", endless: true },
  };
  for (const [name, answer] of Object.entries(bad)) {
    const site = await website({ "/": html('<link rel="icon" href="/i.png">'), "/i.png": answer });
    assert.deepEqual(await site.find(), { kind: "none" }, name);
  }
  // An endless page is cut, and its icon still found.
  const site = await website({ "/": { type: "text/html", endless: true }, "/favicon.ico": png() });
  assert.equal((await site.find()).kind, "icon");
  // Redirects in a circle end, also with bodies that never do.
  const loop = await website({ "/": { location: "/", status: 302, endless: true } });
  assert.deepEqual(await loop.find(), { kind: "none" });
  assert.ok(loop.requests.length <= 5);
});

test("missing for good or only for now", async () => {
  assert.deepEqual(await icons.fetchDomainIcon("gone.example.com"), { kind: "none" });
  assert.deepEqual(await icons.fetchDomainIcon("slow.example.com"), { kind: "later" });
  assert.deepEqual(await (await website({ "/": { status: 503 } })).find(), { kind: "later" });
  assert.deepEqual(await (await website({ "/": { silent: true } })).find(300), { kind: "later" });
});

// ---- Kept, and who may ask ----

async function person(name: string, on = true) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@example.test`);
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  const { body } = await createVault("a mail passphrase", emptyContents());
  await putMailVault({ id: uid }, { baseVersion: null, ...body, icons: on });
  return { id: uid, cookie: `flowplan_session=${token}`, body };
}
const ICON = { kind: "icon" as const, png: await picture(64) };
const stored = async (user: string) => Number((await one<{ n: number }>("SELECT COUNT(*) n FROM mail_icons WHERE user_id=?", user))!.n);

test("icons and misses are kept 30 days, trouble an hour; the exact domain first, then the registrable one", async () => {
  const anna = await person("Anna");
  let now = Date.now();
  const calls: string[] = [];
  const answers: Record<string, Awaited<ReturnType<typeof icons.fetchDomainIcon>>> = { "example.com": ICON, "news.example.net": { kind: "none" }, "example.net": { kind: "none" }, "example.org": { kind: "later" } };
  const deps = { now: () => now, fetch: async (domain: string) => (calls.push(domain), answers[domain] ?? { kind: "none" as const }) };
  const ask = async (...domains: string[]) => (calls.splice(0), await icons.mailIcons(anna.id, domains, deps));

  const first = await ask("notify.example.com", "news.example.net", "example.org", "10.0.0.1");
  assert.match(first.icons["notify.example.com"]!, /^data:image\/png;base64,/);
  assert.deepEqual([first.icons["news.example.net"], first.icons["example.org"], first.icons["10.0.0.1"], first.pending], [null, null, null, []]);
  assert.deepEqual(calls.sort(), ["example.com", "example.net", "example.org", "news.example.net", "notify.example.com"]);
  // Again: nothing is asked.
  assert.deepEqual(await ask("notify.example.com", "news.example.net", "example.org", "10.0.0.1"), first);
  assert.deepEqual(calls, []);
  now += icons.ICON_RETRY_MS + 1;
  await ask("notify.example.com", "news.example.net", "example.org");
  assert.deepEqual(calls, ["example.org"]);
  now += icons.ICON_KEEP_MS;
  await ask("notify.example.com");
  assert.deepEqual(calls, ["notify.example.com", "example.com"]);

  // At rest: no domain and no readable picture.
  const rows = await all<{ domain_key: string; icon: string | null }>("SELECT domain_key,icon FROM mail_icons WHERE user_id=?", anna.id);
  assert.equal(rows.length, 2, "what ran out is gone");
  assert.ok(!JSON.stringify(rows).includes("example") && !JSON.stringify(rows).includes(ICON.png.toString("base64").slice(0, 40)));
});

test("nobody learns what someone else has: a domain is asked for each person", async () => {
  const [ben, cleo] = [await person("Ben"), await person("Cleo")];
  let calls = 0;
  const deps = { fetch: async () => (calls++, ICON) };
  await icons.mailIcons(ben.id, ["example.com"], deps);
  await icons.mailIcons(cleo.id, ["example.com"], deps);
  assert.equal(calls, 2);
  const keys = await all<{ domain_key: string }>("SELECT domain_key FROM mail_icons WHERE user_id IN (?,?)", ben.id, cleo.id);
  assert.equal(new Set(keys.map((k) => k.domain_key)).size, 2);
  // Switched off, and with the vault, everything kept goes.
  await putMailVault({ id: ben.id }, { baseVersion: 1, ...ben.body, icons: false });
  await deleteMailVault({ id: cleo.id });
  assert.deepEqual([await stored(ben.id), await stored(cleo.id)], [0, 0]);
});

test("one request per domain at a time, few in all, slow ones answered as pending", async () => {
  const [dora, emil] = [await person("Dora"), await person("Emil")];
  const open = new Map<string, number>();
  let most = 0;
  const deps = {
    fetch: async (domain: string) => {
      open.set(domain, (open.get(domain) ?? 0) + 1);
      assert.equal(open.get(domain), 1, domain);
      most = Math.max(most, [...open.values()].reduce((a, b) => a + b, 0));
      await new Promise((resolve) => setTimeout(resolve, 5));
      open.set(domain, 0);
      return ICON;
    },
  };
  const domains = Array.from({ length: 20 }, (_, i) => `example${i}.com`);
  await Promise.all([icons.mailIcons(dora.id, domains, deps), icons.mailIcons(dora.id, domains, deps), icons.mailIcons(emil.id, domains, deps)]);
  assert.ok(most <= 6, `${most} at once (three per person)`);

  let release = () => {};
  const slow = await icons.mailIcons(emil.id, ["slow-site.com", "example1.com"], { answerMs: 20, fetch: () => new Promise((resolve) => (release = () => resolve(ICON))) });
  assert.deepEqual(slow.pending, ["slow-site.com"]);
  assert.ok(slow.icons["example1.com"]);
  release();
  assert.ok((await icons.mailIcons(emil.id, ["slow-site.com"], deps)).icons["slow-site.com"]);
});

test("the limits: fetches per hour, icons per person", async () => {
  const finn = await person("Finn");
  let calls = 0;
  const deps = { fetch: async () => (calls++, { kind: "none" as const }) };
  for (let i = 0; i < icons.ICON_FETCHES_PER_HOUR + 40; i += 20) await icons.mailIcons(finn.id, Array.from({ length: 20 }, (_, n) => `site${i + n}.com`), deps);
  assert.equal(calls, icons.ICON_FETCHES_PER_HOUR);
  for (let i = 0; i < icons.ICONS_PER_PERSON; i++) await run("INSERT INTO mail_icons(user_id,domain_key,icon,expires_at) VALUES(?,?,NULL,?)", finn.id, `k${i}`, Date.now() + 1000 + i);
  const gina = await person("Gina");
  await icons.mailIcons(gina.id, ["example.com"], deps);
  assert.ok((await stored(finn.id)) > icons.ICONS_PER_PERSON, "someone else's fetch leaves them");
  await run("UPDATE mail_icons SET user_id=? WHERE user_id=?", gina.id, finn.id);
  await icons.mailIcons(gina.id, ["example.org"], deps);
  assert.equal(await stored(gina.id), icons.ICONS_PER_PERSON);
});

test("switched off for the instance: no website is asked, nothing is kept, the person's choice stays (#1995)", async () => {
  const [jana, kim] = [await person("Jana"), await person("Kim")];
  let calls = 0;
  const deps = { fetch: async () => (calls++, ICON) };
  await icons.mailIcons(jana.id, ["example.com"], deps);
  assert.deepEqual([calls, await stored(jana.id)], [1, 1]);
  // Two on their way while it is switched off: the one being asked is not
  // kept, the one waiting behind it (the same domain) asks nothing.
  let answer = () => {};
  const first = icons.mailIcons(jana.id, ["example.org"], { fetch: () => (calls++, new Promise((resolve) => (answer = () => resolve(ICON)))) });
  while (calls < 2) await new Promise((resolve) => setTimeout(resolve, 5));
  const second = icons.mailIcons(kim.id, ["example.org"], deps);
  await new Promise((resolve) => setTimeout(resolve, 50));
  await saveInstanceSettings({ mailClient: true, mailClientIcons: false });
  assert.equal(await stored(jana.id), 0, "the kept ones are gone");
  answer();
  await first;
  assert.deepEqual((await second).icons, { "example.org": null });
  assert.deepEqual([calls, await stored(jana.id), await stored(kim.id)], [2, 0, 0]);

  const request = () =>
    handler.POST(new Request(`${ORIGIN}/api/mail/icons`, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN, cookie: jana.cookie }, body: JSON.stringify({ domains: ["example.net"] }) }));
  const names = asked.length;
  const refused = await request();
  assert.equal(refused.status, 403);
  assert.match(((await refused.json()) as { error: string }).error, /instance/i);
  assert.equal(asked.length, names, "not even a name was looked up");

  await saveInstanceSettings({ mailClient: false, mailClientIcons: true });
  assert.equal(await icons.mailIconsOn(jana.id), true);
});

test("POST /api/mail/icons: signed in, mail on, the switch on, strict input, a limit", async () => {
  const [hugo, ida] = [await person("Hugo"), await person("Ida", false)];
  const post = async (cookie: string, body: unknown, origin = ORIGIN) =>
    await handler.POST(new Request(`${ORIGIN}/api/mail/icons`, { method: "POST", headers: { "content-type": "application/json", origin, cookie }, body: JSON.stringify(body) }));
  const ask = { domains: ["10.0.0.1"] };
  assert.equal((await post(hugo.cookie, ask)).status, 404, "the mail client is off");
  await saveInstanceSettings({ mailClient: true });
  assert.equal((await post("", ask)).status, 401);
  assert.equal((await post(hugo.cookie, ask, "https://evil.example")).status, 403);
  assert.equal((await post(ida.cookie, ask)).status, 403, "her switch is off");
  const ok = await post(hugo.cookie, ask);
  assert.deepEqual([ok.status, await ok.json()], [200, { icons: { "10.0.0.1": null }, pending: [] }]);
  assert.equal(ok.headers.get("x-content-type-options"), "nosniff");
  assert.match(ok.headers.get("cache-control")!, /private/);
  for (const bad of [{}, { domains: [] }, { domains: "example.com" }, { domains: [1] }, { domains: Array(26).fill("10.0.0.1") }, { ...ask, user: ida.id }]) assert.equal((await post(hugo.cookie, bad)).status, 400);
  let last = 200;
  for (let i = 0; i < 60 && last === 200; i++) last = (await post(hugo.cookie, ask)).status;
  assert.equal(last, 429);
  // An older browser leaves the switch out: it stays.
  await putMailVault({ id: hugo.id }, { baseVersion: 1, ...hugo.body });
  assert.equal(await icons.mailIconsOn(hugo.id), true);
});
