// #1113: the "done" chime was sometimes cut off (on a laptop). A suspended
// audio context (power saving) starts late after resume(); the tones were
// scheduled before it ran and the nodes were let go by a wall-clock timer,
// which cut the end. Now the tones are scheduled once the context runs, and
// the output is released when the last tone has ended (audio clock).
import { test } from "node:test";
import assert from "node:assert/strict";

type Node = { connect(): void; disconnect(): void; disconnected?: boolean };
class FakeParam {
  setValueAtTime() {}
  linearRampToValueAtTime() {}
  exponentialRampToValueAtTime() {}
}
const created: { starts: number[]; oscillators: FakeOscillator[]; outputs: (Node & { gain: FakeParam })[] } = { starts: [], oscillators: [], outputs: [] };
class FakeOscillator {
  type = "sine";
  frequency = new FakeParam();
  onended: (() => void) | null = null;
  connect() {}
  disconnect() {}
  start(at: number) {
    created.starts.push(at);
  }
  stop() {}
}
let resumeNow: () => void = () => {};
class FakeContext {
  state: "suspended" | "running" = "suspended";
  currentTime = 0;
  destination = {};
  resume() {
    return new Promise<void>((done) => {
      resumeNow = () => {
        this.state = "running";
        this.currentTime = 5;
        done();
      };
    });
  }
  createGain() {
    const node = { gain: new FakeParam(), connect() {}, disconnect() { node.disconnected = true; }, disconnected: false };
    created.outputs.push(node);
    return node;
  }
  createOscillator() {
    const o = new FakeOscillator();
    created.oscillators.push(o);
    return o;
  }
}
(globalThis as unknown as { window: unknown }).window = { AudioContext: FakeContext };

const { playTones } = await import("../modules/notifications/notification-sound-client");

test("#1113: tones wait for a suspended context, and the output goes when the last tone has ended", async () => {
  const tones = [
    { wave: "sine" as const, frequency: 880, start: 0, duration: 0.2, gain: 0.2 },
    { wave: "sine" as const, frequency: 1320, start: 0.1, duration: 0.4, gain: 0.2 },
  ];
  assert.equal(playTones(tones, true), true, "a click may play");
  assert.equal(created.starts.length, 0, "nothing scheduled while the context is still suspended");
  resumeNow();
  await new Promise((done) => setTimeout(done, 0));
  assert.equal(created.starts.length, 2, "scheduled once it runs");
  assert.ok(created.starts.every((at) => at >= 5), "on the clock of the running context");
  const output = created.outputs[0];
  assert.equal(output.disconnected, false, "not cut by a timer right away");
  const last = created.oscillators[1];
  assert.equal(typeof last.onended, "function", "released by the last tone's end");
  last.onended!();
  assert.equal(output.disconnected, true);
});
