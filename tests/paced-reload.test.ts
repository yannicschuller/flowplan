// One load at a time for what a view loads again and again
// (lib/paced-reload.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIVE_PAUSE_MS, pacedReload, TICK_MS } from "../lib/paced-reload";

function setUp() {
  let now = 0;
  const open: { done: (value: number) => void; fail: (error: Error) => void }[] = [];
  const reload = pacedReload(() => new Promise<number>((done, fail) => open.push({ done, fail })), () => now);
  return { reload, open, pass: (ms: number) => void (now += ms), settled: () => new Promise((done) => setImmediate(done)) };
}

test("a load slower than the timer's tick is not followed by another until it is there", async () => {
  const { reload, open, pass, settled } = setUp();
  const first = reload.ask();
  for (let i = 0; i < 10; i++) pass(TICK_MS), reload.tick(0);
  assert.equal(open.length, 1, "no second load beside it");
  open[0].done(1);
  assert.equal(await first, 1);
  await settled();
  // From its end on, not from its start.
  reload.tick(LIVE_PAUSE_MS);
  assert.equal(open.length, 1);
  pass(LIVE_PAUSE_MS);
  reload.tick(LIVE_PAUSE_MS);
  assert.equal(open.length, 2);
});

test("asked for while one is under way: one more after it, shared by all who asked", async () => {
  const { reload, open, settled } = setUp();
  const first = reload.ask(),
    second = reload.ask(),
    third = reload.ask();
  assert.equal(open.length, 1);
  open[0].done(1);
  assert.equal(await first, 1);
  await settled();
  assert.equal(open.length, 2);
  // The timer leaves the one under way alone.
  reload.tick(0);
  assert.equal(open.length, 2);
  open[1].done(2);
  assert.deepEqual(await Promise.all([second, third]), [2, 2]);
  await settled();
  assert.equal(open.length, 2);
});

test("a failed load reaches who asked, and the one after it still runs", async () => {
  const { reload, open, settled } = setUp();
  const first = reload.ask(),
    second = reload.ask();
  open[0].fail(new Error("offline"));
  await assert.rejects(first, /offline/);
  await settled();
  open[1].done(2);
  assert.equal(await second, 2);
});
