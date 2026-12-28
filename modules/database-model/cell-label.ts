// A property's value as one line of plain text, the way tables, boards and
// galleries show it – for places that can only take text, like the labels
// beside a timeline bar, a board's column or a chart's legend: people by
// name (not their ids), related records by title, sprints and files by name,
// dates and numbers formatted, a checked checkbox as "✓ <property>".
// Client-safe. Every property type has its line here: the switch has no
// default, so a new type does not compile until it says how it reads, and
// tests/property-type-matrix.test.ts holds the other places to it.
import { z } from "zod";
import { cellText } from "@/modules/shared/cell-text";
import { formatDuration } from "@/modules/shared/durations";
import { isCellNumber, isCellText, isEmptyValue } from "./empty-value";
import { formatFieldDate, formatFieldNumber, formatTimestamp, displayText, rollupValueText } from "./field-format";
import { fileLabel, fileUrls } from "./file-cells";
import { isFormattedText, toPlain } from "@/modules/shared/inline-markdown";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { personIds } from "./person-values";
import type { Field, Row } from "@/modules/shared/types";
import type { ClockHours } from "@/modules/shared/clock-pref";
import { SLA_STATE_TEXT, slaStateOf } from "@/modules/shared/sla-schema";

export type CellLabelContext = {
  // All properties of the database (which text properties are formatted,
  // which relation a rollup follows).
  fields?: readonly (Pick<Field, "id" | "type"> & Partial<Field>)[];
  members?: readonly { id: string; name: string }[];
  // Records of related databases by database id.
  related?: Readonly<Record<string, readonly { id: string; cells: Row["cells"] }[]>>;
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
export const ROLLUP_ERROR_TEXT = {
  "#ACCESS": ["Kein Zugriff auf die verknüpfte Datenbank", "No access to the linked database"],
  "#PROPERTY": ["Verknüpfte Eigenschaft fehlt", "Linked property missing"],
  "#RELATION": ["Relation fehlt", "Relation missing"],
  "#CYCLE": ["Zirkuläre Berechnung", "Circular calculation"],
  "#LIMIT": ["Berechnung zu komplex", "Calculation too complex"],
} satisfies { [code: string]: [string, string] };
export const isRollupError = (value: Row["cells"][string]): value is keyof typeof ROLLUP_ERROR_TEXT => isCellText(value) && Object.hasOwn(ROLLUP_ERROR_TEXT, value);

// The property a rollup reads in the linked database, where it is known.
export function rollupTarget(field: Pick<Field, "relationField" | "rollupField">, ctx: Pick<CellLabelContext, "fields" | "schemas">): Field | undefined {
  const relation = ctx.fields?.find((f) => f.id === field.relationField && f.type === "relation");
  return ctx.schemas?.[relation?.relationPage || ""]?.find((f) => f.id === field.rollupField);
}
// Values that say nothing by themselves: ids of people, records, files, sprints.
const NAMED = new Set<Field["type"]>(["person", "created_by", "updated_by", "relation", "files", "sprint"]);
export const listsNames = (field: Pick<Field, "type">) => NAMED.has(field.type);

// Exports keep values as stored, but the ids a rollup lists of people,
// records, files or sprints as names; null: any other rollup or property, and
// sprints whose names the caller does not have (their ids stay).
export function rollupNames(field: Field, value: Row["cells"][string], ctx: CellLabelContext): string | null {
  if (field.type !== "rollup" || !Array.isArray(value)) return null;
  const target = rollupTarget(field, ctx);
  if (!target || !listsNames(target) || (target.type === "sprint" && !ctx.sprints)) return null;
  return cellLabel(field, value, ctx);
}

const checklistItem = z.object({ done: z.unknown().optional() });
const checklistText = (value: Row["cells"][string]) => {
  const items = (Array.isArray(value) ? value : []).flatMap((item) => checklistItem.safeParse(item).data ?? []);
  return items.length ? `${items.filter((item) => item.done).length}/${items.length}` : "";
};

// `depth`: a rollup of a rollup reads the property behind it, and so on.
function rollupLabel(field: Field, value: Row["cells"][string], ctx: CellLabelContext, t: (de: string, en: string) => string, depth: number): string {
  if (isRollupError(value)) return t(...ROLLUP_ERROR_TEXT[value]);
  if (!Array.isArray(value)) return rollupValueText(field, value, ctx.zone, ctx.hours, ctx.tag) ?? cellText(value);
  // "Show original values": each one as its own property shows it.
  const target = rollupTarget(field, ctx);
  const relation = ctx.fields?.find((f) => f.id === field.relationField);
  const there = { ...ctx, fields: ctx.schemas?.[relation?.relationPage || ""] };
  if (target?.type === "checklist") return checklistText(value);
  return value
    .map((one) => {
      if (one === true || one === false) return one ? t("Ja", "Yes") : t("Nein", "No");
      if (!target) return rollupValueText({}, one, ctx.zone, ctx.hours, ctx.tag) ?? cellText(one);
      // The rollup's list is flat: one entry of a list property at a time.
      const list = target.type === "multiselect" || target.type === "aliases" || (listsNames(target) && target.type !== "sprint");
      return depth > 5 ? cellText(one) : labelOf(target, list ? [one] : one, there, depth + 1);
    })
    .filter(Boolean)
    .join(", ");
}

export function cellLabel(field: Field, value: Row["cells"][string], ctx: CellLabelContext = {}): string {
  return labelOf(field, value, ctx, 0);
}
function labelOf(field: Field, value: Row["cells"][string], ctx: CellLabelContext, depth: number): string {
  const t = ctx.t || ((_de: string, en: string) => en);
  if (isEmptyValue(value, field.type)) return "";
  const title = ctx.fields?.[0];
  if (isFormattedText(field, title ? [title] : [])) return oneLine(toPlain(cellText(value)));
  return oneLine(typeLabel(field, value, ctx, t, depth));
}
// The narrow spaces before a unit or currency stay.
const oneLine = (text: string) => text.replace(/[^\S\u00a0\u202f]+/g, " ").trim();
function typeLabel(field: Field, value: Row["cells"][string], ctx: CellLabelContext, t: (de: string, en: string) => string, depth: number): string {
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
        .filter((id): id is string => isCellText(id) && !!id)
        .map((id) => {
          const target = ctx.related?.[field.relationPage || ""]?.find((r) => r.id === id);
          return target ? cellText(target.cells.title) || t("Ohne Titel", "Untitled") : t("Nicht verfügbar", "Not available");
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
      return isCellText(value) ? formatFieldDate(value, field, ctx.zone, ctx.hours, tag) : "";
    case "created_at":
    case "updated_at":
      return formatTimestamp(value, field, ctx.zone, ctx.hours, tag);
    case "number":
      return isCellNumber(value) ? formatFieldNumber(value, field, field.decimals, tag) : cellText(value);
    case "progress":
      return isCellNumber(value) ? `${Math.round(value * 100)} %` : "";
    case "time":
      return isCellNumber(value) && value > 0 ? formatDuration(value) : "";
    // SLA tracking (#1264): the state's name.
    case "sla": {
      const state = slaStateOf(value);
      return state ? t(...SLA_STATE_TEXT[state]) : "";
    }
    case "rollup":
      return rollupLabel(field, value, ctx, t, depth);
    case "formula":
    case "text":
    case "select":
    case "multiselect":
    case "url":
    case "email":
    case "phone":
    case "id":
    case "aliases":
      return displayText(field, value, ctx.zone, ctx.hours, tag);
  }
}
