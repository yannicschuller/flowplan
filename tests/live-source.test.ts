// The live channels of an open page (components/live-source.ts): opened
// again after an answer that closes an EventSource for good, and only
// until the page closes them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FIRST_MS, LiveSource, LONGEST_MS, refusedAccess, type LiveSourceEnv } from "../components/live-source";
import { claimStream, fewConnections } from "../components/stream-budget";
import { HIDDEN_MS } from "../components/while-shown";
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

test("hidden for a minute it closes, shown again it opens with what the page has by then", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { env, sources } = browser();
  let hidden = false,
    changed = () => {};
  const show = (value: boolean) => {
    hidden = !value;
    changed();
  };
  env.shown = { hidden: () => hidden, watch: (told) => ((changed = told), () => (changed = () => {})) };
  let has = 1,
    downs = 0;
  const source = new LiveSource(() => `/api/x?has=${has}`, env);
  source.onerror = () => downs++;
  show(false);
  t.mock.timers.tick(HIDDEN_MS - 1);
  show(true);
  t.mock.timers.tick(HIDDEN_MS);
  assert.deepEqual([sources.length, downs], [1, 0], "a quick look at another tab changes nothing");
  show(false);
  t.mock.timers.tick(HIDDEN_MS);
  assert.deepEqual([sources[0].closed, downs], [true, 1]);
  t.mock.timers.tick(10 * LONGEST_MS);
  assert.equal(sources.length, 1);
  has = 2;
  show(true);
  assert.deepEqual(sources.map((s) => s.url), ["/api/x?has=1", "/api/x?has=2"]);
  assert.equal(source.url, "/api/x?has=2");
  // Waiting for its next try when the tab is hidden: nothing follows.
  refused(sources[1]);
  show(false);
  t.mock.timers.tick(HIDDEN_MS);
  const before = sources.length;
  t.mock.timers.tick(10 * LONGEST_MS);
  assert.equal(sources.length, before);
  source.close();
  show(true);
  assert.equal(sources.length, before, "the page was left");
});

test("a tab that began in the background opens it once it is shown", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { env, sources } = browser();
  let hidden = true,
    changed = () => {};
  env.shown = { hidden: () => hidden, watch: (told) => ((changed = told), () => {}) };
  new LiveSource("/api/x", env);
  t.mock.timers.tick(HIDDEN_MS * 2);
  assert.equal(sources.length, 0);
  hidden = false;
  changed();
  assert.equal(sources.length, 1);
});

test("where a browser allows only six connections, two synced blocks have a stream", () => {
  const at = { protocol: "https:", origin: "https://f.test" };
  const answered = (...list: [string, string][]) => () => list.map(([name, nextHopProtocol]) => ({ name, nextHopProtocol }));
  assert.equal(fewConnections({ protocol: "http:", origin: "http://server:3000" }, answered()), true);
  assert.equal(fewConnections(at, answered(["https://f.test/", "http/1.1"])), true);
  assert.equal(fewConnections(at, answered(["https://f.test/", "h2"])), false);
  // The page came from the service worker, and another server is not this one.
  assert.equal(fewConnections(at, answered(["https://f.test/", ""], ["https://tiles.test/1", "http/1.1"], ["https://f.test/api/bootstrap", "h3"])), false);
  assert.equal(fewConnections(at, answered()), false);
  const held = [claimStream(() => true), claimStream(() => true), claimStream(() => true)];
  assert.deepEqual(held.map(Boolean), [true, true, false]);
  held[0]!();
  held[0]!();
  const next = claimStream(() => true);
  assert.ok(next);
  assert.equal(claimStream(() => true), null, "given back once");
  const many = claimStream(() => false);
  assert.ok(many);
  for (const release of [held[1], next, many]) release!();
});
