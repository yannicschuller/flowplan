// Any use of a workspace tab says the person is active (#1103,
// modules/chat/presence-activity.ts): driven by input, at most once a minute, never
// from a hidden tab, one throttle with the chat's own presence requests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { activityReporter, INPUT_MS, REPORT_MS } from "../modules/chat/presence-activity";

function setup() {
  const clock = { now: 1_000_000, visible: true };
  const sent: string[] = [];
  const reporter = activityReporter({ now: () => clock.now, visible: () => clock.visible, send: (w) => sent.push(w) });
  return { clock, sent, reporter };
}

test("input reports at once, then at most once per minute", () => {
  const { clock, sent, reporter } = setup();
  reporter.follow("w1");
  // No input yet: nothing.
  assert.deepEqual(sent, []);
  reporter.input();
  assert.deepEqual(sent, ["w1"]);
  // Typing on: within the minute nothing more.
  for (let i = 0; i < 50; i++) {
    clock.now += 1000;
    reporter.input();
  }
  assert.deepEqual(sent, ["w1"]);
  clock.now += REPORT_MS - 50_000;
  reporter.input();
  assert.deepEqual(sent, ["w1", "w1"]);
});

test("idle: no request at all, however long", () => {
  const { clock, sent, reporter } = setup();
  reporter.follow("w1");
  reporter.input();
  clock.now += 10 * REPORT_MS;
  // Nothing happens without input – no timer, no polling.
  assert.deepEqual(sent, ["w1"]);
  assert.equal(reporter.active(), false);
  reporter.input();
  assert.equal(reporter.active(), true);
  assert.deepEqual(sent, ["w1", "w1"]);
});

test("a hidden tab (background view, other browser tab) never reports", () => {
  const { clock, sent, reporter } = setup();
  clock.visible = false;
  reporter.follow("w1");
  reporter.input();
  clock.now += REPORT_MS;
  reporter.input();
  assert.deepEqual(sent, []);
  // Back in front with input: reported.
  clock.visible = true;
  reporter.input();
  assert.deepEqual(sent, ["w1"]);
});

test("following a workspace reports recent input; none followed, nothing", () => {
  const { clock, sent, reporter } = setup();
  reporter.input();
  assert.deepEqual(sent, []);
  reporter.follow("w1");
  assert.deepEqual(sent, ["w1"]);
  // Another workspace: its own throttle.
  reporter.follow("w2");
  assert.deepEqual(sent, ["w1", "w2"]);
  reporter.follow(null);
  clock.now += REPORT_MS;
  reporter.input();
  assert.deepEqual(sent, ["w1", "w2"]);
  // Input older than INPUT_MS does not count when following again.
  clock.now += INPUT_MS;
  reporter.follow("w1");
  assert.deepEqual(sent, ["w1", "w2"]);
});

test("the chat's own active=1 requests share the throttle", () => {
  const { clock, sent, reporter } = setup();
  reporter.follow("w1");
  // A view's poll said "active" a moment ago: no second request.
  reporter.sent("w1");
  clock.now += 1000;
  reporter.input();
  assert.deepEqual(sent, []);
  clock.now += REPORT_MS;
  reporter.input();
  assert.deepEqual(sent, ["w1"]);
});
