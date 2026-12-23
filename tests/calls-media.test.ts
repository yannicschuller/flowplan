// The media server of calls (#954, modules/calls/): LiveKit tokens and their
// grants per role, the webhook's signature, recording consent, retention,
// breakout rooms, webinars and their Q&A, moderation, the choice of speech
// recognition, the call limits and the content security policy. LiveKit
// itself is a local stand-in (setMediaServerApi), Whisper a local HTTP
// server; keys are made up at runtime. Never the network.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JsonMembers } from "../modules/shared/json-value";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
import { tcpAddress } from "./helpers/tcp-address";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-calls-media-"));
process.env.APP_URL = "https://flowplan.example.test";
for (const key of ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "LIVEKIT_API_URL", "LIVEKIT_EGRESS", "LIVEKIT_EGRESS_DIR", "CALLS_MAX_PARTICIPANTS", "WHISPER_URL", "WHISPER_API_KEY", "CALLS_WHISPER_URL", "CALLS_TRANSCRIBE_URL", "CALLS_TRANSCRIBE_API_KEY", "FLOWPLAN_AI"]) delete process.env[key];
const API_KEY = `key-${randomBytes(6).toString("hex")}`;
const API_SECRET = randomBytes(24).toString("hex");
const EGRESS_DIR = mkdtempSync(join(tmpdir(), "flowplan-egress-"));
function mediaServerOn() {
  process.env.LIVEKIT_URL = "wss://livekit.example.test";
  process.env.LIVEKIT_API_KEY = API_KEY;
  process.env.LIVEKIT_API_SECRET = API_SECRET;
  process.env.LIVEKIT_EGRESS = "on";
  process.env.LIVEKIT_EGRESS_DIR = EGRESS_DIR;
}
function mediaServerOff() {
  for (const key of ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "LIVEKIT_EGRESS", "LIVEKIT_EGRESS_DIR"]) delete process.env[key];
}

const { AccessToken, TokenVerifier, TrackSource } = await import("livekit-server-sdk");
const { id, run, one, all } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { setWorkspaceModules } = await import("../modules/feature-modules/workspace-modules");
const config = await import("../modules/instance/media-config");
const livekit = await import("../modules/calls/livekit");
const mediaServerApi = await import("../modules/instance/media-server-api");
const rules = await import("../modules/calls/media-rules");
const transcription = await import("../modules/shared/call-transcription");
const store = await import("../modules/calls/store");
const media = await import("../modules/calls/media");
const recording = await import("../modules/calls/recording");
const { watchCall } = await import("../modules/calls/hub");
const { contentSecurityPolicy } = await import("../proxy");
const { saveInstanceSettings } = await import("../modules/instance/instance-settings");

// LiveKit's server API, as a stand-in that notes what it was asked.
const asked: string[] = [];
let egressN = 0;
livekit.setMediaServerApi({
  async setPublish(room, identity, speaker) {
    asked.push(`publish ${room} ${identity} ${speaker}`);
  },
  async remove(room, identity) {
    asked.push(`remove ${room} ${identity}`);
  },
  async muteAll(room, except) {
    asked.push(`mute ${room} ${except}`);
  },
  async startRecording(room, file, audioOnly) {
    asked.push(`record ${room} ${file} ${audioOnly}`);
    return { egressId: `EG_${++egressN}` };
  },
  async stopRecording(egressId) {
    asked.push(`stop ${egressId}`);
  },
  async ping() {
    return { rooms: 1 };
  },
});

// A Whisper service on this machine.
let whisperRequests = 0;
const whisper: Server = createServer((req, res) => {
  let size = 0;
  req.on("data", (c: Buffer) => (size += c.length));
  req.on("end", () => {
    whisperRequests++;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ text: "Hallo zusammen. Wir planen den Start.", duration: 12, segments: [{ start: 0, end: 4, text: "Hallo zusammen." }, { start: 4, end: 12, text: `Wir planen den Start (${size > 0 ? "mit Ton" : "leer"}).` }] }));
  });
});
await new Promise<void>((resolve) => whisper.listen(0, "127.0.0.1", resolve));
const whisperUrl = `http://127.0.0.1:${tcpAddress(whisper.address()).port}`;
after(() => whisper.close());

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@example.com`);
  return { id: uid, name, email: `${uid}@example.com`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const fails = async <Result>(fn: () => Result, status: number) =>
  assert.rejects(async () => fn(), (e: { status?: number; name?: string }) => e.status === status || (status === 400 && e.name === "ZodError"));
const client = () => id();
function tab(callId: string, who: Identity, clientId: string) {
  const events: { type: string }[] = [];
  const stop = watchCall(callId, who.id, clientId, (chunk) => {
    for (const line of chunk.split("\n")) if (line.startsWith("data: ")) events.push(JSON.parse(line.slice(6)));
  });
  return { events, stop, of: (type: string) => events.filter((e) => e.type === type) };
}

const mara = await user("Mara"),
  ben = await user("Ben"),
  vera = await user("Vera"),
  ida = await user("Ida"),
  wid = await createWorkspace(mara.id, "Media"),
  boot = await bootstrap(mara, wid);
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, vera.id, "viewer");
await run("INSERT INTO members VALUES(?,?,?)", wid, ida.id, "viewer");
await setWorkspaceModules(mara, { workspaceId: wid, turnOn: ["calls"] });
// Without comments, readers (Vera, Ida) listen in calls; editors speak.
await setWorkspaceModules(mara, { workspaceId: wid, turnOff: ["comments"] });
const newPage = async (title: string) => createdResult(await command(mara, { action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, title })).id;

// ---- Configuration ----

test("the media server needs all three variables; the limits and the policy follow it", () => {
  assert.equal(config.mediaServerConfig({}), null);
  assert.equal(config.mediaServerConfig({ LIVEKIT_URL: "wss://lk.example.test", LIVEKIT_API_KEY: "k" }), null);
  assert.equal(config.mediaServerConfig({ LIVEKIT_URL: "https://lk.example.test", LIVEKIT_API_KEY: "k", LIVEKIT_API_SECRET: "s" }), null, "only ws(s)");
  assert.equal(config.mediaServerConfig({ LIVEKIT_URL: "ws://lk.example.test", LIVEKIT_API_KEY: "k", LIVEKIT_API_SECRET: "s" }), null, "plain ws only locally");
  const c = config.mediaServerConfig({ LIVEKIT_URL: "wss://lk.example.test/", LIVEKIT_API_KEY: "k", LIVEKIT_API_SECRET: "s" })!;
  assert.equal(c.url, "wss://lk.example.test");
  assert.equal(c.apiUrl, "https://lk.example.test");
  assert.equal(c.egress, null);
  assert.equal(config.mediaServerConfig({ LIVEKIT_URL: "ws://localhost:7880", LIVEKIT_API_KEY: "k", LIVEKIT_API_SECRET: "s", LIVEKIT_API_URL: "http://livekit:7880", LIVEKIT_EGRESS: "on", LIVEKIT_EGRESS_DIR: "/rec" })!.egress?.path, "/out");
  // Without: the mesh's 12; with: 100 or the setting, within bounds.
  assert.equal(config.callMaxPeople({}), 12);
  const on = { LIVEKIT_URL: "wss://lk.example.test", LIVEKIT_API_KEY: "k", LIVEKIT_API_SECRET: "s" };
  assert.equal(config.callMaxPeople(on), 100);
  assert.equal(config.callMaxPeople({ ...on, CALLS_MAX_PARTICIPANTS: "250" }), 250);
  assert.equal(config.callMaxPeople({ ...on, CALLS_MAX_PARTICIPANTS: "1" }), 2);
  assert.equal(config.callMaxPeople({ ...on, CALLS_MAX_PARTICIPANTS: "999999" }), 5000);
  assert.deepEqual(config.callFeatures({}), { mediaServer: false, maxPeople: 12, recording: false, breakouts: true, webinar: false });
  assert.deepEqual(config.mediaServerOrigins(on), ["wss://lk.example.test", "https://lk.example.test"]);
  // connect-src names LiveKit only when it is configured.
  mediaServerOff();
  assert.doesNotMatch(contentSecurityPolicy("n", false), /livekit/);
  mediaServerOn();
  assert.match(contentSecurityPolicy("n", false), /connect-src 'self' wss:\/\/livekit\.example\.test https:\/\/livekit\.example\.test;/);
  mediaServerOff();
});

test("token grants: speakers publish, listeners only subscribe; one room, short-lived", async () => {
  const speaker = livekit.livekitGrant({ room: "r", speaker: true });
  const listener = livekit.livekitGrant({ room: "r", speaker: false });
  assert.equal(speaker.canPublish, true);
  assert.deepEqual(speaker.canPublishSources, [TrackSource.MICROPHONE, TrackSource.CAMERA, TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO]);
  assert.equal(listener.canPublish, false);
  assert.deepEqual(listener.canPublishSources, []);
  for (const g of [speaker, listener]) {
    assert.equal(g.canSubscribe, true);
    assert.equal(g.roomJoin, true);
    // Nothing beyond the call: no admin, recording, data or room list.
    for (const key of ["roomAdmin", "roomCreate", "roomRecord", "roomList", "canPublishData", "canUpdateOwnMetadata", "hidden", "recorder"] as const) assert.equal(g[key], false, key);
  }
  mediaServerOn();
  const jwt = await livekit.livekitToken({ room: "call-1", speaker: false, identity: ben.id, name: "Ben" });
  const claims = await new TokenVerifier(API_KEY, API_SECRET).verify(jwt);
  assert.equal(claims.sub, ben.id);
  assert.equal(claims.name, "Ben");
  assert.equal(claims.video?.room, "call-1");
  assert.equal(claims.video?.canPublish, false);
  assert.ok(claims.exp! - claims.nbf! <= livekit.TOKEN_TTL_SECONDS + 1);
  await assert.rejects(new TokenVerifier(API_KEY, "another-secret-that-is-long-enough").verify(jwt));
  mediaServerOff();
  // Rooms: the call's id, breakout rooms numbered.
  const callId = id();
  assert.equal(livekit.roomName(callId), callId);
  assert.deepEqual(livekit.parseRoomName(livekit.roomName(callId, 3)), { callId, breakout: 3 });
  assert.equal(livekit.parseRoomName("other"), null);
});

async function signed(body: string, secret = API_SECRET, hashOf = body) {
  const at = new AccessToken(API_KEY, secret);
  at.sha256 = createHash("sha256").update(hashOf).digest("base64");
  return await at.toJwt();
}
test("webhooks: only with a valid signature over this very body", async () => {
  mediaServerOn();
  const body = JSON.stringify({ event: "room_finished", room: { name: "x" }, createdAt: "1700000000" });
  const event = await livekit.receiveMediaWebhook(body, await signed(body));
  assert.equal(event.event, "room_finished");
  assert.equal(event.room, "x");
  await assert.rejects(livekit.receiveMediaWebhook(body, null));
  await assert.rejects(livekit.receiveMediaWebhook(body, await signed(body, randomBytes(24).toString("hex"))));
  await assert.rejects(livekit.receiveMediaWebhook(body.replace("x", "y"), await signed(body)));
  // The route: 401 for a bad signature, 404 without a media server.
  const { POST } = await import("../app/api/webhooks/livekit/handler");
  const post = (auth: string) => POST(new Request("https://flowplan.example.test/api/webhooks/livekit", { method: "POST", body, headers: { authorization: auth, "content-type": "application/webhook+json" } }));
  assert.equal((await post(await signed(body))).status, 200);
  assert.equal((await post("nonsense")).status, 401);
  mediaServerOff();
  assert.equal((await post(await signed(body))).status, 404);
});

test("instances sharing a LiveKit keep apart by LIVEKIT_ROOM_PREFIX", async () => {
  mediaServerOn();
  // What LiveKit is asked, over HTTP.
  const calls: { path: string; body: JsonMembers }[] = [];
  const callId = id();
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    calls.push({ path: req.url!.split("/").at(-1)!, body: JSON.parse(body || "{}") });
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(req.url!.endsWith("ListRooms") ? { rooms: [{ name: callId }, { name: `beta.${callId}` }] } : { participants: [] }));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  process.env.LIVEKIT_API_URL = `http://127.0.0.1:${tcpAddress(server.address()).port}`;
  const hook = async (room: string) => {
    const body = JSON.stringify({ event: "participant_joined", room: { name: room }, participant: { identity: "stranger" } });
    return await livekit.receiveMediaWebhook(body, await signed(body));
  };
  try {
    // The one without a prefix: the other's rooms are none of its calls.
    asked.length = 0;
    assert.deepEqual(await recording.onMediaEvent(await hook(`beta.${callId}`)), { handled: false });
    assert.deepEqual(await recording.onMediaEvent(await hook(`beta.share.${id()}`)), { handled: false });
    assert.deepEqual(asked, []);
    // Its own strangers are still put out.
    await recording.onMediaEvent(await hook(callId));
    assert.deepEqual(asked, [`remove ${callId} stranger`]);

    process.env.LIVEKIT_ROOM_PREFIX = "beta";
    const claims = await new TokenVerifier(API_KEY, API_SECRET).verify(await livekit.livekitToken({ room: callId, speaker: true, identity: "a", name: "A" }));
    assert.equal(claims.video?.room, `beta.${callId}`);
    assert.equal((await hook(`beta.${callId}.2`)).room, `${callId}.2`);
    assert.equal((await hook(callId)).room, null);
    const api = mediaServerApi.realApi(config.mediaServerConfig()!);
    await api.remove(callId, "a");
    await api.setPublish(callId, "a", false);
    await api.muteAll(callId, "a");
    await api.mute!(callId, "a");
    await api.startRecording(callId, "x.mp4", false);
    assert.deepEqual(calls.map((c) => [c.path, c.body.room ?? c.body.roomName ?? c.body.room_name]), [
      ["RemoveParticipant", `beta.${callId}`],
      ["UpdateParticipant", `beta.${callId}`],
      ["ListParticipants", `beta.${callId}`],
      ["GetParticipant", `beta.${callId}`],
      ["StartRoomCompositeEgress", `beta.${callId}`],
    ]);
    assert.deepEqual(await api.ping(), { rooms: 1 });
    // Names that could be taken for a call or a shared screen do nothing.
    for (const bad of ["share", "Beta", "a.b", "1a", id(), "x".repeat(31)]) assert.equal(config.mediaRoomPrefix({ LIVEKIT_ROOM_PREFIX: bad }), "", bad);
  } finally {
    delete process.env.LIVEKIT_ROOM_PREFIX;
    delete process.env.LIVEKIT_API_URL;
    mediaServerOff();
    server.close();
  }
});

test("speech recognition: local, external or off – chosen by the administrators", () => {
  assert.equal(transcription.effectiveTranscription(null, {}), "off");
  assert.equal(transcription.callTranscriber(null, {}), null);
  const local = { CALLS_WHISPER_URL: "http://whisper:8000" };
  assert.equal(transcription.effectiveTranscription(null, local), "local");
  assert.deepEqual(transcription.callTranscriber(null, local), { kind: "local", url: "http://whisper:8000", model: "Systran/faster-whisper-small", uploadMaxBytes: 0 });
  // The instance's Whisper counts as local only without a key or a cloud host.
  assert.equal(transcription.localTranscriber({ WHISPER_URL: "http://speaches:8000" })?.url, "http://speaches:8000");
  assert.equal(transcription.localTranscriber({ WHISPER_URL: "https://api.openai.com" }), null);
  assert.equal(transcription.localTranscriber({ WHISPER_URL: "http://w:8000", WHISPER_API_KEY: "x" }), null);
  // External: https only, its own key and model.
  assert.equal(transcription.externalTranscriber({ CALLS_TRANSCRIBE_URL: "http://plain.example.test" }), null);
  const ext = transcription.callTranscriber("external", { CALLS_TRANSCRIBE_URL: "https://stt.example.test", CALLS_TRANSCRIBE_API_KEY: "k" })!;
  assert.equal(ext.kind, "external");
  assert.equal(ext.model, "whisper-1");
  assert.ok(ext.uploadMaxBytes > 20 * 1024 * 1024);
  // Chosen but not configured, or switched off: none.
  assert.equal(transcription.callTranscriber("external", local), null);
  assert.equal(transcription.callTranscriber("off", local), null);
});

// ---- Rules ----

test("consent: everyone present agrees; one no or the time ends it; leavers do not count", () => {
  const t0 = 1_000_000;
  const yes = new Map([["a", true]]);
  assert.equal(rules.consentOutcome(["a", "b"], yes, t0, t0 + 1000), "pending");
  assert.equal(rules.consentOutcome(["a"], yes, t0, t0 + 1000), "agreed", "b left");
  assert.equal(rules.consentOutcome(["a", "b"], new Map([["a", true], ["b", false]]), t0, t0), "declined");
  assert.equal(rules.consentOutcome(["a", "b"], yes, t0, t0 + rules.CONSENT_MS), "expired");
  assert.equal(rules.consentOutcome([], yes, t0, t0), "pending");
  assert.ok(rules.joinNeedsConsent("consent") && rules.joinNeedsConsent("recording"));
  assert.ok(!rules.joinNeedsConsent("processing") && !rules.joinNeedsConsent(null));
});

test("retention: deleted after the set days, kept with 0", () => {
  const end = Date.UTC(2026, 0, 1);
  assert.equal(rules.recordingDeleteAt(end, null), end + 30 * 86_400_000);
  assert.equal(rules.recordingDeleteAt(end, 7), end + 7 * 86_400_000);
  assert.equal(rules.recordingDeleteAt(end, 0), null);
  assert.equal(rules.recordingDeleteAt(end, 99_999), end + 3650 * 86_400_000);
  assert.ok(rules.recordingExpired(end, end));
  assert.ok(!rules.recordingExpired(null, end * 2));
});

test("breakout assignment: even rooms, moderators stay, manual as given", () => {
  const people = Array.from({ length: 11 }, (_, i) => `p${i}`);
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const auto = rules.assignBreakouts({ people, rooms: 3, mode: "auto", keep: ["p0"], random });
  assert.equal(auto.get("p0"), 0);
  const sizes = [1, 2, 3].map((r) => [...auto.values()].filter((v) => v === r).length);
  assert.deepEqual(sizes.toSorted(), [3, 3, 4]);
  const manual = rules.assignBreakouts({ people: ["a", "b", "c"], rooms: 2, mode: "manual", manual: { a: 2, b: 9 } });
  assert.deepEqual([...manual], [["a", 2], ["b", 0], ["c", 0]]);
  assert.equal(rules.assignBreakouts({ people: ["a"], rooms: 99, mode: "auto" }).get("a"), 1);
  assert.equal(rules.breakoutEndsAt(0, 10), 600_000);
  assert.equal(rules.breakoutEndsAt(0, 0), null);
  assert.equal(rules.breakoutEndsAt(0, 10_000), 240 * 60_000);
});

test("webinar roles: only the starter and those on stage send; moderators by context", () => {
  const base = { right: "speak" as const, starter: false, admitted: false };
  assert.equal(rules.speakerLevel({ ...base, webinar: false }), rules.BY_RIGHT);
  assert.equal(rules.speakerLevel({ ...base, webinar: true }), rules.LISTENS, "commenters watch in a webinar");
  assert.equal(rules.speakerLevel({ ...base, webinar: true, starter: true }), rules.BY_RIGHT);
  assert.equal(rules.speakerLevel({ ...base, webinar: true, admitted: true }), rules.ADMITTED);
  assert.equal(rules.speakerLevel({ ...base, right: "listen", webinar: false }), rules.LISTENS);
  assert.ok(rules.isModerator({ starter: true, moderate: false, right: "speak" }));
  assert.ok(rules.isModerator({ starter: false, moderate: true, right: "speak" }));
  assert.ok(!rules.isModerator({ starter: false, moderate: false, right: "speak" }));
  assert.ok(!rules.isModerator({ starter: false, moderate: true, right: "listen" }));
  const q = (votes: number, at: number, answered = false) => ({ votes, at, answered });
  assert.deepEqual(rules.orderQuestions([q(1, 1), q(5, 2, true), q(3, 3), q(3, 0)]), [q(3, 0), q(3, 3), q(1, 1), q(5, 2, true)]);
});

// ---- A call with the media server ----

test("with LiveKit: a token per person and room, limits rise, rights follow the call", async () => {
  mediaServerOn();
  const page = await newPage("Big call");
  const ctx = { kind: "page" as const, id: page };
  const mc = client();
  const joined = await store.joinCall(mara, ctx, mc);
  assert.equal(joined.media.kind, "livekit");
  assert.equal(joined.call.media, "livekit");
  assert.equal(joined.call.features.maxPeople, 100);
  assert.ok(joined.me.moderator, "the starter moderates");
  if (joined.media.kind !== "livekit") return;
  assert.equal(joined.media.room, joined.call.id);
  const claims = await new TokenVerifier(API_KEY, API_SECRET).verify(joined.media.token);
  assert.equal(claims.video?.canPublish, true);
  // A reader listens: subscribe-only.
  const vc = client();
  const vj = await store.joinCall(vera, ctx, vc);
  assert.ok(!vj.me.speaker && !vj.me.moderator);
  if (vj.media.kind !== "livekit") return;
  assert.equal((await new TokenVerifier(API_KEY, API_SECRET).verify(vj.media.token)).video?.canPublish, false);
  // Let speak: LiveKit is told at once.
  asked.length = 0;
  await store.allowSpeaking(mara, joined.call.id, mc, vera.id, true);
  assert.deepEqual(asked, [`publish ${joined.call.id} ${vera.id} true`]);
  const fresh = await store.mediaToken(vera, joined.call.id, vc);
  assert.equal(fresh.kind === "livekit" && (await new TokenVerifier(API_KEY, API_SECRET).verify(fresh.token)).video?.canPublish, true);
  // Video stays on at sizes the mesh would make audio only.
  assert.equal(joined.call.mode, "full");
  // Someone in a room without being in the call is put out (webhook).
  asked.length = 0;
  const intruder = await recording.onMediaEvent({ event: "participant_joined", room: joined.call.id, identity: ida.id, egress: null, createdAt: 0 });
  assert.deepEqual(intruder, { handled: true, removed: true });
  assert.deepEqual(asked, [`remove ${joined.call.id} ${ida.id}`]);
  await store.leaveCall(vera, joined.call.id, vc);
  await store.leaveCall(mara, joined.call.id, mc);
  mediaServerOff();
});

test("moderation: mute everyone, lower hands, remove someone for the rest of the call", async () => {
  mediaServerOn();
  const page = await newPage("Moderated");
  const ctx = { kind: "page" as const, id: page };
  const mc = client(),
    bc = client(),
    vc = client();
  const { call } = await store.joinCall(mara, ctx, mc);
  await store.joinCall(ben, ctx, bc);
  await store.joinCall(vera, ctx, vc);
  const benTab = tab(call.id, ben, bc);
  // Ben is an editor: he moderates too; Vera does not.
  await fails(() => media.muteAll(vera, call.id, vc), 403);
  asked.length = 0;
  await media.muteAll(mara, call.id, mc);
  assert.equal(benTab.of("mute").length, 1);
  assert.deepEqual(asked, [`mute ${call.id} ${mara.id}`]);
  await store.raiseHand(vera, call.id, vc, true);
  await media.lowerHands(ben, call.id, bc);
  assert.equal((await one<{ hand_at: number | null }>("SELECT hand_at FROM call_members WHERE call_id=? AND user_id=?", call.id, vera.id))!.hand_at, null);
  await fails(() => media.removeParticipant(mara, call.id, mc, mara.id), 400);
  const veraTab = tab(call.id, vera, vc);
  await media.removeParticipant(mara, call.id, mc, vera.id);
  assert.equal(veraTab.of("removed").length, 1);
  await fails(() => store.joinCall(vera, ctx, client()), 403);
  benTab.stop();
  veraTab.stop();
  await store.leaveCall(ben, call.id, bc);
  await store.leaveCall(mara, call.id, mc);
  mediaServerOff();
});

test("recording: starts only when everyone agreed; newcomers agree first; one no ends it", async () => {
  mediaServerOn();
  const page = await newPage("Recorded");
  const ctx = { kind: "page" as const, id: page };
  const mc = client(),
    bc = client(),
    vc = client();
  const { call } = await store.joinCall(mara, ctx, mc);
  await store.joinCall(ben, ctx, bc);
  await store.joinCall(vera, ctx, vc);
  // Listeners may not ask.
  await fails(() => recording.requestRecording(vera, call.id, vc, { kind: "av" }), 403);
  asked.length = 0;
  const first = await recording.requestRecording(mara, call.id, mc, { kind: "audio" });
  let state = await store.callState(mara, ctx);
  assert.equal(state.call?.recording?.status, "consent");
  assert.deepEqual(state.call?.recording?.agreed, [mara.id]);
  await fails(() => recording.requestRecording(ben, call.id, bc, {}), 409);
  // Ida comes in now: not without agreeing.
  await fails(() => store.joinCall(ida, ctx, client()), 428);
  await recording.answerConsent(ben, call.id, bc, first.id, true);
  const veraTab = tab(call.id, vera, vc);
  await recording.answerConsent(vera, call.id, vc, first.id, false);
  assert.deepEqual(veraTab.of("recording"), [{ type: "recording", outcome: "declined" }], "nobody learns who said no");
  assert.equal(asked.length, 0, "nothing recorded");
  state = await store.callState(mara, ctx);
  assert.equal(state.call?.recording, null);
  // Again; Vera agrees this time, and the egress starts.
  const second = await recording.requestRecording(ben, call.id, bc, { kind: "av", transcript: false });
  await recording.answerConsent(mara, call.id, mc, second.id, true);
  assert.equal(asked.length, 0);
  await recording.answerConsent(vera, call.id, vc, second.id, true);
  assert.deepEqual(asked, [`record ${call.id} ${second.id}.mp4 false`]);
  assert.equal((await store.callState(mara, ctx)).call?.recording?.status, "recording");
  // A newcomer joins only agreeing – and is counted as agreed.
  const ic = client();
  await store.joinCall(ida, ctx, ic, Date.now(), { consent: true });
  assert.ok((await store.callState(mara, ctx)).call?.recording?.agreed.includes(ida.id));
  // Anyone stops it.
  await recording.stopRecording(ida, call.id, ic);
  assert.ok(asked.includes("stop EG_" + egressN));
  assert.equal((await one<{ status: string }>("SELECT status FROM call_recordings WHERE id=?", second.id))!.status, "stopping");
  for (const [p, c] of [[mara, mc], [ben, bc], [vera, vc], [ida, ic]] as const) await store.leaveCall(p, call.id, c);
  veraTab.stop();
  mediaServerOff();
});

test("only moderators ask for a recording; speaking is not enough", async () => {
  mediaServerOn();
  const page = await newPage("Moderators record");
  const ctx = { kind: "page" as const, id: page };
  const mc = client(),
    vc = client();
  const { call } = await store.joinCall(mara, ctx, mc);
  await store.joinCall(vera, ctx, vc);
  // Let speak, but no moderator: refused, with the reason.
  await store.allowSpeaking(mara, call.id, mc, vera.id, true);
  const view = (await store.callViewOf(call.id))!;
  assert.ok(view.people.find((p) => p.id === vera.id)?.speaker && !view.people.find((p) => p.id === vera.id)?.moderator);
  await assert.rejects(
    async () => recording.requestRecording(vera, call.id, vc, { kind: "audio" }),
    (e: { status?: number; message?: string }) => e.status === 403 && e.message === recording.RECORDING_TEXTS.moderators,
  );
  // A stored moderator flag can outlast the context right until the next keepalive.
  await run("UPDATE call_members SET moderator=1 WHERE call_id=? AND user_id=?", call.id, vera.id);
  await assert.rejects(
    () => recording.requestRecording(vera, call.id, vc, { kind: "audio" }),
    (e: { status?: number; message?: string }) => e.status === 403 && e.message === recording.RECORDING_TEXTS.moderators,
  );
  assert.equal(await one("SELECT 1 x FROM call_recordings WHERE call_id=?", call.id), undefined);
  // The call's starter may.
  const r = await recording.requestRecording(mara, call.id, mc, { kind: "audio" });
  await recording.stopRecording(mara, call.id, mc);
  assert.equal((await one<{ status: string }>("SELECT status FROM call_recordings WHERE id=?", r.id))!.status, "declined");
  await store.leaveCall(vera, call.id, vc);
  await store.leaveCall(mara, call.id, mc);
  mediaServerOff();
});

test("meeting guests answer recording requests on the guest page; nothing starts without them", async () => {
  mediaServerOn();
  await import("../modules/calls/meetings");
  const guests = await import("../modules/calls/guests");
  const guestCall = await import("../modules/calls/guest-call");
  await setWorkspaceModules(mara, { workspaceId: wid, turnOn: ["scheduling", "guestlinks"] });
  const start = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 16);
  const m = createdResult(await command(mara, { action: "scheduling.create", workspaceId: wid, spaceId: boot.spaces[0].id, title: "With guests", start, timeZone: "Europe/Berlin", duration: 60, members: [ida.id] }));
  const link = z.object({ url: z.string() }).parse(await command(mara, { action: "scheduling.guestLink", meetingId: m.id, mode: "on" }));
  const token = /\/meet\/([A-Za-z0-9_.-]+)$/.exec(link.url)![1];
  const admit = async (name: string, address: string) => {
    const g = await guests.knock(token, name, address);
    await command(mara, { action: "scheduling.guest", meetingId: m.id, guestId: g.guest, allow: true });
    return { auth: { t: token, guest: g.guest, key: g.key }, id: g.guest };
  };
  const gina = await admit("Gina", "addr-gina");
  const ctx = { kind: "meeting" as const, id: m.id };
  const mc = client(),
    ic = client(),
    gc = client();
  const { call } = await store.joinCall(mara, ctx, mc);
  await store.joinCall(ida, ctx, ic);
  await guestCall.guestJoin(gina.auth, gc);
  // Ida is invited and speaks, but only reads the workspace: she does not moderate
  // (the organiser and who may edit the meeting's space do).
  await fails(() => recording.requestRecording(ida, call.id, ic, { kind: "audio" }), 403);
  // A guest in the call no longer blocks a request: they are asked too.
  asked.length = 0;
  const first = await recording.requestRecording(mara, call.id, mc, { kind: "audio" });
  await recording.answerConsent(ida, call.id, ic, first.id, true);
  assert.equal(asked.length, 0, "the guest has not answered");
  assert.equal((await one<{ status: string }>("SELECT status FROM call_recordings WHERE id=?", first.id))!.status, "consent");
  // The guest's answer needs the guest's own key and tab.
  await fails(() => guestCall.guestConsent({ ...gina.auth, key: "wrong" }, call.id, gc, first.id, true), 403);
  await fails(() => guestCall.guestConsent(gina.auth, call.id, client(), first.id, true), 409);
  // Gina declines: nothing recorded, nobody learns who said no.
  const maraTab = tab(call.id, mara, mc);
  await guestCall.guestConsent(gina.auth, call.id, gc, first.id, false);
  assert.deepEqual(maraTab.of("recording"), [{ type: "recording", outcome: "declined" }]);
  assert.equal(asked.length, 0);
  // Again: everyone agrees, guest included – the egress starts.
  const second = await recording.requestRecording(mara, call.id, mc, { kind: "audio" });
  await recording.answerConsent(ida, call.id, ic, second.id, true);
  await guestCall.guestConsent(gina.auth, call.id, gc, second.id, true);
  assert.deepEqual(asked, [`record ${call.id} ${second.id}.ogg true`]);
  const view = (await store.callViewOf(call.id))!;
  assert.equal(view.recording?.status, "recording");
  assert.ok(view.recording?.agreed.includes(gina.id), "the guest shows as agreed");
  // A second guest while it runs: not without agreeing.
  const gus = await admit("Gus", "addr-gus");
  await fails(() => guestCall.guestJoin(gus.auth, client()), 428);
  assert.equal((await store.callViewOf(call.id))!.people.length, 3);
  const gusClient = client();
  await guestCall.guestJoin(gus.auth, gusClient, Date.now(), { consent: true });
  assert.ok((await store.callViewOf(call.id))!.recording?.agreed.includes(gus.id));
  // A guest stops it, like anyone in the call.
  await guestCall.guestStopRecording(gus.auth, call.id, gusClient);
  assert.equal((await one<{ status: string }>("SELECT status FROM call_recordings WHERE id=?", second.id))!.status, "stopping");
  // A request the last guest leaves without answering starts when they go.
  await run("UPDATE call_recordings SET status='done' WHERE id=?", second.id);
  asked.length = 0;
  const third = await recording.requestRecording(mara, call.id, mc, { kind: "audio" });
  await recording.answerConsent(ida, call.id, ic, third.id, true);
  await guestCall.guestConsent(gina.auth, call.id, gc, third.id, true);
  assert.equal(asked.length, 0, "Gus has not answered");
  await guestCall.guestLeaveCall(gus.auth, call.id, gusClient);
  assert.equal((await one<{ status: string }>("SELECT status FROM call_recordings WHERE id=?", third.id))!.status, "recording");
  maraTab.stop();
  await guestCall.guestLeaveCall(gina.auth, call.id, gc);
  await store.leaveCall(ida, call.id, ic);
  await store.leaveCall(mara, call.id, mc);
  mediaServerOff();
});

test("a request lapses after two minutes; the last one left completes it", async () => {
  mediaServerOn();
  const page = await newPage("Lapse");
  const ctx = { kind: "page" as const, id: page };
  const mc = client(),
    bc = client();
  const { call } = await store.joinCall(mara, ctx, mc);
  await store.joinCall(ben, ctx, bc);
  const t0 = Date.now();
  const r = await recording.requestRecording(mara, call.id, mc, { kind: "audio" }, t0);
  // (Ben's tab stays alive meanwhile.)
  await store.keepalive(ben, call.id, bc, t0 + 60_000);
  await store.keepalive(mara, call.id, mc, t0 + rules.CONSENT_MS + 1);
  assert.equal((await one<{ status: string }>("SELECT status FROM call_recordings WHERE id=?", r.id))!.status, "expired");
  // Asked again; Ben leaves without answering: everyone left agreed.
  asked.length = 0;
  const again = await recording.requestRecording(mara, call.id, mc, { kind: "audio" });
  await store.leaveCall(ben, call.id, bc);
  assert.equal((await one<{ status: string }>("SELECT status FROM call_recordings WHERE id=?", again.id))!.status, "recording");
  assert.deepEqual(asked, [`record ${call.id} ${again.id}.ogg true`]);
  await store.leaveCall(mara, call.id, mc);
  assert.equal((await one<{ status: string }>("SELECT status FROM call_recordings WHERE id=?", again.id))!.status, "stopping", "a call that ends stops its recording");
  mediaServerOff();
});

test("the finished recording becomes a file of the page, with transcript; retention deletes it", async (t) => {
  mediaServerOn();
  process.env.CALLS_WHISPER_URL = whisperUrl;
  await saveInstanceSettings({ callRecordingDays: 7 });
  const page = await newPage("Weekly");
  const ctx = { kind: "page" as const, id: page };
  const mc = client();
  const { call } = await store.joinCall(mara, ctx, mc);
  const r = await recording.requestRecording(mara, call.id, mc, { kind: "av", transcript: true });
  assert.equal(r.transcript, true);
  const row = (await one<{ egress_id: string; audio_egress_id: string; status: string }>("SELECT egress_id,audio_egress_id,status FROM call_recordings WHERE id=?", r.id))!;
  assert.equal(row.status, "recording");
  assert.ok(row.audio_egress_id, "a second, audio-only egress for the transcript");
  await recording.stopRecording(mara, call.id, mc);
  writeFileSync(join(EGRESS_DIR, `${r.id}.mp4`), Buffer.from("fake mp4 bytes"));
  writeFileSync(join(EGRESS_DIR, `${r.id}-audio.ogg`), Buffer.from("OggS fake audio"));
  // The webhook of each egress; the work starts when both are there.
  const ended = (egressId: string, file: string) => ({ event: "egress_ended", room: call.id, identity: null, egress: { id: egressId, room: call.id, status: 3, files: [`/out/${file}`], error: "" }, createdAt: 0 });
  assert.deepEqual(await recording.onMediaEvent(ended(row.egress_id, `${r.id}.mp4`)), { handled: true });
  // An egress Flowplan did not start is none of its business.
  assert.deepEqual(await recording.onMediaEvent(ended("EG_unknown", "../../etc/passwd")), { handled: false });
  assert.deepEqual(await recording.onMediaEvent(ended(row.audio_egress_id, `${r.id}-audio.ogg`)), { handled: true, processing: true });
  // The work runs in the background: wait for it.
  const timeout = 5000;
  const deadline = performance.now() + timeout;
  const result = await t.waitFor(async () => {
    if (performance.now() >= deadline) return { cause: new Error("Recording processing timed out") };
    let row;
    try {
      row = await one<{ status: string; file_id: string; page_id: string; delete_at: number; error: string | null }>("SELECT * FROM call_recordings WHERE id=?", r.id);
    } catch (cause) {
      return { cause };
    }
    if (row?.status === "processing" && !row.error) throw new Error("Recording still processing");
    return { row };
  }, { timeout });
  if ("cause" in result) throw result.cause;
  const done = result.row;
  if (!done) throw new Error("Recording disappeared while processing");
  if (done.error) throw new Error(done.error);
  assert.equal(done.status, "done", done.error ?? "");
  const file = (await one<{ page_id: string; mime: string; created_by: string }>("SELECT page_id,mime,created_by FROM files WHERE id=?", done.file_id))!;
  assert.deepEqual(file, { page_id: page, mime: "video/mp4", created_by: mara.id });
  assert.ok(Math.abs(done.delete_at - (Date.now() + 7 * 86_400_000)) < 60_000);
  assert.equal(whisperRequests, 1);
  const results = (await one<{ parent_id: string; html: string }>("SELECT p.parent_id,d.html FROM pages p JOIN documents d ON d.page_id=p.id WHERE p.id=?", done.page_id))!;
  assert.equal(results.parent_id, page);
  assert.match(results.html, /Hallo zusammen\./);
  assert.match(results.html, new RegExp(`/api/files/${done.file_id}`));
  // Out of the shared folder.
  assert.ok(!existsSync(join(EGRESS_DIR, `${r.id}.mp4`)) && !existsSync(join(EGRESS_DIR, `${r.id}-audio.ogg`)));
  // Retention: before the day nothing, after it the file goes.
  assert.equal(await recording.pruneCallRecordings(Date.now()), 0);
  assert.equal(await recording.pruneCallRecordings(done.delete_at + 1), 1);
  assert.equal(await one("SELECT 1 x FROM files WHERE id=?", done.file_id), undefined);
  assert.equal((await one<{ file_id: string | null }>("SELECT file_id FROM call_recordings WHERE id=?", r.id))!.file_id, null);
  delete process.env.CALLS_WHISPER_URL;
  mediaServerOff();
});

test("nothing is recorded without egress, or in an encrypted space", async () => {
  const page = await newPage("No egress");
  const mc = client();
  const { call } = await store.joinCall(mara, { kind: "page", id: page }, mc);
  await fails(() => recording.requestRecording(mara, call.id, mc, {}), 409);
  await store.leaveCall(mara, call.id, mc);
  mediaServerOn();
  delete process.env.LIVEKIT_EGRESS;
  const c2 = client();
  const second = await store.joinCall(mara, { kind: "page", id: page }, c2);
  await fails(() => recording.requestRecording(mara, second.call.id, c2, {}), 409);
  await store.leaveCall(mara, second.call.id, c2);
  mediaServerOff();
});

test("breakout rooms: split, keep the relay inside each room, timer brings everyone back", async () => {
  // Peer to peer: each room a small mesh of its own.
  const page = await newPage("Workshop");
  const ctx = { kind: "page" as const, id: page };
  const mc = client(),
    bc = client(),
    vc = client(),
    ic = client();
  const { call } = await store.joinCall(mara, ctx, mc);
  await store.joinCall(ben, ctx, bc);
  await store.joinCall(vera, ctx, vc);
  await store.joinCall(ida, ctx, ic);
  await fails(() => media.openBreakouts(vera, call.id, vc, { rooms: 2 }), 403);
  const t0 = Date.now();
  const veraTab = tab(call.id, vera, vc);
  await media.openBreakouts(mara, call.id, mc, { rooms: 2, mode: "manual", assign: { [vera.id]: 1, [ida.id]: 2 }, minutes: 1, message: "Eine Minute" }, t0);
  assert.equal(veraTab.of("broadcast").length, 1);
  const state = (await store.callState(mara, ctx)).call!;
  assert.equal(state.breakout?.rooms, 2);
  assert.equal(state.breakout?.endsAt, t0 + 60_000);
  const roomOf = (uid: string) => state.people.find((p) => p.id === uid)!.room;
  assert.deepEqual([roomOf(mara.id), roomOf(ben.id), roomOf(vera.id), roomOf(ida.id)], [0, 0, 1, 2]);
  // Vera and Ida are in different rooms: no connection between them.
  await fails(() => store.relaySignal(vera, call.id, vc, { kind: "offer", to: ida.id, sdp: "v=0\r\nm=audio 9 UDP 0\r\na=recvonly\r\n" }), 409);
  // The chat of a room stays in it.
  await store.allowSpeaking(mara, call.id, mc, vera.id, true);
  const idaTab = tab(call.id, ida, ic);
  const benTab = tab(call.id, ben, bc);
  await store.relaySignal(vera, call.id, vc, { kind: "chat", text: "Hallo Raum 1" });
  assert.equal(idaTab.of("signal").length, 0);
  assert.equal(benTab.of("signal").length, 0);
  // Move Ida into room 1; a broadcast reaches all rooms.
  await media.moveToRoom(mara, call.id, mc, ida.id, 1);
  await media.broadcast(mara, call.id, mc, "Noch zwei Minuten");
  assert.equal(idaTab.of("broadcast").length, 1);
  // Time's up: everyone back, by the keepalive.
  await store.keepalive(ben, call.id, bc, t0 + 60_000 + 1);
  const back = (await store.callState(mara, ctx)).call!;
  assert.equal(back.breakout, null);
  assert.ok(back.people.every((p) => p.room === 0));
  // Again, evenly: moderators (Mara, Ben) stay in the main room.
  await media.openBreakouts(mara, call.id, mc, { rooms: 2, mode: "auto" });
  const auto = (await store.callState(mara, ctx)).call!;
  assert.deepEqual(auto.people.filter((p) => p.moderator).map((p) => p.room), [0, 0]);
  assert.deepEqual(auto.people.filter((p) => !p.moderator).map((p) => p.room).toSorted(), [1, 2]);
  await media.closeBreakouts(ben, call.id, bc);
  assert.equal((await store.callState(mara, ctx)).call!.breakout, null);
  for (const t of [veraTab, idaTab, benTab]) t.stop();
  for (const [p, c] of [[mara, mc], [ben, bc], [vera, vc], [ida, ic]] as const) await store.leaveCall(p, call.id, c);
});

test("breakout rooms with LiveKit: a room of their own, a token for it", async () => {
  mediaServerOn();
  const page = await newPage("Workshop LK");
  const ctx = { kind: "page" as const, id: page };
  const mc = client(),
    vc = client();
  const { call } = await store.joinCall(mara, ctx, mc);
  await store.joinCall(vera, ctx, vc);
  await media.openBreakouts(mara, call.id, mc, { rooms: 1 });
  const token = await store.mediaToken(vera, call.id, vc);
  assert.equal(token.kind === "livekit" && token.room, `${call.id}.1`);
  await store.leaveCall(vera, call.id, vc);
  await store.leaveCall(mara, call.id, mc);
  mediaServerOff();
});

test("webinar: only with LiveKit; the audience watches, asks and votes; moderators bring people on stage", async () => {
  const page = await newPage("Webinar");
  const ctx = { kind: "page" as const, id: page };
  // Without a media server a webinar start is a plain call.
  const c0 = client();
  const plain = await store.joinCall(mara, ctx, c0, Date.now(), { webinar: true });
  assert.equal(plain.call.webinar, false);
  await fails(() => media.setWebinar(mara, plain.call.id, c0, true), 409);
  await store.leaveCall(mara, plain.call.id, c0);
  mediaServerOn();
  const mc = client(),
    bc = client(),
    vc = client();
  const { call } = await store.joinCall(mara, ctx, mc, Date.now(), { webinar: true });
  assert.equal(call.webinar, true);
  const benJoin = await store.joinCall(ben, ctx, bc);
  assert.equal(benJoin.me.speaker, false, "an editor watches a webinar");
  assert.equal(benJoin.me.moderator, true, "… but moderates it");
  await store.joinCall(vera, ctx, vc);
  // Questions from everyone, votes, answered by moderators only.
  const q1 = await media.askQuestion(vera, call.id, vc, "Wann startet es?");
  const q2 = await media.askQuestion(ben, call.id, bc, "Wer macht mit?");
  await media.voteQuestion(vera, call.id, vc, q2.id, true);
  await media.voteQuestion(mara, call.id, mc, q2.id, true);
  await media.voteQuestion(mara, call.id, mc, q2.id, true);
  let view = (await store.callState(mara, ctx)).call!;
  assert.deepEqual(view.questions.map((q) => [q.text, q.votes]), [["Wer macht mit?", 2], ["Wann startet es?", 0]]);
  await fails(() => media.answerQuestion(vera, call.id, vc, q1.id, true), 403);
  await media.answerQuestion(ben, call.id, bc, q2.id, true);
  await fails(() => media.removeQuestion(vera, call.id, vc, q2.id), 403);
  await media.removeQuestion(vera, call.id, vc, q1.id);
  view = (await store.callState(mara, ctx)).call!;
  assert.deepEqual(view.questions.map((q) => [q.text, q.answered]), [["Wer macht mit?", true]]);
  await fails(() => media.askQuestion(vera, call.id, vc, ""), 400);
  // On stage: moderators only.
  await store.raiseHand(vera, call.id, vc, true);
  const other = await user("Olga");
  await run("INSERT INTO members VALUES(?,?,?)", wid, other.id, "viewer");
  asked.length = 0;
  await store.allowSpeaking(ben, call.id, bc, vera.id, true);
  assert.deepEqual(asked, [`publish ${call.id} ${vera.id} true`]);
  view = (await store.callState(mara, ctx)).call!;
  assert.ok(view.people.find((p) => p.id === vera.id)?.speaker);
  // Back to a meeting: Ben speaks by his right again.
  await media.setWebinar(mara, call.id, mc, false);
  view = (await store.callState(mara, ctx)).call!;
  assert.ok(view.people.find((p) => p.id === ben.id)?.speaker);
  assert.equal(view.questions.length, 0);
  await fails(() => media.askQuestion(vera, call.id, vc, "Noch da?"), 409);
  for (const [p, c] of [[mara, mc], [ben, bc], [vera, vc]] as const) await store.leaveCall(p, call.id, c);
  // The call ended: its questions went with it.
  assert.deepEqual(await all("SELECT id FROM call_questions WHERE call_id=?", call.id), []);
  mediaServerOff();
});

test("monitoring shows the media server: configured, reachable, version as reported", async () => {
  const { mediaServerHealth, noteMediaServerVersion } = await import("../modules/instance/media-status");
  assert.equal((await mediaServerHealth(null)).configured, false);
  mediaServerOn();
  const health = await mediaServerHealth(null, Date.now() + 10 * 60_000);
  assert.equal(health.configured, true);
  assert.equal(health.host, "livekit.example.test");
  assert.equal(health.reachable, true);
  assert.equal(health.rooms, 1);
  assert.equal(health.recording, true);
  assert.equal(await noteMediaServerVersion("<script>"), false);
  assert.equal(await noteMediaServerVersion("1.13.11"), true);
  assert.equal((await mediaServerHealth(null, Date.now() + 20 * 60_000)).version, "1.13.11");
  mediaServerOff();
  mkdirSync(EGRESS_DIR, { recursive: true });
});

test("schema 175 and the PostgreSQL schema know the tables and columns", async () => {
  const { SCHEMA_VERSION } = await import("../modules/platform/db");
  assert.ok(SCHEMA_VERSION >= 175);
  const { readFileSync } = await import("node:fs");
  const schema = z.object({ tables: z.array(z.object({ name: z.string() })) }).parse(JSON.parse(readFileSync("modules/platform/db-driver/postgres-schema.json", "utf8")));
  for (const name of ["call_recordings", "call_consents", "call_guest_consents", "call_questions", "call_question_votes"])
    assert.ok(schema.tables.some((t) => t.name === name), name);
  const { tableColumns } = await import("../modules/platform/db");
  const columns = async (table: string) => await tableColumns(table);
  for (const column of ["webinar", "breakout", "removed"]) assert.ok((await columns("calls")).includes(column), column);
  for (const column of ["room", "moderator"]) assert.ok((await columns("call_members")).includes(column), column);
});
