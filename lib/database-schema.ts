import { timelineSchema } from "./database-timeline";
import { calendarSchema } from "./database-calendar";
import { eventTextSchema } from "./calendar-event-text";
import { gallerySchema } from "./database-gallery";
import { feedSchema } from "./database-feed";
import { checklistSchema } from "./checklist-schema";
import { chartSchema } from "./database-chart";
import { flowletPlacementSchema } from "./flowlet-surfaces";
import { studyViewSchema } from "./study-schema";
import { filterSchema, filterGroupSchema } from "./database-filters";
import { z } from "zod";
import { OPTION_COLORS } from "./option-colors";
import { MAX_OPTION_SECTIONS, MAX_SECTION_NAME } from "./option-sections";
import { LINK_DISPLAYS } from "./cell-links";
import { MAX_ORDERED_ROWS } from "./row-order";
import { LIST_TITLE_MAX, LIST_TITLE_MIN } from "./list-title-width";
import { rollupAggregates } from "./rollups";
import { calculationsSchema } from "./database-summary";
import { pickerFilterSchema } from "./relation-default-filter";
import { fieldDefaultSchema } from "./field-defaults";
import { BUTTON_LABEL_MAX } from "./record-button";
import { DESCRIPTION_MAX } from "./field-descriptions";
const str = z.string().min(1).max(500);
// Field-level permissions (lib/field-access.ts).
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
    "button",
  ]),
  // What it is for (#2136), shown when pointing at its name.
  description: z.string().max(DESCRIPTION_MAX).optional(),
  // Up to 100 own options; a property with the workspace's tags as its
  // options (`tagOptions`) mirrors all tags (lib/tag-fields.ts).
  options: z.array(z.string().max(100)).max(1000).optional(),
  tagOptions: z.boolean().optional(),
  // A colour per option (#242, lib/option-colors.ts).
  optionColors: z
    .record(z.string().max(100), z.enum(OPTION_COLORS))
    .refine((colors) => Object.keys(colors).length <= 1000)
    .optional(),
  // Named sections of the options (#2144, lib/option-sections.ts).
  optionSections: z
    .array(z.object({ id: z.string().min(1).max(100), name: z.string().max(MAX_SECTION_NAME), options: z.array(z.string().max(100)).max(1000) }))
    .max(MAX_OPTION_SECTIONS)
    .optional()
    .describe(
      "Since 0.18.0 (#2144), select and multiselect with options of their own: named sections of the options, in order. An option is in one section at most; `options` stays the list of all options and decides the order within a section, and the server sorts it section by section, options without a section last. Names are unique (letter case aside): two of the same become one; options the property does not have are dropped. Left out: the stored sections stay; `[]` removes them, not the options. A filter takes a whole section with the value `@section:<id>` (`eq`, `neq`, `any_of`, `none_of`, `all_of`).",
    ),
  formula: z.string().max(2000).optional(),
  relationPage: z.string().optional(),
  // "Filter beim Auswählen" (#1709, lib/relation-default-filter.ts).
  pickerFilter: pickerFilterSchema
    .optional()
    .describe(
      "Since 0.17.0 (#1709), relations only: the conditions the record picker opens with, all of which must match; people can change them while choosing. `field` is a property ID of the linked database. Conditions that do not fit it, or on properties you may not see, are left out without an error. Another `relationPage` drops the conditions set before.",
    ),
  // "Reihenfolge" (#2137, lib/relation-sort.ts).
  pickerSort: z
    .object({ field: z.string().min(1).max(500), direction: z.enum(["asc", "desc"]) })
    .optional()
    .describe("Since 0.18.0, relations: the order in which the app shows the linked database's records in the picker and in cells, by one of its properties (`field`). Display only: the value keeps the order in which the records were linked. Left out without an error where the property does not exist or is hidden from you."),
  // "Bei den Unterseiten zeigen" (#2013, lib/linked-sub-pages.ts).
  showWithSubPages: z.boolean().optional().describe("Since 0.18.0, relations: also list the linked records below the record's sub-pages"),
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
  // AI property (lib/ai/database-fields.ts checks it further).
  ai: z
    .object({
      prompt: z.string().trim().min(1).max(2000),
      auto: z.boolean().optional(),
      autoBy: z.string().max(100).optional(),
    })
    .optional(),
  access: fieldAccess.optional(),
  // "Standardwert" (#411, lib/field-defaults.ts): what a new record gets
  // when it has no value for the property.
  defaultValue: fieldDefaultSchema.optional(),
  // "Pflichtfeld" (#443, lib/field-required.ts): new records get a value
  // where one can be found, and the value cannot be cleared.
  required: z.boolean().optional(),
  // "Nur wenn …" (#1953): its conditions.
  requiredWhen: filterGroupSchema
    .optional()
    .describe(
      "Since 0.18.0 (#1953), with `required: true`: the property is required only in the records that match these conditions, a filter group as in a view's `filterGroup`. `field` is another property of the same database whose value is stored in the record (not formulas, rollups and other computed ones); such conditions, and those without a value, are left out. A rule on a property you may not see is not sent to you, does not apply to your changes and stays as it is when you save.",
    ),
  // "Als Symbol" (#1079, lib/cell-links.ts): URL properties and formulas
  // with the format "Link" show an icon instead of the address.
  linkDisplay: z.enum(LINK_DISPLAYS).optional(),
  // "In Suche einbeziehen" (#1170): false leaves the property out of the
  // search.
  searchable: z.boolean().optional(),
  // "Knopf" (#2087, lib/record-button.ts): what the button says.
  buttonLabel: z.string().trim().max(BUTTON_LABEL_MAX).optional().describe("Since 0.18.0 (#2087), buttons only: what the button says; without it the property's name"),
});
export const view = z
  .object({
    id: str,
    name: str,
    // What the view is for (#2136), shown when pointing at its tab.
    description: z.string().max(DESCRIPTION_MAX).optional(),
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
      // A task database as a checklist (#1050, lib/checklist-view.ts).
      "checklist",
      // A Flowlet's block over the view's records (#1318,
      // lib/flowlet-surfaces.ts); `flowlet` names it.
      "flowlet",
    ]),
    flowlet: flowletPlacementSchema.optional(),
    // The same block, with the same settings, in every record (#2092).
    flowletInRecords: z.boolean().optional(),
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
    template: z
      .string()
      .uuid()
      .optional()
      .describe("Since 0.18.0 (#2004): the record template (`rowTemplates`) that \"New\" uses in this view instead of the database's default template. A template that no longer exists counts as none."),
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
      .record(z.string(), z.number().int().min(80).max(800))
      .optional(),
    // List: the width of the title part of the rows (#932,
    // lib/list-title-width.ts); unset is the automatic layout.
    listTitleWidth: z.number().int().min(LIST_TITLE_MIN).max(LIST_TITLE_MAX).optional(),
    calculations: calculationsSchema.optional(),
    recordOpen: z.enum(["center", "side", "full"]).optional(),
    // "Seitenleiste" beside the view or over it (#392, lib/side-panel.ts).
    sidePanel: z.enum(["beside", "over"]).optional(),
    // Table: "Zellen umbrechen" (#638) – cells show their whole content
    // (text wraps, chips wrap), each row as tall as its tallest cell; unset
    // is one line with an ellipsis.
    wrapCells: z.boolean().optional(),
    // Table: the columns that differ from wrapCells (#2136,
    // lib/wrap-columns.ts).
    wrapFields: z
      .record(z.string().min(1).max(500), z.boolean())
      .refine((fields) => Object.keys(fields).length <= 500)
      .optional(),
    // Table: "Zeilen abwechselnd hinterlegen" – every other row lightly
    // shaded (zebra rows); unset is off.
    zebra: z.boolean().optional(),
    // Table: "Tabellenstil" (#1347) – "minimal" without the outer frame,
    // the column dividers and the shaded header and group rows; unset (or
    // "classic") is the framed table.
    tableStyle: z.enum(["classic", "minimal"]).optional(),
    // Table: "Spalte fixieren" (#1172) – the columns kept at the left while
    // the table scrolls sideways, shown first and still editable
    // (lib/frozen-columns.ts); unset freezes the first visible column, an
    // empty list none.
    frozenFields: z
      .array(z.string().min(1).max(500))
      .max(80)
      .refine((values) => new Set(values).size === values.length)
      .optional(),
    // Table: "Seiten" (#1173) – pages of 20, 50, 100 or 200 records with
    // page navigation in the footer (lib/table-pages.ts); unset loads more
    // while scrolling.
    pageSize: z.union([z.literal(20), z.literal(50), z.literal(100), z.literal(200)]).optional(),
    // Table: "Inhaltshinweis anzeigen" (#1096) – a mark in the title cell
    // of records with content (lib/content-mark.ts); unset is on, false off.
    contentMark: z.boolean().optional(),
    // Board: "Spalten einfärben" (#1014) – each column (and swimlane cell)
    // lightly tinted with its option's colour; unset is on, false off.
    tintColumns: z.boolean().optional(),
    // Table on phones (#992, lib/database-phone.ts): the properties of its
    // cards ("Auf dem Handy zeigen"); unset: chosen automatically.
    phoneFields: z.array(z.string().min(1).max(500)).max(4).optional(),
    // Table, list, board and gallery: "Zeiterfassung-Knopf zeigen" (#963) –
    // the time property whose timer each record starts and stops with ▶️/⏹️
    // (lib/time-tracking.ts); unset shows no button.
    timerField: z.string().min(1).max(500).optional(),
    // Calendar and timeline: properties in the events of external calendars
    // (#844, lib/calendar-event-text.ts).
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
