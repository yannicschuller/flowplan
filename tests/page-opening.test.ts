// The one page being opened (components/page-opening.ts): what was asked for
// before ends, and the same page opened twice quickly is asked for once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pageOpening, TWICE_MS } from "../components/page-opening";

test("opening another page ends the request of the one before", () => {
  const load = pageOpening();
  const a = load.begin("#page=a");
  assert.equal(a.signal.aborted, false);
  const b = load.begin("#page=b");
  assert.equal(a.signal.aborted, true);
  assert.equal(b.signal.aborted, false);
  // The first one ends late: it does not touch the second.
  a.done();
  assert.ok(load.twice("#page=b"));
  load.stop();
  assert.equal(b.signal.aborted, true, "left for a screen or another workspace");
});

test("the same place again within a second waits for the request under way", async () => {
  let now = 1000;
  const load = pageOpening(() => now);
  const first = load.begin("#page=a");
  now += 200;
  const again = load.twice("#page=a");
  assert.ok(again);
  assert.equal(load.twice("#page=b"), null, "another page is another request");
  assert.equal(load.twice("#page=a&row=r"), null, "so is another place on it");
  let waited = false;
  void again.then(() => (waited = true));
  await Promise.resolve();
  assert.equal(waited, false);
  first.done();
  await again;
  assert.equal(load.twice("#page=a"), null, "done: asked anew");
  load.begin("#page=a");
  now += TWICE_MS;
  assert.equal(load.twice("#page=a"), null, "nothing came for a while: a second tap asks again");
});

test("a request ended while its answer comes in stays an abort", async () => {
  const { api } = await import("../components/ui");
  const real = globalThis.fetch;
  const abort = new AbortController();
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"page":'));
        init.signal!.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")));
      },
    });
    return new Response(body, { status: 200 });
  }) as typeof fetch;
  try {
    const asked = api("/api/pages/a", undefined, {}, abort.signal);
    setTimeout(() => abort.abort(), 10);
    await assert.rejects(asked, (error: Error) => error.name === "AbortError");
  } finally {
    globalThis.fetch = real;
  }
});
