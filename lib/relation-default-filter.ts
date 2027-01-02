// "Filter beim Auswählen" (#1709): the conditions a relation's picker opens
// with, set on the property (`Field.pickerFilter`). A preselection for the
// picker's own filter (#1694, components/use-relation-filter.ts), never a
// restriction: any record of the linked database can still be linked.
//
// The conditions name properties of the *linked* database, which changes on
// its own: a condition whose property is gone, has another type by now or is
// hidden from the reader is ignored. The server leaves such conditions out
// of the schema it sends (lib/relation-default-filter-server.ts), so nobody
// learns of a hidden property from them. Client-safe.
import { z } from "zod";
import { filterSchema, operatorsFor, transformFilterGroup } from "./database-filters";
import { EMPTY_PERSONAL, MAX_PERSONAL_FILTERS, readyPersonal } from "./personal-filters";
import { relationFilterFields } from "./relation-matching-schema";
import { withPickerSort } from "./relation-sort";
import type { Field, Filter, FilterGroup } from "./types";

// `type`: the property's type when the condition was set, by the server.
export type PickerCondition = Filter & { kind: "condition"; type?: string };
export type PickerFilter = { kind: "group"; join: "and"; rules: PickerCondition[] };

export const pickerFilterSchema = z.object({
  kind: z.literal("group"),
  join: z.literal("and"),
  rules: z.array(filterSchema.safeExtend({ kind: z.literal("condition"), type: z.string().max(40).optional().describe("The property's type when the condition was set; written by the server.") })).max(MAX_PERSONAL_FILTERS),
});

const group = (rules: PickerCondition[]): PickerFilter => ({ kind: "group", join: "and", rules });
export const withoutType = ({ type: _type, ...rule }: PickerCondition): PickerCondition => rule;

// The conditions that work with these properties of the linked database.
export function usableConditions(filter: PickerFilter | undefined, fields: readonly Field[] | undefined): PickerCondition[] {
  if (!filter?.rules.length) return [];
  const offered = new Map(relationFilterFields(fields).map((f) => [f.id, f]));
  return (readyPersonal(filter).rules as PickerCondition[]).filter((rule) => {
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
  const { pickerFilter: _old, ...rest } = field;
  return (rules.length ? { ...rest, pickerFilter: group(rules.slice(0, MAX_PERSONAL_FILTERS)) } : rest) as F;
}
// For readers without the linked database (forms, public links): without
// the order of its records (#2137) as well.
export const withoutPickerFilters = (fields: Field[]) => fields.map((f) => (f.pickerFilter || f.pickerSort ? withPickerSort(withPickerRules(f, []), undefined) : f));

// A relation in a copy (duplicates, templates, archives), after its linked
// database was replaced: property ids stay the same in copies, records get
// new ones (`rows`, given when the linked database was copied too). Without
// a linked database there is nothing to filter.
export function copiedPickerFilter<F extends Field>(field: F, rows?: ReadonlyMap<string, string>): F {
  if (!field.pickerFilter && !field.pickerSort) return field;
  if (!field.relationPage) return withPickerSort(withPickerRules(field, []), undefined);
  if (!rows || !field.pickerFilter) return field;
  const record = (value: string) => rows.get(value) ?? value;
  return withPickerRules(
    field,
    field.pickerFilter.rules.map((rule) =>
      (rule.type ?? "relation") === "relation" ? { ...rule, value: record(rule.value), ...(rule.values ? { values: rule.values.map(record) } : {}) } : rule,
    ),
  );
}

// The conditions of every relation to `target`, changed as the views of that
// database are (renamed options and tags); null removes one. Returns the
// same list when nothing changed.
export function changePickerFilters(fields: Field[], target: string, change: (condition: Filter) => Filter | null): Field[] {
  let changed = false;
  const next = fields.map((f) => {
    if (f.type !== "relation" || f.relationPage !== target || !f.pickerFilter) return f;
    const rules = transformFilterGroup(f.pickerFilter, change).rules as PickerCondition[];
    if (JSON.stringify(rules) === JSON.stringify(f.pickerFilter.rules)) return f;
    changed = true;
    return withPickerRules(f, rules);
  });
  return changed ? next : fields;
}
