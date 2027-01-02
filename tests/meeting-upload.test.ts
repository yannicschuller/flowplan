// Existing recordings sent to a meeting block (lib/meeting-recorder.ts,
// uploadMeetingFiles): 4 MB pieces that go out again after a lost connection
// or a restarting server, a share that moves within a piece, and a cancel or
// a failure that leaves no open recording behind.
import { test } from "node:test";
import assert from "node:assert/strict";
import { uploadMeetingFiles } from "../lib/meeting-recorder";
import { isCancelled, UploadCancelled, type progressFetch } from "../lib/progress-fetch";
import { UnreadableFile } from "../lib/unreadable-file";

const MB = 1024 * 1024;
const input = (size = 9 * MB) => ({ meetingId: "m", pageId: "p", consent: true, language: "de", files: { mixed: new File([new Uint8Array(size)], "a.mp3", { type: "audio/mpeg" }) } });
const json = (data: unknown, status = 200) => Response.json(data, { status });
// A server: `answer` says what happens to the n-th request to an action.
function server(answer: (action: string, n: number, signal?: AbortSignal | null) => Response | Promise<Response> | undefined) {
  const calls: string[] = [];
  const seen = new Map<string, number>();
  const send: typeof progressFetch = async (url, init, onProgress) => {
    const { pathname, searchParams } = new URL(url, "http://x");
    const action = pathname.split("/").pop()! + (searchParams.get("index") ?? "");
    calls.push(action);
    const n = (seen.get(action) ?? 0) + 1;
    seen.set(action, n);
    if (init.signal?.aborted) throw new UploadCancelled();
    if (init.body instanceof Blob) onProgress({ loaded: init.body.size / 2, total: init.body.size });
    return (await answer(action, n, init.signal)) ?? json(action === "start" ? { session: 3 } : { ok: true });
  };
  return { send, calls };
}
const duration = async () => 60_000;
const wait = async () => {};

test("pieces go out again after a lost connection and a restarting server", async () => {
  const { send, calls } = server((action, n) => {
    if (action === "chunk1" && n === 1) throw new TypeError("Failed to fetch");
    if (action === "chunk2" && n < 3) return new Response("<html>Bad gateway</html>", { status: 502 });
    if (action === "finish" && n === 1) throw new TypeError("Failed to fetch");
  });
  const shares: number[] = [];
  await uploadMeetingFiles(input(), { send, duration, wait, onProgress: (share) => shares.push(Math.round(share * 100)) });
  assert.deepEqual(calls, ["start", "chunk0", "chunk1", "chunk1", "chunk2", "chunk2", "chunk2", "finish", "finish"]);
  // Half a piece counts, and one sent again does not take the share back.
  assert.deepEqual(shares, [22, 44, 67, 89, 94, 100]);
});

test("a refusal is the answer at once; the recording is given up", async () => {
  const { send, calls } = server((action) => (action === "chunk1" ? json({ error: "Der Speicherplatz reicht für diese Aufnahme nicht aus." }, 413) : undefined));
  await assert.rejects(uploadMeetingFiles(input(), { send, duration, wait }), (error: Error & { status?: number }) => error.status === 413 && /Speicherplatz/.test(error.message));
  assert.deepEqual(calls, ["start", "chunk0", "chunk1", "cancel"]);
});

test("without a connection for good: the error, after the last try", async () => {
  const { send, calls } = server((action) => {
    if (action === "chunk0" || action === "cancel") throw new TypeError("Failed to fetch");
  });
  await assert.rejects(uploadMeetingFiles(input(), { send, duration, wait }), TypeError);
  assert.deepEqual(calls, ["start", ...Array(5).fill("chunk0"), "cancel"]);
});

test("the last piece lost after its last byte: not all of it is there, so it can still be cancelled", async () => {
  const { send } = server((action, n) => {
    if (action === "chunk1" && n === 1) throw new TypeError("Failed to fetch");
  });
  const shares: number[] = [];
  let atPause = 0;
  const whole: typeof progressFetch = (url, init, onProgress) => send(url, init, ({ total }) => onProgress({ loaded: total, total }));
  await uploadMeetingFiles(input(5 * MB), { send: whole, duration, wait: async () => void (atPause = shares.at(-1)!), onProgress: (share) => shares.push(share) });
  assert.ok(atPause > 0.9 && atPause < 1);
  assert.equal(shares.at(-1), 1);
});

test("cancel ends the request under way and the recording on the server", async () => {
  const control = new AbortController();
  const { send, calls } = server((action, _n, signal) => {
    if (action !== "chunk1") return;
    setTimeout(() => control.abort(), 1);
    return new Promise((_, lost) => signal!.addEventListener("abort", () => lost(new UploadCancelled()), { once: true }));
  });
  await assert.rejects(uploadMeetingFiles(input(), { send, duration, wait, signal: control.signal }), isCancelled);
  assert.deepEqual(calls, ["start", "chunk0", "chunk1", "cancel"]);
  // While it waits for the next try.
  const second = new AbortController();
  const gone = server((action) => {
    if (action !== "chunk0") return;
    setTimeout(() => second.abort(), 1);
    throw new TypeError("Failed to fetch");
  });
  await assert.rejects(uploadMeetingFiles(input(), { send: gone.send, duration, signal: second.signal }), isCancelled);
  assert.deepEqual(gone.calls, ["start", "chunk0", "cancel"]);
});

test("cancelled while it starts, or without an answer to the cancel: nobody waits, nothing stays open", async () => {
  // The start still tells which recording to give up.
  const control = new AbortController();
  const starting = server((action, _n, signal) => {
    if (action !== "start") return;
    setTimeout(() => control.abort(), 1);
    return new Promise((done, lost) => {
      signal!.addEventListener("abort", () => lost(new UploadCancelled()), { once: true });
      setTimeout(() => done(json({ session: 3 })), 20);
    });
  });
  await assert.rejects(uploadMeetingFiles(input(), { send: starting.send, duration, wait, signal: control.signal }), isCancelled);
  assert.deepEqual(starting.calls, ["start", "cancel"]);
  // While the length is read, which can take seconds.
  const second = new AbortController();
  const reading = server(() => undefined);
  const endless = () => (setTimeout(() => second.abort(), 1), new Promise<number>(() => {}));
  await assert.rejects(uploadMeetingFiles(input(), { send: reading.send, duration: endless, wait, signal: second.signal }), isCancelled);
  assert.deepEqual(reading.calls, ["start", "cancel"]);
  // A dead connection: the cancel is not waited for forever.
  const dead = server((action, _n, signal) => {
    if (action === "chunk0") return json({ error: "Nein." }, 403);
    if (action === "cancel") return new Promise((_, lost) => signal!.addEventListener("abort", () => lost(new UploadCancelled()), { once: true }));
  });
  await assert.rejects(uploadMeetingFiles(input(), { send: dead.send, duration, wait }), /Nein/);
  assert.deepEqual(dead.calls, ["start", "chunk0", "cancel"]);
});

test("an ended session is noticed, a file that is gone is named, an empty one has no share", async () => {
  const seen: number[] = [];
  const out = server((action) => (action === "chunk0" ? json({ error: "Bitte melde dich an." }, 401) : undefined));
  await assert.rejects(uploadMeetingFiles(input(), { send: out.send, duration, wait, onStatus: (status) => seen.push(status) }), /./);
  assert.deepEqual(seen, [200, 401]);
  const gone = server((action) => {
    if (action === "chunk0") throw new TypeError("Failed to fetch");
  });
  const moved = input();
  moved.files.mixed.slice = () => ({ arrayBuffer: () => Promise.reject(new DOMException("gone", "NotReadableError")) }) as unknown as Blob;
  await assert.rejects(uploadMeetingFiles(moved, { send: gone.send, duration, wait }), (error: Error) => error instanceof UnreadableFile && error.message.includes("a.mp3"));
  assert.deepEqual(gone.calls, ["start", "chunk0", "cancel"]);
  const shares: number[] = [];
  await uploadMeetingFiles(input(0), { send: server(() => undefined).send, duration, wait, onProgress: (share) => shares.push(share) });
  assert.deepEqual(shares, [0]);
});
