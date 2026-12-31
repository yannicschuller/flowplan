import { test } from "node:test";
import assert from "node:assert/strict";
import { alongElement, drawnBounds, keepOpposite, turnedBox, turnedHandle, turnedSide } from "../lib/whiteboard-turned";
import { clampResize } from "../lib/whiteboard-tools";
import type { WhiteboardItem } from "../lib/whiteboard-model";

const item = (props: Partial<WhiteboardItem>) => ({ id: "a", type: "shape", x: 0, y: 0, w: 10, h: 10, z: 0, ...props }) as WhiteboardItem;
const round = (b: { x: number; y: number; w: number; h: number } | null) => b && [b.x, b.y, b.w, b.h].map((v) => Math.round(v) + 0);

test("the frame around turned elements is the one they are drawn in (#1988)", () => {
  const turned = item({ x: 100, y: 100, w: 200, h: 40, rotation: 90 });
  assert.deepEqual(round(drawnBounds([turned], new Map())), [180, 20, 40, 200]);
  assert.deepEqual(round(drawnBounds([turned, item({ id: "b", x: 0, y: 30 })], new Map())), [0, 20, 220, 200]);
  assert.deepEqual(turnedBox(turned, 0), turned);
  assert.equal(drawnBounds([], new Map()), null);
});

test("the resize cursors and the arrow handles follow the rotation", () => {
  assert.equal(turnedHandle("n", 0), "n");
  assert.equal(turnedHandle("n", 90), "e");
  assert.equal(turnedHandle("nw", 45), "n");
  assert.equal(turnedHandle("nw", 350), "nw");
  assert.equal(turnedHandle("from", 90), "from");
  assert.equal(turnedSide("top", 90), "right");
  assert.equal(turnedSide("left", 180), "right");
  assert.equal(turnedSide("left", 340), "left");
});

// Where a point of the box (0 to 1 along both edges) is on the board.
const onBoard = (b: { x: number; y: number; w: number; h: number }, fx: number, fy: number, degrees: number) => {
  const p = alongElement({ x: (fx - 0.5) * b.w, y: (fy - 0.5) * b.h }, -degrees);
  return { x: b.x + b.w / 2 + p.x, y: b.y + b.h / 2 + p.y };
};

test("resizing a turned element: the dragged edge follows the pointer, the opposite one stays", () => {
  const origin = { x: 100, y: 100, w: 200, h: 80 };
  for (const degrees of [30, 90, 135, 270])
    for (const [handle, fx, fy] of [["se", 1, 1], ["nw", 0, 0], ["ne", 1, 0], ["sw", 0, 1]] as const) {
      const pointer = { x: handle.includes("w") ? -17 : 23, y: 11 };
      const d = alongElement(pointer, degrees);
      const west = handle.includes("w"), north = handle.includes("n");
      const w = origin.w + (west ? -d.x : d.x), h = origin.h + (north ? -d.y : d.y);
      const made = keepOpposite(origin, clampResize(origin, handle, { x: west ? origin.x + d.x : origin.x, y: north ? origin.y + d.y : origin.y, w, h }), degrees);
      const stays = onBoard(origin, 1 - fx, 1 - fy, degrees), stayed = onBoard(made, 1 - fx, 1 - fy, degrees);
      assert.ok(Math.hypot(stays.x - stayed.x, stays.y - stayed.y) < 2, `${handle} ${degrees}: opposite corner`);
      const from = onBoard(origin, fx, fy, degrees), to = onBoard(made, fx, fy, degrees);
      assert.ok(Math.hypot(to.x - from.x - pointer.x, to.y - from.y - pointer.y) < 3, `${handle} ${degrees}: dragged corner`);
    }
  assert.deepEqual(keepOpposite(origin, { ...origin, w: 300 }, 0), { ...origin, w: 300 });
});
