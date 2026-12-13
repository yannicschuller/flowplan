import { z } from "zod";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";

export const MIN_COLUMN_WIDTH = 20;
export const MAX_COLUMN_WIDTH = 80;
// Every value data-width may have ("20" … "80"), for the sanitizer.
export const COLUMN_WIDTH_VALUES = Array.from({ length: MAX_COLUMN_WIDTH - MIN_COLUMN_WIDTH + 1 }, (_, i) => String(MIN_COLUMN_WIDTH + i));

// A stored width: a whole percentage within the limits, or null (equal share).
const widthAttribute = z.transform((value) => {
  if (value === null || value === undefined || value === "") return null;
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n >= MIN_COLUMN_WIDTH && n <= MAX_COLUMN_WIDTH ? n : null;
});
export function columnWidth(value: z.input<typeof widthAttribute>): number | null {
  return widthAttribute.parse(value);
}

// What each column of a layout gets of the row, in percent (summing to
// 100): its width as a weight, columns without one an equal share – as the
// stylesheet lays them out.
export function columnShares(layout: PMNode): number[] {
  const n = layout.childCount;
  const weights: number[] = [];
  layout.forEach((column) => weights.push(columnWidth(column.attrs.width) ?? 100 / n));
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  return weights.map((w) => (w * 100) / sum);
}

// Shares as whole numbers that sum to 100 (largest remainder).
function wholeShares(shares: number[]) {
  const sum = shares.reduce((a, b) => a + b, 0) || 1;
  const exact = shares.map((s) => (s * 100) / sum);
  const whole = exact.map(Math.floor);
  let rest = 100 - whole.reduce((a, b) => a + b, 0);
  const order = exact.map((e, i) => [e - Math.floor(e), i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) {
    if (rest-- <= 0) break;
    whole[i]++;
  }
  return whole;
}

// The widths after moving the gap right of column `index` so that this
// column gets `wanted` percent of the row: only the two columns next to the
// gap change, each staying within the limits. Whole numbers summing to 100.
export function resizedWidths(shares: number[], index: number, wanted: number): number[] {
  const widths = wholeShares(shares).map((w) => Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, w)));
  if (index < 0 || index >= widths.length - 1) return widths;
  const pair = widths[index] + widths[index + 1];
  const low = Math.max(MIN_COLUMN_WIDTH, pair - MAX_COLUMN_WIDTH),
    high = Math.min(MAX_COLUMN_WIDTH, pair - MIN_COLUMN_WIDTH);
  if (low > high) return widths;
  const left = Math.min(high, Math.max(low, Math.round(wanted)));
  widths[index] = left;
  widths[index + 1] = pair - left;
  return widths;
}

// Sets the widths of the layout at `pos` (null: equal widths again).
export function setColumnWidths(tr: Transaction, pos: number, widths: (number | null)[] | null) {
  const layout = tr.doc.nodeAt(pos);
  if (!layout || layout.type.name !== "columns") return tr;
  layout.forEach((column, offset, index) => {
    const width = widths ? columnWidth(widths[index]) : null;
    if (column.attrs.width !== width) tr.setNodeMarkup(pos + 1 + offset, undefined, { ...column.attrs, width });
  });
  return tr;
}
