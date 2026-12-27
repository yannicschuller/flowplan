import { LOCALE_TAG } from "./locale-tag";
import { formatDateValue, sqlTimestampToIso, validDateValue } from "./date-values";
import type { ClockHours } from "./clock-pref";
import { propertyClock } from "./clock-date";
import { cellText } from "./cell-text";
import { FORMULA_DATE_FORMAT, isFormulaDate, LINK_FORMAT } from "./cell-links";
import { currencies, numberFormats } from "./currencies";
import { percentAggregate } from "./rollups";
import type { Field } from "./types";

// Display formats of number and date properties. Stored values never change;
// only their presentation does.
// The currencies live in lib/currencies.ts (#1276): lib/i18n-labels.ts needs
// only them, and importing this module would pull the clock and date code
// into every page's shared chunk (the sign-in page included).
export { currencies, numberFormats } from "./currencies";
// Formulas also offer "Link" (#1047): a text result that is an http(s)
// address shows as a link (lib/cell-links.ts formulaHref). Not for number
// properties.
// And "Datum" (#1385): a date or timestamp result shows like a date property
// in the standard format, times in the reader's clock; any other result
// stays as computed.
export { FORMULA_DATE_FORMAT, isFormulaDate } from "./cell-links";
export const formulaFormats: Record<string, string> = { ...numberFormats, [LINK_FORMAT]: "Link", [FORMULA_DATE_FORMAT]: "Datum" };
export const dateFormats: Record<string, string> = {
  "": "Kurz (24. Sept. 2026)",
  long: "Lang (24. September 2026)",
  eu: "Numerisch (24.09.2026)",
  iso: "ISO (2026-09-24)",
  us: "US (09/24/2026)",
};
// "" (unset): automatic – the reader's clock (#1276, lib/date-values.ts
// propertyClock).
// In this order (an object would put "12" and "24" first).
export const timeFormats: readonly (readonly [string, string])[] = [
  ["", "Automatisch"],
  ["24", "24 Stunden"],
  ["12", "12 Stunden"],
];

// `decimals` fixes the number of fraction digits for every format.
// `tag` formats in another language than the page's (server-side texts).
export function formatNumber(value: number, format = "", decimals?: number, tag: string = LOCALE_TAG) {
  if (!Number.isFinite(value)) return String(value);
  const digits =
    decimals === undefined
      ? {}
      : { minimumFractionDigits: decimals, maximumFractionDigits: decimals };
  const currency = currencies[format as keyof typeof currencies];
  if (currency)
    return new Intl.NumberFormat(tag, {
      style: "currency",
      currency: currency[1],
      ...digits,
    }).format(value);
  if (format === "percent")
    return new Intl.NumberFormat(tag, {
      style: "percent",
      maximumFractionDigits: 2,
      ...digits,
    }).format(value);
  if (format === "plain")
    return new Intl.NumberFormat(tag, {
      useGrouping: false,
      maximumFractionDigits: 10,
      ...digits,
    }).format(value);
  if (format === "decimal2" && decimals === undefined)
    return new Intl.NumberFormat(tag, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);
  return new Intl.NumberFormat(tag, {
    maximumFractionDigits: 10,
    ...digits,
  }).format(value);
}
// Own unit of a number property (#522), e.g. "kg" or "m": shown after the
// number with a narrow no-break space ("12,5 kg"). Currencies and percent
// carry their own sign, so they show none. Stored values stay plain numbers.
export const UNIT_MAX = 12;
export const UNIT_SPACE = "\u202f";
export const unitFormat = (format = "") =>
  format !== "percent" && format !== LINK_FORMAT && format !== FORMULA_DATE_FORMAT && !Object.hasOwn(currencies, format);
// A formula's number result in the chosen number format or with a unit;
// "Link" and "Datum" are no number formats, so a number stays as computed.
export const formulaNumberFormat = (field: Pick<Field, "format" | "unit">) =>
  (!!field.format && field.format !== LINK_FORMAT && field.format !== FORMULA_DATE_FORMAT) || !!fieldUnit(field);
export function fieldUnit(field?: Pick<Field, "format" | "unit">) {
  const unit = field?.unit?.trim();
  return unit && unitFormat(field?.format) ? unit : "";
}
export function withUnit(text: string, field?: Pick<Field, "format" | "unit">) {
  const unit = fieldUnit(field);
  return unit ? `${text}${UNIT_SPACE}${unit}` : text;
}
// A number of a number property (or a formula with a number result) in the
// property's format, decimals and unit.
export function formatFieldNumber(
  value: number,
  field: Pick<Field, "format" | "decimals" | "unit">,
  decimals = field.decimals,
  tag: string = LOCALE_TAG,
) {
  const text = formatNumber(value, field.format, decimals, tag);
  return Number.isFinite(value) ? withUnit(text, field) : text;
}
// A calculated number (a sum, an average, a dashboard's number) in the terms
// of the property it comes from: a number property or a formula with a number
// format or unit (#1802), anything else as the language writes numbers. An
// average of whole numbers keeps `digits` decimals, not ten.
export function calculatedNumberText(
  value: number,
  field: Pick<Field, "type" | "format" | "decimals" | "unit" | "aggregate"> | undefined,
  tag: string = LOCALE_TAG,
  digits = 2,
) {
  if (field && (field.type === "number" || (field.type === "formula" && formulaNumberFormat(field)))) {
    const rounded = field.decimals === undefined && !Number.isInteger(value) ? Number(value.toFixed(field.format === "percent" ? digits + 2 : digits)) : value;
    return formatFieldNumber(rounded, field, field.decimals, tag);
  }
  // A share of checked or filled records, as its cells say it.
  const share = field?.type === "rollup" && percentAggregate(field.aggregate);
  return new Intl.NumberFormat(tag, { maximumFractionDigits: digits, ...(share ? { style: "percent" as const } : {}) }).format(value);
}
// "12 kg" typed or imported into a property with the unit "kg": the number
// part (the unit matched case-insensitively, with or without a space).
// Any other text stays as it is.
export function stripUnit(text: string, field?: Pick<Field, "format" | "unit">) {
  const unit = fieldUnit(field);
  if (!unit) return text;
  const trimmed = text.trim();
  if (trimmed.length <= unit.length || trimmed.slice(-unit.length).toLowerCase() !== unit.toLowerCase())
    return text;
  return trimmed.slice(0, -unit.length).replace(/[\s\u00a0\u202f]+$/, "");
}
// `hours`: the reader's clock where the caller knows it (server-rendered
// pages); a property without its own time format follows it (#1276).
export function formatFieldDate(
  value: unknown,
  field?: Pick<Field, "format" | "timeFormat">,
  zone?: string,
  hours?: ClockHours,
  tag?: string,
) {
  return formatDateValue(value, zone, {
    tag,
    date: field?.format || "",
    time: String(propertyClock(field?.timeFormat, hours)),
  });
}
// "Created time" and "Edited time": SQLite CURRENT_TIMESTAMP text in UTC
// ("2026-11-05 17:39:02"), shown like a date property with time – in the
// viewer's time zone and the field's date format.
export const isTimestampType = (type: Field["type"]) => type === "created_at" || type === "updated_at";
export function formatTimestamp(
  value: unknown,
  field?: Pick<Field, "format" | "timeFormat">,
  zone?: string,
  hours?: ClockHours,
  tag?: string,
) {
  return value ? formatFieldDate(sqlTimestampToIso(value), field, zone, hours, tag) : "";
}
// A formula's date or timestamp result with the format "Datum" (#1385),
// like a date property in the standard format (times in the reader's clock,
// `hours` where the caller knows it); null for any other formula or result
// (it then shows as computed). Exports and the API keep the ISO value.
export function formulaDateText(
  field: Pick<Field, "type" | "format">,
  value: unknown,
  zone?: string,
  hours?: ClockHours,
  tag?: string,
): string | null {
  if (!isFormulaDate(field) || !validDateValue(value)) return null;
  return formatFieldDate(value, undefined, zone, hours, tag);
}
// A rollup's result that is one number or one date: shares as percent, other
// numbers with at most two decimals, the earliest or latest date like a date
// property (#1643). null: anything else (a list, an error, no result).
export function rollupValueText(
  field: Pick<Field, "aggregate">,
  value: unknown,
  zone?: string,
  hours?: ClockHours,
  tag: string = LOCALE_TAG,
): string | null {
  if (typeof value === "number")
    return new Intl.NumberFormat(tag, {
      maximumFractionDigits: 2,
      ...(percentAggregate(field.aggregate) ? { style: "percent" as const } : {}),
    }).format(value);
  return validDateValue(value) ? formatFieldDate(value, undefined, zone, hours, tag) : null;
}
// A formula's number result: in its format or with its unit, else as the
// page's language writes numbers, without grouping (a year stays "2026") and
// without the rounding noise of the computation (#1643). null: no number.
export function formulaNumberText(
  field: Pick<Field, "type" | "format" | "decimals" | "unit">,
  value: unknown,
  tag: string = LOCALE_TAG,
): string | null {
  if (field.type !== "formula" || typeof value !== "number") return null;
  return formulaNumberFormat(field) ? formatFieldNumber(value, field, field.decimals, tag) : formatNumber(value, "plain", field.decimals, tag);
}
// Plain text of a cell as people see it, for the types whose value says it
// all. People, related records, files and sprints need names: lib/cell-label.ts.
export function displayText(
  field: Pick<Field, "type" | "format" | "timeFormat" | "decimals" | "unit" | "aggregate">,
  value: unknown,
  zone?: string,
  hours?: ClockHours,
  tag: string = LOCALE_TAG,
) {
  if (field.type === "number" && typeof value === "number") return formatFieldNumber(value, field, field.decimals, tag);
  const formulaNumber = formulaNumberText(field, value, tag);
  if (formulaNumber !== null) return formulaNumber;
  if (["date", "last_contact", "next_step"].includes(field.type) && typeof value === "string" && value)
    return formatFieldDate(value, field, zone, hours, tag);
  if (isTimestampType(field.type) && typeof value === "string")
    return formatTimestamp(value, field, zone, hours, tag);
  const formulaDate = formulaDateText(field, value, zone, hours, tag);
  if (formulaDate !== null) return formulaDate;
  if (field.type === "rollup") return rollupValueText(field, value, zone, hours, tag) ?? cellText(value);
  return cellText(value);
}

// Number properties shown as stars store whole ratings from 0 to the maximum
// (default 5, at most 10).
export const ratingMax = (f: Partial<Field>) =>
  Math.min(10, Math.max(1, Math.round(f.rollupMax || 5)));
export function numberCell(f: Field, value: unknown): number | null {
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value))
    throw new Error("Ungültige Zahl.");
  if (
    f.rollupDisplay === "rating" &&
    (!Number.isInteger(value) || value < 0 || value > ratingMax(f))
  )
    throw new Error(`Bewertung zwischen 0 und ${ratingMax(f)} Sternen.`);
  return value;
}
