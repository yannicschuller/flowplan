// "Ich" in a filter on a person property (#1092, "Meine Tickets"): the
// view stores a token in place of a member id and every reader sees the
// records of their own. The token is resolved for whoever looks at the view
// – queryRows() with `labels.me`, queryDatabaseRows() with the reader –
// and stays as it is without one (a public embed), where it matches no
// person. Pure and client-safe, like modules/database-model/this-record.ts.
import { effectiveFilterGroup, transformFilterGroup } from "./database-filters";
import type { Field, Filter, FilterGroup, FilterNode, View } from "@/modules/shared/types";

export const ME_FILTER = "@me";
const PEOPLE = new Set<Field["type"]>(["person", "created_by", "updated_by"]);

export const offersMe = (field: Pick<Field, "type"> | undefined) => !!field && PEOPLE.has(field.type);
export const usesMe = (f: Pick<Filter, "value" | "values">) => f.value === ME_FILTER || !!f.values?.includes(ME_FILTER);

function hasMe(node: FilterNode): boolean {
  return node.kind === "condition" ? usesMe(node) : node.rules.some(hasMe);
}

// The filter group with the token replaced by `me` on person properties.
export function resolveMeGroup(group: FilterGroup, fields: Field[], me: string | null | undefined): FilterGroup {
  if (!me || !hasMe(group)) return group;
  const byId = new Map(fields.map((f) => [f.id, f]));
  return transformFilterGroup(group, (f) =>
    usesMe(f) && offersMe(byId.get(f.field))
      ? { ...f, value: f.value === ME_FILTER ? me : f.value, ...(f.values ? { values: f.values.map((v) => (v === ME_FILTER ? me : v)) } : {}) }
      : f,
  );
}

// A view as it filters for `me` (the stored view keeps the token).
export function resolveMe<V extends Pick<View, "filters" | "filterGroup">>(view: V, fields: Field[], me: string | null | undefined): V {
  if (!me) return view;
  const group = effectiveFilterGroup(view);
  if (!hasMe(group)) return view;
  return { ...view, filters: [], filterGroup: resolveMeGroup(group, fields, me) };
}
