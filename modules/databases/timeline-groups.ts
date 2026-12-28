// Groups of a database timeline (#394, the view's groupBy): a lighter
// alternative to a hierarchy. Each record sits in one group – a record with
// several values (multi-select) in the group of its first one, so it shows
// once. Groups keep the order tables and boards give them (the options'
// order, checked after unchecked, "No group" last); empty ones are left
// out by the outline (modules/database-model/timeline-tree.ts).
import { isCellText } from "@/modules/database-model/empty-value";
import { canGroupField, databaseGroups, groupKey } from "@/modules/database-model/database-groups";
import { optionColor, withOptionColors, type OptionColor } from "@/modules/database-model/option-colors";
import { isTagField } from "@/modules/shared/tag-field";
import type { Field, Row } from "@/modules/shared/types";

// Properties a timeline groups by: their values read without the related
// records or members (relations and people group in tables and boards).
export const TIMELINE_GROUP_TYPES = new Set(["select", "multiselect", "checkbox", "text", "number", "url", "email", "phone"]);
export const timelineGroupField = (fields: Field[], id: string | undefined) =>
  id ? fields.find((f) => f.id === id && canGroupField(f) && TIMELINE_GROUP_TYPES.has(f.type)) : undefined;

// "Farbe nach" (#394): the colour of a record's (first) option – its own,
// the same colour as its chip in tables and boards (#868). A tag-backed
// property takes the tag's colour (`tagColor`, as choiceChipClass). Every
// option has a colour since #868; one without (removed with "{}") gets the
// colour it would be given (placeColor), so the values stay apart. Grey for
// values that are no option; nothing without a value.
export const timelineColorField = (fields: Field[], id: string | undefined) =>
  id ? fields.find((f) => f.id === id && (f.type === "select" || f.type === "multiselect")) : undefined;
export function barColor(
  field: Field | undefined,
  row: Pick<Row, "cells">,
  tagColor?: (name: string) => OptionColor,
): OptionColor | undefined {
  if (!field) return undefined;
  const raw = row.cells[field.id];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!isCellText(value) || !value) return undefined;
  if (isTagField(field)) return tagColor?.(value) ?? "gray";
  const own = optionColor(field, value);
  if (own) return own;
  // Safety net: the colour the option would get (modules/database-model/option-colors.ts placeColor).
  return (field.options || []).includes(value) ? (withOptionColors([field])[0].optionColors?.[value] ?? "gray") : "gray";
}

export function timelineGroups(rows: Row[], field: Field, t?: (de: string, en: string) => string, names?: Parameters<typeof databaseGroups>[5]) {
  const groups = databaseGroups(rows, field, {}, [], t, names).map((g) => ({ key: g.key, label: g.label }));
  const keyOf = new Map<string, string>();
  for (const row of rows) {
    const raw = row.cells[field.id];
    const value = field.type === "checkbox" ? !!raw : Array.isArray(raw) ? (raw.length ? raw[0] : null) : raw;
    keyOf.set(row.id, groupKey(value));
  }
  return { groups, keyOf };
}
