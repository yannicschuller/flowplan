// Displays (#1473, docs/specs/displays.md): pairing with a code, the token
// that reaches only /api/display, the state and what it shows by whose
// rights, events, heartbeats, room actions, and the administration.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Identity } from "../modules/shared/types";
import type { AdminDisplays } from "../modules/displays/admin";
import type { PendingDisplay } from "../modules/displays/pairing";
import type { JsonMembers } from "../modules/shared/json-value";
import { createdResult } from "./helpers/created-result";
import { isZodRejection } from "./helpers/rejection";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-displays-"));
process.env.APP_URL = "http://localhost:3000";
process.env.FLOWPLAN_SECURITY_LOG = "off";
const { id, one, all, run } = await import("../modules/platform/db");
const { identityFromRequest } = await import("../modules/auth/auth");
const { HttpError } = await import("../modules/platform/http-error");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { saveInstanceSettings } = await import("../modules/instance/instance-settings");
const { identityFromApiToken } = await import("../modules/auth/api-tokens");
const { identityFromDeviceToken } = await import("../modules/mobile/device-session");
const { watchCaller } = await import("../modules/mobile/watch-tokens");
const { securityWritesSettled } = await import("../modules/auth/security-events");
const { parseSettingsHash, settingsHash } = await import("../modules/settings-kit/settings-sections");
const { USER_REFERENCES } = await import("../modules/auth/account-merge");
const { displayAdminAction, adminDisplays } = await import("../modules/displays/admin");
const { forgetDisplayRenders } = await import("../modules/displays/state");
const { displayStreamCount } = await import("../modules/displays/events");
const { sweepDisplays, DISPLAY_IDLE_MS, PAIR_MS } = await import("../modules/displays/store");
const { DISPLAY_COOKIE } = await import("../modules/displays/tokens");
const { MOVE_KEY } = await import("../modules/instance/instance-read-only");
const { changeRooms } = await import("../modules/rooms/admin");
const route = await import("../app/api/display/[...path]/handler");

const ORIGIN = "http://localhost:3000";
let address = 1;
const HANDLERS = new Map([
  ["GET", route.GET],
  ["POST", route.POST],
  ["DELETE", route.DELETE],
]);
type Call = { method?: string; token?: string; cookie?: string; origin?: string; body?: unknown; headers?: Record<string, string>; ip?: string; signal?: AbortSignal };
async function raw(path: string, c: Call = {}) {
  const method = c.method ?? (c.body !== undefined ? "POST" : "GET");
  const headers = new Headers({ "Accept-Language": "en", "X-Forwarded-For": c.ip ?? "203.0.113.200", ...c.headers });
  if (c.token) headers.set("Authorization", `Bearer ${c.token}`);
  if (c.cookie) headers.set("Cookie", `${DISPLAY_COOKIE}=${c.cookie}`);
  if (c.origin) headers.set("Origin", c.origin);
  const req = new Request(`${ORIGIN}/api/display/${path}`, { method, headers, signal: c.signal, ...(c.body !== undefined && { body: JSON.stringify(c.body) }) });
  return await HANDLERS.get(method)!(req, { params: Promise.resolve({ path: path.split("?")[0].split("/") }) });
}
async function call(path: string, c: Call = {}) {
  const res = await raw(path, c);
  const body = JSON.parse((await res.text()) || "null");
  return { status: res.status, headers: res.headers, body };
}
async function account(name: string, isAdmin = false): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin, disabled: 0, created_at: "" };
}
// The answer as the browser reads it; what an action does not give is missing.
type AdminAnswer = AdminDisplays & { paired: string; device: PendingDisplay; targets: { title: string }[] };
const act = async (user: Identity, body: JsonMembers): Promise<AdminAnswer> => JSON.parse(JSON.stringify(await displayAdminAction(user, null, body)));
const status = async <T>(work: () => Promise<T>) => {
  try {
    await work();
    return 200;
  } catch (e) {
    return e instanceof HttpError ? e.status : isZodRejection(e) ? 400 : 500;
  }
};
const device = (extra: JsonMembers = {}) => ({ deviceId: randomUUID(), platform: "tvos", model: "Apple TV 4K", appVersion: "1.5.0", osVersion: "19.1", lang: "de", ...extra });
// Every pairing from an address of its own (ten an hour per address).
const ask = async (extra: JsonMembers = {}, c: Call = {}) => await call("pair", { body: device(extra), ip: `198.51.100.${address++}`, ...c });
const poll = async (pairing: { pairId: string; secret: string }, c: Call = {}) => await call("pair/poll", { body: { pairId: pairing.pairId, secret: pairing.secret }, ...c });

const anna = await account("Anna", true),
  ben = await account("Ben", true),
  cleo = await account("Cleo");
const wid = await createWorkspace(anna.id, "Office");
const sid = (await bootstrap(anna, wid)).spaces[0].id;
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "viewer");
const page = async (title: string) => createdResult(await command(anna, { action: "page.create", workspaceId: wid, spaceId: sid, title, kind: "document" })).id;
const news = await page("News");
const sales = await page("Sales");
const pairFields = { name: "Lobby", kind: "wall", workspaceId: wid, roomId: null, zone: "Europe/Berlin" };
async function paired(extra: JsonMembers = {}, dev: JsonMembers = {}) {
  const asked = (await ask(dev)).body;
  const { paired: displayId } = await act(anna, { action: "pair", code: asked.code, ...pairFields, ...extra });
  const { token }: { token: string } = (await poll(asked)).body;
  return { id: displayId, token, asked };
}
const item = (pageId: string, extra: JsonMembers = {}) => ({ type: "page", config: { pageId }, seconds: null, slot: "", ...extra });
const content = (displayId: string, items: JsonMembers[], schedule: JsonMembers = { power: [], slots: [] }, rotateSeconds = 30) => ({ action: "content", id: displayId, items, schedule, rotateSeconds });
after(() => forgetDisplayRenders());

test("displays are off until an administrator switches them on", async () => {
  const refused = await ask();
  assert.equal(refused.status, 403);
  assert.equal(refused.body.code, "displays_off");
  assert.equal((await adminDisplays(anna)).enabled, false);
  assert.equal(await status(() => act(anna, { action: "pair", code: "AAAA2222", ...pairFields })), 409);
  await saveInstanceSettings({ displays: true });
});

test("pairing: a code, an administrator, the token until it is used once", async () => {
  const asked = await ask();
  assert.equal(asked.status, 201);
  const p = asked.body;
  assert.match(p.code, /^[2-9A-HJKMNP-Z]{8}$/);
  assert.match(p.secret, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(p.url, `${ORIGIN}/#settings/displays/pair/${p.code}`);
  assert.equal(p.pollMs, 3000);
  assert.equal(p.expiresAt - p.at, PAIR_MS, "the server's clock, to count down by");
  assert.ok(Math.abs(p.expiresAt - Date.now() - PAIR_MS) < 5000);
  assert.deepEqual((await poll(p)).body, { state: "waiting", pollMs: 3000 });

  // The administrator sees which device asks, however the code is typed.
  const checked = await act(anna, { action: "pair.check", code: `${p.code.slice(0, 4).toLowerCase()} ${p.code.slice(4)}` });
  assert.equal(checked.device.model, "Apple TV 4K");
  assert.ok(!JSON.stringify(checked).includes(p.secret));
  const view = await act(anna, { action: "pair", code: p.code, ...pairFields });
  assert.equal(view.displays.find((d) => d.id === view.paired)!.status, "waiting");
  assert.ok(!/fpt_/.test(JSON.stringify(view)), "no token for the administrator");

  // The same answer again: an answer may get lost.
  const first = await poll(p),
    second = await poll(p);
  assert.equal(first.body.state, "paired");
  assert.match(first.body.token, /^fpt_[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(first.body, second.body);
  assert.deepEqual(first.body.display, { id: view.paired, name: "Lobby" });
  // Neither the token nor the secret nor the code is stored readable.
  const stored = JSON.stringify([await all("SELECT * FROM displays"), await all("SELECT * FROM display_pairs"), await all("SELECT * FROM audit"), await all("SELECT * FROM security_events")]);
  for (const secret of [first.body.token, p.secret, p.code]) assert.ok(!stored.includes(secret));

  assert.equal((await call("state", { token: first.body.token })).status, 200);
  const late = await poll(p);
  assert.equal(late.status, 410);
  assert.equal(late.body.code, "expired");
  assert.equal(await one("SELECT 1 FROM display_pairs WHERE display_id=?", view.paired), undefined, "the sealed token is gone");
});

test("a code: wrong secret, used twice, declined, expired, unknown", async () => {
  const p = (await ask()).body;
  for (const secret of ["x".repeat(43), "", p.code]) {
    const wrong = await poll({ ...p, secret });
    assert.ok([400, 410].includes(wrong.status), String(wrong.status));
    assert.equal(wrong.body.token, undefined);
  }
  await act(anna, { action: "pair", code: p.code, ...pairFields });
  assert.equal(await status(() => act(ben, { action: "pair", code: p.code, ...pairFields })), 404, "works once");
  assert.equal((await poll({ ...p, secret: "x".repeat(43) })).status, 410, "a paired one tells a wrong secret nothing");

  const q = (await ask()).body;
  await act(anna, { action: "pair.decline", code: q.code });
  const declined = await poll(q);
  assert.equal(declined.status, 403);
  assert.equal(declined.body.code, "declined");

  const r = (await ask()).body;
  await run("UPDATE display_pairs SET expires_at=? WHERE id=?", Date.now() - 1, r.pairId);
  assert.equal((await poll(r)).body.code, "expired");
  assert.equal(await status(() => act(anna, { action: "pair", code: r.code, ...pairFields })), 404);
  assert.equal(await status(() => act(anna, { action: "pair.check", code: "0O1IL" })), 404);
  await sweepDisplays();
  assert.equal(await one("SELECT 1 FROM display_pairs WHERE id=?", r.pairId), undefined);
});

test("two administrators at once: one of them pairs", async () => {
  const p = (await ask()).body;
  const results = await Promise.all([anna, ben].map((user) => status(() => act(user, { action: "pair", code: p.code, ...pairFields }))));
  assert.equal(results.filter((s) => s === 200).length, 1, results.join());
});

test("limits: ten codes an hour per address, guessing codes per administrator", async () => {
  const from = { ip: "192.0.2.77" };
  for (let i = 0; i < 10; i++) assert.equal((await ask({}, from)).status, 201);
  const refused = await ask({}, from);
  assert.equal(refused.status, 429);
  assert.equal(refused.body.code, "rate_limited");
  assert.ok(Number(refused.headers.get("retry-after")) > 0);
  assert.ok(!JSON.stringify(await all("SELECT * FROM display_pairs")).includes("192.0.2.77"));
  const guesser = await account("Gus", true);
  let last = 0;
  for (let i = 0; i < 61; i++) last = await status(() => act(guesser, { action: "pair.check", code: "AAAA2222" }));
  assert.equal(last, 429);
  await securityWritesSettled();
  assert.ok(await one("SELECT 1 FROM security_events WHERE kind='display.pair_refused' AND actor_id=?", guesser.id));
});

test("only administrators in the browser, only into their own workspaces", async () => {
  const p = (await ask()).body;
  assert.equal(await status(() => act(cleo, { action: "pair", code: p.code, ...pairFields })), 403);
  assert.equal(await status(() => adminDisplays(cleo)), 403);
  assert.equal(await status(() => act({ ...anna, apiScope: "write" }, { action: "pair", code: p.code, ...pairFields })), 403);
  const other = await createWorkspace(cleo.id, "Private");
  assert.equal(await status(() => act(anna, { action: "pair", code: p.code, ...pairFields, workspaceId: other })), 403);
});

test("the token opens nothing but the displays' routes, and no other token opens these", async () => {
  const d = await paired();
  const authorization = `Bearer ${d.token}`;
  assert.equal(await identityFromApiToken(authorization), null);
  assert.equal(await identityFromDeviceToken(authorization), null);
  assert.equal(await watchCaller(authorization), null);
  const elsewhere = new Request(`${ORIGIN}/api/bootstrap`, { headers: { Authorization: authorization } });
  assert.equal(await status(async () => assert.equal(await identityFromRequest(elsewhere), null, "signed in")), 200);
  for (const token of ["fp_".padEnd(46, "a"), "fpd_".padEnd(47, "a"), "fpw_".padEnd(47, "a"), "fpt_".padEnd(47, "a"), "fpt_short"]) {
    const refused = await call("state", { token });
    assert.equal(refused.status, 401, token);
    assert.equal(refused.body.code, "unauthorized");
  }
  assert.equal((await call("state")).status, 401);
  // A header decides alone, also next to a valid cookie.
  assert.equal((await call("state", { token: "fpt_short", cookie: d.token })).status, 401);
});

test("the state: the contract's shape, an ETag, and only what an administrator assigned", async () => {
  const d = await paired();
  const empty = await call("state", { token: d.token });
  assert.deepEqual(Object.keys(empty.body).sort(), ["appearance", "at", "brand", "call", "display", "features", "hour12", "lang", "message", "playlist", "power", "present", "room", "sent", "share", "version", "zone"]);
  assert.equal(empty.body.version, 1);
  assert.equal(empty.body.lang, "de", "the device's language");
  assert.equal(empty.body.hour12, false);
  assert.equal(empty.body.zone, "Europe/Berlin");
  assert.deepEqual(empty.body.display, { id: d.id, name: "Lobby", kind: "wall" });
  assert.deepEqual(empty.body.power, { on: true, until: null });
  assert.deepEqual(empty.body.playlist, { rotateSeconds: 30, items: [], until: null });
  assert.deepEqual([empty.body.present, empty.body.call, empty.body.share, empty.body.message, empty.body.room], [null, null, null, null, null]);
  assert.ok(Object.values(empty.body.features).every((f) => f === false));
  const etag = empty.headers.get("etag")!;
  assert.equal((await raw("state", { token: d.token, headers: { "If-None-Match": etag } })).status, 304);

  const view = await act(anna, content(d.id, [item(news, { seconds: 45 }), item(sales)]));
  const stored = view.displays.find((x) => x.id === d.id)!;
  assert.deepEqual(stored.items.map((i) => [i.title, i.sharedBy?.name, i.mine, i.unavailable]), [["News", "Anna", true, false], ["Sales", "Anna", true, false]]);
  const full = await call("state", { token: d.token, headers: { "If-None-Match": etag } });
  assert.equal(full.status, 200);
  assert.deepEqual(full.body.playlist.items.map((i: any) => [i.type, i.title, i.seconds]), [["page", "News", 45], ["page", "Sales", null]]);
  assert.ok(full.body.playlist.items.every((i: any) => /^\S+$/.test(i.rev)));

  const shown = await call(`content/${stored.items[0].id}`, { token: d.token });
  assert.deepEqual([shown.status, shown.body.type, shown.body.title, shown.body.rev], [200, "page", "News", full.body.playlist.items[0].rev]);
  assert.equal((await raw(`content/${stored.items[0].id}`, { token: d.token, headers: { "If-None-Match": shown.headers.get("etag")! } })).status, 304);
  const foreign = await call(`content/${randomUUID()}`, { token: d.token });
  assert.deepEqual([foreign.status, foreign.body.code], [403, "not_assigned"]);
  // Another display's item is not this one's.
  const other = await paired({ name: "Other" });
  assert.equal((await call(`content/${stored.items[0].id}`, { token: other.token })).body.code, "not_assigned");
});

test("whoever assigned the content loses access: unavailable, until somebody else assigns it", async () => {
  const d = await paired();
  const dora = await account("Dora", true);
  await run("INSERT INTO members VALUES(?,?,?)", wid, dora.id, "viewer");
  const first = (await act(dora, content(d.id, [item(news)]))).displays.find((x) => x.id === d.id)!.items[0];
  assert.equal((await call("state", { token: d.token })).body.playlist.items.length, 1);
  // Moving it or changing its time keeps whose rights it has.
  const kept = (await act(anna, content(d.id, [{ ...item(news), id: first.id, seconds: 90 }]))).displays.find((x) => x.id === d.id)!.items[0];
  assert.deepEqual([kept.sharedBy?.name, kept.seconds], ["Dora", 90]);

  for (const [lose, restore] of [
    ["DELETE FROM members WHERE workspace_id=? AND user_id=?", "INSERT INTO members VALUES(?,?,'viewer')"],
    ["UPDATE users SET disabled=1 WHERE ?<>'' AND id=?", "UPDATE users SET disabled=0 WHERE ?<>'' AND id=?"],
  ]) {
    await run(lose, wid, dora.id);
    // At once, although the rendered model is still kept.
    assert.deepEqual((await call("state", { token: d.token })).body.playlist.items, []);
    assert.deepEqual((await call(`content/${first.id}`, { token: d.token })).body, { id: first.id, type: "unavailable" });
    assert.equal((await adminDisplays(anna)).displays.find((x) => x.id === d.id)!.items[0].unavailable, true);
    await run(restore, wid, dora.id);
    assert.equal((await call("state", { token: d.token })).body.playlist.items.length, 1);
  }
  await run("DELETE FROM members WHERE workspace_id=? AND user_id=?", wid, dora.id);
  const mine = (await act(anna, content(d.id, [{ ...item(news), id: first.id, assign: true }]))).displays.find((x) => x.id === d.id)!.items[0];
  assert.deepEqual([mine.sharedBy?.name, mine.unavailable], ["Anna", false]);
  assert.equal((await call("state", { token: d.token })).body.playlist.items.length, 1);
});

test("an administrator assigns only what they may read, and learns no titles from others", async () => {
  const d = await paired();
  const eve = await account("Eve", true);
  const view = await act(anna, content(d.id, [item(news)]));
  const stored = view.displays.find((x) => x.id === d.id)!.items[0];
  assert.equal(await status(() => act(eve, content(d.id, [{ ...item(news), id: stored.id }, item(sales)]))), 403);
  assert.equal(await status(() => act(eve, content(d.id, [{ ...item(news), id: stored.id, assign: true }]))), 403);
  const seen = (await adminDisplays(eve)).displays.find((x) => x.id === d.id)!;
  assert.deepEqual([seen.items[0].title, seen.items[0].unavailable, seen.workspace?.member], [null, false, false]);
  assert.ok(!JSON.stringify(seen).includes("News"));
  // Nor a greeting's guests; sent back without it, the item stays as it is.
  const greeting = { type: "welcome", config: { headline: "Hello guests", guests: ["Ms Secret"], text: "" }, seconds: null, slot: "" };
  const kept = (await act(anna, content(d.id, [greeting]))).displays.find((x) => x.id === d.id)!.items[0];
  const hers = (await adminDisplays(eve)).displays.find((x) => x.id === d.id)!.items[0];
  assert.deepEqual([hers.config, hers.title], [null, null]);
  await act(eve, content(d.id, [{ ...greeting, id: kept.id, config: null, seconds: 45 }]));
  const after_ = (await adminDisplays(anna)).displays.find((x) => x.id === d.id)!.items[0];
  assert.deepEqual([after_.config, after_.seconds, after_.sharedBy?.id], [kept.config, 45, anna.id]);
  assert.equal(await status(() => act(eve, content(d.id, [{ ...greeting, config: null }]))), 400);
  await act(anna, content(d.id, [item(news)]));
  assert.deepEqual((await act(eve, { action: "targets", workspaceId: wid, type: "page" })).targets, []);
  assert.deepEqual((await act(anna, { action: "targets", workspaceId: wid, type: "page", query: "sal" })).targets.map((x: any) => x.title), ["Sales"]);
  assert.equal(await status(() => act(anna, content(d.id, [item(randomUUID())]))), 404);
  assert.equal(await status(() => act(anna, content(d.id, [{ ...item(news), config: { pageId: news, extra: 1 } }]))), 400);
  const again = (await adminDisplays(anna)).displays.find((x) => x.id === d.id)!.items[0];
  // Protected pages are refused when assigned, and later when read.
  await run("UPDATE pages SET protected_at=? WHERE id=?", Date.now(), news);
  assert.equal((await call(`content/${again.id}`, { token: d.token })).body.type, "unavailable");
  assert.equal(await status(() => act(anna, content(d.id, [item(news)]))), 409);
  await run("UPDATE pages SET protected_at=NULL WHERE id=?", news);
  const actions = (await all<{ action: string; detail: string }>("SELECT action,detail FROM audit WHERE resource_id=?", d.id)).map((a) => a.action);
  assert.ok(actions.includes("display.pair") && actions.includes("display.assign"));
  assert.ok(!(await one("SELECT 1 FROM audit WHERE action LIKE 'display.%' AND detail LIKE '%News%'")), "no titles in the log");
});

test("switched off, removed, signed out, 90 days away: what the token still does", async () => {
  const d = await paired();
  await saveInstanceSettings({ displays: false });
  for (const path of ["state", "events", `content/${randomUUID()}`]) {
    const off = await call(path, { token: d.token });
    assert.deepEqual([off.status, off.body.code], [403, "displays_off"], path);
  }
  await saveInstanceSettings({ displays: true });
  assert.equal((await call("state", { token: d.token })).status, 200, "the token outlives the switch");

  await act(anna, { action: "remove", id: d.id });
  assert.equal((await call("state", { token: d.token })).status, 401);
  assert.equal((await call("heartbeat", { token: d.token, body: {} })).status, 401);

  const e = await paired({ name: "Kitchen" });
  await act(anna, content(e.id, [item(news)]));
  assert.deepEqual((await call("token", { token: e.token, method: "DELETE" })).body, { ok: true });
  assert.equal((await call("state", { token: e.token })).status, 401);
  const entry = (await adminDisplays(anna)).displays.find((x) => x.id === e.id)!;
  assert.deepEqual([entry.status, entry.items.length], ["signedOut", 1], "the entry keeps its playlist");
  // A new screen takes the entry over; a signed-in one is not up for that.
  const f = await paired({ name: "Kitchen", displayId: e.id });
  assert.equal(f.id, e.id);
  assert.equal((await call("state", { token: f.token })).body.playlist.items.length, 1);
  const again = (await ask()).body;
  assert.equal(await status(() => act(anna, { action: "pair", code: again.code, ...pairFields, displayId: e.id })), 409);
  assert.equal(await status(() => act(anna, { action: "pair.check", code: again.code })), 200, "a refused pairing leaves the code");

  await run("UPDATE displays SET last_seen_at=? WHERE id=?", Date.now() - DISPLAY_IDLE_MS - 1000, f.id);
  assert.equal((await call("state", { token: f.token })).status, 401);
  assert.equal((await one<{ token_hash: string | null }>("SELECT token_hash FROM displays WHERE id=?", f.id))!.token_hash, null);
});

test("the same device again: its entry is suggested, taken over only when an administrator says so", async () => {
  const deviceId = randomUUID();
  const d = await paired({ name: "Hall" }, { deviceId });
  await act(anna, content(d.id, [item(news)]));
  await call("state", { token: d.token });
  const again = (await ask({ deviceId })).body;
  assert.equal((await act(anna, { action: "pair.check", code: again.code })).device.knownAs, d.id);
  assert.equal((await poll(again)).body.state, "waiting");
  assert.equal((await call("state", { token: d.token })).status, 200, "asking alone changes nothing: a deviceId is no secret");
  const { paired: same } = await act(anna, { action: "pair", code: again.code, ...pairFields, name: "Hall", displayId: d.id });
  assert.equal(same, d.id);
  assert.equal((await call("state", { token: d.token })).status, 401, "one token per entry");
  assert.equal((await call("state", { token: (await poll(again)).body.token })).body.playlist.items.length, 1);
  // Another device does not take over an entry that is signed in.
  const other = (await ask()).body;
  assert.equal((await act(anna, { action: "pair.check", code: other.code })).device.knownAs, null);
  assert.equal(await status(() => act(anna, { action: "pair", code: other.code, ...pairFields, displayId: d.id })), 409);
});

test("the heartbeat: what the screen shows, online for three minutes", async () => {
  const d = await paired();
  assert.deepEqual((await call("heartbeat", { token: d.token, body: { appVersion: "1.6.0", osVersion: "19.2", showing: "room", uptime: 3600, error: null, later: true } })).body, { ok: true });
  const look = async (now = Date.now()) => (await adminDisplays(anna, now)).displays.find((x) => x.id === d.id)!;
  const seen = await look();
  assert.deepEqual([seen.status, seen.showing, seen.appVersion, seen.error], ["online", "room", "1.6.0", ""]);
  for (const showing of ["share", "message", "welcome", "starting", "something-new"]) {
    assert.equal((await call("heartbeat", { token: d.token, body: { showing } })).status, 200);
    assert.equal((await look()).showing, showing);
  }
  assert.equal((await look(Date.now() + 4 * 60_000)).status, "offline");
});

test("messages, schedule and playlists by time of day reach the state", async () => {
  const d = await paired();
  await act(anna, { action: "message", id: d.id, text: "Fire drill at 11", level: "urgent", minutes: 10 });
  const said = (await call("state", { token: d.token })).body.message;
  assert.deepEqual([said.text, said.level], ["Fire drill at 11", "urgent"]);
  assert.ok(said.id && said.until > Date.now());
  await run("UPDATE displays SET message=? WHERE id=?", JSON.stringify({ ...said, until: Date.now() - 1 }), d.id);
  assert.equal((await call("state", { token: d.token })).body.message, null);

  const all = [1, 2, 3, 4, 5, 6, 7];
  const whole = { days: all, from: "00:00", to: "00:00" };
  await act(anna, content(d.id, [item(news, { slot: "day" }), item(sales)], { power: [], slots: [{ id: "day", name: "Day", ...whole }] }, 20));
  const due = (await call("state", { token: d.token })).body.playlist;
  assert.deepEqual([due.rotateSeconds, due.items.map((i: any) => i.title)], [20, ["News"]]);
  // The playlist goes, its items move to the default one.
  const items = (await adminDisplays(anna)).displays.find((x) => x.id === d.id)!.items;
  await act(anna, content(d.id, items.map((i) => ({ id: i.id, type: i.type, config: i.config, seconds: i.seconds, slot: i.slot }))));
  assert.equal((await call("state", { token: d.token })).body.playlist.items.length, 2);
});

test("events: the stream opens, carries what the administration does, and ends with the token", async () => {
  const d = await paired();
  const abort = new AbortController();
  const response = await raw("events", { token: d.token, signal: abort.signal });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type")!, /^text\/event-stream/);
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let text = "";
  const until = async (wanted: string) => {
    while (!text.includes(wanted)) {
      const { done, value } = await reader.read();
      if (done) return false;
      text += decoder.decode(value);
    }
    return true;
  };
  assert.ok(await until(": connected"));
  await act(anna, { action: "identify", id: d.id });
  assert.ok(await until("event: identify\ndata: {}\n\n"));
  await act(anna, { action: "reload", id: d.id });
  assert.ok(await until("event: reload\ndata: {}\n\n"));
  await act(anna, content(d.id, [item(news)]));
  assert.ok(await until("event: state\ndata: {}\n\n"));
  // At most three streams: the oldest ends.
  const more = await Promise.all([1, 2, 3].map(() => raw("events", { token: d.token, signal: abort.signal })));
  assert.equal(displayStreamCount(d.id), 3);
  assert.equal((await reader.read()).done, true);
  await act(anna, { action: "remove", id: d.id });
  assert.equal(displayStreamCount(d.id), 0);
  for (const r of more) await r.body!.cancel();
  abort.abort();
});

test("events: an edited page and a lost right are noticed without anybody telling the display", async (t) => {
  const d = await paired();
  const memo = await page("Lunch menu");
  const stored = (await act(anna, content(d.id, [item(memo)]))).displays.find((x) => x.id === d.id)!.items[0];
  t.mock.timers.enable({ apis: ["setInterval"] });
  const response = await raw("events", { token: d.token });
  const reader = response.body!.getReader();
  const read = async () => new TextDecoder().decode((await reader.read()).value);
  assert.equal(await read(), ": connected\n\n");
  await command(anna, { action: "page.update", pageId: memo, patch: { title: "Lunch on Friday" } });
  forgetDisplayRenders();
  t.mock.timers.tick(20_000);
  assert.equal(await read(), ": ping\n\n");
  // The first look is over once its ping is out, the second with its state.
  t.mock.timers.tick(20_000);
  assert.equal(await read(), ": ping\n\n");
  assert.match(await read(), new RegExp(`^event: content\\ndata: {"id":"${stored.id}","rev":"[^"]+"}\\n\\n$`));
  assert.equal(await read(), "event: state\ndata: {}\n\n");
  await saveInstanceSettings({ displays: false });
  t.mock.timers.tick(20_000);
  assert.equal((await reader.read()).done, true, "switched off: the stream ends");
  await saveInstanceSettings({ displays: true });
});

test("room actions: with a key, once, with the fresh state; conflicts carry it too", async () => {
  const wifi = { title: "Wi-Fi", text: "", qr: "WIFI:T:WPA;S:Guest;P:secret-guest;;" };
  const { rooms } = await changeRooms(anna, { action: "create", room: { name: "Alster", capacity: 8, timeZone: "Europe/Berlin", spontaneousMax: 60, guestQr: [wifi] } });
  const d = await paired();
  const key = () => ({ "Idempotency-Key": randomUUID() });
  const noRoom = await call("room/book", { token: d.token, body: { minutes: 15 }, headers: key() });
  assert.deepEqual([noRoom.status, noRoom.body.code], [403, "not_allowed"]);
  await run("UPDATE displays SET room_id=? WHERE id=?", rooms[0].id, d.id);
  const state = (await call("state", { token: d.token })).body;
  assert.deepEqual(state.features, { book: true, checkin: true, calls: false, screenShare: false, notes: false });
  const { id: codeId, ...code } = state.room.guestQr[0];
  assert.ok(codeId);
  assert.deepEqual(code, wifi);
  const slots = async () => Number((await one<{ n: number }>("SELECT COUNT(*) n FROM room_slots WHERE room_id=?", rooms[0].id))!.n);

  const keyless = await call("room/book", { token: d.token, body: { minutes: 15 } });
  assert.deepEqual([keyless.status, await slots()], [400, 0]);
  const same = key();
  const first = await call("room/book", { token: d.token, body: { minutes: 15 }, headers: same });
  assert.deepEqual([first.status, first.body.ok, first.body.state.room.status], [200, true, "busy"]);
  const again = await call("room/book", { token: d.token, body: { minutes: 15 }, headers: same });
  assert.deepEqual([again.status, again.body.state.room.status, await slots()], [200, "busy", 1]);
  assert.equal((await call("room/book", { token: d.token, body: { minutes: 30 }, headers: same })).status, 422);
  assert.ok(!JSON.stringify(await all("SELECT * FROM idempotency_keys")).includes("secret-guest"));

  const conflict = await call("room/book", { token: d.token, body: { minutes: 15 }, headers: key() });
  assert.deepEqual([conflict.status, conflict.body.code, conflict.body.state.version], [409, "conflict", 1]);
  assert.equal((await call("room/end", { token: d.token, body: { booking: "b" }, headers: key() })).body.code, "not_now");
  assert.equal((await call("room/extend", { token: d.token, body: { booking: "b" }, headers: key() })).status, 400);
});

test("unknown addresses answer 404 not_found", async () => {
  const d = await paired();
  assert.equal((await call("users", { token: d.token })).body.code, "not_found");
  assert.equal((await call("notes")).status, 401, "nothing without a token");
  assert.equal((await call("media/logo", { token: d.token })).status, 404, "no logo of its own");
  assert.equal((await call("media/logo?w=5000", { token: d.token })).status, 400);
});

test("a display in a browser: the token only as a cookie, changes only from the instance's page", async () => {
  assert.equal((await ask({ platform: "web" })).status, 403);
  assert.equal((await ask({ platform: "web" }, { origin: "https://evil.example" })).status, 403);
  const p = (await ask({ platform: "web" }, { origin: ORIGIN })).body;
  await act(anna, { action: "pair", code: p.code, ...pairFields });
  const answer = await poll(p, { origin: ORIGIN });
  assert.deepEqual([answer.body.state, answer.body.token], ["paired", undefined]);
  const cookie = answer.headers.get("set-cookie")!;
  assert.match(cookie, /^flowplan-display=fpt_[\w-]{43}; Path=\/api\/display; HttpOnly; SameSite=Strict;/);
  const token = cookie.slice("flowplan-display=".length).split(";")[0];
  assert.equal((await call("state", { cookie: token })).status, 200);
  assert.equal((await call("heartbeat", { cookie: token, body: {} })).status, 403, "no origin");
  assert.equal((await call("heartbeat", { cookie: token, body: {}, origin: "https://evil.example" })).status, 403);
  assert.equal((await call("heartbeat", { cookie: token, body: {}, origin: ORIGIN })).status, 200);
  assert.match((await call("token", { cookie: token, method: "DELETE", origin: ORIGIN })).headers.get("set-cookie")!, /Max-Age=0/);
});

test("while the instance moves: reading works, nothing is written", async () => {
  const d = await paired();
  await call("state", { token: d.token });
  await run("INSERT INTO instance_settings(key,value) VALUES(?,?)", MOVE_KEY, JSON.stringify({ readOnlyAt: Date.now() }));
  try {
    const before = await one("SELECT * FROM displays WHERE id=?", d.id);
    assert.equal((await call("state", { token: d.token })).status, 200);
    assert.deepEqual((await call("heartbeat", { token: d.token, body: { showing: "off" } })).body, { ok: true });
    assert.deepEqual(await one("SELECT * FROM displays WHERE id=?", d.id), before);
    assert.equal((await ask()).status, 423);
    const booking = await call("room/book", { token: d.token, body: { minutes: 15 }, headers: { "Idempotency-Key": randomUUID() } });
    assert.deepEqual([booking.status, booking.body.code], [423, "read_only"]);
    assert.equal((await call("token", { token: d.token, method: "DELETE" })).status, 423);
  } finally {
    await run("DELETE FROM instance_settings WHERE key=?", MOVE_KEY);
  }
});

test("120 requests a minute per display", async () => {
  const d = await paired();
  let last = await call("state", { token: d.token });
  for (let i = 0; i < 120; i++) last = await call("unknown", { token: d.token });
  assert.deepEqual([last.status, last.body.code], [429, "rate_limited"]);
  assert.ok(Number(last.headers.get("retry-after")) > 0);
});

test("the address in the QR code opens the instance's section; accounts are covered", async () => {
  const route = parseSettingsHash("#settings/displays/pair/K7QM2WPD")!;
  assert.deepEqual(route, { area: "admin", section: "displays", anchor: "pair", redirected: true, tail: "K7QM2WPD" });
  assert.equal(settingsHash(route), "#settings/instance/displays/pair/K7QM2WPD");
  assert.ok(USER_REFERENCES["displays.created_by"] && USER_REFERENCES["display_items.shared_by"]);
});

test("errors come in the language asked for", async () => {
  assert.match((await call("state?lang=de")).body.error, /angemeldet/);
  assert.match((await call("state")).body.error, /not signed in/);
});
