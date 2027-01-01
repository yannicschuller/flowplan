// The live channels of an open page (components/live-source.ts): opened
// again after an answer that closes an EventSource for good, and only
// until the page closes them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FIRST_MS, LiveSource, LONGEST_MS, refusedAccess, type LiveSourceEnv } from "../components/live-source";
import { ApiError } from "../components/ui";

type Fake = Omit<ReturnType<LiveSourceEnv["open"]>, "readyState"> & { readyState: number; url: string; closed: boolean };
function browser(random = 0.5) {
  const sources: Fake[] = [];
  const state = { held: false };
  const env: LiveSourceEnv = {
    open: (url) => {
      const s: Fake = { url, readyState: 0, closed: false, onopen: null, onmessage: null, onerror: null, close: () => void ((s.closed = true), (s.readyState = 2)) };
      sources.push(s);
      return s;
    },
    held: () => state.held,
    random: () => random,
  };
  return { env, sources, state };
}
// What a browser does with a 502 or 403 where a stream should be.
const refused = (s: Fake) => {
  s.readyState = 2;
  s.onerror?.();
};

test("a stream that ends is the browser's to reopen, a refused one is ours", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { env, sources } = browser();
  const source = new LiveSource("/api/x", env);
  const heard: string[] = [];
  source.onopen = () => heard.push("open");
  source.onmessage = (e) => heard.push(e.data);
  source.onerror = () => heard.push("error");
  sources[0].onopen?.();
  sources[0].onmessage?.({ data: "1" });
  // The server ended it: EventSource connects again by itself.
  sources[0].readyState = 0;
  sources[0].onerror?.();
  t.mock.timers.tick(10 * LONGEST_MS);
  assert.equal(sources.length, 1);
  // The proxy answered 502 while the server started.
  refused(sources[0]);
  t.mock.timers.tick(FIRST_MS - 1);
  assert.equal(sources.length, 1);
  t.mock.timers.tick(1);
  assert.equal(sources.length, 2);
  assert.equal(sources[1].url, "/api/x");
  sources[1].onopen?.();
  sources[1].onmessage?.({ data: "2" });
  assert.deepEqual(heard, ["open", "1", "error", "error", "open", "2"]);
});

test("the pause doubles up to a minute, and starts again once something arrived", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { env, sources } = browser();
  new LiveSource("/api/x", env);
  const waited = () => {
    const before = sources.length;
    refused(sources[before - 1]);
    let ms = 0;
    while (sources.length === before) {
      t.mock.timers.tick(1000);
      ms += 1000;
    }
    return ms;
  };
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map(waited), [2000, 4000, 8000, 16_000, 32_000, LONGEST_MS, LONGEST_MS]);
  sources.at(-1)!.onmessage?.({ data: "ready" });
  assert.equal(waited(), FIRST_MS);
});

test("not every tab comes back at the same moment", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const early = browser(0),
    late = browser(0.999);
  for (const b of [early, late]) {
    new LiveSource("/api/x", b.env);
    refused(b.sources[0]);
  }
  t.mock.timers.tick(FIRST_MS * 0.75);
  assert.deepEqual([early.sources.length, late.sources.length], [2, 1]);
  t.mock.timers.tick(FIRST_MS / 2);
  assert.equal(late.sources.length, 2);
});

test("closed – also from its own error – it stays closed; signed out it asks nothing", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const a = browser();
  const left = new LiveSource("/api/x", a.env);
  refused(a.sources[0]);
  left.close();
  t.mock.timers.tick(LONGEST_MS * 2);
  assert.equal(a.sources.length, 1);
  const b = browser();
  const revoked = new LiveSource("/api/x", b.env);
  revoked.onerror = () => revoked.close();
  refused(b.sources[0]);
  t.mock.timers.tick(LONGEST_MS * 2);
  assert.equal(b.sources.length, 1);
  const c = browser();
  new LiveSource("/api/x", c.env);
  c.state.held = true;
  refused(c.sources[0]);
  t.mock.timers.tick(LONGEST_MS * 3);
  assert.equal(c.sources.length, 1);
  c.state.held = false;
  t.mock.timers.tick(LONGEST_MS * 2);
  assert.equal(c.sources.length, 2);
});

test("a refusal ends the polling that stands in for the channel, a busy server does not", () => {
  assert.deepEqual([401, 403, 404, 423].map((s) => refusedAccess(new ApiError("x", s))), [true, true, true, true]);
  assert.deepEqual([429, 500, 502].map((s) => refusedAccess(new ApiError("x", s))), [false, false, false]);
  assert.equal(refusedAccess(new TypeError("Failed to fetch")), false);
});

test("documents, boards, notebooks and shared pages use it", () => {
  for (const file of ["editor.tsx", "encrypted-editor.tsx", "shared-live.ts", "whiteboard/whiteboard.tsx", "notebook/use-notebook-live.ts"]) {
    const code = readFileSync(`components/${file}`, "utf8");
    assert.ok(code.includes("new LiveSource("), file);
    assert.ok(!code.includes("new EventSource("), file);
  }
});
