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

// Which separators of the bar part nothing: one at the start or the end of a
// line of the wrapped bar, and one beside another. `parts`: what the bar
// shows, in order, by its place.
export function idleSeparators<P extends { separator: boolean; top: number; bottom: number }>(parts: readonly P[]): Set<P> {
  const idle = new Set<P>();
  parts.forEach((part, i) => {
    if (!part.separator) return;
    const before = parts[i - 1],
      after = parts.slice(i + 1).find((p) => !p.separator);
    const beside = (p?: P) => !!p && !p.separator && p.top < part.bottom && p.bottom > part.top;
    if (!beside(before) || !beside(after)) idle.add(part);
  });
  return idle;
}
