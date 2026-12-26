import { COLUMN_MAX, COLUMN_MIN } from "./column-widths";
import type { View } from "./types";

// The menu of a table column's header (#796, components/column-header-menu.tsx):
// right click, a long press or Shift+F10 / the context menu key on it.

// What the menu offers – exactly what the other controls allow: "Edit
// property" whoever may click the header (not in a linked or embedded
// database, whose properties are edited in the source), sorting, hiding
// and widths whoever may change the view; the title is never hidden.
// Freezing a column (#1172) changes the view too.
export function headerMenuOptions(options: { fieldChanges: boolean; viewEditable: boolean; canHide: boolean }) {
  const { fieldChanges, viewEditable, canHide } = options;
  return { edit: fieldChanges, sort: viewEditable, filter: viewEditable, hide: viewEditable && canHide, fit: viewEditable, freeze: viewEditable };
}

// "Sort ascending / descending": the column becomes the first rule, the
// others stay after it (as in the toolbar's sorting, at most 20). A select
// sorted alphabetically before stays so (#1105).
export function sortByColumn(sorts: View["sorts"], field: string, direction: "asc" | "desc"): View["sorts"] {
  const by = sorts.find((s) => s.field === field)?.by;
  return [{ field, direction, ...(by ? { by } : {}) }, ...sorts.filter((s) => s.field !== field)].slice(0, 20);
}

// Room right of the widest content: the cell's padding (12 px) and some
// air; the title's "open" mark (14 px and its gap) appears on hover.
const FIT_PADDING = 20;
const OPEN_MARK = 20;

// A column as wide as its widest content (measured from the cell's left
// edge, its padding and indent included), between COLUMN_MIN and COLUMN_MAX.
export function fitColumnWidth(extent: number, title = false) {
  if (!Number.isFinite(extent) || extent <= 0) return COLUMN_MIN;
  return Math.max(COLUMN_MIN, Math.min(COLUMN_MAX, Math.ceil(extent) + FIT_PADDING + (title ? OPEN_MARK : 0)));
}
