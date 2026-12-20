// Block handles on touch screens (#1315): every block shows one, so handles
// of blocks close together share the room between them – none lies over
// the line of another (a nested list item's handle covered its parent's).
import { test } from "node:test";
import assert from "node:assert/strict";
import { HANDLE_AREA, HANDLE_BOX, HANDLE_CORE, handleReaches, type HandlePlace, type HandleReach } from "../modules/documents/block-handle-reach";

// Top and bottom of a handle's box and of its area to hit.
const extent = (place: HandlePlace, reach: HandleReach) => ({
  boxTop: place.center - HANDLE_CORE - reach.boxUp,
  boxBottom: place.center + HANDLE_CORE + reach.boxDown,
  areaTop: place.center - HANDLE_CORE - reach.areaUp,
  areaBottom: place.center + HANDLE_CORE + reach.areaDown,
});

test("a handle with nobody close keeps its full size: a 44 px box, a 60 px area", () => {
  const [reach] = handleReaches([{ x: 0, center: 100 }]);
  assert.deepEqual(reach, { boxUp: HANDLE_BOX, boxDown: HANDLE_BOX, areaUp: HANDLE_AREA, areaDown: HANDLE_AREA });
  assert.equal(2 * HANDLE_CORE + 2 * HANDLE_BOX, 44);
});

test("paragraphs 40 px apart keep their 44 px boxes; the areas do not reach over the neighbour's box", () => {
  const places = [0, 40, 80].map((center) => ({ x: 0, center }));
  const reaches = handleReaches(places);
  assert.equal(reaches[1].boxUp + reaches[1].boxDown + 2 * HANDLE_CORE, 44);
  const [a, b, c] = places.map((p, i) => extent(p, reaches[i]));
  // Between them only the boxes (drawn, each a target of its own) meet:
  // no invisible area lies beyond a box towards the neighbour.
  assert.equal(a.areaBottom, a.boxBottom);
  assert.equal(b.areaTop, b.boxTop);
  assert.equal(b.areaBottom, b.boxBottom);
  // Neither box reaches into the other's line.
  assert.ok(a.boxBottom <= places[1].center - HANDLE_CORE);
  assert.ok(b.boxTop >= places[0].center + HANDLE_CORE);
  assert.ok(c.boxTop >= places[1].center + HANDLE_CORE);
  // The outer sides keep their full reach.
  assert.equal(reaches[0].areaUp, HANDLE_AREA);
  assert.equal(reaches[2].areaDown, HANDLE_AREA);
});

test("a nested list item one line below its parent, 25 px further right: neither covers the other's line", () => {
  const parent = { x: 0, center: 100 },
    child = { x: 25, center: 128 };
  const [p, c] = handleReaches([parent, child]).map((r, i) => extent([parent, child][i], r));
  // The parent's middle (where a finger, or Playwright's tap, lands) is the
  // parent's: the child's box and area start at or below its line.
  assert.ok(c.areaTop >= parent.center + HANDLE_CORE);
  assert.ok(p.areaBottom <= child.center - HANDLE_CORE);
  // The parent keeps its room above.
  assert.equal(p.boxTop, parent.center - HANDLE_CORE - HANDLE_BOX);
});

test("handles far apart sideways (columns) do not cut each other", () => {
  const reaches = handleReaches([
    { x: 0, center: 100 },
    { x: 300, center: 100 },
  ]);
  for (const reach of reaches) assert.deepEqual(reach, { boxUp: HANDLE_BOX, boxDown: HANDLE_BOX, areaUp: HANDLE_AREA, areaDown: HANDLE_AREA });
});

test("lines closer than a handle: nothing grows, nothing negative", () => {
  const reaches = handleReaches([
    { x: 0, center: 100 },
    { x: 0, center: 120 },
  ]);
  assert.deepEqual(reaches[0], { boxUp: HANDLE_BOX, boxDown: 0, areaUp: HANDLE_AREA, areaDown: 0 });
  assert.deepEqual(reaches[1], { boxUp: 0, boxDown: HANDLE_BOX, areaUp: 0, areaDown: HANDLE_AREA });
});

test("the order of the input does not matter", () => {
  const places = [
    { x: 0, center: 128 },
    { x: 0, center: 100 },
  ];
  const [late, early] = handleReaches(places);
  assert.equal(late.boxUp, 0);
  assert.equal(early.boxDown, 0);
});
