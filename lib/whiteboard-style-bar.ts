// Where the selection's style bar goes on the board (components/whiteboard/
// whiteboard.tsx), kept free of React so it can be tested. On a narrow board
// the bar wraps to two or three rows; placed as if it were one row, it lay
// on the connector or the text being edited.
//
// All values are in pixels relative to the board's top left corner.

export type ScreenRect = { left: number; top: number; right: number; bottom: number };

// Distance to the board's edges and to the selection.
const MARGIN = 8;
const GAP = 6;

// Above the selection if the bar fits there, else below its bottom edge.
// `avoid` is the selection with the handles around it. When neither fits,
// the bar goes to the board's top or bottom edge if it stays clear of the
// elements themselves there (`element`, #1958) – it may lie on handles –,
// else beside the selection (a tall element on a wide board). While a text
// is edited, its field (`focus`) is what has to stay visible, so it is tried
// on its own before giving up. When nothing fits (an element as large as the
// board), the edge with more room.
// Above and below, the bar starts at the selection's left edge and never
// runs past the board's right edge.
export function placeStyleBar(
  bar: { w: number; h: number },
  // `free`: where a panel docked on the right starts (nothing goes beside
  // the selection under it).
  board: { w: number; h: number; free?: number },
  avoid: ScreenRect,
  focus?: ScreenRect | null,
  element: ScreenRect = avoid,
): { left: number; top: number } {
  const bottomEdge = board.h - MARGIN - bar.h;
  const above = (r: ScreenRect) => r.top - GAP - bar.h;
  const below = (r: ScreenRect) => r.bottom + GAP;
  const moreAbove = (r: ScreenRect) => r.top >= board.h - r.bottom;
  const fit = (r: ScreenRect) => (above(r) >= MARGIN ? above(r) : below(r) <= bottomEdge ? below(r) : null);
  const atEdge = (r: ScreenRect) => {
    const top = MARGIN + bar.h <= r.top ? MARGIN : null,
      bottom = bottomEdge >= Math.max(MARGIN, r.bottom) ? bottomEdge : null;
    return moreAbove(r) ? (top ?? bottom) : (bottom ?? top);
  };
  const beside = (r: ScreenRect) =>
    r.right + GAP + bar.w <= (board.free ?? board.w) - MARGIN
      ? r.right + GAP
      : r.left - GAP - bar.w >= MARGIN
        ? r.left - GAP - bar.w
        : null;
  let left = avoid.left;
  let top = fit(avoid) ?? atEdge(element);
  if (top === null) {
    const side = beside(avoid) ?? beside(element);
    if (side !== null) {
      left = side;
      top = element.top;
    } else {
      const r = focus ?? element;
      top = (focus ? fit(focus) : null) ?? (moreAbove(r) ? above(r) : below(r));
    }
  }
  // On the board, its top left corner first (a selection out of view, or no room).
  return {
    left: Math.round(Math.max(MARGIN, Math.min(left, board.w - MARGIN - bar.w))),
    top: Math.round(Math.max(MARGIN, Math.min(top, bottomEdge))),
  };
}

// The compact layout (phones, small windows) keeps the bar in one row below
// the corner buttons, centred. Where it would lie on the selected elements
// there, it goes below them (#1958) – null: it stays, also when there is no
// room below. `board.h` ends at the tools along the bottom.
export function placeDockBar(
  bar: { w: number; h: number; top: number },
  board: { w: number; h: number },
  avoid: ScreenRect,
  element: ScreenRect,
): number | null {
  const left = (board.w - bar.w) / 2;
  const covers =
    element.top < bar.top + bar.h && element.bottom > bar.top && element.left < left + bar.w && element.right > left;
  if (!covers) return null;
  for (const r of [avoid, element]) {
    const top = Math.max(bar.top, r.bottom + GAP);
    if (top + bar.h <= board.h - MARGIN) return Math.round(top);
  }
  return null;
}

// The box around elements as they are drawn, turned ones included (in the
// board's own coordinates). `box` (the selection's outline, which does not
// turn) is part of it.
type Box = { x: number; y: number; w: number; h: number };
export function turnedBounds(box: Box, items: readonly (Box & { rotation?: number })[]): Box {
  let x0 = box.x,
    y0 = box.y,
    x1 = box.x + box.w,
    y1 = box.y + box.h;
  for (const i of items) {
    if (!i.rotation) continue;
    const a = (i.rotation * Math.PI) / 180,
      cos = Math.abs(Math.cos(a)),
      sin = Math.abs(Math.sin(a));
    const w = i.w * cos + i.h * sin,
      h = i.w * sin + i.h * cos,
      cx = i.x + i.w / 2,
      cy = i.y + i.h / 2;
    x0 = Math.min(x0, cx - w / 2);
    y0 = Math.min(y0, cy - h / 2);
    x1 = Math.max(x1, cx + w / 2);
    y1 = Math.max(y1, cy + h / 2);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
