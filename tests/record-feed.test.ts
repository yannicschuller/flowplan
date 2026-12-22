// The order of a record's feed (modules/databases/record-feed.ts): deterministic for
// entries of one second, whatever order they arrive in.
import { test } from "node:test";
import assert from "node:assert/strict";
import { compareFeed, type FeedPlace } from "../modules/databases/record-feed";

test("equal times: created first, then source and sequence, the key last", () => {
  const at = Date.UTC(2030, 0, 15, 10);
  const expected: FeedPlace[] = [
    { at: at - 1000, key: "c0", source: "comment", seq: 0 },
    { at, key: "a9", source: "activity", seq: 9, created: true },
    // By number, not as text: 2 before 10.
    { at, key: "a2", source: "activity", seq: 2 },
    { at, key: "a10", source: "activity", seq: 10 },
    { at, key: "c5", source: "comment", seq: 1 },
    { at, key: "c1", source: "comment", seq: 2 },
    { at, key: "e1", source: "entry", seq: -1 },
    { at, key: "e2", source: "entry", seq: 0 },
    { at, key: "mA", source: "mail" },
    { at, key: "mB", source: "mail" },
    { at: at + 1, key: "a1", source: "activity", seq: 1 },
  ];
  const keys = expected.map((e) => e.key);
  assert.deepEqual([...expected].reverse().sort(compareFeed).map((e) => e.key), keys);
  // Every rotation ends in the same order.
  for (let i = 1; i < expected.length; i++) assert.deepEqual([...expected.slice(i), ...expected.slice(0, i)].sort(compareFeed).map((e) => e.key), keys);
});
