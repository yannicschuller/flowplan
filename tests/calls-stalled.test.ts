// Connections of a peer-to-peer call that do not come about (#1020,
// lib/calls/stalled.ts): after STALLED_MS without a connection the call
// says so instead of "connecting …" forever.
import { test } from "node:test";
import assert from "node:assert/strict";
import { STALLED_MS, stalledPeers, type StallWatch } from "../lib/calls/stalled";

const A = "a";
const B = "b";

test("a connection still checking after STALLED_MS is stalled; before, it is not", () => {
  const watch: StallWatch = new Map();
  assert.deepEqual(stalledPeers(watch, [{ userId: A, state: "connecting" }], 1000), []);
  assert.deepEqual(stalledPeers(watch, [{ userId: A, state: "connecting" }], 1000 + STALLED_MS - 1), []);
  assert.deepEqual(stalledPeers(watch, [{ userId: A, state: "connecting" }], 1000 + STALLED_MS), [A]);
});

test("new and failed count too; the clock does not restart when the state flips between them (ICE restart)", () => {
  const watch: StallWatch = new Map();
  stalledPeers(watch, [{ userId: A, state: "new" }], 0);
  stalledPeers(watch, [{ userId: A, state: "failed" }], 5000);
  assert.deepEqual(stalledPeers(watch, [{ userId: A, state: "connecting" }], STALLED_MS), [A]);
});

test("a connection that comes about starts over, and one that left is forgotten", () => {
  const watch: StallWatch = new Map();
  stalledPeers(watch, [{ userId: A, state: "connecting" }, { userId: B, state: "connecting" }], 0);
  assert.deepEqual(stalledPeers(watch, [{ userId: A, state: "connected" }, { userId: B, state: "connecting" }], STALLED_MS), [B]);
  assert.equal(watch.has(A), false);
  // Disconnected again: a fresh STALLED_MS.
  assert.deepEqual(stalledPeers(watch, [{ userId: A, state: "connecting" }], STALLED_MS + 1), []);
  assert.equal(watch.has(B), false);
  assert.deepEqual(stalledPeers(watch, [{ userId: A, state: "connecting" }], 2 * STALLED_MS + 1), [A]);
});

test("pairs that never connect on purpose (two listeners) and closed ones are left out", () => {
  const watch: StallWatch = new Map();
  const waits = (id: string) => id !== B;
  stalledPeers(watch, [{ userId: A, state: "closed" }, { userId: B, state: "new" }], 0, waits);
  assert.deepEqual(stalledPeers(watch, [{ userId: A, state: "closed" }, { userId: B, state: "new" }], 10 * STALLED_MS, waits), []);
  assert.equal(watch.size, 0);
});

test("sorted, so the view changes only when the set does", () => {
  const watch: StallWatch = new Map();
  const remote = [{ userId: "z", state: "connecting" as const }, { userId: "m", state: "failed" as const }];
  stalledPeers(watch, remote, 0);
  assert.deepEqual(stalledPeers(watch, remote, STALLED_MS), ["m", "z"]);
});
