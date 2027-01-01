// Existing recordings sent to a meeting block (lib/meeting-recorder.ts,
// uploadMeetingFiles): 4 MB pieces that go out again after a lost connection
// or a restarting server, a share that moves within a piece, and a cancel or
// a failure that leaves no open recording behind.
import { test } from "node:test";
import assert from "node:assert/strict";
import { uploadMeetingFiles } from "../lib/meeting-recorder";
import { isCancelled, UploadCancelled, type progressFetch } from "../lib/progress-fetch";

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
