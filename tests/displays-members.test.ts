// Displays members pair themselves (#1516, modules/displays/member.ts,
// docs/specs/displays.md §2): who may, what is refused, that nobody reaches
// a display of somebody else, and that their content goes with their rights.
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Identity } from "../modules/shared/types";
import type { AdminDisplay } from "../modules/displays/admin";
import type { JsonMembers } from "../modules/shared/json-value";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-own-displays-"));
process.env.APP_URL = "http://localhost:3000";
process.env.FLOWPLAN_SECURITY_LOG = "off";
const { id, one, run } = await import("../modules/platform/db");
const { createSession, cookieName } = await import("../modules/auth/auth");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { saveInstanceSettings } = await import("../modules/instance/instance-settings");
const { displayAdminAction, adminDisplays, MAX_OWN_DISPLAYS, MEMBERS_SHARE } = await import("../modules/displays/admin");
const { memberDisplayAction, memberDisplays } = await import("../modules/displays/member");
const { ownDisplays } = await import("../modules/displays/store");
const { forgetDisplayRenders } = await import("../modules/displays/state");
const { mergeAccounts } = await import("../modules/auth/account-merge");
const { loginReturnPath } = await import("../modules/ui/page-location");
const { pairingWorkspace } = await import("../modules/settings/ui/admin/displays/names");
const { parseSettingsHash, settingsHash, settingsRouteFor, settingsWithoutDisplays, SETTINGS_SECTIONS } = await import("../modules/settings-kit/settings-sections");
const { searchSettings } = await import("../modules/settings/settings-search");
const { changeRooms } = await import("../modules/rooms/admin");
const displayRoute = await import("../app/api/display/[...path]/handler");
const peopleRoute = await import("../app/api/displays/[[...path]]/handler");

const ORIGIN = "http://localhost:3000";
let address = 1;
async function tv(path: string, c: { token?: string; body?: JsonMembers } = {}) {
  const method = c.body ? "POST" : "GET";
  const headers = new Headers({ "Accept-Language": "en", "X-Forwarded-For": `198.51.100.${(address++ % 250) + 1}`, ...(!!c.token && { Authorization: `Bearer ${c.token}` }) });
  const res = await displayRoute[method](new Request(`${ORIGIN}/api/display/${path}`, { method, headers, ...(c.body && { body: JSON.stringify(c.body) }) }), { params: Promise.resolve({ path: path.split("/") }) });
  return { status: res.status, body: await res.json() };
}
type Person = Identity & { cookie: string };
async function signIn(user: Identity): Promise<Person> {
  const { token } = await createSession(user.id, user.groups, undefined, {}, new Headers());
  return { ...user, cookie: `${cookieName}=${token}` };
}
async function account(name: string, isAdmin = false) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return await signIn({ id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin, disabled: 0, created_at: "" });
}
// Through the route, as the browser asks.
async function own(who: { cookie?: string }, body?: JsonMembers, headers: Record<string, string> = {}) {
  const method = body ? "POST" : "GET";
  const req = new Request(`${ORIGIN}/api/displays`, { method, headers: { "Accept-Language": "en", Origin: ORIGIN, ...(!!who.cookie && { Cookie: who.cookie }), ...headers }, ...(body && { body: JSON.stringify(body) }) });
  const res = await peopleRoute[method](req, { params: Promise.resolve({}) });
  return { status: res.status, body: await res.json() };
}
// The answer as the browser reads it.
const admin = async (user: Identity, body: JsonMembers) => JSON.parse(JSON.stringify(await displayAdminAction(user, null, body)));

const anna = await account("Anna", true),
  ben = await account("Ben"),
  cleo = await account("Cleo"),
  gus = await account("Gus");
const wid = await createWorkspace(anna.id, "Office");
const sid = (await bootstrap(anna, wid)).spaces[0].id;
const join_ = async (user: Identity, role = "editor") => await run("INSERT INTO members VALUES(?,?,?)", wid, user.id, role);
await join_(ben);
await join_(cleo);
await join_(gus, "viewer");
await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, gus.id);
const page = async (title: string) => createdResult(await command(anna, { action: "page.create", workspaceId: wid, spaceId: sid, title, kind: "document" })).id;
const closedSpace = async (name: string) => {
  const space = createdResult(await command(anna, { action: "space.create", workspaceId: wid, name }));
  await run("UPDATE spaces SET visibility='private',owner_id=? WHERE id=?", anna.id, space.id);
  return space;
};
const news = await page("News");
const secret = await page("Salaries");

const code = async (deviceId: string = randomUUID()) => {
  const asked = await tv("pair", { body: { deviceId, platform: "tvos", model: "Living room TV", appVersion: "1", osVersion: "1", lang: "en" } });
  assert.equal(asked.status, 201, asked.body.error);
  return asked.body;
};
const fields = { name: "Living room", kind: "wall", workspaceId: wid, roomId: null, zone: "Europe/Berlin" };
async function paired(who: Person, extra: JsonMembers = {}, deviceId?: string) {
  const asked = await code(deviceId);
  const answer = await own(who, { action: "pair", code: asked.code, ...fields, ...extra });
  assert.equal(answer.status, 200, answer.body.error);
  const { token }: { token: string } = (await tv("pair/poll", { body: { pairId: asked.pairId, secret: asked.secret } })).body;
  const displayId: string = answer.body.paired;
  return { id: displayId, token };
}
const item = (pageId: string, extra: JsonMembers = {}) => ({ type: "page", config: { pageId }, seconds: null, slot: "", ...extra });
const greeting = { type: "welcome", config: { headline: "Hello family", guests: [], text: "" }, seconds: null, slot: "" };
const content = (displayId: string, items: JsonMembers[]) => ({ action: "content", id: displayId, items, schedule: { power: [], slots: [] }, rotateSeconds: 30 });
const save = (d: AdminDisplay, extra: JsonMembers = {}) => ({ action: "save", id: d.id, name: d.name, kind: d.kind, roomId: null, appearance: d.appearance, lang: d.lang, zone: d.zone, screenShare: d.screenShare, present: d.present, ...extra });
const titles = async (token: string) => {
  forgetDisplayRenders();
  return (await tv("state", { token })).body.playlist.items.map((i: { title: string }) => i.title);
};
beforeEach(async () => {
  await saveInstanceSettings({ displays: true, memberDisplays: true });
  await run("DELETE FROM displays");
});
after(() => forgetDisplayRenders());

test("a member pairs a display, fills it, sends it a message, renames and removes it", async () => {
  const d = await paired(ben);
  const mine = (await own(ben)).body;
  assert.deepEqual([mine.own, mine.pairing, mine.rooms, mine.workspaces.map((w: JsonMembers) => w.name)], [true, true, [], ["Office"]]);
  assert.equal(mine.displays[0].owner?.name, "Ben");
  assert.deepEqual((await own(ben, { action: "targets", workspaceId: wid, type: "page", query: "new" })).body.targets.map((x: JsonMembers) => x.title), ["News"]);
  assert.equal((await own(ben, content(d.id, [item(news), greeting]))).status, 200);
  assert.deepEqual(await titles(d.token), ["News", "Hello family"]);
  assert.equal((await own(ben, save(mine.displays[0], { name: "Kitchen", appearance: "light" }))).body.displays[0].name, "Kitchen");
  await own(ben, { action: "message", id: d.id, text: "Dinner", level: "info", minutes: 10 });
  const state = (await tv("state", { token: d.token })).body;
  assert.deepEqual([state.display, Object.keys(state.message).sort(), state.message.text], [{ id: d.id, name: "Kitchen", kind: "wall" }, ["id", "level", "text", "until"], "Dinner"]);
  for (const action of ["identify", "reload", "message.clear"]) assert.equal((await own(ben, { action, id: d.id })).status, 200, action);
  assert.equal((await own(ben, { action: "remove", id: d.id })).body.displays.length, 0);
  assert.equal((await tv("state", { token: d.token })).status, 401);
});

test("refused: nobody signed in, an API token, a demo account, a foreign origin, a guest, another workspace", async () => {
  const asked = await code();
  const pair = { action: "pair", code: asked.code, ...fields };
  assert.equal((await own({})).status, 401);
  assert.equal((await own({}, pair)).status, 401);
  assert.equal((await own(ben, undefined, { Authorization: "Bearer fp_something" })).status, 401, "a token's header decides alone");
  assert.equal((await own(ben, pair, { Origin: "https://evil.example" })).status, 403);
  await assert.rejects(memberDisplays({ ...ben, apiScope: "write" }), { status: 403 });
  await assert.rejects(memberDisplayAction({ ...ben, apiScope: "write" }, null, pair), { status: 403 });
  await assert.rejects(memberDisplays({ ...ben, demo: true }), { status: 403 });
  await assert.rejects(memberDisplayAction({ ...ben, demo: true }, null, pair), { status: 403 });
  // A guest neither pairs nor learns which device asks.
  assert.equal((await own(gus, pair)).status, 403);
  assert.equal((await own(gus, { action: "pair.check", code: asked.code })).status, 403);
  assert.equal((await own(gus)).body.pairing, false);
  // A guest here who is a member somewhere else pairs only there.
  const home = await createWorkspace(gus.id, "Home");
  assert.equal((await own(gus, pair)).status, 403);
  assert.deepEqual((await own(gus)).body.workspaces.map((w: JsonMembers) => w.name), ["Home"]);
  assert.equal((await own(ben, { ...pair, workspaceId: home })).status, 403);
  assert.equal((await own(gus, { ...pair, workspaceId: home })).status, 200);
  assert.deepEqual([await ownDisplays(ben), await ownDisplays({ ...ben, apiScope: "read" }), await ownDisplays({ ...ben, demo: true })], [true, false, false]);
});

test("no rooms, no doors, no room overview, no presenting", async () => {
  const asked = await code();
  const roomId = (await changeRooms(anna, { action: "create", room: { name: "Alster", capacity: 8, equipment: [], timeZone: "Europe/Berlin" } })).rooms[0].id;
  for (const extra of [{ kind: "room" }, { kind: "door" }, { roomId }]) assert.equal((await own(ben, { action: "pair", code: asked.code, ...fields, ...extra })).status, 403, JSON.stringify(extra));
  const d = await paired(ben);
  const shown = (await own(ben)).body.displays[0];
  for (const extra of [{ kind: "room" }, { kind: "door" }, { roomId }, { present: true }, { screenShare: true }]) assert.equal((await own(ben, save(shown, extra))).status, 403, JSON.stringify(extra));
  assert.equal((await own(ben, content(d.id, [{ type: "roomPlan", config: { roomIds: [roomId] }, seconds: null, slot: "" }]))).status, 403);
  // The administration puts it into a room: no longer the member's.
  await admin(anna, save(shown, { kind: "room", roomId }));
  assert.equal((await own(ben)).body.displays.length, 0);
  assert.equal((await own(ben, { action: "remove", id: d.id })).status, 404);
});

test("somebody else's display does not exist, whatever is asked for", async () => {
  const deviceId = randomUUID();
  const d = await paired(ben, {}, deviceId);
  await own(ben, content(d.id, [greeting]));
  const shown = (await own(ben)).body.displays[0];
  assert.equal((await own(cleo)).body.displays.length, 0);
  const foreign = [save(shown), content(d.id, []), { action: "message", id: d.id, text: "Hi", level: "urgent", minutes: 1 }, ...["message.clear", "identify", "reload", "remove"].map((action) => ({ action, id: d.id }))];
  for (const body of foreign) assert.equal((await own(cleo, body)).status, 404, body.action);
  // Nor by pairing: the same device in other hands is a new display.
  const again = await code(deviceId);
  assert.equal((await own(cleo, { action: "pair.check", code: again.code })).body.device.knownAs, null);
  assert.equal((await own(ben, { action: "pair.check", code: again.code })).body.device.knownAs, d.id);
  assert.equal((await own(cleo, { action: "pair", code: again.code, ...fields, displayId: d.id })).status, 404);
  assert.equal((await own(ben, { action: "pair", code: again.code, ...fields, displayId: d.id })).body.paired, d.id);
  // Administrators are members here too: not over this address.
  assert.equal((await own(anna, { action: "remove", id: d.id })).status, 404);
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) n FROM displays WHERE id=?", d.id))!.n, 1);
});

test("only content the person may read, and their own titles stay theirs", async () => {
  const d = await paired(ben);
  await run("UPDATE pages SET protected_at=? WHERE id=?", Date.now(), secret);
  assert.equal((await own(ben, content(d.id, [item(secret)]))).status, 409);
  await run("UPDATE pages SET protected_at=NULL WHERE id=?", secret);
  const hidden = await closedSpace("Board");
  await run("UPDATE pages SET space_id=? WHERE id=?", hidden.id, secret);
  assert.equal((await own(ben, content(d.id, [item(secret)]))).status, 404);
  assert.deepEqual((await own(ben, { action: "targets", workspaceId: wid, type: "page", query: "salar" })).body.targets, []);
  // The administration sees whose display it is, not a message or a title it may not read.
  const eve = await account("Eve", true);
  await own(ben, content(d.id, [greeting]));
  await own(ben, { action: "message", id: d.id, text: "Private words", level: "info", minutes: 10 });
  const seen = (await adminDisplays(eve)).displays[0];
  assert.deepEqual([seen.owner, seen.message, seen.items[0].title], [{ id: ben.id, name: "Ben" }, null, null]);
  await admin(eve, { action: "remove", id: d.id });
  assert.equal((await own(ben)).body.displays.length, 0);
});

test("switched off: nothing new, nothing changes, what runs keeps running and can go", async () => {
  const d = await paired(ben);
  await own(ben, content(d.id, [item(news)]));
  await saveInstanceSettings({ memberDisplays: false });
  const view = (await own(ben)).body;
  assert.deepEqual([view.enabled, view.pairing, view.displays.length], [true, false, 1]);
  const asked = await code();
  for (const body of [{ action: "pair.check", code: asked.code }, { action: "pair", code: asked.code, ...fields }, content(d.id, []), save(view.displays[0]), { action: "reload", id: d.id }]) assert.equal((await own(ben, body)).status, 403, body.action);
  assert.deepEqual(await titles(d.token), ["News"]);
  assert.deepEqual([await ownDisplays(ben), await ownDisplays(cleo)], [true, false]);
  assert.ok((await admin(anna, { action: "pair", code: asked.code, ...fields })).paired, "administrators pair as before");
  // Without displays at all the switch for members means nothing.
  await saveInstanceSettings({ displays: false, memberDisplays: true });
  assert.deepEqual([(await own(ben)).body.pairing, await ownDisplays(cleo)], [false, false]);
  assert.equal((await own(ben, content(d.id, []))).status, 403);
  assert.equal((await own(ben, { action: "remove", id: d.id })).status, 200);
});

test(`at most ${MAX_OWN_DISPLAYS} per person, and members leave room for the administration`, async () => {
  const add = async (n: number, by: string | null) => {
    for (let i = 0; i < n; i++) await run("INSERT INTO displays(id,workspace_id,name,created_by,created_at,paired_at,schedule) VALUES(?,?,?,?,0,0,'{}')", id(), wid, `TV ${i}`, by);
  };
  await add(MAX_OWN_DISPLAYS - 1, ben.id);
  const last = await paired(ben);
  const asked = await code();
  const refused = await own(ben, { action: "pair", code: asked.code, ...fields });
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /at most 10/);
  await tv("state", { token: last.token });
  await run("UPDATE displays SET token_hash=NULL WHERE id=?", last.id);
  assert.equal((await own(ben, { action: "pair", code: asked.code, ...fields, displayId: last.id })).status, 200, "an entry of one's own again is not one more");
  await add(MEMBERS_SHARE - MAX_OWN_DISPLAYS, null);
  const next = await code();
  assert.equal((await own(cleo, { action: "pair", code: next.code, ...fields })).status, 409);
  assert.ok((await admin(anna, { action: "pair", code: next.code, ...fields })).paired);
});

test("losing access: the display stops showing the person's content and words", async () => {
  const dora = await account("Dora");
  await join_(dora);
  const d = await paired(dora);
  const shows = async () => {
    const shown = await titles(d.token);
    return [shown.length, !!(await tv("state", { token: d.token })).body.message];
  };
  await own(dora, content(d.id, [item(news), greeting]));
  await own(dora, { action: "message", id: d.id, text: "Dinner", level: "info", minutes: 60 });
  assert.deepEqual(await shows(), [2, true]);
  // No longer allowed to read the page.
  const before = (await one<{ space_id: string }>("SELECT space_id FROM pages WHERE id=?", news))!.space_id;
  const hidden = await closedSpace("Closed");
  await run("UPDATE pages SET space_id=? WHERE id=?", hidden.id, news);
  assert.deepEqual(await titles(d.token), ["Hello family"]);
  await run("UPDATE pages SET space_id=? WHERE id=?", before, news);
  // Out of the workspace: nothing, nothing to change, but it can go.
  await run("DELETE FROM members WHERE workspace_id=? AND user_id=?", wid, dora.id);
  assert.deepEqual(await shows(), [0, false]);
  await createWorkspace(dora.id, "Dora's");
  const left = (await own(dora)).body.displays[0];
  assert.deepEqual([left.workspace?.name, left.workspace?.member], ["", false]);
  for (const body of [content(d.id, []), save(left), { action: "message", id: d.id, text: "x", level: "info", minutes: 1 }, { action: "identify", id: d.id }]) assert.equal((await own(dora, body)).status, 403, body.action);
  // Deactivated.
  await join_(dora);
  assert.deepEqual(await shows(), [2, true]);
  await run("UPDATE users SET disabled=1 WHERE id=?", dora.id);
  assert.deepEqual(await shows(), [0, false]);
  await run("UPDATE users SET disabled=0 WHERE id=?", dora.id);
  // Deleted: nobody's any more, the administration can remove it.
  await run("DELETE FROM workspaces WHERE id IN (SELECT workspace_id FROM members WHERE user_id=? AND workspace_id<>?)", dora.id, wid);
  await run("DELETE FROM users WHERE id=?", dora.id);
  assert.deepEqual(await shows(), [0, false]);
  assert.equal((await adminDisplays(anna)).displays[0].owner, null);
  await admin(anna, { action: "remove", id: d.id });
});

test("merged accounts: displays and their content go along", async () => {
  const old = await account("Old"),
    now = await account("New");
  await join_(old);
  await join_(now);
  const d = await paired(old);
  await own(old, content(d.id, [item(news)]));
  await mergeAccounts(anna, old.id, now.id);
  const [mine] = (await own(now)).body.displays;
  assert.deepEqual([mine.id, mine.owner?.name, mine.items[0].mine], [d.id, "New", true]);
  assert.deepEqual(await titles(d.token), ["News"]);
});

test("the administration's list names the owner; whoever pairs an entry again owns it", async () => {
  const d = await paired(ben);
  await own(ben, content(d.id, [greeting]));
  assert.equal((await adminDisplays(anna)).displays[0].owner?.name, "Ben");
  await run("UPDATE displays SET token_hash=NULL WHERE id=?", d.id);
  await admin(anna, { action: "pair", code: (await code()).code, ...fields, displayId: d.id });
  assert.equal((await adminDisplays(anna)).displays[0].owner?.name, "Anna");
  assert.equal((await own(ben)).body.displays.length, 0, "a screen of the office is not steered from home");
});

test("the QR code leads administrators to the instance, everybody else to their own displays, also after signing in", () => {
  const scanned = "#settings/displays/pair/K7QM2WPD";
  assert.equal(loginReturnPath(`/${scanned}`), `/${scanned}`);
  for (const bad of [`/${scanned}/x`, "/#settings/displays/pair/<x>"]) assert.equal(loginReturnPath(bad), "/");
  const parsed = parseSettingsHash(scanned);
  assert.equal(settingsHash(settingsRouteFor(parsed, true)!), "#settings/instance/displays/pair/K7QM2WPD");
  const theirs = settingsHash(settingsRouteFor(parsed, false)!);
  assert.equal(theirs, "#settings/devices/pair/K7QM2WPD");
  assert.deepEqual(settingsRouteFor(parseSettingsHash(theirs), false), { area: "settings", section: "devices", anchor: "pair", redirected: false, tail: "K7QM2WPD" });
  assert.equal(settingsHash(settingsRouteFor(parseSettingsHash("#settings/instance/displays"), false)!), "#settings/devices/displays");
  assert.equal(settingsRouteFor(parseSettingsHash("#settings/instance/users"), false)?.area, "admin", "any other section of the instance stays refused");
  // The search offers them only to whom they are open.
  const found = (sections: typeof SETTINGS_SECTIONS) => searchSettings(sections.filter((s) => s.area === "settings"), "fernseher", (text) => text.en).map((r) => r.anchor);
  assert.deepEqual(found(SETTINGS_SECTIONS), ["displays"]);
  assert.deepEqual(found(settingsWithoutDisplays(SETTINGS_SECTIONS)), []);
  // Nor does the page's description promise them (#1598).
  const devices = (sections: typeof SETTINGS_SECTIONS) => sections.find((s) => s.area === "settings" && s.id === "devices")!.description;
  assert.match(devices(SETTINGS_SECTIONS)!.de, /Displays/);
  assert.doesNotMatch(Object.values(devices(settingsWithoutDisplays(SETTINGS_SECTIONS))!).join(" "), /display/i);
});

test("pairing suggests the open workspace, or the one the device was in (#1599)", () => {
  const mine = [{ id: "own" }, { id: "team" }];
  assert.equal(pairingWorkspace(mine, "team"), "team");
  assert.equal(pairingWorkspace(mine, "team", "own"), "own", "a device that was here before keeps its place");
  assert.equal(pairingWorkspace(mine, "guest-only"), "own", "the open one can't have displays");
  assert.equal(pairingWorkspace([], "team"), "");
});

test("a member presents on their own display without an administrator opening it, nobody else does", async () => {
  await saveInstanceSettings({ displays: true, memberDisplays: true });
  const doc = await page("Talk");
  const ask = async (who: { cookie: string }, path: string, body?: JsonMembers) => {
    const method = body ? "POST" : "GET";
    const req = new Request(`${ORIGIN}/api/displays/${path}`, { method, headers: { "Accept-Language": "en", Origin: ORIGIN, Cookie: who.cookie }, ...(body && { body: JSON.stringify(body) }) });
    const res = await peopleRoute[method](req, { params: Promise.resolve({ path: path.split("?")[0].split("/") }) });
    return { status: res.status, body: await res.json() };
  };
  const offered = async (who: Identity) => (await bootstrap(who, wid)).instance.presentDisplays;
  await run("DELETE FROM displays");
  assert.equal(await offered(ben), undefined);
  const pairing = (await tv("pair", { body: { deviceId: randomUUID(), platform: "tvos", model: "Apple TV 4K", appVersion: "1.6.0", osVersion: "19.1", lang: "en" } })).body;
  const mine: string = (await own(ben, { action: "pair", code: pairing.code, name: "Living room", kind: "wall", workspaceId: wid, roomId: null, zone: "Europe/Berlin" })).body.paired;
  const { token } = (await tv("pair/poll", { body: { pairId: pairing.pairId, secret: pairing.secret } })).body;
  assert.equal((await tv("state", { token })).status, 200);
  assert.equal(await offered(ben), true);
  assert.deepEqual((await ask(ben, `present?page=${doc}`)).body.displays.map((d: JsonMembers) => d.id), [mine]);
  const started = await ask(ben, "present", { displayId: mine, pageId: doc });
  assert.equal(started.status, 200);
  assert.equal((await tv("state", { token })).body.present.title, "Talk");
  // Saving its settings does not end what runs on it.
  const shown = (await memberDisplays(ben)).displays.find((d) => d.id === mine)!;
  await memberDisplayAction(ben, null, { action: "save", id: mine, name: "Den", kind: "wall", roomId: null, appearance: shown.appearance, lang: shown.lang, zone: shown.zone, present: false });
  assert.equal((await tv("state", { token })).body.present.title, "Talk");
  // Not somebody else's, not even an administrator's to use.
  for (const other of [cleo, anna]) {
    assert.equal(await offered(other), undefined);
    assert.deepEqual((await ask(other, `present?page=${doc}`)).body.displays, []);
    assert.equal((await ask(other, "present", { displayId: mine, pageId: doc })).status, 404);
  }
  // Switched off for members: over, and not offered any more.
  await saveInstanceSettings({ memberDisplays: false });
  assert.equal(await offered(ben), undefined);
  assert.equal((await tv("state", { token })).body.present, null);
  await saveInstanceSettings({ memberDisplays: true });
});
