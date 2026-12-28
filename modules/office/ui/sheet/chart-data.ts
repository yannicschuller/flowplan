// What the cells of a chart hold just now: numbers to draw, texts to write.
import type { Model } from "@ironcalc/wasm";
import type { Book } from "./book";
import type { Chart, Source, Spec } from "./op";
import { areaOf, LAST_COLUMN, LAST_ROW, type Area } from "./refs";

// null: nothing there; NaN: an error, which a line goes over.
export type Points = { numbers: (number | null)[]; texts: string[]; format: string };
export type SeriesData = { name: string; cat: Points | null; val: Points };
export type ChartData = { series: SeriesData[]; title: string; x: string; y: string };
export const NOTHING: ChartData = { series: [], title: "", x: "", y: "" };

export const isNumber = (v: string | number | null | undefined): v is number => typeof v === "number";
// More points than this nobody can tell apart.
const MOST = 32_000;
type Range = { s: string; a: Area };

// "Sheet1!$A$1:$A$9", several of them in brackets, or a name for such cells.
export function rangesOf(book: Book, formula: string, depth = 0): Range[] | null {
  const parts = /^\(.*\)$/s.test(formula) ? formula.slice(1, -1) : formula,
    out: Range[] = [];
  for (const [part] of parts.matchAll(/(?:'(?:[^']|'')*'|[^',])+/g)) {
    const m = /^(?:(?:'((?:[^']|'')+)'|([^'!():"]+))!)?([^!]+)$/.exec(part.trim()),
      a = m && areaOf(m[3]);
    const called = (m?.[1]?.replace(/''/g, "'") ?? m?.[2])?.toLowerCase();
    const s = called === undefined ? undefined : book.sheets().find((sheet) => sheet.name.toLowerCase() === called)?.id;
    if (a && s) {
      const [rows, columns] = book.size(s);
      out.push({ s, a: [a[0], a[1], a[2] === LAST_ROW ? Math.max(a[0], rows) : a[2], a[3] === LAST_COLUMN ? Math.max(a[1], columns) : a[3]] });
      continue;
    }
    const name = m && !a && depth < 4 && book.model.getDefinedNameList().find((one) => one.name.toLowerCase() === m[3].toLowerCase()),
      more = name && rangesOf(book, name.formula.replace(/^=/, ""), depth + 1);
    if (!more) return null;
    out.push(...more);
  }
  return out.length ? out : null;
}

// Reads the cells of charts, those of one moment of a workbook. `exact`: the
// numbers of formulas as they are, not as their format rounds them, which
// takes a copy of the workbook.
export class Cells {
  // Whether something was read rounded.
  rounded = false;
  private copy: Model | null = null;
  private plain = new Set<string>();
  constructor(
    private book: Book,
    private exact: boolean,
  ) {}
  free() {
    this.copy?.free();
    this.copy = null;
  }
  private number(i: number, r: number, c: number, text: string, range: Range): number | null {
    const m = this.book.model,
      kind = m.getCellType(i, r, c);
    if (text === "" && m.getCellContent(i, r, c) === "") return null;
    if (kind === 16) return NaN;
    // Like in Excel, a text counts as nothing.
    if (kind !== 1) return text === "" ? null : 0;
    const content = m.getCellContent(i, r, c),
      formula = content.startsWith("="),
      said = formula ? text : content,
      value = Number(this.book.language === "en" ? said : said.replace(",", "."));
    const format = m.getCellStyle(i, r, c).style.num_fmt;
    if ((!formula || format === "general") && Number.isFinite(value)) return value;
    if (!this.exact) {
      this.rounded = true;
      return Number.isFinite(value) ? value : null;
    }
    const n = Number(this.raw(i, range).getFormattedCellValue(i, r, c));
    return Number.isFinite(n) ? n : null;
  }
  private raw(i: number, { a }: Range): Model {
    if (!this.copy) {
      this.copy = this.book.engine.fromBytes(this.book.model.toBytes(), "en");
      this.copy.setLocale("en");
    }
    const key = `${i}:${a.join()}`;
    if (!this.plain.has(key)) {
      this.plain.add(key);
      for (let n = this.copy.getConditionalFormattingList(i).length; n > 0; n--) this.copy.deleteConditionalFormatting(i, 0);
      this.copy.updateRangeStyle({ sheet: i, row: a[0], column: a[1], width: a[3] - a[1] + 1, height: a[2] - a[0] + 1 }, "num_fmt", "0.00000000000000E+00");
    }
    return this.copy;
  }
  // Every cell of its ranges, row by row; hidden ones only if they are wanted.
  points(one: Source, hidden: boolean): Points {
    if (one.values || one.f === undefined) {
      const values = one.values ?? [];
      return { numbers: values.map((v) => (isNumber(v) ? v : null)), texts: values.map((v) => (v === null ? "" : isNumber(v) && this.book.language !== "en" ? String(v).replace(".", ",") : String(v))), format: one.format ?? "" };
    }
    const m = this.book.model,
      out: Points = { numbers: [], texts: [], format: "" };
    for (const range of rangesOf(this.book, one.f) ?? []) {
      const i = this.book.index(range.s),
        [r1, c1, r2, c2] = range.a;
      const columns = Array.from({ length: Math.min(c2 - c1 + 1, MOST) }, (_, n) => c1 + n).filter((c) => hidden || m.getColumnWidth(i, c) > 0);
      for (let r = r1; r <= r2 && out.numbers.length < MOST; r++) {
        if (!hidden && m.getRowHeight(i, r) === 0) continue;
        for (const c of columns) {
          const text = m.getFormattedCellValue(i, r, c);
          out.numbers.push(this.number(i, r, c, text, range));
          out.texts.push(text);
          if (!out.format && text !== "") out.format = m.getCellStyle(i, r, c).style.num_fmt;
        }
      }
    }
    if (out.format === "general") out.format = "";
    return out;
  }
  // Names along the points; several rows or columns of them make one each,
  // the outer ones only written where they begin.
  along(one: Source, hidden: boolean, count: number): Points {
    const whole = this.points(one, hidden),
      ranges = one.f === undefined ? null : rangesOf(this.book, one.f);
    if (ranges?.length !== 1) return whole;
    const [[r1, c1, r2, c2]] = [ranges[0].a],
      m = this.book.model,
      i = this.book.index(ranges[0].s);
    if (r1 === r2 || c1 === c2) return whole;
    const lines = (from: number, to: number, size: (n: number) => number) => Array.from({ length: Math.min(MOST, to - from + 1) }, (_, n) => from + n).filter((n) => hidden || size(n) > 0);
    const [rows, columns] = [lines(r1, r2, (n) => m.getRowHeight(i, n)), lines(c1, c2, (n) => m.getColumnWidth(i, n))],
      down = Math.abs(rows.length - count) <= Math.abs(columns.length - count);
    const [points, levels] = down ? [rows, columns] : [columns, rows];
    const texts = points.map((p) => levels.map((l) => (down ? m.getFormattedCellValue(i, p, l) : m.getFormattedCellValue(i, l, p))).filter(Boolean).join(" "));
    return { numbers: texts.map(() => null), texts, format: "" };
  }
  text(one: Source | undefined): string {
    if (!one) return "";
    if (one.text !== undefined) return one.text;
    return this.points(one, true).texts.filter(Boolean).join(" ");
  }
  chart(spec: Spec): ChartData {
    const hidden = !!spec.hidden;
    return {
      series: spec.series.map((one) => {
        const val = this.points(one.val, hidden);
        return { name: this.text(one.name), val, cat: one.cat ? this.along(one.cat, hidden, val.numbers.length) : null };
      }),
      title: this.text(spec.title),
      x: this.text(spec.x?.title),
      y: this.text(spec.y?.title),
    };
  }
}
// Of several charts at once, exact.
export function chartsData(book: Book, charts: Chart[]): Map<Chart, ChartData> {
  const cells = new Cells(book, true);
  try {
    return new Map(charts.map((chart) => [chart, cells.chart(chart.spec)]));
  } finally {
    cells.free();
  }
}
