// The pinned (frozen) columns of a database table (modules/screens/ui/database-view.tsx).
// The first of them – the title column unless the view freezes others,
// modules/databases/frozen-columns.ts (#1172) – takes at most --pinned-column-max on phones
// (about 40 % of the table's width, app/globals.css) and is cut short with an
// ellipsis: wider, it covered the whole table, and a swipe sideways scrolled
// the other columns underneath it where nobody could see them (#98). Elsewhere
// the variable is not set and the column keeps its own width.

export const SELECTION_COLUMN = "var(--selection-column, 76px)";
// The add-property column at the end of an editable table: "+" alone, or
// "+" and "…" (the visible properties) where the view has its toolbar.
const ADD_COLUMN = 42;
export const ADD_COLUMN_WITH_MORE = 66;

/** The CSS width of the pinned column whose own width is `width` px. */
export function pinnedColumnWidth(width: number): string {
  const own = `${Math.max(0, Math.round(width))}px`;
  return `min(${own}, var(--pinned-column-max, ${own}))`;
}

/**
 * The CSS width of the whole table: the first column (capped on phones
 * while it is pinned), the other columns and, when the table is editable,
 * the selection column in front and the add-property column at the end.
 */
export function tableWidth(widths: number[], editable: boolean, pinned = true, addColumn = ADD_COLUMN): string {
  const [first, ...rest] = pinned ? widths : [undefined, ...widths];
  const fixed =
    rest.reduce<number>((sum, width) => sum + (width ?? 0), 0) + (editable ? addColumn : 0);
  const parts = [`${fixed}px`];
  if (editable) parts.push(SELECTION_COLUMN);
  if (first !== undefined) parts.push(pinnedColumnWidth(first));
  return `calc(${parts.join(" + ")})`;
}

/** Where the pinned column sticks: after the selection column, if any. */
// Phones set --pinned-column-left to 0: the selection column scrolls away
// there and leaves the room to the content.
const SELECTION_LEFT = `var(--pinned-column-left, ${SELECTION_COLUMN})`;
export function pinnedColumnLeft(editable: boolean): string | number {
  return editable ? SELECTION_LEFT : 0;
}

/**
 * Where each of several pinned columns sticks (#1172), given their widths in
 * order: the first next to the selection column, every further one right of
 * the ones before it (the first as wide as it is shown, capped on phones).
 */
export function pinnedColumnLefts(widths: number[], editable: boolean): (string | number)[] {
  const start = pinnedColumnLeft(editable);
  return widths.map((_, index) => {
    if (index === 0) return start;
    const parts = editable ? [SELECTION_LEFT] : [];
    parts.push(pinnedColumnWidth(widths[0]));
    const rest = widths.slice(1, index).reduce((sum, width) => sum + Math.max(0, Math.round(width)), 0);
    if (rest) parts.push(`${rest}px`);
    return `calc(${parts.join(" + ")})`;
  });
}

/** An offset of pinnedColumnLefts as a CSS length (for --sticky-left). */
const isPixels = (left: string | number): left is number => typeof left === "number";
export function stickyLeft(left: string | number): string {
  return isPixels(left) ? `${left}px` : left;
}
