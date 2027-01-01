// The pen's running stroke on a whiteboard (lib/whiteboard-pen-stroke.ts):
// written once, when it is finished, and saved in between while it goes on.
// Nothing drawn is lost, the saves stay small, one stroke is one undo step.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import { penStroke, strokePause, strokeShape } from "../lib/whiteboard-pen-stroke";
import { installPrivateRouting, newClientId, privateItemIds, setPrivateRouting, sharedUpdate } from "../lib/whiteboard-private-mode";
import type { Point } from "../lib/whiteboard-model";

const LOCAL = "local";
const LIMIT = 8_000_000; // lib/whiteboard.ts syncInput
function board(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const doc = new Y.Doc();
  const items = doc.getMap<Y.Map<unknown>>("items");
  const undo = new Y.UndoManager(items, { trackedOrigins: new Set([LOCAL]), captureTimeout: 400 });
  const pen = penStroke({ doc, items, undo, origin: LOCAL });
  const look = { stroke: "#1f2937", strokeWidth: 3 };
  // A pen with pressure at 240 readings a second.
  const draw = (ms: number, from: Point = { x: 10, y: 20 }) => {
    pen.start(from, look, 0.4);
    for (let i = 1; i <= (ms * 240) / 1000; i++) {
      t.mock.timers.tick(i % 6 ? 4 : 5);
      pen.add({ x: from.x + i * 1.7, y: from.y + Math.sin(i / 20) * 90 }, 0.3 + (i % 50) / 100);
    }
  };
  const strokes = () => [...items.values()].map((i) => i.toJSON() as Record<string, unknown> & { x: number; w: number; points: number[]; pressures: number[] });
  return { doc, items, undo, pen, look, draw, strokes };
}
const size = (update: Uint8Array) => Math.ceil(update.length / 3) * 4;

test("a stroke is written once, when the pen is lifted, in the form boards have always read", (t) => {
  const a = board(t);
  let updates = 0;
  a.doc.on("update", () => updates++);
  a.draw(900);
  assert.equal(updates, 0);
  a.pen.finish();
  assert.equal(updates, 1);
  const [stroke] = a.strokes();
  assert.equal(stroke.type, "pen");
  assert.equal(stroke.stroke, "#1f2937");
  assert.equal(stroke.z, 1);
  assert.equal(stroke.points.length, 217 * 2);
  assert.equal(stroke.pressures.length, 217);
  assert.ok(stroke.points.every((p) => p >= 0 && p <= 1));
  // The place of a point on the board.
  assert.equal(stroke.x + stroke.points[0] * stroke.w, 10);
  assert.ok(Math.abs(stroke.x + stroke.points[200] * stroke.w - (10 + 100 * 1.7)) < 0.5);
  // A mere touch is a dot; without a pen there are no pressures.
  a.pen.start({ x: 5, y: 6 }, a.look, null);
  a.pen.finish();
  assert.deepEqual(a.strokes()[1], { type: "pen", x: 5, y: 6, w: 1, h: 1, z: 2, points: [0, 0], stroke: "#1f2937", strokeWidth: 3 });
  // Very many points: no list of them as arguments.
  assert.equal(strokeShape(Array.from({ length: 300_000 }, (_, i) => ({ x: i, y: -i }))).w, 299_999);
});

test("long and offline drawings stay far below what the server takes", (t) => {
  const a = board(t);
  // Ten seconds, sent about every 0.9 s with what is new.
  let sent = 0,
    largest = 0,
    known: Uint8Array | null = null;
  a.doc.on("update", () => {
    const update = sharedUpdate(a.doc, known);
    sent += size(update);
    largest = Math.max(largest, size(update));
    known = Y.encodeStateVector(a.doc);
  });
  a.draw(10_000);
  a.pen.finish();
  assert.ok(largest < 150_000, `largest request ${largest}`);
  assert.ok(sent < 1_000_000, `sent ${sent}`);
  // Without a connection: the same stroke in one piece is the stroke, not its versions.
  assert.ok(size(sharedUpdate(a.doc, null)) < 150_000, `offline ${size(sharedUpdate(a.doc, null))}`);
  for (let i = 0; i < 200; i++) {
    a.draw(400, { x: i * 10, y: i * 5 });
    a.pen.finish();
  }
  assert.equal(a.strokes().length, 201);
  const offline = size(sharedUpdate(a.doc, null));
  assert.ok(offline < LIMIT / 8, `200 strokes ${offline}`);
});

test("one stroke, one undo step – also saved in between, and right after another", (t) => {
  const a = board(t);
  a.draw(300);
  a.pen.finish();
  t.mock.timers.tick(50);
  a.draw(4_500, { x: 300, y: 300 });
  assert.equal(a.strokes().length, 2);
  a.pen.finish();
  assert.equal(a.strokes().length, 2);
  a.undo.undo();
  assert.deepEqual(a.strokes().map((s) => s.x), [10]);
  a.undo.undo();
  assert.equal(a.strokes().length, 0);
  a.undo.redo();
  a.undo.redo();
  assert.deepEqual(a.strokes().map((s) => s.points.length), [73 * 2, 1081 * 2]);
  // Undo in the middle of a stroke takes the one before; the running one stays.
  a.draw(1_500, { x: 600, y: 600 });
  a.undo.undo();
  a.pen.finish();
  assert.deepEqual(a.strokes().map((s) => s.points.length).sort(), [73 * 2, 361 * 2].sort());
});

test("others see a long stroke grow; the browser ended in the middle leaves it as far as it was saved", (t) => {
  const a = board(t);
  const b = new Y.Doc();
  a.doc.on("update", (u: Uint8Array) => Y.applyUpdate(b, u));
  const seen = () => [...b.getMap<Y.Map<unknown>>("items").values()].map((i) => (i.get("points") as number[]).length / 2);
  a.draw(900);
  assert.deepEqual(seen(), []);
  a.draw(2_500);
  // The stroke before it was finished by the new one.
  assert.equal(seen().length, 2);
  assert.ok(seen()[1] > 400 && seen()[1] < 601, `${seen()}`);
  // The tab is closed (pagehide, unmounted): all of it.
  a.pen.save();
  assert.deepEqual(seen(), [217, 601]);
  // Saved again only when something was added.
  let more = 0;
  a.doc.on("update", () => more++);
  a.pen.save();
  assert.equal(more, 0);
  // Somebody else erases it while it is drawn, and adds a note: what is drawn is there in the end.
  const theirs = b.getMap<Y.Map<unknown>>("items");
  const running = a.pen.running!.id;
  theirs.delete(running);
  theirs.set("note", new Y.Map(Object.entries({ type: "sticky", x: 0, y: 0, w: 1, h: 1, z: 9 })));
  Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b), "remote");
  a.pen.add({ x: 1, y: 1 }, 0.5);
  a.pen.finish();
  assert.equal(a.items.size, 3);
  assert.deepEqual(a.doc.toJSON(), b.toJSON());
  assert.ok([...a.items.values()].some((i) => (i.get("points") as number[] | undefined)?.length === 602 * 2));
});

test("what a stroke was recognised as takes its place, in the same undo step", (t) => {
  const a = board(t);
  a.draw(1_500);
  a.pen.finish(() => a.doc.transact(() => void a.items.set("line", new Y.Map(Object.entries({ type: "connector", z: 1 }))), LOCAL));
  assert.deepEqual([...a.items.keys()], ["line"]);
  a.undo.undo();
  assert.equal(a.items.size, 0);
  // Nothing runs any more: no late save.
  t.mock.timers.tick(10_000);
  a.pen.add({ x: 1, y: 1 }, 0.5);
  a.pen.finish();
  assert.equal(a.items.size, 0);
});

test("private mode: a stroke begun in the private area stays private, wherever it goes", (t) => {
  const a = board(t);
  installPrivateRouting(a.doc, a.items);
  setPrivateRouting(a.doc, { client: newClientId(a.doc), area: () => ({ x: 0, y: 0, w: 100, h: 100 }) });
  a.draw(3_000);
  assert.equal(privateItemIds(a.doc, a.items).length, 1);
  a.pen.finish();
  assert.ok(a.strokes()[0].w > 1_000);
  assert.equal(privateItemIds(a.doc, a.items).length, 1);
  a.draw(1_500, { x: 500, y: 20 });
  a.pen.finish();
  assert.equal(privateItemIds(a.doc, a.items).length, 1);
  const other = new Y.Doc();
  Y.applyUpdate(other, sharedUpdate(a.doc, null));
  assert.deepEqual([...other.getMap<Y.Map<unknown>>("items").values()].map((i) => i.get("x")), [500]);
});

test("a very long stroke is saved less often, never later than after five seconds", () => {
  assert.equal(strokePause(1), 1000);
  assert.equal(strokePause(3000), 3000);
  assert.equal(strokePause(100_000), 5000);
});
