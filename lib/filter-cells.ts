// Values a record created through a filtered view gets, so that it shows
// in the view right away (#828): a calendar event created in Apple Calendar
// over CalDAV, an event the calendar sync imports, "+ Neu" in the app. A
// view filtered to "Assignee contains Ana" would otherwise hide the new
// record at once – in a synced calendar the event seems lost.
//
// Only what the filter asks for without doubt:
//   - conditions joined with "and" (top level and nested "and" groups; a
//     group with a single rule counts as "and"); nothing under "or",
//   - select "is X" / "is one of [X]" → X,
//   - multi-select, person, relation "is X" / "contains X" / "is one of
//     [X]" / "contains all of [X, Y]" → [X] / [X, Y] (several such
//     conditions on one property add up; a single person or a parent
//     relation takes one value only),
//   - checkbox "is checked" / "is not checked" → true / false,
//   - text, URL, e-mail, phone "is X" → X; number "= X" → X.
//   - a section of the options (#2144) like the list of its options: a value
//     only when it has exactly one,
// Everything else is left alone: dates (the event or the person sets
// them), relative and range conditions, negations, "is empty", computed,
// AI and read-only or hidden properties (`skip`), and a property asked for
// two different values. Pure, so the browser and the server share it; the
// server still checks every value with the person's rights
// (lib/database-operations.ts validFilterCells).
import { effectiveFilterGroup, filterCount } from "./database-filters";
import { THIS_RECORD } from "./this-record";
import { ME_FILTER } from "./me-filter";
import { isMultiPerson } from "./person-values";
import { isSectionValue, sectionOf } from "./option-sections";
import type { Field, Filter, FilterGroup, View } from "./types";

const SINGLE_TYPES = new Set<Field["type"]>(["select", "text", "url", "email", "phone", "number", "checkbox"]);
const LIST_TYPES = new Set<Field["type"]>(["multiselect", "person", "relation"]);

// The conditions joined with "and", from the top level down through "and"
// groups.
function andConditions(group: FilterGroup, out: Filter[] = []): Filter[] {
  const rules = group.rules.filter((rule) => filterCount(rule) > 0);
  if (group.join !== "and" && rules.length > 1) return out;
  for (const rule of rules)
    if (rule.kind === "group") andConditions(rule, out);
    else out.push(rule);
  return out;
}

// A select or multi-select option as the property spells it (filters
// compare without case); undefined when the property has no such option.
function option(field: Field, value: string): string | undefined {
  if (isSectionValue(value)) {
    const own = sectionOf(field, value)?.options;
    return own?.length === 1 ? own[0] : undefined;
  }
  if (!field.options) return value;
  return field.options.find((o) => o === value) ?? field.options.find((o) => o.toLowerCase() === value.toLowerCase());
}

// The one value a condition asks for on a single-value property; null when
// it asks for none.
function singleValue(field: Field, f: Filter): unknown {
  if (field.type === "checkbox") return f.op === "checked" ? true : f.op === "unchecked" ? false : null;
  const value = f.op === "eq" ? f.value : f.op === "any_of" && field.type === "select" && f.values?.length === 1 ? f.values[0] : null;
  if (value === null || !value.trim()) return null;
  if (field.type === "number") {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  if (field.type === "select") return option(field, value) ?? null;
  return value;
}

// The values a condition asks a list property to contain; null when none.
function listValues(field: Field, f: Filter): string[] | null {
  const values =
    f.op === "eq" || f.op === "contains"
      ? [f.value]
      : f.op === "all_of" || (f.op === "any_of" && f.values?.length === 1)
        ? f.values || []
        : null;
  if (!values?.length || values.some((v) => !v.trim() || v === THIS_RECORD || v === ME_FILTER)) return null;
  if (field.type !== "multiselect") return values;
  const named = values.map((v) => option(field, v));
  return named.every((v): v is string => v !== undefined) ? named : null;
}

export function cellsFromFilters(
  fields: Field[],
  view: Pick<View, "filters" | "filterGroup">,
  // Properties the person may not change or does not see.
  skip: Iterable<string> = [],
): Record<string, unknown> {
  const skipped = new Set(skip);
  const byId = new Map(fields.map((f) => [f.id, f]));
  const single = new Map<string, unknown>();
  const lists = new Map<string, string[]>();
  const ambiguous = new Set<string>();
  for (const f of andConditions(effectiveFilterGroup(view))) {
    const field = byId.get(f.field);
    if (!field || field.ai || skipped.has(field.id)) continue;
    if (SINGLE_TYPES.has(field.type)) {
      const value = singleValue(field, f);
      if (value === null) continue;
      if (single.has(field.id) && single.get(field.id) !== value) ambiguous.add(field.id);
      single.set(field.id, value);
    } else if (LIST_TYPES.has(field.type)) {
      const values = listValues(field, f);
      if (!values) continue;
      lists.set(field.id, [...new Set([...(lists.get(field.id) || []), ...values])]);
    }
  }
  const out: Record<string, unknown> = {};
  for (const [key, value] of single) if (!ambiguous.has(key)) out[key] = value;
  for (const [key, values] of lists) {
    const field = byId.get(key)!;
    const one = (field.type === "person" && !isMultiPerson(field)) || (field.type === "relation" && field.parent);
    if (one && values.length > 1) continue;
    out[key] = field.type === "person" && !isMultiPerson(field) ? values[0] : values;
  }
  return out;
}
