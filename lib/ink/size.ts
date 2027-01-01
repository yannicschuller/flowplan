// "Größe …" of what is selected among the ink (#2026): its width, height and
// rotation as numbers, and the items with new ones – as after dragging the
// handles (selection.ts, shapes.ts, image.ts), without their snapping. The
// top left corner stays; what is turned keeps its middle. Free of React and
// the DOM; page units, degrees clockwise.
import { itemBounds, unionBox, withShape } from "./geometry";
import { fromLocal, imageCentre, MIN_IMAGE_SIDE, resizeImage, turnImage } from "./image";
import type { InkImage, InkItem, InkText } from "./model";
import { compose, cornerScale, rotation, scaling, transformItem } from "./selection";
import { boxCorners, boxPoint, dragHandle, moveShape, rotateShape, shapeAngle, shapeBounds, shapeCentre, shapeVertices, type InkShape } from "./shapes";

export type InkSize = { w?: number; h?: number; rotation?: number };
type Box = { x: number; y: number; w: number; h: number };

const middle = (box: Box) => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });
const rad = (degrees: number) => (degrees * Math.PI) / 180;
const upright = (item: InkText) => itemBounds({ ...item, rotation: undefined });

// A line has its length and direction only. A polygon has no stored turn:
// the direction of its first side, as its handle shows while it turns.
function shapeSize(shape: InkShape): InkSize {
  const turn = shapeAngle(shape);
  if (shape.box) return { w: shape.box[2], h: shape.box[3], rotation: turn };
  if (shape.kind === "line") {
    const [a, b] = shapeVertices(shape);
    return { w: Math.hypot(b.x - a.x, b.y - a.y), rotation: turn };
  }
  const { w, h } = shapeBounds(shape);
  return { w, h, rotation: turn };
}

// The values of the selected items and whether width and height follow each
// other, as at their corner handles; `line`: the width is a line's length
// (arrows are lines too). Several items, or handwriting, are turned as a
// whole: that starts at 0.
export function inkSize(items: InkItem[]): { values: InkSize; keepRatio: boolean; min: number; line?: boolean } {
  const item = items.length === 1 ? items[0] : null;
  let values: InkSize,
    keepRatio = true;
  if (item?.type === "image") values = { w: item.w, h: item.h, rotation: item.rotation || 0 };
  else if (item?.type === "text") {
    const { w, h } = upright(item);
    values = { w, h, rotation: item.rotation || 0 };
  } else if (item?.type === "pen" && item.shape) {
    values = shapeSize(item.shape);
    keepRatio = item.shape.kind === "star" || item.shape.kind === "polygon";
  } else {
    const box = unionBox(items.map(itemBounds));
    values = { w: box?.w ?? 0, h: box?.h ?? 0, rotation: 0 };
    keepRatio = false;
  }
  return { values: { ...values, rotation: ((Math.round(values.rotation!) % 360) + 360) % 360 }, keepRatio, min: item?.type === "image" ? MIN_IMAGE_SIDE : 1, ...(item?.type === "pen" && item.shape?.kind === "line" ? { line: true } : {}) };
}

// One factor for both sides, from the longer one: the shorter one is
// rounded more roughly in the dialog.
function factor(now: { w: number; h: number }, to: InkSize) {
  const w = to.w === undefined ? null : to.w / (now.w || 1),
    h = to.h === undefined ? null : to.h / (now.h || 1);
  return (now.w >= now.h ? (w ?? h) : (h ?? w)) ?? 1;
}

function sizedImage(item: InkImage, to: InkSize): InkImage {
  const k = factor(item, to);
  let next = k === 1 ? item : resizeImage(item, "se", fromLocal(item, { x: item.w * (k - 0.5), y: item.h * (k - 0.5) }));
  if (item.rotation || to.rotation) {
    const c = imageCentre(item);
    next = { ...next, x: Math.round((c.x - next.w / 2) * 100) / 100, y: Math.round((c.y - next.h / 2) * 100) / 100 };
  }
  return to.rotation === undefined ? next : turnImage(next, to.rotation);
}

function sizedText(item: InkText, to: InkSize): InkItem {
  const c = middle(itemBounds(item));
  const k = factor(upright(item), to);
  const next = transformItem(item, scaling(k, k, item));
  const turned = to.rotation === undefined ? next : transformItem(next, rotation(rad(to.rotation - (item.rotation || 0)), next as InkText));
  if (!item.rotation && !to.rotation) return turned;
  // The text size has limits, so where the middle came to is measured.
  const at = middle(itemBounds(turned));
  return transformItem(turned, { a: 1, b: 0, c: 0, d: 1, e: c.x - at.x, f: c.y - at.y });
}

function sizedShape(shape: InkShape, to: InkSize): InkShape {
  const turn = shapeAngle(shape);
  let next = shape;
  if (to.w !== undefined || to.h !== undefined) {
    if (shape.box) {
      const [, , w, h] = shape.box;
      const k = shape.kind === "star" ? factor({ w, h }, to) : null;
      const right = k ? w * k : (to.w ?? w),
        bottom = k ? h * k : (to.h ?? h);
      next = dragHandle(shape, "c2", boxCorners(shape.box)[2], boxPoint(shape.box, right - w / 2, bottom - h / 2), { snap: false });
    } else if (shape.kind === "line") {
      const [a, b] = shapeVertices(shape);
      next = dragHandle(shape, "v1", b, { x: a.x + Math.cos(rad(turn)) * to.w!, y: a.y + Math.sin(rad(turn)) * to.w! }, { snap: false });
    } else {
      const c = shapeCentre(shape);
      next = dragHandle(shape, "scale", { x: c.x + 100, y: c.y }, { x: c.x + 100 * factor(shapeBounds(shape), to), y: c.y }, { snap: false });
    }
  }
  if (to.rotation !== undefined) next = rotateShape(next, to.rotation - turn);
  if (!turn && !to.rotation) return next;
  const from = shapeCentre(shape),
    at = shapeCentre(next);
  return shape.kind === "polygon" ? next : moveShape(next, from.x - at.x, from.y - at.y);
}

// The items with the selected ones at the size and rotation given; what is
// left out stays. The same list when nothing changes.
export function resizeInk(items: InkItem[], ids: ReadonlySet<string>, to: InkSize): InkItem[] {
  const chosen = items.filter((i) => ids.has(i.id));
  const only = chosen.length === 1 ? chosen[0] : null;
  let change: (item: InkItem) => InkItem;
  if (only?.type === "image") change = () => sizedImage(only, to);
  else if (only?.type === "text") change = () => sizedText(only, to);
  else if (only?.type === "pen" && only.shape) change = () => withShape(only, sizedShape(only.shape!, to), only.points[2] ?? 0.5);
  else {
    const box = unionBox(chosen.map(itemBounds));
    if (!box) return items;
    const scale = cornerScale(box, "se", { x: box.x + (to.w ?? box.w), y: box.y + (to.h ?? box.h) }, false);
    const m = to.rotation ? compose(scaling(scale.a, scale.d, middle(box)), rotation(rad(to.rotation), middle(box))) : scale;
    change = (item) => transformItem(item, m);
  }
  const changed = chosen.map(change);
  if (JSON.stringify(changed) === JSON.stringify(chosen)) return items;
  const byId = new Map(changed.map((item) => [item.id, item]));
  return items.map((item) => byId.get(item.id) ?? item);
}
