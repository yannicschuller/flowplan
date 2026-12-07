import { test } from "node:test";
import assert from "node:assert/strict";
import { JOIN_DEFAULT, audioLevel, chimeAllowed, litBars, newlyWaiting, parseJoinMedia } from "../lib/calls/prejoin";

// The device check before joining a call and the waiting room's notice
// (lib/calls/prejoin.ts).

test("the join choice: muted with the camera off unless something valid was kept", () => {
  assert.deepEqual(JOIN_DEFAULT, { mic: false, cam: false });
  assert.deepEqual(parseJoinMedia(null), { mic: false, cam: false });
  assert.deepEqual(parseJoinMedia(""), { mic: false, cam: false });
  assert.deepEqual(parseJoinMedia("not json"), { mic: false, cam: false });
  assert.deepEqual(parseJoinMedia("null"), { mic: false, cam: false });
  assert.deepEqual(parseJoinMedia('{"mic":true,"cam":false}'), { mic: true, cam: false });
  assert.deepEqual(parseJoinMedia('{"mic":"yes","cam":1}'), { mic: false, cam: false });
  assert.deepEqual(parseJoinMedia(JSON.stringify({ mic: true, cam: true, pad: "x".repeat(300) })), { mic: false, cam: false }, "an overlong value is ignored");
  // The default is not shared by reference.
  const a = parseJoinMedia(null);
  a.mic = true;
  assert.equal(JOIN_DEFAULT.mic, false);
});

test("the level meter: silence is zero, a loud signal fills it", () => {
  assert.equal(audioLevel([]), 0);
  assert.equal(audioLevel(new Uint8Array(256).fill(128)), 0);
  const loud = Uint8Array.from({ length: 256 }, (_, i) => (i % 2 ? 255 : 0));
  assert.equal(audioLevel(loud), 1);
  const quiet = Uint8Array.from({ length: 256 }, (_, i) => (i % 2 ? 136 : 120));
  const level = audioLevel(quiet);
  assert.ok(level > 0 && level < 0.5, `quiet speech shows a little: ${level}`);
  assert.equal(litBars(0, 12), 0);
  assert.equal(litBars(1, 12), 12);
  assert.equal(litBars(0.5, 12), 6);
  assert.equal(litBars(3, 12), 12);
});

test("the waiting room's notice: only who newly waits, and a sound only when wanted", () => {
  const guests = [
    { id: "a", name: "Ada", state: "waiting" },
    { id: "b", name: "Ben", state: "admitted" },
    { id: "c", name: "Cleo", state: "waiting" },
  ];
  assert.deepEqual(
    newlyWaiting(new Set(), guests).map((g) => g.name),
    ["Ada", "Cleo"],
  );
  assert.deepEqual(
    newlyWaiting(new Set(["a"]), guests).map((g) => g.name),
    ["Cleo"],
  );
  assert.deepEqual(newlyWaiting(new Set(["a", "c"]), guests), []);
  assert.equal(chimeAllowed("soft", false), true);
  assert.equal(chimeAllowed("bell", false), true);
  assert.equal(chimeAllowed("off", false), false);
  assert.equal(chimeAllowed("soft", true), false);
});
