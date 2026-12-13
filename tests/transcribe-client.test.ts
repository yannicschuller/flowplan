import assert from "node:assert/strict";
import { test } from "node:test";
import { transcribeRecording } from "../modules/transcription/transcribe-client";

const partBytes = 4 * 1024 * 1024;

test("single and chunked recordings return the same transcript across the upload threshold", async (t) => {
  const signal = new AbortController().signal;
  const requests: string[] = [];
  const chunkSizes: number[] = [];
  const progress: number[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const { pathname, searchParams } = new URL(url, "http://localhost");
    requests.push(pathname);
    assert.equal(init.signal, signal);
    if (pathname.endsWith("/chunk")) {
      assert.equal(searchParams.get("index"), String(chunkSizes.length));
      if (!(init.body instanceof Blob)) throw new TypeError("Expected a Blob chunk");
      chunkSizes.push(init.body.size);
      return Response.json({ ok: true });
    }
    return Response.json({ text: "hello", duration: 3, speakers: 1 });
  });

  for (const size of [partBytes, partBytes + 1]) {
    const result = await transcribeRecording(new File([new Uint8Array(size)], "note.webm"), "page", {
      signal,
      onProgress: (share) => progress.push(share),
    });
    assert.deepEqual(result, { text: "hello", duration: 3, speakers: true, segments: [] });
  }
  assert.deepEqual(requests, ["/api/transcribe", "/api/transcribe/chunk", "/api/transcribe/chunk", "/api/transcribe/finish"]);
  assert.deepEqual(chunkSizes, [partBytes, 1]);
  assert.deepEqual(progress, [0.5, 1]);
});

test("cancelling a chunked upload prevents the finish request", async (t) => {
  const controller = new AbortController();
  let sent = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(init.signal, controller.signal);
    init.signal.throwIfAborted();
    assert.match(url, /^\/api\/transcribe\/chunk\?/);
    sent++;
    return Response.json({ ok: true });
  });
  const file = new File([new Uint8Array(partBytes + 1)], "note.webm");
  await assert.rejects(transcribeRecording(file, "page", {
    signal: controller.signal,
    onProgress: () => controller.abort(),
  }), { name: "AbortError" });
  assert.equal(sent, 1);
});
