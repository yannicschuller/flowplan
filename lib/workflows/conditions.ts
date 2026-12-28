// One condition of Find, If or Switch: how the editor changes it and the
// filter it stands for (lib/database-filters.ts). Client-safe.
import { isZonedDateCondition, movedByOperator, multiValueOperators } from "../database-filters";
import { isRelativeOperator, relativeCellDay } from "../relative-dates";
import type { Field, Filter } from "../types";
import type { WorkflowCondition, WorkflowConditionGroup } from "./catalog";
import { renderCompare, type RenderScope } from "./placeholders";
import { compareNumberText } from "./values";

export type Comparison = { op: string; value?: string; values?: string[]; to?: string; days?: number };

// How many conditions a group has: one without any restricts nothing.
export const conditionCount = (g: WorkflowConditionGroup): number => g.rules.reduce((n, r) => n + (r.kind === "group" ? conditionCount(r) : 1), 0);

// The values of "is any of", "is none of" and "contains all". The editor
// used to write `value` only: a lone value counts as a list of one.
export const comparedValues = (c: Comparison): string[] => (c.values?.length ? c.values : c.value?.trim() ? [c.value] : []);

// Another operator: the value goes along where both have one, as in the
// filter editor (components/database-filter-editor.tsx).
export function withOperator<C extends Comparison>(c: C, op: string): C {
  const relative = isRelativeOperator(c.op);
  // Periods and moving dates (#1863) turn into each other.
  const moved = movedByOperator(c as Pick<Filter, "op"> & { value?: string }, op);
  const values = multiValueOperators.has(c.op) ? comparedValues(c) : (moved?.value ?? c.value ?? "").trim() ? [(moved?.value ?? c.value)!] : [];
  const next: C = { ...c, op, value: moved?.value ?? (values[0] || c.value || "") };
  delete next.values;
  delete next.to;
  delete next.days;
  if (multiValueOperators.has(op)) return { ...next, value: "", values };
  if (isRelativeOperator(op)) {
    const days = relative ? c.days : moved?.days;
    return { ...next, ...(days !== undefined ? { days } : {}) };
  }
  return op === "between" ? { ...next, to: moved?.to ?? c.to ?? "" } : next;
}

const DAY = 86_400_000;
const DATE_ORDER = new Set(["before", "after", "on_or_before", "on_or_after", "between"]);
// The filter of a condition, its placeholders filled in. Dates are compared
// by the day in the workflow's time zone (or the condition's own), a point
// in time on the right-hand side too.
export function conditionFilter(c: Omit<WorkflowCondition, "kind" | "left">, scope: RenderScope, timeZone: string, field: Pick<Field, "id" | "type">): Filter & { kind: "condition" } {
  const zone = c.timeZone || timeZone;
  const byDay = DATE_ORDER.has(c.op) || isZonedDateCondition(c, field);
  const text = (template: string) => {
    const rendered = compareNumberText(c.op, renderCompare(template, scope));
    if (!byDay || rendered.length <= 10) return rendered;
    const day = relativeCellDay(rendered.trim(), zone);
    return Number.isFinite(day) ? new Date(day * DAY).toISOString().slice(0, 10) : rendered;
  };
  return {
    kind: "condition",
    field: field.id,
    op: c.op,
    value: text(c.value || ""),
    ...(multiValueOperators.has(c.op) ? { values: comparedValues(c).filter((v) => v.trim()).map((v) => renderCompare(v, scope)) } : {}),
    ...(c.to !== undefined ? { to: text(c.to) } : {}),
    timeZone: zone,
    ...(c.days !== undefined ? { days: c.days } : {}),
  };
}
