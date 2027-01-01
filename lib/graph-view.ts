// The view of the page graph (components/page-graph.tsx): zooming around a
// point, for the wheel, the keys and two fingers, and the dot an arrow key
// moves to. Pure arithmetic, so it can be tested without a browser.
import { nextMenuIndex } from "./menu-keys";

export type GraphView = { x: number; y: number; k: number };
type Point = { x: number; y: number };
// Small enough for the largest graph to fit on a phone.
export const MIN_ZOOM = 0.05;
const MAX_ZOOM = 4;

// What lies under `from` is afterwards under `to`: the same point for the
// wheel, the middle between two fingers before and after they moved.
export function zoomGraph(view: GraphView, factor: number, from: Point, to: Point = from): GraphView {
  const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, view.k * factor));
  const f = k / view.k;
  return { k, x: to.x - (from.x - view.x) * f, y: to.y - (from.y - view.y) * f };
}

// The dots in rows from top to bottom, each from left to right. A row is
// about as high as two linked dots lie apart (layoutGraph).
const ROW = 60;
export function graphRows(positions: ReadonlyMap<string, Point>): string[][] {
  const rows = new Map<number, [string, Point][]>();
  for (const entry of positions) {
    const row = Math.round(entry[1].y / ROW);
    const list = rows.get(row);
    if (list) list.push(entry);
    else rows.set(row, [entry]);
  }
  return [...rows].sort(([a], [b]) => a - b).map(([, list]) => list.sort(([, a], [, b]) => a.x - b.x).map(([id]) => id));
}

// Left and Right go through every dot, on into the next row, so each can be
// reached; Up and Down to the nearest one of the next row; Home and End to
// the first and last. null for any other key.
export function nextDot(key: string, id: string, rows: string[][], positions: ReadonlyMap<string, Point>): string | null {
  if (key === "ArrowUp" || key === "ArrowDown") {
    const at = positions.get(id);
    const row = rows[rows.findIndex((r) => r.includes(id)) + (key === "ArrowUp" ? -1 : 1)];
    if (!at || !row) return id;
    const off = (other: string) => Math.abs(positions.get(other)!.x - at.x);
    return row.reduce((best, other) => (off(other) < off(best) ? other : best));
  }
  const all = rows.flat();
  const next = nextMenuIndex(key, all.indexOf(id), all.length, "horizontal");
  return next === null ? null : all[next];
}
