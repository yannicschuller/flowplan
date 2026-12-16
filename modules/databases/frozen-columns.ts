import type { View } from "@/modules/shared/types";

// "Spalte fixieren" (#1172): the columns of a table view that stay at the
// left while it scrolls sideways. view.frozenFields lists them; unset, the
// first visible column (normally the title) is frozen, as it always was, and
// an empty list freezes none. Frozen columns are shown first, in the view's
// column order, and their cells stay editable like every other cell. Phones
// keep only the first of them in place (app/globals.css): two or more pinned
// columns would leave no room for the rest of the table.

/** The ids of the frozen columns among the visible ones, in their order. */
export function frozenIds(view: Pick<View, "frozenFields">, visible: string[]): string[] {
  if (!view.frozenFields) return visible.slice(0, 1);
  const frozen = new Set(view.frozenFields);
  return visible.filter((id) => frozen.has(id));
}

/** The visible columns with the frozen ones first, each part in its order. */
export function frozenFirst<T extends { id: string }>(visible: T[], frozen: string[]): T[] {
  if (!frozen.length) return visible;
  const set = new Set(frozen);
  return [...visible.filter((f) => set.has(f.id)), ...visible.filter((f) => !set.has(f.id))];
}

/**
 * Freezes or unfreezes one column: a frozen column moves to the end of the
 * frozen block, an unfrozen one to the start of the others, so the table
 * shows exactly the order it stores (hidden columns keep their places in
 * fieldOrder). Frozen columns hidden in the view stay in the list.
 */
export function toggleFrozen(
  view: Pick<View, "frozenFields">,
  id: string,
  visible: string[],
  order: string[],
): Required<Pick<View, "frozenFields" | "fieldOrder">> {
  const stored = view.frozenFields ?? visible.slice(0, 1);
  const before = frozenIds(view, visible);
  const freeze = !before.includes(id);
  const frozenFields = freeze ? [...stored.filter((x) => x !== id), id] : stored.filter((x) => x !== id);
  const rest = visible.filter((x) => !before.includes(x) && x !== id);
  const shown = freeze ? [...before, id, ...rest] : [...before.filter((x) => x !== id), id, ...rest];
  // The visible slots of the stored order, filled in the new order.
  const isShown = new Set(visible);
  const all = [...order, ...visible.filter((x) => !order.includes(x))];
  let next = 0;
  const fieldOrder = all.map((x) => (isShown.has(x) ? shown[next++] : x));
  return { frozenFields, fieldOrder };
}
