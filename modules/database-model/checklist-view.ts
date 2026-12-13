// The "Checkliste" view of a task database (#1050, modules/screens/ui/database-
// checklist.tsx): one line per record with a large checkbox, grouped by a
// select property in its option order (or not grouped), the done records
// folded into "Erledigt (n)" at the end of each group or of the view, a
// "+ Hinzufügen" line per group and bulk actions on the done records.
// "Done" is the database's done rule (modules/database-model/database-settings-schema.ts
// doneRule: a status select or a checkbox), so ticking only changes one
// property of a record – it goes through the offline queue like any other
// record change (#370). Pure and client-safe, so tests and the view share it.
import { isCellText } from "./empty-value";
import type { CommandRunner } from "@/modules/platform/command-runner";
import { defaultChecklist, type ChecklistConfig } from "@/modules/shared/checklist-schema";
import { cellsFromFilters } from "@/modules/database-model/filter-cells";
import { databaseGroups, groupCellValue, type DatabaseGroup } from "./database-groups";
import { openOption } from "@/modules/database-model/task-database-fields";
import { doneRule } from "@/modules/database-model/database-settings-schema";
import { titleMode } from "@/modules/database-model/title-input";
import { ROWS_BULK_MAX } from "@/modules/shared/bulk-limits";
import type { DatabaseSettings } from "@/modules/database-model/database-settings-schema";
import type { Field, Row, User, View } from "@/modules/shared/types";

export { CHECKLIST_META_MAX, checklistSchema, defaultChecklist, type ChecklistConfig } from "@/modules/shared/checklist-schema";
export const checklistConfig = (view: Pick<View, "checklist">): Required<ChecklistConfig> => ({
  meta: view.checklist?.meta ?? defaultChecklist.meta,
  completed: view.checklist?.completed ?? defaultChecklist.completed,
});

// What ticking a record sets: the done rule's property and its values for
// "done" and "open" (a status select: its first done option and its first
// other one; a checkbox: true and false). null when the database knows no
// "done" – the view is only offered for task databases.
export type ChecklistRule = { field: Field; done: unknown; open: unknown; values: string[] };
export function checklistRule(fields: Field[], settings?: DatabaseSettings): ChecklistRule | null {
  const rule = doneRule(fields, settings);
  if (!rule) return null;
  if (rule.field.type === "checkbox") return { field: rule.field, done: true, open: false, values: ["true"] };
  if (rule.field.type !== "select" || !rule.values[0]) return null;
  return { field: rule.field, done: rule.values[0], open: openOption(rule.field, rule.values), values: rule.values };
}
// Whether the view type is offered for a database ("Ansicht hinzufügen").
export const offersChecklist = (fields: Field[], settings?: DatabaseSettings) => !!checklistRule(fields, settings);

// Every done option counts (a status with "Done" and "Cancelled").
export function isTicked(rule: ChecklistRule, row: Pick<Row, "cells">) {
  const value = row.cells[rule.field.id];
  if (rule.field.type === "checkbox") return value === true;
  return isCellText(value) && rule.values.includes(value);
}
export const tickValue = (rule: ChecklistRule, ticked: boolean) => (ticked ? rule.done : rule.open);

// The property the view groups by: only a select (in its option order).
export function checklistGroupField(fields: Field[], view: Pick<View, "groupBy">) {
  return fields.find((f) => f.id === view.groupBy && f.type === "select");
}
export const groupableForChecklist = (fields: Field[]) => fields.filter((f) => f.type === "select");

export type ChecklistSection = {
  // The group's key as modules/database-model/database-groups.ts makes it ("" without grouping).
  key: string;
  label: string;
  // The group's value a new record gets (null: no value / no grouping).
  value: unknown;
  open: Row[];
  done: Row[];
};
// The records in sections: one per option of the group property (option
// order, records without a value last, empty ones hidden when the view says
// so), each with its open records in the view's order and its done ones
// apart; with completed = "end" the done records of every group go to
// `done` at the end of the view instead. Without grouping one section.
type ChecklistSections = { sections: ChecklistSection[]; done: Row[]; grouped: boolean };
export function checklistSections(
  rows: Row[],
  fields: Field[],
  view: View,
  rule: ChecklistRule,
  options: { t?: (de: string, en: string) => string; related?: Record<string, Row[]>; members?: Pick<User, "id" | "name">[] } = {},
): ChecklistSections {
  const config = checklistConfig(view);
  const field = checklistGroupField(fields, view);
  const ticked = (r: Row) => isTicked(rule, r);
  const groups: DatabaseGroup[] = field
    ? databaseGroups(rows, field, options.related || {}, options.members || [], options.t)
    : [{ key: "", label: "", value: null, rows }];
  const hideEmpty = !!view.groupSettings?.hideEmpty;
  const sections = groups
    .map((g) => ({ key: g.key, label: g.label, value: g.value, open: g.rows.filter((r) => !ticked(r)), done: g.rows.filter(ticked) }))
    // "Ohne Gruppe" only while it holds records; empty options unless hidden.
    .filter((s) => !field || s.open.length + s.done.length > 0 || (s.value !== null && !hideEmpty));
  if (config.completed === "end") {
    // In the view's order (a record in several groups once).
    const done = rows.filter(ticked);
    return { sections: sections.map((s) => ({ ...s, done: [] })).filter((s) => !field || s.open.length || s.value !== null), done, grouped: !!field };
  }
  return { sections, done: [], grouped: !!field };
}

// The fold state of the done parts and groups (per person, modules/database-model/feed-folds.ts
// under "groups:<view id>", modules/databases/ui/database-phone.tsx
// usePhoneGroupFolds): the keys as stored, the done parts folded unless
// opened, the groups open unless folded.
export const doneFoldKey = (sectionKey: string) => `done:${sectionKey}`;
export const groupFoldKeyOf = (sectionKey: string) => `group:${sectionKey}`;
export const checklistFoldedByDefault = (key: string) => key.startsWith("done:");

// A record typed into a group's "+ Hinzufügen" line: the title and the
// group's value; the values the view's filters ask for (#828,
// modules/database-model/filter-cells.ts) go along as `filterCells`, which the server checks
// with the person's rights – exactly what modules/screens/ui/database-view.tsx
// createRow sends. What is given wins over a filter.
export function checklistNewRecord(
  fields: Field[],
  view: View,
  title: string,
  section: Pick<ChecklistSection, "value"> | null,
  readOnlyFields: Iterable<string> = [],
) {
  const titleField = fields[0];
  const cells: Row["cells"] = {};
  if (titleField && titleMode(titleField) === "text") cells[titleField.id] = title.trim();
  const group = checklistGroupField(fields, view);
  if (group && section && section.value !== null && section.value !== undefined) cells[group.id] = groupCellValue(group, section.value);
  const filterCells = Object.fromEntries(Object.entries(cellsFromFilters(fields, view, readOnlyFields)).filter(([key]) => !(key in cells)));
  return { cells, filterCells };
}
// Records can be added where the title is plain text (a date or number title
// needs the record's own editor).
export const checklistCanAdd = (fields: Field[]) => !!fields[0] && titleMode(fields[0]) === "text";

// Who may tick a record: someone who may edit the database and the record
// (record permissions) and the done property (field permissions).
export function canTick(row: Pick<Row, "role">, who: { editable: boolean; readOnlyFields?: Iterable<string> }, rule: ChecklistRule) {
  if (!who.editable || row.role === "viewer") return false;
  return ![...(who.readOnlyFields || [])].includes(rule.field.id);
}

// "Erledigte löschen" (one-off lists: into the trash, with "Undo") and
// "Alle wieder öffnen" (reusable lists, with "Undo"): the commands for the
// done records this person may change. Online: rows.bulk in batches of at
// most ROWS_BULK_MAX (all or nothing per batch, the workspace offers "Undo");
// offline: one record change each, which the offline queue keeps until the
// device is online again (rows.bulk is not queued, modules/offline/offline-queue.ts).
export type ChecklistBulk = "delete" | "reopen";
export function checklistBulkCommands(
  kind: ChecklistBulk,
  rows: Pick<Row, "id" | "version" | "role">[],
  rule: ChecklistRule,
  who: { editable: boolean; readOnlyFields?: Iterable<string>; online: boolean },
): Parameters<CommandRunner>[1][] {
  const allowed = rows.filter((r) => who.editable && r.role !== "viewer" && (kind === "delete" || canTick(r, who, rule)));
  if (!allowed.length) return [];
  if (!who.online)
    return allowed.map((r) =>
      kind === "delete"
        ? { action: "row.delete", rowId: r.id }
        : { action: "row.update", rowId: r.id, version: r.version, cells: { [rule.field.id]: rule.open } },
    );
  const out: Parameters<CommandRunner>[1][] = [];
  for (let i = 0; i < allowed.length; i += ROWS_BULK_MAX) {
    const batch = allowed.slice(i, i + ROWS_BULK_MAX).map((r) => ({ id: r.id, version: r.version }));
    out.push(
      kind === "delete"
        ? { action: "rows.bulk", operation: "delete", rows: batch }
        : { action: "rows.bulk", operation: "update", rows: batch, cells: { [rule.field.id]: rule.open } },
    );
  }
  return out;
}
