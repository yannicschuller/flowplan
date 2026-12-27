// "In Datenbank umwandeln" (#118): a table of a document becomes a database.
// The browser reads the table's cells as plain text (with the links of a
// cell); lib/api.ts "table.toDatabase" turns them into properties and
// records with the functions here, the same in the browser and on the server.
//
// - The first row names the properties (the header row, or the first row of
//   a table without one); an empty name becomes "Spalte 1" …, names repeat
//   as "Name 2" ….
// - The first column is the title; every other column is typed by its
//   values (empty cells do not count): number, date, checkbox, URL, else text.
import type { Field, FieldType } from "./types";
import { escapeInline } from "./inline-markdown";
import { yesNoWord } from "./checkbox-words";

// The limits of a document's table that becomes a database (written in one
// transaction): 5,000 rows – a CSV goes in batches and may have more
// (lib/import-batches.ts) –, 80 columns, 200 characters per name, 10,000
// per value.
export const TABLE_DATABASE_LIMITS = { rows: 5000, columns: 80, name: 200, text: 10_000, href: 2000 } as const;

// `markdown`: the cell's text with its inline formatting (#126) – kept in
// text properties; the title and other types read `text`.
export type TableCell = { text: string; href?: string; markdown?: string };
export type TableDatabase = { fields: Field[]; rows: Record<string, unknown>[] };

// Numbers in German or English writing: 12, -3, 1,5, 1.5, .5, 1.234,56,
// 1,234.56, 1.234.567. Two different separators: the last one is the
// decimal point; one separator repeated: thousands; one separator once: the
// decimal point.
export function parseNumber(raw: string): number | null {
  // Narrow and non-breaking spaces group thousands too; plain spaces do not
  // (phone numbers stay text).
  const value = raw.trim().replace(/[  ]/g, "").replace(/^−/, "-");
  if (!/^-?(?:\d+(?:[.,]\d+)*|[.,]\d+)$/.test(value)) return null;
  const dots = value.split(".").length - 1,
    commas = value.split(",").length - 1;
  let normal = value;
  if (dots && commas) {
    const decimal = value.lastIndexOf(".") > value.lastIndexOf(",") ? "." : ",";
    const thousands = decimal === "." ? "," : ".";
    // The decimal point comes once, after every thousands separator.
    if ((decimal === "." ? dots : commas) !== 1) return null;
    if (!/^-?\d{1,3}(?:[.,]\d{3})*[.,]\d+$/.test(value)) return null;
    normal = value.split(thousands).join("").replace(",", ".");
  } else if (dots > 1 || commas > 1) {
    if (!/^-?\d{1,3}(?:[.,]\d{3})+$/.test(value)) return null;
    normal = value.replace(/[.,]/g, "");
  } else normal = value.replace(",", ".");
  const number = Number(normal);
  return Number.isFinite(number) ? number : null;
}

// A number in a file or a text, also as JavaScript writes very large and
// small ones ("1e-7") and with a plus; null when it is none. Every place that
// reads a number property's value from text goes through this or, for what a
// person types, lib/number-input.ts (tests/number-reading.test.ts).
export function readNumber(raw: string): number | null {
  const text = raw.trim();
  const n = parseNumber(text.replace(/^\+(?=[\d.,])/, ""));
  if (n !== null) return n;
  const written = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text) ? Number(text) : Number.NaN;
  return Number.isFinite(written) ? written : null;
}

const validDay = (y: number, m: number, d: number) => {
  if (y < 1 || m < 1 || m > 12 || d < 1) return false;
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
};
const day = (y: number, m: number, d: number) =>
  validDay(y, m, d) ? `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` : null;
// ISO dates (2026-11-04, also with a time after it) and the German
// 4.11.2026 / 04.11.2026 (also 04.11.26: 20xx) as YYYY-MM-DD.
export function parseDate(raw: string): string | null {
  const value = raw.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(value);
  if (iso) return day(+iso[1], +iso[2], +iso[3]);
  const german = /^(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})$/.exec(value);
  if (german) return day(german[3].length === 2 ? 2000 + +german[3] : +german[3], +german[2], +german[1]);
  return null;
}

// How a column of an imported file writes its numbers and days. One value
// alone may read two ways: "1,234" is 1.234 in German and 1234 in English,
// "03/04/2026" the third of April or the fourth of March. The other values of
// the column tell: "2,5" makes the comma the decimal separator, "24/12/2026"
// puts the day first. A column that says nothing, or both, decides nothing:
// a lone separator stays the decimal one, such a day stays text. Every
// import of a table reads its columns here.
export type ColumnReading = { decimal?: "." | ","; dayFirst?: boolean };

const SLASHED = /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})(?:,?[ T](\d{1,2}):(\d{2})(?::(\d{2}))?(?: ?([ap])\.?m\.?)?)?$/i;
type Decimal = "." | ",";
const other = (separator: string): Decimal => (separator === "," ? "." : ",");

// The decimal separator this number shows; undefined when it shows none.
function decimalOf(raw: string): Decimal | undefined {
  const value = raw.trim().replace(/[\u00a0\u202f]/g, "").replace(/^[+\-\u2212]/, "");
  const separators = value.replace(/\d/g, "");
  if (!/^[.,]+$/.test(separators) || parseNumber(value) === null) return undefined;
  const last = separators.at(-1)!;
  if (new Set(separators).size > 1) return last as Decimal;
  if (separators.length > 1) return other(last);
  const [whole, digits] = value.split(last);
  // "1,234" could be either; "0,500", ",5", "12,5" and "1234,567" are decimal.
  return digits.length === 3 && /^[1-9]\d{0,2}$/.test(whole) ? undefined : (last as Decimal);
}
// Whether the day comes first in this date; undefined when it could be both.
function dayFirstOf(raw: string): boolean | undefined {
  const [, a, b] = SLASHED.exec(raw.trim()) || [];
  if (!a || (Number(a) > 12) === (Number(b) > 12)) return undefined;
  return Number(a) > 12;
}

export function columnReading(values: Iterable<string>): ColumnReading {
  const decimals = new Set<Decimal>();
  const orders = new Set<boolean>();
  for (const value of values) {
    const decimal = decimalOf(value);
    if (decimal) decimals.add(decimal);
    const dayFirst = dayFirstOf(value);
    if (dayFirst !== undefined) orders.add(dayFirst);
  }
  return {
    ...(decimals.size === 1 ? { decimal: [...decimals][0] } : {}),
    ...(orders.size === 1 ? { dayFirst: [...orders][0] } : {}),
  };
}

export function readColumnNumber(raw: string, reading: ColumnReading): number | null {
  const [, start, separator, thousands] = /^([+\-\u2212]?\d{1,3})([.,])(\d{3})$/.exec(raw.trim()) || [];
  return readNumber(reading.decimal && separator && separator !== reading.decimal ? start + thousands : raw);
}
// A date as parseDate reads it, or with slashes (its time stays with it).
export function readColumnDate(raw: string, reading: ColumnReading = {}): string | null {
  const slashed = SLASHED.exec(raw.trim());
  if (!slashed) return parseDate(raw);
  const [, a, b, year, hour, minute, second, half] = slashed;
  const dayFirst = reading.dayFirst ?? dayFirstOf(raw);
  // The same day either way needs no column to tell.
  if (dayFirst === undefined && Number(a) !== Number(b)) return null;
  const [day, month] = dayFirst === false ? [b, a] : [a, b];
  const date = parseDate(`${day}.${month}.${year}`);
  if (!date || !hour) return date;
  const h = half ? (Number(hour) % 12) + (half.toLowerCase() === "p" ? 12 : 0) : Number(hour);
  if (h > 23 || Number(minute) > 59 || Number(second || 0) > 59 || (half && (Number(hour) < 1 || Number(hour) > 12))) return null;
  return `${date}T${String(h).padStart(2, "0")}:${minute}${second ? `:${second}` : ""}`;
}

const CHECKED = new Set(["✓", "✔", "☑", "✅", "x"]);
const UNCHECKED = new Set(["✗", "✘", "☐", "❌"]);
export function parseCheckbox(raw: string): boolean | null {
  const value = raw.trim().toLowerCase();
  return CHECKED.has(value) ? true : UNCHECKED.has(value) ? false : yesNoWord(value);
}

const URL_PATTERN = /^(?:https?:\/\/|www\.)[^\s<>"]+\.[^\s<>"]+$|^https?:\/\/[^\s<>"]+$/i;
// A web address: the link of a cell that is only that link, or text that
// looks like one ("www." gets https://).
export function cellUrl(cell: TableCell): string | null {
  const text = cell.text.trim();
  if (cell.href && /^https?:\/\//i.test(cell.href) && text) return cell.href;
  if (!URL_PATTERN.test(text)) return null;
  return /^www\./i.test(text) ? `https://${text}` : text;
}

// The type of a column from its values; empty cells do not count, a
// column without values is text.
export function detectColumnType(cells: TableCell[], reading = columnReading(cells.map((c) => c.text))): FieldType {
  const filled = cells.filter((c) => c.text.trim());
  if (!filled.length) return "text";
  if (filled.every((c) => parseNumber(c.text) !== null)) return "number";
  if (filled.every((c) => readColumnDate(c.text, reading) !== null)) return "date";
  if (filled.every((c) => parseCheckbox(c.text) !== null)) return "checkbox";
  if (filled.every((c) => cellUrl(c) !== null)) return "url";
  return "text";
}

// The property names from the first row: trimmed to one line, empty ones
// numbered ("Spalte 3"), repeated ones counted on ("Name 2").
export function headerNames(first: TableCell[], columns: number, label = (n: number) => `Spalte ${n}`): string[] {
  const taken = new Set<string>();
  const names: string[] = [];
  for (let i = 0; i < columns; i++) {
    const base = (first[i]?.text || "").replace(/\s+/g, " ").trim().slice(0, TABLE_DATABASE_LIMITS.name) || label(i + 1);
    let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base.slice(0, TABLE_DATABASE_LIMITS.name - String(n).length - 1)} ${n}`;
    taken.add(name.toLowerCase());
    names.push(name);
  }
  return names;
}

export function cellValue(type: FieldType, cell: TableCell, formatted = false, reading: ColumnReading = {}): unknown {
  const text = cell.text.trim();
  if (formatted && type === "text") {
    if (!text) return null;
    const markdown = cell.markdown?.trim() ? cell.markdown.trim() : escapeInline(text);
    return markdown.slice(0, TABLE_DATABASE_LIMITS.text);
  }
  if (type === "checkbox") return text ? parseCheckbox(text) === true : false;
  if (!text) return null;
  if (type === "number") return readColumnNumber(text, reading);
  if (type === "date") return readColumnDate(text, reading);
  if (type === "url") return cellUrl(cell)?.slice(0, TABLE_DATABASE_LIMITS.href) ?? null;
  return text.slice(0, TABLE_DATABASE_LIMITS.text);
}

// The whole table: the first row names the properties, the others become
// records (rows without any text are left out).
export function tableToDatabase(table: TableCell[][], label?: (n: number) => string): TableDatabase {
  const columns = Math.max(1, ...table.map((row) => row.length));
  const [first = [], ...body] = table;
  const names = headerNames(first, columns, label);
  const records = body.filter((row) => row.some((c) => c?.text.trim()));
  const readings = names.map((_, i) => columnReading(records.map((row) => row[i]?.text || "")));
  const fields: Field[] = names.map((name, i) => ({
    id: i === 0 ? "title" : `f${i}`,
    name,
    type: i === 0 ? "text" : detectColumnType(records.map((row) => row[i] || { text: "" }), readings[i]),
  }));
  const rows = records.map((row) =>
    Object.fromEntries(
      fields.flatMap((field, i) => {
        const value = cellValue(field.type, row[i] || { text: "" }, i > 0, readings[i]);
        return value === null ? [] : [[field.id, value]];
      }),
    ),
  );
  return { fields, rows };
}
