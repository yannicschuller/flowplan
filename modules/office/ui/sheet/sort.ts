// Sorting: which rows it is about, whether the first one is a heading, and
// the order they get. The rows themselves move by a record (book.ts).
import { movable } from "./book";
import { LAST_ROW, type Area } from "./refs";
import { columnsOnly, rowsOnly, count, type SheetView } from "./view";

const MOST = 100_000;
export type Sorting = { a: Area; column: number; header: boolean };
export type Refusal = "merged" | "filled" | "large" | "little";

const some = (view: SheetView, [r1, c1, r2, c2]: Area) => {
  for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) if (view.content(r, c) !== "") return true;
  return false;
};
// Everything around a cell up to the first empty row and column.
export function region(view: SheetView, r: number, c: number): Area {
  const [rows, columns] = view.book.size(view.sheet);
  const a: Area = [r, c, r, c];
  for (let grown = true; grown; ) {
    grown = false;
    const [left, right] = [Math.max(1, a[1] - 1), Math.min(columns, a[3] + 1)];
    while (a[0] > 1 && some(view, [a[0] - 1, left, a[0] - 1, right])) grown = !!a[0]--;
    while (a[2] < rows && some(view, [a[2] + 1, left, a[2] + 1, right])) grown = !!a[2]++;
    const [top, bottom] = [Math.max(1, a[0] - 1), Math.min(rows, a[2] + 1)];
    while (a[1] > 1 && some(view, [top, a[1] - 1, bottom, a[1] - 1])) grown = !!a[1]--;
    while (a[3] < columns && some(view, [top, a[3] + 1, bottom, a[3] + 1])) grown = !!a[3]++;
  }
  return a;
}
// Chosen cells as they are, otherwise what belongs to the cell.
export function sorting(view: SheetView): Sorting {
  const { a, r, c } = view.selection();
  let area = a[0] === a[2] || columnsOnly(a) ? region(view, columnsOnly(a) ? topOf(view, c) : r, c) : view.within(a);
  if (rowsOnly(a) && a[2] > a[0]) area = view.within(a);
  return { a: area, column: Math.max(area[1], Math.min(area[3], c)), header: heading(view, area) };
}
const topOf = (view: SheetView, c: number) => {
  const { r } = view.selection();
  if (view.content(r, c) !== "") return r;
  const rows = [...view.live.getRowsWithData(view.index, c)].filter((n) => n < LAST_ROW && view.content(n, c) !== "");
  return rows.length ? Math.min(...rows) : r;
};
// Texts above numbers and dates, or a first row that looks unlike the next.
export function heading(view: SheetView, [r1, c1, r2, c2]: Area): boolean {
  if (r2 <= r1) return false;
  const m = view.live,
    i = view.index;
  let texts = 0,
    other = false,
    looks = false;
  for (let c = c1; c <= c2; c++) {
    const text = view.content(r1, c);
    if (!text) continue;
    if (text.startsWith("=") || m.getCellType(i, r1, c) !== 2) return false;
    texts++;
    if (view.content(r1 + 1, c) !== "" && m.getCellType(i, r1 + 1, c) !== 2) other = true;
    const [top, next] = [view.look(r1, c), view.look(r1 + 1, c)];
    if (!!top.font.b !== !!next.font.b || JSON.stringify(top.fill) !== JSON.stringify(next.fill)) looks = true;
  }
  return texts > 0 && (other || looks || m.getFrozenRowsCount(i) >= r1);
}

// Numbers, then texts, false, true, errors; empty cells always come last.
export function sort(view: SheetView, { a, column, header }: Sorting, down: boolean): Refusal | null {
  const rows: Area = [a[0] + (header ? 1 : 0), a[1], a[2], a[3]];
  if (rows[2] <= rows[0]) return "little";
  if (count(rows) > MOST) return "large";
  const m = view.live,
    i = view.index,
    fine = movable(m, i, rows);
  if (fine !== true) return fine;
  const number = view.numbers([rows[0], column, rows[2], column]),
    words = new Intl.Collator(view.language, { numeric: true, sensitivity: "accent" });
  const keys = Array.from({ length: rows[2] - rows[0] + 1 }, (_, y) => {
    const r = rows[0] + y,
      text = m.getFormattedCellValue(i, r, column),
      kind = m.getCellType(i, r, column),
      n = kind === 1 ? number(r, column) : null;
    return { y, text, n, rank: text === "" ? 4 : n !== null ? 0 : kind === 4 ? 2 : kind === 16 ? 3 : 1 };
  });
  keys.sort((p, q) => {
    if (p.rank === 4 || q.rank === 4) return p.rank - q.rank || p.y - q.y;
    const way = p.rank - q.rank || (p.n !== null && q.n !== null ? p.n - q.n : p.rank === 3 ? 0 : words.compare(p.text, q.text));
    return (down ? -way : way) || p.y - q.y;
  });
  const order = keys.map((key) => key.y);
  if (order.some((from, y) => from !== y)) view.run([{ k: "sort", s: view.sheet, a: rows, order }]);
  return null;
}
