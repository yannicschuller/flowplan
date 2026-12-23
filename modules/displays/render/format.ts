// Texts, dates, numbers and colours of render models, written out for the
// display's language, zone and clock (docs/specs/displays.md §6).
import { createHash } from "node:crypto";
import { translate, localeTag } from "@/modules/i18n/i18n";
import { cellLabel } from "@/modules/database-model/cell-label";
import { cellText } from "@/modules/shared/cell-text";
import { isOneOf } from "@/modules/shared/is-one-of";
import { clockText } from "@/modules/ui/clock-date";
import { BLOCK_COLOR_NAMES } from "@/modules/document-model/block-colors";
import { highlightColorList, textColorList } from "@/modules/shared/text-colors";
import { formatFieldNumber, formulaNumberFormat, isFormulaDate } from "@/modules/database-model/field-format";
import { isTimestampType } from "@/modules/database-model/date-field-types";
import { isCellNumber, isCellText } from "@/modules/database-model/empty-value";
import { isTimed, localValue, sqlTimestampToIso, validDateValue } from "@/modules/shared/date-values";
import { optionColor } from "@/modules/shared/option-colors";
import { personIds } from "@/modules/database-model/person-values";
import type { Field, Row } from "@/modules/shared/types";
import type { PaletteColor, RenderContext, TableCell } from "../types";

type CellValue = Row["cells"][string];
export type Format = Pick<RenderContext, "lang" | "zone" | "hour12">;

// A stable id that says nothing about the record it stands for.
export const opaqueId = (...parts: (string | number)[]) => createHash("sha256").update(parts.join("\u0000")).digest("base64url").slice(0, 16);

// One line of at most `max` characters.
export function line(text: string, max = 200) {
  const flat = text.replace(/\s+/g, " ").trim();
  return clip(flat, max);
}
export function clip(text: string, max: number) {
  if (text.length <= max) return text;
  const chars = Array.from(text.slice(0, max * 2));
  return chars.length <= max ? text.slice(0, max * 2) : chars.slice(0, max - 1).join("").trimEnd() + "…";
}

// ---- Colours ----

export const paletteColor = (value: CellValue): PaletteColor | undefined => (isOneOf(BLOCK_COLOR_NAMES, value) ? value : undefined);
const rgb = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
// The palette's name for a stored text colour; none for black, white and
// near-greys (the display's own text colour reads better).
export function nearestColor(value: CellValue): PaletteColor | undefined {
  const hex = isCellText(value) ? value.toLowerCase() : "";
  if (!/^#[0-9a-f]{6}$/.test(hex)) return undefined;
  const exact = [...textColorList, ...highlightColorList].find((c) => c.hex === hex);
  if (exact) return exact.id;
  const wanted = rgb(hex);
  if (Math.max(...wanted) - Math.min(...wanted) < 48) return undefined;
  let best: PaletteColor | undefined,
    distance = Infinity;
  for (const color of textColorList) {
    const d = rgb(color.hex).reduce((sum, part, i) => sum + (part - wanted[i]) ** 2, 0);
    if (d < distance) [best, distance] = [color.id, d];
  }
  return best;
}

// ---- Dates and numbers ----

const formats = new Map<string, Intl.DateTimeFormat>();
function dayText(tag: string, day: string, options: Intl.DateTimeFormatOptions) {
  const key = `${tag} ${JSON.stringify(options)}`;
  let format = formats.get(key);
  if (!format) {
    if (formats.size > 200) formats.clear();
    formats.set(key, (format = new Intl.DateTimeFormat(tag, { ...options, timeZone: "UTC" })));
  }
  return format.format(new Date(`${day}T12:00:00Z`));
}
export const shortDay = (day: string, f: Format) => dayText(localeTag(f.lang), day, { day: "numeric", month: "short", year: "numeric" });
export const monthText = (month: string, f: Format) => dayText(localeTag(f.lang), `${month}-01`, { month: "short", year: "numeric" });

// A stored date value in the property's own date and time format; unlike in
// the app without the zone's offset (a display has one zone).
export function dateText(value: CellValue, field: Pick<Field, "format" | "timeFormat"> | undefined, f: Format): string {
  if (!validDateValue(value)) return "";
  const local = localValue(value, f.zone);
  const day = local.slice(0, 10),
    [y, m, d] = day.split("-");
  const style = field?.format;
  const date =
    style === "iso"
      ? day
      : style === "eu"
        ? `${d}.${m}.${y}`
        : style === "us"
          ? `${m}/${d}/${y}`
          : style === "long"
            ? dayText(localeTag(f.lang), day, { day: "numeric", month: "long", year: "numeric" })
            : shortDay(day, f);
  if (!isTimed(value)) return date;
  const clock = field?.timeFormat === "12" ? 12 : field?.timeFormat === "24" ? 24 : f.hour12 ? 12 : 24;
  return `${date}, ${clockText(Number(local.slice(11, 13)), local.slice(14, 16), clock)}`;
}
export function numberText(value: number, field: Field | undefined, f: Format, digits = 2): string {
  const tag = localeTag(f.lang);
  if (field && (field.type === "number" || (field.type === "formula" && formulaNumberFormat(field)))) {
    // An average of whole numbers keeps two decimals, not ten.
    const rounded = field.decimals === undefined && !Number.isInteger(value) ? Number(value.toFixed(field.format === "percent" ? digits + 2 : digits)) : value;
    return formatFieldNumber(rounded, field, field.decimals, tag);
  }
  return new Intl.NumberFormat(tag, { maximumFractionDigits: digits }).format(value);
}

// ---- Cells ----

export type CellContext = Format & {
  fields: Field[];
  members: Map<string, string>;
  // Records of related databases the display may name (records.ts).
  related: Record<string, Row[]>;
  sprints: { id: string; name: string }[];
};
// A property's value as a display shows it; null when there is nothing.
export function cell(field: Field, value: CellValue, c: CellContext, max = 200): TableCell | null {
  const t = translate(c.lang);
  if (field.type === "checkbox") return { text: value === true ? "✓" : "", done: value === true };
  if (value === null || value === undefined || value === "" || (Array.isArray(value) && !value.length)) return null;
  if (value === "#ACCESS") return { text: t("Nicht verfügbar", "Not available") };
  let text: string;
  let color: PaletteColor | undefined;
  if (field.type === "date" || isTimestampType(field.type)) text = dateText(isTimestampType(field.type) ? sqlTimestampToIso(value) : value, field, c);
  else if (isFormulaDate(field) && validDateValue(value)) text = dateText(value, undefined, c);
  else if (["number", "formula", "rollup"].includes(field.type) && isCellNumber(value)) text = numberText(value, field, c);
  else if (field.type === "progress" && isCellNumber(value)) text = new Intl.NumberFormat(localeTag(c.lang), { style: "percent", maximumFractionDigits: 0 }).format(value);
  else if (["person", "created_by", "updated_by"].includes(field.type)) text = people(value, c.members).join(", ");
  else if (field.type === "checklist") {
    const items: ({ done?: boolean } | null)[] = Array.isArray(value) ? value : [];
    text = `${items.filter((item) => item?.done).length}/${items.length}`;
  } else if (field.type === "files") text = String(Array.isArray(value) ? value.length : 1);
  else if (value === true || value === false) text = value ? t("Ja", "Yes") : t("Nein", "No");
  else text = cellLabel(field, value, { fields: c.fields, related: c.related, sprints: c.sprints, t });
  if (field.type === "select") color = paletteColor(optionColor(field, String(value)));
  else if (field.type === "multiselect" && Array.isArray(value) && value.length === 1) color = paletteColor(optionColor(field, String(value[0])));
  text = line(text, max);
  return text ? { text, ...(!!color && { color }) } : null;
}
export const people = (value: CellValue, members: Map<string, string>) =>
  personIds(value).flatMap((id) => {
    const name = members.get(id);
    return name ? [name] : [];
  });
export const recordTitle = (fields: Field[], row: Pick<Row, "cells">, f: Format) =>
  line(cellText(row.cells[fields[0]?.id || "title"])) || translate(f.lang)("Ohne Titel", "Untitled");
export const millis = (stored: CellValue) => {
  const at = Date.parse(String(sqlTimestampToIso(stored) ?? ""));
  return Number.isFinite(at) ? at : 0;
};
