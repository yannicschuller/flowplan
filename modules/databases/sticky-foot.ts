// The footer of a database table and its sideways scrollbar stay at the
// bottom of what scrolls the table vertically (#1099, modules/databases/ui/
// sticky-table-foot.ts). Like the header (modules/databases/sticky-head.ts) the footer
// cannot use `position: sticky` – the table's own sideways scroller would be
// the box it sticks in – so its cells are moved up with a translate: by as
// much as the table's box (whose last line is the sideways scrollbar) reaches
// below the visible bottom, never above the header row. When the table ends
// in view nothing moves, and the footer sits after the last row as before.

/**
 * The line the footer sticks to (viewport px): the scroller's visible bottom
 * (without its own horizontal scrollbar), and never below the viewport (a
 * scroller taller than the window, or the window itself).
 */
export function bottomLine(scrollerBottom: number | null, viewportHeight: number): number {
  return scrollerBottom === null ? viewportHeight : Math.min(scrollerBottom, viewportHeight);
}

/**
 * How far (px, 0 or less) the footer is moved up: as far as the table's box
 * reaches below `line`, but the footer's top never above `headBottom` (the
 * header row's bottom on screen, also while it is stuck) – so a table whose
 * top is still far down, or a very short pane, keeps the footer below its
 * header and `minBody` of rows. `room` is extra space kept free under the
 * footer (the stuck scrollbar where it is taller than the table's own).
 */
export function stickyFootOffset(input: {
  /** The bottom of the box the table scrolls sideways in (viewport px). */
  boxBottom: number;
  /** The footer's top, without the offset itself (viewport px). */
  footTop: number;
  /** The bottom of the header row (viewport px). */
  headBottom: number;
  /** The line to stick to, see bottomLine. */
  line: number;
  /** Extra room kept free below the footer while it is stuck. */
  room?: number;
  /** Rows kept visible between header and footer (px): a table that just
   *  comes into view shows a few rows before its footer rises to the line. */
  minBody?: number;
}): number {
  const { boxBottom, footTop, headBottom, line, room = 0, minBody = 0 } = input;
  const lift = line - boxBottom - Math.max(0, room);
  if (!(lift < 0)) return 0;
  const most = headBottom + Math.max(0, minBody) - footTop;
  if (!(most < 0)) return 0;
  return Math.max(lift, most);
}

/**
 * Whether the stand-in scrollbar shows: the table is wider than its box
 * (more than a pixel of rounding) and its footer is stuck – the table's own
 * scrollbar is then below the visible bottom.
 */
export function showStuckScrollbar(input: { scrollWidth: number; clientWidth: number; offset: number }): boolean {
  return input.offset < 0 && input.scrollWidth - input.clientWidth > 1;
}
