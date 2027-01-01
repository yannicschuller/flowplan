// The columns of the spreadsheet viewer (#402, #2084,
// components/sheet-viewer-dialog.tsx): how wide they start, what the reader
// may make of them, and where the keys take the selected cell. Pure
// (tests/sheet-columns.test.ts).
export const COLUMN_MIN = 40;
export const COLUMN_MAX = 1200;
// What a double-click on a column's edge widens it to at most.
export const COLUMN_FIT_MAX = 640;
// What an arrow key on the edge changes, with Shift ten times as much.
export const COLUMN_STEP = 8;

const clamp = (width: number, max = COLUMN_MAX) => Math.round(Math.min(max, Math.max(COLUMN_MIN, width)));
export const columnWidth = (width: number) => clamp(width);

// A column's width from its longest text among the first rows: 56–320 px.
export function startWidths(rows: string[][], columns: number) {
  const out = new Array<number>(columns).fill(0);
  for (let r = 0; r < Math.min(rows.length, 400); r++)
    for (let c = 0; c < Math.min(rows[r].length, columns); c++) out[c] = Math.max(out[c], Math.min(rows[r][c].length, 48));
  return out.map((chars) => Math.round(Math.min(320, Math.max(56, chars * 7.4 + 22))));
}

// As wide as the widest text of the column, its padding and border included.
// `measure`: a text's width in the grid's font.
export function fitWidth(texts: Iterable<string>, measure: (text: string) => number) {
  let widest = 0;
  for (const text of texts) {
    // Far more than the maximum shows: enough to know it is reached.
    if (text) widest = Math.max(widest, measure(text.slice(0, 400)));
    if (widest >= COLUMN_FIT_MAX) break;
  }
  return clamp(Math.ceil(widest) + 20, COLUMN_FIT_MAX);
}

// The width a key on a focused edge makes of `width`; null: not such a key.
export function keyWidth(width: number, key: string, shift: boolean): number | null {
  const step = shift ? COLUMN_STEP * 10 : COLUMN_STEP;
  if (key === "ArrowLeft") return clamp(width - step);
  if (key === "ArrowRight") return clamp(width + step);
  if (key === "Home") return COLUMN_MIN;
  if (key === "End") return COLUMN_MAX;
  return null;
}

// Where a key takes the cell (row and column counted among those shown, the
// header row first); null: not such a key. `page`: the rows in view.
export function moveCell(
  at: { row: number; column: number },
  key: string,
  { rows, columns, page, ctrl = false }: { rows: number; columns: number; page: number; ctrl?: boolean },
): { row: number; column: number } | null {
  let { row, column } = at;
  if (key === "ArrowUp") row = ctrl ? 0 : row - 1;
  else if (key === "ArrowDown") row = ctrl ? rows - 1 : row + 1;
  else if (key === "ArrowLeft") column = ctrl ? 0 : column - 1;
  else if (key === "ArrowRight") column = ctrl ? columns - 1 : column + 1;
  else if (key === "PageUp") row -= Math.max(1, page);
  else if (key === "PageDown") row += Math.max(1, page);
  else if (key === "Home") [row, column] = [ctrl ? 0 : row, 0];
  else if (key === "End") [row, column] = [ctrl ? rows - 1 : row, columns - 1];
  else return null;
  return { row: Math.max(0, Math.min(rows - 1, row)), column: Math.max(0, Math.min(columns - 1, column)) };
}
