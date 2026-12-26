// Values of a workflow into record properties (docs/specs/workflows.md
// §7.3): a whole placeholder keeps its type and is converted to the
// property's type; a value that does not fit is a validation error with
// the property's name and the value. Client-safe.
import { z } from "zod";
import { isConfigText } from "./node-schema";
import { CATALOG_LOCALES, textLanguage } from "@/modules/i18n/i18n";
import type { Field, Filter, Row } from "@/modules/shared/types";
import { isEmpty, renderCompare, valueText, type RenderScope } from "./placeholders";
import type { WorkflowCondition } from "./catalog";
import { isZonedDateCondition, multiValueOperators } from "@/modules/database-model/database-filters";
import { isCellNumber } from "@/modules/database-model/empty-value";
import { dateOnly } from "@/modules/shared/date-values";
import { personCell } from "@/modules/database-model/person-values";

export class ValueError extends Error {
  kind = "validation" as const;
}
const COMPUTED = new Set(["formula", "rollup", "created_at", "updated_at", "created_by", "updated_by", "id", "progress", "sla", "last_contact", "next_step"]);
export const writableFieldType = (field: Field) => !COMPUTED.has(field.type);

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const idOf = (v: Row["cells"][string]): string | null => {
  if (isConfigText(v)) return v;
  if ((z.util.isObject(v) || Array.isArray(v)) && "id" in v && isConfigText(v.id)) return v.id;
  return null;
};

function cellText(value: Row["cells"][string], locale: string, timeZone: string): string {
  const exact = CATALOG_LOCALES.find((code) => code === locale);
  if (exact) return valueText(value, exact, timeZone);
  if (Array.isArray(value)) return value.map((v) => cellText(v, locale, timeZone)).filter(Boolean).join(", ");
  const language = value === true || value === false ? textLanguage(locale) : locale.slice(0, 2);
  return valueText(value, CATALOG_LOCALES.find((code) => code === language) ?? "en", timeZone);
}

function fail(field: Field, value: Row["cells"][string]): never {
  const shown = isConfigText(value) ? value : JSON.stringify(value);
  throw new ValueError(`„${String(shown).slice(0, 80)}“ passt nicht in die Eigenschaft „${field.name}“.`);
}
// Numbers from text: dot and comma as decimal separator. One of them groups
// thousands only with two or more groups ("1.234.567") or a decimal part
// after the other one ("1.234,5", "1,234.5"), never after a leading 0: a
// single "1.234" or "0,500" is a decimal number.
const DOT_GROUPS = /^-?[1-9]\d{0,2}(?:(?:\.\d{3}){2,}(?:,\d+)?|(?:\.\d{3})+,\d+)$/;
const COMMA_GROUPS = /^-?[1-9]\d{0,2}(?:(?:,\d{3}){2,}(?:\.\d+)?|(?:,\d{3})+\.\d+)$/;
export function toNumber(value: Row["cells"][string]): number | null {
  if (Number.isFinite(value)) return Number(value);
  if (!isConfigText(value)) return null;
  let s = value.trim().replace(/\s/g, "");
  if (!s) return null;
  if (DOT_GROUPS.test(s)) s = s.replace(/\./g, "").replace(",", ".");
  else if (COMMA_GROUPS.test(s)) s = s.replace(/,/g, "");
  else s = s.replace(",", ".");
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
// The compare value of a number condition (greater, less, between) with the
// separators toNumber() accepts, as the filters read numbers ("1000,5" → "1000.5").
const NUMBER_OPS = new Set(["gt", "gte", "lt", "lte", "between"]);
export function compareNumberText(op: string, text: string, numeric = false): string {
  if (!NUMBER_OPS.has(op) && !(numeric && (op === "eq" || op === "neq"))) return text;
  const n = toNumber(text);
  return n === null ? text : String(n);
}

export function conditionFilter(c: WorkflowCondition, scope: RenderScope, field: Field, cell: Row["cells"][string], zone = scope.timeZone): Filter {
  const timeZone = c.timeZone || zone;
  const filter: Filter = { field: field.id, op: c.op, value: "", timeZone, days: c.days };
  if (multiValueOperators.has(c.op)) {
    const values = c.values?.length ? c.values : c.value ? [c.value] : [];
    filter.values = values.map((v) => renderCompare(v, scope));
    return filter;
  }
  const numeric = field.type === "number" || isCellNumber(cell);
  const date = isZonedDateCondition(c, field);
  const operand = (v: string) => {
    const text = renderCompare(v, scope);
    return date ? dateOnly(text, timeZone) : compareNumberText(c.op, text, numeric);
  };
  filter.value = operand(c.value);
  if (c.op === "between" && filter.value.trim() && c.to) {
    const to = operand(c.to);
    if (to.trim()) filter.to = to;
  }
  return filter;
}
const list = (value: Row["cells"][string]): Row["cells"][string][] =>
  Array.isArray(value) ? value : isEmpty(value) ? [] : isConfigText(value) ? value.split(",").map((s) => s.trim()).filter(Boolean) : [value];

// The cell value for `field`. Empty values clear the property.
export function coerceToField(value: Row["cells"][string], field: Field, locale: "de" | "en" | string = "de", timeZone = "UTC"): Row["cells"][string] {
  if (!writableFieldType(field)) throw new ValueError(`Die Eigenschaft „${field.name}“ wird berechnet und lässt sich nicht setzen.`);
  const text = () => cellText(value, locale, timeZone);
  switch (field.type) {
    case "number":
    case "time": {
      if (isEmpty(value)) return null;
      const n = toNumber(value);
      return n === null ? fail(field, value) : n;
    }
    case "checkbox": {
      if (value === true || value === false) return value;
      if (isEmpty(value)) return false;
      const s = String(value).trim().toLowerCase();
      if (["true", "1", "ja", "yes", "oui", "x", "✓"].includes(s)) return true;
      if (["false", "0", "nein", "no", "non"].includes(s)) return false;
      return fail(field, value);
    }
    case "date": {
      if (isEmpty(value)) return "";
      if (!isConfigText(value)) return fail(field, value);
      const s = value.trim();
      if (DATE.test(s)) return s;
      if (DATETIME.test(s)) {
        const ms = Date.parse(s);
        if (!Number.isFinite(ms)) return fail(field, value);
        const at = new Date(ms).toISOString().slice(0, 16) + "Z";
        // A property without time takes the day in the run's zone (#327).
        return field.noTime ? dateOnly(at, timeZone) : at;
      }
      return fail(field, value);
    }
    case "select": {
      if (isEmpty(value)) return "";
      const s = text().trim();
      const option = (field.options || []).find((o) => o.toLowerCase() === s.toLowerCase());
      return option ?? fail(field, value);
    }
    case "multiselect":
    case "sprint": {
      const out: string[] = [];
      for (const v of list(value)) {
        const s = cellText(v, locale, timeZone).trim();
        if (!s) continue;
        const option = (field.options || []).find((o) => o.toLowerCase() === s.toLowerCase());
        if (option === undefined && !field.tagOptions) fail(field, v);
        out.push(option ?? s);
      }
      return [...new Set(out)];
    }
    case "aliases":
      return list(value).map((v) => cellText(v, locale, timeZone).trim()).filter(Boolean);
    case "person": {
      if (isEmpty(value)) return "";
      const ids = list(value).map(idOf);
      if (!ids.every((v): v is string => !!v)) return fail(field, value);
      // A list with "Mehrere Personen" (#535), else the first person.
      return personCell(field, ids);
    }
    case "relation":
    case "files": {
      const ids = list(value).map(idOf);
      if (!ids.every((v): v is string => !!v)) return fail(field, value);
      return ids;
    }
    case "checklist":
      return Array.isArray(value) ? value : text();
    default:
      return text();
  }
}
