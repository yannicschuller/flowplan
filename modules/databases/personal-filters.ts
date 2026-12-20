import { z } from "zod";
import { effectiveFilterGroup, filterGroupSchema, filterSchema, filterCount, valuelessOperators } from "@/modules/database-model/database-filters";
import type { FilterGroup, FilterNode, View } from "@/modules/shared/types";

// Personal filters (#1347): where a person may not change a view – in
// reading mode, or with read-only rights – they can narrow it for
// themselves. The filters saved with the view stay its baseline; the
// personal ones are added on top (AND), stored per person and view in
// their account (modules/databases/personal-filters-server.ts) and seen by nobody else.
//
// One group joined with AND: each condition at its top is one badge below
// the view tabs, each nested group one "advanced filter" badge.
export const MAX_PERSONAL_FILTERS = 20;

const condition = filterSchema.safeExtend({ kind: z.literal("condition") });
export const personalFiltersSchema = z.object({
  kind: z.literal("group"),
  join: z.literal("and"),
  rules: z.array(z.union([condition, filterGroupSchema])).max(MAX_PERSONAL_FILTERS),
});

export const EMPTY_PERSONAL: FilterGroup = Object.freeze({ kind: "group", join: "and", rules: [] }) as FilterGroup;

// Whether any personal filter is set.
export function hasPersonalFilters(group: FilterGroup | null | undefined): group is FilterGroup {
  return !!group && group.rules.some((rule) => filterCount(rule) > 0);
}

// The view as the person sees it: its own filters and theirs.
export function withPersonalFilters<V extends Pick<View, "filters" | "filterGroup">>(view: V, personal: FilterGroup | null | undefined): V {
  if (!hasPersonalFilters(personal)) return view;
  const saved = effectiveFilterGroup(view);
  return {
    ...view,
    filters: [],
    filterGroup: { kind: "group", join: "and", rules: saved.rules.length ? [saved, ...personal.rules] : personal.rules },
  };
}

// A personal filter's rule replaced (null: removed).
export function replacePersonalRule(group: FilterGroup, index: number, rule: FilterNode | null): FilterGroup {
  return {
    kind: "group",
    join: "and",
    rules: rule === null ? group.rules.filter((_, i) => i !== index) : group.rules.map((r, i) => (i === index ? rule : r)),
  };
}

// What filters already: nested groups with conditions, and conditions that
// are complete ("Status ist …" without a value is still being filled in).
export function readyPersonal(group: FilterGroup): FilterGroup {
  return {
    kind: "group",
    join: "and",
    rules: group.rules.filter((rule) => (rule.kind === "group" ? filterCount(rule) > 0 && filterGroupSchema.safeParse(rule).success : conditionReady(rule))),
  };
}
function conditionReady(rule: Extract<FilterNode, { kind: "condition" }>) {
  if (!condition.safeParse(rule).success) return false;
  if (valuelessOperators.has(rule.op)) return true;
  return !!String(rule.value ?? "").trim() || !!rule.values?.length;
}
