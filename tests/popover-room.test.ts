import assert from "node:assert/strict";
import { test } from "node:test";
import { placeOnButton } from "../lib/popover-room";

const inside = (place: { top: number; maxHeight: number }, height: number, area: { top: number; bottom: number }) => {
  assert.ok(place.top >= area.top + 8, `top ${place.top}`);
  assert.ok(place.top + Math.min(height, place.maxHeight) <= area.bottom - 8, `bottom ${place.top + Math.min(height, place.maxHeight)}`);
};

test("a popover on a button stays in the window at every size, and keeps a useful height", () => {
  for (const window of [320, 390, 640, 844])
    for (const height of [60, 300, 420])
      for (let y = 0; y <= window - 30; y += 10) {
        const area = { top: 0, bottom: window };
        const place = placeOnButton({ top: y, bottom: y + 28 }, height, area);
        inside(place, height, area);
        assert.ok(place.maxHeight >= Math.min(height, 260), `${window} ${height} ${y}: ${place.maxHeight}`);
      }
});

test("below the button when it fits there, else above it", () => {
  const area = { top: 0, bottom: 800 };
  assert.deepEqual(placeOnButton({ top: 100, bottom: 128 }, 300, area).top, 132);
  assert.deepEqual(placeOnButton({ top: 700, bottom: 728 }, 300, area).top, 396);
});
