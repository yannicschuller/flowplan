import type { View } from "./types";

// "Zellen umbrechen" (#638) per column (#2136): view.wrapCells is the
// table's setting, view.wrapFields the columns that differ from it, set in
// the menu of a column's header. Setting a column back to the table's
// setting removes its entry, so it follows the table again.
type Wrapping = Pick<View, "wrapCells" | "wrapFields">;

/** Do the cells of this column show their whole content? */
export function wrapsColumn(view: Wrapping, id: string): boolean {
  const own = view.wrapFields && Object.hasOwn(view.wrapFields, id) ? view.wrapFields[id] : undefined;
  return own ?? !!view.wrapCells;
}

/** The view's wrapFields with one column set (undefined: none differs). */
export function withWrap(view: Wrapping, id: string, wrap: boolean): View["wrapFields"] {
  const next = { ...view.wrapFields };
  if (wrap === !!view.wrapCells) delete next[id];
  else next[id] = wrap;
  return Object.keys(next).length ? next : undefined;
}
