// A Flowplan database as cells: written once, without a connection to it.
// The records come as the CSV of a view, which holds only what the person
// may see (lib/row-window.ts).
import Papa from "papaparse";
import { csvImportText } from "@/lib/cell-text";
import { currencies } from "@/lib/currencies";
import { browserZone, isTimed, localValue, validDateValue } from "@/lib/date-values";
import { fieldUnit } from "@/lib/field-format";
import { frozenFirst, frozenIds } from "@/lib/frozen-columns";
import { withoutButtons } from "@/lib/record-button";
import type { Field, View } from "@/lib/types";
import { viewHiddenFields } from "@/lib/view-toolbar";
import { dateFormat } from "./actions";
import { LAST_COLUMN, LAST_ROW, type Area, type Op } from "./ops";
import type { SheetView } from "./view";

export const MOST_ROWS = 10_000;
const MOST_CELLS = 200_000,
  LONGEST = 32_767;

// The columns as the view shows them, the title among them always.
export function columnsOf(view: View, fields: Field[]): Field[] {
  const order = view.fieldOrder ?? [],
    place = (f: Field) => (order.includes(f.id) ? order.indexOf(f.id) : 999),
    hidden = viewHiddenFields(view, fields);
  // A button has no column in the database's CSV either (#2087).
  const shown = withoutButtons(fields).sort((a, b) => place(a) - place(b)).filter((f) => !hidden.includes(f.id));
  const list = view.type === "table" ? frozenFirst(shown, frozenIds(view, shown.map((f) => f.id))) : shown;
  return !fields[0] || list.includes(fields[0]) ? list : [fields[0], ...list];
}

export type Column = { name: string; cells: string[]; format?: string };
const NUMBER = /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i;
// Text the engine would read as something else than text.
const OTHER = /^\s*[^\p{L}\s]|^(?:true|false|wahr|falsch|vrai|faux|verdadero|falso|vero)$|^\p{L}{3,10}\.?[\s-]*\d/iu;
const plain = (value: string) => (OTHER.test(value) ? `'${value}` : value).slice(0, LONGEST);
const FIRST = Date.UTC(1899, 11, 30);
// The day as spreadsheets count them; null before they begin.
export function serial(value: string, zone: string): number | null {
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d)(?::(\d\d))?)?/.exec(localValue(value, zone));
  if (!m) return null;
  const day = (Date.UTC(+m[1], +m[2] - 1, +m[3]) - FIRST) / 86_400_000;
  return day < 61 ? null : day + (+(m[4] ?? 0) * 3600 + +(m[5] ?? 0) * 60 + +(m[6] ?? 0)) / 86_400;
}
const signOf = (code: string) => new Intl.NumberFormat("en", { style: "currency", currency: code, currencyDisplay: "narrowSymbol" }).formatToParts(1).find((p) => p.type === "currency")!.value;

export function columnFrom(field: Field, texts: string[], language: string, zone = browserZone()): Column {
  const name = plain(field.name),
    filled = texts.filter(Boolean),
    every = (what: (text: string) => boolean) => filled.length > 0 && filled.every(what);
  if (field.type === "checkbox") return { name, cells: texts.map((text) => (text === "true" ? "TRUE" : text ? "FALSE" : "")) };
  const computed = field.type === "formula" || field.type === "rollup";
  if (["date", "created_at", "updated_at", "last_contact", "next_step"].includes(field.type) || (computed && every(validDateValue))) {
    const timed = filled.some(isTimed),
      wanted = field.type === "formula" ? "" : field.format,
      short = wanted === "long" ? dateFormat(language, "long") : wanted === "eu" ? "dd.mm.yyyy" : wanted === "iso" ? "yyyy-mm-dd" : wanted === "us" ? "mm/dd/yyyy" : dateFormat(language, "short");
    const cells = texts.map((text) => {
      const n = validDateValue(text) ? serial(text, zone) : null;
      return n === null ? plain(text) : String(n);
    });
    return { name, cells, format: timed ? `${short} hh:mm` : short };
  }
  const numeric = ["number", "progress", "time", "id"].includes(field.type) || computed;
  if (!numeric || !every((text) => NUMBER.test(text))) return { name, cells: texts.map(plain) };
  // Worked for, in seconds.
  if (field.type === "time") return { name, cells: texts.map((text) => (text ? String(+text / 86_400) : "")), format: "[h]:mm" };
  // As many digits as there are, where the property names none.
  const digits = (times = 1, most = 10) => field.decimals ?? Math.min(most, Math.max(0, ...filled.slice(0, 1000).map((text) => String(+(+text * times).toFixed(10)).split(".")[1]?.length ?? 0)));
  const code = (whole: string, n: number) => (n ? `${whole}.${"0".repeat(n)}` : whole);
  const currency = Object.hasOwn(currencies, field.format ?? "") ? currencies[field.format as keyof typeof currencies][1] : null,
    unit = fieldUnit(field);
  let format: string | undefined;
  if (currency) {
    const n = field.decimals ?? new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2,
      sign = `"${signOf(currency)}"`;
    format = language === "en" ? `${sign}${code("#,##0", n)}` : `${code("#,##0", n)} ${sign}`;
  } else if (field.format === "percent" || field.type === "progress") format = `${code("0", field.type === "progress" ? 0 : digits(100, 2))}%`;
  else if (field.format === "decimal2") format = code("#,##0", field.decimals ?? 2);
  else if (unit) format = `${code("#,##0", digits())} "${unit.replace(/"/g, "")}"`;
  else if (field.decimals !== undefined) format = code(field.format === "plain" ? "0" : "#,##0", field.decimals);
  return { name, cells: texts, format };
}
// The CSV: a heading, then the records; as many as fit.
export function table(csv: string, fields: Field[], language: string, zone?: string): { columns: Column[]; rows: number; total: number } {
  const lines = (Papa.parse<string[]>(csv.replace(/^\ufeff/, ""), { skipEmptyLines: false }).data as string[][]).slice(1);
  // A last line break is no record.
  while (lines.length && lines[lines.length - 1].length < fields.length && !lines[lines.length - 1].join("")) lines.pop();
  const rows = Math.min(lines.length, MOST_ROWS, Math.floor(MOST_CELLS / fields.length));
  return { columns: fields.map((field, c) => columnFrom(field, lines.slice(0, rows).map((line) => csvImportText(line[c] ?? "")), language, zone)), rows, total: lines.length };
}

export const placeFor = (r: number, c: number, columns: number, rows: number): Area | null => (r + rows > LAST_ROW || c + columns - 1 > LAST_COLUMN ? null : [r, c, r + rows, c + columns - 1]);
export function occupied(view: SheetView, s: string, a: Area): boolean {
  const [r1, c1, r2, c2] = view.within(a, s),
    i = view.book.index(s);
  for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) if (view.live.getCellContent(i, r, c)) return true;
  return view.live.getMergedCells(i).some((m) => m.row <= a[2] && m.column <= a[3] && m.row + m.height > a[0] && m.column + m.width > a[1]);
}
// One step to undo.
export function insert(view: SheetView, s: string, a: Area, columns: Column[]) {
  const [r, c, end] = a,
    i = view.book.index(s),
    rows = end - r;
  const ops: Op[] = [];
  if (view.live.getMergedCells(i).some((m) => m.row <= end && m.column <= a[3] && m.row + m.height > r && m.column + m.width > c)) ops.push({ k: "unmerge", s, a });
  const line = (y: number) => columns.map((column) => column.cells[y]);
  ops.push({ k: "cells", s, r, c, t: [columns.map((column) => column.name), ...Array.from({ length: rows }, (_, y) => line(y))], y: [], styles: [], l: "en" });
  ops.push({ k: "style", s, a: [r, c, r, a[3]], p: "font.b", v: "true" });
  columns.forEach((column, x) => {
    if (column.format && rows) ops.push({ k: "style", s, a: [r + 1, c + x, end, c + x], p: "num_fmt", v: column.format });
    // Wide enough for what is in it, up to a point; never narrower.
    const longest = Math.max(column.name.length + 1, ...column.cells.slice(0, 500).map((text) => (column.format ? Math.min(text.length, 6) + column.format.replace(/["[\]]/g, "").length * 0.8 : text.length))),
      px = Math.round(Math.min(280, longest * 7.5 + 16));
    if (px > view.live.getColumnWidth(i, c + x) && view.live.getColumnWidth(i, c + x) > 0) ops.push({ k: "width", s, from: c + x, to: c + x, px });
  });
  view.run(ops);
}
