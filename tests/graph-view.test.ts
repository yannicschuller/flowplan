// The page graph by keyboard and with two fingers (lib/graph-view.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { graphRows, MIN_ZOOM, nextDot, zoomGraph } from "../lib/graph-view";

const world = (view: { x: number; y: number; k: number }, at: { x: number; y: number }) => ({ x: (at.x - view.x) / view.k, y: (at.y - view.y) / view.k });

test("zooming keeps what lies under the pointer, a pinch what lies between the fingers", () => {
  const view = { x: 30, y: -20, k: 0.5 };
  const at = { x: 200, y: 120 };
  assert.deepEqual(world(zoomGraph(view, 2, at), at), world(view, at));
  // The fingers spread and move on: the point between them goes along.
  const to = { x: 260, y: 90 };
  const next = zoomGraph(view, 1.5, at, to);
  assert.equal(next.k, 0.75);
  assert.deepEqual(world(next, to), world(view, at));
  // At the limit it moves without zooming further.
  assert.deepEqual(zoomGraph({ x: 0, y: 0, k: MIN_ZOOM }, 0.5, at, to), { x: 60, y: -30, k: MIN_ZOOM });
});

test("arrow keys reach every dot of the graph, row by row", () => {
  const positions = new Map(
    Object.entries({ b: { x: 80, y: 4 }, a: { x: -50, y: -3 }, d: { x: 70, y: 118 }, c: { x: -200, y: 122 }, e: { x: 0, y: 400 } }),
  );
  const rows = graphRows(positions);
  assert.deepEqual(rows, [["a", "b"], ["c", "d"], ["e"]]);
  const go = (key: string, id: string) => nextDot(key, id, rows, positions);
  const seen = ["a"];
  for (let i = 0; i < 4; i++) seen.push(go("ArrowRight", seen.at(-1)!)!);
  assert.deepEqual(seen, ["a", "b", "c", "d", "e"]);
  assert.equal(go("ArrowLeft", "c"), "b");
  assert.equal(go("ArrowDown", "b"), "d");
  assert.equal(go("ArrowUp", "e"), "d");
  // At the edge it stays; other keys are not the graph's.
  assert.equal(go("ArrowDown", "e"), "e");
  assert.equal(go("End", "a"), "e");
  assert.equal(go("Tab", "a"), null);
});
