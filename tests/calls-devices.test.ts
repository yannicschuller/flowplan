// A person in a call on more than one device (lib/calls/store.ts
// "Devices"): the choice when joining again ("add" beside the main device,
// "transfer" here, "ask" first), the limit of three devices, how devices
// count towards the call's size and mode, the relay between devices, media
// and hands per device, rights and removal for the person on all devices,
// the LiveKit identity per device, and the ring that stops once answered.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-calls-devices-"));
process.env.APP_URL = "https://flowplan.example.test";
for (const key of ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "LIVEKIT_API_URL", "LIVEKIT_EGRESS", "LIVEKIT_EGRESS_DIR", "CALLS_MAX_PARTICIPANTS", "TURN_URLS", "TURN_SECRET", "STUN_URLS"]) delete process.env[key];
const { TokenVerifier } = await import("livekit-server-sdk");
const { id, one, run } = await import("../lib/db");
const { command, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { setWorkspaceModules } = await import("../lib/workspace-modules");
const { CALL_MAX_DEVICES, CALL_MAX_PEOPLE, callLoad, callMode } = await import("../lib/calls/limits");
const { deviceIdentity, identityOwner, peerOfIdentity, identityMetadata } = await import("../lib/calls/identity");
const livekit = await import("../lib/calls/livekit");
const store = await import("../lib/calls/store");
const media = await import("../lib/calls/media");
const recording = await import("../lib/calls/recording");
const ringEnd = await import("../lib/calls/ring-end");
const { watchCall } = await import("../lib/calls/hub");
const { devicePeers } = await import("../components/calls/call-session");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@example.com`);
  return { id: uid, name, email: `${uid}@example.com`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const fails = async (fn: () => unknown, status: number) =>
  assert.rejects(async () => fn(), (e: { status?: number; name?: string }) => e.status === status || (status === 400 && e.name === "ZodError"));

const mara = await user("Mara"),
  ben = await user("Ben"),
  gus = await user("Gus"),
  wid = await createWorkspace(mara.id, "Devices"),
  boot = await bootstrap(mara, wid);
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
// Gus: a guest of the workspace who may read the page – he listens.
await run("INSERT INTO members VALUES(?,?,?)", wid, gus.id, "viewer");
await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, gus.id);
await setWorkspaceModules(mara, { workspaceId: wid, turnOn: ["calls"] });
const newPage = async (title: string) => {
  const pid = ((await command(mara, { action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, title, kind: "whiteboard" })) as { id: string }).id;
  await command(mara, { action: "grant.set", resourceId: pid, userId: gus.id, role: "viewer" });
  return { kind: "page" as const, id: pid };
};
const client = () => id();

// A tab's stream: the events it receives.
function tab(callId: string, who: Identity, clientId: string) {
  const events: Record<string, unknown>[] = [];
  const stop = watchCall(callId, who.id, clientId, (chunk) => {
    for (const line of chunk.split("\n")) if (line.startsWith("data: ")) events.push(JSON.parse(line.slice(6)));
  });
  return { events, stop, of: (type: string) => events.filter((e) => e.type === type) };
}
const choiceOf = async (fn: () => unknown) => {
  try {
    await fn();
  } catch (e) {
    return { status: (e as { status?: number }).status, message: (e as Error).message, ...((e as { extra?: object }).extra ?? {}) } as Record<string, unknown>;
  }
  assert.fail("no refusal");
};

// LiveKit's server API as a stand-in that notes what it was asked.
const asked: string[] = [];
livekit.setMediaServerApi({
  async setPublish(room, identity, speaker) {
    asked.push(`publish ${room} ${identity} ${speaker}`);
  },
  async remove(room, identity) {
    asked.push(`remove ${room} ${identity}`);
  },
  async muteAll() {},
  async startRecording() {
    return { egressId: "EG_1" };
  },
  async stopRecording() {},
  async ping() {
    return { rooms: 0 };
  },
});

test("the device rules: at most 3; a quiet added device does not make the call smaller, a sending one does", () => {
  assert.equal(CALL_MAX_DEVICES, 3);
  const quiet = { mic: false, cam: false, screen: false };
  const people = (n: number, devices: { mic: boolean; cam: boolean; screen: boolean }[] = []) =>
    Array.from({ length: n }, (_, i) => ({ devices: i === 0 ? devices.map((m) => ({ media: m })) : undefined }));
  assert.equal(callLoad(people(3)), 3);
  assert.equal(callLoad(people(3, [quiet, quiet])), 3);
  assert.equal(callMode(callLoad(people(3, [quiet, quiet]))), "full");
  assert.equal(callLoad(people(3, [{ ...quiet, screen: true }])), 4);
  assert.equal(callMode(callLoad(people(3, [{ ...quiet, screen: true }]))), "reduced");
  assert.equal(callMode(callLoad(people(6, [{ ...quiet, mic: true }]))), "audio");
});

test("LiveKit identities per device map back to their person", () => {
  const account = id(),
    device = id();
  assert.equal(deviceIdentity(account), account);
  assert.equal(deviceIdentity(account, device), `${account}:${device}`);
  assert.deepEqual(identityOwner(account), { person: account, device: null });
  assert.deepEqual(identityOwner(`${account}:${device}`), { person: account, device });
  assert.equal(peerOfIdentity(account), account);
  assert.equal(peerOfIdentity(`${account}:${device}`), device);
  assert.deepEqual(JSON.parse(identityMetadata(account, device)), { person: account, device });
  assert.deepEqual(JSON.parse(identityMetadata(account)), { person: account, device: account });
});

test("joining again: ask offers add and transfer, no choice (older clients) transfers, add joins beside the main device", async () => {
  const context = await newPage("Ask");
  const m1 = client(),
    m2 = client(),
    m3 = client();
  const started = await store.joinCall(mara, context, m1);
  const callId = started.call.id;
  assert.deepEqual([started.me.device, started.me.added], [mara.id, false]);
  const first = tab(callId, mara, m1);
  // The same tab again (a reconnect): no question.
  await store.joinCall(mara, context, m1, Date.now(), { device: "ask" });
  // Another tab asks first.
  const asked1 = await choiceOf(() => store.joinCall(mara, context, m2, Date.now(), { device: "ask" }));
  assert.deepEqual([asked1.status, asked1.code, asked1.options, asked1.devices], [409, "already_in_call", ["add", "transfer"], 1]);
  assert.equal(asked1.message, store.ALREADY_IN_CALL);
  // Nothing changed meanwhile.
  assert.equal(first.of("replaced").length, 0);
  // "Dieses Gerät hinzufügen": both stay in, one person with a second device.
  const added = await store.joinCall(mara, context, m2, Date.now(), { device: "add" });
  assert.equal(added.me.added, true);
  assert.notEqual(added.me.device, mara.id);
  assert.match(added.me.device, /^[0-9a-f-]{36}$/);
  assert.equal(added.me.id, mara.id);
  assert.equal(first.of("replaced").length, 0);
  const people = added.call.people.filter((p) => p.id === mara.id);
  assert.equal(people.length, 1);
  assert.deepEqual(
    people[0].devices?.map((d) => [d.peer, d.media]),
    [[added.me.device, { mic: false, cam: false, screen: false }]],
  );
  assert.equal(await store.keepalive(mara, callId, m1), true);
  assert.equal(await store.keepalive(mara, callId, m2), true);
  // The added tab joining again keeps its peer id.
  const again = await store.joinCall(mara, context, m2, Date.now(), { device: "ask" });
  assert.equal(again.me.device, added.me.device);
  // A third tab without a choice (an app from before devices): it takes over.
  const before = first.of("replaced").length;
  const moved = await store.joinCall(mara, context, m3);
  assert.equal(moved.me.added, false);
  assert.equal(first.of("replaced").length, before + 1);
  assert.equal(first.of("replaced")[0].transferred, true);
  assert.equal(await store.keepalive(mara, callId, m1), false);
  // The added device stays added to the person.
  assert.equal(await store.keepalive(mara, callId, m2), true);
  assert.equal(moved.call.people.find((p) => p.id === mara.id)?.devices?.length, 1);
  first.stop();
  await store.leaveCall(mara, callId, m3);
  // The added device took over; leaving there too ends the call.
  assert.notEqual(await store.callViewOf(callId), null);
  await store.leaveCall(mara, callId, m2);
  assert.equal(await store.callViewOf(callId), null);
});

test("at most three devices per person; devices count towards the call's size", async () => {
  const context = await newPage("Limit");
  const m = [client(), client(), client(), client()];
  const { call } = await store.joinCall(mara, context, m[0]);
  await store.joinCall(mara, context, m[1], Date.now(), { device: "add" });
  await store.joinCall(mara, context, m[2], Date.now(), { device: "add" });
  const full = await choiceOf(() => store.joinCall(mara, context, m[3], Date.now(), { device: "add" }));
  assert.deepEqual([full.status, full.code, full.options, full.devices], [409, "too_many_devices", ["transfer"], 3]);
  const asking = await choiceOf(() => store.joinCall(mara, context, m[3], Date.now(), { device: "ask" }));
  assert.deepEqual([asking.code, asking.options, asking.devices], ["already_in_call", ["transfer"], 3]);
  // Transfer stays possible at the limit.
  await store.joinCall(mara, context, m[3], Date.now(), { device: "transfer" });
  assert.equal((await store.callViewOf(call.id))?.people[0].devices?.length, 2);
  // The size: 3 devices of Mara + 8 people = 11; the twelfth device fits, then it is full.
  const others = await Promise.all(Array.from({ length: CALL_MAX_PEOPLE - 3 }, (_, i) => user(`P${i}`)));
  for (const p of others) await run("INSERT INTO members VALUES(?,?,?)", wid, p.id, "editor");
  for (const p of others) await store.joinCall(p, context, client());
  const late = await user("Late");
  await run("INSERT INTO members VALUES(?,?,?)", wid, late.id, "editor");
  await fails(() => store.joinCall(late, context, client()), 409);
  // The quiet added devices leave the call's mode alone; a sending one counts.
  const view = (await store.callViewOf(call.id))!;
  assert.equal(view.people.length, CALL_MAX_PEOPLE - 2);
  assert.equal(view.mode, "audio");
  for (const p of others) await store.leaveCall(p, call.id, (await one<{ client_id: string }>("SELECT client_id FROM call_members WHERE call_id=? AND user_id=?", call.id, p.id))!.client_id);
  assert.equal((await store.callViewOf(call.id))?.mode, "full");
  await store.setMedia(mara, call.id, m[1], { mic: false, cam: false, screen: true });
  await store.setMedia(mara, call.id, m[2], { mic: true, cam: false, screen: false });
  // 1 person + 2 sending devices = 3: still full.
  assert.equal((await store.callViewOf(call.id))?.mode, "full");
  await store.leaveCall(mara, call.id, m[3]);
});

test("between devices: signals reach only the addressed device, the chat reaches the person's other devices, media and hands per device", async () => {
  const context = await newPage("Relay");
  const m1 = client(),
    m2 = client(),
    b1 = client();
  const { call } = await store.joinCall(mara, context, m1);
  const added = await store.joinCall(mara, context, m2, Date.now(), { device: "add" });
  await store.joinCall(ben, context, b1);
  const peer = added.me.device;
  const main = tab(call.id, mara, m1),
    second = tab(call.id, mara, m2),
    bens = tab(call.id, ben, b1);
  const offer = ["v=0", "o=- 1 2 IN IP4 127.0.0.1", "s=-", "t=0 0", "m=audio 9 UDP/TLS/RTP/SAVPF 111", "a=sendrecv", ""].join("\r\n");
  // Ben's browser offers to Mara's added device: only that tab hears it.
  await store.relaySignal(ben, call.id, b1, { kind: "offer", to: peer, sdp: offer });
  assert.equal(second.events.filter((e) => e.type === "signal" && e.kind === "offer").length, 1);
  assert.equal(main.events.filter((e) => e.type === "signal" && e.kind === "offer").length, 0);
  // … and to her main device: only that one.
  await store.relaySignal(ben, call.id, b1, { kind: "offer", to: mara.id, sdp: offer });
  assert.equal(main.events.filter((e) => e.type === "signal" && e.kind === "offer").length, 1);
  assert.equal(second.events.filter((e) => e.type === "signal" && e.kind === "offer").length, 1);
  // The added device answers as itself; her main device connects to it too.
  await store.relaySignal(mara, call.id, m2, { kind: "answer", to: ben.id, sdp: offer });
  assert.equal(bens.events.find((e) => e.type === "signal" && e.kind === "answer")?.from, peer);
  await store.relaySignal(mara, call.id, m1, { kind: "offer", to: peer, sdp: offer });
  assert.equal(second.events.filter((e) => e.type === "signal" && e.kind === "offer").length, 2);
  // Not to itself.
  await fails(() => store.relaySignal(mara, call.id, m2, { kind: "offer", to: peer, sdp: offer }), 400);
  // The chat from the added device: Ben and her main device, not the sender.
  await store.relaySignal(mara, call.id, m2, { kind: "chat", text: "Hallo vom Tablet" });
  assert.equal(bens.events.filter((e) => e.kind === "chat").length, 1);
  assert.equal(main.events.filter((e) => e.kind === "chat").length, 1);
  assert.equal(second.events.filter((e) => e.kind === "chat").length, 0);
  // The added device shares its screen; up to three screens at once count
  // every device (lib/calls/limits.ts CALL_MAX_SCREENS): Ben's and her main
  // device's too – each device's share is its own.
  await store.setMedia(mara, call.id, m2, { mic: false, cam: false, screen: true });
  let view = (await store.callViewOf(call.id))!;
  const mine = view.people.find((p) => p.id === mara.id)!;
  assert.equal(mine.media.screen, false);
  assert.equal(mine.devices?.[0].media.screen, true);
  await store.setMedia(ben, call.id, b1, { mic: true, cam: false, screen: true });
  await store.setMedia(mara, call.id, m1, { mic: true, cam: false, screen: true });
  view = (await store.callViewOf(call.id))!;
  assert.deepEqual(devicePeers(view.people, "nobody").filter((d) => d.media.screen).map((d) => d.id).sort(), [mara.id, ben.id, peer].sort());
  await store.setMedia(ben, call.id, b1, { mic: true, cam: false, screen: false });
  await store.setMedia(mara, call.id, m1, { mic: true, cam: false, screen: false });
  // Pointers on the added device's screen (once it lets the others point).
  await store.setMedia(mara, call.id, m2, { mic: false, cam: false, screen: true, pointers: true });
  await store.relaySignal(ben, call.id, b1, { kind: "pointer", screen: peer, x: 0.5, y: 0.5 });
  assert.equal(second.events.filter((e) => e.kind === "pointer").length, 1);
  // The transport sees every device but its own.
  assert.deepEqual(devicePeers(view.people, peer).map((d) => d.id).sort(), [mara.id, ben.id].sort());
  assert.deepEqual(devicePeers(view.people, mara.id).map((d) => d.id).sort(), [peer, ben.id].sort());
  // A hand per device.
  await store.raiseHand(mara, call.id, m2, true);
  view = (await store.callViewOf(call.id))!;
  assert.equal(view.people.find((p) => p.id === mara.id)?.hand, null);
  assert.ok(view.people.find((p) => p.id === mara.id)?.devices?.[0].hand);
  // A moderator lowers all hands – the devices' too.
  await media.lowerHands(mara, call.id, m1);
  view = (await store.callViewOf(call.id))!;
  assert.equal(view.people.find((p) => p.id === mara.id)?.devices?.[0].hand, null);
  // The added device leaves alone; then leaving on the main device promotes the other one.
  const m3 = client();
  await store.joinCall(mara, context, m3, Date.now(), { device: "add" });
  const third = tab(call.id, mara, m3);
  await store.leaveCall(mara, call.id, m2);
  assert.equal((await store.callViewOf(call.id))?.people.find((p) => p.id === mara.id)?.devices?.length, 1);
  await store.leaveCall(mara, call.id, m1);
  assert.equal(third.of("ended").length, 0);
  assert.equal(third.of("promoted").length, 1);
  assert.equal(await store.keepalive(mara, call.id, m3), true);
  assert.deepEqual(
    (await store.callViewOf(call.id))?.people.filter((p) => p.id === mara.id).map((p) => p.devices),
    [undefined],
  );
  // The last device leaving takes her out.
  await store.leaveCall(mara, call.id, m3);
  assert.equal((await store.callViewOf(call.id))?.people.some((p) => p.id === mara.id), false);
  for (const t of [main, second, bens, third]) t.stop();
  await store.leaveCall(ben, call.id, b1);
});

test("rights stay the person's on every device; a moderator's remove takes them out on all", async () => {
  const context = await newPage("Rights");
  const m1 = client(),
    g1 = client(),
    g2 = client();
  const { call } = await store.joinCall(mara, context, m1);
  const listening = await store.joinCall(gus, context, g1);
  assert.equal(listening.me.speaker, false);
  const gusAdded = await store.joinCall(gus, context, g2, Date.now(), { device: "add" });
  assert.equal(gusAdded.me.speaker, false);
  // A listener's added device may not send either.
  await fails(() => store.setMedia(gus, call.id, g2, { mic: true, cam: false, screen: false }), 403);
  await fails(() => store.relaySignal(gus, call.id, g2, { kind: "chat", text: "hi" }), 403);
  // Let speak: on both devices.
  await store.allowSpeaking(mara, call.id, m1, gus.id, true);
  await store.setMedia(gus, call.id, g2, { mic: true, cam: false, screen: false });
  // Taken back: both devices fall silent.
  await store.allowSpeaking(mara, call.id, m1, gus.id, false);
  assert.equal((await store.callViewOf(call.id))?.people.find((p) => p.id === gus.id)?.devices?.[0].media.mic, false);
  await store.allowSpeaking(mara, call.id, m1, gus.id, true);
  // Only the person's main device renews the person: an added one alone does not keep them in.
  const t1 = tab(call.id, gus, g1),
    t2 = tab(call.id, gus, g2);
  asked.length = 0;
  await media.removeParticipant(mara, call.id, m1, gus.id);
  assert.equal(t1.of("removed").length, 1);
  assert.equal(t2.of("removed").length, 1);
  assert.deepEqual(asked.filter((a) => a.startsWith("remove")).sort(), [`remove ${call.id} ${gus.id}`, `remove ${call.id} ${gus.id}:${gusAdded.me.device}`].sort());
  assert.equal(await store.keepalive(gus, call.id, g2), false);
  assert.equal(await one("SELECT 1 x FROM call_devices WHERE call_id=?", call.id), undefined);
  // Kept out on every device.
  await fails(() => store.joinCall(gus, context, client(), Date.now(), { device: "add" }), 403);
  t1.stop();
  t2.stop();
  await store.leaveCall(mara, call.id, m1);
});

test("a tab that went while it joined: the same one is back in its place at once, a place nobody came to ends soon", async () => {
  const context = await newPage("Reloaded");
  // Long after the server's start, when nobody is waited for (staleBefore).
  const t0 = Date.now() + 3600_000;
  const m1 = client(),
    b1 = client();
  const { call } = await store.joinCall(mara, context, m1, t0, { device: "ask" });
  await store.joinCall(ben, context, b1, t0);
  assert.equal(await store.keepalive(ben, call.id, b1, t0 + 1000), true);
  // Reloaded: the same tab joins again without a question, any other is asked.
  const again = await store.joinCall(mara, context, m1, t0 + 2000, { device: "ask" });
  assert.equal(again.me.device, mara.id);
  assert.equal((await choiceOf(() => store.joinCall(mara, context, client(), t0 + 3000, { device: "ask" }))).code, "already_in_call");
  // Its stream never opened: out after CONFIRM_MS, while Ben's place, once seen, stays.
  await store.keepalive(ben, call.id, b1, t0 + 2000 + store.CONFIRM_MS - 1);
  assert.equal((await store.callViewOf(call.id))?.people.some((p) => p.id === mara.id), true);
  await store.keepalive(ben, call.id, b1, t0 + 2000 + store.CONFIRM_MS + 1);
  assert.deepEqual((await store.callViewOf(call.id))?.people.map((p) => p.id), [ben.id]);
  const other = await store.joinCall(mara, context, client(), t0 + 2000 + store.CONFIRM_MS + 2, { device: "ask" });
  assert.equal(other.me.added, false);
  await run("DELETE FROM calls WHERE id=?", call.id);
});

test("a vanished device drops out; a vanished main device hands over to the added one", async () => {
  const context = await newPage("Stale");
  const t0 = Date.now();
  const m1 = client(),
    m2 = client(),
    b1 = client();
  const { call } = await store.joinCall(mara, context, m1, t0);
  await store.joinCall(mara, context, m2, t0, { device: "add" });
  await store.joinCall(ben, context, b1, t0);
  // The added device stops; the others keep going.
  const early = t0 + store.SEEN_EVERY_MS + 1000,
    later = t0 + store.STALE_MS + 1000;
  await store.keepalive(mara, call.id, m1, early);
  await store.keepalive(ben, call.id, b1, early);
  await store.keepalive(mara, call.id, m1, later);
  await store.keepalive(ben, call.id, b1, later);
  assert.equal((await store.callViewOf(call.id))?.people.find((p) => p.id === mara.id)?.devices, undefined);
  // Added again; then only it keeps going – it becomes the main device, she stays.
  const added = await store.joinCall(mara, context, m2, later, { device: "add" });
  const second = tab(call.id, mara, m2),
    bens = tab(call.id, ben, b1);
  const mid = later + store.SEEN_EVERY_MS + 1000,
    muchLater = later + store.STALE_MS + 1000;
  assert.equal(await store.keepalive(mara, call.id, m2, mid), true);
  await store.keepalive(ben, call.id, b1, mid);
  await store.keepalive(ben, call.id, b1, muchLater);
  assert.deepEqual(second.of("promoted"), [{ type: "promoted", peer: added.me.device }]);
  assert.deepEqual(bens.of("device-promoted"), [{ type: "device-promoted", user: mara.id, peer: added.me.device }]);
  assert.equal(bens.of("state").at(-1) && (bens.of("state").at(-1)!.call as { people: { id: string }[] }).people.some((p) => p.id === mara.id), true);
  assert.equal(await one("SELECT 1 x FROM call_devices WHERE call_id=?", call.id), undefined);
  assert.equal(await store.keepalive(mara, call.id, m1, muchLater), false);
  assert.equal(await store.keepalive(mara, call.id, m2, muchLater), true);
  // Then that one goes quiet too: she is out.
  const end = muchLater + store.STALE_MS + 1000;
  await store.keepalive(ben, call.id, b1, end);
  assert.equal((await store.callViewOf(call.id))?.people.some((p) => p.id === mara.id), false);
  second.stop();
  bens.stop();
  await store.leaveCall(ben, call.id, b1);
});

test("with LiveKit: a token per device, grants the person's, the webhook knows added devices", async () => {
  const API_KEY = `key-${randomBytes(6).toString("hex")}`,
    API_SECRET = randomBytes(24).toString("hex");
  process.env.LIVEKIT_URL = "wss://livekit.example.test";
  process.env.LIVEKIT_API_KEY = API_KEY;
  process.env.LIVEKIT_API_SECRET = API_SECRET;
  try {
    const context = await newPage("LiveKit");
    const m1 = client(),
      m2 = client(),
      g1 = client(),
      g2 = client();
    const main = await store.joinCall(mara, context, m1);
    const added = await store.joinCall(mara, context, m2, Date.now(), { device: "add" });
    assert.equal(added.media.kind, "livekit");
    const verify = async (token: string) => await new TokenVerifier(API_KEY, API_SECRET).verify(token);
    const mainClaims = await verify(main.media.kind === "livekit" ? main.media.token : "");
    const addedClaims = await verify(added.media.kind === "livekit" ? added.media.token : "");
    assert.equal(mainClaims.sub, mara.id);
    assert.equal(addedClaims.sub, `${mara.id}:${added.me.device}`);
    assert.equal(addedClaims.name, "Mara");
    assert.deepEqual(JSON.parse(String(addedClaims.metadata)), { person: mara.id, device: added.me.device });
    assert.deepEqual(addedClaims.video, mainClaims.video);
    // A fresh token for the added device: still its own identity.
    const fresh = await store.mediaToken(mara, main.call.id, m2);
    assert.equal((await verify(fresh.kind === "livekit" ? fresh.token : "")).sub, `${mara.id}:${added.me.device}`);
    // A listener's added device: subscribe only, like the person.
    await store.joinCall(gus, context, g1);
    const gusAdded = await store.joinCall(gus, context, g2, Date.now(), { device: "add" });
    assert.equal((await verify(gusAdded.media.kind === "livekit" ? gusAdded.media.token : "")).video?.canPublish, false);
    // Let speak: LiveKit hears it for both identities.
    asked.length = 0;
    await store.allowSpeaking(mara, main.call.id, m1, gus.id, true);
    assert.deepEqual(asked.sort(), [`publish ${main.call.id} ${gus.id} true`, `publish ${main.call.id} ${gus.id}:${gusAdded.me.device} true`].sort());
    // The webhook: a known added device stays, an unknown one goes.
    asked.length = 0;
    assert.deepEqual(await recording.onMediaEvent({ event: "participant_joined", room: main.call.id, identity: `${mara.id}:${added.me.device}`, egress: null, createdAt: 0 }), { handled: false });
    const stranger = `${mara.id}:${id()}`;
    assert.deepEqual(await recording.onMediaEvent({ event: "participant_joined", room: main.call.id, identity: stranger, egress: null, createdAt: 0 }), { handled: true, removed: true });
    assert.deepEqual(asked, [`remove ${main.call.id} ${stranger}`]);
    // Leaving on the main device promotes the added one: its own identity
    // goes, its fresh token is the main identity (the bare account id).
    asked.length = 0;
    await store.leaveCall(mara, main.call.id, m1);
    assert.deepEqual(asked, [`remove ${main.call.id} ${mara.id}:${added.me.device}`]);
    const promoted = await store.mediaToken(mara, main.call.id, m2);
    const promotedClaims = await verify(promoted.kind === "livekit" ? promoted.token : "");
    assert.equal(promotedClaims.sub, mara.id);
    assert.deepEqual(JSON.parse(String(promotedClaims.metadata)), { person: mara.id, device: mara.id });
    // The webhook knows it as the main device.
    asked.length = 0;
    assert.deepEqual(await recording.onMediaEvent({ event: "participant_joined", room: main.call.id, identity: mara.id, egress: null, createdAt: 0 }), { handled: false });
    await store.leaveCall(mara, main.call.id, m2);
    await store.leaveCall(gus, main.call.id, g1);
    await store.leaveCall(gus, main.call.id, g2);
  } finally {
    for (const key of ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET"]) delete process.env[key];
  }
});

test("answered on one device, the ring stops on the person's others", async () => {
  const { watchWorkspace, tick } = await import("../lib/workspace-live");
  const context = await newPage("Ring");
  const got: Record<string, unknown>[] = [];
  const stop = watchWorkspace(ben, wid, (event) => got.push(JSON.parse(event.replace(/^data: /, "").trim())));
  await tick();
  const m1 = client();
  const { call } = await store.joinCall(mara, context, m1);
  await store.ringCall(mara, call.id, m1, [ben.id]);
  await tick();
  assert.equal(got.filter((e) => e.type === "ring").length, 1);
  const b1 = client();
  await store.joinCall(ben, context, b1);
  await tick();
  assert.deepEqual(got.filter((e) => e.type === "ring-stop"), [{ type: "ring-stop", call: call.id }]);
  // Adding a device later rings nothing off again.
  await store.joinCall(ben, context, client(), Date.now(), { device: "add" });
  await tick();
  assert.equal(got.filter((e) => e.type === "ring-stop").length, 1);
  stop();
  await store.leaveCall(ben, call.id, b1);
  await store.leaveCall(mara, call.id, m1);
});

// App call tokens bound to a call client (#955, lib/calls/app-tokens.ts),
// written directly: which of them a leave or a remove ends.
async function boundToken(who: Identity, context: { kind: "page"; id: string }, callId: string, clientId: string) {
  const session = `s-${id()}`;
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,'[]',?)", session, who.id, Date.now() + 3600_000);
  const hash = `h-${id()}`;
  await run(
    "INSERT INTO call_app_tokens(token_hash,user_id,session_token,device_id,context_kind,context_id,call_id,client_id,created_at,expires_at) VALUES(?,?,?,NULL,?,?,?,?,?,?)",
    hash,
    who.id,
    session,
    context.kind,
    context.id,
    callId,
    clientId,
    Date.now(),
    Date.now() + 600_000,
  );
  return hash;
}
const tokenAlive = async (hash: string) => !!(await one("SELECT 1 x FROM call_app_tokens WHERE token_hash=?", hash));

test("promotion: the main device leaves – the most recently active added device takes over with its media and hand, nobody sees a leave", async () => {
  const context = await newPage("Promote");
  const t0 = Date.now();
  const m1 = client(),
    m2 = client(),
    m3 = client(),
    b1 = client();
  const { call } = await store.joinCall(mara, context, m1, t0);
  const older = await store.joinCall(mara, context, m2, t0, { device: "add" });
  const newer = await store.joinCall(mara, context, m3, t0 + 1000, { device: "add" });
  await store.joinCall(ben, context, b1, t0);
  // The newer added device shares its screen and raises its hand; Mara rang Gus.
  await store.setMedia(mara, call.id, m3, { mic: false, cam: false, screen: true });
  await store.raiseHand(mara, call.id, m3, true, t0 + 2000);
  await store.ringCall(mara, call.id, m1, [gus.id]);
  const tokens = { m1: await boundToken(mara, context, call.id, m1), m2: await boundToken(mara, context, call.id, m2), m3: await boundToken(mara, context, call.id, m3) };
  const joinedAt = (await store.callViewOf(call.id))!.people.find((p) => p.id === mara.id)!.joinedAt;
  const tabs = { m2: tab(call.id, mara, m2), m3: tab(call.id, mara, m3), b1: tab(call.id, ben, b1) };
  await store.leaveCall(mara, call.id, m1);
  // m3 joined last: it is the main device now – the same person, no new join.
  assert.deepEqual(tabs.m3.of("promoted"), [{ type: "promoted", peer: newer.me.device }]);
  assert.equal(tabs.m2.of("promoted").length, 0);
  assert.deepEqual(tabs.b1.of("device-promoted"), [{ type: "device-promoted", user: mara.id, peer: newer.me.device }]);
  assert.equal(tabs.m2.of("device-promoted").length, 1);
  for (const t of Object.values(tabs)) assert.equal(t.of("ended").length, 0);
  const view = (await store.callViewOf(call.id))!;
  const her = view.people.filter((p) => p.id === mara.id);
  assert.equal(her.length, 1);
  assert.equal(her[0].joinedAt, joinedAt);
  assert.equal(her[0].moderator, true);
  assert.equal(her[0].media.screen, true);
  assert.equal(her[0].media.mic, false);
  assert.ok(her[0].hand);
  assert.deepEqual(her[0].devices?.map((d) => d.peer), [older.me.device]);
  // The promoted tab is the main one: it renews the person and speaks as her account.
  assert.equal(await store.keepalive(mara, call.id, m3), true);
  assert.equal(await store.keepalive(mara, call.id, m1), false);
  const joinedAgain = await store.joinCall(mara, context, m3, Date.now(), { device: "ask" });
  assert.deepEqual([joinedAgain.me.device, joinedAgain.me.added], [mara.id, false]);
  await store.relaySignal(mara, call.id, m3, { kind: "chat", text: "Jetzt hier" });
  assert.equal(tabs.b1.events.find((e) => e.kind === "chat")?.from, mara.id);
  // Only the leaving device's call token ended; the ring she started goes on.
  assert.deepEqual([await tokenAlive(tokens.m1), await tokenAlive(tokens.m2), await tokenAlive(tokens.m3)], [false, true, true]);
  assert.deepEqual((await ringEnd.openRings(call.id)).map((r) => r.user_id), [gus.id]);
  // The added device leaves alone, then the last one: now she is out, and the ring she started ends.
  await store.leaveCall(mara, call.id, m2);
  assert.deepEqual([await tokenAlive(tokens.m2), await tokenAlive(tokens.m3)], [false, true]);
  await store.leaveCall(mara, call.id, m3);
  assert.equal((await store.callViewOf(call.id))?.people.some((p) => p.id === mara.id), false);
  assert.equal(await tokenAlive(tokens.m3), false);
  assert.deepEqual(await ringEnd.openRings(call.id), []);
  for (const t of Object.values(tabs)) t.stop();
  await store.leaveCall(ben, call.id, b1);
});

test("promotion: a stale main device hands over; a moderator's remove takes every device; without an added device the person drops out", async () => {
  const context = await newPage("Promote stale");
  const t0 = Date.now();
  const m1 = client(),
    b1 = client(),
    b2 = client();
  const { call } = await store.joinCall(mara, context, m1, t0);
  await store.joinCall(ben, context, b1, t0);
  const bensAdded = await store.joinCall(ben, context, b2, t0, { device: "add" });
  const tokens = { b1: await boundToken(ben, context, call.id, b1), b2: await boundToken(ben, context, call.id, b2) };
  // Ben's main device vanishes; his added one keeps going.
  const mid = t0 + store.SEEN_EVERY_MS + 1000,
    late = t0 + store.STALE_MS + 1000;
  await store.keepalive(mara, call.id, m1, mid);
  await store.keepalive(ben, call.id, b2, mid);
  const marasTab = tab(call.id, mara, m1);
  await store.keepalive(mara, call.id, m1, late);
  assert.deepEqual(marasTab.of("device-promoted"), [{ type: "device-promoted", user: ben.id, peer: bensAdded.me.device }]);
  assert.equal((await store.callViewOf(call.id))?.people.some((p) => p.id === ben.id && !p.devices), true);
  // The vanished device's token ended, the promoted one's goes on.
  assert.deepEqual([await tokenAlive(tokens.b1), await tokenAlive(tokens.b2)], [false, true]);
  assert.equal(await store.keepalive(ben, call.id, b2, late), true);
  // Another device beside the promoted one; a moderator removes Ben: all of his devices go, none is promoted.
  const b3 = client();
  await store.joinCall(ben, context, b3, late, { device: "add" });
  const t2 = tab(call.id, ben, b2),
    t3 = tab(call.id, ben, b3);
  await media.removeParticipant(mara, call.id, m1, ben.id);
  assert.equal(t2.of("removed").length, 1);
  assert.equal(t3.of("removed").length, 1);
  assert.equal(t3.of("promoted").length, 0);
  assert.equal(await store.keepalive(ben, call.id, b3, late), false);
  assert.equal(await tokenAlive(tokens.b2), false);
  assert.equal((await store.callViewOf(call.id))?.people.some((p) => p.id === ben.id), false);
  for (const t of [marasTab, t2, t3]) t.stop();
  // Mara alone, without an added device, goes quiet: she is out and the call ends.
  const fresh = await store.joinCall(mara, { ...context }, client(), late + store.STALE_MS + 1000);
  assert.notEqual(fresh.call.id, call.id);
  await store.leaveCall(mara, fresh.call.id, (await one<{ client_id: string }>("SELECT client_id FROM call_members WHERE call_id=? AND user_id=?", fresh.call.id, mara.id))!.client_id);
});
