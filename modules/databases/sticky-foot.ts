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

/** A lift that the browser itself applies while the pane scrolls (#1180). */
export type StickyRange = {
  /** Scroll offset (px) up to which the lift is `lift` (the most). */
  start: number;
  /** Scroll offset (px) from which nothing is lifted. */
  end: number;
  /** The most it is lifted (px, positive). */
  lift: number;
};

/**
 * The footer's lift as a function of the pane's scroll offset S, for a
 * scroll-driven animation (#1180): `-lift` up to `start`, then rising one
 * pixel per pixel scrolled, 0 from `end` on – exactly stickyFootOffset() at
 * every S while the layout stays as measured. Moved by script once per
 * frame, the footer lagged behind the pane, which the browser scrolls on
 * its own: in a large table it rode up into the rows with rows below it.
 * As an animation on the pane's scroll timeline the browser moves it in the
 * same frame as the rows; the script only measures again when the layout
 * changes. All positions are measured at the scroll offset `scrollTop`:
 *   - `rowBottom`: the bottom of the header row's own box (it never moves),
 *   - `headBottom`: the header row's bottom on screen (moved while stuck).
 * Null when the footer never moves up (it is too close to the header).
 */
export function stickyFootRange(input: {
  scrollTop: number;
  boxBottom: number;
  footTop: number;
  rowBottom: number;
  headBottom: number;
  line: number;
  room?: number;
  minBody?: number;
}): StickyRange | null {
  const { scrollTop, boxBottom, footTop, rowBottom, headBottom, line, room = 0, minBody = 0 } = input;
  // The most the footer moves up while the header scrolls with the table:
  // until its top meets the rows kept below the header.
  const lift = Math.round(footTop - rowBottom - Math.max(0, minBody));
  if (!(lift > 0)) return null;
  // Where the box's bottom (plus room) meets the line.
  const reach = scrollTop + boxBottom + Math.max(0, room) - line;
  // A stuck header (on screen below its box) stops the footer earlier in a
  // very short pane: its top never above the stuck header and minBody.
  const stuck = headBottom > rowBottom + 0.5 ? scrollTop + footTop - headBottom - Math.max(0, minBody) : Infinity;
  const raw = Math.min(reach, stuck);
  if (!Number.isFinite(raw)) return null;
  // While it is stuck the footer's top on screen is footTop + scrollTop - end:
  // on a whole pixel (a fractional one leaves a hairline between its rows).
  const end = scrollTop + footTop - Math.round(scrollTop + footTop - raw);
  return { start: end - lift, end, lift };
}

/** The lift at scroll offset `scrollTop` (0 or less), see stickyFootRange. */
export function liftAt(range: StickyRange | null, scrollTop: number): number {
  if (!range) return 0;
  return Math.min(0, Math.max(-range.lift, scrollTop - range.end));
}

/**
 * The stand-in scrollbar's range: it sits `room` below the footer's bottom,
 * but never below the line (min(0, lift + room)). Null when it never moves.
 */
export function stuckBarRange(range: StickyRange | null, room: number): StickyRange | null {
  const r = Math.max(0, room);
  if (!range || !(range.lift - r > 0)) return null;
  return { start: range.start, end: range.end - r, lift: range.lift - r };
}
