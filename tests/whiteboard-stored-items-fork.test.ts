import assert from "node:assert/strict";
import test from "node:test";
import { boardItem } from "../modules/whiteboards/whiteboard-item-schema";

const box = { id: "item", x: 0, y: 0, w: 100, h: 100, z: 0 };

test("a stored timeline keeps its element and valid bars", () => {
  const bar = { id: "first", lane: "", title: "First", start: "2026-01-05", end: "2026-01-10" };
  const timeline = { start: bar.start, end: bar.end, bars: [bar, { ...bar, id: "bad", start: "20260-01-05" }] };
  const item = boardItem.parse({ ...box, type: "timeline", timeline, relationGraph: false });
  assert.equal(item.id, box.id);
  assert.deepEqual(item.timeline?.bars, [bar]);
  assert.equal(item.relationGraph, undefined);
});
