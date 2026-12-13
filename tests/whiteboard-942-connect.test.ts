// Whiteboard improvements of #942, second round: shapes created connected
// from an existing one (arrow handles, Alt+Arrow, the picker), and fixed
// versus floating connector ends.
import { test } from "node:test";
import assert from "node:assert/strict";
import { anchorPoint, connectorPoint, endAnchor, type ConnectorEnd, type WhiteboardItem } from "../modules/whiteboards/whiteboard-model";
import { connectorGeometry } from "../modules/whiteboards/whiteboard-geometry";
import {
  anchorAt,
  anchorFromFractions,
  arrowSide,
  attachMode,
  attachPatch,
  choiceOf,
  connectObstacles,
  connectedDraft,
  connectingLine,
  connectsFrom,
  defaultAnchors,
  dropAnchor,
  facingSide,
  pickerChoices,
  placeAtDrop,
  placeConnected,
  reanchorAfterLayout,
  sideMidpoint,
} from "../modules/whiteboards/whiteboard-connect";
import { libraryDraft } from "../modules/whiteboards/whiteboard-shapes-library";
import { parseDrawio, parseExcalidraw, placeDrafts } from "../modules/whiteboards/whiteboard-import";
import { canvasBoard } from "../modules/import-export/importers/obsidian-canvas";
import { templateDrafts } from "../modules/whiteboards/whiteboard-template-save";

const t = (de: string, en: string) => en || de;
const item = (props: Partial<WhiteboardItem> & { id: string }): WhiteboardItem => ({ type: "shape", shape: "rectangle", x: 0, y: 0, w: 100, h: 100, z: 1, ...props });
const map = (...items: WhiteboardItem[]) => new Map(items.map((i) => [i.id, i]));
const line = (from: ConnectorEnd, to: ConnectorEnd, props: Partial<WhiteboardItem> = {}) => item({ id: "c", type: "connector", shape: undefined, w: 0, h: 0, from, to, route: "straight", ...props });
const near = (a: { x: number; y: number }, b: { x: number; y: number }, within = 0.01) => assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < within, `${JSON.stringify(a)} ≈ ${JSON.stringify(b)}`);

test("a new connected shape goes beside its source at a gap, centred, on the grid along the direction", () => {
  const source = { x: 100, y: 100, w: 160, h: 80 };
  assert.deepEqual(placeConnected(source, "right", { w: 160, h: 80 }, []), { x: 320, y: 100, w: 160, h: 80 });
  assert.deepEqual(placeConnected(source, "left", { w: 100, h: 40 }, []), { x: -60, y: 120, w: 100, h: 40 });
  assert.deepEqual(placeConnected(source, "bottom", { w: 160, h: 80 }, []), { x: 100, y: 240, w: 160, h: 80 });
  assert.deepEqual(placeConnected(source, "top", { w: 48, h: 48 }, []), { x: 156, y: -8, w: 48, h: 48 });
  // On the grid: rounded away from the source, so the gap never shrinks.
  const gridded = placeConnected({ x: 100, y: 100, w: 150, h: 80 }, "right", { w: 150, h: 80 }, [], 24);
  assert.equal(gridded.x, 312);
  assert.equal(gridded.y, 100, "across the direction it stays centred on the source");
});

test("a new connected shape steps further out past what lies there; what holds the source does not count", () => {
  const source = item({ id: "s", x: 100, y: 100, w: 160, h: 80 });
  const blocker = item({ id: "b", x: 330, y: 90, w: 100, h: 100 });
  const second = item({ id: "b2", x: 480, y: 120, w: 60, h: 60 });
  const pool = item({ id: "p", lib: "bpmn:pool", x: 0, y: 0, w: 1000, h: 400 });
  const arrow = item({ id: "c", type: "connector", from: { x: 0, y: 0 }, to: { x: 999, y: 999 } });
  const obstacles = connectObstacles([source, blocker, second, pool, arrow], source);
  assert.deepEqual(obstacles.map((o) => "id" in o ? o.id : undefined), ["b", "b2"], "the pool around the source and lines are no obstacles");
  // Right of the blocker (430 + 60), then right of the second (540 + 60).
  assert.deepEqual(placeConnected(source, "right", { w: 160, h: 80 }, obstacles), { x: 600, y: 100, w: 160, h: 80 });
  // Upwards nothing is in the way.
  assert.equal(placeConnected(source, "top", { w: 160, h: 80 }, obstacles).y, -40);
});

test("let go on the empty board: the new shape's facing side sits on the point", () => {
  assert.deepEqual(placeAtDrop({ x: 500, y: 200 }, { x: 260, y: 140 }, { w: 160, h: 80 }), { x: 500, y: 160, w: 160, h: 80 });
  assert.deepEqual(placeAtDrop({ x: 180, y: 400 }, { x: 180, y: 180 }, { w: 60, h: 60 }), { x: 150, y: 400, w: 60, h: 60 });
  assert.deepEqual(placeAtDrop({ x: 0, y: 150 }, { x: 100, y: 140 }, { w: 100, h: 50 }, 24), { x: -96, y: 120, w: 100, h: 50 });
});

test("shapes, BPMN and flowchart shapes and notes get the arrow handles; containers, lines and frames not", () => {
  assert.ok(connectsFrom(item({ id: "a" })));
  assert.ok(connectsFrom(item({ id: "a", lib: "bpmn:task" })));
  assert.ok(connectsFrom(item({ id: "a", type: "sticky" })));
  assert.ok(!connectsFrom(item({ id: "a", lib: "bpmn:pool" })));
  assert.ok(!connectsFrom(item({ id: "a", lib: "bpmn:lane" })));
  assert.ok(!connectsFrom(item({ id: "a", type: "frame" })));
  assert.ok(!connectsFrom(item({ id: "a", type: "connector" })));
  assert.ok(!connectsFrom(item({ id: "a", locked: true })));
  assert.deepEqual(["ArrowUp", "ArrowRight", "ArrowDown", "ArrowLeft", "a"].map(arrowSide), ["top", "right", "bottom", "left", null]);
});

test("a click on a handle: a shape of the same kind and size, connected side to side with fixed ends", () => {
  const task = item({ id: "s", lib: "bpmn:task", shape: "rounded", x: 100, y: 100, w: 160, h: 80, fill: "#e7f5ff", stroke: "#1971c2", text: "Prüfen", fontSize: 16 });
  const draft = connectedDraft(task, choiceOf(task), t)!;
  assert.deepEqual(
    { type: draft.type, lib: draft.lib, shape: draft.shape, w: draft.w, h: draft.h, fill: draft.fill, stroke: draft.stroke, fontSize: draft.fontSize, text: draft.text },
    { type: "shape", lib: "bpmn:task", shape: "rounded", w: 160, h: 80, fill: "#e7f5ff", stroke: "#1971c2", fontSize: 16, text: "" },
  );
  const box = placeConnected(task, "right", draft, []);
  const target: WhiteboardItem = { ...draft, ...box, id: "n", z: 2 };
  const connector: WhiteboardItem = { ...connectingLine(task, "right", target, sideMidpoint("left")), id: "c", z: 3 };
  assert.deepEqual(connector.from?.anchor, { x: 1, y: 0.5, side: "right" });
  assert.deepEqual(connector.to?.anchor, { x: 0, y: 0.5, side: "left" });
  assert.equal(connector.route, "elbow", "BPMN connectors are elbows");
  const geometry = connectorGeometry(connector, map(task, target, connector));
  near(geometry.a, { x: 260, y: 140 });
  near(geometry.b, { x: 320, y: 140 });
  assert.equal(geometry.d, "M 260 140 H 320");
  assert.deepEqual(geometry.endDir, { x: 1, y: 0 }, "the arrowhead points into the new shape");
  // A note gives a note; a plain shape keeps its look with another outline.
  const note = item({ id: "n1", type: "sticky", shape: undefined, w: 200, h: 200, fill: "#ffc9c9" });
  assert.deepEqual(connectedDraft(note, "sticky", t), { type: "sticky", w: 200, h: 200, fill: "#ffc9c9", x: 0, y: 0, text: "" });
  const plain = item({ id: "p", shape: "ellipse", fill: "#d3f9d8", stroke: "#2f9e44", strokeWidth: 3 });
  assert.deepEqual(connectedDraft(plain, "shape:diamond", t), { type: "shape", shape: "diamond", w: 100, h: 100, fill: "#d3f9d8", stroke: "#2f9e44", strokeWidth: 3, x: 0, y: 0, text: "" });
  assert.equal(connectingLine(plain, "top", plain, sideMidpoint("bottom")).route, "straight");
  assert.equal(connectedDraft(plain, "shape:nonsense", t), null);
});

test("the picker offers the next steps of BPMN and flowcharts, otherwise the own kind and the last used", () => {
  assert.deepEqual(pickerChoices({ type: "shape", lib: "bpmn:start" }), ["lib:bpmn:task", "lib:bpmn:gateway-x", "lib:bpmn:intermediate", "lib:bpmn:end"]);
  assert.deepEqual(pickerChoices({ type: "shape", lib: "flow:process" }), ["lib:flow:process", "lib:flow:decision", "lib:flow:terminator"]);
  assert.deepEqual(pickerChoices({ type: "shape", shape: "hexagon" }, ["shape:cloud", "bogus", "shape:hexagon"]), ["shape:hexagon", "shape:cloud", "shape:rectangle", "shape:ellipse"]);
  assert.deepEqual(pickerChoices({ type: "sticky" }), ["sticky", "shape:rectangle", "shape:ellipse", "shape:diamond"]);
  // A choice from the library comes without its sample text, opened for typing.
  const gateway = connectedDraft(item({ id: "s", lib: "bpmn:task" }), "lib:bpmn:gateway-x", t)!;
  const { id: _id, ...sample } = libraryDraft("bpmn:gateway-x", t)!;
  assert.deepEqual(gateway, { ...sample, text: "" });
});

test("dropping an end near a side fixes it there (midpoints snap), in the middle it floats", () => {
  const box = item({ id: "b", x: 100, y: 100, w: 160, h: 80 });
  assert.equal(dropAnchor(box, { x: 180, y: 140 }, 8), null, "the middle: floating");
  assert.deepEqual(dropAnchor(box, { x: 120, y: 104 }, 8), { x: 0.125, y: 0, side: "top" });
  assert.deepEqual(dropAnchor(box, { x: 190, y: 176 }, 8), { x: 0.5, y: 1, side: "bottom" }, "near the midpoint: the midpoint");
  assert.deepEqual(dropAnchor(box, { x: 257, y: 110 }, 8), { x: 1, y: 0.125, side: "right" });
  // Diamonds have their vertices only.
  const gateway = item({ id: "g", shape: "diamond", x: 0, y: 0, w: 60, h: 60 });
  assert.deepEqual(dropAnchor(gateway, { x: 5, y: 10 }, 2), { x: 0, y: 0.5, side: "left" });
});

test("a fixed end keeps its place on the side when the shapes move; elbows leave it at a right angle", () => {
  const a = item({ id: "a", x: 0, y: 0, w: 100, h: 50 });
  const b = item({ id: "b", x: 300, y: 300, w: 100, h: 100 });
  const fixed = line({ id: "a", x: 0, y: 0, anchor: { x: 0.25, y: 1, side: "bottom" } }, { id: "b", x: 0, y: 0, anchor: { x: 0, y: 0.5, side: "left" } });
  let g = connectorGeometry(fixed, map(a, b, fixed));
  near(g.a, { x: 25, y: 50 });
  near(g.b, { x: 300, y: 350 });
  // Moved and resized: the same relative points.
  const a2 = { ...a, x: 500, y: -200, w: 200 },
    b2 = { ...b, x: -100, y: 0 };
  g = connectorGeometry(fixed, map(a2, b2, fixed));
  near(g.a, { x: 550, y: -150 });
  near(g.b, { x: -100, y: 50 });
  // As an elbow: down out of the bottom side, into the left side from the left.
  const elbow = { ...fixed, route: "elbow" as const };
  g = connectorGeometry(elbow, map(a, b, elbow));
  assert.deepEqual(g.startDir, { x: 0, y: -1 });
  assert.deepEqual(g.endDir, { x: 1, y: 0 });
  assert.match(g.d, /^M 25 50 V /);
  assert.match(g.d, / H 300$/);
  // On a circle the anchor sits on the curve behind the box point.
  const circle = item({ id: "o", shape: "ellipse", x: 0, y: 0, w: 100, h: 100 });
  near(anchorPoint(circle, { x: 0.5, y: 0, side: "top" }), { x: 50, y: 0 });
  const p = anchorPoint(circle, { x: 1, y: 0, side: "right" });
  near(p, { x: 50 + 50 / Math.SQRT2, y: 50 - 50 / Math.SQRT2 });
});

test("a curved connector with a fixed end leaves its side at a right angle", () => {
  const a = item({ id: "a", x: 0, y: 0, w: 100, h: 100 });
  const b = item({ id: "b", x: 300, y: 0, w: 100, h: 100 });
  const curved = line({ id: "a", x: 0, y: 0, anchor: sideMidpoint("bottom") }, { id: "b", x: 0, y: 0 }, { route: "curved" });
  const g = connectorGeometry(curved, map(a, b, curved));
  near(g.a, { x: 50, y: 100 });
  assert.deepEqual(g.startDir, { x: 0, y: -1 });
  assert.match(g.d, /^M 50 100 C 50 /);
});

test("floating ends behave as before; old and broken anchors draw floating", () => {
  const a = item({ id: "a", shape: "ellipse", x: 0, y: 0, w: 100, h: 100 });
  const b = item({ id: "b", x: 300, y: 300, w: 100, h: 100 });
  const floating = line({ id: "a", x: 0, y: 0 }, { id: "b", x: 0, y: 0 });
  const g = connectorGeometry(floating, map(a, b, floating));
  near(g.a, connectorPoint(floating.from, map(a, b), { x: 350, y: 350 }));
  near(g.a, { x: 50 + 50 / Math.SQRT2, y: 50 + 50 / Math.SQRT2 });
  near(g.b, { x: 300, y: 300 });
  // What other clients might have stored: unreadable anchors are ignored.
  for (const anchor of [null, "top", { x: "1", y: 0, side: "top" }, { x: 0.5, y: 0, side: "middle" }, { x: NaN, y: 0, side: "top" }, []]) {
    const from: ConnectorEnd = { id: "a", x: 0, y: 0 };
    Reflect.set(from, "anchor", anchor);
    const broken = line(from, { id: "b", x: 0, y: 0 });
    assert.equal(endAnchor(broken.from), null);
    assert.deepEqual(connectorGeometry(broken, map(a, b, broken)), g);
  }
  // Out of range fractions are clamped; the side decides the other one.
  assert.deepEqual(endAnchor({ x: 0, y: 0, anchor: { x: 7, y: 0.3, side: "bottom" } }), { x: 1, y: 1, side: "bottom" });
  // An anchor on a loose end or a port does not move it.
  near(connectorPoint({ x: 7, y: 9, anchor: sideMidpoint("top") }, map(a)), { x: 7, y: 9 });
});

test("Andocken: switching a connector between fixed and floating keeps it where it is drawn", () => {
  const a = item({ id: "a", shape: "ellipse", x: 0, y: 0, w: 100, h: 100 });
  const b = item({ id: "b", x: 300, y: 100, w: 100, h: 100 });
  const c = line({ id: "a", x: 0, y: 0 }, { id: "b", x: 0, y: 0 });
  const items = map(a, b, c);
  assert.equal(attachMode(c, items), "floating");
  const before = connectorGeometry(c, items);
  const fixed: WhiteboardItem = { ...c, ...attachPatch(c, items, "fixed") };
  assert.equal(attachMode(fixed, map(a, b, fixed)), "fixed");
  const after = connectorGeometry(fixed, map(a, b, fixed));
  near(after.a, before.a, 0.1);
  near(after.b, before.b, 0.1);
  // Now b moves: the fixed end stays on its side, a floating one would not.
  const moved = map(a, { ...b, y: 400 }, fixed);
  near(connectorGeometry(fixed, moved).b, { x: 300, y: before.b.y + 300 }, 0.1);
  const back: WhiteboardItem = { ...fixed, ...attachPatch(fixed, items, "floating") };
  assert.equal(attachMode(back, items), "floating");
  assert.ok(!("anchor" in back.from!) && !("anchor" in back.to!));
  assert.deepEqual(connectorGeometry(back, items), before);
  // Mixed, and nothing to switch on loose lines or cables on ports.
  assert.equal(attachMode({ ...c, to: fixed.to }, items), "mixed");
  assert.equal(attachMode(line({ x: 0, y: 0 }, { x: 5, y: 5 }), items), null);
  assert.deepEqual(attachPatch(line({ x: 0, y: 0 }, { x: 5, y: 5 }), items, "fixed"), {});
  // anchorAt is the inverse of anchorPoint on the box.
  const box = item({ id: "x", x: 10, y: 20, w: 200, h: 100 });
  for (const anchor of [sideMidpoint("top"), { x: 0, y: 0.8, side: "left" as const }, { x: 0.3, y: 1, side: "bottom" as const }]) assert.deepEqual(anchorAt(box, anchorPoint(box, anchor)), anchor);
});

test("new connectors between flowchart or BPMN shapes are fixed to the facing sides by default", () => {
  const start = item({ id: "s", lib: "bpmn:start", shape: "ellipse", x: 0, y: 100, w: 48, h: 48 });
  const task = item({ id: "t", lib: "bpmn:task", shape: "rounded", x: 200, y: 84, w: 160, h: 80 });
  const c = line({ id: "s", x: 24, y: 124 }, { id: "t", x: 280, y: 124 });
  const patch = defaultAnchors(c, map(start, task, c))!;
  assert.deepEqual(patch.from?.anchor, { x: 1, y: 0.5, side: "right" });
  assert.deepEqual(patch.to?.anchor, { x: 0, y: 0.5, side: "left" });
  // An end already fixed is kept; plain shapes stay floating.
  const half = line({ id: "s", x: 0, y: 0, anchor: sideMidpoint("bottom") }, { id: "t", x: 0, y: 0 });
  const p2 = defaultAnchors(half, map(start, task, half))!;
  assert.equal(p2.from, undefined);
  assert.equal(p2.to?.anchor?.side, "left");
  assert.equal(defaultAnchors(c, map({ ...start, lib: undefined }, task, c)), null);
  assert.equal(facingSide({ x: 0, y: 0, w: 100, h: 20 }, { x: 60, y: 200 }), "bottom");
});

test("imports: draw.io exit/entry points, JSON Canvas sides and Excalidraw fixed points become fixed ends", async () => {
  const xml = `<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
<mxCell id="a" value="A" style="rounded=0;" vertex="1" parent="1"><mxGeometry x="0" y="0" width="100" height="50" as="geometry"/></mxCell>
<mxCell id="b" value="B" style="rounded=0;" vertex="1" parent="1"><mxGeometry x="200" y="0" width="100" height="50" as="geometry"/></mxCell>
<mxCell id="e" style="edgeStyle=orthogonalEdgeStyle;exitX=1;exitY=0.5;exitDx=0;exitDy=0;entryX=0.25;entryY=0;" edge="1" parent="1" source="a" target="b"><mxGeometry relative="1" as="geometry"/></mxCell>
<mxCell id="f" style="" edge="1" parent="1" source="a" target="b"><mxGeometry relative="1" as="geometry"/></mxCell>
</root></mxGraphModel>`;
  const drawio = await parseDrawio(xml);
  const edges = drawio.items.filter((i) => i.type === "connector");
  assert.deepEqual(edges[0].from?.anchor, { x: 1, y: 0.5, side: "right" });
  assert.deepEqual(edges[0].to?.anchor, { x: 0.25, y: 0, side: "top" });
  assert.equal(edges[1].from?.anchor, undefined, "without exit/entry points they float");
  // Placed on a board (ids renewed), the anchors stay.
  const placed = placeDrafts(drawio.items, { dx: 10, dy: 10, newId: (() => { let n = 0; return () => `n${n++}`; })(), topZ: 0, bottomZ: 0 });
  assert.deepEqual(placed.find((i) => i.type === "connector")?.from?.anchor, { x: 1, y: 0.5, side: "right" });
  assert.equal(anchorFromFractions(0.5, 0.5), null);
  assert.equal(anchorFromFractions("x", 1), null);

  const { board } = canvasBoard(
    {
      nodes: [
        { id: "n1", type: "text", x: 0, y: 0, width: 100, height: 60, text: "one" },
        { id: "n2", type: "text", x: 300, y: 0, width: 100, height: 60, text: "two" },
      ],
      edges: [
        { id: "e1", fromNode: "n1", fromSide: "right", toNode: "n2", toSide: "left" },
        { id: "e2", fromNode: "n1", toNode: "n2" },
      ],
    },
    { page: () => null, file: () => null },
  );
  const canvasEdges = board.items.filter((i) => i.type === "connector");
  assert.deepEqual(canvasEdges[0].from?.anchor, sideMidpoint("right"));
  assert.deepEqual(canvasEdges[0].to?.anchor, sideMidpoint("left"));
  assert.equal(canvasEdges[1].from?.anchor, undefined);

  const excalidraw = parseExcalidraw(
    JSON.stringify({
      type: "excalidraw",
      elements: [
        { id: "r", type: "rectangle", x: 0, y: 0, width: 100, height: 100 },
        { id: "s", type: "rectangle", x: 300, y: 0, width: 100, height: 100 },
        { id: "ar", type: "arrow", x: 100, y: 50, width: 200, height: 0, points: [[0, 0], [200, 0]], elbowed: true, startBinding: { elementId: "r", fixedPoint: [1.0001, 0.5] }, endBinding: { elementId: "s", focus: 0, gap: 4 } },
      ],
    }),
  );
  const arrow = excalidraw.items.find((i) => i.type === "connector")!;
  assert.deepEqual(arrow.from?.anchor, { x: 1, y: 0.5, side: "right" });
  assert.equal(arrow.to?.anchor, undefined);
});

test("saved templates keep fixed ends between the shapes they take along", () => {
  const a = item({ id: "a", x: 100, y: 100 });
  const b = item({ id: "b", x: 400, y: 100 });
  const c = line({ id: "a", x: 200, y: 150, anchor: sideMidpoint("right") }, { id: "b", x: 400, y: 150, anchor: sideMidpoint("left") });
  const drafts = templateDrafts([a, b, c]);
  const saved = drafts.find((d) => d.type === "connector")!;
  assert.deepEqual(saved.from?.anchor, sideMidpoint("right"));
  assert.deepEqual(saved.to?.anchor, sideMidpoint("left"));
});

test("after arranging automatically, fixed ends turn to the sides facing each other; floating ones stay floating", () => {
  const a = item({ id: "a", x: 0, y: 0, w: 100, h: 50 });
  const b = item({ id: "b", x: 300, y: 0, w: 100, h: 50 });
  const fixed = line({ id: "a", x: 100, y: 25, anchor: sideMidpoint("right") }, { id: "b", x: 300, y: 25, anchor: sideMidpoint("left") });
  const floating = { ...line({ id: "a", x: 0, y: 0 }, { id: "b", x: 0, y: 0 }), id: "f" };
  // Laid out top to bottom: b goes below a.
  const changes = reanchorAfterLayout([a, b, fixed, floating], [{ id: "b", x: 0, y: 120 }]);
  assert.deepEqual(changes.map((c) => c.id), ["c"]);
  assert.deepEqual(changes[0].props.from?.anchor, sideMidpoint("bottom"));
  assert.deepEqual(changes[0].props.to?.anchor, sideMidpoint("top"));
  assert.deepEqual([changes[0].props.to?.x, changes[0].props.to?.y], [50, 120]);
});
