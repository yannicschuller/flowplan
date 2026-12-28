// What the tools do: the same for the toolbar, the menu of a cell and the
// keyboard. All of it through records (ops.ts), each a step to undo.
import { Model } from "@ironcalc/wasm";
import type { Op } from "./op";
import { areaName, LAST_COLUMN, LAST_ROW, type Area } from "./refs";
import { cross, placedRule, without } from "./own";
import { columnsOnly, rowsOnly, type SheetView } from "./view";

// ---- Number formats ----

export type FormatKind = "general" | "number" | "currency" | "percent" | "date" | "time" | "text" | "other";
export function kindOf(format: string): FormatKind {
  if (/^general$/i.test(format)) return "general";
  const code = format.replace(/"[^"]*"|\\.|\[(?!\$|h|m|s)[^\]]*\]/gi, "");
  if (code === "@") return "text";
  if (/[€$£¥]|CHF|\[\$/.test(format)) return "currency";
  if (/[dy]|mmm/i.test(code)) return "date";
  if (/h|ss/i.test(code)) return "time";
  if (code.includes("%")) return "percent";
  return /^[#0,.\s;()_\-+*?]+$/.test(code.replace(/\[red\]/gi, "")) ? "number" : "other";
}
export type Money = "€" | "$" | "£" | "CHF";
export const money = (sign: Money, language: string) => (language === "en" && sign !== "CHF" ? `"${sign}"#,##0.00` : `#,##0.00 "${sign}"`);
export const dateFormat = (language: string, kind: "short" | "long" | "time" | "both") => {
  const short = language === "en" ? "yyyy-mm-dd" : language === "de" ? "dd.mm.yyyy" : "dd/mm/yyyy";
  return kind === "short" ? short : kind === "time" ? "hh:mm" : kind === "both" ? `${short} hh:mm` : language === "en" ? "mmmm d, yyyy" : language === "de" ? "d. mmmm yyyy" : "d mmmm yyyy";
};
// One digit more or less behind the point, in every part of the format.
export function decimals(format: string, by: 1 | -1, shown: string): string {
  if (/^general$/i.test(format)) {
    const digits = /[.,](\d+)$/.exec(shown)?.[1].length ?? 0,
      next = Math.max(0, Math.min(15, digits + by));
    return next ? `0.${"0".repeat(next)}` : "0";
  }
  return format
    .split(/("[^"]*"|\\.|\[[^\]]*\])/)
    .map((part, i) =>
      i % 2
        ? part
        : part.replace(/([0#?])(?:\.([0#?]*))?(?![0#?,.])/g, (all, last: string, after?: string) => {
            const next = Math.max(0, Math.min(15, (after?.length ?? 0) + by));
            return next ? `${last}.${"0".repeat(next)}` : last;
          }),
    )
    .join("");
}
export const formatted = (view: SheetView, format: string) => view.style("num_fmt", format);
export function changeDecimals(view: SheetView, by: 1 | -1) {
  const { r, c } = view.selection();
  formatted(view, decimals(view.look(r, c).num_fmt, by, view.live.getFormattedCellValue(view.index, r, c)));
}

// ---- Text ----

export function toggle(view: SheetView, key: "b" | "i" | "u" | "strike") {
  const { r, c } = view.selection();
  view.style(`font.${key}`, String(!view.look(r, c).font[key]));
}
const roomy = (view: SheetView, a: Area, change: { sz?: number; wrap?: boolean }, shrink = false): Op[] => {
  const [r1, , r2] = view.within(a),
    i = view.index,
    out: Op[] = [];
  if (r2 - r1 > 300) return out;
  for (let r = r1; r <= r2; r++) {
    const now = view.live.getRowHeight(i, r),
      px = view.heightFor(r, { ...change, a });
    if (now && (px > now || (shrink && px < now))) out.push({ k: "height", s: view.sheet, from: r, to: r, px });
  }
  return out;
};
export function fontSize(view: SheetView, size: number) {
  const { s, a } = view.selection(),
    sz = Math.max(6, Math.min(96, Math.round(size)));
  view.run([{ k: "style", s, a, p: "font.size", v: String(sz) }, ...roomy(view, a, { sz })]);
}
export function wrap(view: SheetView, on: boolean) {
  const { s, a } = view.selection();
  view.run([{ k: "style", s, a, p: "alignment.wrap_text", v: String(on) }, ...roomy(view, a, { wrap: on }, !on)]);
}
export function align(view: SheetView, way: "horizontal" | "vertical", value: string) {
  view.style(`alignment.${way}`, value);
}

// ---- Rows, columns, cells ----

export function insert(view: SheetView, what: "above" | "below" | "left" | "right") {
  const { s, a } = view.selection(),
    rows = what === "above" || what === "below";
  if (rows ? columnsOnly(a) : rowsOnly(a)) return;
  const n = rows ? a[2] - a[0] + 1 : a[3] - a[1] + 1,
    at = what === "above" ? a[0] : what === "below" ? a[2] + 1 : what === "left" ? a[1] : a[3] + 1;
  view.run([{ k: rows ? "ir" : "ic", s, at, n, name: view.book.name(s) }]);
  const next: Area = rows ? [at, a[1], at + n - 1, a[3]] : [a[0], at, a[2], at + n - 1];
  view.go(s, next);
}
export function remove(view: SheetView, what: "rows" | "columns") {
  const { s, a } = view.selection(),
    rows = what === "rows";
  if (rows ? columnsOnly(a) : rowsOnly(a)) return;
  view.run([{ k: rows ? "dr" : "dc", s, at: rows ? a[0] : a[1], n: rows ? a[2] - a[0] + 1 : a[3] - a[1] + 1, name: view.book.name(s) }]);
  view.go(s, rows ? [a[0], a[1], a[0], a[3]] : [a[0], a[1], a[2], a[1]]);
}
export function hide(view: SheetView, by: "rows" | "columns", on: boolean) {
  const { s, a } = view.selection();
  if (by === "rows" ? columnsOnly(a) : rowsOnly(a)) return;
  view.run([{ k: "hide", s, by, from: by === "rows" ? a[0] : a[1], to: by === "rows" ? a[2] : a[3], on }]);
}
export function hidden(view: SheetView, by: "rows" | "columns"): boolean {
  const { a } = view.selection(),
    [from, to] = by === "rows" ? [a[0], view.within(a)[2]] : [a[1], view.within(a)[3]];
  for (let n = from; n <= Math.min(to, from + 2000); n++) if ((by === "rows" ? view.live.getRowHeight(view.index, n) : view.live.getColumnWidth(view.index, n)) === 0) return true;
  return false;
}
export function fitColumns(view: SheetView) {
  const { s, a } = view.selection(),
    [, from, , to] = view.within(a);
  view.run(Array.from({ length: Math.min(200, to - from + 1) }, (_, n): Op => ({ k: "width", s, from: from + n, to: from + n, px: view.widthFor(from + n) })));
}
export function fitRows(view: SheetView) {
  const { s, a } = view.selection(),
    [from, , to] = view.within(a);
  view.run(Array.from({ length: Math.min(300, to - from + 1) }, (_, n): Op => ({ k: "height", s, from: from + n, to: from + n, px: view.heightFor(from + n) })));
}
export const frozen = (view: SheetView) => ({ rows: view.live.getFrozenRowsCount(view.index), columns: view.live.getFrozenColumnsCount(view.index) });
export function freeze(view: SheetView, rows: number, columns: number) {
  const { s } = view.selection(),
    now = frozen(view),
    ops: Op[] = [];
  if (now.rows !== rows) ops.push({ k: "freeze", s, by: "rows", n: Math.min(rows, 50) });
  if (now.columns !== columns) ops.push({ k: "freeze", s, by: "columns", n: Math.min(columns, 30) });
  view.run(ops);
}
export function clear(view: SheetView, what: "contents" | "formatting") {
  const { s, a } = view.selection();
  // The look rules give goes, too.
  const rules = what === "formatting" ? (view.book.info.rules?.[s] ?? []) : [];
  const carved = rules.flatMap((rule): Op[] => {
    if (!rule.areas.some((one) => cross(one, a))) return [];
    const areas = rule.areas.flatMap((one) => without(one, a)),
      { id, ...body } = areas.length ? placedRule(rule, areas) : rule;
    return [{ k: "rule", s, id, rule: areas.length ? body : null }];
  });
  view.run([...carved, { k: "clear", s, a, what }]);
}
const overlaps = (a: Area, m: { row: number; column: number; width: number; height: number }) => m.row <= a[2] && m.row + m.height > a[0] && m.column <= a[3] && m.column + m.width > a[1];
export const merged = (view: SheetView) => {
  const { a } = view.selection();
  return view.live.getMergedCells(view.index).some((m) => overlaps(a, m));
};
export function merge(view: SheetView, how: "cells" | "center" | "across" | "none") {
  const { s, a } = view.selection();
  if (columnsOnly(a) || rowsOnly(a)) return;
  if (how === "none") return view.run([{ k: "unmerge", s, a }]);
  const ops: Op[] = [];
  if (merged(view)) ops.push({ k: "unmerge", s, a });
  // One text can stay: the first there is.
  for (const [r1, r2] of how === "across" ? Array.from({ length: a[2] - a[0] + 1 }, (_, n) => [a[0] + n, a[0] + n]) : [[a[0], a[2]]]) {
    let first = view.content(r1, a[1]);
    for (let r = r1; r <= r2; r++)
      for (let c = a[1]; c <= a[3]; c++) {
        if (r === r1 && c === a[1]) continue;
        const text = view.content(r, c);
        if (!text) continue;
        if (!first) ops.push({ k: "in", s, r: r1, c: a[1], t: (first = text), l: view.language });
        ops.push({ k: "clear", s, a: [r, c, r, c], what: "contents" });
      }
  }
  ops.push({ k: "merge", s, a, how });
  view.run(ops);
  view.go(s, a);
}

// ---- Functions ----

// A function's name in the person's language.
let dictionary: Model | null = null;
export function functionName(name: string, language: string): string {
  try {
    dictionary ??= new Model("names", "en", "UTC", "en");
    dictionary.setLanguage("en");
    dictionary.setUserInput(0, 1, 1, `=${name}(B1)`);
    dictionary.setLanguage(language);
    return /^=@?([^(]+)\(/.exec(dictionary.getCellContent(0, 1, 1))?.[1] ?? name;
  } catch {
    return name;
  }
}
export type Quick = "SUM" | "AVERAGE" | "COUNT" | "MIN" | "MAX";
// Under or beside the selected numbers, or those above or left of the cell.
// false: nothing to calculate with; the person writes it themselves.
export function quick(view: SheetView, fn: Quick): boolean {
  const { s, r, c, a: whole } = view.selection(),
    a = view.within(whole),
    i = view.index,
    m = view.live;
  const number = (y: number, x: number) => m.getCellType(i, y, x) === 1 && m.getCellContent(i, y, x) !== "";
  const formula = (r1: number, c1: number, r2: number, c2: number) => `=${fn}(${areaName([r1, c1, r2, c2])})`;
  if (a[2] > a[0] || a[3] > a[1]) {
    const ops: Op[] = [];
    let last: Area;
    if (a[0] === a[2]) {
      const at = view.content(a[0], a[3]) === "" ? a[3] : a[3] + 1;
      if (at > LAST_COLUMN) return true;
      ops.push({ k: "in", s, r: a[0], c: at, t: formula(a[0], a[1], a[0], at - 1), l: "en" });
      last = [a[0], at, a[0], at];
    } else {
      let empty = true;
      for (let x = a[1]; x <= a[3]; x++) if (view.content(a[2], x) !== "") empty = false;
      const at = empty ? a[2] : a[2] + 1;
      if (at > LAST_ROW) return true;
      for (let x = a[1]; x <= a[3]; x++) {
        let any = false;
        for (let y = a[0]; y < at && !any; y++) any = number(y, x);
        if (any) ops.push({ k: "in", s, r: at, c: x, t: formula(a[0], x, at - 1, x), l: "en" });
      }
      last = [at, a[1], at, a[3]];
    }
    view.run(ops);
    view.go(s, last);
    return true;
  }
  let top = r - 1;
  if (top >= 1 && number(top, c)) {
    while (top > 1 && number(top - 1, c)) top--;
    view.run([{ k: "in", s, r, c, t: formula(top, c, r - 1, c), l: "en" }]);
    return true;
  }
  let left = c - 1;
  if (left >= 1 && number(r, left)) {
    while (left > 1 && number(r, left - 1)) left--;
    view.run([{ k: "in", s, r, c, t: formula(r, left, r, c - 1), l: "en" }]);
    return true;
  }
  return false;
}
// What the bar at the bottom says of several cells.
export function totals(view: SheetView): { count: number; numbers: number; sum: number } | null {
  const { a: whole } = view.selection(),
    a = view.within(whole);
  if ((a[2] === a[0] && a[3] === a[1]) || (a[2] - a[0] + 1) * (a[3] - a[1] + 1) > 200_000) return null;
  const number = view.numbers(a),
    i = view.index,
    m = view.live;
  let [all, numbers, sum] = [0, 0, 0];
  for (let r = a[0]; r <= a[2]; r++)
    for (let c = a[1]; c <= a[3]; c++) {
      const text = m.getCellContent(i, r, c);
      if (!text) continue;
      all++;
      const n = number(r, c);
      if (n === null) continue;
      numbers++;
      sum += n;
    }
  return { count: all, numbers, sum: Number(sum.toPrecision(14)) };
}
// "Umsatz 2027" → free name for a new sheet.
export function freeName(view: SheetView, base: string): string {
  const names = new Set(view.book.sheets().map((sheet) => sheet.name.toLowerCase()));
  for (let n = 1; ; n++) if (!names.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`;
}
export const badName = (name: string) => !name.trim() || name.length > 31 || /[\\/?*[\]:]/.test(name) || /^'|'$/.test(name);
