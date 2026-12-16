// Menus and popovers that move with the scrolled content in the same frame
// (#1189, the text menu #1186, the block menus #1187; modules/ui/scroll-follow.ts):
// the keyframes of the scroll-driven `translate`, where a sticky anchor
// stops, when two placements are the same, and the text menu's arithmetic.
// The browser side (the animations on the containers' scroll timelines) is
// covered by tests/browser/overlay-scroll.spec.ts and
// tests/browser/menus-follow-scroll.spec.ts.
import { installDom } from "./helpers/dom-window";
import { test } from "node:test";
import assert from "node:assert/strict";
import { FOLLOW_RANGE, followKeyframes, inView, keepInside, sameSnapshot, stickyEnd, translateParts, type ScrollTrack } from "../modules/ui/scroll-follow";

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

test("placements with the same containers at the same offsets are the same", (t) => {
  installDom(t);
  const source = document.createElement("div");
  const a: ScrollTrack[] = [{ source, axis: "y", at: 10, end: FOLLOW_RANGE }];
  assert.ok(sameSnapshot(a, [{ ...a[0] }]));
  assert.ok(!sameSnapshot(a, [{ ...a[0], at: 11 }]));
  assert.ok(!sameSnapshot(a, []));
  assert.ok(!sameSnapshot(a, null));
  assert.ok(sameSnapshot(null, null));
});

test("a menu with a translate of its own (the text menu, centred) keeps it", () => {
  assert.deepEqual(translateParts("-50% calc(-100% - 10px)"), ["-50%", "calc(-100% - 10px)"]);
  assert.deepEqual(translateParts("2px 2px"), ["2px", "2px"]);
  assert.deepEqual(translateParts("4px"), ["4px", "0px"]);
  assert.deepEqual(translateParts("none"), ["0px", "0px"]);
  const track = { axis: "y" as const, at: 300, end: FOLLOW_RANGE };
  assert.deepEqual(followKeyframes(track, "-50% calc(-100% - 10px)"), [
    "-50% calc(calc(-100% - 10px) + 300px)",
    `-50% calc(calc(-100% - 10px) + ${300 - FOLLOW_RANGE}px)`,
  ]);
  assert.deepEqual(followKeyframes({ ...track, axis: "x" }, "2px 2px"), ["calc(2px + 300px) 2px", `calc(2px + ${300 - FOLLOW_RANGE}px) 2px`]);
});

test("keepInside moves a box back between the edges, a too large one to the start", () => {
  assert.equal(keepInside(100, 200, 8, 1000), 0);
  assert.equal(keepInside(-40, 200, 8, 1000), 48);
  assert.equal(keepInside(900, 200, 8, 1000), -100);
  assert.equal(keepInside(50, 1200, 8, 1000), -42);
});

test("inView: a selection that left the visible height hides its menu", () => {
  const area = { top: 57, bottom: 992 };
  assert.equal(inView(500, 519, area), true);
  assert.equal(inView(20, 57, area), false);
  assert.equal(inView(40, 60, area), true);
  assert.equal(inView(992, 1011, area), false);
});
