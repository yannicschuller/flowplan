// Live captions recognised on the device (#1481): which way a speaker's
// words take (modules/calls/caption-path.ts), when the server takes over, the
// lines from partial results (modules/calls/caption-lines.ts), the apps' bridge
// (modules/ui/native-speech.ts, with a fake one), and the server's side
// (modules/calls/device-captions.ts): text in ordinary spaces, only encrypted
// text in encrypted ones, limits, nothing stored.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { createdResult } from "./helpers/created-result";
import { statusOrZod } from "./helpers/rejection";
import { parsedJson, type JsonMembers } from "../modules/shared/json-value";
import type { Identity } from "../modules/shared/types";
import type { SpeechAvailability, SpeechBridge } from "../modules/ui/native-speech";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-device-captions-"));
process.env.APP_URL = "https://flowplan.example.test";
for (const key of ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "WHISPER_URL", "CALLS_WHISPER_URL", "CALLS_TRANSCRIBE_URL", "MEETING_LIVE_TRANSCRIPTION"]) delete process.env[key];

const { captionPath, FailureCount } = await import("../modules/calls/caption-path");
const { CaptionLines, cleanCaption, splitCaption } = await import("../modules/calls/caption-lines");
const speech = await import("../modules/ui/native-speech");
const e2ee = await import("../modules/auth/e2ee");
const { id, run, one, tableNames, tableColumns } = await import("../modules/platform/db");
const { command } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { setWorkspaceModules } = await import("../modules/feature-modules/workspace-modules");
const store = await import("../modules/calls/store");
const captions = await import("../modules/calls/captions");
const device = await import("../modules/calls/device-captions");
const { CALL_TOKEN_ACTIONS } = await import("../modules/calls/app-tokens");
const { watchCall } = await import("../modules/calls/hub");

// ---- The way ----

const can: SpeechAvailability = { available: true, permission: "granted", audio: "page", languages: [{ tag: "de-DE", ready: true }] };
const base = { server: true, key: null, checked: true, speech: can, language: can.languages[0], failed: false } as const;

test("the device first, else the server, in encrypted spaces never the server", () => {
  assert.deepEqual(captionPath(base), { path: "device", block: null });
  assert.deepEqual(captionPath({ ...base, server: false }), { path: "device", block: null });
  // A browser: the server, as before; nobody where it has no recognition.
  assert.deepEqual(captionPath({ ...base, speech: null, language: null }), { path: "server", block: "no-recognition" });
  assert.deepEqual(captionPath({ ...base, server: false, speech: null, language: null }), { path: null, block: "no-recognition" });
  // Not known yet: no sound leaves the device before the answer.
  assert.deepEqual(captionPath({ ...base, checked: false, speech: null }), { path: null, block: "checking" });
  assert.equal(captionPath({ ...base, speech: { ...can, permission: "denied" } }).block, "permission");
  assert.equal(captionPath({ ...base, language: null }).block, "language");
  assert.equal(captionPath({ ...base, language: { tag: "de-DE", ready: false } }).block, "download");
  assert.deepEqual(captionPath({ ...base, failed: true }), { path: "server", block: "failed" });
  // Encrypted: whatever is missing and whatever the server says.
  for (const key of ["open", "locked", "missing"] as const)
    for (const failed of [true, false])
      for (const s of [can, null, { ...can, permission: "denied" as const }])
        for (const checked of [true, false]) assert.notEqual(captionPath({ ...base, key, failed, speech: s, checked }).path, "server");
  assert.deepEqual(captionPath({ ...base, key: "open" }), { path: "device", block: null });
  assert.deepEqual(captionPath({ ...base, key: "locked" }), { path: null, block: "locked" });
  assert.deepEqual(captionPath({ ...base, key: "missing" }), { path: null, block: "no-key" });
});

test("what passes is tried again twice within a minute, the rest is given up at once", () => {
  const f = new FailureCount();
  assert.equal(f.again("permission", 0), false);
  assert.equal(f.again("language", 0), false);
  assert.equal(f.again("interrupted", 0), true);
  assert.equal(f.again("error", 10_000), true);
  assert.equal(f.again("busy", 20_000), false);
  assert.equal(f.again("busy", 200_000), true, "a minute later it counts anew");
});

// ---- Lines ----

test("partial results become finished lines, each word once", () => {
  const l = new CaptionLines();
  assert.deepEqual(l.partial("wir", 0), []);
  assert.deepEqual(l.partial("wir fangen heute", 1000), []);
  // After three seconds, without the last two words.
  assert.deepEqual(l.partial("wir fangen heute mit dem Plan an", 3100), ["wir fangen heute mit dem"]);
  assert.deepEqual(l.partial("Wir fangen heute mit dem Plan an und", 3400), []);
  // The settled text: only what is new.
  assert.deepEqual(l.final("Wir fangen heute mit dem Plan an und reden."), ["Plan an und reden."]);
  // A new utterance starts from nothing.
  assert.deepEqual(l.final("Gut."), ["Gut."]);
  // A pause the recogniser has not settled.
  assert.deepEqual(l.partial("Noch etwas", 10_000), []);
  assert.deepEqual(l.tick(10_500), []);
  assert.deepEqual(l.tick(11_600), ["Noch etwas"]);
  assert.deepEqual(l.tick(20_000), []);
  assert.deepEqual(l.flush(), []);
  // Words joined before the cut ("twenty five" → "25").
  const n = new CaptionLines();
  assert.deepEqual(n.partial("it is twenty five euros for you", 0), []);
  assert.deepEqual(n.partial("it is twenty five euros for you all", 3000), ["it is twenty five euros for"]);
  assert.deepEqual(n.final("It is 25 euros for you all."), ["you all."]);
  // Without spaces: by character.
  const zh = new CaptionLines();
  zh.partial("我们今天", 0);
  assert.deepEqual(zh.partial("我们今天开始讨论", 3000), ["我们今天开始"]);
  assert.deepEqual(zh.final("我们今天开始讨论计划"), ["讨论计划"]);
});

test("lines are one line of plain text, long ones split between words", () => {
  assert.equal(cleanCaption(" a\n\tb\u0000 \u202Ec\u2066 "), "a b c");
  assert.equal(cleanCaption("x".repeat(900)).length, 500);
  const long = "Wort ".repeat(300).trim();
  const parts = splitCaption(long);
  assert.ok(parts.length > 1 && parts.every((p) => p.length <= 500));
  assert.equal(parts.join(" "), long);
  assert.equal(splitCaption("a".repeat(1100)).join(""), "a".repeat(1100));
});

// ---- The bridge ----

type Hear = Parameters<SpeechBridge["start"]>[1];
function fakeBridge(o: { availability?: unknown; startError?: unknown; startWait?: Promise<void>; onStop?: (hear: Hear) => void } = {}) {
  const log: string[] = [];
  const audio: string[] = [];
  let hear: Hear = () => {};
  const bridge = {
    version: 1 as const,
    availability: async () => o.availability ?? can,
    start: async (r: { language: string; purpose: string }, onEvent: Hear) => {
      log.push(`start ${r.language} ${r.purpose}`);
      await o.startWait;
      if (o.startError) throw o.startError;
      hear = onEvent;
    },
    audio: (_: string, base64: string) => {
      audio.push(base64);
    },
    stop: async () => {
      log.push("stop");
      o.onStop?.(hear);
    },
    cancel: () => {
      log.push("cancel");
    },
  };
  return { bridge, log, audio, say: (e: Parameters<Hear>[0]) => hear(e) };
}
function unsupported(): never {
  throw new Error("Unexpected use of the microphone's track");
}
const track: MediaStreamTrack = Object.assign(new EventTarget(), {
  kind: "audio", id: "microphone", label: "microphone", enabled: true, muted: false, readyState: "live" as const,
  contentHint: "", onended: null, onmute: null, onunmute: null,
  applyConstraints: unsupported, clone: unsupported, getCapabilities: unsupported,
  getConstraints: unsupported, getSettings: unsupported, stop: unsupported,
});
function fakeFeed() {
  let push: (s: Int16Array) => void = () => {};
  const f = {
    stopped: 0,
    push: (s: Int16Array) => push(s),
    feed: async (_: MediaStreamTrack, on: (s: Int16Array) => void) => {
      push = on;
      return () => {
        f.stopped++;
      };
    },
  };
  return f;
}
const settle = () => new Promise((r) => setTimeout(r, 5));

test("a bridge counts only in this version, its answer only when well-formed", () => {
  const { bridge } = fakeBridge();
  assert.equal(speech.speechBridge({ FlowplanApp: { speech: bridge } }), bridge);
  assert.equal(speech.speechBridge({ FlowplanApp: {}, FlowplanDesktop: { speech: bridge } }), bridge);
  assert.equal(speech.speechBridge({ FlowplanApp: { speech: { ...bridge, version: 2 } } }), null);
  assert.equal(speech.speechBridge({ FlowplanApp: { speech: { version: 1, start: bridge.start } } }), null);
  assert.equal(speech.speechBridge({}), null);
  assert.equal(speech.parseAvailability(can, bridge).available, true);
  assert.equal(speech.parseAvailability(can, {}).available, false, "sound from the page without audio()");
  assert.equal(speech.parseAvailability({ available: true, languages: [{ tag: "<b>" }] }, bridge).available, false);
  assert.deepEqual(speech.parseAvailability("nonsense"), { available: false, reason: "error", permission: "prompt", audio: "app", languages: [] });
});

test("the language: the chosen one, else the interface's, in the browser's region", () => {
  const l = (tag: string, ready = true) => ({ tag, ready });
  const list = [l("de-AT", false), l("de-DE"), l("en-US"), l("en-GB"), l("zh-CN"), l("zh-TW")];
  assert.equal(speech.speechLanguage(list, null, "de")?.tag, "de-DE");
  assert.equal(speech.speechLanguage(list, null, "de", ["de-AT"])?.tag, "de-AT");
  assert.equal(speech.speechLanguage(list, "en-GB", "de")?.tag, "en-GB");
  assert.equal(speech.speechLanguage(list, null, "zh-Hant")?.tag, "zh-TW");
  assert.equal(speech.speechLanguage(list, null, "zh")?.tag, "zh-CN");
  assert.equal(speech.speechLanguage(list, null, "pl"), null);
  assert.equal(speech.speechLanguage(list, "fr-FR", "de")?.tag, "de-DE", "a language that is gone");
});

test("listening: early sound waits, last words come with stop, an error ends it once", async () => {
  let open = () => {};
  const slow = fakeBridge({ startWait: new Promise<void>((r) => (open = r)), onStop: (hear) => hear({ type: "final", text: "zu Ende." }) });
  const f = fakeFeed();
  const finals: string[] = [];
  const errors: string[] = [];
  const o = { track, language: "de-DE", purpose: "captions" as const, audio: "page" as const, feed: f.feed, onFinal: (t: string) => { finals.push(t); }, onError: (c: string) => { errors.push(c); } };
  const a = speech.listen({ ...o, bridge: slow.bridge });
  await settle();
  f.push(new Int16Array([1, 2]));
  assert.deepEqual(slow.audio, []);
  open();
  await settle();
  f.push(new Int16Array([3]));
  assert.deepEqual(slow.audio, ["AQACAA==", "AwA="]);
  await a.stop();
  assert.deepEqual(finals, ["zu Ende."]);
  assert.equal(f.stopped, 1);
  slow.say({ type: "final", text: "danach" });
  assert.deepEqual(finals, ["zu Ende."]);

  // A guess left over counts; the error is told once and frees the shell.
  finals.length = 0;
  const b = fakeBridge();
  speech.listen({ ...o, bridge: b.bridge });
  await settle();
  b.say({ type: "partial", text: "halb gesagt" });
  b.say({ type: "error", code: "interrupted" });
  b.say({ type: "error", code: "error" });
  assert.deepEqual([finals, errors, b.log.at(-1)], [["halb gesagt"], ["interrupted"], "cancel"]);

  // Refused to start; an unknown code is an error.
  errors.length = 0;
  speech.listen({ ...o, bridge: fakeBridge({ startError: { code: "permission" } }).bridge });
  speech.listen({ ...o, bridge: fakeBridge({ startError: new Error("x") }).bridge });
  speech.listen({ ...o, bridge: null });
  await settle();
  assert.deepEqual(errors.sort(), ["error", "permission", "unavailable"]);

  // Stopped before the microphone was there: nothing stays open.
  const g = fakeFeed();
  const c = fakeBridge();
  speech.listen({ ...o, feed: g.feed, bridge: c.bridge }).cancel();
  await settle();
  assert.equal(g.stopped, 1);
  assert.ok(!c.log.some((l) => l.startsWith("start")));
});

test("a recording's transcript has the recording's times and says when a part is missing", async () => {
  let now = 0;
  const b = fakeBridge();
  const t = new speech.SpeechTranscript({ track, language: "de-DE", audio: "app", bridge: b.bridge, elapsed: () => now });
  t.start();
  await settle();
  b.say({ type: "final", text: "Eins.", start: 100, end: 900 });
  now = 5000;
  t.pause();
  await settle();
  t.start();
  await settle();
  now = 8000;
  b.say({ type: "final", text: "Zwei.", start: 500, end: 1500 });
  assert.deepEqual(await t.finish(), {
    segments: [
      { start: 0.1, end: 0.9, text: "Eins." },
      { start: 5.5, end: 6.5, text: "Zwei." },
    ],
    complete: true,
  });
  const c = fakeBridge();
  const u = new speech.SpeechTranscript({ track, language: "de-DE", audio: "app", bridge: c.bridge, elapsed: () => now });
  u.start();
  await settle();
  c.say({ type: "error", code: "error" });
  assert.equal((await u.finish()).complete, false);
});

// ---- The server ----

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@example.com`);
  return { id: uid, name, email: `${uid}@example.com`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const make = async <Input extends { action: string }>(who: Identity, body: Input) => createdResult(await command(who, body)).id;
const fails = <T>(fn: () => Promise<T>, status: number) => assert.rejects(fn, statusOrZod(status));
const ada = await user("Ada");
const ben = await user("Ben");
const wid = await createWorkspace(ada.id, "Untertitel");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
await setWorkspaceModules(ada, { workspaceId: wid, turnOn: ["calls"] });
async function callIn(encrypted: boolean) {
  const spaceId = await make(ada, { action: "space.create", workspaceId: wid, name: encrypted ? "Tresor" : "Team" });
  const page = await make(ada, { action: "page.create", workspaceId: wid, spaceId, title: "Runde" });
  if (encrypted) await run("UPDATE spaces SET encrypted=1,key_version=2 WHERE id=?", spaceId);
  const a = id();
  const b = id();
  const { call } = await store.joinCall(ada, { kind: "page", id: page }, a);
  await store.joinCall(ben, { kind: "page", id: page }, b);
  const events: JsonMembers[] = [];
  const stop = watchCall(call.id, ben.id, b, (chunk) => {
    for (const line of chunk.split("\n")) if (line.startsWith("data: ")) events.push(z.record(z.string(), parsedJson).parse(JSON.parse(line.slice(6))));
  });
  const recognises = (on: boolean) => store.setMedia(ada, call.id, a, { mic: true, cam: false, screen: false, ...(on && { speech: true }) });
  return { call, spaceId, a, b, recognises, captions: () => events.filter((e) => e.type === "caption"), stop };
}
const view = async (callId: string) => (await store.callViewOf(callId))!;

test("ordinary spaces: possible without Whisper as soon as a device recognises, text to everyone, limits", async () => {
  const c = await callIn(false);
  assert.equal((await view(c.call.id)).captionsAvailable, false);
  await fails(() => captions.setCaptions(ben, c.call.id, c.b, true), 409);
  await c.recognises(true);
  assert.equal((await view(c.call.id)).captionsAvailable, true);
  assert.deepEqual((await view(c.call.id)).captionInfo, { server: false, encrypted: null });
  await fails(() => captions.memberCaption(ada, c.call.id, c.a, { text: "Zu früh" }), 409);
  await captions.setCaptions(ben, c.call.id, c.b, true);
  assert.deepEqual(await captions.memberCaption(ada, c.call.id, c.a, { text: " Geheimwort-4711\n<b>fett</b> " }), { ok: true });
  // The same shape as the server's own captions.
  const said = c.captions().map(({ at, ...e }) => {
    assert.ok(Number.isFinite(at));
    return e;
  });
  assert.deepEqual(said, [{ type: "caption", from: ada.id, name: "Ada", text: "Geheimwort-4711 <b>fett</b>" }]);
  // Only text, and not both.
  await fails(() => captions.memberCaption(ada, c.call.id, c.a, { text: "x".repeat(501) }), 400);
  await fails(() => captions.memberCaption(ada, c.call.id, c.a, { text: "a", audio: "AAAA" }), 400);
  await fails(() => captions.memberCaption(ada, c.call.id, c.a, { id: id(), cipher: JSON.stringify({ v: 1, d: "AAAA" }) }), 400);
  // Not for someone who is not in the call.
  await assert.rejects(() => captions.memberCaption(ben, c.call.id, id(), { text: "a" }));
  await setWorkspaceModules(ada, { workspaceId: wid, turnOff: ["ai"] });
  await fails(() => captions.memberCaption(ada, c.call.id, c.a, { text: "a" }), 409);
  assert.equal((await view(c.call.id)).captionsAvailable, false);
  await setWorkspaceModules(ada, { workspaceId: wid, turnOn: ["ai"] });
  // At most so many a minute, per speaker.
  let refused = 0;
  for (let i = 0; i < device.CAPTION_TEXT_RATE_SPEAKER + 5; i++) await captions.memberCaption(ada, c.call.id, c.a, { text: "Zeile" }).catch((e: { status: number }) => (assert.equal(e.status, 429), refused++));
  assert.ok(refused >= 5);
  await captions.memberCaption(ben, c.call.id, c.b, { text: "Ich noch" });
  c.stop();
  // Nothing of it is kept.
  for (const table of await tableNames())
    for (const col of (await tableColumns(table)).filter((n) => /text|body|name|detail|media|captions/.test(n)))
      assert.equal(await one(`SELECT 1 x FROM "${table}" WHERE CAST("${col}" AS TEXT) LIKE '%Geheimwort-4711%'`), undefined, `${table}.${col}`);
  // An app that runs the call itself sends its lines with the call's token.
  assert.ok(CALL_TOKEN_ACTIONS.has("caption"));
});

test("encrypted spaces: only encrypted text of the current key, never sound or plain text", async () => {
  const c = await callIn(true);
  const key = await e2ee.spaceKeyFromRaw(2, e2ee.randomBytes(32));
  // Even with the server's own recognition there.
  process.env.CALLS_WHISPER_URL = "http://127.0.0.1:9";
  try {
    let v = await view(c.call.id);
    assert.deepEqual([v.captionsAvailable, v.captions, v.captionInfo], [false, null, { server: false, encrypted: { spaceId: c.spaceId, captions: null, available: false } }]);
    await fails(() => captions.setCaptions(ada, c.call.id, c.a, true), 409);
    await c.recognises(true);
    await captions.setCaptions(ada, c.call.id, c.a, true);
    v = await view(c.call.id);
    // A tab from before must not think it should send its microphone.
    assert.deepEqual([v.captionsAvailable, v.captions], [false, null]);
    assert.equal(v.captionInfo.encrypted?.captions?.by, "Ada");
    const cid = id();
    const cipher = await e2ee.encryptCaption(key, c.call.id, ada.id, cid, "Ganz geheim 0815");
    assert.ok(!cipher.includes("geheim"));
    await captions.memberCaption(ada, c.call.id, c.a, { id: cid, cipher });
    const [event] = z.array(z.looseObject({ from: z.string(), id: z.string(), cipher: z.string(), text: z.string().optional() })).parse(c.captions());
    assert.equal(event.text, undefined);
    const keys = (n: number) => (n === 2 ? key : undefined);
    assert.equal(await e2ee.decryptCaption(keys, c.call.id, event.from, event.id, event.cipher), "Ganz geheim 0815");
    // Bound to the call, the speaker and the line.
    await assert.rejects(() => e2ee.decryptCaption(keys, id(), event.from, event.id, event.cipher));
    await assert.rejects(() => e2ee.decryptCaption(keys, c.call.id, ben.id, event.id, event.cipher));
    await assert.rejects(() => e2ee.decryptCaption(keys, c.call.id, event.from, id(), event.cipher));
    await assert.rejects(() => e2ee.decryptCaption(() => undefined, c.call.id, event.from, event.id, event.cipher));
    // Plain text, sound, an old key, broken shapes.
    await fails(() => captions.memberCaption(ada, c.call.id, c.a, { text: "offen" }), 400);
    await fails(() => captions.memberCaption(ada, c.call.id, c.a, { audio: Buffer.from("OggS sound").toString("base64"), mime: "audio/ogg" }), 409);
    const old = await e2ee.encryptCaption(await e2ee.spaceKeyFromRaw(1, e2ee.randomBytes(32)), c.call.id, ada.id, cid, "alt");
    await fails(() => captions.memberCaption(ada, c.call.id, c.a, { id: cid, cipher: old }), 409);
    for (const bad of ["offen", JSON.stringify({ v: 2, d: "kein base64!" }), JSON.stringify({ v: 2, d: "AAAA", text: "offen" }), JSON.stringify({ v: 2, d: "A".repeat(4000) })])
      await fails(() => captions.memberCaption(ada, c.call.id, c.a, { id: id(), cipher: bad }), 400);
    // While the key waits to be renewed, nothing more with the old one.
    await run("UPDATE spaces SET rotate_pending=1 WHERE id=?", c.spaceId);
    await fails(() => captions.memberCaption(ada, c.call.id, c.a, { id: cid, cipher }), 409);
    assert.equal(c.captions().length, 1);
    // The longest line in the widest script still fits.
    assert.ok((await e2ee.encryptCaption(key, c.call.id, ada.id, cid, "漢".repeat(500))).length <= device.CAPTION_CIPHER_MAX);
  } finally {
    delete process.env.CALLS_WHISPER_URL;
    c.stop();
  }
});

// A shell that never answers holds no recording back, and one that does not
// stop cleanly leaves the transcript incomplete, so the server transcribes.
const turn = () => new Promise((done) => setImmediate(done));
const never = () => new Promise<void>(() => {});
const shellWith = (part: Partial<import("../modules/ui/native-speech").SpeechBridge>): import("../modules/ui/native-speech").SpeechBridge => ({
  version: 1,
  availability: async () => ({ available: true, permission: "granted", input: "app", languages: [] }),
  start: async () => {},
  stop: async () => {},
  cancel: () => {},
  ...part,
});
const transcriptWith = (part: Partial<import("../modules/ui/native-speech").SpeechBridge>) => new speech.SpeechTranscript({ track, language: "de-DE", audio: "app", bridge: shellWith(part), elapsed: () => 0 });

test("a shell that never starts ends the recording's transcript after a while, incomplete", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let cancelled = 0;
  const transcript = transcriptWith({ start: never, cancel: () => { cancelled++; } });
  transcript.start();
  const finished = transcript.finish();
  await turn();
  t.mock.timers.tick(15_000);
  assert.deepEqual(await finished, { segments: [], complete: false });
  assert.equal(cancelled, 1);
});

test("a stop that fails or never answers leaves the transcript incomplete", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const stop of [never, () => Promise.reject(new Error("gone"))]) {
    const transcript = transcriptWith({ stop });
    transcript.start();
    await turn();
    const finished = transcript.finish();
    await turn();
    t.mock.timers.tick(15_000);
    assert.equal((await finished).complete, false);
  }
});

test("a guess the shell never settled leaves the transcript incomplete; sound from after stop is not heard", async () => {
  let say: (event: { type: string; text: string }) => void = () => {};
  const guessed = transcriptWith({ start: async (_request, hear) => { say = hear; } });
  guessed.start();
  await turn();
  say({ type: "partial", text: "halber Satz" });
  const heard = await guessed.finish();
  assert.deepEqual([heard.segments.map((segment) => segment.text), heard.complete], [["halber Satz"], false]);

  let open = () => {};
  const slow = fakeBridge({ startWait: new Promise<void>((done) => (open = done)) });
  const sound = fakeFeed();
  const listening = speech.listen({ track, language: "de-DE", purpose: "transcript", audio: "page", feed: sound.feed, bridge: slow.bridge, onFinal: () => {}, onError: () => {} });
  await turn();
  sound.push(new Int16Array([1, 2]));
  const stopped = listening.stop();
  sound.push(new Int16Array([3]));
  open();
  await stopped;
  assert.deepEqual(slow.audio, ["AQACAA=="]);
});
