// Database views and spaces through MCP: set_view (#921), create_space,
// update_space (#922) and duplicate_space (#1304) for lib/mcp.ts. Every change is the command the
// interface sends – "database.update" with the whole list of views, as the
// view settings save it; "space.create" and "space.update", as the space
// dialogs do – so the same rights, locks and limits apply: edit rights on
// the database, locked and encrypted pages refused, at most 30 views, view
// types switched off refused, conditions on properties the person cannot
// read left out by the server; editors of the workspace (no guests, no read
// tokens) create spaces, a space's managers change and duplicate it
// ("space.duplicate", as "Duplicate space" in its settings). Encrypted spaces stay
// with the interface (their keys live in the browser).
import { DESCRIPTION_MAX } from "./field-descriptions";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { HttpError } from "./auth";
import { all, one, transaction } from "./db";
import { command, database } from "./api";
import { view as viewSchema } from "./database-schema";
import { calendarSchema } from "./database-calendar";
import { timelineColorField } from "./timeline-groups";
import { timelineSchema, NEW_TIMELINE, placeableBy } from "./database-timeline";
import { defaultGallery, GALLERY_COVERS, newGallery } from "./database-gallery";
import { feedSchema, defaultFeed } from "./database-feed";
import { CHECKLIST_META_MAX } from "./checklist-schema";
import { checklistGroupField, checklistRule, groupableForChecklist } from "./checklist-view";
import { chartConfigError, chartSchema, defaultChart } from "./database-chart";
import { dateTypes, filterOperators, operatorsFor, usesMovingDate } from "./database-filters";
import { relativeDateNames } from "./relative-dates";
import { isMovingDate, MOVING_DATES } from "./moving-dates";
import { hasOwnOptions } from "./option-colors";
import { foldSectionName, isSectionValue, sectionValue } from "./option-sections";
import { canGroupField } from "./database-groups";
import { readableDatabase } from "./field-access";
import { databaseSettings } from "./database-settings";
import type { DatabaseSettings } from "./database-settings-schema";
import { findProperty } from "./mcp-properties";
import { requirePage, spaceRole } from "./permissions";
import { requireUnlocked } from "./journal-extras";
import { requirePlaintext, requirePlaintextSpace } from "./e2ee-server";
import { spaceColorSchema } from "./space-appearance";
import { storedDescendants } from "./subspaces";
import { ct } from "./content-locale";
import type { Field, Filter, FilterGroup, FilterNode, Identity, Page, Space, View } from "./types";
import { hasSortByChoice, sortByOf } from "./sort-by";

export type StructureTool = {
  name: string;
  title: string;
  description: string;
  input: z.ZodObject;
  write: boolean;
  destructive?: boolean;
  run: (user: Identity, args: never) => unknown;
};

// ---- Views ----

// The layouts set_view creates. Sprint boards and flashcard views come with
// the sprint and flashcard settings of a database and are set up in Flowplan.
export const VIEW_LAYOUTS = ["table", "board", "calendar", "gallery", "list", "timeline", "form", "chart", "feed", "checklist"] as const;
const MAX_VIEWS = 30;
// Settings that only one layout uses.
const LAYOUT_SETTINGS: Record<string, readonly View["type"][]> = {
  calendar: ["calendar"],
  timeline: ["timeline"],
  gallery: ["gallery"],
  chart: ["chart"],
  feed: ["feed"],
  checklist: ["checklist"],
  tree: ["table"],
  wrapCells: ["table"],
  wrapColumns: ["table"],
  zebra: ["table"],
  tableStyle: ["table"],
  frozenColumns: ["table"],
  pageSize: ["table"],
  contentMark: ["table"],
  tintColumns: ["board"],
};
// Property references inside the layouts' settings (shown by name, given by
// name or ID).
const REFERENCES: Record<string, { one: string[]; many: string[] }> = {
  timeline: { one: ["milestoneField", "dependencyField", "hierarchyField", "colorField"], many: ["labelFields"] },
  calendar: { one: ["colorField"], many: [] },
  chart: { one: ["xField", "yField", "seriesField", "targetField"], many: [] },
  gallery: { one: ["fieldId"], many: [] },
  checklist: { one: [], many: ["meta"] },
};

const property = z.string().min(1).max(500);
const condition = z.object({
  property: property.describe("Property name or ID"),
  op: z.enum(filterOperators).describe("Operator; which fit a property depends on its type (the error lists them)"),
  value: z.union([z.string().max(500), z.number(), z.boolean()]).optional().describe("The value: text, number, YYYY-MM-DD, an option, a person (e-mail or name), a record ID (a relation, or a rollup that lists records); for in_relative/not_in_relative a range such as today, this_week, past_days; date comparisons (eq, neq, before, after, on_or_before, on_or_after, between) also take a moving date, worked out anew every day: @today, @yesterday, @tomorrow, @today+7, @today-30, @week_start, @week_end, @month_start, @month_end, @year_start, @year_end"),
  values: z.array(z.string().max(500)).max(100).optional().describe("any_of, none_of, all_of: the values. On a multiselect with the tags as options a tag matches the tags below it too (\"Health\" matches \"Health/Skin/Eczema\"); eq/neq stay exact. On a select or multiselect with `optionSections`, \"@section:<name or id>\" (here or as `value` of eq/neq) stands for every option of that section, also those added later"),
  to: z.string().max(500).optional().describe("between: the upper bound (a moving date too)"),
  days: z.number().int().min(1).max(36600).optional().describe("past_days/next_days: the number of days"),
  timeZone: z.string().max(100).optional().describe("Relative dates: IANA time zone (default UTC)"),
});
type ConditionIn = z.infer<typeof condition>;
type GroupIn = { join: "and" | "or"; rules: (ConditionIn | GroupIn)[] };
const group: z.ZodType<GroupIn> = z.lazy(() =>
  z.object({
    join: z.enum(["and", "or"]),
    rules: z.array(z.union([condition, group])).max(50),
  }),
);
const settings = z.object({
  tree: z.boolean().optional().describe("table: records below their parent record (subtasks); clears the grouping"),
  wrapCells: z.boolean().optional().describe("table: cells show their whole content"),
  wrapColumns: z
    .array(z.object({ property, wrap: z.boolean() }))
    .max(80)
    .nullable()
    .optional()
    .describe("table: single columns (name or ID) that differ from wrapCells; null: none"),
  zebra: z.boolean().optional().describe("table: every other row lightly shaded (default false)"),
  tableStyle: z.enum(["classic", "minimal"]).optional().describe("table: classic (framed, shaded header and group rows; default) or minimal (no frame, no column dividers, no shading; rows keep a light divider)"),
  frozenColumns: z
    .array(property)
    .max(80)
    .nullable()
    .optional()
    .describe("table: properties (name or ID) frozen at the left while the table scrolls sideways, shown first and still editable; [] none; null: the first column (default)"),
  pageSize: z
    .union([z.literal(20), z.literal(50), z.literal(100), z.literal(200)])
    .nullable()
    .optional()
    .describe("table: records per page with page navigation; null: load more while scrolling (default)"),
  contentMark: z.boolean().optional().describe("table: a mark in the title cell of records with content (default true)"),
  tintColumns: z.boolean().optional().describe("board: columns lightly tinted with their option's colour (default true)"),
  recordOpen: z.enum(["center", "side", "full"]).optional().describe("How records open"),
  sidePanel: z.enum(["beside", "over"]).optional().describe("Side panel beside the view or over it"),
  hideEmptyGroups: z.boolean().optional(),
  groupSort: z.enum(["manual", "asc", "desc"]).optional().describe("Order of the groups"),
  calendar: calendarSchema.partial().optional().describe("calendar: mode (month, week, day), overview (true with mode week: the week overview without an hour grid), timeZone, weekStart, showWeekends, weekNumbers, colorField (a select or multiselect property, name or ID, whose option colours the records; empty: none)"),
  timeline: timelineSchema.partial().optional().describe("timeline: scale, showWeekends, dependencyField, milestoneField, labelFields … (properties by name or ID)"),
  gallery: z
    .object({
      cover: z.enum(GALLERY_COVERS).optional().describe("none, document (first image in the content), field (a files property), record (the record cover), auto (the cover, else the first image in the content; new galleries)"),
      fieldId: z.string().max(500).optional().describe("cover field: the files property (name or ID)"),
      fit: z.enum(["cover", "contain"]).optional(),
      size: z.enum(["small", "medium", "large"]).optional(),
    })
    .optional()
    .describe("gallery: cover, fit, size"),
  chart: chartSchema.partial().optional().describe("chart: kind, xField, yField, aggregate, dateBucket … (properties by name or ID)"),
  feed: feedSchema.partial().optional().describe("feed: content, showAuthor, showDate, showComments, columns (1 or 2)"),
  checklist: z
    .object({
      meta: z.array(z.string().max(500)).max(CHECKLIST_META_MAX).optional().describe("Properties shown small under each title (name or ID), e.g. quantity, due date, assignee"),
      completed: z.enum(["group", "end"]).optional().describe("Done records folded at the end of each group (default) or of the whole view"),
    })
    .optional()
    .describe("checklist (task databases only: a done checkbox or status): meta, completed; groupBy takes a select property"),
});
type SettingsIn = z.infer<typeof settings>;
export const setViewInput = z.object({
  databaseId: z.uuid().describe("Page ID of the database"),
  view: z.string().min(1).max(500).optional().describe("ID or name of the view to change or delete (read_page or query_database list them); without it a new view"),
  delete: z.boolean().optional().describe("true: delete the view (the records stay)"),
  name: z.string().trim().min(1).max(100).optional(),
  description: z.string().trim().max(DESCRIPTION_MAX).optional().describe("What the view is for, shown at its tab (empty removes it)"),
  type: z.enum(VIEW_LAYOUTS).optional().describe("Layout; default for a new view: table"),
  position: z.number().int().min(1).max(MAX_VIEWS).optional().describe("Place among the view tabs: 1 = first"),
  default: z.boolean().optional().describe("Opens first when the database opens"),
  groupBy: property.nullable().optional().describe("Property to group by (board: the columns); null removes the grouping"),
  subGroupBy: property.nullable().optional().describe("Second level (board: swimlanes); null removes it"),
  dateProperty: property.nullable().optional().describe('calendar, timeline: the date property; null = the first one. A calendar may also use a formula with the format "date" (its entries are then placed by the computed date and cannot be moved)'),
  endDateProperty: property.nullable().optional().describe("calendar, timeline: the end date property; null = none"),
  filters: z.array(condition).max(30).nullable().optional().describe("Conditions that all must hold (replaces the filters; null or [] removes them)"),
  filterGroup: group.nullable().optional().describe("Instead of filters: nested groups {join: and|or, rules: [conditions or groups]}"),
  sorts: z
    .array(
      z.object({
        property,
        direction: z.enum(["asc", "desc"]),
        by: z
          .enum(["options", "name"])
          .optional()
          .describe("Select and multi-select only: options = the options' order, as the board columns (default); name = alphabetical"),
      }),
    )
    .max(20)
    .nullable()
    .optional()
    .describe("Sort order (replaces it; null or [] removes it)"),
  properties: z.array(property).max(80).optional().describe("The visible properties in their order; the others are hidden in this view (the title stays visible)"),
  settings: settings.optional(),
});
type SetViewArgs = z.infer<typeof setViewInput>;

const fold = (text: string) => text.trim().toLocaleLowerCase();
function findView(views: View[], key: string) {
  const byId = views.find((v) => v.id === key);
  if (byId) return byId;
  const named = views.filter((v) => fold(v.name) === fold(key));
  if (named.length === 1) return named[0];
  const list = views.map((v) => `${v.name} (${v.id})`).join(", ");
  if (named.length > 1) throw new HttpError(409, `Mehrere Ansichten heißen „${key}“. Nenne die ID: ${list}.`);
  throw new HttpError(404, `Die Ansicht „${key}“ gibt es in dieser Datenbank nicht. Vorhanden: ${list}.`);
}

// A view as read_page, query_database and set_view show it: properties by
// name; conditions and sorts on properties the reader cannot read are left
// out (only counted).
export function viewInfo(view: View, fields: Field[]) {
  const name = (id?: string) => (id ? fields.find((f) => f.id === id)?.name : undefined);
  const readable = new Set(fields.map((f) => f.id));
  let hidden = 0;
  const conditionOut = (f: Filter) => {
    if (!readable.has(f.field)) {
      hidden++;
      return null;
    }
    return {
      property: name(f.field),
      op: f.op,
      ...(f.value !== "" ? { value: f.value } : {}),
      ...(f.values?.length ? { values: f.values } : {}),
      ...(f.to ? { to: f.to } : {}),
      ...(f.days !== undefined ? { days: f.days } : {}),
      ...(f.timeZone ? { timeZone: f.timeZone } : {}),
    };
  };
  const groupOut = (g: FilterGroup): unknown => ({
    join: g.join,
    rules: g.rules.flatMap((r) => {
      const out = r.kind === "group" ? groupOut(r) : conditionOut(r);
      return out ? [out] : [];
    }),
  });
  const filters = (view.filters || []).flatMap((f) => {
    const out = conditionOut(f);
    return out ? [out] : [];
  });
  const filterGroup = view.filterGroup ? groupOut(view.filterGroup) : undefined;
  const sorts = (view.sorts || []).filter((s) => readable.has(s.field)).map((s) => ({ property: name(s.field), direction: s.direction, ...(hasSortByChoice(fields.find((f) => f.id === s.field)) ? { by: sortByOf(s) } : {}) }));
  const order = view.fieldOrder || [];
  const at = (id: string) => (order.includes(id) ? order.indexOf(id) : 999);
  const hiddenInView = new Set((view.hiddenFields || []).filter((id) => id !== fields[0]?.id));
  const visible = [...fields].sort((a, b) => at(a.id) - at(b.id)).filter((f) => !hiddenInView.has(f.id)).map((f) => f.name);
  const named = (config: Record<string, unknown> | undefined, kind: string) => {
    if (!config) return undefined;
    const out: Record<string, unknown> = { ...config };
    for (const key of REFERENCES[kind]?.one ?? []) if (typeof out[key] === "string") out[key] = name(out[key] as string) ?? "(hidden)";
    for (const key of REFERENCES[kind]?.many ?? [])
      if (Array.isArray(out[key])) out[key] = (out[key] as string[]).map((id) => name(id) ?? "(hidden)");
    if (kind === "chart" && Array.isArray(out.measures))
      out.measures = (out.measures as { field: string; aggregate: string }[]).map((m) => ({ ...m, field: name(m.field) ?? "(hidden)" }));
    return out;
  };
  const extra = {
    ...(view.tree ? { tree: true } : {}),
    ...(view.wrapCells ? { wrapCells: true } : {}),
    ...(view.type === "table" && view.wrapFields
      ? { wrapColumns: Object.entries(view.wrapFields).filter(([id]) => readable.has(id)).map(([id, wrap]) => ({ property: name(id), wrap })) }
      : {}),
    ...(view.type === "table" && view.zebra ? { zebra: true } : {}),
    ...(view.type === "table" && view.tableStyle === "minimal" ? { tableStyle: "minimal" } : {}),
    ...(view.type === "table" && view.frozenFields ? { frozenColumns: view.frozenFields.filter((id) => readable.has(id)).map((id) => name(id)) } : {}),
    ...(view.type === "table" && view.pageSize ? { pageSize: view.pageSize } : {}),
    ...(view.type === "table" && view.contentMark === false ? { contentMark: false } : {}),
    ...(view.type === "board" && view.tintColumns === false ? { tintColumns: false } : {}),
    ...(view.recordOpen ? { recordOpen: view.recordOpen } : {}),
    ...(view.sidePanel ? { sidePanel: view.sidePanel } : {}),
    ...(view.groupSettings ? { hideEmptyGroups: view.groupSettings.hideEmpty, groupSort: view.groupSettings.sort } : {}),
    ...(view.calendar ? { calendar: named(view.calendar, "calendar") } : {}),
    ...(view.timeline ? { timeline: named(view.timeline, "timeline") } : {}),
    ...(view.gallery ? { gallery: named(view.gallery, "gallery") } : {}),
    ...(view.chart ? { chart: named(view.chart, "chart") } : {}),
    ...(view.feed ? { feed: view.feed } : {}),
    ...(view.checklist ? { checklist: named(view.checklist, "checklist") } : {}),
  };
  return {
    id: view.id,
    name: view.name,
    ...(view.description ? { description: view.description } : {}),
    type: view.type,
    ...(view.default ? { default: true } : {}),
    ...(view.groupBy ? { groupBy: name(view.groupBy) ?? "(hidden)" } : {}),
    ...(view.subGroupBy ? { subGroupBy: name(view.subGroupBy) ?? "(hidden)" } : {}),
    ...(view.dateField ? { dateProperty: name(view.dateField) ?? "(hidden)" } : {}),
    ...(view.endDateField ? { endDateProperty: name(view.endDateField) ?? "(hidden)" } : {}),
    ...(filters.length ? { filters } : {}),
    ...(filterGroup ? { filterGroup } : {}),
    ...(hidden ? { hiddenConditions: hidden } : {}),
    ...(sorts.length ? { sorts } : {}),
    properties: visible,
    ...(Object.keys(extra).length ? { settings: extra } : {}),
  };
}

async function people(workspaceId: string) {
  return await all<{ id: string; name: string; email: string }>(
    "SELECT u.id,u.name,u.email FROM users u JOIN members m ON m.user_id=u.id WHERE m.workspace_id=?",
    workspaceId,
  );
}
type Context = { fields: Field[]; members: { id: string; name: string; email: string }[]; settings?: DatabaseSettings };

function filterFrom(input: ConditionIn, ctx: Context): Filter {
  const field = findProperty(ctx.fields, input.property);
  const ops = operatorsFor(field);
  if (!ops.includes(input.op))
    throw new HttpError(400, `Der Operator „${input.op}“ passt nicht zur Eigenschaft „${field.name}“ (${field.type}). Möglich: ${ops.join(", ")}.`);
  // People by e-mail or name, as in create_record.
  const person = (value: string) => {
    if (!["person", "created_by", "updated_by"].includes(field.type) || !value) return value;
    const wanted = fold(value);
    return ctx.members.find((m) => m.id === value || fold(m.email) === wanted || fold(m.name) === wanted)?.id ?? value;
  };
  // A section of the options by name or id (#2144), stored by its id.
  const choice = (value: string) => {
    if (!isSectionValue(value) || !hasOwnOptions(field)) return value;
    const key = value.slice(sectionValue("").length);
    const section = field.optionSections?.find((s) => s.id === key) ?? field.optionSections?.find((s) => foldSectionName(s.name) === foldSectionName(key));
    if (!section)
      throw new HttpError(404, `Den Abschnitt „${key}“ gibt es in „${field.name}“ nicht. Vorhanden: ${(field.optionSections || []).map((s) => s.name).join(", ") || "–"}.`);
    return sectionValue(section.id);
  };
  const relative = input.op === "in_relative" || input.op === "not_in_relative";
  const value = input.value === undefined ? "" : String(input.value);
  if (relative && !Object.hasOwn(relativeDateNames, value))
    throw new HttpError(400, `Ein relativer Datumsfilter braucht einen Zeitraum: ${Object.keys(relativeDateNames).join(", ")}.`);
  // Moving dates (#1863, lib/moving-dates.ts).
  if (dateTypes.includes(field.type) && [value, input.to].some((v) => v?.startsWith("@") && !isMovingDate(v)))
    throw new HttpError(400, `Unbekannter beweglicher Datumswert. Möglich: ${[...MOVING_DATES, "@today+N", "@today-N"].join(", ")}.`);
  const zoned = relative || usesMovingDate({ op: input.op, value, to: input.to }, field);
  return {
    field: field.id,
    op: input.op,
    value: choice(person(value)),
    ...(input.values ? { values: input.values.map((v) => choice(person(v))) } : {}),
    ...(input.to !== undefined ? { to: input.to } : {}),
    ...(input.days !== undefined ? { days: input.days } : {}),
    ...(zoned ? { timeZone: input.timeZone || "UTC" } : input.timeZone ? { timeZone: input.timeZone } : {}),
  };
}
function groupFrom(input: GroupIn, ctx: Context): FilterGroup {
  return {
    kind: "group",
    join: input.join,
    rules: input.rules.map((r): FilterNode => ("rules" in r ? groupFrom(r as GroupIn, ctx) : { kind: "condition", ...filterFrom(r as ConditionIn, ctx) })),
  };
}

// Conditions on properties the person cannot read stay in the view when they
// change its filters (they are the view owner's, the server keeps them only
// unchanged): joined with "and" to the new ones. One inside an "or" group
// cannot be carried over that way.
function hiddenConditions(view: View | undefined, stored: Field[], readable: Set<string>) {
  const kept: Filter[] = [];
  if (!view) return kept;
  const hidden = (f: Filter) => !readable.has(f.field) && stored.some((s) => s.id === f.field);
  for (const f of view.filters || []) if (hidden(f)) kept.push(f);
  const walk = (g: FilterGroup, underOr: boolean) => {
    for (const r of g.rules) {
      if (r.kind === "group") walk(r, underOr || (g.join === "or" && g.rules.length > 1));
      else if (hidden(r)) {
        if (underOr || (g.join === "or" && g.rules.length > 1))
          throw new HttpError(409, "Diese Ansicht filtert in einer Oder-Gruppe nach Eigenschaften, die du nicht sehen kannst. Ändere ihre Filter in Flowplan.");
        const { kind: _kind, ...plain } = r;
        kept.push(plain);
      }
    }
  };
  if (view.filterGroup) walk(view.filterGroup, false);
  return kept;
}

function assertLayoutSettings(type: View["type"], input: SettingsIn | undefined) {
  for (const [key, value] of Object.entries(input ?? {})) {
    const layouts = LAYOUT_SETTINGS[key];
    if (value !== undefined && layouts && !layouts.includes(type))
      throw new HttpError(400, `Die Einstellung „${key}“ passt nicht zur Darstellung „${type}“ (nur ${layouts.join(", ")}).`);
  }
}
function resolveReferences(config: Record<string, unknown>, kind: string, fields: Field[]) {
  for (const key of REFERENCES[kind]?.one ?? []) if (typeof config[key] === "string") config[key] = findProperty(fields, config[key] as string).id;
  for (const key of REFERENCES[kind]?.many ?? []) if (Array.isArray(config[key])) config[key] = (config[key] as string[]).map((k) => findProperty(fields, k).id);
  if (kind === "chart" && Array.isArray(config.measures))
    config.measures = (config.measures as { field: string; aggregate: string }[]).map((m) => ({ ...m, field: findProperty(fields, m.field).id }));
  return config;
}
const dateProperties = (fields: Field[]) => fields.filter((f) => f.type === "date");

// The view after the change, as the view settings would store it.
function changedView(args: SetViewArgs, old: View | undefined, ctx: Context, stored: Field[]): View {
  const { fields } = ctx;
  const readable = new Set(fields.map((f) => f.id));
  const type: View["type"] = args.type ?? old?.type ?? "table";
  assertLayoutSettings(type, args.settings);
  const next: View = old
    ? structuredClone(old)
    : { id: randomUUID(), name: args.name ?? type, type, filters: [], sorts: [], ...(type === "timeline" ? { timeline: NEW_TIMELINE } : {}), ...(type === "gallery" ? { gallery: newGallery } : {}) };
  if (args.name !== undefined) next.name = args.name;
  if (args.description !== undefined) next.description = args.description || undefined;
  if (old && args.type !== undefined && args.type !== old.type) {
    next.type = args.type;
    // A new timeline draws calm arrows, as in the "Add view" dialog.
    if (args.type === "timeline" && !next.timeline) next.timeline = NEW_TIMELINE;
    // A new gallery: the cover, else the first image (#982).
    if (args.type === "gallery" && !next.gallery) next.gallery = newGallery;
  }
  if ((type === "calendar" || type === "timeline") && !dateProperties(fields).length && (!old || old.type !== type))
    throw new HttpError(400, `Eine Ansicht „${type}“ braucht eine Datumseigenschaft; erstelle zuerst eine (add_property mit type date).`);
  const groupable = (key: string) => {
    const f = findProperty(fields, key);
    if (!canGroupField(f))
      throw new HttpError(400, `Nach „${f.name}“ (${f.type}) lässt sich nicht gruppieren. Möglich: ${fields.filter(canGroupField).map((g) => g.name).join(", ")}.`);
    return f.id;
  };
  if (args.groupBy !== undefined) {
    const id = args.groupBy === null ? undefined : groupable(args.groupBy);
    if (id !== next.groupBy) {
      next.groupBy = id;
      // As the "Group by" choice: a new grouping starts with every group open,
      // without sub-groups on the same property and without the tree.
      if (next.groupSettings) next.groupSettings = { ...next.groupSettings, collapsed: [], order: [] };
      if (!id || next.subGroupBy === id) {
        next.subGroupBy = undefined;
        next.groupLevels = undefined;
      }
      if (id) next.tree = undefined;
    }
  }
  if (args.subGroupBy !== undefined) {
    const id = args.subGroupBy === null ? undefined : groupable(args.subGroupBy);
    if (id && (!next.groupBy || id === next.groupBy)) throw new HttpError(400, "subGroupBy braucht groupBy und eine andere Eigenschaft.");
    next.subGroupBy = id;
    if (!id || next.groupLevels?.includes(id)) next.groupLevels = undefined;
  }
  // The start of a calendar may also be a formula with the format "date"
  // (#1385); the end is always a date property.
  const dateProperty = (key: string | null, start = false) => {
    if (key === null) return undefined;
    const f = findProperty(fields, key);
    if (f.type !== "date" && !(start && placeableBy(f, next)))
      throw new HttpError(400, `„${f.name}“ ist keine Datumseigenschaft. Möglich: ${dateProperties(fields).map((d) => d.name).join(", ") || "–"}.`);
    return f.id;
  };
  if (args.dateProperty !== undefined) next.dateField = dateProperty(args.dateProperty, true);
  if (args.endDateProperty !== undefined) next.endDateField = dateProperty(args.endDateProperty);
  if (args.filters !== undefined && args.filterGroup !== undefined && args.filters?.length && args.filterGroup)
    throw new HttpError(400, "Gib filters oder filterGroup an, nicht beides.");
  if (args.filters !== undefined || args.filterGroup !== undefined) {
    const kept = hiddenConditions(old, stored, readable);
    if (args.filterGroup) {
      const built = groupFrom(args.filterGroup, ctx);
      const extra = kept.map((f): FilterNode => ({ kind: "condition", ...f }));
      next.filterGroup = !extra.length
        ? built
        : built.join === "and"
          ? { ...built, rules: [...built.rules, ...extra] }
          : { kind: "group", join: "and", rules: [built, ...extra] };
      next.filters = [];
    } else {
      next.filterGroup = undefined;
      next.filters = [...(args.filters ?? []).map((f) => filterFrom(f, ctx)), ...kept];
    }
  }
  if (args.sorts !== undefined) {
    const keptSorts = (old?.sorts || []).filter((s) => !readable.has(s.field) && stored.some((f) => f.id === s.field));
    next.sorts = [
      ...(args.sorts ?? []).map((s) => {
        const f = findProperty(fields, s.property);
        // A select or multi-select: the options' order unless "name" (#1105).
        return { field: f.id, direction: s.direction, ...(hasSortByChoice(f) && s.by === "name" ? { by: "name" as const } : {}) };
      }),
      ...keptSorts,
    ];
  }
  if (args.properties !== undefined) {
    const shown = [...new Set(args.properties.map((key) => findProperty(fields, key).id))];
    const title = fields[0]?.id;
    if (title && !shown.includes(title)) shown.unshift(title);
    const before = old?.fieldOrder ?? stored.map((f) => f.id);
    next.fieldOrder = [...shown, ...before.filter((id) => !shown.includes(id)), ...stored.map((f) => f.id).filter((id) => !shown.includes(id) && !before.includes(id))];
    next.hiddenFields = [
      ...fields.filter((f) => !shown.includes(f.id)).map((f) => f.id),
      // Properties hidden from this person keep their place in the view.
      ...(old?.hiddenFields || []).filter((id) => !readable.has(id)),
    ];
  }
  if (args.default !== undefined) next.default = args.default || undefined;
  const s = args.settings;
  if (s) {
    if (s.tree !== undefined) {
      next.tree = s.tree || undefined;
      if (s.tree) {
        next.groupBy = undefined;
        next.subGroupBy = undefined;
        next.groupLevels = undefined;
      }
    }
    if (s.wrapCells !== undefined) next.wrapCells = s.wrapCells || undefined;
    if (s.wrapColumns !== undefined) {
      // Columns hidden from this person keep what they have.
      const kept = Object.entries(old?.wrapFields ?? {}).filter(([id]) => !readable.has(id));
      const given = (s.wrapColumns ?? []).map((c) => [findProperty(fields, c.property).id, c.wrap] as const);
      next.wrapFields = kept.length || given.length ? Object.fromEntries([...kept, ...given]) : undefined;
    }
    if (s.zebra !== undefined) next.zebra = s.zebra || undefined;
    if (s.tableStyle !== undefined) next.tableStyle = s.tableStyle === "minimal" ? "minimal" : undefined;
    if (s.frozenColumns !== undefined)
      next.frozenFields =
        s.frozenColumns === null
          ? undefined
          : [
              ...new Set(s.frozenColumns.map((key) => findProperty(fields, key).id)),
              // Frozen properties hidden from this person stay frozen.
              ...(old?.frozenFields || []).filter((id) => !readable.has(id)),
            ];
    if (s.pageSize !== undefined) next.pageSize = s.pageSize ?? undefined;
    if (s.contentMark !== undefined) next.contentMark = s.contentMark ? undefined : false;
    if (s.tintColumns !== undefined) next.tintColumns = s.tintColumns ? undefined : false;
    if (s.recordOpen !== undefined) next.recordOpen = s.recordOpen;
    if (s.sidePanel !== undefined) next.sidePanel = s.sidePanel;
    if (s.hideEmptyGroups !== undefined || s.groupSort !== undefined) {
      const base = next.groupSettings ?? { hideEmpty: next.type !== "board", sort: "manual" as const, collapsed: [] };
      next.groupSettings = { ...base, ...(s.hideEmptyGroups !== undefined ? { hideEmpty: s.hideEmptyGroups } : {}), ...(s.groupSort ? { sort: s.groupSort } : {}) };
    }
    if (s.calendar) {
      const { colorField, ...given } = s.calendar;
      next.calendar = { mode: "month", timeZone: "UTC", ...next.calendar, ...given };
      if (colorField) {
        const field = findProperty(fields, colorField);
        if (!timelineColorField(fields, field.id)) throw new HttpError(400, "Kalendereinträge lassen sich nur nach einer Auswahl-Eigenschaft färben.");
        next.calendar.colorField = field.id;
      } else if (colorField === "") delete next.calendar.colorField;
      // The overview belongs to the mode it was set with.
      if (s.calendar.mode && s.calendar.overview === undefined) delete next.calendar.overview;
    }
    if (s.timeline) next.timeline = { ...NEW_TIMELINE, ...next.timeline, ...resolveReferences({ ...s.timeline }, "timeline", fields) };
    if (s.gallery) {
      const given = resolveReferences({ ...s.gallery }, "gallery", fields) as Partial<NonNullable<View["gallery"]>>;
      if (given.fieldId && !fields.some((f) => f.id === given.fieldId && f.type === "files"))
        throw new HttpError(400, `Das Titelbild kommt aus einer Dateieigenschaft. Möglich: ${fields.filter((f) => f.type === "files").map((f) => f.name).join(", ") || "–"}.`);
      next.gallery = { ...defaultGallery, ...next.gallery, ...(given.fieldId && !given.cover ? { cover: "field" as const } : {}), ...given };
    }
    if (s.chart) {
      next.chart = { ...defaultChart(fields), ...next.chart, ...resolveReferences({ ...s.chart }, "chart", fields) };
      const problem = chartConfigError(next.chart, fields);
      if (problem) throw new HttpError(400, problem);
    }
    if (s.feed) next.feed = { ...defaultFeed, ...next.feed, ...s.feed };
    if (s.checklist) next.checklist = { ...next.checklist, ...(resolveReferences({ ...s.checklist }, "checklist", fields) as NonNullable<View["checklist"]>) };
  }
  // A checklist ticks the database's done property (#1050): only for task
  // databases, grouped by a select property or not at all.
  if (next.type === "checklist") {
    if (old?.type !== "checklist" && !checklistRule(stored, ctx.settings))
      throw new HttpError(400, "Eine Checkliste braucht eine Erledigt-Eigenschaft: ein Kontrollkästchen „Erledigt“ oder einen Status mit einer Option wie „Erledigt“.");
    if (next.groupBy && !checklistGroupField(fields, next))
      throw new HttpError(400, `Eine Checkliste gruppiert nach einer Auswahl-Eigenschaft. Möglich: ${groupableForChecklist(fields).map((f) => f.name).join(", ") || "–"}.`);
    next.subGroupBy = undefined;
    next.groupLevels = undefined;
  }
  // Checked as the server stores it, with a readable answer.
  const parsed = viewSchema.safeParse(next);
  if (!parsed.success)
    throw new HttpError(400, `Ungültige Ansicht: ${parsed.error.issues.map((i) => `${i.path.join(".") || "view"}: ${i.message}`).join("; ")}`);
  return next;
}

async function changeableDatabase(user: Identity, databaseId: string) {
  const page = await requirePage(user, databaseId, true);
  await requireUnlocked(user, page);
  await requirePlaintext(page);
  if (page.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
  if (page.kind !== "database") throw new HttpError(400, "Keine Datenbank.");
  return page;
}

export async function setView(user: Identity, args: SetViewArgs) {
  const page: Page = await changeableDatabase(user, args.databaseId);
  const stored = await database(page.id);
  const fields = (await readableDatabase(user, page, stored)).fields;
  const ctx: Context = { fields, members: await people(page.workspace_id), settings: await databaseSettings(page.id) };
  const old = args.view !== undefined ? findView(stored.views, args.view) : undefined;
  const answer = async (extra: Record<string, unknown>) => {
    const now = await database(page.id);
    return { ok: true, databaseId: page.id, ...extra, views: now.views.map((v) => viewInfo(v, fields)) };
  };
  if (args.delete) {
    const others = Object.entries(args).filter(([key, value]) => !["databaseId", "view", "delete"].includes(key) && value !== undefined);
    if (!old || others.length) throw new HttpError(400, "Zum Löschen nur databaseId, view und delete angeben.");
    if (stored.views.length < 2) throw new HttpError(400, "Die letzte Ansicht einer Datenbank lässt sich nicht löschen.");
    await save(user, page, stored.version, fields, stored.views.filter((v) => v.id !== old.id));
    return await answer({ deleted: { id: old.id, name: old.name, type: old.type } });
  }
  if (!old && stored.views.length >= MAX_VIEWS) throw new HttpError(400, `Eine Datenbank hat höchstens ${MAX_VIEWS} Ansichten.`);
  if (old && !Object.entries(args).some(([key, value]) => !["databaseId", "view"].includes(key) && value !== undefined))
    throw new HttpError(400, "Nichts zu ändern: gib name, type, Filter, Sortierung, Gruppierung, Eigenschaften oder Einstellungen an.");
  const next = changedView(args, old, ctx, stored.fields);
  let views = old ? stored.views.map((v) => (v.id === old.id ? next : v)) : [...stored.views, next];
  if (args.position !== undefined) {
    views = views.filter((v) => v.id !== next.id);
    views.splice(Math.min(args.position - 1, views.length), 0, next);
  }
  // One view opens first.
  if (next.default) views = views.map((v) => (v.id === next.id ? v : { ...v, default: undefined }));
  await save(user, page, stored.version, fields, views);
  const saved = (await database(page.id)).views.find((v) => v.id === next.id)!;
  return await answer({ view: viewInfo(saved, fields) });
}
// The command the view settings send: the properties as this person sees
// them (the server keeps the hidden ones), the views as they are to be.
async function save(user: Identity, page: Page, version: number, fields: Field[], views: View[]) {
  await command(user, { action: "database.update", pageId: page.id, version, fields: structuredClone(fields), views });
}

// ---- Spaces ----

const spaceIcon = z
  .string()
  .trim()
  .min(1)
  .max(30)
  .refine((icon) => !icon.startsWith("data:"), "An emoji or an icon name")
  .describe("An emoji (or a built-in icon name such as folder, book, star)");
export const createSpaceInput = z.object({
  workspaceId: z.uuid().describe("Workspace ID from list_workspaces"),
  name: z.string().trim().min(1).max(200),
  icon: spaceIcon.optional(),
  iconColor: spaceColorSchema.optional(),
  library: z.boolean().optional().describe("Show it as a library of books (get_library)"),
  parentId: z.uuid().optional().describe("Space to create it in (a sub-space; inherits its access unless private)"),
  private: z.boolean().optional().describe("Only you (and who you invite in Flowplan) see it; default: the team (or the parent's people)"),
});
export const updateSpaceInput = z.object({
  spaceId: z.uuid().describe("Space ID from list_workspaces"),
  name: z.string().trim().min(1).max(200).optional(),
  icon: spaceIcon.optional(),
  iconColor: spaceColorSchema.optional(),
  library: z.boolean().optional(),
});

async function spaceAnswer(user: Identity, spaceId: string) {
  const s = (await one<Space & { library?: number; icon_color?: string }>("SELECT * FROM spaces WHERE id=?", spaceId))!;
  return {
    ok: true,
    spaceId: s.id,
    workspaceId: s.workspace_id,
    name: s.name,
    icon: s.icon,
    ...(s.icon_color && s.icon_color !== "none" ? { iconColor: s.icon_color } : {}),
    library: !!s.library,
    private: s.visibility === "private",
    parentId: s.parent_id ?? null,
    role: (await spaceRole(user, s)) || undefined,
  };
}

export async function createSpace(user: Identity, args: z.infer<typeof createSpaceInput>) {
  const id = await transaction(async () => {
    const { id } = (await command(
      user,
      {
        action: "space.create",
        workspaceId: args.workspaceId,
        name: args.name,
        ...(args.icon ? { icon: args.icon } : {}),
        ...(args.iconColor ? { iconColor: args.iconColor } : {}),
        ...(args.parentId ? { parentId: args.parentId } : {}),
        private: !!args.private,
      },
      true,
    )) as { id: string };
    // "Als Bibliothek anzeigen" is a setting of the space, as in its dialog.
    if (args.library) {
      const s = (await one<Space & { version: number }>("SELECT * FROM spaces WHERE id=?", id))!;
      await command(user, { action: "space.update", spaceId: id, name: s.name, private: s.visibility === "private", library: true, version: s.version }, true);
    }
    return id;
  }, user);
  return await spaceAnswer(user, id);
}

export async function updateSpace(user: Identity, args: z.infer<typeof updateSpaceInput>) {
  if (args.name === undefined && args.icon === undefined && args.iconColor === undefined && args.library === undefined)
    throw new HttpError(400, "Nichts zu ändern: gib name, icon, iconColor oder library an.");
  const s = await one<Space & { version: number; deleted_at?: string | null }>("SELECT * FROM spaces WHERE id=?", args.spaceId);
  // Spaces this person cannot see are not found, like everywhere in MCP.
  if (!s || s.deleted_at || !(await spaceRole(user, s))) throw new HttpError(404, "Bereich nicht gefunden.");
  await requirePlaintextSpace(s);
  await command(user, {
    action: "space.update",
    spaceId: s.id,
    name: args.name ?? s.name,
    // What the dialog sends along unchanged: who sees the space.
    private: s.visibility === "private",
    ...(args.icon !== undefined ? { icon: args.icon } : {}),
    ...(args.iconColor !== undefined ? { iconColor: args.iconColor } : {}),
    ...(args.library !== undefined ? { library: args.library } : {}),
    version: s.version,
  });
  return await spaceAnswer(user, s.id);
}

export const duplicateSpaceInput = z.object({
  spaceId: z.uuid().describe("Space ID from list_workspaces (a sub-space too)"),
  name: z.string().trim().min(1).max(500).optional().describe("Name of the copy; default: the name with \"(Kopie)\" or \"(copy)\""),
  private: z.boolean().optional().describe("Only you see the copy (default true, as in Flowplan's dialog); false: the team (a sub-space: the parent's people)"),
});

// "Duplicate space" in the space's settings: the same command, so the same
// rights (managers of the space, editors of the workspace) and the same copy
// – its pages, databases, records and attachments, and its sub-spaces with
// theirs, as far as this person sees them.
export async function duplicateSpaceTool(user: Identity, args: z.infer<typeof duplicateSpaceInput>) {
  const s = await one<Space & { version: number; deleted_at?: string | null }>("SELECT * FROM spaces WHERE id=?", args.spaceId);
  if (!s || s.deleted_at || !(await spaceRole(user, s))) throw new HttpError(404, "Bereich nicht gefunden.");
  await requirePlaintextSpace(s);
  const { id, pages } = (await command(user, {
    action: "space.duplicate",
    spaceId: s.id,
    version: s.version,
    name: args.name ?? `${s.name.slice(0, 492)} ${ct("(Kopie)", "(copy)")}`,
    visibility: args.private === false ? "team" : "private",
  })) as { id: string; pages: number };
  return { ...(await spaceAnswer(user, id)), pages, subSpaces: (await storedDescendants(id)).length };
}

// ---- Tools ----

export const structureTools: StructureTool[] = [
  {
    name: "set_view",
    title: "Create, change or delete a database view",
    description:
      `Creates a view of a database (without \`view\`), changes one (\`view\`: ID or name from read_page or query_database) or deletes one (\`delete: true\`; the records stay), as the view settings in Flowplan do. Layouts: ${VIEW_LAYOUTS.join(", ")}. Set name, layout, group by (board: columns) and sub-group (board: swimlanes), the date and end date property of a calendar or timeline, filters (all must hold) or a filterGroup (nested and/or groups), sorts, the visible properties in their order, position among the tabs, default, and per-layout settings. Properties by name or ID; the error lists the valid properties, operators and layouts. Only what you pass changes. Conditions on properties you cannot read stay as they are. Needs edit rights on the database; not for locked or encrypted databases; at most ${MAX_VIEWS} views. Answers the view and all views of the database.`,
    input: setViewInput,
    write: true,
    // Replaces filters and sorts, deletes views.
    destructive: true,
    run: setView as StructureTool["run"],
  },
  {
    name: "create_space",
    title: "Create a space",
    description:
      "Creates a space in a workspace, like \"New space\" in Flowplan: name, icon (emoji), shown as a library or not, for the team or private, optionally inside another space (a sub-space, at most three levels). Needs editor rights in the workspace (not as a guest) and, for a sub-space, edit rights in the parent space. Encrypted spaces are created in Flowplan. Answers the new space's ID for create_page.",
    input: createSpaceInput,
    write: true,
    run: createSpace as StructureTool["run"],
  },
  {
    name: "update_space",
    title: "Change a space",
    description:
      "Changes a space's name, icon or library setting, like its settings in Flowplan. Who sees it stays as it is. Needs the right to manage the space (its owners and the workspace's owners); not for encrypted spaces.",
    input: updateSpaceInput,
    write: true,
    run: updateSpace as StructureTool["run"],
  },
  {
    name: "duplicate_space",
    title: "Duplicate a space",
    description:
      "Copies a space, like \"Duplicate space\" in its settings in Flowplan: all its active pages, databases, records and attachments as independent copies (links between them point into the copy), and its sub-spaces with their pages, as far as you can see them, at the same place in the tree. The copy goes right after the original (a sub-space's copy into the same parent space). Comments, history, shares and the trash are not copied; copied forms start switched off. Use it to make a new space from a template space. Needs the right to manage the space (its owners and the workspace's owners) and editor rights in the workspace; not for encrypted spaces. Answers the new space's ID and how many pages and sub-spaces it has.",
    input: duplicateSpaceInput,
    write: true,
    run: duplicateSpaceTool as StructureTool["run"],
  },
];
