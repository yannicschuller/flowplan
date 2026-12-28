// Placeholders from a record in mail templates, text snippets and serial
// mail (#1441, docs/specs/mail.md "Serial mail"): `{First name}` is the
// value of the record's property "First name", `{Company|there}` the value
// of "Company" or, when it is empty, "there". Property names are matched
// without regard to case, accents and repeated spaces. A name that is no
// property of the database stays as written and is reported as unknown, so
// a serial mail with a typo is not sent. Values are plain text: rich text
// loses its formatting, options and lists are joined with ", ", dates are
// written in the sender's language, people by their names. Relations,
// rollups and formulas are not read (they come out empty: use a fallback).
// Pure, for tests/serial-mail.test.ts.
import { formatFieldNumber } from "@/modules/database-model/field-format";
import { toPlain } from "@/modules/shared/inline-markdown";
import type { Row } from "@/modules/shared/types";
import { isNumber, isText } from "../plain-text";

export type PlaceholderField = { id: string; name: string; type: string; noTime?: boolean; decimals?: number; format?: string; unit?: string; options?: string[] };
export type PlaceholderContext = {
  // BCP 47 tag of the sender's language, for dates and numbers.
  locale: string;
  // People's names by member id (person properties).
  people?: Record<string, string>;
  // How a ticked and an unticked checkbox read.
  yes: string;
  no: string;
};

// `{name}` or `{name|fallback}`: no braces or line breaks inside, names
// up to 80 characters.
const PLACEHOLDER = /\{([^{}\n|]{1,80})(?:\|([^{}\n]{0,200}))?\}/g;

export const foldPlaceholder = (name: string) =>
  name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

// The placeholders a text uses, each name once (in the order they appear).
export function placeholdersIn(text: string): string[] {
  const seen = new Map<string, string>();
  for (const match of text.matchAll(PLACEHOLDER)) {
    const name = match[1].trim();
    if (name && !seen.has(foldPlaceholder(name))) seen.set(foldPlaceholder(name), name);
  }
  return [...seen.values()];
}

export const hasPlaceholders = (text: string) => placeholdersIn(text).length > 0;

const READ = new Set(["text", "number", "date", "select", "multiselect", "status", "checkbox", "url", "email", "phone", "person", "created_by", "updated_by", "created_at", "updated_at", "id"]);

function dateText(value: string, locale: string, noTime?: boolean): string {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  try {
    if (day) return new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])).toLocaleDateString(locale, { dateStyle: "long" });
    const at = new Date(value.includes("T") || value.includes("Z") ? value : value.replace(" ", "T") + "Z");
    if (Number.isNaN(at.getTime())) return value;
    return noTime ? at.toLocaleDateString(locale, { dateStyle: "long" }) : at.toLocaleString(locale, { dateStyle: "long", timeStyle: "short" });
  } catch {
    return value;
  }
}

// One cell as the text a placeholder puts in.
export function placeholderValue(field: PlaceholderField, value: Row["cells"][string], ctx: PlaceholderContext): string {
  if (value === null || value === undefined || value === "") return field.type === "checkbox" ? ctx.no : "";
  if (!READ.has(field.type)) return "";
  const list = Array.isArray(value) ? value : [value];
  switch (field.type) {
    case "checkbox":
      return value === true || value === "true" || value === 1 ? ctx.yes : ctx.no;
    case "number": {
      const n = isNumber(value) ? value : Number(value);
      if (!Number.isFinite(n)) return "";
      // Currency and percent as the cell shows them.
      if (field.format && !field.unit) return formatFieldNumber(n, { format: field.format }, field.decimals, ctx.locale);
      let out: string;
      try {
        out = n.toLocaleString(ctx.locale, { maximumFractionDigits: isNumber(field.decimals) ? Math.min(10, Math.max(0, field.decimals)) : 2 });
      } catch {
        out = String(n);
      }
      return field.unit ? `${out} ${field.unit}` : out;
    }
    case "date":
    case "created_at":
    case "updated_at":
      return list
        .filter(isText)
        .map((v) => dateText(v, ctx.locale, field.noTime))
        .join(" – ");
    case "person":
    case "created_by":
    case "updated_by":
      return list
        .map((v) => ctx.people?.[String(v)] ?? "")
        .filter(Boolean)
        .join(", ");
    default:
      return list
        .map((v) => (isText(v) || isNumber(v) ? toPlain(String(v)) : ""))
        .map((v) => v.replace(/\s+/g, " ").trim())
        .filter(Boolean)
        .join(", ");
  }
}

// A record's values by folded property name.
export function recordValues(fields: PlaceholderField[], cells: Row["cells"], ctx: PlaceholderContext): Map<string, string> {
  const out = new Map<string, string>();
  for (const field of fields) {
    const key = foldPlaceholder(field.name);
    if (!key || out.has(key)) continue;
    out.set(key, placeholderValue(field, Object.hasOwn(cells, field.id) ? cells[field.id] : undefined, ctx));
  }
  return out;
}

export type Filled = { text: string; unknown: string[]; empty: string[] };

// The text with each placeholder replaced: the value, else the fallback,
// else nothing. Without `values` (no record known) every placeholder takes
// its fallback. Unknown names (no such property) stay as written.
export function fillPlaceholders(text: string, values: Map<string, string> | null, known?: Set<string>): Filled {
  const unknown = new Set<string>(),
    empty = new Set<string>();
  const out = text.replace(PLACEHOLDER, (whole, rawName: string, fallback: string | undefined) => {
    const name = rawName.trim();
    const key = foldPlaceholder(name);
    const isKnown = values ? values.has(key) : known ? known.has(key) : true;
    if (!isKnown) {
      unknown.add(name);
      return whole;
    }
    const value = values?.get(key) ?? "";
    if (value) return value;
    if (!fallback) empty.add(name);
    return fallback ?? "";
  });
  return { text: out, unknown: [...unknown], empty: [...empty] };
}

// A subject stays one line.
export const oneLine = (text: string) => text.replace(/[\r\n]+/g, " ").trim();
