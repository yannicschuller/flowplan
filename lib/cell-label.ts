// A property's value as one line of plain text, the way tables, boards and
// galleries show it – for places that can only take text, like the labels
// beside a timeline bar, a board's column or a chart's legend: people by
// name (not their ids), related records by title, sprints and files by name,
// dates and numbers formatted, a checked checkbox as "✓ <property>".
// Client-safe. Every property type has its line here: the switch has no
// default, so a new type does not compile until it says how it reads, and
// tests/property-type-matrix.test.ts holds the other places to it.
import { cellText } from "./cell-text";
import { formatDuration } from "./durations";
import { isEmptyValue } from "./empty-value";
import { calculatedNumberText, formatFieldDate, formatFieldNumber, formatTimestamp, displayText, rollupValueText } from "./field-format";
import { fileLabel, fileUrls } from "./file-cells";
import { isFormattedText, toPlain } from "./inline-markdown";
import { LOCALE_TAG } from "./locale-tag";
import { personIds } from "./person-values";
import { numericAggregates, percentAggregate, listsValues } from "./rollups";
import type { Field } from "./types";
import type { ClockHours } from "./clock-pref";
import { SLA_STATE_TEXT } from "./sla-schema";

export type CellLabelContext = {
  // All properties of the database (which text properties are formatted,
  // which relation a rollup follows).
  fields?: readonly (Pick<Field, "id" | "type"> & Partial<Field>)[];
  members?: readonly { id: string; name: string }[];
  // Records of related databases by database id.
  related?: Readonly<Record<string, readonly { id: string; cells: Record<string, unknown> }[]>>;
  // Properties of related databases by database id: what a rollup lists.
  schemas?: Readonly<Record<string, readonly Field[]>>;
  sprints?: readonly { id: string; name: string }[];
  files?: readonly { url: string; name: string }[];
  zone?: string;
  // The reader's clock where the caller knows it (server-rendered pages,
  // #1276); otherwise this page's.
  hours?: ClockHours;
  // The reader's language where it is not the page's (server-rendered pages).
  tag?: string;
  t?: (de: string, en: string) => string;
};

// Why a rollup has no result, by its stored code.
// i18n-table: 1 – [German, English] pairs
export const ROLLUP_ERROR_TEXT: Record<string, [string, string]> = {
  "#ACCESS": ["Kein Zugriff auf die verknüpfte Datenbank", "No access to the linked database"],
  "#PROPERTY": ["Verknüpfte Eigenschaft fehlt", "Linked property missing"],
  "#RELATION": ["Relation fehlt", "Relation missing"],
  "#CYCLE": ["Zirkuläre Berechnung", "Circular calculation"],
  "#LIMIT": ["Berechnung zu komplex", "Calculation too complex"],
};

// The property a rollup reads in the linked database, where it is known.
export function rollupTarget(field: Pick<Field, "relationField" | "rollupField">, ctx: Pick<CellLabelContext, "fields" | "schemas">): Field | undefined {
  const relation = ctx.fields?.find((f) => f.id === field.relationField && f.type === "relation");
  return ctx.schemas?.[relation?.relationPage || ""]?.find((f) => f.id === field.rollupField);
}
// The property in whose terms a calculated number is written: for a sum, an
// average … of a rollup the number, formula or share it is worked out from
// (its currency, unit and decimals), through rollups of rollups; counts,
// shares and every other property speak for themselves.
export function numberField(field: Field, ctx: Pick<CellLabelContext, "fields" | "schemas">, depth = 0): Field {
  if (field.type !== "rollup" || !field.aggregate || !numericAggregates.has(field.aggregate) || depth > 5) return field;
  const target = rollupTarget(field, ctx);
  if (!target) return field;
  if (target.type !== "rollup") return ["number", "formula"].includes(target.type) ? target : field;
  if (percentAggregate(target.aggregate)) return target;
  const relation = ctx.fields?.find((f) => f.id === field.relationField);
  const there = numberField(target, { ...ctx, fields: ctx.schemas?.[relation?.relationPage || ""] }, depth + 1);
  return there === target ? field : there;
}
// The same for a list of properties, each under its own id: what charts and
// other calculations over a column take their number format from.
export const numberFields = (fields: readonly Field[], schemas: CellLabelContext["schemas"]) => fields.map((f) => ({ ...numberField(f, { fields, schemas }), id: f.id }));
// Values that say nothing by themselves: ids of people, records, files, sprints.
const NAMED = new Set<Field["type"]>(["person", "created_by", "updated_by", "relation", "files", "sprint"]);
export const listsNames = (field: Pick<Field, "type">) => NAMED.has(field.type);

// The database whose records a property lists: a relation's own, or that of
// the relation a rollup shows the values of, through rollups of rollups
// (#1945). undefined: it lists no records.
export function listedDatabase(field: Field, ctx: Pick<CellLabelContext, "fields" | "schemas">, depth = 0): string | undefined {
  if (field.type === "relation") return field.relationPage || undefined;
  if (field.type !== "rollup" || !listsValues(field) || depth > 5) return undefined;
  const target = rollupTarget(field, ctx);
  if (!target) return undefined;
  const relation = ctx.fields?.find((f) => f.id === field.relationField);
  return listedDatabase(target, { ...ctx, fields: ctx.schemas?.[relation?.relationPage || ""] }, depth + 1);
}

// Exports keep values as stored, but the ids a rollup lists of people,
// records, files or sprints as names; null: any other rollup or property.
export function rollupNames(field: Field, value: unknown, ctx: CellLabelContext): string | null {
  if (field.type !== "rollup" || !Array.isArray(value)) return null;
  const target = rollupTarget(field, ctx);
  return target && listsNames(target) ? cellLabel(field, value, ctx) : null;
}

const checklistText = (value: unknown) => {
  const items = (Array.isArray(value) ? value : []).filter((item) => item && typeof item === "object") as { done?: boolean }[];
  return items.length ? `${items.filter((item) => item.done).length}/${items.length}` : "";
};

// `depth`: a rollup of a rollup reads the property behind it, and so on.
function rollupLabel(field: Field, value: unknown, ctx: CellLabelContext, t: (de: string, en: string) => string, depth: number): string {
  if (typeof value === "string" && Object.hasOwn(ROLLUP_ERROR_TEXT, value)) return t(...ROLLUP_ERROR_TEXT[value]);
  if (typeof value === "number") return calculatedNumberText(value, numberField(field, ctx), ctx.tag);
  if (!Array.isArray(value)) return rollupValueText(field, value, ctx.zone, ctx.hours, ctx.tag) ?? cellText(value);
  // "Show original values": each one as its own property shows it.
  const target = rollupTarget(field, ctx);
  const relation = ctx.fields?.find((f) => f.id === field.relationField);
  const there = { ...ctx, fields: ctx.schemas?.[relation?.relationPage || ""] };
  if (target?.type === "checklist") return checklistText(value);
  return value
    .map((one) => {
      if (typeof one === "boolean") return one ? t("Ja", "Yes") : t("Nein", "No");
      if (!target) return rollupValueText({}, one, ctx.zone, ctx.hours, ctx.tag) ?? cellText(one);
      // The rollup's list is flat: one entry of a list property at a time.
      const list = target.type === "multiselect" || (target.type === "rollup" && listsValues(target)) || target.type === "aliases" || (listsNames(target) && target.type !== "sprint");
      return depth > 5 ? cellText(one) : labelOf(target, list ? [one] : one, there, depth + 1);
    })
    .filter(Boolean)
    .join(", ");
}

export function cellLabel(field: Field, value: unknown, ctx: CellLabelContext = {}): string {
  return labelOf(field, value, ctx, 0);
}
// A record's title in files and lists that are read again (exports, their
// import, search): people and linked records by name, the rest as stored.
const BY_NAME = new Set<Field["type"]>(["person", "created_by", "updated_by", "relation"]);
export function namedTitle(cells: Record<string, unknown>, fields: readonly Field[] | undefined, ctx: CellLabelContext = {}): string {
  const first = fields?.[0];
  const value = cells[first?.id ?? "title"];
  return first && BY_NAME.has(first.type) ? cellLabel(first, value, { ...ctx, fields }) : cellText(value);
}
// A linked record by its title: the first property of its database, whatever
// its id – and its type: people by name, a date as the table shows it, never
// what the cell stores (#2081). "" for an empty title.
const AS_WRITTEN = new Set<Field["type"]>(["text", "url", "email", "phone"]);
export function linkedTitle(target: { cells: Record<string, unknown> }, databaseId: string | undefined, ctx: CellLabelContext = {}, depth = 0): string {
  const fields = ctx.schemas?.[databaseId || ""];
  const first = fields?.[0];
  const value = first ? target.cells[first.id] : undefined;
  if (!first || value === undefined || value === null) return cellText(target.cells.title);
  // Titled by a linked record, and so on (also in a circle: no name).
  return AS_WRITTEN.has(first.type) ? cellText(value) : depth > 5 ? "" : labelOf(first, value, { ...ctx, fields }, depth + 1);
}
// What linkedTitle() needs for the records of a database read as a page
// (GET /api/pages/{id}), also for those titled by a linked record.
export type DatabasePage = { database: { fields: Field[] }; rows: { id: string; cells: Record<string, unknown>; role?: string }[]; related?: CellLabelContext["related"]; relatedSchemas?: CellLabelContext["schemas"] };
export const pageTitles = (databaseId: string, data: DatabasePage): Pick<CellLabelContext, "related" | "schemas"> => ({
  related: { ...data.related, [databaseId]: data.rows },
  schemas: { ...data.relatedSchemas, [databaseId]: data.database.fields },
});
function labelOf(field: Field, value: unknown, ctx: CellLabelContext, depth: number): string {
  const t = ctx.t || ((_de: string, en: string) => en);
  if (isEmptyValue(value, field.type)) return "";
  if (isFormattedText(field, [...(ctx.fields || [])])) return oneLine(toPlain(cellText(value)));
  return oneLine(typeLabel(field, value, ctx, t, depth));
}
// The narrow spaces before a unit or currency stay.
const oneLine = (text: string) => text.replace(/[^\S\u00a0\u202f]+/g, " ").trim();
function typeLabel(field: Field, value: unknown, ctx: CellLabelContext, t: (de: string, en: string) => string, depth: number): string {
  const tag = ctx.tag || LOCALE_TAG;
  switch (field.type) {
    case "person":
    case "created_by":
    case "updated_by":
      return personIds(value)
        .map((id) => ctx.members?.find((m) => m.id === id)?.name || "")
        .filter(Boolean)
        .join(", ");
    case "relation":
      return (Array.isArray(value) ? value : [value])
        .filter((id): id is string => typeof id === "string" && !!id)
        .map((id) => {
          const target = ctx.related?.[field.relationPage || ""]?.find((r) => r.id === id);
          return target ? linkedTitle(target, field.relationPage, ctx, depth) || t("Ohne Titel", "Untitled") : t("Nicht verfügbar", "Not available");
        })
        .join(", ");
    case "sprint":
      return ctx.sprints?.find((s) => s.id === value)?.name || "";
    case "files": {
      const names = new Map((ctx.files || []).map((f) => [f.url, f.name]));
      return fileUrls(value)
        .map((url) => fileLabel(url, names))
        .join(", ");
    }
    case "checkbox":
      return value === true ? `✓ ${field.name}` : "";
    // How many items are ticked, as calendars and displays say it.
    case "checklist":
      return checklistText(value);
    case "date":
    case "last_contact":
    case "next_step":
      return typeof value === "string" ? formatFieldDate(value, field, ctx.zone, ctx.hours, tag) : "";
    case "created_at":
    case "updated_at":
      return formatTimestamp(value, field, ctx.zone, ctx.hours, tag);
    case "number":
      return typeof value === "number" ? formatFieldNumber(value, field, field.decimals, tag) : cellText(value);
    case "progress":
      return typeof value === "number" ? `${Math.round(value * 100)} %` : "";
    case "time":
      return typeof value === "number" && value > 0 ? formatDuration(value) : "";
    // SLA tracking (#1264): the state's name.
    // A button has no value (#2087).
    case "button":
      return "";
    case "sla":
      return typeof value === "string" && Object.hasOwn(SLA_STATE_TEXT, value) ? t(...SLA_STATE_TEXT[value as keyof typeof SLA_STATE_TEXT]) : "";
    case "rollup":
      return rollupLabel(field, value, ctx, t, depth);
    // A yes/no result reads like the word for a checkbox, not "true".
    case "formula":
      return typeof value === "boolean" ? (value ? t("Ja", "Yes") : t("Nein", "No")) : displayText(field, value, ctx.zone, ctx.hours, tag);
    case "text":
    case "select":
    case "multiselect":
    case "url":
    case "email":
    case "phone":
    case "id":
    case "aliases":
      return displayText(field, value, ctx.zone, ctx.hours, tag);
    default:
      return unknownType(field.type, value);
  }
}
// A type this version does not know (an old or newer database): as it is
// written. `never`: every type of the code has its case above.
const unknownType = (_type: never, value: unknown) => cellText(value);
