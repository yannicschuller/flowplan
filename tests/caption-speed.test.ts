// Live captions that keep up (#1316): where the browser cuts its microphone
// (modules/calls/caption-chunker.ts), the captions' own lane to the speech
// recognition (modules/calls/caption-lane.ts: too old chunks dropped, only a
// speaker's newest waiting chunk kept, apart from the instance-wide queue)
// and the captions' model with its fallback (modules/calls/captions.ts).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-caption-speed-"));
for (const key of ["CALLS_CAPTION_MODEL", "CALLS_CAPTION_CONCURRENCY", "CALLS_CAPTION_MAX_AGE_SECONDS", "WHISPER_URL", "WHISPER_LANGUAGE"]) delete process.env[key];

const { CHUNKER, chunkStep, newChunk, rms } = await import("../modules/calls/caption-chunker");
const lane = await import("../modules/calls/caption-lane");
const { captionModels, captionModelMissing, CAPTION_MODEL } = await import("../modules/calls/captions");
const { takeSlot } = await import("../modules/platform/concurrency");
const { transcribe } = await import("../modules/transcription/transcribe");

// Feeds `levels` (one per 50 ms) and returns at which millisecond it cut how.
function feed(levels: number[]) {
  let state = newChunk();
  const cuts: [number, string][] = [];
  levels.forEach((level, i) => {
    const r = chunkStep(state, level, 50);
    state = r.state;
    if (r.step !== "none") {
      cuts.push([(i + 1) * 50, r.step]);
      state = newChunk(state.speaking);
    }
  });
  return cuts;
}
const ms = (n: number, level: number) => Array<number>(n / 50).fill(level);
const LOUD = 0.1,
  QUIET = 0.001;

test("chunker: silence rolls, never sends", () => {
  assert.deepEqual(feed(ms(4000, QUIET)), [
    [1500, "roll"],
    [3000, "roll"],
  ]);
});

test("chunker: cut at the first pause after 1.5 s of speech", () => {
  // Two seconds of speech, then quiet: sent after a pause of 300 ms.
  assert.deepEqual(feed([...ms(2000, LOUD), ...ms(1000, QUIET)]).slice(0, 1), [[2300, "send"]]);
  // A short "Ja." is sent as soon as 1.5 s have passed since it began.
  assert.deepEqual(feed([...ms(600, LOUD), ...ms(2000, QUIET)]).slice(0, 1), [[1500, "send"]]);
});

test("chunker: at most about 3 s of speech per chunk, and speech goes on in the next", () => {
  assert.deepEqual(feed(ms(7000, LOUD)), [
    [3000, "send"],
    [6000, "send"],
  ]);
});

test("chunker: a click is thrown away, a dip between words is no pause (hysteresis)", () => {
  assert.deepEqual(feed([...ms(100, LOUD), ...ms(2000, QUIET)]).slice(0, 1), [[1500, "roll"]]);
  // Between SPEECH_OFF and SPEECH_ON: still speech once it began – no cut until the cap.
  const between = (CHUNKER.SPEECH_ON + CHUNKER.SPEECH_OFF) / 2;
  assert.deepEqual(feed([...ms(500, LOUD), ...ms(3000, between)]).slice(0, 1), [[3000, "send"]]);
  // …but it does not start speech on its own.
  assert.deepEqual(feed(ms(1500, between)), [[1500, "roll"]]);
  assert.equal(Math.round(rms([0.5, -0.5, 0.5, -0.5]) * 100) / 100, 0.5);
  assert.equal(rms([]), 0);
});

test("lane: settings and the chunk's time", () => {
  assert.equal(lane.captionConcurrency({}), 2);
  assert.equal(lane.captionConcurrency({ CALLS_CAPTION_CONCURRENCY: "0" }), 0);
  assert.equal(lane.captionConcurrency({ CALLS_CAPTION_CONCURRENCY: "x" }), 2);
  assert.equal(lane.captionMaxAgeMs({}), 8000);
  assert.equal(lane.captionMaxAgeMs({ CALLS_CAPTION_MAX_AGE_SECONDS: "5" }), 5000);
  // Relative to the server's clock: never in the future, never older than a minute.
  assert.equal(lane.captionRecordedAt(300, 10_000), 9700);
  assert.equal(lane.captionRecordedAt(undefined, 10_000), 10_000);
  assert.equal(lane.captionRecordedAt(-5, 10_000), 10_000);
  assert.equal(lane.captionRecordedAt(10 * 60_000, 100_000), 40_000);
});

test("lane: a chunk too old when its turn comes is dropped without running", async () => {
  let clock = 100_000;
  let ran = 0;
  const work = async () => ++ran;
  // Too old on arrival.
  assert.deepEqual(await lane.inCaptionLane("c:a", clock - 9000, work, { now: () => clock, maxAgeMs: 8000, max: 1, take: async () => () => {} }), { done: false, dropped: "stale" });
  // Grows too old while it waits for a slot.
  let free = false;
  const waiting = lane.inCaptionLane("c:b", clock, work, {
    now: () => clock,
    maxAgeMs: 8000,
    max: 1,
    take: async () => (free ? () => {} : null),
    sleep: async () => {
      clock += 1000;
    },
  });
  assert.deepEqual(await waiting, { done: false, dropped: "stale" });
  free = true;
  assert.deepEqual(await lane.inCaptionLane("c:b", clock, work, { now: () => clock, max: 1, take: async () => () => {} }), { done: true, value: 1 });
  assert.equal(ran, 1);
});

test("lane: per speaker only the newest waiting chunk is kept", async () => {
  let busy = true;
  const ticks: (() => void)[] = [];
  const options = {
    max: 1,
    maxAgeMs: 60_000,
    take: async () => (busy ? null : () => {}),
    sleep: () => new Promise<void>((r) => ticks.push(r)),
  };
  const order: string[] = [];
  const first = lane.inCaptionLane("call:mara", Date.now(), async () => order.push("first"), options);
  const other = lane.inCaptionLane("call:vera", Date.now(), async () => order.push("vera"), options);
  await new Promise((r) => setImmediate(r));
  const second = lane.inCaptionLane("call:mara", Date.now(), async () => order.push("second"), options);
  await new Promise((r) => setImmediate(r));
  busy = false;
  for (let i = 0; i < 10; i++) {
    ticks.splice(0).forEach((r) => r());
    await new Promise((r) => setImmediate(r));
  }
  assert.deepEqual(await first, { done: false, dropped: "superseded" });
  assert.equal((await second).done, true);
  assert.equal((await other).done, true);
  assert.deepEqual(order.sort(), ["second", "vera"]);
});

// A local Whisper that answers after a moment and counts what it got.
let seen: string[] = [];
const whisper: Server = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    seen.push(body);
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ text: "Hallo" }));
  });
});
await new Promise<void>((resolve) => whisper.listen(0, "127.0.0.1", resolve));
const address = whisper.address();
assert.ok(address instanceof Object && "port" in address);
const whisperUrl = `http://127.0.0.1:${address.port}`;
after(() => whisper.close());

test("lane: captions never wait behind the instance-wide transcription queue", async () => {
  process.env.WHISPER_CONCURRENCY = "1";
  process.env.WHISPER_QUEUE_SECONDS = "1";
  // A recording holds the only slot of the instance-wide queue.
  const held = await takeSlot("transcription-running", 1);
  assert.ok(held);
  try {
    seen = [];
    const audio = new Blob([new Uint8Array(2000)], { type: "audio/ogg" });
    const started = Date.now();
    const outcome = await lane.inCaptionLane("call:ada", Date.now(), () => transcribe(audio, "caption.ogg", { endpoint: { url: whisperUrl, model: CAPTION_MODEL }, lane: "caption", language: "en" }));
    assert.equal(outcome.done && outcome.value.text, "Hallo");
    assert.ok(Date.now() - started < 900, "did not wait for the queue");
    // Plain json, vad_filter, the language and the captions' model.
    assert.match(seen[0], /name="response_format"\r\n\r\njson\r\n/);
    assert.match(seen[0], /name="vad_filter"\r\n\r\ntrue\r\n/);
    assert.match(seen[0], /name="language"\r\n\r\nen\r\n/);
    assert.match(seen[0], new RegExp(`name="model"\\r\\n\\r\\n${CAPTION_MODEL}\\r\\n`));
    assert.doesNotMatch(seen[0], /timestamp_granularities/);
    // A transcript still waits there (and gives up after WHISPER_QUEUE_SECONDS).
    await assert.rejects(() => transcribe(audio, "call.ogg", { endpoint: { url: whisperUrl } }), (e: Error & { status?: number }) => e.status === 503);
  } finally {
    held();
    delete process.env.WHISPER_CONCURRENCY;
    delete process.env.WHISPER_QUEUE_SECONDS;
  }
});

test("model: the captions' own, then the transcripts' – alone once the service lacks it", () => {
  const svc = { url: "http://whisper-a:8000", model: "Systran/faster-whisper-small" };
  assert.deepEqual(captionModels(svc, {}, 0), [CAPTION_MODEL, "Systran/faster-whisper-small"]);
  assert.deepEqual(captionModels(svc, { CALLS_CAPTION_MODEL: "Systran/faster-whisper-tiny" }, 0), ["Systran/faster-whisper-tiny", "Systran/faster-whisper-small"]);
  assert.deepEqual(captionModels({ ...svc, model: CAPTION_MODEL }, {}, 0), [CAPTION_MODEL]);
  captionModelMissing(svc, CAPTION_MODEL, 1000);
  assert.deepEqual(captionModels(svc, {}, 2000), ["Systran/faster-whisper-small"]);
  // Another service is not affected; after ten minutes it is asked again.
  assert.deepEqual(captionModels({ ...svc, url: "http://whisper-b:8000" }, {}, 2000), [CAPTION_MODEL, "Systran/faster-whisper-small"]);
  assert.deepEqual(captionModels(svc, {}, 1000 + 10 * 60_000 + 1), [CAPTION_MODEL, "Systran/faster-whisper-small"]);
});
