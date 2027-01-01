// The pen's running stroke on a whiteboard. Writing it into the document
// with every move would store the whole stroke again each time, and the undo
// manager keeps every replaced value: long or offline drawings grew past what
// the server takes. So the stroke is kept here while it is drawn and written
// once, when the pen is lifted, as one undo step. What is drawn for longer is
// saved in between (for others, and for when the browser is ended), as an
// element of its own outside the undo steps: its replaced values are dropped,
// and the finished stroke takes its place.
import * as Y from "yjs";
import type { Point, WhiteboardItem } from "./whiteboard-model";
import { pushPressure, type PressureTrack } from "./stylus";

export const STROKE_ORIGIN = "pen-stroke";
export type StrokeLook = Partial<WhiteboardItem>;
type Running = PressureTrack & { id: string; look: StrokeLook; points: Point[]; pen: boolean; z: number; saved: number };

// The stroke's box, and its points relative to it (0–1).
export function strokeShape(points: readonly Point[]): Pick<WhiteboardItem, "x" | "y" | "w" | "h"> & { points: number[] } {
  let x = Infinity,
    y = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const p of points) {
    x = Math.min(x, p.x);
    y = Math.min(y, p.y);
    right = Math.max(right, p.x);
    bottom = Math.max(bottom, p.y);
  }
  const w = Math.max(1, right - x),
    h = Math.max(1, bottom - y);
  const part = (n: number) => Math.round(n * 1000) / 1000;
  return { x, y, w, h, points: points.flatMap((p) => [part((p.x - x) / w), part((p.y - y) / h)]) };
}
// How long a stroke goes on before it is saved again: every second, a very
// long one (each time the whole of it travels) every two: a browser that
// crashes loses no more than that of it.
export const strokePause = (points: number) => Math.min(2000, Math.max(1000, points));

export function penStroke({ doc, items, undo, origin }: { doc: Y.Doc; items: Y.Map<Y.Map<unknown>>; undo: Pick<Y.UndoManager, "stopCapturing">; origin: unknown }) {
  let running: Running | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const write = (stroke: Running, id: string) => {
    let item = items.get(id);
    if (!item) {
      // Begins where the pen touched down: private mode (lib/whiteboard-private-mode.ts)
      // decides by that place whose stroke it is.
      const [start] = stroke.points;
      item = new Y.Map<unknown>();
      for (const [key, value] of Object.entries({ type: "pen", x: start.x, y: start.y, w: 1, h: 1, ...stroke.look, z: stroke.z }))
        if (value !== undefined) item.set(key, value);
      items.set(id, item);
    }
    for (const [key, value] of Object.entries({ ...strokeShape(stroke.points), ...(stroke.pen ? { pressures: [...stroke.pressures] } : {}) }))
      if (typeof value !== "number" || item.get(key) !== value) item.set(key, value);
  };
  // Saves the stroke as far as it is drawn.
  const save = () => {
    clearTimeout(timer);
    timer = undefined;
    const stroke = running;
    if (!stroke || stroke.saved === stroke.points.length) return;
    stroke.saved = stroke.points.length;
    doc.transact(() => write(stroke, stroke.id), STROKE_ORIGIN);
  };
  const add = (point: Point, pressure: number) => {
    if (!running) return;
    running.points.push(point);
    if (running.pen) pushPressure(running, pressure);
    timer ??= setTimeout(save, strokePause(running.points.length));
  };
  // The pen is lifted (or taken away): the stroke as it is, or what it was
  // recognised as (`instead`, which writes that itself).
  const finish = (instead?: () => void) => {
    const stroke = running;
    if (!stroke) return;
    clearTimeout(timer);
    timer = undefined;
    running = null;
    undo.stopCapturing();
    if (instead) instead();
    else doc.transact(() => write(stroke, crypto.randomUUID()), origin);
    if (items.has(stroke.id)) doc.transact(() => items.delete(stroke.id), STROKE_ORIGIN);
  };
  const start = (point: Point, look: StrokeLook, pressure: number | null) => {
    finish();
    let z = 0;
    items.forEach((item) => (z = Math.max(z, item instanceof Y.Map ? Number(item.get("z")) || 0 : 0)));
    running = { id: crypto.randomUUID(), look, points: [], pressures: [], measured: false, pen: pressure !== null, z: z + 1, saved: 0 };
    add(point, pressure ?? 0);
  };
  return {
    start,
    add,
    save,
    finish,
    get running() {
      return running && { id: running.id, look: running.look, points: running.points as readonly Point[] };
    },
    // The running stroke to draw it: its points as they are on the board.
    draft: (): WhiteboardItem | null =>
      running && {
        ...running.look,
        id: running.id,
        type: "pen",
        z: running.z,
        x: 0,
        y: 0,
        w: 1,
        h: 1,
        points: running.points.flatMap((p) => [p.x, p.y]),
        ...(running.pen ? { pressures: [...running.pressures] } : {}),
      },
  };
}
export type PenStroke = ReturnType<typeof penStroke>;
