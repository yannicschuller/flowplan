import { cellText } from "@/modules/database-model/database";
import { SLA_STATES, SLA_STATE_TEXT, slaStateOf } from "@/modules/shared/sla-schema";
import { toPlain } from "@/modules/shared/inline-markdown";
import { tr } from "@/modules/i18n/locale-tag";
import { orderedGroupRows } from "@/modules/database-model/row-order";
import type { Field, Row, View, User } from "@/modules/shared/types";
import { isRequired } from "@/modules/database-model/field-required";
import { cellLabel, type CellLabelContext } from "./cell-label";
import { isMultiPerson, personIds } from "@/modules/database-model/person-values";
export type DatabaseGroup = {
  key: string;
  label: string;
  value: Row["cells"][string];
  rows: Row[];
  // The empty group of a required property (#443): records that still
  // need a value.
  missing?: boolean;
  // What "by name" sorts by where the label is written for reading: a date
  // or a number as stored ("1. Dez. 2026" is not after "2. Jan. 2026").
  order?: string;
};
// Types whose stored value is not what people read.
const WRITTEN = new Set<Field["type"]>(["date", "created_at", "updated_at", "last_contact", "next_step", "number", "formula", "rollup"]);
// Group labels are in the page's language in the browser and German on the
// server; components may pass their own t.
export function databaseGroups(
  rows: Row[],
  field: Field | undefined,
  related: Record<string, Row[]>,
  members: Pick<User, "id" | "name">[] = [],
  t: (de: string, en: string) => string = tr,
  // What a rollup's values need for their names, and the reader's language,
  // zone and clock on server-rendered pages.
  names: Pick<CellLabelContext, "fields" | "schemas" | "zone" | "hours" | "tag"> = {},
) {
  const groups = new Map<string, DatabaseGroup>();
  // Grouped by a required property (#443, modules/database-model/field-required.ts): the empty
  // group only while records are still empty, named for what they need.
  const required = isRequired(field);
  function add(value: Row["cells"][string], row?: Row, listed = false) {
    const empty = value === null || value === undefined || value === "";
    const key = groupKey(value);
    if (!groups.has(key)) {
      const sla = field?.type === "sla" ? slaStateOf(value) : undefined;
      const label = empty
        ? required
          ? t("Wert fehlt (Pflichtfeld)", "Value missing (required)")
          : t("Ohne Gruppe", "No group")
        : field?.type === "relation"
          ? cellText(
              related[field.relationPage || ""]?.find((r) => r.id === value)
                ?.cells.title,
            ) || t("Nicht verfügbar", "Not available")
          : field && ["person", "created_by", "updated_by"].includes(field.type)
            ? members.find((m) => m.id === value)?.name || t("Unbekannte Person", "Unknown person")
            : field?.type === "checkbox"
              ? value
                ? t("Abgehakt", "Checked")
                : t("Nicht abgehakt", "Not checked")
              : // Formatted text (#126) as plain text; titles (usually the
                // id "title", never grouped in practice) stay as they are.
                field?.type === "text" && field.id !== "title"
                ? toPlain(cellText(value))
                : // The state of an SLA (#1264) by its name.
                  sla
                  ? t(...SLA_STATE_TEXT[sla])
                : // Dates, numbers, formulas and rollups as their cells say it.
                  field && WRITTEN.has(field.type)
                  ? cellLabel(field, listed ? [value] : value, { ...names, related, members, t }) || cellText(value)
                : cellText(value);
      groups.set(key, { key, label, value: empty ? null : value, rows: [], ...(!empty && field && WRITTEN.has(field.type) && { order: cellText(value) }), ...(empty && required && { missing: true }) });
    }
    if (row) groups.get(key)!.rows.push(row);
  }
  for (const option of field?.options || []) add(option);
  // SLA (#1264): a column per state, in their order.
  if (field?.type === "sla") for (const state of SLA_STATES) add(state);
  if (field?.type === "checkbox") {
    add(false);
    add(true);
  }
  for (const row of rows) {
    const raw = field ? row.cells[field.id] : null;
    const value = field?.type === "checkbox" ? !!raw : raw;
    if (Array.isArray(value)) {
      if (!value.length) add(null, row);
      else {
        const seen = new Set<string>();
        for (const item of value) {
          const key = groupKey(item);
          if (!seen.has(key)) add(item, row, true);
          seen.add(key);
        }
      }
    } else add(value, row);
  }
  if (field?.type !== "checkbox" && !required) add(null);
  return [...groups.values()];
}
export function groupCellValue(
  field: Field,
  value: Row["cells"][string],
  current: Row["cells"][string] = [],
  sourceKey?: string,
) {
  // People of a property with "Mehrere Personen" (#535) like options of a
  // multi-select: the card leaves the source column's person for the target's.
  // Aliases are a list as well (#889).
  if (["relation", "multiselect", "aliases"].includes(field.type) || isMultiPerson(field)) {
    if (value === null) return [];
    const selected = field.type === "person" ? personIds(current) : Array.isArray(current) ? current : [];
    return [
      ...new Set([...selected.filter((v) => groupKey(v) !== sourceKey), value]),
    ];
  }
  if (field.type === "checkbox") return !!value;
  if (field.type === "number") return value === null ? null : Number(value);
  return value === null ? "" : value;
}

export const canGroupField = (field: Field) =>
  !["files", "checklist", "sprint", "time", "progress", "last_contact", "next_step"].includes(field.type);
export function groupingField(fields: Field[], view: View) {
  return (
    fields.find((f) => f.id === view.groupBy && canGroupField(f)) ||
    (view.type === "board"
      ? fields.find((f) => f.type === "select")
      : undefined)
  );
}
// Board columns keep their own card order unless a sort is active.
export function boardCardOrder<T extends { key: string; rows: Row[] }>(
  groups: T[],
  view: Pick<View, "type" | "sorts" | "groupRowOrder">,
) {
  if (view.type !== "board" || view.sorts.length || !view.groupRowOrder)
    return groups;
  return groups.map((g) =>
    view.groupRowOrder![g.key]
      ? { ...g, rows: orderedGroupRows(g.rows, view.groupRowOrder![g.key]) }
      : g,
  );
}
export function configuredGroups(groups: DatabaseGroup[], view: View) {
  const hidden = new Set(view.groupSettings?.hidden);
  const visible = groups.filter(
    (g) =>
      !hidden.has(g.key) &&
      (!(
        view.groupSettings?.hideEmpty ??
        (view.type === "table" || view.type === "list" || view.type === "gallery")
      ) ||
        g.rows.length),
  );
  const withCards = boardCardOrder(visible, view);
  if (!view.groupSettings || view.groupSettings.sort === "manual")
    return orderedGroups(withCards, view.groupSettings?.order);
  const direction = view.groupSettings.sort === "asc" ? 1 : -1;
  return withCards.sort(
    (a, b) =>
      (a.order ?? a.label).localeCompare(b.order ?? b.label, "de", { numeric: true }) * direction ||
      a.key.localeCompare(b.key),
  );
}
// Listed groups take the saved order; unlisted groups (new options, new values)
// keep their natural slot so a saved order never hides or jumbles them.
export function orderedGroups<T extends { key: string }>(
  groups: T[],
  order: string[] = [],
) {
  if (!order.length) return groups;
  const rank = new Map(order.map((key, i) => [key, i]));
  const listed = groups
    .filter((g) => rank.has(g.key))
    .sort((a, b) => rank.get(a.key)! - rank.get(b.key)!);
  let next = 0;
  return groups.map((g) => (rank.has(g.key) ? listed[next++] : g));
}
// Moves a group one step within the displayed groups and returns the full
// saved order, retaining entries of currently hidden or filtered groups.
export function moveGroupOrder(
  displayed: string[],
  saved: string[] = [],
  key: string,
  target: number,
) {
  const from = displayed.indexOf(key);
  if (from < 0 || target < 0 || target >= displayed.length || from === target)
    return null;
  const moved = displayed.filter((k) => k !== key);
  moved.splice(target, 0, key);
  const shownKeys = new Set(displayed);
  return [...moved, ...saved.filter((k) => !shownKeys.has(k))].slice(0, 1000);
}
export function groupKey(value: Row["cells"][string]): string {
  if (value == null || value === "") return "empty";
  return boundedKey(JSON.stringify(value));
}
function boundedKey(raw: string) {
  if (raw.length <= 1800) return raw;
  // Bounded identifiers also allow grouping long text cells and saving collapsed state.
  let a = 2166136261,
    b = 0x9e3779b9;
  for (let i = 0; i < raw.length; i++) {
    a = Math.imul(a ^ raw.charCodeAt(i), 16777619);
    b = Math.imul(b ^ raw.charCodeAt(i), 2246822519);
  }
  return `long:${raw.length}:${(a >>> 0).toString(16)}:${(b >>> 0).toString(16)}`;
}

// Second grouping level: nested groups in tables/lists, swimlanes on boards.
export function subgroupingField(
  fields: Field[],
  view: View,
  primary: Field | undefined,
) {
  if (!primary || !["table", "list", "board", "gallery"].includes(view.type))
    return undefined;
  return fields.find(
    (f) => f.id === view.subGroupBy && f.id !== primary.id && canGroupField(f),
  );
}
export function databaseSubgroups(
  group: DatabaseGroup,
  field: Field,
  related: Record<string, Row[]>,
  members: Pick<User, "id" | "name">[] = [],
  names?: Parameters<typeof databaseGroups>[5],
) {
  return databaseGroups(group.rows, field, related, members, undefined, names).filter(
    (g) => g.rows.length,
  );
}
// Client-side address of a subgroup. Group keys are JSON or plain ASCII
// identifiers, so they never contain the raw separator.
const SEPARATOR = "\u001f";
export const nestedKey = (group: string, subgroup: string) =>
  `${group}${SEPARATOR}${subgroup}`;
export function splitNestedKey(key: string) {
  const parts = key.split(SEPARATOR);
  return { group: parts[0], subgroup: parts.at(1) };
}
// Persisted collapsed state of a nested group, addressed by the keys of all
// its levels; bounded like group keys.
export const pathCollapseKey = (path: string[]) =>
  boundedKey(JSON.stringify(["sub", ...path]));
export const subgroupCollapseKey = (group: string, subgroup: string) =>
  pathCollapseKey([group, subgroup]);
// Levels 3 to 5: further properties below the subgroups (tables, lists and
// sections inside board swimlanes).
export const MAX_EXTRA_GROUP_LEVELS = 3;
export function deeperGroupingFields(
  fields: Field[],
  view: View,
  used: (Field | undefined)[],
) {
  if (used.length < 2 || used.some((f) => !f)) return [];
  const seen = new Set(used.map((f) => f!.id)),
    result: Field[] = [];
  for (const id of view.groupLevels || []) {
    const f = fields.find((x) => x.id === id && canGroupField(x));
    if (!f || seen.has(f.id)) break;
    seen.add(f.id);
    result.push(f);
  }
  return result.slice(0, MAX_EXTRA_GROUP_LEVELS);
}
