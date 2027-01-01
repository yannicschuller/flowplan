// "Größe …" of what is selected among the ink (lib/ink/size.ts, #2026): the
// values shown, and that the numbers end up as after dragging the handles:
// limits, proportions, the top left corner or, turned, the middle kept.
import { test } from "node:test";
import assert from "node:assert/strict";
import { itemBounds } from "../lib/ink/geometry";
import { imageCentre } from "../lib/ink/image";
import type { InkImage, InkItem, InkStroke, InkText } from "../lib/ink/model";
import { inkSize, resizeInk, type InkSize } from "../lib/ink/size";
import { shapeAngle, shapeBounds, shapeCentre, shapePoints, type InkShape } from "../lib/ink/shapes";

const close = (a: number, b: number, eps = 0.1) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);
const shape = (s: InkShape): InkStroke => ({ id: "s", type: "pen", color: "#1f1f1f", width: 2, shape: s, points: shapePoints(s, 2) });
const stroke = (id: string, points: number[]): InkStroke => ({ id, type: "pen", color: "#1f1f1f", width: 2, points });
const other = stroke("other", [500, 500, 0.5, 520, 520, 0.5]);
function sized<T extends InkItem>(item: T, to: InkSize) {
  const next = resizeInk([other, item], new Set([item.id]), to);
  assert.equal(next[0], other);
  return next[1] as T;
}

test("a picture keeps its proportions and its corner, turned its middle", () => {
  const image: InkImage = { id: "p", type: "image", file: "f", x: 100, y: 100, w: 200, h: 100, crop: { x: 0, y: 0, w: 0.5, h: 0.5 } };
  assert.deepEqual(inkSize([image]), { values: { w: 200, h: 100, rotation: 0 }, keepRatio: true, min: 8 });
  assert.deepEqual(sized(image, { w: 300, h: 150 }), { ...image, w: 300, h: 150 });
  assert.deepEqual(sized(image, { w: 4, h: 2 }), { ...image, w: 16, h: 8 });
  const turned = sized(image, { w: 100, h: 50, rotation: 270 });
  assert.deepEqual([turned.w, turned.h, turned.rotation], [100, 50, -90]);
  assert.deepEqual(imageCentre(turned), imageCentre(image));
  assert.equal(inkSize([turned]).values.rotation, 270);
  // Near an upright turn the handle snaps, a number does not.
  assert.equal(sized(image, { rotation: 2 }).rotation, 2);
  assert.equal("rotation" in sized(turned, { rotation: 0 }), false);
  const long = sized(turned, { w: 200, h: 100 });
  assert.deepEqual(imageCentre(long), imageCentre(image));
});

test("a text box changes with its text size", () => {
  const text: InkText = { id: "t", type: "text", color: "#1f1f1f", size: 20, x: 50, y: 60, text: "Zellen teilen sich\nMitose" };
  const { values, keepRatio } = inkSize([text]);
  assert.equal(keepRatio, true);
  const double = sized(text, { w: values.w! * 2, h: values.h! * 2 });
  assert.deepEqual([double.x, double.y, double.size], [50, 60, 40]);
  const middle = (item: InkText) => { const b = itemBounds(item); return [b.x + b.w / 2, b.y + b.h / 2]; };
  // Also where the text size reaches its limit.
  const turned = sized(text, { w: 1e4, rotation: 90 });
  assert.deepEqual([turned.size, turned.rotation], [400, 90]);
  middle(turned).forEach((n, i) => close(n, middle(text)[i]));
  close(inkSize([turned]).values.w!, values.w! * 20, 1);
});

test("shapes: a box is free, a star and a polygon keep their proportions, a line has a length", () => {
  const rect = shape({ kind: "rect", box: [200, 150, 200, 100, 0], fill: "#e03131" });
  assert.deepEqual(inkSize([rect]), { values: { w: 200, h: 100, rotation: 0 }, keepRatio: false, min: 1 });
  // Almost square: the corner handle would make it one.
  const wide = sized(rect, { w: 104 });
  assert.deepEqual(wide.shape, { ...rect.shape, box: [152, 150, 104, 100, 0] });
  assert.deepEqual(wide.points, shapePoints(wide.shape!, 2));
  assert.deepEqual(sized(rect, { w: 300, h: 40, rotation: 30 }).shape!.box, [200, 150, 300, 40, 30]);
  const star = shape({ kind: "star", box: [200, 150, 100, 100, 0], n: 5, inner: 0.45 });
  assert.equal(inkSize([star]).keepRatio, true);
  assert.deepEqual(sized(star, { w: 50, h: 50 }).shape!.box, [175, 125, 50, 50, 0]);

  const triangle = shape({ kind: "polygon", pts: [100, 200, 200, 200, 150, 100] });
  assert.equal(inkSize([triangle]).keepRatio, true);
  const big = shapeBounds(sized(triangle, { w: 200, h: 200 }).shape!);
  close(big.w, 200);
  close(big.h, 200);
  const turned = sized(triangle, { rotation: 45 });
  close(shapeAngle(turned.shape!), 45);
  assert.equal(inkSize([turned]).values.rotation, 45);

  const line = shape({ kind: "line", pts: [100, 100, 200, 100], arrow: "end" });
  assert.deepEqual(inkSize([line]), { values: { w: 100, rotation: 0 }, keepRatio: false, min: 1, line: true });
  assert.deepEqual(sized(line, { w: 150 }).shape!.pts, [100, 100, 250, 100]);
  const steep = sized(line, { w: 200, rotation: 90 }).shape!;
  assert.deepEqual(steep.pts, [150, 0, 150, 200]);
  assert.deepEqual(shapeCentre(steep), shapeCentre(line.shape!));
});

test("several items change as one, handwriting too; nothing changed is no step", () => {
  const a = stroke("a", [100, 100, 0.5, 200, 200, 0.5]),
    b = shape({ kind: "rect", box: [250, 150, 60, 60, 0] });
  const items: InkItem[] = [a, b, other];
  const ids = new Set(["a", "s"]);
  const { values, keepRatio } = inkSize([a, b]);
  assert.equal(keepRatio, false);
  assert.equal(values.rotation, 0);
  const double = resizeInk(items, ids, { w: values.w! * 2, h: values.h! * 2 });
  assert.equal(double[2], other);
  close(inkSize(double.slice(0, 2)).values.w!, values.w! * 2);
  close(inkSize(double.slice(0, 2)).values.h!, values.h! * 2);
  close(itemBounds(double[0]).x, itemBounds(a).x);
  const turned = resizeInk(items, ids, { rotation: 90 });
  close(inkSize(turned.slice(0, 2)).values.w!, values.h!);
  assert.equal(resizeInk(items, ids, {}), items);
  assert.equal(resizeInk(items, ids, { rotation: 0 }), items);
  assert.equal(resizeInk(items, new Set(["gone"]), { w: 10 }), items);
});
