// Calls without a media server (#952, lib/calls/): the feature switch (off
// until a workspace switches it on), the rights on a page, the relay's
// filtering of signalling, TURN credentials and the size limits.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-calls-"));
process.env.APP_URL = "https://flowplan.example.test";
delete process.env.TURN_URLS;
delete process.env.TURN_SECRET;
delete process.env.STUN_URLS;
const { id, run, one, all } = await import("../lib/db");
const { command, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { storedWorkspaceModules, setWorkspaceModules } = await import("../lib/workspace-modules");
const { pageCallRight } = await import("../lib/calls/rights");
const { callMode, CAMERA_QUALITY, CALL_MAX_PEOPLE, callHasRoom, videoAllowed } = await import("../lib/calls/limits");
const { mediaDirections, sdpSends, refusal, overBudget, signalSchema, SIGNAL_BUDGET } = await import("../lib/calls/signal");
const { iceConfig, iceUrls, turnCredentials, turnTtl, DEFAULT_STUN, isGoogleStun, googleStunUsed } = await import("../lib/calls/turn");
const store = await import("../lib/calls/store");
// The process has just started: whoever is unseen gets time to come back.
const started = Date.now();
const { watchCall } = await import("../lib/calls/hub");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@example.com`);
  return { id: uid, name, email: `${uid}@example.com`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const fails = async (fn: () => unknown, status: number) =>
  assert.rejects(async () => fn(), (e: { status?: number; name?: string }) => e.status === status || (status === 400 && e.name === "ZodError"));

const mara = await user("Mara"),
  ben = await user("Ben"),
  vera = await user("Vera"),
  gus = await user("Gus"),
  out = await user("Olaf"),
  wid = await createWorkspace(mara.id, "Calls"),
  boot = await bootstrap(mara, wid);
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, vera.id, "viewer");
const page = ((await command(mara, { action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, title: "Planning", kind: "whiteboard" })) as { id: string }).id;
// Gus: a guest of the workspace with this one page shared to read.
await run("INSERT INTO members VALUES(?,?,?)", wid, gus.id, "viewer");
await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, gus.id);
await command(mara, { action: "grant.set", resourceId: page, userId: gus.id, role: "viewer" });
const context = { kind: "page" as const, id: page };
const client = () => id();

// A participant's tab: the events its stream receives.
function tab(callId: string, who: Identity, clientId: string) {
  const events: Record<string, unknown>[] = [];
  const stop = watchCall(callId, who.id, clientId, (chunk) => {
    for (const line of chunk.split("\n")) if (line.startsWith("data: ")) events.push(JSON.parse(line.slice(6)));
  });
  return { events, stop, of: (type: string) => events.filter((e) => e.type === type) };
}

const offer = (direction: string) =>
  ["v=0", "o=- 1 2 IN IP4 127.0.0.1", "s=-", "t=0 0", "m=audio 9 UDP/TLS/RTP/SAVPF 111", `a=${direction}`, "m=video 9 UDP/TLS/RTP/SAVPF 96", `a=${direction}`, "m=application 9 UDP/DTLS/SCTP webrtc-datachannel", ""].join("\r\n");

test("the right on a page: comment rights or more speak, readers listen", () => {
  assert.equal(pageCallRight({ role: null, guest: false, commentsOn: true }), null);
  assert.equal(pageCallRight({ role: "owner", guest: false, commentsOn: false }), "speak");
  assert.equal(pageCallRight({ role: "editor", guest: true, commentsOn: false }), "speak");
  assert.equal(pageCallRight({ role: "viewer", guest: false, commentsOn: true }), "speak");
  assert.equal(pageCallRight({ role: "viewer", guest: false, commentsOn: false }), "listen");
  assert.equal(pageCallRight({ role: "viewer", guest: true, commentsOn: true }), "listen");
  assert.equal(pageCallRight({ role: "owner", guest: false, commentsOn: true, readToken: true }), "listen");
});

test("limits: full up to 3, reduced video from 4, audio only from 7, at most 12", () => {
  assert.deepEqual([1, 3, 4, 6, 7, 12].map((n) => callMode(n)), ["full", "full", "reduced", "reduced", "audio", "audio"]);
  assert.ok(CAMERA_QUALITY.reduced!.width < CAMERA_QUALITY.full!.width);
  assert.ok(CAMERA_QUALITY.reduced!.frameRate < CAMERA_QUALITY.full!.frameRate);
  assert.equal(CAMERA_QUALITY.audio, null);
  assert.ok(!videoAllowed("audio") && videoAllowed("reduced"));
  assert.ok(callHasRoom(CALL_MAX_PEOPLE - 1) && !callHasRoom(CALL_MAX_PEOPLE));
});

test("session descriptions: what each section sends, and what a listener may send", () => {
  assert.deepEqual(mediaDirections(offer("recvonly")), [
    { media: "audio", direction: "recvonly" },
    { media: "video", direction: "recvonly" },
  ]);
  // No attribute: the session's, else sendrecv; port 0 is switched off.
  assert.deepEqual(mediaDirections("v=0\nm=audio 9 RTP 0\nm=video 0 RTP 96\na=sendonly\n"), [{ media: "audio", direction: "sendrecv" }]);
  assert.deepEqual(mediaDirections("v=0\na=inactive\nm=audio 9 RTP 0\n"), [{ media: "audio", direction: "inactive" }]);
  assert.ok(sdpSends(offer("sendrecv")) && sdpSends(offer("sendonly")));
  assert.ok(!sdpSends(offer("recvonly")) && !sdpSends(offer("inactive")));
  const to = id();
  const sends = signalSchema.parse({ kind: "answer", to, sdp: offer("sendrecv") });
  const receives = signalSchema.parse({ kind: "answer", to, sdp: offer("recvonly") });
  assert.ok(refusal(sends, "listen", false));
  assert.equal(refusal(receives, "listen", false), null);
  assert.equal(refusal(sends, "listen", true), null);
  assert.equal(refusal(sends, "speak", false), null);
  assert.ok(refusal(signalSchema.parse({ kind: "chat", text: "hi" }), "listen", false));
  assert.equal(refusal(signalSchema.parse({ kind: "reaction", emoji: "👍" }), "listen", false), null);
  assert.ok(refusal(signalSchema.parse({ kind: "pointer", screen: to, x: 0.5, y: 0.5 }), "listen", false));
  // Unknown kinds, other emoji, oversized descriptions and points off the screen are refused.
  for (const bad of [{ kind: "media", to }, { kind: "reaction", emoji: "💩" }, { kind: "offer", to, sdp: "x".repeat(40_000) }, { kind: "pointer", screen: to, x: 2, y: 0 }, { kind: "chat", text: "   " }])
    assert.equal(signalSchema.safeParse(bad).success, false, JSON.stringify(bad).slice(0, 60));
});

test("the relay's budget per sender", () => {
  const times: number[] = [];
  for (let i = 0; i < SIGNAL_BUDGET; i++) assert.equal(overBudget(times, 1000), false);
  assert.equal(overBudget(times, 1000), true);
  // After the window the budget is back.
  assert.equal(overBudget(times, 1000 + 10_001), false);
});

test("Google's STUN server: the default, switched off with none, never when the instance names its own", () => {
  assert.ok(isGoogleStun(DEFAULT_STUN));
  assert.ok(isGoogleStun("stun:stun3.l.google.com:19302"));
  assert.ok(!isGoogleStun("stun:stun.l.google.com.evil.example:19302"));
  assert.ok(!isGoogleStun("stun:turn.example.org:3478"));
  assert.equal(iceConfig({}).googleStun, true, "nothing configured: Google's STUN, and the hint");
  assert.equal(iceConfig({ STUN_URLS: "none" }).googleStun, false);
  assert.equal(iceConfig({ STUN_URLS: "stun:a.example:3478" }).googleStun, false);
  assert.equal(iceConfig({ STUN_URLS: `stun:a.example:3478,${DEFAULT_STUN}` }).googleStun, true, "named explicitly: still Google");
  assert.equal(iceConfig({ TURN_URLS: "turn:t.example:3478", TURN_SECRET: "s" }).googleStun, false, "STUN from the own TURN server");
  // With the media server the browsers use LiveKit's ICE servers.
  assert.equal(googleStunUsed(false, {}), true);
  assert.equal(googleStunUsed(true, {}), false);
  assert.equal(googleStunUsed(false, { STUN_URLS: "none" }), false);
});

test("ICE servers: STUN by default, TURN credentials in coturn's REST style from the secret", () => {
  assert.deepEqual(iceConfig({}).iceServers, [{ urls: [DEFAULT_STUN] }]);
  assert.deepEqual(iceConfig({ STUN_URLS: "none" }).iceServers, []);
  assert.deepEqual(iceConfig({ STUN_URLS: "stun:a.example:3478, http://evil.example, stun:b.example" }).iceServers, [{ urls: ["stun:a.example:3478", "stun:b.example"] }]);
  assert.deepEqual(iceUrls("turn:t.example:3478?transport=udp,turn:user@t.example,turns:t.example:5349,turn:t.example; rm -rf", ["turn", "turns"]), [
    "turn:t.example:3478?transport=udp",
    "turns:t.example:5349",
  ]);
  // Addresses without the secret: no TURN (and no password to hand out).
  const warn = console.warn;
  console.warn = () => {};
  try {
    const noSecret = iceConfig({ TURN_URLS: "turn:t.example:3478" });
    assert.equal(noSecret.turn, false);
    assert.deepEqual(noSecret.iceServers, [{ urls: [DEFAULT_STUN] }]);
  } finally {
    console.warn = warn;
  }
  const now = Date.UTC(2026, 11, 7, 12);
  const config = iceConfig({ TURN_URLS: "turn:t.example:3478?transport=udp,turns:t.example:5349", TURN_SECRET: "s3cret", TURN_TTL: "3600" }, now);
  assert.equal(config.turn, true);
  // STUN from the TURN server itself – no third party then.
  assert.deepEqual(config.iceServers[0], { urls: ["stun:t.example:3478"] });
  const turn = config.iceServers[1];
  assert.deepEqual(turn.urls, ["turn:t.example:3478?transport=udp", "turns:t.example:5349"]);
  const [expiry, nonce] = turn.username!.split(":");
  assert.equal(Number(expiry), Math.floor(now / 1000) + 3600);
  assert.match(nonce, /^[0-9a-f]{16}$/);
  assert.equal(config.expiresAt, Number(expiry) * 1000);
  assert.equal(turn.credential, createHmac("sha1", "s3cret").update(turn.username!).digest("base64"));
  assert.ok(!JSON.stringify(config).includes("s3cret"));
  // A known vector (coturn's turnadmin computes the same).
  assert.deepEqual(turnCredentials("north", 1700000000, "abcd"), { username: "1700000000:abcd", credential: createHmac("sha1", "north").update("1700000000:abcd").digest("base64") });
  assert.equal(turnTtl({}), 43_200);
  assert.equal(turnTtl({ TURN_TTL: "5" }), 600);
  assert.equal(turnTtl({ TURN_TTL: "9999999" }), 172_800);
  assert.equal(turnTtl({ TURN_TTL: "abc" }), 43_200);
});

test("calls are off until the workspace's owners switch them on", async () => {
  assert.ok((await storedWorkspaceModules(wid)).off.includes("calls"));
  await fails(() => store.callState(mara, context), 403);
  await fails(() => store.joinCall(mara, context, client()), 403);
  await fails(() => setWorkspaceModules(ben, { workspaceId: wid, turnOn: ["calls"] }), 403);
  await setWorkspaceModules(mara, { workspaceId: wid, turnOn: ["calls"] });
  assert.ok(!(await storedWorkspaceModules(wid)).off.includes("calls"));
  assert.equal((await one<{ modules_on: string }>("SELECT modules_on FROM workspaces WHERE id=?", wid))!.modules_on, '["calls"]');
  assert.deepEqual(await store.callState(mara, context), { right: "speak", call: null });
});

test("joining: who may start, who listens, who is let speak, and the relay between them", async () => {
  // A listener cannot start a call; people without access learn nothing.
  await fails(() => store.joinCall(gus, context, client()), 403);
  await fails(() => store.callState(out, context), 403);
  // API tokens are refused.
  await fails(() => store.joinCall({ ...mara, apiScope: "write" }, context, client()), 403);

  const mc = client(),
    bc = client(),
    gc = client();
  const started = await store.joinCall(mara, context, mc);
  assert.equal(started.call.people.length, 1);
  assert.equal(started.me.speaker, true);
  assert.ok(started.ice.iceServers.length >= 1);
  const callId = started.call.id;
  const mTab = tab(callId, mara, mc);
  await store.joinCall(ben, context, bc);
  const bTab = tab(callId, ben, bc);
  const guest = await store.joinCall(gus, context, gc);
  assert.equal(guest.right, "listen");
  assert.equal(guest.me.speaker, false);
  const gTab = tab(callId, gus, gc);
  assert.equal((await store.callState(vera, context)).call!.people.length, 3);
  // Whoever has the page open sees the call (with who is in it).
  assert.deepEqual((await store.callState(vera, context)).call!.people.map((p) => p.name), ["Mara", "Ben", "Gus"]);

  // Signalling goes to the one addressed, with the sender from the server.
  await store.relaySignal(mara, callId, mc, { kind: "offer", to: ben.id, sdp: offer("sendrecv") });
  const got = bTab.of("signal").at(-1)!;
  assert.equal(got.from, mara.id);
  assert.equal(got.kind, "offer");
  assert.equal(gTab.of("signal").length, 0);
  // A forged sender in the message is overwritten.
  await store.relaySignal(mara, callId, mc, { kind: "ice", to: ben.id, candidate: null, from: gus.id } as never);
  assert.equal(bTab.of("signal").at(-1)!.from, mara.id);
  // Someone not in the call, or the wrong tab, sends nothing.
  await fails(() => store.relaySignal(vera, callId, client(), { kind: "chat", text: "hi" }), 409);
  await fails(() => store.relaySignal(mara, callId, client(), { kind: "chat", text: "hi" }), 409);
  await fails(() => store.relaySignal(mara, callId, mc, { kind: "offer", to: vera.id, sdp: offer("sendrecv") }), 409);

  // The listener: receive-only answers pass, sending ones do not; no chat, reactions yes.
  await store.relaySignal(gus, callId, gc, { kind: "answer", to: mara.id, sdp: offer("recvonly") });
  await fails(() => store.relaySignal(gus, callId, gc, { kind: "answer", to: mara.id, sdp: offer("sendrecv") }), 403);
  await fails(() => store.relaySignal(gus, callId, gc, { kind: "chat", text: "hello" }), 403);
  await fails(() => store.setMedia(gus, callId, gc, { mic: true, cam: false, screen: false }), 403);
  await store.relaySignal(gus, callId, gc, { kind: "reaction", emoji: "👏" });
  assert.equal(mTab.of("signal").at(-1)!.name, "Gus");
  assert.equal(gTab.of("signal").filter((e) => e.kind === "reaction").length, 0);

  // The chat reaches everyone else and is kept nowhere.
  await store.relaySignal(ben, callId, bc, { kind: "chat", text: "Agenda first" });
  assert.equal(mTab.of("signal").at(-1)!.text, "Agenda first");
  assert.equal(gTab.of("signal").at(-1)!.text, "Agenda first");

  // Hand up; only those who may speak let someone speak.
  await store.raiseHand(gus, callId, gc, true);
  assert.ok((mTab.of("state").at(-1)!.call as { people: { id: string; hand: number | null }[] }).people.find((p) => p.id === gus.id)!.hand);
  await fails(() => store.allowSpeaking(gus, callId, gc, gus.id, true), 403);
  await store.allowSpeaking(ben, callId, bc, gus.id, true);
  const admitted = (mTab.of("state").at(-1)!.call as { people: { id: string; speaker: boolean; admitted: boolean; hand: number | null }[] }).people.find((p) => p.id === gus.id)!;
  assert.deepEqual([admitted.speaker, admitted.admitted, admitted.hand], [true, true, null]);
  await store.relaySignal(gus, callId, gc, { kind: "answer", to: mara.id, sdp: offer("sendrecv") });
  await store.setMedia(gus, callId, gc, { mic: true, cam: false, screen: false });
  // The keepalive keeps being let speak (the right stays "listen").
  assert.equal(await store.keepalive(gus, callId, gc), true);
  await store.relaySignal(gus, callId, gc, { kind: "chat", text: "Thanks" });
  // Taken back: the microphone goes off, sending is refused again.
  await store.allowSpeaking(mara, callId, mc, gus.id, false);
  const back = (mTab.of("state").at(-1)!.call as { people: { id: string; speaker: boolean; media: { mic: boolean } }[] }).people.find((p) => p.id === gus.id)!;
  assert.deepEqual([back.speaker, back.media.mic], [false, false]);
  await fails(() => store.relaySignal(gus, callId, gc, { kind: "answer", to: mara.id, sdp: offer("sendrecv") }), 403);

  // Up to three shared screens at a time (with their sound); pointers only onto a shared screen.
  await fails(() => store.relaySignal(ben, callId, bc, { kind: "pointer", screen: mara.id, x: 0.2, y: 0.3 }), 409);
  await store.setMedia(mara, callId, mc, { mic: true, cam: true, screen: true, screenAudio: true, screenStream: "screen-1" });
  const sharing = (mTab.of("state").at(-1)!.call as { people: { id: string; media: { screenAudio?: boolean } }[] }).people.find((p) => p.id === mara.id)!;
  assert.equal(sharing.media.screenAudio, true);
  await store.setMedia(ben, callId, bc, { mic: true, cam: false, screen: true });
  // A third share (Gus, as the database has it) and a fourth person: refused.
  const vc = client();
  await run("UPDATE call_members SET media=? WHERE call_id=? AND user_id=?", JSON.stringify({ mic: false, cam: false, screen: true }), callId, gus.id);
  await run("INSERT INTO call_members(call_id,user_id,client_id,joined_at,seen_at,speaker,media) VALUES(?,?,?,?,?,1,NULL)", callId, vera.id, vc, Date.now(), Date.now());
  await fails(() => store.setMedia(vera, callId, vc, { mic: false, cam: false, screen: true }), 409);
  // Those sharing already change their media freely.
  await store.setMedia(ben, callId, bc, { mic: false, cam: false, screen: true });
  await run("DELETE FROM call_members WHERE call_id=? AND user_id=?", callId, vera.id);
  await run("UPDATE call_members SET media=NULL WHERE call_id=? AND user_id=?", callId, gus.id);
  await store.setMedia(ben, callId, bc, { mic: true, cam: false, screen: false });
  // The others point only once the sharer lets them ("Andere dürfen zeigen"); the sharer always.
  await fails(() => store.relaySignal(ben, callId, bc, { kind: "pointer", screen: mara.id, x: 0.2, y: 0.3, mark: true }), 403);
  await store.relaySignal(mara, callId, mc, { kind: "pointer", screen: mara.id, x: 0.4, y: 0.4 });
  await store.setMedia(mara, callId, mc, { mic: true, cam: true, screen: true, screenAudio: true, screenStream: "screen-1", pointers: true });
  await store.relaySignal(ben, callId, bc, { kind: "pointer", screen: mara.id, x: 0.2, y: 0.3, mark: true });
  assert.deepEqual([mTab.of("signal").at(-1)!.x, mTab.of("signal").at(-1)!.name], [0.2, "Ben"]);

  // Another tab of the same person takes the place; the old one hears it.
  const mc2 = client();
  await store.joinCall(mara, context, mc2);
  assert.equal(mTab.of("replaced").length, 1);
  assert.equal(await store.keepalive(mara, callId, mc), false);
  assert.equal((await store.callState(vera, context)).call!.people.length, 3);

  // Losing access ends one's part at the next keepalive.
  await run("DELETE FROM grants WHERE resource_id=? AND user_id=?", page, gus.id);
  assert.equal(await store.keepalive(gus, callId, gc), false);
  assert.deepEqual((await store.callState(vera, context)).call!.people.map((p) => p.id).sort(), [mara.id, ben.id].sort());

  // A tab that went quiet drops out; the last one leaving ends the call.
  await run("UPDATE call_members SET seen_at=? WHERE call_id=? AND user_id=?", Date.now() - 10 * 60_000, callId, ben.id);
  assert.equal((await store.callState(vera, context)).call!.people.length, 1);
  await store.leaveCall(mara, callId, mc2);
  assert.equal((await store.callState(vera, context)).call, null);
  assert.equal(await one("SELECT 1 FROM calls WHERE id=?", callId), undefined);
  assert.equal(await one("SELECT 1 FROM call_members WHERE call_id=?", callId), undefined);
  assert.ok(bTab.of("ended").length >= 1);
  for (const t of [mTab, bTab, gTab]) t.stop();
});

test("after a restart nobody is put out before they could come back; who was gone long before is", async () => {
  // Seen until 30 s ago, the server away for a minute: they stay until STALE_MS after its start.
  const at = 1_000_000_000;
  assert.equal(store.staleBefore(at + 5000, at), at - 150_000);
  assert.equal(store.staleBefore(at + store.STALE_MS - 1, at), at - 150_000);
  assert.equal(store.staleBefore(at + store.STALE_MS, at), at);
  assert.equal(store.staleBefore(at + 3600_000, at), at + 3600_000 - store.STALE_MS);
  // The build loads the module more than once: a copy loaded an hour later is no start.
  const clock = Date.now;
  Date.now = () => clock() + 3600_000;
  try {
    const copy = `${new URL("../lib/calls/store.ts", import.meta.url).href}?copy`;
    const later = (await import(copy)) as typeof store;
    assert.notEqual(later, store);
    assert.equal(later.staleBefore(started + 3600_000), started + 3600_000 - store.STALE_MS);
  } finally {
    Date.now = clock;
  }

  const [mc, bc, vc] = [client(), client(), client()];
  const callId = (await store.joinCall(mara, context, mc)).call.id;
  await store.joinCall(ben, context, bc);
  await store.joinCall(vera, context, vc);
  const there = async () => (await all<{ user_id: string }>("SELECT user_id FROM call_members WHERE call_id=?", callId)).map((m) => m.user_id).sort();
  await run("UPDATE call_members SET seen_at=? WHERE call_id=?", started - 100_000, callId);
  await run("UPDATE call_members SET seen_at=? WHERE call_id=? AND user_id=?", started - 10 * 60_000, callId, vera.id);
  // The first one back: Ben is still on his way, Vera had left without a word.
  assert.equal(await store.keepalive(mara, callId, mc, started + 30_000), true);
  assert.deepEqual(await there(), [mara.id, ben.id].sort());
  // He never came: out as usual.
  await store.keepalive(mara, callId, mc, started + 200_000);
  assert.deepEqual(await there(), [mara.id]);

  // Coming back by itself: only into this call, never a new one.
  assert.equal((await store.joinCall(ben, context, bc, Date.now(), { device: "ask", call: callId })).call.id, callId);
  await store.leaveCall(ben, callId, bc);
  await store.leaveCall(mara, callId, mc);
  await fails(() => store.joinCall(ben, context, bc, Date.now(), { device: "ask", call: callId }), 404);
  assert.equal(await one("SELECT 1 FROM calls WHERE context_id=?", page), undefined);
  const next = (await store.joinCall(mara, context, mc)).call.id;
  await fails(() => store.joinCall(ben, context, bc, Date.now(), { device: "ask", call: callId }), 404);
  await store.leaveCall(mara, next, mc);
});

test("an opened event stream first says how the call is now", async () => {
  const [mc, bc] = [client(), client()];
  const callId = (await store.joinCall(mara, context, mc)).call.id;
  await store.joinCall(ben, context, bc);
  const heard: { type: string; call?: { people: unknown[] } }[] = [];
  const read = (chunk: string) => void heard.push(JSON.parse(chunk.replace(/^data: /, "")));
  const stop = store.followCall(callId, mara.id, mc, read);
  await store.callViewOf(callId);
  for (let i = 0; i < 200 && heard.length < 2; i++) await new Promise((done) => setImmediate(done));
  assert.deepEqual(
    heard.map((e) => [e.type, e.call?.people.length]),
    [
      ["ready", undefined],
      ["state", 2],
    ],
  );
  await store.setMedia(ben, callId, bc, { mic: true, cam: false, screen: false });
  assert.equal(heard.at(-1)!.type, "state");
  stop();
  const count = heard.length;
  await store.leaveCall(ben, callId, bc);
  assert.equal(heard.length, count, "a closed stream hears nothing more");
  await store.leaveCall(mara, callId, mc);
});

test("a full call, audio only from 7, and ringing only people with access", async () => {
  const people: Identity[] = [];
  for (let i = 0; i < 12; i++) {
    const p = await user(`P${i}`);
    await run("INSERT INTO members VALUES(?,?,?)", wid, p.id, "editor");
    people.push(p);
  }
  const clients = new Map<string, string>();
  for (const p of people.slice(0, 7)) {
    const c = client();
    clients.set(p.id, c);
    await store.joinCall(p, context, c);
  }
  const state = await store.callState(mara, context);
  assert.equal(state.call!.mode, "audio");
  const first = people[0];
  await fails(() => store.setMedia(first, state.call!.id, clients.get(first.id)!, { mic: true, cam: true, screen: false }), 409);
  await store.setMedia(first, state.call!.id, clients.get(first.id)!, { mic: true, cam: false, screen: false });
  for (const p of people.slice(7)) await store.joinCall(p, context, client());
  await fails(() => store.joinCall(mara, context, client()), 409);

  // Ringing: the outsider and those already in the call are left out; the
  // hook (a push, a notification – the chat and app add theirs) hears it.
  const heard: { to: string[]; by: string; context: string }[] = [];
  const forget = store.registerCallRingHook("test", (ring) => void heard.push({ to: ring.to, by: ring.by.name, context: `${ring.context.kind}:${ring.context.id}` }));
  const rung = await store.ringCall(first, state.call!.id, clients.get(first.id)!, [mara.id, out.id, people[1].id]);
  assert.equal(rung.rung, 1);
  assert.deepEqual(heard, [{ to: [mara.id], by: "P0", context: `page:${page}` }]);
  // Not twice within the gap; listeners may not ring.
  assert.equal((await store.ringCall(first, state.call!.id, clients.get(first.id)!, [mara.id])).rung, 0);
  forget();
});

test("failed connections are counted per day, once per pair, only by participants – nothing personal", async () => {
  const { noteCallFailure, callFailures } = await import("../lib/calls/failures");
  const a = await user("Fa"),
    b = await user("Fb");
  for (const p of [a, b]) await run("INSERT INTO members VALUES(?,?,?)", wid, p.id, "editor");
  const other = ((await command(mara, { action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, title: "Failures" })) as { id: string }).id;
  const ac = client(),
    bc = client();
  const { call } = await store.joinCall(a, { kind: "page", id: other }, ac);
  await store.joinCall(b, { kind: "page", id: other }, bc);
  const before = await callFailures();
  assert.equal(await noteCallFailure(a, call.id, ac, b.id), true);
  // The other side of the same pair, and again: counted once.
  assert.equal(await noteCallFailure(b, call.id, bc, a.id), false);
  assert.equal(await noteCallFailure(a, call.id, ac, b.id), false);
  // Not in the call, or a peer who is not: nothing.
  await fails(() => noteCallFailure(vera, call.id, client(), a.id), 409);
  assert.equal(await noteCallFailure(a, call.id, ac, vera.id), false);
  assert.equal(await callFailures(), before + 1);
  const stored = (await one<{ value: string }>("SELECT value FROM instance_settings WHERE key='calls-failures'"))!.value;
  assert.match(stored, /^\{"\d{4}-\d{2}-\d{2}":\d+\}$/, "only a count per day");
  // Older than the window: not counted.
  assert.equal(await callFailures(Date.now() + 8 * 86_400_000), 0);
});

test("camera, microphone and screen are allowed for Flowplan itself only, never for frames", async () => {
  const { readFileSync } = await import("node:fs");
  const config = readFileSync("next.config.ts", "utf8");
  assert.match(config, /const PERMISSIONS_POLICY = "camera=\(self\), microphone=\(self\), display-capture=\(self\)";/);
  assert.match(config, /\{ key: "Permissions-Policy", value: PERMISSIONS_POLICY \}/);
});

test("the workspace's live signal: who may read the page hears of its call; a ring reaches only its person", async () => {
  const { watchWorkspace, tick, callsChanged, ringPeople } = await import("../lib/workspace-live");
  const listen = (person: Identity) => {
    const got: Record<string, unknown>[] = [];
    const stop = watchWorkspace(person, wid, (event) => got.push(JSON.parse(event.replace(/^data: /, "").trim())));
    return { got, stop };
  };
  const v = listen(vera),
    o = listen(out);
  await tick();
  callsChanged([`page:${page}`, "page:not-an-id"]);
  ringPeople([{ to: vera.id, call: id(), context: `page:${page}`, by: "Mara", at: 1 }]);
  await tick();
  assert.deepEqual(v.got.find((e) => e.type === "changed"), { type: "changed", parts: ["calls"], calls: [`page:${page}`] });
  assert.equal(v.got.filter((e) => e.type === "ring").length, 1);
  assert.equal((v.got.find((e) => e.type === "ring") as { by: string }).by, "Mara");
  // Olaf is no member: neither the call nor the ring.
  assert.deepEqual(o.got.filter((e) => e.type !== "ready"), []);
  v.stop();
  o.stop();
});

test("a refusal thrown by another copy of lib/auth (the server rendering's bundle) stays a refusal", async () => {
  const { contextAccess, contextRight, registerCallContext } = await import("../lib/calls/rights");
  const { HttpError } = await import("../lib/auth");
  // The resolvers are shared on globalThis by every copy of lib/calls/rights.
  const resolvers = (globalThis as { flowplanCallContexts?: Map<string, unknown> }).flowplanCallContexts!;
  const before = resolvers.get("direct");
  class OtherHttpError extends Error {
    constructor(
      public status: number,
      message: string,
    ) {
      super(message);
    }
  }
  const direct = { kind: "direct" as const, id: id() };
  try {
    registerCallContext("direct", async () => {
      throw new OtherHttpError(404, "Seite nicht gefunden.");
    });
    assert.equal(await contextRight(mara, direct), null);
    await assert.rejects(contextAccess(mara, direct), (e) => e instanceof HttpError && e.status === 404 && e.message === "Seite nicht gefunden.");
    // Anything else is still an error.
    registerCallContext("direct", async () => {
      throw new Error("broken");
    });
    await assert.rejects(contextRight(mara, direct), /broken/);
  } finally {
    if (before) resolvers.set("direct", before);
    else resolvers.delete("direct");
  }
});
