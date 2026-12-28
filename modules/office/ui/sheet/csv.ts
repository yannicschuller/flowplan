// The open sheet as CSV, the way a spreadsheet of this language reads it:
// numbers whole and with the decimal sign of the language, everything else as
// it is shown; UTF-8 with its mark, so Excel reads every script. Rows that are
// hidden are in it. Formulas a program would run are kept from it as in every
// CSV of the app (modules/shared/cell-text.ts).
import Papa from "papaparse";
import { CSV_FORMULA } from "@/modules/shared/cell-text";
import { TooLarge } from "../types";
import { kindOf } from "./actions";
import type { Area } from "./refs";
import type { SheetView } from "./view";

const MOST = 2_000_000;
export function sheetCsv(view: SheetView): string {
  const m = view.live,
    i = view.index,
    a: Area = [1, 1, ...used(view, i)],
    delimiter = view.language === "en" ? "," : ";";
  if (a[2] * a[3] > MOST) throw new TooLarge();
  const exact = view.numbers(a),
    rows: string[][] = [];
  for (let r = 1; r <= a[2]; r++) {
    const row = Array<string>(a[3]).fill("");
    for (const c of m.getColumnsWithData(i, r)) {
      if (c > a[3]) continue;
      const shown = m.getFormattedCellValue(i, r, c),
        type = m.getCellType(i, r, c);
      if (shown === "") continue;
      if (type === 1 && /^(general|number|currency|other)$/.test(kindOf(m.getCellStyle(i, r, c).style.num_fmt))) {
        const number = exact(r, c);
        row[c - 1] = number === null ? shown : view.number(number);
      } else row[c - 1] = type === 2 && CSV_FORMULA.test(shown) ? `'${shown}` : shown;
    }
    rows.push(row);
  }
  return `\ufeff${Papa.unparse(rows, { delimiter, newline: "\r\n" })}\r\n`;
}
// As far as anything is written.
export function used(view: SheetView, i: number): [number, number] {
  const m = view.live,
    [rows, columns] = view.book.size(view.book.info.ids[i]);
  let last = 0,
    widest = 0;
  for (let r = 1; r <= rows; r++)
    for (const c of m.getColumnsWithData(i, r)) {
      if (c <= widest && r === last) continue;
      if (m.getFormattedCellValue(i, r, c) === "") continue;
      last = r;
      widest = Math.max(widest, Math.min(c, columns));
    }
  return [last, widest];
}
