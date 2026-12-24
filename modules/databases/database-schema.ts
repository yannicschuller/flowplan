import { timelineSchema } from "@/modules/database-model/database-timeline";
import { calendarSchema } from "@/modules/database-model/database-calendar";
import { eventTextSchema } from "@/modules/database-model/calendar-event-text";
import { gallerySchema } from "@/modules/database-model/database-gallery";
import { feedSchema } from "@/modules/database-model/database-feed";
import { checklistSchema } from "@/modules/shared/checklist-schema";
import { chartSchema } from "@/modules/database-model/database-chart";
import { flowletPlacementSchema } from "@/modules/shared/flowlet-surfaces";
import { studyViewSchema } from "@/modules/shared/study-schema";
import { filterSchema, filterGroupSchema } from "@/modules/database-model/database-filters";
import { z } from "zod";
import { OPTION_COLORS } from "@/modules/database-model/option-colors";
import { LINK_DISPLAYS } from "@/modules/database-model/cell-links";
import { MAX_ORDERED_ROWS } from "@/modules/database-model/row-order";
import { COLUMN_MAX, COLUMN_MIN } from "./column-widths";
import { LIST_TITLE_MAX, LIST_TITLE_MIN } from "./list-title-width";
import { rollupAggregates } from "@/modules/database-model/rollups";
import { calculationsSchema } from "./database-summary";
import { pickerFilterSchema } from "@/modules/database-model/relation-default-filter";
import { fieldDefaultSchema } from "@/modules/database-model/field-defaults";
const str = z.string().min(1).max(500);
// Field-level permissions (modules/record-access/field-access.ts).
const accessRule = z.union([
  z.enum(["all", "editors", "owners"]),
  z.object({ groups: z.array(z.string().min(1).max(100)).min(1).max(50) }),
]);
export const fieldAccess = z.object({
  read: accessRule.optional(),
  write: accessRule.optional(),
});
export const field = z.object({
  id: str,
  name: str,
  type: z.enum([
    "text",
    "number",
    "date",
    "select",
    "multiselect",
    "checkbox",
    "url",
    "email",
    "phone",
    "checklist",
    "person",
    "relation",
    "rollup",
    "formula",
    "created_at",
    "updated_at",
    "created_by",
    "updated_by",
    "files",
    "id",
    "progress",
    "time",
    "sprint",
    "aliases",
    "sla",
    "last_contact",
    "next_step",
  ]),
  // Up to 100 own options; a property with the workspace's tags as its
  // options (`tagOptions`) mirrors all tags (modules/databases/tag-fields.ts).
  options: z.array(z.string().max(100)).max(1000).optional(),
  tagOptions: z.boolean().optional(),
  // A colour per option (#242, modules/database-model/option-colors.ts).
  optionColors: z
    .record(z.string().max(100), z.enum(OPTION_COLORS))
    .refine((colors) => Object.keys(colors).length <= 1000)
    .optional(),
  formula: z.string().max(2000).optional(),
  relationPage: z.string().optional(),
  // "Filter beim Auswählen" (#1709, modules/database-model/relation-default-filter.ts).
  pickerFilter: pickerFilterSchema
    .optional()
    .describe(
      "Since 0.17.0 (#1709), relations only: the conditions the record picker opens with, all of which must match; people can change them while choosing. `field` is a property ID of the linked database. Conditions that do not fit it, or on properties you may not see, are left out without an error. Another `relationPage` drops the conditions set before.",
    ),
  relationField: z.string().optional(),
  rollupField: z.string().optional(),
  aggregate: z.enum(rollupAggregates).optional(),
  rollupDisplay: z.enum(["number", "bar", "ring", "rating"]).optional(),
  rollupMax: z.number().positive().finite().max(1e15).optional(),
  format: z.string().max(40).optional(),
  timeFormat: z.enum(["24", "12"]).optional(),
  // Date properties without a time of day (#327).
  noTime: z.boolean().optional(),
  // Person properties with several people (#535).
  multiPerson: z.boolean().optional(),
  decimals: z.number().int().min(0).max(10).optional(),
  // Own unit of a number property (#522), e.g. "kg": at most 12 characters,
  // no control characters.
  unit: z
    .string()
    .trim()
    .max(12, "Einheit: höchstens 12 Zeichen.")
    .regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]*$/u, "Einheit: keine Steuerzeichen.")
    .optional(),
  parent: z.boolean().optional(),
  parentField: z.string().max(500).optional(),
  doneField: z.string().max(500).optional(),
  doneValues: z.array(z.string().max(100)).max(50).optional(),
  estimateField: z.string().max(500).optional(),
  prefix: z.string().regex(/^[A-Z][A-Z0-9]{0,9}$/, "Präfix: Großbuchstaben und Ziffern, z. B. WEB.").optional(),
  // AI property (modules/ai/database-fields.ts checks it further).
  ai: z
    .object({
      prompt: z.string().trim().min(1).max(2000),
      auto: z.boolean().optional(),
      autoBy: z.string().max(100).optional(),
    })
    .optional(),
  access: fieldAccess.optional(),
  // "Standardwert" (#411, modules/database-model/field-defaults.ts): what a new record gets
  // when it has no value for the property.
  defaultValue: fieldDefaultSchema.optional(),
  // "Pflichtfeld" (#443, modules/database-model/field-required.ts): new records get a value
  // where one can be found, and the value cannot be cleared.
  required: z.boolean().optional(),
  // "Als Symbol" (#1079, modules/database-model/cell-links.ts): URL properties and formulas
  // with the format "Link" show an icon instead of the address.
  linkDisplay: z.enum(LINK_DISPLAYS).optional(),
  // "In Suche einbeziehen" (#1170): false leaves the property out of the
  // search.
  searchable: z.boolean().optional(),
});
export const view = z
  .object({
    id: str,
    name: str,
    type: z.enum([
      "table",
      "board",
      "calendar",
      "gallery",
      "list",
      "timeline",
      "form",
      "chart",
      "feed",
      "sprint",
      // Flashcards (docs/specs/flashcards.md): the deck's overview and session.
      "study",
      // A task database as a checklist (#1050, modules/database-model/checklist-view.ts).
      "checklist",
      // A Flowlet's block over the view's records (#1318,
      // modules/shared/flowlet-surfaces.ts); `flowlet` names it.
      "flowlet",
    ]),
    flowlet: flowletPlacementSchema.optional(),
    chart: chartSchema.optional(),
    checklist: checklistSchema.optional(),
    study: studyViewSchema.optional(),
    feed: feedSchema.optional(),
    gallery: gallerySchema.optional(),
    timeline: timelineSchema.optional(),
    calendar: calendarSchema.optional(),
    filters: z.array(filterSchema).max(30),
    filterGroup: filterGroupSchema.optional(),
    sorts: z
      .array(z.object({ field: str, direction: z.enum(["asc", "desc"]), by: z
            .enum(["options", "name"])
            .optional()
            .describe(
              "Since 0.14.3 (#1105): a sort by a select or multi-select orders by the options' order (`options`, the default) or alphabetically by their names (`name`; sorts from before 0.14.3 have it). Ignored for other properties.",
            ) }))
      .max(20),
    groupBy: z.string().optional(),
    // Opens first when the database is opened (otherwise the first view).
    default: z.boolean().optional(),
    tree: z.boolean().optional(),
    wip: z
      .record(z.string().max(2000), z.object({ max: z.number().int().min(1).max(999), lock: z.boolean().optional() }))
      .refine((limits) => Object.keys(limits).length <= 100)
      .optional(),
    subGroupBy: z.string().max(200).optional(),
    groupLevels: z.array(z.string().max(200)).max(3).optional(),
    groupSettings: z
      .object({
        hideEmpty: z.boolean(),
        sort: z.enum(["manual", "asc", "desc"]),
        collapsed: z
          .array(z.string().max(2000))
          .max(1000)
          .refine((keys) => new Set(keys).size === keys.length),
        order: z
          .array(z.string().max(2000))
          .max(1000)
          .refine((keys) => new Set(keys).size === keys.length)
          .optional(),
        hidden: z
          .array(z.string().max(2000))
          .max(1000)
          .refine((keys) => new Set(keys).size === keys.length)
          .optional(),
        // The record count next to each group's name is left out.
        hideCounts: z.boolean().optional(),
      })
      .optional(),
    dateField: z.string().optional(),
    endDateField: z.string().optional(),
    hiddenFields: z.array(z.string()).max(80).optional(),
    fieldOrder: z
      .array(z.string())
      .max(80)
      .refine((values) => new Set(values).size === values.length)
      .optional(),
    rowOrder: z
      .array(z.string().uuid())
      .max(MAX_ORDERED_ROWS)
      .refine((values) => new Set(values).size === values.length)
      .optional(),
    groupRowOrder: z
      .record(
        z.string().max(2000),
        z
          .array(z.string().uuid())
          .max(MAX_ORDERED_ROWS)
          .refine((values) => new Set(values).size === values.length),
      )
      .refine((order) => Object.keys(order).length <= 1000)
      .optional(),
    columnWidths: z
      .record(z.string(), z.number().int().min(COLUMN_MIN).max(COLUMN_MAX))
      .optional(),
    // List: the width of the title part of the rows (#932,
    // modules/databases/list-title-width.ts); unset is the automatic layout.
    listTitleWidth: z.number().int().min(LIST_TITLE_MIN).max(LIST_TITLE_MAX).optional(),
    calculations: calculationsSchema.optional(),
    recordOpen: z.enum(["center", "side", "full"]).optional(),
    // "Seitenleiste" beside the view or over it (#392, modules/ui/side-panel.ts).
    sidePanel: z.enum(["beside", "over"]).optional(),
    // Table: "Zellen umbrechen" (#638) – cells show their whole content
    // (text wraps, chips wrap), each row as tall as its tallest cell; unset
    // is one line with an ellipsis.
    wrapCells: z.boolean().optional(),
    // Table: "Zeilen abwechselnd hinterlegen" – every other row lightly
    // shaded (zebra rows); unset is off.
    zebra: z.boolean().optional(),
    // Table: "Tabellenstil" (#1347) – "minimal" without the outer frame,
    // the column dividers and the shaded header and group rows; unset (or
    // "classic") is the framed table.
    tableStyle: z.enum(["classic", "minimal"]).optional(),
    // Table: "Spalte fixieren" (#1172) – the columns kept at the left while
    // the table scrolls sideways, shown first and still editable
    // (modules/databases/frozen-columns.ts); unset freezes the first visible column, an
    // empty list none.
    frozenFields: z
      .array(z.string().min(1).max(500))
      .max(80)
      .refine((values) => new Set(values).size === values.length)
      .optional(),
    // Table: "Seiten" (#1173) – pages of 20, 50, 100 or 200 records with
    // page navigation in the footer (modules/databases/table-pages.ts); unset loads more
    // while scrolling.
    pageSize: z.union([z.literal(20), z.literal(50), z.literal(100), z.literal(200)]).optional(),
    // Table: "Inhaltshinweis anzeigen" (#1096) – a mark in the title cell
    // of records with content (modules/databases/content-mark.ts); unset is on, false off.
    contentMark: z.boolean().optional(),
    // Board: "Spalten einfärben" (#1014) – each column (and swimlane cell)
    // lightly tinted with its option's colour; unset is on, false off.
    tintColumns: z.boolean().optional(),
    // Table on phones (#992, modules/database-model/database-phone.ts): the properties of its
    // cards ("Auf dem Handy zeigen"); unset: chosen automatically.
    phoneFields: z.array(z.string().min(1).max(500)).max(4).optional(),
    // Table, list, board and gallery: "Zeiterfassung-Knopf zeigen" (#963) –
    // the time property whose timer each record starts and stops with ▶️/⏹️
    // (modules/timetracking/time-tracking.ts); unset shows no button.
    timerField: z.string().min(1).max(500).optional(),
    // Calendar and timeline: properties in the events of external calendars
    // (#844, modules/database-model/calendar-event-text.ts).
    eventText: eventTextSchema.optional(),
  })
  .superRefine((v, ctx) => {
    if (v.filterGroup && v.filters.length)
      ctx.addIssue({
        code: "custom",
        message:
          "Einfache Filter und Filtergruppen nicht gleichzeitig angeben.",
      });
  });
