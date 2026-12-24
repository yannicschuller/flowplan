// The first view of a board and "Alles anzeigen": what they show lies beside
// the tool bar on the left, not under it (#1585).
import { test } from "node:test";
import assert from "node:assert/strict";
import { fitContentView } from "../modules/whiteboards/whiteboard-geometry";
import type { WhiteboardItem } from "../modules/whiteboards/whiteboard-model";

const size = { width: 820, height: 1000 };
const toolbar = { top: 250, right: 70, bottom: 750 };
const note = (id: string, x: number, y: number): WhiteboardItem => ({ id, type: "sticky", x, y, w: 200, h: 200, z: 0, text: "" });
const row = (y = 0) => [0, 1, 2, 3, 4].map((n) => note(`n${n}`, n * 240, y));
const left = (view: { x: number; zoom: number }, x: number) => (x - view.x) * view.zoom;

test("a row of notes starts beside the tool bar and ends inside the canvas", () => {
  const before = fitContentView(row(), size)!;
  assert.ok(left(before, 0) < toolbar.right, "without the bar's room it lies under it");
  const view = fitContentView(row(), size, { toolbar })!;
  assert.equal(Math.round(left(view, 0)), toolbar.right + 16);
  assert.equal(Math.round(left(view, 1160)), size.width - 60);
  // The middle of the height stays the middle.
  assert.equal(Math.round((100 - view.y) * view.zoom), size.height / 2);
});

test("the room is taken only where something would lie under the tool bar", () => {
  // A single element, closer than 100 %: in the middle.
  const one = fitContentView([note("one", 300, 200)], size, { toolbar })!;
  assert.deepEqual(one, fitContentView([note("one", 300, 200)], size));
  assert.equal(left(one, 400), size.width / 2);
  // Wide, but above and below the bar only.
  const around = [...row(-900), ...row(900)];
  const corners = { ...toolbar, top: 450, bottom: 550 };
  assert.deepEqual(fitContentView(around, size, { toolbar: corners }), fitContentView(around, size));
  assert.equal(fitContentView([], size, { toolbar }), null);
});
