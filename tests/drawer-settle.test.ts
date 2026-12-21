// The navigation drawer's state follows its slide (modules/app-shell/drawer-settle.ts):
// run once the transform transition ends, after two frames without one,
// at the latest after its duration and a margin; cancelled, never.
import { test } from "node:test";
import assert from "node:assert/strict";
import { afterDrawerSlide, longestDurationMs, SETTLE_MARGIN_MS, type SettleEnv } from "../modules/app-shell/drawer-settle";

function fakeEnv() {
  const timers = new Map<number, { fn: () => void; ms: number }>();
  const frames = new Map<number, () => void>();
  let id = 0;
  const env: SettleEnv = {
    setTimeout: (fn, ms) => (timers.set(++id, { fn, ms }), id),
    clearTimeout: (t) => void timers.delete(t as number),
    frame: (fn) => (frames.set(++id, fn), id),
    cancelFrame: (f) => void frames.delete(f as number),
  };
  const runTimers = () => [...timers].forEach(([k, t]) => (timers.delete(k), t.fn()));
  const runFrame = () => [...frames].forEach(([k, f]) => (frames.delete(k), f()));
  return { env, timers, frames, runTimers, runFrame };
}
const transitionEnd = (target: EventTarget, propertyName: string) => {
  const e = new Event("transitionend") as Event & { propertyName: string };
  Object.defineProperty(e, "propertyName", { value: propertyName });
  target.dispatchEvent(e);
};

test("longestDurationMs reads CSS time lists", () => {
  assert.equal(longestDurationMs("0.28s"), 280);
  assert.equal(longestDurationMs("280ms"), 280);
  assert.equal(longestDurationMs("0s, 0.3s"), 300);
  assert.equal(longestDurationMs("0s"), 0);
  assert.equal(longestDurationMs(""), 0);
});

test("runs when the drawer's transform transition ends, once", () => {
  const { env, timers, runTimers } = fakeEnv();
  const target = new EventTarget();
  let runs = 0;
  afterDrawerSlide(target, 280, () => runs++, env);
  assert.equal([...timers.values()][0].ms, 280 + SETTLE_MARGIN_MS);
  transitionEnd(target, "opacity");
  assert.equal(runs, 0, "another property's end is not the slide's");
  transitionEnd(target, "transform");
  assert.equal(runs, 1);
  transitionEnd(target, "transform");
  runTimers();
  assert.equal(runs, 1);
  assert.equal(timers.size, 0);
});

test("ignores a child's transition; the timer stands in when none ends", () => {
  const { env, runTimers } = fakeEnv();
  const target = new EventTarget();
  const child = new EventTarget();
  let runs = 0;
  afterDrawerSlide(target, 280, () => runs++, env);
  // A transition inside the drawer bubbles up with another target.
  const e = new Event("transitionend");
  Object.defineProperty(e, "target", { value: child });
  target.dispatchEvent(e);
  assert.equal(runs, 0);
  runTimers();
  assert.equal(runs, 1);
});

test("without a transition (reduce motion): after two frames", () => {
  const { env, runFrame } = fakeEnv();
  let runs = 0;
  afterDrawerSlide(new EventTarget(), 0, () => runs++, env);
  runFrame();
  assert.equal(runs, 0, "the open drawer is painted first");
  runFrame();
  assert.equal(runs, 1);
  afterDrawerSlide(null, 280, () => runs++, env);
  runFrame();
  runFrame();
  assert.equal(runs, 2);
});

test("cancelled (closed again while sliding): never runs", () => {
  const { env, runTimers, runFrame } = fakeEnv();
  const target = new EventTarget();
  let runs = 0;
  const cancel = afterDrawerSlide(target, 280, () => runs++, env);
  cancel();
  transitionEnd(target, "transform");
  runTimers();
  const cancelFrames = afterDrawerSlide(null, 0, () => runs++, env);
  runFrame();
  cancelFrames();
  runFrame();
  assert.equal(runs, 0);
});
