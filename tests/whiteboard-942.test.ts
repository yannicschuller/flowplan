// Whiteboard improvements of #942: snapping toggle, Alt and resizing, BPMN
// lanes in pools, connector ends on outlines with perpendicular elbows,
// new elements in front, the dot grid when zoomed out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { snapBox, snapLaneIntoPool, snapMode, snapResize, snapTargets } from "../modules/whiteboards/whiteboard-tools";
import { connectorPoint, outlineScale, type WhiteboardItem } from "../modules/whiteboards/whiteboard-model";
import { connectorGeometry } from "../modules/whiteboards/whiteboard-geometry";
import { libraryDraft, poolBand, poolInner } from "../modules/whiteboards/whiteboard-shapes-library";
import { placeDrafts } from "../modules/whiteboards/whiteboard-import";
import { GRID_FULL_PX, GRID_MIN_PX, gridDotRadius, gridLevels } from "../modules/whiteboards/whiteboard-grid";
import { insertLibraryShape as insertLibrarySymbol } from "../modules/whiteboards/ui/shape-library";
import type { BoardApi } from "../modules/whiteboards/ui/board-context";

const t = (de: string, en: string) => en || de;
const item = (props: Partial<WhiteboardItem> & { id: string }): WhiteboardItem => ({ type: "shape", x: 0, y: 0, w: 100, h: 100, z: 1, ...props });
const map = (...items: WhiteboardItem[]) => new Map(items.map((i) => [i.id, i]));

test("snapping follows the view menu's toggle; Alt turns it off for one gesture", () => {
  assert.deepEqual(snapMode(true, false, false), { elements: true, grid: 0 });
  assert.deepEqual(snapMode(false, false, false), { elements: false, grid: 0 }, "switched off: no snapping to elements");
  assert.deepEqual(snapMode(false, true, false), { elements: false, grid: 24 }, "the grid is a toggle of its own");
  assert.deepEqual(snapMode(true, true, true), { elements: false, grid: 0 }, "Alt: neither");
  // Switched off, a move near another element stays where it is.
  const other = { x: 100, y: 100, w: 100, h: 50 };
  const mode = snapMode(false, false, false);
  const free = snapBox({ x: 203, y: 300, w: 40, h: 40 }, mode.elements ? [other] : [], 6, mode.grid);
  assert.deepEqual([free.dx, free.dy, free.guides.length], [0, 0, 0]);
});

test("resizing snaps the dragged edges to other elements' edges and centres", () => {
  const other = { x: 300, y: 100, w: 100, h: 100 };
  // East handle: the right edge 297 snaps to the other's left edge 300.
  const east = snapResize({ x: 100, y: 120, w: 197, h: 50 }, "e", [other], 6);
  assert.deepEqual(east.box, { x: 100, y: 120, w: 200, h: 50 });
  assert.deepEqual(east.guides.map((g) => [g.axis, g.at]), [["x", 300]]);
  // West handle: the left edge 353 snaps to the other's centre 350, the right edge stays.
  const west = snapResize({ x: 353, y: 300, w: 47, h: 50 }, "w", [other], 6);
  assert.deepEqual(west.box, { x: 350, y: 300, w: 50, h: 50 });
  // A corner handle snaps both of its edges; the other edges stay.
  const corner = snapResize({ x: 10, y: 10, w: 288, h: 194 }, "se", [other], 6);
  assert.deepEqual(corner.box, { x: 10, y: 10, w: 290, h: 190 }, "right edge to 300, bottom edge to 200");
  // Only the dragged edge moves: a north handle leaves the bottom edge.
  const north = snapResize({ x: 0, y: 103, w: 50, h: 97 }, "n", [other], 6);
  assert.deepEqual(north.box, { x: 0, y: 100, w: 50, h: 100 });
  // Out of reach: unchanged, no guides; with the grid: onto the grid.
  const far = snapResize({ x: 0, y: 0, w: 50, h: 50 }, "e", [other], 6);
  assert.deepEqual([far.box, far.guides], [{ x: 0, y: 0, w: 50, h: 50 }, []]);
  const grid = snapResize({ x: 0, y: 0, w: 50, h: 50 }, "e", [], 6, 24);
  assert.equal(grid.box.w, 48);
});

test("a BPMN lane snaps to the pool's inner left border and fills its width", () => {
  const pool = { x: 100, y: 100, w: 720, h: 220 };
  assert.equal(poolBand(720), 34);
  assert.deepEqual(poolInner(pool), { x: 134, y: 100, w: 686, h: 220 });
  // The lane's left edge a few units right of the band (the gap of the
  // report): snapped onto the band's line, as wide as the inside.
  const lane = { x: 142, y: 110, w: 300, h: 140 };
  const snapped = snapLaneIntoPool(lane, [pool], 12);
  assert.ok(snapped);
  assert.equal(snapped.x, 134);
  assert.equal(snapped.w, 686);
  assert.equal(snapped.x + snapped.w, pool.x + pool.w, "flush with the pool's right edge");
  // Outside the pool (its middle above it) or too far away: nothing.
  assert.equal(snapLaneIntoPool({ ...lane, y: -200 }, [pool], 12), null);
  assert.equal(snapLaneIntoPool({ ...lane, x: 180 }, [pool], 12), null);
  // The inner border is a snap target for everything else too.
  const targets = snapTargets([{ ...pool, lib: "bpmn:pool" }]);
  assert.ok(targets.some((b) => b.x === 134 && b.w === 0));
  assert.equal(snapBox({ x: 138, y: 400, w: 40, h: 40 }, targets, 6).dx, -4);
});

test("connector ends sit on the outline of circles, ellipses, diamonds and rounded shapes", () => {
  const circle = item({ id: "c", shape: "ellipse", x: 0, y: 0, w: 48, h: 48 });
  const items = map(circle);
  // Towards the upper right (45°): on the circle, not on the box's corner.
  const p = connectorPoint({ id: "c", x: 0, y: 0 }, items, { x: 124, y: -100 });
  assert.ok(Math.abs(Math.hypot(p.x - 24, p.y - 24) - 24) < 1e-9, "on the circle");
  // An ellipse: (x/rx)² + (y/ry)² = 1.
  const s = outlineScale("ellipse", 200, 100, 30, 40);
  assert.ok(Math.abs((30 * s) ** 2 / 100 ** 2 + (40 * s) ** 2 / 50 ** 2 - 1) < 1e-9);
  // A diamond: |x|/rx + |y|/ry = 1.
  const d = outlineScale("diamond", 60, 60, 10, 20);
  assert.ok(Math.abs((10 * d) / 30 + (20 * d) / 30 - 1) < 1e-9);
  // A rounded rectangle: straight sides as the box, corners cut round.
  assert.equal(outlineScale("rounded", 160, 80, 0, 1), 40);
  const corner = outlineScale("rounded", 160, 80, 80, 40);
  assert.ok(corner < 1, "inside the box's corner");
  assert.ok(Math.abs(Math.hypot(80 * corner - 64, 40 * corner - 24) - 16) < 1e-9, "on the corner's arc");
  // Rectangles keep their box.
  assert.equal(outlineScale("rectangle", 100, 50, 10, 10), 2.5);
});

test("elbow connectors enter the target perpendicular to its side", () => {
  // The report: a start event below left of a task, the arrow pointed along
  // the task's bottom edge and started at the circle's box corner.
  const start = item({ id: "s", shape: "ellipse", lib: "bpmn:start", x: 0, y: 200, w: 48, h: 48 });
  const task = item({ id: "t", shape: "rounded", lib: "bpmn:task", x: 40, y: 0, w: 160, h: 80 });
  const line = item({ id: "l", type: "connector", from: { id: "s", x: 0, y: 0 }, to: { id: "t", x: 0, y: 0 }, route: "elbow", endArrow: true });
  const geo = connectorGeometry(line, map(start, task, line));
  assert.deepEqual(geo.a, { x: 24, y: 200 }, "leaves at the top of the circle");
  assert.deepEqual(geo.b, { x: 120, y: 80 }, "enters the middle of the task's bottom side");
  assert.deepEqual(geo.endDir, { x: 0, y: -1 }, "the arrow points up into the task");
  assert.equal(geo.d, "M 24 200 V 140 H 120 V 80");
  // Side by side: horizontal ends, the arrow points right into the target.
  const right = item({ id: "r", x: 400, y: 0, w: 100, h: 80 });
  const side = item({ id: "l2", type: "connector", from: { id: "t", x: 0, y: 0 }, to: { id: "r", x: 0, y: 0 }, route: "elbow" });
  const g2 = connectorGeometry(side, map(task, right, side));
  assert.deepEqual([g2.a, g2.b, g2.endDir], [{ x: 200, y: 40 }, { x: 400, y: 40 }, { x: 1, y: 0 }]);
  // Out sideways, in from below: one corner, the last leg vertical.
  const tall = item({ id: "g", x: -10, y: 100, w: 20, h: 400 });
  const g3 = connectorGeometry(item({ id: "l3", type: "connector", from: { id: "g", x: 0, y: 0 }, to: { id: "t", x: 0, y: 0 }, route: "elbow" }), map(tall, task));
  assert.equal(g3.d, "M 10 300 H 120 V 80");
  assert.deepEqual([g3.startDir, g3.endDir], [{ x: -1, y: 0 }, { x: 0, y: -1 }]);
  // A diamond is left at its vertex.
  const gate = item({ id: "d", shape: "diamond", x: 0, y: 300, w: 60, h: 60 });
  const g4 = connectorGeometry(item({ id: "l4", type: "connector", from: { id: "d", x: 0, y: 0 }, to: { id: "t", x: 0, y: 0 }, route: "elbow" }), map(gate, task));
  assert.deepEqual(g4.a, { x: 30, y: 300 }, "the diamond's top vertex");
  assert.deepEqual(g4.endDir, { x: 0, y: -1 });
  // Every leg is horizontal or vertical.
  for (const d of [geo.d, g2.d, g3.d, g4.d]) assert.match(d, /^M [\d.-]+ [\d.-]+( [HV] [\d.-]+)+$/);
});

test("new library shapes – pools and lanes too – go in front of everything", () => {
  const existing: WhiteboardItem[] = [item({ id: "pool", lib: "bpmn:pool", z: 5 }), item({ id: "x", z: 9 })];
  const calls: unknown[] = [];
  let placed: WhiteboardItem[] = [];
  const unexpected = (): never => { throw new Error("Unexpected board operation during insertion"); };
  const board: BoardApi = {
    pageId: "board", editable: true, zoom: 1, dock: false,
    items: existing, byId: map(...existing), selection: new Set(), selecting: false, quiet: unexpected, pages: [],
    live: unexpected, select: unexpected, add: unexpected, remove: unexpected,
    stopCapturing: unexpected, fit: unexpected, center: unexpected, onError: unexpected,
    open: unexpected, close: unexpected,
    insertDrafts: (drafts: Parameters<typeof placeDrafts>[0]) => {
      placed = placeDrafts(drafts, { newId: () => "new", topZ: Math.max(...existing.map((i) => i.z)), bottomZ: Math.min(...existing.map((i) => i.z)) });
      return placed;
    },
    transact: (f: () => void) => f(),
    setProps: (...args: unknown[]) => calls.push(args),
  };
  const lane = insertLibrarySymbol(board, "bpmn:lane", t);
  assert.equal(lane?.z, 10, "above the pool and everything else");
  assert.deepEqual(calls, [], "not moved below afterwards");
  assert.equal(libraryDraft("bpmn:lane", t)?.w, poolInner({ x: 0, y: 0, w: 720, h: 220 }).w, "a new lane fits a new pool");
});

test("the dot grid steps to coarser levels and fades between them", () => {
  assert.deepEqual(gridLevels(1), [{ spacing: 24, opacity: 1 }], "at 100 %: every dot, as before");
  assert.deepEqual(gridLevels(4), [{ spacing: 24, opacity: 1 }]);
  // Between the thresholds: the fine level fades, the coarse one stays.
  const half = gridLevels((GRID_MIN_PX + GRID_FULL_PX) / 2 / 24);
  assert.deepEqual(half, [{ spacing: 24, opacity: 0.5 }, { spacing: 120, opacity: 1 }]);
  // Zoomed far out: never gone, only coarser.
  for (const zoom of [0.3, 0.1, 0.05, 0.02]) {
    const levels = gridLevels(zoom);
    assert.ok(levels.some((l) => l.opacity === 1 && l.spacing * zoom >= GRID_MIN_PX), `dots at ${zoom}`);
    assert.ok(levels.every((l) => l.spacing % 24 === 0));
  }
  assert.equal(gridLevels(0.1)[0].spacing, 120);
  // Continuous: no jump in what is drawn while zooming (no flicker).
  let previous = gridLevels(2);
  for (let zoom = 2; zoom > 0.02; zoom *= 0.995) {
    const now = gridLevels(zoom);
    const shown = (levels: typeof now, spacing: number) => levels.find((l) => l.spacing === spacing)?.opacity ?? (levels.some((l) => l.spacing < spacing && spacing % l.spacing === 0 && l.opacity === 1) ? 1 : 0);
    for (const level of [...previous, ...now]) assert.ok(Math.abs(shown(now, level.spacing) - shown(previous, level.spacing)) < 0.05, `smooth at ${zoom}`);
    previous = now;
  }
  assert.equal(gridDotRadius(1), 1);
  assert.equal(gridDotRadius(0.1), 0.75);
});
