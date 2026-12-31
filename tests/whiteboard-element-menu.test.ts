// "Größe …", "Start …" and "Ende …" of whiteboard elements (#2026,
// lib/whiteboard-element-menu.ts): as after dragging the handles.
import { test } from "node:test";
import assert from "node:assert/strict";
import { elementEntries, endChoices, endPatch, sizeFields, sizePatch } from "../lib/whiteboard-element-menu";
import { connectorGeometry } from "../lib/whiteboard-geometry";
import type { WhiteboardItem } from "../lib/whiteboard-model";

const t = (de: string, _en: string) => de;
const make = (id: string, type: WhiteboardItem["type"], rest: Partial<WhiteboardItem> = {}): WhiteboardItem => ({ id, type, x: 0, y: 0, w: 100, h: 100, z: 0, ...rest });
const middle = (i: { x: number; y: number; w: number; h: number }) => [i.x + i.w / 2, i.y + i.h / 2];

test("each element offers what its handles can change", () => {
  assert.deepEqual(elementEntries(make("a", "image")), ["size"]);
  assert.deepEqual(elementEntries(make("a", "connector")), ["from", "to"]);
  for (const item of [make("a", "image", { locked: true }), make("a", "connector", { locked: true }), make("a", "pen"), make("a", "comment"), make("a", "rack"), make("a", "shape", { mindMap: "a" })])
    assert.deepEqual(elementEntries(item), [], item.type);
  assert.deepEqual(sizeFields(make("a", "image", { rotation: 30 })), { w: 100, h: 100, rotation: 30 });
  assert.deepEqual(sizeFields(make("a", "frame")), { w: 100, h: 100 });
  assert.deepEqual(sizeFields(make("a", "frame", { h: 36 }), true), { w: 100 });
  // The height of a text follows its lines; a shape can be higher than its text.
  assert.deepEqual(sizeFields(make("a", "text", { textFit: "grow" })), { w: 100, rotation: 0 });
  assert.deepEqual(sizeFields(make("a", "shape", { textFit: "grow" })), { w: 100, h: 100, rotation: 0 });
});

test("a new size keeps the top left corner, on a turned element the middle", () => {
  const box = make("a", "shape", { x: 40, y: 60 });
  assert.deepEqual({ ...box, ...sizePatch(box, { w: 300 }) }, { ...box, w: 300 });
  assert.deepEqual(sizePatch(box, { h: 5 }), { h: 20 });
  assert.deepEqual(sizePatch(box, { rotation: 90 }), { rotation: 90 });
  const turned = { ...box, rotation: 45 };
  for (const changed of [{ w: 300 }, { h: 40 }, { w: 200, h: 30, rotation: 0 }]) assert.deepEqual(middle({ ...turned, ...sizePatch(turned, changed) }), middle(turned));
  assert.deepEqual(middle({ ...box, ...sizePatch(box, { w: 200, rotation: 15 }) }), middle(box));
});

test("an end is attached to an element of the board or left where it is", () => {
  const items = [
    make("a", "sticky", { text: "Eins" }),
    make("b", "sticky", { x: 400, text: "Zwei" }),
    make("c", "shape", { x: 400, y: 600, text: "Drei" }),
    make("card", "card", { x: 900, y: 600, pageId: "p" }),
    make("root", "shape", { y: 1200, text: "Karte", mindMap: "root" }),
    make("topic", "shape", { y: 1500, text: "Thema", mindMap: "root", mindParent: "root" }),
    make("stroke", "pen"),
    make("other", "connector", { from: { x: 0, y: 0 }, to: { x: 9, y: 9 } }),
    make("line", "connector", { from: { id: "a", x: 0, y: 0 }, to: { id: "b", x: 0, y: 0 } }),
  ];
  const byId = new Map(items.map((i) => [i.id, i]));
  const line = byId.get("line")!;
  assert.deepEqual(
    endChoices(t, line, "to", items, byId, () => "Plan").map((c) => c.name),
    ["Notizzettel: Zwei", "Form: Drei", "Seite: Plan", "Form: Karte", "Form: Thema"],
  );
  const after = (patch: Partial<WhiteboardItem>) => connectorGeometry({ ...line, ...patch }, byId);
  // Loose: drawn as before.
  const loose = endPatch(line, "to", null, byId);
  assert.deepEqual(loose, { to: { x: 400, y: 50 } });
  assert.deepEqual(after(loose).d, connectorGeometry(line, byId).d);
  // Another element: a floating end floats, the other end stays.
  const moved = endPatch(line, "to", "c", byId);
  assert.equal(moved.to?.id, "c");
  assert.equal(moved.to?.anchor, undefined);
  assert.equal("from" in moved, false);
  // A fixed end is fixed again, on the side facing the other end.
  const fixed = { ...line, to: { id: "b", x: 0, y: 0, anchor: { x: 1, y: 0.5, side: "right" as const } } };
  const refixed = endPatch(fixed, "to", "c", byId);
  assert.equal(refixed.to?.anchor?.side, "top");
  assert.deepEqual([refixed.to?.x, refixed.to?.y], [450, 600]);
  assert.deepEqual(endPatch(line, "to", "gone", byId), {});
});
