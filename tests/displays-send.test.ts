// Sending a running call to a display (#1518, docs/specs/displays.md §8):
// who may, which displays, the room's booking and who wins it, that nobody
// listens into a room from afar, and every way it ends. LiveKit is a
// stand-in (setMediaServerApi), as in tests/displays-calls.test.ts.
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import type { JsonMembers } from "../modules/shared/json-value";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-display-send-"));
process.env.APP_URL = "http://localhost:3000";
process.env.FLOWPLAN_SECURITY_LOG = "off";
process.env.LIVEKIT_URL = "wss://livekit.example.test";
process.env.LIVEKIT_API_KEY = `key-${randomBytes(6).toString("hex")}`;
process.env.LIVEKIT_API_SECRET = randomBytes(24).toString("hex");

const { TokenVerifier } = await import("livekit-server-sdk");
const { id, one, all, run } = await import("../modules/platform/db");
const { bootstrap, command } = await import("../modules/api/api");
const { cookieName, createSession } = await import("../modules/auth/auth");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { setWorkspaceModules } = await import("../modules/feature-modules/workspace-modules");
const { saveInstanceSettings } = await import("../modules/instance/instance-settings");
const { allow } = await import("../modules/platform/action-limits");
const { mergeAccounts } = await import("../modules/auth/account-merge");
const { roomAction } = await import("../modules/rooms");
const store = await import("../modules/calls/store");
const media = await import("../modules/calls/media");
const recording = await import("../modules/calls/recording");
const livekit = await import("../modules/calls/livekit");
const { extrasRound } = await import("../modules/calls/extras");
const { displayAdminAction } = await import("../modules/displays/admin");
const send = await import("../modules/displays/send");
const { JOIN_MS } = await import("../modules/displays/send-store");
const display = await import("../app/api/display/[...path]/handler");
const people = await import("../app/api/displays/[[...path]]/handler");
const laptop = await import("../app/api/share-screen/[action]/handler");

const asked: string[] = [];
livekit.setMediaServerApi({
  async setPublish(room, identity, speaker, role) {
    asked.push(`publish ${room} ${identity} ${speaker} ${role ?? ""}`.trim());
  },
  async remove(room, identity) {
    asked.push(`remove ${room} ${identity}`);
  },
  async mute() {},
  async muteAll() {},
  async startRecording() {
    return { egressId: `EG_${randomUUID()}` };
  },
  async stopRecording() {},
  async ping() {
    return { rooms: 1 };
  },
});

const ORIGIN = "http://localhost:3000";
const MIN = 60_000;
const answer = async (res: Response) => ({ status: res.status, body: JSON.parse((await res.text()) || "null") });
// As the display asks.
async function tv(token: string, path: string, body?: JsonMembers) {
  const req = new Request(`${ORIGIN}/api/display/${path}`, { method: body ? "POST" : "GET", headers: { Authorization: `Bearer ${token}`, "Accept-Language": "en" }, ...(body && { body: JSON.stringify(body) }) });
  return await answer(await (body ? display.POST : display.GET)(req, { params: Promise.resolve({ path: path.split("/") }) }));
}
async function grants(token: string) {
  const { video, sub, name } = await new TokenVerifier(process.env.LIVEKIT_API_KEY!, process.env.LIVEKIT_API_SECRET!).verify(token);
  assert.ok(video && sub);
  return { video, sub, name };
}

type Person = Identity & { cookie: string };
async function person(name: string, isAdmin = false): Promise<Person> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@example.test`);
  const { token } = await createSession(uid, [], undefined, {}, new Headers());
  return { id: uid, name, email: `${uid}@example.test`, groups: [], isAdmin, disabled: 0, created_at: "", cookie: `${cookieName}=${token}` };
}
// As the browser asks.
async function web(who: Partial<Person>, path: string, body?: JsonMembers, headers: Record<string, string> = {}) {
  // More sending here than anybody's minute has room for.
  allow(`display-send:${who.id}`, 1000, 0);
  const url = new URL(`${ORIGIN}/api/displays/${path}`);
  const req = new Request(url, { method: body ? "POST" : "GET", headers: { "Accept-Language": "en", Origin: ORIGIN, ...(!!who.cookie && { Cookie: who.cookie }), ...headers }, ...(body && { body: JSON.stringify(body) }) });
  return await answer(await (body ? people.POST : people.GET)(req, { params: Promise.resolve({ path: url.pathname.split("/").slice(3) }) }));
}

const anna = await person("Anna", true),
  mara = await person("Mara"),
  ben = await person("Ben"),
  gus = await person("Gus"),
  dora = await person("Dora");
const wid = await createWorkspace(mara.id, "Office");
const elsewhere = await createWorkspace(mara.id, "Elsewhere");
for (const who of [ben, gus]) await run("INSERT INTO members VALUES(?,?,?)", wid, who.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, anna.id, "viewer");
await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, gus.id);
const space = (await bootstrap(mara, wid)).spaces[0].id;
await setWorkspaceModules(mara, { workspaceId: wid, turnOn: ["calls", "scheduling"] });

async function newRoom(name: string, only: string | null = null) {
  const roomId = randomUUID();
  await run("INSERT INTO rooms(id,name,capacity,all_workspaces,created_at,updated_at) VALUES(?,?,?,?,?,?)", roomId, name, 8, only ? 0 : 1, Date.now(), Date.now());
  if (only) await run("INSERT INTO room_workspaces(room_id,workspace_id) VALUES(?,?)", roomId, only);
  return roomId;
}
type Tv = { id: string; token: string };
type Column = string | number | null;
type Columns = { [column: string]: Column };
async function newDisplay(set: Columns): Promise<Tv> {
  const displayId = randomUUID();
  const { hashDisplayToken, newDisplayToken } = await import("../modules/displays/tokens");
  const token = newDisplayToken();
  const row = { id: displayId, workspace_id: wid, room_id: null, name: "TV", kind: "wall", lang: "en", token_hash: hashDisplayToken(token), created_by: anna.id, created_at: Date.now(), paired_at: Date.now(), first_used_at: Date.now(), last_seen_at: Date.now(), ...set } satisfies Columns;
  await run(`INSERT INTO displays(${Object.keys(row).join(",")}) VALUES(${Object.keys(row).map(() => "?").join(",")})`, ...Object.values(row));
  return { id: displayId, token };
}
const roomTv = async (roomId: string, set: Columns = {}) => await newDisplay({ kind: "room", room_id: roomId, name: "Room TV", ...set });
const ownTv = async (who: Identity, set: Columns = {}) => await newDisplay({ created_by: who.id, name: "Living room", ...set });
async function page(title = "Plan") {
  return createdResult(await command(mara, { action: "page.create", workspaceId: wid, spaceId: space, title, kind: "document" })).id;
}
type At = { call: string; client: string };
async function joinCall(who: Identity, context: { kind: "page" | "meeting"; id: string }): Promise<At> {
  const client = id();
  return { call: (await store.joinCall(who, context, client)).call.id, client };
}
const calling = async (who: Identity = mara, pageId?: string) => await joinCall(who, { kind: "page", id: pageId ?? (await page()) });
const inCall = async (callId: string) => (await store.callViewOf(callId))?.people ?? [];
const targets = async (who: Person, at: At) => await web(who, `send?call=${at.call}&client=${at.client}`);
const slots = async (roomId: string) => (await all<{ state: string; start_ms: number; end_ms: number }>("SELECT state,start_ms,end_ms FROM room_slots WHERE room_id=? ORDER BY start_ms", roomId)).map((s) => ({ ...s, start_ms: Number(s.start_ms), end_ms: Number(s.end_ms) }));
async function hold(roomId: string, from: number, to: number) {
  const booking = randomUUID(),
    now = Date.now();
  await run("INSERT INTO room_bookings(id,room_id,workspace_id,organizer_id,created_at,updated_at) VALUES(?,?,?,?,?,?)", booking, roomId, wid, ben.id, now, now);
  await run("INSERT INTO room_slots(id,booking_id,room_id,occurrence_ms,planned_end,start_ms,end_ms) VALUES(?,?,?,?,?,?,?)", randomUUID(), booking, roomId, now + from * MIN, now + to * MIN, now + from * MIN, now + to * MIN);
}
const free = async (roomId: string) => assert.equal(await one("SELECT 1 FROM room_slots WHERE room_id=? AND state='booked' AND end_ms>?", roomId, Date.now()), undefined, "the room is free");
// A room, its display, a call Mara sent there, and the display in it.
async function sentRoom(name: string, enter = true) {
  const roomId = await newRoom(name);
  const screen = await roomTv(roomId);
  const at = await calling();
  const sent = await web(mara, "send", { ...at, display: screen.id });
  assert.equal(sent.status, 200, sent.body.error);
  if (enter) assert.equal((await tv(screen.token, "call/join", { callId: at.call })).status, 200);
  const sendId: string = sent.body.id;
  return { roomId, screen, at, id: sendId };
}
beforeEach(async () => {
  await saveInstanceSettings({ displays: true, memberDisplays: true });
  await run("DELETE FROM displays");
  asked.length = 0;
});

/* ---------- Who and where ---------- */

test("the list: free rooms with a room display that is on, and one's own displays", async () => {
  const names = ["Free", "Soon", "Later", "Taken", "Asleep", "Opted out", "Door", "Other workspace"];
  const ids: Record<string, string> = {};
  for (const name of names) ids[name] = await newRoom(name, name === "Other workspace" ? elsewhere : null);
  for (const name of names) await roomTv(ids[name], { name, ...(name === "Asleep" && { last_seen_at: Date.now() - 10 * MIN }), ...(name === "Opted out" && { receive_calls: 0 }), ...(name === "Door" && { kind: "door" }) });
  await hold(ids.Soon, 3, 30);
  await hold(ids.Later, 20, 50);
  await hold(ids.Taken, -5, 30);
  await ownTv(mara);
  await ownTv(ben, { name: "Ben's" });
  await ownTv(mara, { name: "In the other workspace", workspace_id: elsewhere });
  const at = await calling();
  const list: Awaited<ReturnType<typeof send.sendTargets>> = (await targets(mara, at)).body;
  assert.deepEqual(list.rooms.map((r) => r.name), ["Free", "Later"]);
  assert.equal(list.rooms[0].until, null);
  assert.ok(list.rooms[1].until! > Date.now() + 19 * MIN);
  assert.deepEqual(list.own.map((d) => d.name), ["Living room"]);
  assert.deepEqual(list.sent, []);
  assert.equal((await store.callViewOf(at.call))!.displays, true, "the call offers it");
  await saveInstanceSettings({ memberDisplays: false });
  assert.deepEqual((await targets(mara, at)).body.own, []);
});

test("refused: nobody signed in, a token, a demo, a stranger, a guest, somebody not in the call", async () => {
  const roomId = await newRoom("Refusals");
  const screen = await roomTv(roomId);
  const pageId = await page();
  const at = await calling(mara, pageId);
  const body = { ...at, display: screen.id };
  assert.equal((await web({}, "send", body)).status, 401);
  assert.equal((await web(mara, "send", body, { Authorization: "Bearer fp_something" })).status, 401);
  assert.equal((await web(mara, "send", body, { Origin: "https://evil.example" })).status, 403);
  await assert.rejects(send.sendCall({ ...mara, apiScope: "write" }, body), { status: 403 });
  await assert.rejects(send.sendCall({ ...mara, demo: true }, body), { status: 403 });
  // Dora is no member; Ben is one, but not in the call – also not with Mara's own ids.
  for (const who of [dora, ben]) {
    assert.equal((await web(who, "send", body)).status, 409, who.name);
    assert.equal((await targets(who, at)).status, 409, who.name);
  }
  // A guest of the workspace, in the call.
  await command(mara, { action: "grant.set", resourceId: pageId, userId: gus.id, role: "editor" });
  const guest = await joinCall(gus, { kind: "page", id: pageId });
  assert.equal((await targets(gus, guest)).status, 403);
  assert.equal((await web(gus, "send", { ...guest, display: screen.id })).status, 403);
  // An own display from before they became a guest.
  assert.equal((await web(gus, "send", { ...guest, display: (await ownTv(gus)).id })).status, 403);
  // Somebody who only listens brings no room that speaks.
  await run("UPDATE members SET role='viewer' WHERE workspace_id=? AND user_id=?", wid, ben.id);
  await setWorkspaceModules(mara, { workspaceId: wid, turnOff: ["comments"] });
  const listener = await joinCall(ben, { kind: "page", id: pageId });
  assert.deepEqual((await targets(ben, listener)).body.rooms, []);
  assert.equal((await web(ben, "send", { ...listener, display: screen.id })).status, 404);
  assert.equal((await web(ben, "send", { ...listener, display: (await ownTv(ben)).id })).status, 200, "their own TV only listens as well");
  await run("UPDATE members SET role='editor' WHERE workspace_id=? AND user_id=?", wid, ben.id);
  await setWorkspaceModules(mara, { workspaceId: wid, turnOn: ["comments"] });
  assert.deepEqual(await slots(roomId), [], "nothing was booked");
  assert.equal((await tv(screen.token, "state")).body.sent, null);
});

test("refused: displays that are off, opted out, asleep, at a door, somebody else's or elsewhere; a room in use", async () => {
  const at = await calling();
  const to = async (screen: Tv) => (await web(mara, "send", { ...at, display: screen.id })).status;
  const room = await newRoom("One");
  assert.equal(await to(await roomTv(room, { receive_calls: 0 })), 404, "opted out");
  assert.equal(await to(await roomTv(room, { kind: "door" })), 404, "a door");
  assert.equal(await to(await roomTv(room, { token_hash: null })), 404, "signed out");
  assert.equal(await to(await roomTv(room, { last_seen_at: Date.now() - 10 * MIN })), 409, "asleep");
  assert.equal(await to(await roomTv(await newRoom("Theirs", elsewhere), { workspace_id: elsewhere })), 404, "a room of another workspace");
  assert.equal(await to(await ownTv(ben)), 404, "somebody else's");
  assert.equal(await to(await ownTv(mara, { workspace_id: elsewhere })), 404, "one's own in another workspace");
  assert.equal((await web(mara, "send", { ...at, display: randomUUID() })).status, 404);
  const screen = await roomTv(room);
  await hold(room, -5, 30);
  const taken = await web(mara, "send", { ...at, display: screen.id });
  assert.deepEqual([taken.status, taken.body.error], [409, "The room has just been taken. Choose another one."]);
  await saveInstanceSettings({ displays: false });
  assert.equal(await to(screen), 404, "displays switched off");
  await saveInstanceSettings({ displays: true, memberDisplays: false });
  assert.equal(await to(await ownTv(mara)), 404, "own displays switched off");
});

test("refused: end-to-end encrypted, no media server, a full call, a page only unlocked in this session", async () => {
  const screen = await roomTv(await newRoom("Media"));
  const pageId = await page();
  const at = await calling(mara, pageId);
  const go = async () => await web(mara, "send", { ...at, display: screen.id });
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", space);
  assert.equal((await go()).status, 403);
  assert.equal((await targets(mara, at)).status, 403);
  assert.equal((await store.callViewOf(at.call))!.displays, false);
  await run("UPDATE spaces SET encrypted=0 WHERE id=?", space);
  await run("UPDATE calls SET media_route='mesh' WHERE id=?", at.call);
  const mesh = await go();
  assert.deepEqual([mesh.status, mesh.body.code], [409, "no_media_server"]);
  await run("UPDATE calls SET media_route='livekit' WHERE id=?", at.call);
  process.env.CALLS_MAX_PARTICIPANTS = "2";
  await joinCall(ben, { kind: "page", id: pageId });
  assert.equal((await go()).body.code, "full");
  delete process.env.CALLS_MAX_PARTICIPANTS;
  await run("UPDATE pages SET protected_at=? WHERE id=?", new Date().toISOString(), pageId);
  assert.equal((await go()).status, 403);
});

test("a display somebody uses without a booking is left alone: a laptop, a call that runs over", async () => {
  const roomId = await newRoom("In use");
  const screen = await roomTv(roomId, { screen_share: 1 });
  const at = await calling();
  const { code } = (await tv(screen.token, "state")).body.share;
  const post = async (action: string, body: JsonMembers) => await answer(await laptop.POST(new Request(`${ORIGIN}/api/share-screen/${action}`, { method: "POST", headers: { Origin: ORIGIN, "X-Forwarded-For": "198.51.100.7" }, body: JSON.stringify(body) }), { params: Promise.resolve({ action }) }));
  const { ticket } = (await post("open", { code })).body;
  await post("start", { ticket, name: "Ben" });
  assert.deepEqual((await targets(mara, at)).body.rooms, []);
  assert.equal((await web(mara, "send", { ...at, display: screen.id })).status, 409, "the laptop would come into the call unasked");
  await post("stop", { ticket });
  assert.equal((await web(mara, "send", { ...at, display: screen.id })).status, 200);
  // The first call ran out of its booking, but its people are still there.
  await tv(screen.token, "call/join", { callId: at.call });
  await run("UPDATE room_slots SET end_ms=? WHERE room_id=?", Date.now() - 1000, roomId);
  assert.equal((await web(ben, "send", { ...(await calling(ben)), display: screen.id })).status, 409);
});

/* ---------- The booking ---------- */

test("two at the same moment: one has the room, the other hears it", async () => {
  const roomId = await newRoom("Race");
  const screen = await roomTv(roomId);
  const [one_, two] = [await calling(mara), await calling(ben)];
  const both = await Promise.all([web(mara, "send", { ...one_, display: screen.id }), web(ben, "send", { ...two, display: screen.id })]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  assert.match(both.find((r) => r.status === 409)!.body.error, /just been taken/);
  assert.equal((await slots(roomId)).length, 1);
  // Against somebody at the display.
  const other = await newRoom("Race at the door");
  const second = await roomTv(other);
  const [sent, booked] = await Promise.all([
    web(mara, "send", { ...one_, display: second.id }).then((r) => r.status),
    roomAction(other, "book", { minutes: 30 }, { displayId: second.id, displayName: "TV" }, Date.now()).then(() => 200, (e: { status: number }) => e.status),
  ]);
  assert.deepEqual([sent, booked].sort(), [200, 409]);
  assert.equal((await slots(other)).length, 1);
});

test("the room is held until the meeting's end, at most until the next booking, and on while the call goes on", async () => {
  const roomId = await newRoom("Times");
  const screen = await roomTv(roomId);
  const start = new Date(Date.now() - 10 * MIN).toISOString().slice(0, 16);
  const { id: meeting } = createdResult(await command(mara, { action: "scheduling.create", workspaceId: wid, spaceId: space, title: "Sprint", start, timeZone: "UTC", duration: 45, members: [ben.id] }));
  const at = await joinCall(mara, { kind: "meeting", id: meeting });
  const { id: first } = (await web(mara, "send", { ...at, display: screen.id })).body;
  const [slot] = await slots(roomId);
  assert.equal(slot.end_ms, Date.parse(`${start}Z`) + 45 * MIN);
  assert.equal((await web(mara, `send/${first}/end`, at)).status, 200);
  await free(roomId);

  await hold(roomId, 12, 40);
  await web(mara, "send", { ...at, display: screen.id });
  const [next, held] = [(await slots(roomId)).find((s) => s.start_ms > Date.now())!, (await slots(roomId)).find((s) => s.state === "booked" && s.start_ms <= Date.now())!];
  assert.equal(held.end_ms, next.start_ms);
  // The next one begins: the room is theirs, the display is out.
  await tv(screen.token, "call/join", { callId: at.call });
  await run("UPDATE room_slots SET start_ms=start_ms-?,end_ms=end_ms-? WHERE room_id=?", 13 * MIN, 13 * MIN, roomId);
  await store.keepalive(mara, at.call, at.client);
  assert.deepEqual((await inCall(at.call)).map((p) => p.name), ["Mara"]);

  // Without anybody after it, the time goes on with the call.
  const open = await sentRoom("Goes on");
  const [before] = await slots(open.roomId);
  assert.ok(before.end_ms > Date.now() + 55 * MIN);
  await run("UPDATE room_slots SET end_ms=? WHERE room_id=?", Date.now() + 2 * MIN, open.roomId);
  await tv(open.screen.token, "call/alive", { callId: open.at.call });
  assert.ok((await slots(open.roomId))[0].end_ms > Date.now() + 16 * MIN);
  await run("UPDATE room_slots SET end_ms=? WHERE room_id=?", Date.now() + 2 * MIN, open.roomId);
  await hold(open.roomId, 6, 30);
  await store.keepalive(mara, open.at.call, open.at.client);
  const after = await slots(open.roomId);
  assert.equal(after[0].end_ms, after[1].start_ms, "up to the next booking");
});

/* ---------- The display ---------- */

test("the display is told, joins by itself and says who sent it; an app that does not know it sees a busy room", async () => {
  const s = await sentRoom("Alster", false);
  const { sent, room, call } = (await tv(s.screen.token, "state")).body;
  assert.deepEqual(sent, { id: s.id, callId: s.at.call, title: "Meeting", by: "Mara", listens: false });
  assert.deepEqual([call, room.status, room.current.private, room.current.join, room.current.title], [null, "busy", true, null, undefined]);
  const joined = (await tv(s.screen.token, "call/join", { callId: s.at.call })).body;
  assert.deepEqual([joined.me, joined.sent, joined.publish], [s.roomId, { by: "Mara", speak: true }, { microphone: false, camera: false, screen: false }]);
  const entry = (await inCall(s.at.call)).find((p) => p.id === s.roomId)!;
  assert.deepEqual([entry.kind, entry.name, entry.speaker, entry.sent], ["room", "Alster", false, { id: s.id, by: mara.id }]);
  assert.equal((await tv(s.screen.token, "state")).body.call.callId, s.at.call);
  assert.deepEqual((await targets(mara, s.at)).body.sent.map((x: JsonMembers) => [x.name, x.own, x.by, x.joined, x.mayEnd]), [["Alster", false, "Mara", true, true]]);
  // Another display cannot use what was sent to this one.
  const other = await roomTv(await newRoom("Not asked"));
  assert.equal((await tv(other.token, "call/join", { callId: s.at.call })).body.code, "not_allowed");
});

test("nobody listens into the room from afar: the server lets it send only after a press at the display", async () => {
  const s = await sentRoom("Quiet");
  const { call: callId, client } = s.at;
  const token = async () => (await grants((await tv(s.screen.token, "call/token", { callId })).body.media.token)).video;
  assert.deepEqual([(await token()).canPublish, (await token()).canPublishSources, (await token()).canSubscribe], [false, [], true]);
  assert.equal((await tv(s.screen.token, "call/media", { callId, mic: true, cam: false })).status, 403);
  // Nothing in the call changes that: keepalives, or a moderator letting it speak.
  await store.keepalive(mara, callId, client);
  await tv(s.screen.token, "call/alive", { callId });
  await assert.rejects(store.allowSpeaking(mara, callId, client, s.roomId, true), /nicht mehr im Anruf/);
  assert.equal((await token()).canPublish, false);
  assert.ok(!asked.some((a) => a.startsWith("publish")), asked.join());

  const spoken = await tv(s.screen.token, "call/speak", { callId });
  assert.deepEqual(spoken.body.publish, { microphone: true, camera: true, screen: false });
  assert.deepEqual((await grants(spoken.body.media.token)).video.canPublishSources, ["microphone", "camera"]);
  assert.ok(asked.includes(`publish ${callId} ${s.roomId} true room`));
  assert.equal((await tv(s.screen.token, "call/media", { callId, mic: true, cam: false })).status, 200);
  assert.equal((await inCall(callId)).find((p) => p.id === s.roomId)!.media.mic, true);
  // In anew, for instance after a restart: closed again.
  const again = (await tv(s.screen.token, "call/join", { callId })).body;
  assert.equal(again.publish.microphone, false);
  assert.equal((await grants(again.media.token)).video.canPublish, false);
  assert.equal((await inCall(callId)).find((p) => p.id === s.roomId)!.media.mic, false);
  await media.setWebinar(mara, callId, client, true);
  assert.equal((await tv(s.screen.token, "call/speak", { callId })).status, 403, "a webinar: it listens");
});

test("one's own display watches and listens, and can never send", async () => {
  const screen = await ownTv(mara);
  const pageId = await page("Quarterly plan");
  const at = await calling(mara, pageId);
  await web(mara, "send", { ...at, display: screen.id });
  assert.deepEqual((await tv(screen.token, "state")).body.sent, { id: (await targets(mara, at)).body.sent[0].id, callId: at.call, title: "Quarterly plan", by: "Mara", listens: true });
  const joined = await tv(screen.token, "call/join", { callId: at.call });
  assert.deepEqual([joined.status, joined.body.me, joined.body.sent.speak, joined.body.publish.microphone], [200, screen.id, false, false]);
  const g = await grants(joined.body.media.token);
  assert.deepEqual([g.sub, g.name, g.video.canPublish, g.video.canSubscribe], [screen.id, "Mara · Living room", false, true]);
  assert.equal((await tv(screen.token, "call/speak", { callId: at.call })).status, 403);
  assert.equal((await tv(screen.token, "call/media", { callId: at.call, mic: true, cam: false })).status, 403);
  await store.keepalive(mara, at.call, at.client);
  const entry = (await inCall(at.call)).find((p) => p.id === screen.id)!;
  assert.deepEqual([entry.kind, entry.speaker], ["display", false]);
  assert.deepEqual(await recording.onMediaEvent({ event: "participant_joined", room: at.call, identity: screen.id, egress: null, createdAt: 0 }), { handled: false });
  // Sent into another call: it changes over.
  const next = await calling(mara);
  assert.equal((await web(mara, "send", { ...next, display: screen.id })).status, 200);
  assert.deepEqual((await inCall(at.call)).map((p) => p.name), ["Mara"]);
  assert.equal((await tv(screen.token, "state")).body.sent.callId, next.call);
  // Its moderator takes it out as anybody else, also for good: it may be sent again.
  await tv(screen.token, "call/join", { callId: next.call });
  await media.removeParticipant(mara, next.call, next.client, screen.id);
  assert.equal((await tv(screen.token, "state")).body.sent, null);
  assert.ok(!(await inCall(next.call)).some((p) => p.id === screen.id));
  assert.equal((await web(mara, "send", { ...next, display: screen.id })).status, 200);
});

test("a recording needs the room's consent; one's own display asks nobody", async () => {
  const s = await sentRoom("Consent", false);
  const record = async (at: At) => await run("INSERT INTO call_recordings(id,call_id,workspace_id,context_kind,context_id,title,kind,transcript,status,requested_by,requested_at) VALUES(?,?,?,?,?,?,?,0,?,?,?)", randomUUID(), at.call, wid, "page", id(), "", "av", "recording", mara.id, Date.now());
  await record(s.at);
  assert.equal((await tv(s.screen.token, "call/join", { callId: s.at.call })).status, 428);
  assert.ok((await tv(s.screen.token, "state")).body.sent, "the question waits");
  const agreed = await tv(s.screen.token, "call/join", { callId: s.at.call, consent: true });
  assert.deepEqual([agreed.status, agreed.body.recording.status], [200, "recording"]);
  // Declined: over, the room free.
  const no = await sentRoom("Declined", false);
  await record(no.at);
  await tv(no.screen.token, "call/join", { callId: no.at.call });
  await tv(no.screen.token, "call/leave", { callId: no.at.call });
  assert.equal((await tv(no.screen.token, "state")).body.sent, null);
  await free(no.roomId);
  const screen = await ownTv(mara);
  const at = await calling();
  await record(at);
  await web(mara, "send", { ...at, display: screen.id });
  assert.equal((await tv(screen.token, "call/join", { callId: at.call })).status, 200);
});

/* ---------- The end ---------- */

test("the sender and the moderators take it out, nobody else; the room is free at once and may be sent to again", async () => {
  const pageId = await page();
  const roomId = await newRoom("Back");
  const screen = await roomTv(roomId);
  const mine = await calling(mara, pageId);
  const theirs = await joinCall(ben, { kind: "page", id: pageId });
  await run("UPDATE call_members SET moderator=0 WHERE call_id=? AND user_id=?", mine.call, ben.id);
  const go = async (who: Person, at: At) => {
    const sent = await web(who, "send", { ...at, display: screen.id });
    assert.equal(sent.status, 200, sent.body.error);
    assert.equal((await tv(screen.token, "call/join", { callId: at.call })).status, 200);
    const sendId: string = sent.body.id;
    return sendId;
  };
  const out = async () => {
    await free(roomId);
    assert.ok(!(await inCall(mine.call)).some((p) => p.id === roomId));
    assert.equal((await tv(screen.token, "call/alive", { callId: mine.call })).status, 410);
    assert.equal((await tv(screen.token, "state")).body.sent, null);
  };
  const first = await go(mara, mine);
  assert.equal((await web(ben, `send/${first}/end`, theirs)).status, 403, "neither sender nor moderator");
  assert.equal((await web(gus, `send/${first}/end`, theirs)).status, 409);
  await web(mara, `send/${first}/end`, mine);
  await out();
  // Ben sends, not a moderator: he may end his own, and so may Mara.
  await web(ben, `send/${await go(ben, theirs)}/end`, theirs);
  await out();
  await go(ben, theirs);
  await media.removeParticipant(mara, mine.call, mine.client, roomId);
  await out();
  // At the display itself.
  await go(ben, theirs);
  await tv(screen.token, "call/leave", { callId: mine.call });
  await out();
  assert.equal((await web(mara, `send/${first}/end`, mine)).status, 200, "over already");
});

test("it ends by itself: access lost, removed, opted out, switched off, given back, silent, the call over", async () => {
  type Sent = Awaited<ReturnType<typeof sentRoom>>;
  const save = (s: Sent, extra: JsonMembers) => displayAdminAction(anna, null, { action: "save", id: s.screen.id, name: "TV", kind: "room", roomId: s.roomId, appearance: "dark", lang: null, zone: "UTC", ...extra });
  const cases: [string, (s: Sent) => Promise<void>][] = [
    ["the sender's account is disabled", async () => {
      await run("UPDATE users SET disabled=1 WHERE id=?", mara.id);
    }],
    ["the sender leaves the workspace", async () => {
      await run("DELETE FROM members WHERE workspace_id=? AND user_id=?", wid, mara.id);
    }],
    ["the sender becomes a guest", async () => {
      await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, mara.id);
    }],
    ["a moderator removed the sender", async (s) => {
      await run("UPDATE calls SET removed=? WHERE id=?", JSON.stringify([mara.id]), s.at.call);
    }],
    ["opted out", async (s) => {
      await save(s, { receiveCalls: false });
    }],
    ["made a door", async (s) => {
      await save(s, { kind: "door" });
    }],
    ["another room", async (s) => {
      await save(s, { roomId: null });
    }],
    ["removed", async (s) => {
      await displayAdminAction(anna, null, { action: "remove", id: s.screen.id });
    }],
    ["displays off", async () => {
      await saveInstanceSettings({ displays: false });
    }],
    ["the room closed to the workspace", async (s) => {
      await run("UPDATE rooms SET all_workspaces=0 WHERE id=?", s.roomId);
    }],
    ["ended at the display", async (s) => {
      await roomAction(s.roomId, "end", { booking: (await tv(s.screen.token, "state")).body.room.current.id }, { displayId: s.screen.id, displayName: "TV" }, Date.now());
    }],
    ["silent", async (s) => {
      await run("UPDATE call_rooms SET seen_at=? WHERE call_id=?", Date.now() - store.STALE_MS - 1000, s.at.call);
    }],
  ];
  for (const [name, change] of cases) {
    const s = await sentRoom(name);
    const other = await joinCall(ben, { kind: "page", id: (await one<{ context_id: string }>("SELECT context_id FROM calls WHERE id=?", s.at.call))!.context_id });
    await change(s);
    await store.keepalive(ben, other.call, other.client);
    assert.ok(!(await inCall(s.at.call)).some((p) => p.kind === "room"), name);
    assert.ok(asked.includes(`remove ${s.at.call} ${s.roomId}`), name);
    assert.equal(await one("SELECT 1 FROM display_sends WHERE id=?", s.id), undefined, name);
    await free(s.roomId);
    await saveInstanceSettings({ displays: true });
    await run("UPDATE users SET disabled=0 WHERE id=?", mara.id);
    await run("DELETE FROM workspace_guests WHERE user_id=?", mara.id);
    await run("INSERT INTO members VALUES(?,?,?) ON CONFLICT DO NOTHING", wid, mara.id, "owner");
  }
  const s = await sentRoom("The call ends");
  await store.leaveCall(mara, s.at.call, s.at.client);
  await free(s.roomId);
  assert.equal((await tv(s.screen.token, "state")).body.sent, null);
});

test("a display that never comes, and a call whose people are all gone, free the room", async () => {
  const s = await sentRoom("Old app", false);
  await store.keepalive(mara, s.at.call, s.at.client);
  assert.ok(await one("SELECT 1 FROM display_sends WHERE id=?", s.id), "it has its three minutes");
  await run("UPDATE display_sends SET created_at=? WHERE id=?", Date.now() - JOIN_MS - 1000, s.id);
  await store.keepalive(mara, s.at.call, s.at.client);
  assert.equal(await one("SELECT 1 FROM display_sends WHERE id=?", s.id), undefined);
  await free(s.roomId);
  const gone = await sentRoom("Everybody's tab closed");
  await run("UPDATE call_members SET seen_at=? WHERE call_id=?", Date.now() - store.STALE_MS - 1000, gone.at.call);
  await extrasRound(Date.now());
  await free(gone.roomId);
  const lost = await sentRoom("The call vanished");
  await run("DELETE FROM calls WHERE id=?", lost.at.call);
  await extrasRound(Date.now());
  await free(lost.roomId);
});

test("merged accounts: what was sent goes on as the target's", async () => {
  const twin = await person("Twin");
  await run("INSERT INTO members VALUES(?,?,?)", wid, twin.id, "editor");
  const screen = await roomTv(await newRoom("Merged"));
  const at = await calling(twin);
  await web(twin, "send", { ...at, display: screen.id });
  await mergeAccounts(anna, twin.id, ben.id);
  assert.equal((await one<{ sent_by: string }>("SELECT sent_by FROM display_sends WHERE display_id=?", screen.id))?.sent_by, ben.id);
});
