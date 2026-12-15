// Popovers that move with the scrolled content in the same frame (#1189,
// lib/scroll-follow.ts): the keyframes of the scroll-driven `translate`,
// where a sticky anchor stops, and when two placements are the same.
// The browser side (the animations on the containers' scroll timelines) is
// covered by tests/browser/overlay-scroll.spec.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FOLLOW_RANGE, followKeyframes, sameSnapshot, stickyEnd, type ScrollTrack } from "../lib/scroll-follow";

// The animation runs over offsets 0 … end; the value is at - offset.
const valueAt = (track: { axis: "x" | "y"; at: number; end: number }, offset: number) => {
  const [from, to] = followKeyframes(track).map((k) => k.split(" ").map(parseFloat));
  const p = Math.min(1, Math.max(0, offset / track.end));
  const i = track.axis === "y" ? 1 : 0;
  return from[i] + (to[i] - from[i]) * p;
};

test("the popover moves by what the container scrolled since it was placed", () => {
  const track = { axis: "y" as const, at: 300, end: FOLLOW_RANGE };
  assert.deepEqual(followKeyframes(track), ["0px 300px", `0px ${300 - FOLLOW_RANGE}px`]);
  for (const offset of [0, 120, 300, 950, 20_000]) assert.ok(Math.abs(valueAt(track, offset) - (300 - offset)) < 1e-6, `at ${offset}`);
});

test("sideways containers move it sideways", () => {
  const track = { axis: "x" as const, at: 40, end: FOLLOW_RANGE };
  assert.deepEqual(followKeyframes(track), ["40px 0px", `${40 - FOLLOW_RANGE}px 0px`]);
  assert.equal(valueAt(track, 140), -100);
});

test("a sticky anchor: it moves with the content until it sticks, then stays", () => {
  // Placed at offset 20; the button sticks 60 px further down the scroll.
  const end = stickyEnd(20, 112, 52);
  assert.equal(end, 80);
  const track = { axis: "y" as const, at: 20, end: end! };
  assert.equal(valueAt(track, 20), 0);
  assert.equal(valueAt(track, 0), 20);
  assert.equal(valueAt(track, 80), -60);
  assert.equal(valueAt(track, 500), -60);
  // Already stuck: nothing to follow on that container.
  assert.equal(stickyEnd(400, 52, 52), null);
  assert.equal(stickyEnd(400, 52.3, 52), null);
});

test("placements with the same containers at the same offsets are the same", () => {
  const source = {} as Element;
  const a: ScrollTrack[] = [{ source, axis: "y", at: 10, end: FOLLOW_RANGE }];
  assert.ok(sameSnapshot(a, [{ ...a[0] }]));
  assert.ok(!sameSnapshot(a, [{ ...a[0], at: 11 }]));
  assert.ok(!sameSnapshot(a, []));
  assert.ok(!sameSnapshot(a, null));
  assert.ok(sameSnapshot(null, null));
});
