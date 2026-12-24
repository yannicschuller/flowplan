// "Links prüfen" (#1176): what each answer of a site counts as, that no
// private address is ever asked – written out, by name or behind a redirect
// –, whose records are checked, the limits, and what is written back.
import { after, mock, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdtempSync } from "node:fs";
import dns, { type LookupAddress, type LookupAllOptions } from "node:dns";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { createdResult } from "./helpers/created-result";
import { tcpAddress } from "./helpers/tcp-address";
import { parsedJson, type JsonValue } from "../modules/shared/json-value";
import type { Field, Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-link-check-"));

// Names of the tests: one that does not exist, one whose name server does
// not answer, one that points into the private network.
const realLookup = dns.lookup;
const asked: string[] = [];
const lookup = mock.method(dns, "lookup", (host: string, options: LookupAllOptions, callback: (error: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void) => {
  asked.push(host);
  const fail = (code: string) => callback(Object.assign(new Error(code), { code }), []);
  if (host === "gone.example.com") return fail("ENOTFOUND");
  if (host === "slow-dns.example.com") return fail("EAI_AGAIN");
  if (host === "rebind.example.com") return callback(null, [{ address: "10.0.0.7", family: 4 }]);
  if (host === "mixed.example.com") return callback(null, [{ address: "93.184.216.34", family: 4 }, { address: "::ffff:169.254.169.254", family: 6 }]);
  return realLookup(host, options, callback);
});
syncBuiltinESMExports();
after(() => {
  lookup.mock.restore();
  syncBuiltinESMExports();
});

const { id, one, run } = await import("../modules/platform/db");
const { command, bootstrap, database } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { checkLink, checkLinks, checkRecordLinks, failureReason, localName } = await import("../modules/api/link-check");
const { LINK_CHECK_BATCH, LINK_CHECKS_PER_HOUR } = await import("../modules/databases/link-check-states");
const { withContentLocale } = await import("../modules/platform/content-locale");

const requests: { method: string; url: string; headers: IncomingMessage["headers"] }[] = [];
let open = 0,
  most = 0;
function site(req: IncomingMessage, res: ServerResponse) {
  requests.push({ method: req.method!, url: req.url!, headers: req.headers });
  const status = (code: number, headers: Record<string, string> = {}) => res.writeHead(code, headers).end();
  const path = req.url!.split("?")[0];
  if (path === "/ok") return status(200);
  if (path === "/missing") return status(404);
  if (path === "/deleted") return status(410);
  if (path === "/login") return status(401);
  if (path === "/forbidden") return status(403);
  if (path === "/busy") return status(429);
  if (path === "/broken-server") return status(500);
  // Knows no HEAD, answers it as missing, hangs up on it.
  if (path === "/no-head") return status(req.method === "HEAD" ? 405 : 200);
  if (path === "/head-404") return status(req.method === "HEAD" ? 404 : 200);
  if (path === "/head-reset") {
    if (req.method !== "HEAD") return status(200);
    req.socket.destroy();
    return;
  }
  if (path === "/silent") return;
  if (path === "/endless") {
    if (req.method === "HEAD") return status(405);
    res.writeHead(200, { "content-type": "text/html" });
    const timer = setInterval(() => res.write("x".repeat(1000)), 5);
    res.on("close", () => clearInterval(timer));
    return;
  }
  if (path === "/moved") return status(301, { location: "/ok?new=1", "set-cookie": "s=1" });
  if (path === "/moved-twice") return status(308, { location: "/moved" });
  if (path === "/moved-home") return status(301, { location: "/" });
  if (path === "/") return status(200);
  if (path === "/moved-missing") return status(301, { location: "/missing" });
  if (path === "/temporary") return status(302, { location: "/ok" });
  if (path === "/moved-then-login") return status(301, { location: "/to-login" });
  if (path === "/to-login") return status(302, { location: "/ok?login=1" });
  if (path === "/loop") return status(301, { location: "/loop?x" });
  if (path === "/to-private") return status(301, { location: `http://127.0.0.1:${secretPort}/secret` });
  if (path === "/to-metadata") return status(302, { location: "http://169.254.169.254/latest/meta-data/" });
  if (path === "/to-rebind") return status(302, { location: "http://rebind.example.com/" });
  if (path === "/to-port") return status(302, { location: "http://93.184.216.34:22/" });
  if (path === "/to-credentials") return status(302, { location: "http://user:pw@example.com/" });
  if (path === "/to-file") return status(302, { location: "file:///etc/passwd" });
  if (path === "/wait") {
    most = Math.max(most, ++open);
    setTimeout(() => {
      open--;
      status(200);
    }, 40);
    return;
  }
  status(404);
}
const server = createServer(site);
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
const port = tcpAddress(server.address()).port;
const base = `http://127.0.0.1:${port}`;
// Another service of the "private network" that must never hear anything.
let secretRequests = 0;
const secret = createServer((_req, res) => {
  secretRequests++;
  res.end("secret");
});
await new Promise<void>((done) => secret.listen(0, "127.0.0.1", done));
const secretPort = tcpAddress(secret.address()).port;
after(() => {
  for (const s of [server, secret]) {
    s.closeAllConnections();
    s.close();
  }
});
// Only the test's own site may be local.
const allowPrivate = (url: URL) => url.host === `127.0.0.1:${port}`;
const check = (path: string) => checkLink(path.startsWith("/") ? base + path : path, { allowPrivate });

test("reachable, also where HEAD is refused; the body is never read", async () => {
  assert.deepEqual(await check("/ok"), { state: "ok", status: 200 });
  assert.deepEqual(await check("/no-head"), { state: "ok", status: 200 });
  assert.deepEqual(await check("/head-404"), { state: "ok", status: 200 });
  assert.deepEqual(await check("/head-reset"), { state: "ok", status: 200 });
  assert.deepEqual(await check("/endless"), { state: "ok", status: 200 });
  // A temporary redirect leaves the stored address the right one.
  assert.deepEqual(await check("/temporary"), { state: "ok", status: 200 });
});

test("redirected: the address every permanent redirect led to, never a temporary one's", async () => {
  assert.deepEqual(await check("/moved"), { state: "redirected", status: 200, address: `${base}/ok?new=1` });
  assert.deepEqual(await check("/moved-twice#part"), { state: "redirected", status: 200, address: `${base}/ok?new=1#part` });
  assert.deepEqual(await check("/moved-then-login"), { state: "redirected", status: 200, address: `${base}/to-login` });
  assert.deepEqual(await check("/moved-home"), { state: "redirected", status: 200, address: `${base}/`, home: true });
});

test("broken: only 404, 410 and a name that does not exist", async () => {
  assert.deepEqual(await check("/missing"), { state: "broken", reason: "gone", status: 404 });
  assert.deepEqual(await check("/deleted"), { state: "broken", reason: "gone", status: 410 });
  assert.deepEqual(await check("/moved-missing"), { state: "broken", reason: "gone", status: 404 });
  assert.deepEqual(await check("https://gone.example.com/a"), { state: "broken", reason: "name" });
});

test("unclear: logins, refusals, errors, timeouts, loops – never broken", async () => {
  assert.deepEqual(await check("/login"), { state: "unclear", reason: "login", status: 401 });
  assert.deepEqual(await check("/forbidden"), { state: "unclear", reason: "blocked", status: 403 });
  assert.deepEqual(await check("/busy"), { state: "unclear", reason: "blocked", status: 429 });
  assert.deepEqual(await check("/broken-server"), { state: "unclear", reason: "server", status: 500 });
  assert.deepEqual(await check("/loop"), { state: "unclear", reason: "redirects", status: 301 });
  assert.deepEqual(await check("/silent"), { state: "unclear", reason: "timeout" });
  assert.deepEqual(await check("https://slow-dns.example.com/"), { state: "unclear", reason: "timeout" });
  assert.equal(failureReason(Object.assign(new Error(), { code: "ECONNREFUSED" })), "connection");
  assert.equal(failureReason(Object.assign(new Error(), { code: "DEPTH_ZERO_SELF_SIGNED_CERT" })), "certificate");
  assert.equal(failureReason(Object.assign(new Error(), { code: "ERR_TLS_CERT_ALTNAME_INVALID" })), "certificate");
  for (const raw of ["javascript:alert(1)", "ftp://example.com/x", "mailto:a@example.com", "example", "https://user:pw@example.com/", "file:///etc/passwd", "http://93.184.216.34:22/"])
    assert.deepEqual(await check(raw), { state: "unclear", reason: "unsupported" }, raw);
});

test("private addresses are never asked: written out, by name, or behind a redirect", async () => {
  asked.length = 0;
  for (const raw of [
    `http://127.0.0.1:${secretPort}/`, `http://localhost:${secretPort}/`, "http://2130706433/", "http://0x7f.1/", "http://10.0.0.1/", "http://192.168.1.1/", "http://169.254.169.254/latest/meta-data/",
    "http://[::1]/", "http://[::ffff:127.0.0.1]/", "http://[fd00::1]/", "http://[fe80::1]/", "http://router/", "http://nas.local/", "http://nas.fritz.lan./", "http://metadata.google.internal/",
  ])
    assert.deepEqual(await check(raw), { state: "unclear", reason: "internal" }, raw);
  assert.deepEqual(asked, [], "no name of the private network is looked up either");
  // A public name that points inside; one good address among them changes nothing.
  assert.deepEqual(await check("http://rebind.example.com/"), { state: "unclear", reason: "internal" });
  assert.deepEqual(await check("https://mixed.example.com/"), { state: "unclear", reason: "internal" });
  // Behind redirects of a site that may be asked.
  for (const path of ["/to-private", "/to-metadata", "/to-rebind"]) assert.deepEqual(await check(path), { state: "unclear", reason: "internal" }, path);
  for (const path of ["/to-port", "/to-credentials", "/to-file"]) assert.deepEqual(await check(path), { state: "unclear", reason: "unsupported" }, path);
  assert.equal(secretRequests, 0);
  assert.equal(localName("example.com"), false);
  assert.equal(localName("local.example.com"), false);
});

test("the requests say nothing about the instance or the person, and carry no cookies", async () => {
  requests.length = 0;
  await check("/moved");
  assert.deepEqual(requests.map((r) => `${r.method} ${r.url}`), ["HEAD /moved", "HEAD /ok?new=1"]);
  for (const { headers } of requests) {
    assert.deepEqual(Object.keys(headers).sort(), ["accept", "connection", "host", "user-agent"]);
    assert.match(headers["user-agent"]!, /^Mozilla\/5\.0 \(compatible; Flowplan-LinkCheck\/[\d.]+\)$/);
  }
});

test("two requests at a time to one host, each address once; what does not fit the time comes back", async () => {
  requests.length = 0;
  const values = Array.from({ length: 12 }, (_, i) => `${base}/wait?${i % 10}`);
  const found = await checkLinks(values, { allowPrivate });
  assert.equal(found.size, 10);
  assert.equal(requests.length, 10);
  assert.equal(most, 2);
  // Without time left still one, so that asking again gets on.
  assert.equal((await checkLinks(values, { allowPrivate, budget: 0 })).size, 1);
  const stop = new AbortController();
  stop.abort();
  assert.equal((await checkLinks(values, { allowPrivate, signal: stop.signal })).size, 0);
});

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const ana = await person("Ana"),
  ben = await person("Ben"),
  vera = await person("Vera");
const wid = await createWorkspace(ana.id, "Links");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, vera.id, "viewer");
const space = (await bootstrap(ana, wid)).spaces[0].id;
// "Intern" is only for a group Ben is not in.
const group = id();
await run("INSERT INTO groups(id,workspace_id,name) VALUES(?,?,?)", group, wid, "Intern");
await run("INSERT INTO group_members(group_id,user_id) VALUES(?,?)", group, ana.id);
const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "url", name: "Link", type: "url" },
  { id: "secret", name: "Intern", type: "url", access: { read: { groups: [group] } } },
  { id: "state", name: "Status", type: "select", options: ["reachable"] },
];
const pageId = createdResult(await command(ana, { action: "page.create", workspaceId: wid, spaceId: space, title: "Lesezeichen", kind: "database" })).id;
const d = await database(pageId);
await command(ana, { action: "database.update", pageId, version: d.version, views: d.views, fields });
const record = async (cells: Record<string, JsonValue>) => createdResult(await command(ana, { action: "row.create", pageId, cells })).id;
const cellsOf = async (rowId: string) => z.record(z.string(), parsedJson).parse(JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rowId))!.cells));
const refused = (promise: Promise<unknown>, status: number) => assert.rejects(promise, (e: Error & { status?: number }) => e.status === status);

test("the records' own links are checked, for editors, never hidden records or properties", async () => {
  const good = await record({ title: "Gut", url: `${base}/ok` }),
    empty = await record({ title: "Leer" }),
    hidden = await record({ title: "Privat", url: `${base}/ok?private` });
  await run("UPDATE rows SET access='private',created_by=? WHERE id=?", ana.id, hidden);
  requests.length = 0;
  const answer = await checkRecordLinks(ben, pageId, { fieldId: "url", rowIds: [good, empty, hidden, id()] }, { allowPrivate });
  assert.deepEqual(answer, { results: [{ rowId: good, value: `${base}/ok`, state: "ok", status: 200 }], later: [] });
  assert.equal(requests.length, 1);
  await refused(checkRecordLinks(ben, pageId, { fieldId: "secret", rowIds: [good] }, { allowPrivate }), 400);
  await refused(checkRecordLinks(ana, pageId, { fieldId: "title", rowIds: [good] }, { allowPrivate }), 400);
  await refused(checkRecordLinks(vera, pageId, { fieldId: "url", rowIds: [good] }, { allowPrivate }), 403);
  await refused(checkRecordLinks({ ...ana, demo: true }, pageId, { fieldId: "url", rowIds: [good] }, { allowPrivate }), 403);
  // Addresses come from the records only, and no more than a call takes.
  await assert.rejects(checkRecordLinks(ana, pageId, { fieldId: "url", rowIds: [good], url: base }, { allowPrivate }));
  await assert.rejects(checkRecordLinks(ana, pageId, { fieldId: "url", rowIds: Array.from({ length: LINK_CHECK_BATCH + 1 }, id) }, { allowPrivate }));
  await run("UPDATE pages SET kind='document' WHERE id=?", pageId);
  await refused(checkRecordLinks(ana, pageId, { fieldId: "url", rowIds: [good] }, { allowPrivate }), 400);
  await run("UPDATE pages SET kind='database' WHERE id=?", pageId);
});

test("a person's checks per hour are limited", async () => {
  const eve = await person("Eve");
  await run("INSERT INTO members VALUES(?,?,?)", wid, eve.id, "editor");
  const rowIds = [id()];
  for (let i = 0; i < LINK_CHECKS_PER_HOUR; i++) await checkRecordLinks(eve, pageId, { fieldId: "url", rowIds }, { allowPrivate });
  await refused(checkRecordLinks(eve, pageId, { fieldId: "url", rowIds }, { allowPrivate }), 429);
});

test("results are written: new addresses, state and day, into new or existing properties", async () => {
  const moved = await record({ title: "Umgezogen", url: "https://old.example.com/a" }),
    dead = await record({ title: "Weg", url: "https://old.example.com/b" }),
    changed = await record({ title: "Geändert", url: "https://old.example.com/c" });
  const written = z.looseObject({ changed: z.number(), skipped: z.number(), stateField: z.string().optional(), dateField: z.string().optional() });
  const write = async (body: Record<string, JsonValue>, who = ana) => written.parse(await command(who, { action: "rows.linkCheck", pageId, fieldId: "url", ...body }));
  assert.deepEqual(await write({ rows: [{ id: moved, value: "https://old.example.com/a", address: "https://new.example.com/a" }] }), { changed: 1, skipped: 0 });
  assert.equal((await cellsOf(moved)).url, "https://new.example.com/a");
  // Another link by now: left alone.
  const rows = [
    { id: moved, value: "https://new.example.com/a", state: "ok" },
    { id: dead, value: "https://old.example.com/b", state: "broken" },
    { id: changed, value: "https://other.example.com/", state: "broken" },
  ];
  const first = await withContentLocale("de", () => write({ stateField: true, dateField: true, date: "2026-03-04", rows }));
  assert.equal(first.changed, 2);
  assert.equal(first.skipped, 1);
  const now = (await database(pageId)).fields;
  const state = now.find((f) => f.id === first.stateField)!,
    day = now.find((f) => f.id === first.dateField)!;
  assert.deepEqual([state.name, state.type, state.options, state.optionColors?.Defekt], ["Link-Status", "select", ["Erreichbar", "Umgeleitet", "Defekt", "Unklar"], "red"]);
  assert.deepEqual([day.name, day.type, day.noTime], ["Link geprüft am", "date", true]);
  assert.deepEqual([(await cellsOf(moved))[state.id], (await cellsOf(moved))[day.id]], ["Erreichbar", "2026-03-04"]);
  assert.equal((await cellsOf(dead))[state.id], "Defekt");
  assert.equal((await cellsOf(changed))[state.id], undefined);
  // An existing property: an option it has in either language is taken, the
  // others are added.
  await withContentLocale("de", () => write({ stateField: "state", rows }));
  assert.equal((await cellsOf(moved)).state, "reachable");
  assert.equal((await cellsOf(dead)).state, "Defekt");
  assert.deepEqual((await database(pageId)).fields.find((f) => f.id === "state")!.options, ["reachable", "Defekt"]);
  // A version to go back to.
  assert.ok(await one("SELECT 1 FROM snapshots WHERE page_id=?", pageId));

  await refused(write({ rows, stateField: "state" }, vera), 403);
  await refused(write({ rows, stateField: "title" }), 400);
  await refused(write({ rows, dateField: true }), 400);
  await refused(write({ fieldId: "secret", rows }, ben), 400);
  await refused(write({ rows: [{ id: dead, value: "https://old.example.com/b", address: "javascript:alert(1)" }] }), 400);
  await run("UPDATE pages SET locked=1 WHERE id=?", pageId);
  await refused(write({ rows, stateField: "state" }), 409);
  await run("UPDATE pages SET locked=0 WHERE id=?", pageId);
  // A document has no records (once a 500 from the version made first).
  const doc = (await command(ana, { action: "page.create", workspaceId: wid, spaceId: space, title: "Kein Ort für Links", kind: "document" })) as { id: string };
  await refused(write({ rows, pageId: doc.id }), 404);
});
