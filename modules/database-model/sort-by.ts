// How a sort by a select or multi-select property orders (#1105): by the
// options' order ("options", modules/database-model/option-order.ts) or by their names
// ("name", alphabetical as before). A sort without `by` follows the
// options; sorts from before the change were given `by: "name"` once (data
// step sort-by-name-204, modules/api/data-steps.ts), so existing views keep their
// order until someone switches it in the sort menu. Client-safe.
import type { View } from "@/modules/shared/types";

export type SortBy = "options" | "name";
type Sort = View["sorts"][number];

// Properties whose sorts offer the choice (a status is a select).
export const hasSortByChoice = (field: { type: string } | undefined): boolean =>
  !!field && (field.type === "select" || field.type === "multiselect");

export const sortByOf = (sort: Pick<Sort, "by">): SortBy => (sort.by === "name" ? "name" : "options");

// The sorts of views from before #1105 with `by: "name"` on every sort by a
// select or multi-select that has no `by` yet; null when nothing changes.
export function keepNameOrder<V extends { sorts?: { field: string; by?: string }[] }>(views: V[], fields: { id: string; type: string }[]): V[] | null {
  const choice = new Set(fields.filter(hasSortByChoice).map((f) => f.id));
  let changed = false;
  const next = views.map((v) => {
    if (!Array.isArray(v?.sorts) || !v.sorts.some((s) => s && choice.has(s.field) && s.by === undefined)) return v;
    changed = true;
    return { ...v, sorts: v.sorts.map((s) => (s && choice.has(s.field) && s.by === undefined ? { ...s, by: "name" as const } : s)) };
  });
  return changed ? next : null;
}
