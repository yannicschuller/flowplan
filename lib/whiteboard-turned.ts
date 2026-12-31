// The selection of turned elements (#1988): the frame, its handles and what
// they do follow the element's rotation, which turns it around its middle.
import { contentBounds } from "./whiteboard-geometry";
import type { WhiteboardItem } from "./whiteboard-model";

type Point = { x: number; y: number };
type Box = Point & { w: number; h: number };

function turn(p: Point, degrees: number): Point {
  const a = (degrees * Math.PI) / 180,
    cos = Math.cos(a),
    sin = Math.sin(a);
  return { x: p.x * cos - p.y * sin, y: p.x * sin + p.y * cos };
}

/** How far an element is drawn turned; lines never are. */
export const rotationOf = (item: Pick<WhiteboardItem, "type" | "rotation">) => (item.type === "connector" ? 0 : item.rotation || 0);

/** The upright box around `box` turned around `center`. */
export function turnedBox(box: Box, degrees: number, center: Point = { x: box.x + box.w / 2, y: box.y + box.h / 2 }): Box {
  if (!degrees) return box;
  const corners = [
    [box.x, box.y],
    [box.x + box.w, box.y],
    [box.x, box.y + box.h],
    [box.x + box.w, box.y + box.h],
  ].map(([x, y]) => turn({ x: x - center.x, y: y - center.y }, degrees));
  const xs = corners.map((c) => c.x),
    ys = corners.map((c) => c.y);
  const x = Math.min(...xs),
    y = Math.min(...ys);
  return { x: center.x + x, y: center.y + y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/** The box around elements as they are drawn, turned ones included. */
export function drawnBounds(items: WhiteboardItem[], map: Map<string, WhiteboardItem>): Box | null {
  let all: Box | null = null;
  for (const item of items) {
    const own = contentBounds([item], map);
    if (!own) continue;
    const box = turnedBox(own, rotationOf(item), { x: item.x + item.w / 2, y: item.y + item.h / 2 });
    if (!all) all = box;
    else {
      const x = Math.min(all.x, box.x),
        y = Math.min(all.y, box.y);
      all = { x, y, w: Math.max(all.x + all.w, box.x + box.w) - x, h: Math.max(all.y + all.h, box.y + box.h) - y };
    }
  }
  return all;
}

const AROUND = ["n", "ne", "e", "se", "s", "sw", "w", "nw"];
/** Where a handle of a turned element is on the screen, to the nearest
 *  eighth: which way its resize cursor points. */
export function turnedHandle(handle: string, degrees: number): string {
  const at = AROUND.indexOf(handle);
  return at < 0 ? handle : AROUND[(((at + Math.round(degrees / 45)) % 8) + 8) % 8];
}

const SIDES = ["top", "right", "bottom", "left"] as const;
/** The same for the four sides: the way an arrow handle really points. */
export function turnedSide(side: (typeof SIDES)[number], degrees: number): (typeof SIDES)[number] {
  return SIDES[(((SIDES.indexOf(side) + Math.round(degrees / 90)) % 4) + 4) % 4];
}

/** A movement on the board as the turned element sees it. */
export const alongElement = (delta: Point, degrees: number): Point => (degrees ? turn(delta, -degrees) : delta);

/** A turned element turns around its middle, which moves while it is
 *  resized: moved back, so that the edge or corner opposite the dragged
 *  handle stays where it is on the board. */
export function keepOpposite(origin: Box, box: Box, degrees: number): Box {
  if (!degrees) return box;
  const move = { x: box.x + box.w / 2 - origin.x - origin.w / 2, y: box.y + box.h / 2 - origin.y - origin.h / 2 };
  const turned = turn(move, degrees);
  return { ...box, x: Math.round(box.x + turned.x - move.x), y: Math.round(box.y + turned.y - move.y) };
}
