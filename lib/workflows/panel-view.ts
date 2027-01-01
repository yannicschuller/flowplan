// How the canvas of a workflow gives way to its side panel (#2063): only when
// the panel covers the opened step or the one after it, and then just as far
// as both need. The panel lies at the right, beside the canvas or over it
// (tablets); its place is measured from the canvas' left edge.
export type Box = { x: number; y: number; width: number; height: number };
export type View = { x: number; y: number; zoom: number };

// Kept free between a step and the edge it would have been hidden by.
const GAP = 16;
// Both do not fit beside the panel: the canvas shrinks for them by a fifth at
// most, the names stay readable.
const SMALLEST = 0.8;

function along(step: [number, number], next: [number, number], room: number) {
  const start = Math.min(step[0], next[0]),
    end = Math.max(step[1], next[1]);
  if (start >= 0 && end <= room) return 0;
  const gap = (size: number) => Math.max(0, Math.min(GAP, (room - size) / 2));
  if (end - start <= room) return start < 0 ? gap(end - start) - start : room - gap(end - start) - end;
  // No room for both: the opened step stays whole, the next one shows as far as it can.
  const own = gap(step[1] - step[0]);
  return next[1] > step[1] ? own - step[0] : room - own - step[1];
}

export function viewBesidePanel(view: View, canvas: { width: number; height: number }, panel: { left: number; width: number }, step: Box, next: Box | null): View {
  const other = next || step;
  const spans = (v: View) =>
    [step, other].map((b) => ({ x: [v.x + b.x * v.zoom, v.x + (b.x + b.width) * v.zoom] as [number, number], y: [v.y + b.y * v.zoom, v.y + (b.y + b.height) * v.zoom] as [number, number] }));
  const hidden = spans(view).some(({ x, y }) => x[0] < panel.left + panel.width && x[1] > panel.left && y[0] < canvas.height && y[1] > 0);
  if (!hidden) return view;
  const room = { x: Math.min(canvas.width, panel.left), y: canvas.height };
  const width = (Math.max(step.x + step.width, other.x + other.width) - Math.min(step.x, other.x)) * view.zoom,
    height = (Math.max(step.y + step.height, other.y + other.height) - Math.min(step.y, other.y)) * view.zoom;
  const scale = width <= room.x && height <= room.y ? 1 : Math.min(1, (room.x - 2 * GAP) / width, (room.y - 2 * GAP) / height);
  const k = scale >= SMALLEST ? scale : 1;
  // Smaller around the opened step, so it stays at its height.
  const scaled = { x: view.x + (step.x + step.width / 2) * view.zoom * (1 - k), y: view.y + (step.y + step.height / 2) * view.zoom * (1 - k), zoom: view.zoom * k };
  const [a, b] = spans(scaled);
  return { ...scaled, x: scaled.x + along(a.x, b.x, room.x), y: scaled.y + along(a.y, b.y, room.y) };
}
