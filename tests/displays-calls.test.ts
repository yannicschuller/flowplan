// A room in a call and a laptop's screen on its display (#1475, #1477,
// docs/specs/displays.md §8): who gets in and who does not, what the tokens
// allow, consent to recordings, how both leave. LiveKit is a stand-in
// (setMediaServerApi), as in tests/calls-media.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-display-calls-"));
process.env.APP_URL = "http://localhost:3000";
process.env.FLOWPLAN_SECURITY_LOG = "off";
const mediaServerOn = () => {
  process.env.LIVEKIT_URL = "wss://livekit.example.test";
  process.env.LIVEKIT_API_KEY = `key-${randomBytes(6).toString("hex")}`;
  process.env.LIVEKIT_API_SECRET = randomBytes(24).toString("hex");
  process.env.LIVEKIT_EGRESS = "on";
  process.env.LIVEKIT_EGRESS_DIR = process.env.FLOWPLAN_DATA_DIR;
};
mediaServerOn();

const { TokenVerifier } = await import("livekit-server-sdk");
const { id, one, all, run } = await import("../lib/db");
const { command, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { setWorkspaceModules } = await import("../lib/workspace-modules");
const { saveInstanceSettings } = await import("../lib/instance-settings");
const store = await import("../lib/calls/store");
const loaded = Date.now();
const media = await import("../lib/calls/media");
const recording = await import("../lib/calls/recording");
const livekit = await import("../lib/calls/livekit");
const { deliver } = await import("../lib/calls/hub");
const { displayAdminAction } = await import("../lib/displays/admin");
const { sweepShares } = await import("../lib/displays/share");
const display = await import("../app/api/display/[...path]/handler");
const laptop = await import("../app/api/share-screen/[action]/handler");

const asked: string[] = [];
livekit.setMediaServerApi({
  async setPublish(room, identity, speaker, role) {
    asked.push(`publish ${room} ${identity} ${speaker} ${role ?? ""}`.trim());
  },
  async remove(room, identity) {
    asked.push(`remove ${room} ${identity}`);
  },
  async mute(room, identity) {
    asked.push(`mute-one ${room} ${identity}`);
  },
  async muteAll(room) {
    asked.push(`mute ${room}`);
  },
  async startRecording() {
    return { egressId: `EG_${randomUUID()}` };
  },
  async stopRecording() {},
  async ping() {
    return { rooms: 1 };
  },
});

const ORIGIN = "http://localhost:3000";
type Answer = { status: number; body: Record<string, any>; headers: Headers };
async function answer(res: Response): Promise<Answer> {
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
}
async function api(token: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const req = new Request(`${ORIGIN}/api/display/${path}`, { method: body === undefined ? "GET" : "POST", headers: { Authorization: `Bearer ${token}`, "Accept-Language": "en", ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return await answer(await (body === undefined ? display.GET : display.POST)(req, { params: Promise.resolve({ path: path.split("/") }) }));
}
let address = 1;
async function page(action: string, body: unknown, c: { ip?: string; origin?: string | null } = {}) {
  const headers: Record<string, string> = { "Accept-Language": "en", "X-Forwarded-For": c.ip ?? `198.51.100.${address++ % 250}` };
  if (c.origin !== null) headers.Origin = c.origin ?? ORIGIN;
  return await answer(await laptop.POST(new Request(`${ORIGIN}/api/share-screen/${action}`, { method: "POST", headers, body: JSON.stringify(body) }), { params: Promise.resolve({ action }) }));
}
const grants = async (token: string) => (await new TokenVerifier(process.env.LIVEKIT_API_KEY!, process.env.LIVEKIT_API_SECRET!).verify(token)) as { video: Record<string, any>; sub: string; name: string; metadata?: string };

async function person(name: string, isAdmin = false): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@example.test`);
  return { id: uid, name, email: `${uid}@example.test`, groups: [], isAdmin, disabled: 0, created_at: "" };
}
const MIN = 60_000;
const anna = await person("Anna", true),
  mara = await person("Mara"),
  ben = await person("Ben");
const wid = await createWorkspace(mara.id, "Office");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, anna.id, "viewer");
const space = (await bootstrap(mara, wid)).spaces[0].id;
await setWorkspaceModules(mara, { workspaceId: wid, turnOn: ["calls", "scheduling"] });
await saveInstanceSettings({ displays: true });

async function newRoom(name: string) {
  const roomId = randomUUID();
  await run("INSERT INTO rooms(id,name,capacity,created_at,updated_at) VALUES(?,?,?,?,?)", roomId, name, 8, Date.now(), Date.now());
  return roomId;
}
// A paired display in a room (kind "room"), seen just now.
async function newDisplay(roomId: string | null, extra: Record<string, unknown> = {}) {
  const pairing = await answer(
    await display.POST(new Request(`${ORIGIN}/api/display/pair`, { method: "POST", headers: { "X-Forwarded-For": `203.0.113.${address++ % 250}` }, body: JSON.stringify({ deviceId: randomUUID(), platform: "tvos", lang: "en" }) }), { params: Promise.resolve({ path: ["pair"] }) }),
  );
  const { paired } = (await displayAdminAction(anna, null, { action: "pair", code: pairing.body.code, name: "TV", kind: "room", workspaceId: wid, roomId, zone: "UTC" })) as { paired: string };
  const polled = await answer(await display.POST(new Request(`${ORIGIN}/api/display/pair/poll`, { method: "POST", body: JSON.stringify({ pairId: pairing.body.pairId, secret: pairing.body.secret }) }), { params: Promise.resolve({ path: ["pair", "poll"] }) }));
  await run("UPDATE displays SET screen_share=? WHERE id=?", extra.screenShare === false ? 0 : 1, paired);
  const token = polled.body.token as string;
  assert.equal((await api(token, "state")).status, 200);
  return { id: paired, token };
}
// A meeting that has the room from `from` to `to` (minutes from now).
async function booked(roomId: string, from = -5, to = 25, title = "Sprint planning", show = 0) {
  const start = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 16);
  const { id: meeting } = (await command(mara, { action: "scheduling.create", workspaceId: wid, spaceId: space, title, start, timeZone: "UTC", duration: 30, members: [ben.id] })) as { id: string };
  const booking = randomUUID(),
    slot = randomUUID(),
    now = Date.now();
  await run("INSERT INTO room_bookings(id,room_id,workspace_id,meeting_id,organizer_id,show_details,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)", booking, roomId, wid, meeting, mara.id, show, now, now);
  await run("INSERT INTO room_slots(id,booking_id,room_id,occurrence_ms,planned_end,start_ms,end_ms) VALUES(?,?,?,?,?,?,?)", slot, booking, roomId, now + from * MIN, now + to * MIN, now + from * MIN, now + to * MIN);
  return { meeting, slot };
}
async function started(meeting: string, who = mara) {
  const client = id();
  const joined = await store.joinCall(who, { kind: "meeting", id: meeting }, client);
  return { callId: joined.call.id, client };
}
const people = async (callId: string) => (await store.callViewOf(callId))?.people ?? [];
// One room, its display, a meeting running in it.
async function setting(name: string, extra: { show?: number } = {}) {
  const roomId = await newRoom(name);
  const tv = await newDisplay(roomId);
  const { meeting, slot } = await booked(roomId, -5, 25, "Sprint planning", extra.show ?? 0);
  return { roomId, tv, meeting, slot };
}

/* ---------- A room joins ---------- */

test("refused: no room, not its booking, not begun, over, no call, an encrypted space, removed from it, no media server", async () => {
  const roomId = await newRoom("Refusals"),
    other = await newRoom("Elsewhere");
  const tv = await newDisplay(roomId);
  const alone = await newDisplay(null);
  const join = async (body: object, token = tv.token) => {
    const r = await api(token, "call/join", body);
    assert.equal(r.body.media, undefined);
    return [r.status, r.body.code];
  };
  assert.deepEqual(await join({ booking: randomUUID() }, alone.token), [403, "not_allowed"]);
  assert.deepEqual(await join({}), [400, "invalid"]);
  assert.deepEqual(await join({ booking: randomUUID() }), [403, "not_allowed"]);
  const theirs = await booked(other);
  await started(theirs.meeting);
  assert.deepEqual(await join({ booking: theirs.slot }), [403, "not_allowed"], "another room's meeting");
  assert.deepEqual(await join({ callId: (await one<{ id: string }>("SELECT id FROM calls WHERE context_id=?", theirs.meeting))!.id }), [403, "not_allowed"], "a call's id is no way in");
  const later = await booked(roomId, 30, 60);
  await started(later.meeting);
  assert.deepEqual(await join({ booking: later.slot }), [409, "not_started"], "the next booking");
  const past = await booked(roomId, -60, -30);
  await started(past.meeting);
  assert.deepEqual(await join({ booking: past.slot }), [403, "not_allowed"], "over");
  await run("DELETE FROM room_slots WHERE id IN (?,?)", later.slot, past.slot);

  const now = await booked(roomId);
  assert.deepEqual(await join({ booking: now.slot }), [409, "not_started"], "nobody has started the call");
  const { callId } = await started(now.meeting);
  await run("UPDATE calls SET removed=? WHERE id=?", JSON.stringify([roomId]), callId);
  assert.deepEqual(await join({ booking: now.slot }), [403, "not_allowed"], "a moderator removed the room");
  await run("UPDATE calls SET removed=NULL WHERE id=?", callId);
  await run("UPDATE calls SET media_route='mesh' WHERE id=?", callId);
  assert.deepEqual(await join({ booking: now.slot }), [409, "no_media_server"]);
  await run("UPDATE calls SET media_route='livekit' WHERE id=?", callId);
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", space);
  assert.deepEqual(await join({ booking: now.slot }), [403, "not_allowed"], "end-to-end encrypted");
  await run("UPDATE spaces SET encrypted=0 WHERE id=?", space);
  process.env.CALLS_MAX_PARTICIPANTS = "2";
  await started(now.meeting, ben);
  assert.deepEqual(await join({ booking: now.slot }), [409, "full"]);
  delete process.env.CALLS_MAX_PARTICIPANTS;
  assert.deepEqual(await people(callId).then((p) => p.map((x) => x.name)), ["Mara", "Ben"], "nobody got in");
  assert.equal((await api(tv.token, "call/join", { booking: now.slot })).status, 200);
});

test("the room in the call: its own token, a mark for everybody, nobody's name", async () => {
  const s = await setting("Alster");
  const { callId } = await started(s.meeting);
  const joined = await api(s.tv.token, "call/join", { booking: s.slot });
  assert.equal(joined.status, 200, JSON.stringify(joined.body));
  assert.deepEqual([joined.body.callId, joined.body.me, joined.body.title, joined.body.captions, joined.body.recording], [callId, s.roomId, "Meeting", false, null], "a private booking keeps its title");
  assert.deepEqual(joined.body.publish, { microphone: true, camera: true, screen: false });
  assert.equal(joined.body.media.url, "wss://livekit.example.test");
  assert.ok(joined.body.media.expiresAt - Date.now() <= 300_000);
  const g = await grants(joined.body.media.token);
  assert.deepEqual([g.sub, g.name, JSON.parse(g.metadata!)], [s.roomId, "Alster", { person: s.roomId, device: s.roomId, room: true }]);
  assert.deepEqual([g.video.room, g.video.canPublishSources, g.video.canPublishData, g.video.roomAdmin, g.video.canSubscribe], [callId, ["microphone", "camera"], false, false, true]);

  const room = (await people(callId)).find((p) => p.id === s.roomId)!;
  assert.deepEqual([room.name, room.kind, room.guest, room.moderator, room.speaker, room.media.mic], ["Alster", "room", true, false, true, false]);
  assert.equal((await store.callOf(callId))!.members, 1, "no account");
  assert.ok(!JSON.stringify(room).includes(anna.id), "nothing of who paired it");
  await api(s.tv.token, "call/media", { callId, mic: true, cam: true, screen: true });
  assert.deepEqual((await people(callId)).find((p) => p.id === s.roomId)!.media, { mic: true, cam: true, screen: false });
  const attended = await one<{ guest: number; name: string }>("SELECT guest,name FROM call_attendance WHERE person_id=?", s.roomId);
  assert.deepEqual({ ...attended }, { guest: 2, name: "Alster" });

  const state = (await api(s.tv.token, "state")).body;
  assert.deepEqual([state.call.callId, state.call.title, state.features.calls], [callId, "Meeting", true]);
  // LiveKit reports it: it stays; somebody else's identity does not.
  const joinedEvent = (identity: string) => recording.onMediaEvent({ event: "participant_joined", room: callId, identity, egress: null, createdAt: 0 });
  assert.deepEqual(await joinedEvent(s.roomId), { handled: false });
  assert.deepEqual(await joinedEvent(`${s.roomId}:${randomUUID()}`), { handled: true, removed: true });

  assert.deepEqual((await api(s.tv.token, "call/token", { callId })).body.media.url, "wss://livekit.example.test");
  assert.deepEqual((await api(s.tv.token, "call/alive", { callId })).body, { ok: true });
  assert.deepEqual((await api(s.tv.token, "call/leave", { callId })).body, { ok: true });
  assert.ok(asked.includes(`remove ${callId} ${s.roomId}`));
  assert.equal((await people(callId)).some((p) => p.id === s.roomId), false);
  assert.equal((await api(s.tv.token, "state")).body.call, null);
  assert.deepEqual([(await api(s.tv.token, "call/token", { callId })).status, (await api(s.tv.token, "call/alive", { callId })).body.code], [410, "ended"]);
});

test("a shown title, and joining counts as the check-in", async () => {
  const s = await setting("Elbe", { show: 1 });
  await run("UPDATE room_slots SET checkin_until=? WHERE id=?", Date.now() + 5 * MIN, s.slot);
  await started(s.meeting);
  assert.equal((await api(s.tv.token, "call/join", { booking: s.slot })).body.title, "Sprint planning");
  assert.ok((await one<{ checkin_at: number | null }>("SELECT checkin_at FROM room_slots WHERE id=?", s.slot))!.checkin_at);
});

test("moderators mute and remove the room; removed, it does not come back", async () => {
  const s = await setting("Mute");
  const { callId, client } = await started(s.meeting);
  const benClient = (await started(s.meeting, ben)).client;
  await api(s.tv.token, "call/join", { booking: s.slot });
  await api(s.tv.token, "call/media", { callId, mic: true, cam: true });
  await run("UPDATE call_members SET moderator=0 WHERE call_id=? AND user_id=?", callId, ben.id);
  await assert.rejects(() => media.muteRoom(ben, callId, benClient, s.roomId), { status: 403 });
  await assert.rejects(() => media.removeParticipant(ben, callId, benClient, s.roomId), { status: 403 });
  await media.muteRoom(mara, callId, client, s.roomId);
  assert.ok(asked.includes(`mute-one ${callId} ${s.roomId}`));
  assert.deepEqual((await people(callId)).find((p) => p.id === s.roomId)!.media, { mic: false, cam: true, screen: false });
  await assert.rejects(() => media.muteRoom(mara, callId, client, ben.id), { status: 409 }, "people mute themselves");
  await media.removeParticipant(mara, callId, client, s.roomId);
  assert.ok(asked.includes(`remove ${callId} ${s.roomId}`));
  assert.equal((await api(s.tv.token, "call/alive", { callId })).status, 410);
  assert.equal((await api(s.tv.token, "call/join", { booking: s.slot })).body.code, "not_allowed");
});

test("a recording needs the room's consent: 428 to join, asked while it is in the call", async () => {
  const s = await setting("Consent");
  const { callId, client } = await started(s.meeting);
  const insert = async (status: string) => {
    const rid = randomUUID();
    await run("INSERT INTO call_recordings(id,call_id,workspace_id,context_kind,context_id,title,kind,transcript,status,requested_by,requested_at) VALUES(?,?,?,?,?,?,?,0,?,?,?)", rid, callId, wid, "meeting", s.meeting, "", "av", status, mara.id, Date.now());
    return rid;
  };
  const first = await insert("recording");
  const refused = await api(s.tv.token, "call/join", { booking: s.slot });
  assert.deepEqual([refused.status, refused.body.code, refused.body.media], [428, "consent", undefined]);
  assert.equal((await api(s.tv.token, "call/join", { booking: s.slot, consent: false })).status, 428);
  assert.equal((await people(callId)).length, 1);
  const agreed = await api(s.tv.token, "call/join", { booking: s.slot, consent: true });
  assert.deepEqual(agreed.body.recording, { status: "recording", kind: "av", by: "Mara" });
  assert.ok((await store.callViewOf(callId))!.recording!.agreed.includes(s.roomId));
  await run("UPDATE call_recordings SET status='done' WHERE id=?", first);

  // Asked while the room is there: nothing starts without its answer.
  const { id: second } = await recording.requestRecording(mara, callId, client, { kind: "av" });
  const status = async (rid: string) => (await one<{ status: string }>("SELECT status FROM call_recordings WHERE id=?", rid))!.status;
  assert.equal(await status(second), "consent");
  assert.equal((await api(s.tv.token, "call/join", { booking: s.slot })).body.recording.status, "asking", "a reconnect does not answer");
  assert.equal(await status(second), "consent");
  assert.equal((await api(s.tv.token, "call/join", { booking: s.slot, consent: false })).status, 200, "it says no and stays");
  assert.equal(await status(second), "declined");
  const { id: third } = await recording.requestRecording(mara, callId, client, { kind: "av" });
  assert.equal((await api(s.tv.token, "call/join", { booking: s.slot, consent: true })).body.recording.status, "recording");
  assert.equal(await status(third), "recording");
});

test("a server that was away does not take the room out before its display is back", async () => {
  const s = await setting("After the update");
  const { callId, client } = await started(s.meeting);
  assert.equal((await api(s.tv.token, "call/join", { booking: s.slot })).status, 200);
  await run("UPDATE call_rooms SET seen_at=? WHERE call_id=?", loaded - 100_000, callId);
  await store.keepalive(mara, callId, client, loaded + 30_000);
  assert.ok(await one("SELECT 1 FROM call_rooms WHERE call_id=? AND room_id=?", callId, s.roomId));
  await store.leaveCall(mara, callId, client);
});

test("the room is out: silent, display removed, room changed, given back, over, the call ended", async () => {
  const cases: [string, (s: Awaited<ReturnType<typeof setting>>, callId: string) => Promise<unknown>][] = [
    ["silent", async (s, callId) => await run("UPDATE call_rooms SET seen_at=? WHERE call_id=?", Date.now() - 10 * 60_000, callId)],
    ["given back", async (s) => await run("UPDATE room_slots SET state='ended',end_ms=? WHERE id=?", Date.now(), s.slot)],
    ["long over", async (s) => await run("UPDATE room_slots SET end_ms=? WHERE id=?", Date.now() - 11 * MIN, s.slot)],
    ["just over, the next one has begun", async (s) => {
      await run("UPDATE room_slots SET end_ms=? WHERE id=?", Date.now() - MIN, s.slot);
      await booked(s.roomId, -1, 20);
    }],
    ["moved", async (s) => await displayAdminAction(anna, null, { action: "save", id: s.tv.id, name: "TV", kind: "room", roomId: null, appearance: "dark", lang: null, zone: "UTC" })],
    ["removed", async (s) => await displayAdminAction(anna, null, { action: "remove", id: s.tv.id })],
    ["switched off", async () => await saveInstanceSettings({ displays: false })],
  ];
  for (const [name, leave] of cases) {
    const s = await setting(name);
    const { callId, client } = await started(s.meeting);
    assert.equal((await api(s.tv.token, "call/join", { booking: s.slot })).status, 200, name);
    await store.keepalive(mara, callId, client);
    assert.equal((await people(callId)).length, 2, name);
    await leave(s, callId);
    await store.keepalive(mara, callId, client);
    assert.deepEqual((await people(callId)).map((p) => p.name), ["Mara"], name);
    assert.ok(asked.includes(`remove ${callId} ${s.roomId}`), name);
    await saveInstanceSettings({ displays: true });
  }
  // A meeting that runs over a little keeps its room.
  const s = await setting("Overrun");
  const { callId, client } = await started(s.meeting);
  await api(s.tv.token, "call/join", { booking: s.slot });
  await run("UPDATE room_slots SET end_ms=? WHERE id=?", Date.now() - MIN, s.slot);
  assert.equal((await api(s.tv.token, "call/alive", { callId })).status, 200);
  await store.leaveCall(mara, callId, client);
  assert.equal(await store.callViewOf(callId), null, "a room alone keeps no call");
  assert.equal((await api(s.tv.token, "call/alive", { callId })).status, 410);
});

test("a webinar: the room listens", async () => {
  const s = await setting("Webinar");
  const { callId, client } = await started(s.meeting);
  await api(s.tv.token, "call/join", { booking: s.slot });
  await media.setWebinar(mara, callId, client, true);
  await store.keepalive(mara, callId, client);
  assert.ok(asked.includes(`publish ${callId} ${s.roomId} false room`));
  assert.equal((await people(callId)).find((p) => p.id === s.roomId)!.speaker, false);
  assert.equal((await api(s.tv.token, "call/media", { callId, mic: true, cam: false })).status, 403);
  const again = await api(s.tv.token, "call/join", { booking: s.slot });
  assert.equal(again.body.publish.microphone, false);
  assert.equal((await grants(again.body.media.token)).video.canPublish, false);
});

test("events: captions, recordings and the end reach the display that is in the call", async () => {
  const s = await setting("Events");
  const { callId, client } = await started(s.meeting);
  await api(s.tv.token, "call/join", { booking: s.slot });
  const response = await display.GET(new Request(`${ORIGIN}/api/display/events`, { headers: { Authorization: `Bearer ${s.tv.token}` } }), { params: Promise.resolve({ path: ["events"] }) });
  const reader = response.body!.getReader();
  let text = "";
  const until = async (wanted: string) => {
    while (!text.includes(wanted)) {
      const late = new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`no ${wanted} in ${text}`)), 5000).unref());
      text += new TextDecoder().decode((await Promise.race([reader.read(), late])).value);
    }
  };
  await until(": connected");
  await new Promise((resolve) => setTimeout(resolve, 100));
  deliver({ callId, payload: { type: "caption", from: mara.id, name: "Mara", text: "Hello room", at: 1 } });
  await until(`event: call\ndata: {"callId":"${callId}","type":"captions","name":"Mara","text":"Hello room"}`);
  await recording.requestRecording(mara, callId, client, { kind: "audio" });
  await until('"type":"recording","recording":{"status":"asking","kind":"audio","by":"Mara"}');
  await store.leaveCall(mara, callId, client);
  await until('"type":"ended"');
  assert.equal(text.split('"type":"ended"').length, 2, "once");
  assert.ok(!text.includes(mara.id) && !text.includes("Ben"), "names of who speaks and asks, nothing more");
  await reader.cancel();
});

/* ---------- A laptop's screen ---------- */

const share = async (tv: { token: string }) => (await api(tv.token, "state")).body.share;

test("the code: only where allowed and awake, and guessing it is limited", async () => {
  const roomId = await newRoom("Codes");
  assert.equal(await share(await newDisplay(roomId, { screenShare: false })), null, "off unless switched on");
  assert.equal(await share(await newDisplay(null)), null, "without a room");
  const tv = await newDisplay(roomId);
  const s = await share(tv);
  assert.match(s.code, /^[2-9A-HJKMNP-Z]{8}$/);
  assert.equal(s.url, `${ORIGIN}/share-screen/${s.code}`);
  assert.equal(s.active, null);
  assert.ok(s.expiresAt - Date.now() <= 15 * MIN);
  assert.equal((await share(tv)).code, s.code, "the same until it is used or old");

  const from = { ip: "192.0.2.9" };
  const wrongCode = s.code === "22222222" ? "33333333" : "22222222";
  assert.deepEqual([(await page("open", { code: wrongCode }, from)).status, (await page("open", { code: "" }, from)).body.code], [404, "wrong_code"]);
  assert.equal((await page("open", { code: s.code }, { ...from, origin: "https://evil.example" })).status, 403);
  for (let i = 0; i < 8; i++) await page("open", { code: wrongCode }, from);
  const limited = await page("open", { code: s.code }, from);
  assert.deepEqual([limited.status, limited.body.code], [429, "rate_limited"], "the right one does not get through either");

  // The display sleeps, is black, or its code is old: no way in.
  await run("UPDATE displays SET last_seen_at=? WHERE id=?", Date.now() - 4 * MIN, tv.id);
  assert.equal((await page("open", { code: s.code })).status, 404);
  await run("UPDATE displays SET last_seen_at=?,schedule=? WHERE id=?", Date.now(), JSON.stringify({ power: [{ days: [new Date(Date.now() + 3 * 86_400_000).getUTCDay() || 7], from: "03:00", to: "03:01" }], slots: [] }), tv.id);
  assert.equal((await page("open", { code: s.code })).status, 404);
  assert.equal(await share(tv), null);
  await run("UPDATE displays SET schedule='{}' WHERE id=?", tv.id);
  await run("UPDATE display_share_codes SET expires_at=? WHERE display_id=?", Date.now() - 1, tv.id);
  assert.equal((await page("open", { code: s.code })).status, 404);
  assert.notEqual((await share(tv)).code, s.code);
});

test("sharing: one laptop per code, a screen and nothing else, the display watches and stops it", async () => {
  const tv = await newDisplay(await newRoom("Share"));
  const { code } = await share(tv);
  const [one_, two] = await Promise.all([page("open", { code }), page("open", { code: `${code.slice(0, 4)} ${code.slice(4).toLowerCase()}` })]);
  assert.deepEqual([one_.status, two.status].sort(), [200, 404]);
  const { ticket, display: name } = (one_.status === 200 ? one_ : two).body;
  assert.equal(name, "TV");
  assert.ok(!JSON.stringify(await all("SELECT * FROM display_shares")).includes(ticket), "only its hash is stored");
  assert.notEqual((await share(tv)).code, code, "new after every use");
  assert.equal((await page("start", { ticket: "x", name: "Ben" })).status, 410);
  assert.equal((await page("start", { ticket, name: " \n " })).status, 400);
  const before = (await api(tv.token, "state")).headers.get("etag");
  const started_ = await page("start", { ticket, name: "Ben\n<b>" });
  assert.equal(started_.status, 200, JSON.stringify(started_.body));
  const mine = await grants(started_.body.media.token);
  assert.deepEqual([mine.video.canPublishSources, mine.video.canSubscribe, mine.video.canPublishData, mine.video.room], [["screen_share"], false, false, started_.body.room]);

  const state = await api(tv.token, "state");
  assert.equal(state.body.share.active.name, "Laptop of Ben <b>");
  // Tells one laptop from the next, also without a state in between.
  assert.match(state.body.share.active.id, /^[0-9a-f-]{36}$/);
  assert.notEqual(state.headers.get("etag"), before);
  const watching = await grants(state.body.share.active.media.token);
  assert.deepEqual([watching.video.canPublish, watching.video.canPublishSources, watching.video.canSubscribe, watching.video.room], [false, [], true, started_.body.room]);
  assert.equal((await api(tv.token, "state", undefined, { "If-None-Match": state.headers.get("etag")! })).status, 304, "a new token alone is no change");

  // A second laptop waits until the first is done.
  const other = (await page("open", { code: (await share(tv)).code })).body.ticket;
  assert.deepEqual([(await page("start", { ticket: other, name: "Mara" })).status, (await page("start", { ticket: other, name: "Mara" })).body.code], [409, "busy"]);
  assert.deepEqual((await page("alive", { ticket, room: started_.body.room })).body, { ok: true, room: started_.body.room });

  assert.deepEqual((await api(tv.token, "share/stop", {})).body, { ok: true });
  assert.ok(asked.some((a) => a.startsWith(`remove ${started_.body.room} laptop:`)));
  assert.equal((await page("alive", { ticket, room: started_.body.room })).status, 410);
  assert.equal((await share(tv)).active, null);
  // The media server says somebody came into the ended share's room.
  assert.deepEqual(await recording.onMediaEvent({ event: "participant_joined", room: started_.body.room, identity: mine.sub, egress: null, createdAt: 0 }), { handled: true, removed: true });
});

test("a ticket runs out, sharing ends with the switch and with the display", async () => {
  const roomId = await newRoom("Ends");
  const tv = await newDisplay(roomId);
  const open = async () => (await page("open", { code: (await share(tv)).code })).body.ticket as string;
  const late = await open();
  await run("UPDATE display_shares SET created_at=? WHERE display_id=?", Date.now() - 4 * MIN, tv.id);
  assert.equal((await page("start", { ticket: late, name: "Ben" })).status, 410);
  await sweepShares();
  assert.equal(await one("SELECT 1 FROM display_shares WHERE display_id=?", tv.id), undefined);

  const running = await open();
  const { room } = (await page("start", { ticket: running, name: "Ben" })).body;
  const save = { action: "save", id: tv.id, name: "TV", kind: "room", roomId, appearance: "dark", lang: null, zone: "UTC" };
  await displayAdminAction(anna, null, { ...save, screenShare: false });
  assert.equal((await page("alive", { ticket: running, room })).status, 410);
  assert.equal(await share(tv), null);
  await displayAdminAction(anna, null, { ...save, screenShare: true });
  const last = await open();
  await page("start", { ticket: last, name: "Ben" });
  await displayAdminAction(anna, null, { action: "remove", id: tv.id });
  assert.equal((await page("alive", { ticket: last, room })).status, 410);
});

test("in a call the screen goes there as the room's, and follows the room in and out", async () => {
  const s = await setting("Together");
  const { callId, client } = await started(s.meeting);
  const { ticket } = (await page("open", { code: (await share(s.tv)).code })).body;
  const alone = (await page("start", { ticket, name: "Ben" })).body;
  assert.match(alone.room, /^share\./);
  await api(s.tv.token, "call/join", { booking: s.slot });
  const moved = (await page("alive", { ticket, room: alone.room })).body;
  assert.equal(moved.room, callId);
  const g = await grants(moved.media.token);
  assert.deepEqual([g.video.room, g.video.canPublishSources, g.video.canSubscribe, g.name], [callId, ["screen_share"], false, "Together · Ben"]);
  assert.ok(g.sub.startsWith(`${s.roomId}:`));
  const room = (await people(callId)).find((p) => p.id === s.roomId)!;
  assert.deepEqual([room.media.screen, room.devices?.length, room.devices?.[0].media.screen], [false, 1, true]);
  assert.equal((await share(s.tv)).active, null, "it arrives as a track of the call");
  assert.deepEqual(await recording.onMediaEvent({ event: "participant_joined", room: callId, identity: g.sub, egress: null, createdAt: 0 }), { handled: false });
  assert.deepEqual((await page("alive", { ticket, room: callId })).body, { ok: true, room: callId });
  await api(s.tv.token, "call/leave", { callId });
  assert.ok(asked.includes(`remove ${callId} ${g.sub}`), "out of the call with the room");
  assert.equal((await page("alive", { ticket, room: callId })).body.room, alone.room);
  assert.equal((await share(s.tv)).active.name, "Laptop of Ben");
  await page("stop", { ticket });
  assert.equal((await share(s.tv)).active, null);

  // Three screens in the call already: not a fourth.
  await api(s.tv.token, "call/join", { booking: s.slot });
  await run("UPDATE call_members SET media=? WHERE call_id=?", JSON.stringify({ mic: false, cam: false, screen: true }), callId);
  for (let i = 0; i < 2; i++) await run("INSERT INTO call_devices(call_id,user_id,client_id,peer_id,joined_at,seen_at,media) VALUES(?,?,?,?,?,?,?)", callId, mara.id, id(), id(), Date.now(), Date.now(), JSON.stringify({ mic: false, cam: false, screen: true }));
  const next = (await page("open", { code: (await share(s.tv)).code })).body.ticket;
  assert.deepEqual([(await page("start", { ticket: next, name: "Ben" })).status], [409]);
  await store.leaveCall(mara, callId, client);
});

test("without a media server nothing of it is offered", async () => {
  const tv = await newDisplay(await newRoom("Plain"));
  for (const key of ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET"]) delete process.env[key];
  const state = (await api(tv.token, "state")).body;
  assert.deepEqual([state.share, state.features.calls, state.features.screenShare], [null, false, false]);
  mediaServerOn();
});
