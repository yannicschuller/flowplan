// "Filter beim Auswählen" (#1709): the conditions a relation's picker opens
// with, set on the property (`Field.pickerFilter`). A preselection for the
// picker's own filter (#1694, modules/databases/ui/use-relation-filter.ts), never a
// restriction: any record of the linked database can still be linked.
//
// The conditions name properties of the *linked* database, which changes on
// its own: a condition whose property is gone, has another type by now or is
// hidden from the reader is ignored. The server leaves such conditions out
// of the schema it sends (modules/database-model/relation-default-filter-server.ts), so nobody
// learns of a hidden property from them. Client-safe.
import { z } from "zod";
import { filterSchema, operatorsFor, transformFilterGroup } from "./database-filters";
import { EMPTY_PERSONAL, MAX_PERSONAL_FILTERS, readyPersonal } from "./personal-filters";
import { relationFilterFields } from "./relation-matching-schema";
import type { PickerCondition, PickerFilter } from "@/modules/shared/picker-filter";
import type { Field, Filter, FilterGroup, FilterNode } from "@/modules/shared/types";
export type { PickerCondition, PickerFilter } from "@/modules/shared/picker-filter";

export const pickerFilterSchema = z.object({
  kind: z.literal("group"),
  join: z.literal("and"),
  rules: z.array(filterSchema.safeExtend({ kind: z.literal("condition"), type: z.string().max(40).optional().describe("The property's type when the condition was set; written by the server.") })).max(MAX_PERSONAL_FILTERS),
});

// The filter of a picker is flat: a group below it is not one of its conditions.
const conditionsOf = (filter: { rules: FilterNode[] }): PickerCondition[] => filter.rules.flatMap((rule) => (rule.kind === "condition" ? [rule] : []));
const group = (rules: PickerCondition[]): PickerFilter => ({ kind: "group", join: "and", rules });
const withoutType = ({ type: _type, ...rule }: PickerCondition): PickerCondition => rule;
// What the setting's bar shows, as the property's draft keeps it: without the
// types, which the server writes.
export const draftPickerFilter = (filter: FilterGroup): PickerFilter => group(conditionsOf(filter).map(withoutType));
// Without the conditions that still have no value.
export const readyPickerFilter = (filter: PickerFilter): PickerFilter => group(conditionsOf(readyPersonal(filter)));

// The conditions that work with these properties of the linked database.
export function usableConditions(filter: PickerFilter | undefined, fields: readonly Field[] | undefined): PickerCondition[] {
  if (!filter?.rules.length) return [];
  const offered = new Map(relationFilterFields(fields).map((f) => [f.id, f]));
  return conditionsOf(readyPersonal(filter)).filter((rule) => {
    const field = offered.get(rule.field);
    return !!field && (rule.type === undefined || rule.type === field.type) && operatorsFor(field).includes(rule.op);
  });
}

// What the picker opens with.
export function initialPickerFilter(field: Pick<Field, "pickerFilter">, fields: readonly Field[]): FilterGroup {
  const rules = usableConditions(field.pickerFilter, fields).map(withoutType);
  return rules.length ? group(rules) : EMPTY_PERSONAL;
}

// The property with these conditions; none at all: without the setting.
export function withPickerRules<F extends Pick<Field, "pickerFilter">>(field: F, rules: PickerCondition[]): F {
  const next = { ...field };
  if (rules.length) next.pickerFilter = group(rules.slice(0, MAX_PERSONAL_FILTERS));
  else delete next.pickerFilter;
  return next;
}
// For readers without the linked database (forms, public links).
export const withoutPickerFilters = (fields: Field[]) => fields.map((f) => (f.pickerFilter ? withPickerRules(f, []) : f));

// A relation in a copy (duplicates, templates, archives), after its linked
// database was replaced: property ids stay the same in copies, records get
// new ones (`rows`, given when the linked database was copied too). Without
// a linked database there is nothing to filter.
export function copiedPickerFilter<F extends Field>(field: F, rows?: ReadonlyMap<string, string>): F {
  if (!field.pickerFilter) return field;
  if (!field.relationPage) return withPickerRules(field, []);
  if (!rows) return field;
  const record = (value: string) => rows.get(value) ?? value;
  return withPickerRules(
    field,
    field.pickerFilter.rules.map((rule) => {
      if ((rule.type ?? "relation") !== "relation") return rule;
      const copied = { ...rule, value: record(rule.value) };
      if (rule.values) copied.values = rule.values.map(record);
      return copied;
    }),
  );
}

// The conditions of every relation to `target`, changed as the views of that
// database are (renamed options and tags); null removes one. Returns the
// same list when nothing changed.
export function changePickerFilters(fields: Field[], target: string, change: (condition: Filter) => Filter | null): Field[] {
  let changed = false;
  const next = fields.map((f) => {
    if (f.type !== "relation" || f.relationPage !== target || !f.pickerFilter) return f;
    const rules = conditionsOf(transformFilterGroup(f.pickerFilter, change));
    if (JSON.stringify(rules) === JSON.stringify(f.pickerFilter.rules)) return f;
    changed = true;
    return withPickerRules(f, rules);
  });
  return changed ? next : fields;
}
