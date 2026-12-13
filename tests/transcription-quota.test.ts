// Transcription quotas, the queue, Mistral and splitting for cloud services
// (#817): modules/admin/user-limits.ts (precedence), modules/transcription/transcription-quota.ts
// (reserve, settle, release), modules/transcription/transcribe.ts (WHISPER_CONCURRENCY,
// WHISPER_PROVIDER=mistral, WHISPER_UPLOAD_MAX_MB) and modules/transcription/audio-split.ts.
// Every service here is a local mock; nothing goes to the network.
import { rejectionMessage, rejectionStatus } from "./helpers/rejection";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { tcpAddress } from "./helpers/tcp-address";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-transcription-quota-"));
for (const name of ["WHISPER_URL", "WHISPER_PROVIDER", "WHISPER_UPLOAD_MAX_MB", "WHISPER_CONCURRENCY", "WHISPER_DIARIZE", "WHISPER_PROMPT", "WHISPER_LANGUAGE", "TRANSCRIBE_DEFAULT_MINUTES", "TRANSCRIBE_DEFAULT_MAX_MINUTES", "TRANSCRIBE_DEFAULT_LIVE", "MEETING_LIVE_TRANSCRIPTION"])
  delete process.env[name];
const { run, one } = await import("../modules/platform/db");
const limits = await import("../modules/admin/user-limits");
const quota = await import("../modules/transcription/transcription-quota");
const { transcribe, whisperFields, withTranscriptionSlot, parseTranscription, joinTranscripts, whisperProvider } = await import("../modules/transcription/transcribe");
const { audioDuration, splitAudio, AudioSplitError } = await import("../modules/transcription/audio-split");

const person = async (isAdmin = false) => {
  const id = randomUUID();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", id, `test:${id}`, "Test", `${id}@example.test`);
  return { id, isAdmin };
};

// ---- Audio for the tests ----

// PCM WAV, 16 kHz mono 16 bit: 32 000 bytes per second.
function wav(seconds: number) {
  const data = Math.round(seconds * 16_000) * 2;
  const b = Buffer.alloc(44 + data);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + data, 4);
  b.write("WAVE", 8);
  b.write("fmt ", 12);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16_000, 24);
  b.writeUInt32LE(32_000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(data, 40);
  return new Uint8Array(b);
}
// An Ogg page with one packet of `body` bytes.
function oggPage(granule: number, body: Buffer, flags = 0, seq = 0) {
  const segments: number[] = [];
  let left = body.length;
  while (left >= 255) {
    segments.push(255);
    left -= 255;
  }
  segments.push(left);
  const head = Buffer.alloc(27);
  head.write("OggS", 0);
  head[5] = flags;
  head.writeBigUInt64LE(BigInt(granule), 6);
  head.writeUInt32LE(1, 14);
  head.writeUInt32LE(seq, 18);
  head[26] = segments.length;
  return Buffer.concat([head, Buffer.from(segments), body]);
}
// Ogg Opus: OpusHead (pre-skip 312), OpusTags, then a page per second.
function oggOpus(seconds: number, pageBytes = 3000) {
  const opusHead = Buffer.alloc(19);
  opusHead.write("OpusHead", 0);
  opusHead[8] = 1;
  opusHead[9] = 1;
  opusHead.writeUInt16LE(312, 10);
  opusHead.writeUInt32LE(48_000, 12);
  const tags = Buffer.from("OpusTags\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000", "latin1");
  const pages = [oggPage(0, opusHead, 2, 0), oggPage(0, tags, 0, 1)];
  for (let s = 1; s <= seconds; s++) pages.push(oggPage(312 + s * 48_000, Buffer.alloc(pageBytes, s), 0, s + 1));
  return new Uint8Array(Buffer.concat(pages));
}
const webm = () => new Uint8Array(Buffer.concat([0, 1, 2, 3, 4].map((i) => readFileSync(resolve(import.meta.dirname, "fixtures/mediarecorder", `chunk${i}`)))));

// ---- A local transcription service ----

type Seen = { url: string; auth: string; fields: [string, string][]; file: Buffer };
const seen: Seen[] = [];
let answer: (s: Seen) => { text: string; duration?: number; segments?: { start: number; end: number; text: string; speaker_id?: string }[] } = () => ({ text: "Hallo.", duration: 1, segments: [{ start: 0, end: 1, text: "Hallo." }] });
let running = 0,
  most = 0,
  delay = 0;
function multipart(req: IncomingMessage, body: Buffer): Seen {
  const boundary = /boundary=(.+)$/.exec(req.headers["content-type"] || "")![1];
  const fields: [string, string][] = [];
  let file = Buffer.alloc(0);
  const text = body.toString("latin1");
  for (const part of text.split(`--${boundary}`).slice(1, -1)) {
    const name = /name="([^"]+)"/.exec(part)![1];
    const value = part.slice(part.indexOf("\r\n\r\n") + 4, -2);
    if (/filename=/.test(part)) file = Buffer.from(value, "latin1");
    else fields.push([name, Buffer.from(value, "latin1").toString("utf8")]);
  }
  return { url: req.url || "", auth: String(req.headers.authorization || ""), fields, file };
}
const server = createServer((req: IncomingMessage, res: ServerResponse) => {
  const chunks: Buffer[] = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    running++;
    most = Math.max(most, running);
    const s = multipart(req, Buffer.concat(chunks));
    seen.push(s);
    setTimeout(() => {
      running--;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(answer(s)));
    }, delay);
  });
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${tcpAddress(server.address()).port}`;
after(() => server.close());
const field = (s: Seen, name: string) => s.fields.filter(([k]) => k === name).map(([, v]) => v);

// ---- Precedence ----

test("transcription limits: own value, else the most generous group (0 = unlimited, live on wins), else the environment's default", () => {
  const settings = { defaultUserStorageMb: 0, defaultUserWorkspaces: 0, maxUploadMb: 100 };
  const defaults = { transcriptionMinutes: 60, recordingMaxMinutes: 30, liveTranscription: false };
  const rules = [
    { target: "dir:Plus", limits: { transcriptionMinutes: 600, recordingMaxMinutes: 120, liveTranscription: true } },
    { target: "dir:Pro", limits: { transcriptionMinutes: 1800, recordingMaxMinutes: 120 } },
    { target: "dir:Team", limits: { transcriptionMinutes: 0, liveTranscription: false } },
  ];
  // The default for nobody's groups.
  let r = limits.resolveUserLimits({}, rules, [], settings, defaults);
  assert.deepEqual([r.values.transcriptionMinutes, r.values.recordingMaxMinutes, r.values.liveTranscription], [60, 30, false]);
  assert.equal(r.sources.transcriptionMinutes.from, "default");
  // Plus and Pro: the larger value; live only from Plus.
  r = limits.resolveUserLimits({}, rules, ["dir:Plus", "dir:Pro"], settings, defaults);
  assert.deepEqual([r.values.transcriptionMinutes, r.values.recordingMaxMinutes, r.values.liveTranscription], [1800, 120, true]);
  assert.deepEqual(r.sources.transcriptionMinutes, { from: "group", group: "dir:Pro" });
  assert.deepEqual(r.sources.liveTranscription, { from: "group", group: "dir:Plus" });
  // 0 = unlimited is the most generous; live "on" beats a group's "off".
  r = limits.resolveUserLimits({}, rules, ["dir:Plus", "dir:Team"], settings, defaults);
  assert.equal(r.values.transcriptionMinutes, 0);
  assert.equal(r.values.liveTranscription, true);
  // The account's own value wins, also "off" and fewer minutes.
  r = limits.resolveUserLimits({ transcriptionMinutes: 5, liveTranscription: false }, rules, ["dir:Plus"], settings, defaults);
  assert.deepEqual([r.values.transcriptionMinutes, r.values.liveTranscription], [5, false]);
  assert.equal(r.sources.liveTranscription.from, "user");
});

test("the instance defaults come from the environment", () => {
  assert.deepEqual(limits.transcriptionDefaults(), { transcriptionMinutes: 0, recordingMaxMinutes: 0, liveTranscription: true });
  process.env.TRANSCRIBE_DEFAULT_MINUTES = "60";
  process.env.TRANSCRIBE_DEFAULT_MAX_MINUTES = "500";
  process.env.TRANSCRIBE_DEFAULT_LIVE = "off";
  assert.deepEqual(limits.transcriptionDefaults(), { transcriptionMinutes: 60, recordingMaxMinutes: 120, liveTranscription: false });
  for (const name of ["TRANSCRIBE_DEFAULT_MINUTES", "TRANSCRIBE_DEFAULT_MAX_MINUTES", "TRANSCRIBE_DEFAULT_LIVE"]) delete process.env[name];
});

test("limits per account and group are stored and validated", async () => {
  const user = await person();
  await limits.setUserLimits(user.id, { transcriptionMinutes: 90, recordingMaxMinutes: 30, liveTranscription: false });
  assert.deepEqual(await limits.storedUserLimits(user.id), { transcriptionMinutes: 90, recordingMaxMinutes: 30, liveTranscription: false });
  const eff = await quota.transcriptionLimits(user);
  assert.deepEqual(eff, { minutes: 90, recordingMaxMinutes: 30, live: false, admin: false });
  await assert.rejects(() => limits.setUserLimits(user.id, { recordingMaxMinutes: 121 }));
  // MEETING_LIVE_TRANSCRIPTION=off switches live off for everyone.
  await limits.setUserLimits(user.id, { liveTranscription: true });
  process.env.MEETING_LIVE_TRANSCRIPTION = "off";
  assert.equal((await quota.transcriptionLimits(user)).live, false);
  delete process.env.MEETING_LIVE_TRANSCRIPTION;
  // Administrators are not limited.
  const admin = await person(true);
  await limits.setUserLimits(admin.id, { transcriptionMinutes: 1 });
  assert.deepEqual(await quota.transcriptionLimits(admin), { minutes: 0, recordingMaxMinutes: 120, live: true, admin: true });
});

// ---- Reserve, settle, release ----

test("minutes are reserved before, settled with the real length after, released on failure", async () => {
  const user = await person();
  await limits.setUserLimits(user.id, { transcriptionMinutes: 10 });
  const now = Date.UTC(2026, 11, 2, 12);
  const r1 = await quota.reserveTranscription(user, 300, 60_000, now);
  assert.equal((await quota.usedTranscriptionSeconds(user.id, now)).used, 300);
  // A second one that does not fit next to the first: refused (429).
  await assert.rejects(() => quota.reserveTranscription(user, 301, 60_000, now), (e: Error & { status?: number }) => e.status === 429 && /reichen für diese Aufnahme nicht \(noch 5 von 10 Minuten/.test(e.message));
  const r2 = await quota.reserveTranscription(user, 200, 60_000, now);
  // Settled with the real length, released without counting.
  await quota.settleTranscription(r1, 250.2);
  await quota.releaseTranscription(r2);
  assert.deepEqual(await quota.usedTranscriptionSeconds(user.id, now), { settled: 251, reserved: 0, used: 251 });
  assert.equal((await one<{ requests: number }>("SELECT requests FROM transcription_usage WHERE user_id=?", user.id))!.requests, 1);
  const view = await quota.transcriptionQuota(user, now);
  assert.equal(view.leftSeconds, 349);
  assert.equal(view.month, "2026-12");
  assert.equal(view.resetAt, Date.UTC(2027, 0, 1));
  // A reservation of a crashed process lapses.
  await quota.reserveTranscription(user, 340, 60_000, now);
  await assert.rejects(() => quota.reserveTranscription(user, 60, 60_000, now));
  await assert.doesNotReject(() => quota.reserveTranscription(user, 60, 60_000, now + 120_000));
  // Used up: a clear message; the next month starts again.
  await quota.settleTranscription(await quota.reserveTranscription(user, 349, 60_000, now + 200_000), 349);
  await assert.rejects(() => quota.assertMinutesLeft(user, now), /Transkriptionsminuten für diesen Monat sind aufgebraucht/);
  await assert.doesNotReject(() => quota.reserveTranscription(user, 600, 60_000, Date.UTC(2027, 0, 1)));
  // Unlimited and administrators: counted, never refused.
  const admin = await person(true);
  await quota.settleTranscription(await quota.reserveTranscription(admin, 99_999, 60_000, now), 99_999);
  assert.equal((await quota.transcriptionQuota(admin, now)).leftSeconds, null);
});

test("the longest recording is checked", async () => {
  const user = await person();
  await limits.setUserLimits(user.id, { recordingMaxMinutes: 1 });
  await assert.doesNotReject(() => quota.assertRecordingLength(user, 60));
  await assert.rejects(() => quota.assertRecordingLength(user, 90), /höchstens 1 Minuten je Aufnahme/);
});

test("transcribe() counts the service's length against the person and refuses beyond it", async () => {
  process.env.WHISPER_URL = base;
  const user = await person();
  await limits.setUserLimits(user.id, { transcriptionMinutes: 1, recordingMaxMinutes: 1 });
  answer = () => ({ text: "Eins.", duration: 20.4, segments: [{ start: 0, end: 20, text: "Eins." }] });
  await transcribe(new Blob([wav(20)], { type: "audio/wav" }), "a.wav", { user });
  assert.equal((await quota.usedTranscriptionSeconds(user.id)).settled, 21);
  // 45 s more do not fit (21 + 45 > 60): nothing is sent.
  const before = seen.length;
  await assert.rejects(() => transcribe(new Blob([wav(45)], { type: "audio/wav" }), "b.wav", { user }), (e: Error & { status?: number }) => e.status === 429);
  // Longer than the longest recording: 413.
  await assert.rejects(() => transcribe(new Blob([wav(70)], { type: "audio/wav" }), "c.wav", { user }), (e: Error & { status?: number }) => e.status === 413);
  assert.equal(seen.length, before);
  // A failing service releases the reservation.
  answer = () => {
    throw new Error("down");
  };
  const failing = createServer((_req, res) => {
    res.statusCode = 500;
    res.end("{}");
  });
  await new Promise<void>((r) => failing.listen(0, "127.0.0.1", r));
  process.env.WHISPER_URL = `http://127.0.0.1:${tcpAddress(failing.address()).port}`;
  await assert.rejects(() => transcribe(new Blob([wav(10)], { type: "audio/wav" }), "d.wav", { user }));
  failing.close();
  assert.deepEqual(await quota.usedTranscriptionSeconds(user.id), { settled: 21, reserved: 0, used: 21 });
  // The overlap of a meeting's live windows counts once.
  process.env.WHISPER_URL = base;
  answer = () => ({ text: "Zwei.", duration: 30, segments: [] });
  await limits.setUserLimits(user.id, { transcriptionMinutes: 0 });
  await transcribe(new Blob([wav(30)], { type: "audio/wav" }), "e.wav", { user, chargedUntil: 25 });
  assert.equal((await quota.usedTranscriptionSeconds(user.id)).settled, 26);
  delete process.env.WHISPER_URL;
});

// ---- A length the file does not tell ----

// A FLAC file (audio-split.ts reads no length from it) of `bytes` bytes.
const flac = (bytes: number) => new Blob([new Uint8Array(Buffer.concat([Buffer.from("fLaC"), Buffer.alloc(bytes - 4, 1)]))], { type: "audio/flac" });

test("a length the file does not tell is not taken from the client: the most its bytes can hold is reserved and checked", async () => {
  process.env.WHISPER_URL = base;
  process.env.TRANSCRIBE_DEFAULT_MINUTES = "10";
  try {
    answer = () => ({ text: "Lang.", duration: 3600, segments: [] });
    // An hour of audio, said to be a second long, five times at once: each
    // is reserved as long as its bytes can hold (a 1 MB FLAC: 1000 s at
    // 8 kbit/s, more than the 600 s left) – refused before the service.
    const user = await person();
    const before = seen.length;
    const results = await Promise.allSettled([1, 2, 3, 4, 5].map((i) => transcribe(flac(1_000_000), `${i}.flac`, { user, durationHint: 1 })));
    assert.deepEqual(results.map((r) => (r.status === "rejected" ? rejectionStatus(r.reason) : "ok")), [429, 429, 429, 429, 429]);
    assert.equal(seen.length, before, "nothing reached the transcription service");
    assert.match(results[0].status === "rejected" ? rejectionMessage(results[0].reason) : "", /^Die Länge dieser Aufnahme lässt sich nicht aus der Datei bestimmen; sie könnte bis zu 17 Minuten lang sein, dir bleiben noch 10 von 10 Minuten/);
    assert.deepEqual(await quota.usedTranscriptionSeconds(user.id), { settled: 0, reserved: 0, used: 0 });
    // Smaller files at once: together never more than is left (200 s each, 600 s left).
    answer = () => ({ text: "Kurz.", duration: 150, segments: [] });
    const parallel = await Promise.allSettled([1, 2, 3, 4, 5].map((i) => transcribe(flac(200_000), `${i}.flac`, { user, durationHint: 1 })));
    assert.equal(parallel.filter((r) => r.status === "fulfilled").length, 3);
    assert.ok(parallel.every((r) => r.status === "fulfilled" || rejectionStatus(r.reason) === 429));
    assert.equal(seen.length, before + 3);
    // Settled with the service's length.
    assert.deepEqual(await quota.usedTranscriptionSeconds(user.id), { settled: 450, reserved: 0, used: 450 });
    // The longest recording applies to that bound too (413, before the service).
    const short = await person();
    await limits.setUserLimits(short.id, { recordingMaxMinutes: 1 });
    await assert.rejects(
      () => transcribe(flac(100_000), "long.flac", { user: short, durationHint: 1 }),
      (e: Error & { status?: number }) => e.status === 413 && /könnte länger sein als die erlaubten 1 Minuten je Aufnahme/.test(e.message),
    );
    assert.equal(seen.length, before + 3);
    // An honest short file still passes; without the service's length the
    // browser's counts, at most the bound.
    const honest = await person();
    answer = () => ({ text: "Hallo." });
    await transcribe(flac(30_000), "short.flac", { user: honest, durationHint: 12 });
    assert.equal((await quota.usedTranscriptionSeconds(honest.id)).settled, 12);
    await transcribe(flac(30_000), "short.flac", { user: honest, durationHint: 5000 });
    assert.equal((await quota.usedTranscriptionSeconds(honest.id)).settled, 42, "the hint is capped by the bound (30 s)");
    // Recordings whose length the file tells are unchanged.
    answer = () => ({ text: "Eins.", duration: 20, segments: [] });
    await transcribe(new Blob([wav(20)], { type: "audio/wav" }), "a.wav", { user: honest, durationHint: 1 });
    assert.equal((await quota.usedTranscriptionSeconds(honest.id)).settled, 62);
  } finally {
    delete process.env.TRANSCRIBE_DEFAULT_MINUTES;
    delete process.env.WHISPER_URL;
  }
});

test("a header that claims less time than its bytes need is no length", async () => {
  const { plausibleAudioDuration, audioLengthBound } = await import("../modules/transcription/audio-split");
  const honest = wav(10);
  assert.equal(plausibleAudioDuration(honest, "audio/wav"), 10);
  // The same samples, the header's byte rate raised: "a hundredth of a second".
  const lying = new Uint8Array(honest);
  new DataView(lying.buffer).setUint32(28, 32_000_000, true);
  assert.ok(audioDuration(lying, "audio/wav")! < 0.02);
  assert.equal(plausibleAudioDuration(lying, "audio/wav"), null);
  assert.equal(audioLengthBound(1_000_000, 7200), 1000);
  assert.equal(audioLengthBound(100_000_000, 7200), 7200);
});

// ---- The queue ----

test("WHISPER_CONCURRENCY: at most N requests at a time, the others wait", async () => {
  process.env.WHISPER_URL = base;
  process.env.WHISPER_CONCURRENCY = "1";
  answer = () => ({ text: "x", duration: 1, segments: [] });
  delay = 80;
  most = 0;
  await Promise.all([1, 2, 3].map((i) => transcribe(new Blob([wav(1)], { type: "audio/wav" }), `${i}.wav`)));
  assert.equal(most, 1);
  process.env.WHISPER_CONCURRENCY = "2";
  most = 0;
  await Promise.all([1, 2, 3, 4].map((i) => transcribe(new Blob([wav(1)], { type: "audio/wav" }), `${i}.wav`)));
  assert.equal(most, 2);
  // 0: no limit.
  process.env.WHISPER_CONCURRENCY = "0";
  let inside = 0,
    peak = 0;
  await Promise.all(
    [1, 2, 3].map(() =>
      withTranscriptionSlot(async () => {
        inside++;
        peak = Math.max(peak, inside);
        const slot = Promise.withResolvers<void>();
        setTimeout(() => {
          inside--;
          slot.resolve();
        }, 20);
        await slot.promise;
      }),
    ),
  );
  assert.equal(peak, 3);
  delay = 0;
  delete process.env.WHISPER_CONCURRENCY;
  delete process.env.WHISPER_URL;
});

// ---- Mistral ----

test("Mistral: segment timestamps, diarize, the glossary as context_bias, no language; its answer becomes Flowplan's segments", async () => {
  process.env.WHISPER_URL = "https://api.mistral.ai";
  assert.equal(whisperProvider(), "mistral");
  process.env.WHISPER_URL = base;
  assert.equal(whisperProvider(), "openai");
  process.env.WHISPER_PROVIDER = "mistral";
  process.env.WHISPER_DIARIZE = "on";
  process.env.WHISPER_PROMPT = "Flowplan, Voxtral";
  process.env.WHISPER_LANGUAGE = "de";
  const fields = whisperFields("mistral", "json", { glossary: "Ada Lovelace\nflowplan\n" + Array.from({ length: 120 }, (_, i) => `Term${i}`).join(", ") });
  assert.deepEqual(fields.slice(0, 3), [
    ["model", "voxtral-mini-latest"],
    ["timestamp_granularities", "segment"],
    ["diarize", "true"],
  ]);
  const bias = fields.filter(([k]) => k === "context_bias").map(([, v]) => v);
  assert.equal(bias.length, 100);
  assert.deepEqual(bias.slice(0, 3), ["Flowplan", "Voxtral", "Ada Lovelace"]);
  assert.ok(!fields.some(([k]) => k === "language" || k === "response_format" || k === "prompt"));

  process.env.WHISPER_API_KEY = `test-${randomUUID()}`;
  answer = () => ({
    model: "voxtral-mini-2507",
    text: "Hallo zusammen. Guten Morgen.",
    language: "de",
    segments: [
      { text: " Hallo zusammen.", start: 0.2, end: 1.8, speaker_id: "speaker_1" },
      { text: "Guten Morgen.", start: 2, end: 3.1, speaker_id: "speaker_2" },
    ],
    usage: { prompt_audio_seconds: 3, prompt_tokens: 4, total_tokens: 40 },
  });
  const result = await transcribe(new Blob([wav(3)], { type: "audio/wav" }), "m.wav", { glossary: "Ada" });
  const s = seen.at(-1)!;
  assert.equal(s.url, "/v1/audio/transcriptions");
  assert.equal(s.auth, `Bearer ${process.env.WHISPER_API_KEY}`);
  assert.deepEqual(field(s, "context_bias"), ["Flowplan", "Voxtral", "Ada"]);
  assert.deepEqual(field(s, "language"), []);
  assert.equal(result.speakers, true);
  assert.deepEqual(
    result.segments.map((x) => [x.start, x.end, x.text, x.speaker]),
    [
      [0.2, 1.8, "Hallo zusammen.", "speaker_1"],
      [2, 3.1, "Guten Morgen.", "speaker_2"],
    ],
  );
  assert.equal(result.duration, 3);
  // `speaker` works as well.
  assert.equal(parseTranscription({ segments: [{ text: "a", start: 0, end: 1, speaker: 2 }] }).segments[0].speaker, "2");
  for (const name of ["WHISPER_PROVIDER", "WHISPER_DIARIZE", "WHISPER_PROMPT", "WHISPER_LANGUAGE", "WHISPER_API_KEY", "WHISPER_URL"]) delete process.env[name];
});

// ---- Splitting ----

test("durations from the container: WebM, Ogg Opus, WAV", () => {
  assert.ok(Math.abs(audioDuration(webm(), "audio/webm")! - 4.52) < 0.05);
  assert.ok(Math.abs(audioDuration(oggOpus(10), "audio/ogg")! - 10) < 0.01);
  assert.equal(audioDuration(wav(12.5), "audio/wav"), 12.5);
  assert.equal(audioDuration(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), "audio/aac"), null);
});

test("splitting: WebM on clusters, Ogg on pages, WAV on frames – each part under the limit with its start", async () => {
  const w = webm();
  const parts = splitAudio(w, "audio/webm", 6000);
  assert.ok(parts.length >= 4);
  assert.ok(parts.every((p) => p.blob.size <= 6000));
  assert.equal(parts[0].start, 0);
  assert.ok(parts.every((p, i) => !i || p.start > parts[i - 1].start));
  // Each part starts with the EBML header.
  for (const p of parts) assert.deepEqual([...new Uint8Array(await p.blob.arrayBuffer()).subarray(0, 4)], [0x1a, 0x45, 0xdf, 0xa3]);

  const o = oggOpus(10);
  const oggParts = splitAudio(o, "audio/ogg", 10_000);
  assert.equal(oggParts.length, 4);
  assert.deepEqual(
    oggParts.map((p) => Math.round(p.start)),
    [0, 3, 6, 9],
  );
  for (const p of oggParts) assert.equal(Buffer.from(await p.blob.arrayBuffer()).subarray(28, 36).toString("latin1"), "OpusHead");

  const pcm = wav(10);
  const wavParts = splitAudio(pcm, "audio/wav", 100_000);
  assert.equal(wavParts.length, 4);
  assert.deepEqual(
    wavParts.map((p) => Math.round(p.start * 100) / 100),
    [0, 3.12, 6.25, 9.37],
  );
  let total = 0;
  for (const p of wavParts) {
    const bytes = new Uint8Array(await p.blob.arrayBuffer());
    assert.ok(bytes.length <= 100_000);
    total += audioDuration(bytes, "audio/wav")!;
  }
  assert.equal(Math.round(total * 1000) / 1000, 10);
  // Formats that cannot be split safely are refused.
  const m4a = new Uint8Array(200);
  m4a.set(Buffer.from("ftypM4A "), 4);
  assert.throws(() => splitAudio(m4a, "audio/mp4", 100), AudioSplitError);
});

test("WHISPER_UPLOAD_MAX_MB: larger recordings go in parts one after another, the segments joined with shifted times", async () => {
  process.env.WHISPER_URL = base;
  process.env.WHISPER_UPLOAD_MAX_MB = "0.15";
  delay = 0;
  most = 0;
  answer = (s) => {
    const seconds = (s.file.length - 44) / 32_000;
    return { text: "Teil.", duration: seconds, segments: [{ start: 0.5, end: seconds - 0.5, text: "Teil." }] };
  };
  const before = seen.length;
  // 10 s = 320 KB; the limit leaves ~88 KB per part.
  const result = await transcribe(new Blob([wav(10)], { type: "audio/wav" }), "lang.wav");
  const sent = seen.slice(before);
  assert.ok(sent.length >= 3);
  assert.ok(sent.every((s) => s.file.length <= 0.15 * 1024 * 1024));
  assert.equal(result.segments.length, sent.length);
  assert.equal(result.segments[0].start, 0.5);
  assert.ok(result.segments.every((x, i) => !i || x.start > result.segments[i - 1].end));
  assert.ok(Math.abs(result.duration! - 10) < 0.01);
  assert.equal(result.text, sent.map(() => "Teil.").join(" "));
  // A format that cannot be split: a clear refusal, nothing sent.
  const big = new Uint8Array(400_000);
  big.set(Buffer.from("ftypM4A "), 4);
  await assert.rejects(() => transcribe(new Blob([big], { type: "audio/mp4" }), "x.m4a"), /lässt sich in diesem Format nicht aufteilen/);
  assert.deepEqual(
    joinTranscripts([
      { transcript: { text: "a", segments: [{ start: 1, end: 2, text: "a" }], speakers: false }, start: 0 },
      { transcript: { text: "b", segments: [{ start: 1, end: 2, text: "b", speaker: "S1" }], duration: 3, speakers: true }, start: 10 },
    ]),
    { text: "a b", segments: [{ start: 1, end: 2, text: "a" }, { start: 11, end: 12, text: "b", speaker: "S1" }], duration: 13, speakers: true },
  );
  delete process.env.WHISPER_UPLOAD_MAX_MB;
  delete process.env.WHISPER_URL;
});
