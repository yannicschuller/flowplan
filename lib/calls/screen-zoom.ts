// The zoom of a shared screen in a call, pure (tests/calls-view.test.ts):
// how much larger the picture is and how far it is moved from its middle,
// in pixels of its box. Two fingers, the tile's buttons, dragging and the
// arrow keys all go through these (components/calls/call-stage.tsx).
export type ScreenZoom = { scale: number; x: number; y: number };
type Box = { width: number; height: number };
export const NO_ZOOM: ScreenZoom = { scale: 1, x: 0, y: 0 };
export const MAX_ZOOM = 4;
const STEP = 1.5;
// How far an arrow key moves the picture.
const PAN_KEY = 60;

// Within the box: the picture never leaves an empty edge.
export function clampZoom({ scale, x, y }: ScreenZoom, box: Box): ScreenZoom {
  const maxX = (box.width * (scale - 1)) / 2,
    maxY = (box.height * (scale - 1)) / 2;
  return { scale, x: Math.max(-maxX, Math.min(maxX, x)), y: Math.max(-maxY, Math.min(maxY, y)) };
}
// A step larger (1) or smaller (-1); what is in the middle stays there.
export function stepZoom(zoom: ScreenZoom, direction: 1 | -1, box: Box): ScreenZoom {
  const scale = Math.max(1, Math.min(MAX_ZOOM, direction > 0 ? zoom.scale * STEP : zoom.scale / STEP));
  return clampZoom({ scale, x: (zoom.x * scale) / zoom.scale, y: (zoom.y * scale) / zoom.scale }, box);
}
// An arrow key shows more of its side; null: no arrow key, or nothing to move.
export function arrowZoom(zoom: ScreenZoom, key: string, box: Box): ScreenZoom | null {
  const by = { ArrowLeft: [PAN_KEY, 0], ArrowRight: [-PAN_KEY, 0], ArrowUp: [0, PAN_KEY], ArrowDown: [0, -PAN_KEY] }[key];
  return by && zoom.scale > 1 ? clampZoom({ ...zoom, x: zoom.x + by[0], y: zoom.y + by[1] }, box) : null;
}
