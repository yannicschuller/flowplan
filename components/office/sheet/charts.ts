// A chart as Flowplan keeps it beside the engine (own.ts): where it is on
// its sheet and what it shows. Read from a file's own XML and written back
// into it (chart-xml.ts), filled with the cells' values (chart-data.ts) and
// drawn (chart-draw.ts). Pure functions, no engine here.
import { isShift, LAST_COLUMN, LAST_ROW, movedSpan, retargeted, shiftFormula, type Area, type Op, type Structural } from "./ops";

// A corner: row, column (from 1) and how far into that cell, down and right,
// in the engine's pixels.
export type Corner = [number, number, number, number];
// Between two cells it grows with them, otherwise it keeps its size. `size`:
// how large it was made, for when all its cells go.
export type Place = { from: Corner; to?: Corner; size: [number, number]; fixed?: true };

export type Kind = "column" | "bar" | "line" | "area" | "pie" | "doughnut" | "scatter";
// What Flowplan does not draw: named, with its place kept.
export type Foreign = "3d" | "stock" | "radar" | "surface" | "bubble" | "combo" | "ofPie" | "log" | "newer" | "unknown";
// Cells (`f`, as in files: Sheet1!$A$1:$A$5), a text, or values a file has
// without cells of its own.
export type Source = { f?: string; text?: string; values?: (string | number | null)[]; format?: string };
export type Axis = {
  // {}: named without a text of its own.
  title?: Source;
  min?: number;
  max?: number;
  major?: number;
  // Without one: as the cells.
  format?: string;
  hidden?: true;
  // No labels, or all of them at the edge.
  labels?: "none" | "low" | "high";
  grid?: true;
  reverse?: true;
  // The other axis is at its end.
  end?: true;
  // Days, months or years apart.
  date?: "days" | "months" | "years";
};
export type Series = {
  name?: Source;
  cat?: Source;
  val: Source;
  // "#RRGGBB", with two more digits where it is see-through, or "none".
  color?: string;
  points?: Record<string, string>;
  // Of lines: only points, only the line, curved.
  line?: "none";
  marker?: true;
  smooth?: true;
  width?: number;
  labels?: Labels;
};
export type Labels = { value?: true; percent?: true; category?: true; series?: true };
export type Legend = "r" | "l" | "t" | "b" | "tr";
export type Spec = {
  kind: Kind | "other";
  what?: Foreign;
  group?: "stacked" | "percent";
  // {}: named after its only series.
  title?: Source;
  legend?: Legend;
  // Series without a line in the legend.
  unnamed?: number[];
  x?: Axis;
  y?: Axis;
  series: Series[];
  // Between the columns of two categories, in percent of one column.
  gap?: number;
  overlap?: number;
  hole?: number;
  angle?: number;
  // Every point in a color of its own.
  varied?: true;
  // The first and last point at the edges.
  edge?: true;
  blanks?: "zero" | "span";
  // Hidden rows are shown, too.
  hidden?: true;
  labels?: Labels;
  // The file's own; without one it is the sheet's paper.
  paper?: string;
  // In points.
  size?: number;
  titleSize?: number;
  // Of a pivot table: its cells are not chosen here.
  pivot?: true;
};
export type ChartBody = { at: Place; spec: Spec; src?: string };
export type Chart = ChartBody & { id: string };
export type ChartOp = { k: "chart"; s: string; id: string; at?: Place; spec?: Spec; src?: string; z?: number; gone?: true };

// Colors for new charts: told apart by most people in this order, on light
// and dark paper; the first ones carry most charts.
export const COLORS = ["#257DE0", "#F47230", "#00A888", "#E09A00", "#E06A9B", "#008A17", "#7E62E6", "#EC4647"];

// ---- What it speaks of ----

const source = <T extends Source | undefined>(one: T, change: (f: string) => string): T => (one?.f === undefined ? one : { ...one, f: change(one.f) });
export const withFormulas = (spec: Spec, change: (f: string) => string): Spec => ({
  ...spec,
  ...(spec.title ? { title: source(spec.title, change) } : {}),
  ...(spec.x ? { x: { ...spec.x, ...(spec.x.title ? { title: source(spec.x.title, change) } : {}) } } : {}),
  ...(spec.y ? { y: { ...spec.y, ...(spec.y.title ? { title: source(spec.y.title, change) } : {}) } } : {}),
  series: spec.series.map((one) => ({ ...one, ...(one.name ? { name: source(one.name, change) } : {}), ...(one.cat ? { cat: source(one.cat, change) } : {}), val: source(one.val, change) })),
});

// ---- Rows and columns that come and go ----

function movedCorner(at: Corner, by: Extract<Structural, { at: number }>, last: boolean): Corner {
  const row = by.k === "ir" || by.k === "dr",
    i = row ? 0 : 1,
    out: Corner = [...at];
  // One that ends on a line ends with the cell before it.
  const back = last && at[i + 2] === 0 && at[i] > 1 ? 1 : 0;
  const span = movedSpan(at[i] - back, at[i] - back, by);
  out[i] = Math.min(row ? LAST_ROW : LAST_COLUMN, (span ? span[0] : by.at - back) + back);
  if (!span) out[i + 2] = 0;
  return out;
}
export function shiftedPlace(place: Place, by: Structural): Place {
  if (by.k === "name" || place.fixed) return place;
  const from = movedCorner(place.from, by, false);
  if (!place.to) return { ...place, from };
  const to = movedCorner(place.to, by, true),
    i = by.k === "ir" || by.k === "dr" ? 0 : 1;
  if (to[i] > from[i] || (to[i] === from[i] && to[i + 2] > from[i + 2])) return { ...place, from, to };
  // All its cells are gone; it stays as large as it was made.
  const { to: gone, ...rest } = place;
  void gone;
  return { ...rest, from };
}
export const shiftedChart = <T extends { at?: Place; spec?: Spec }>(chart: T, own: string, by: Structural, mine: boolean): T => ({
  ...chart,
  ...(chart.at && mine ? { at: shiftedPlace(chart.at, by) } : {}),
  ...(chart.spec ? { spec: withFormulas(chart.spec, (f) => shiftFormula(f, own, by)) } : {}),
});

// ---- Records ----

type All = Record<string, Chart[]>;
// Everybody's charts after a record; the same where nothing changed.
export function chartsAfter(all: All, op: Op, name: (s: string) => string): All {
  const each = (change: (chart: Chart, s: string) => Chart): All => Object.fromEntries(Object.entries(all).map(([s, list]) => [s, list.map((chart) => change(chart, s))]));
  if (isShift(op) || op.k === "name") {
    const by: Structural = op.k === "name" ? { ...op, from: name(op.s) } : { ...op, name: name(op.s) };
    return each((chart, s) => shiftedChart(chart, name(s), by, s === op.s));
  }
  switch (op.k) {
    // Its name is only known afterwards (book.ts).
    case "copy":
      return all[op.of] ? { ...all, [op.s]: structuredClone(all[op.of]) } : all;
    case "drop": {
      const { [op.s]: gone, ...rest } = all;
      void gone;
      all = rest;
      return each((chart) => ({ ...chart, spec: withFormulas(chart.spec, (f) => retargeted(f, name(op.s), () => null)) }));
    }
    case "paste": {
      if (!op.cut || !op.from) return all;
      const [from, to] = [name(op.from), name(op.s)],
        [dr, dc] = [op.a[0] - op.fa[0], op.a[1] - op.fa[1]];
      const inside = (a: Area) => a[0] >= op.fa[0] && a[1] >= op.fa[1] && a[2] <= op.fa[2] && a[3] <= op.fa[3];
      return each((chart) => ({ ...chart, spec: withFormulas(chart.spec, (f) => retargeted(f, from, (a) => (inside(a) ? { name: to, dr, dc } : undefined))) }));
    }
    case "chart": {
      const list = [...(all[op.s] ?? [])],
        at = list.findIndex((chart) => chart.id === op.id);
      if (op.gone) {
        if (at < 0) return all;
        list.splice(at, 1);
      } else if (at >= 0) list[at] = { ...list[at], ...(op.at ? { at: op.at } : {}), ...(op.spec ? { spec: op.spec } : {}) };
      else if (op.at && op.spec) list.splice(Math.min(list.length, op.z ?? list.length), 0, { id: op.id, at: op.at, spec: op.spec, ...(op.src === undefined ? {} : { src: op.src }) });
      else return all;
      const { [op.s]: old, ...rest } = all;
      void old;
      return list.length ? { ...all, [op.s]: list } : rest;
    }
    default:
      return all;
  }
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
// The records that make a sheet's charts `mine` again where they are `theirs`.
export function restoredCharts(s: string, mine: Chart[] = [], theirs: Chart[] = []): Op[] {
  if (mine === theirs || same(mine, theirs)) return [];
  const out: Op[] = theirs.filter((chart) => !mine.some((one) => one.id === chart.id)).map((chart) => ({ k: "chart", s, id: chart.id, gone: true }));
  mine.forEach((chart, z) => {
    const there = theirs.find((one) => one.id === chart.id),
      { id, at, spec, src } = chart;
    if (!there) out.push({ k: "chart", s, id, at, spec, z, ...(src === undefined ? {} : { src }) });
    else if (!same(there, chart)) out.push({ k: "chart", s, id, ...(same(there.at, at) ? {} : { at }), ...(same(there.spec, spec) ? {} : { spec }) });
  });
  return out;
}

// ---- Where it is ----

// How large the rows and columns of its sheet are.
export type Sizes = { row: (n: number) => number; column: (n: number) => number };
export type Rect = { x: number; y: number; w: number; h: number };
export const MIN = { w: 90, h: 70 };
export function rectOf(at: Place, { row, column }: Sizes): Rect {
  let [x, y] = [at.from[3], at.from[2]];
  if (!at.fixed) {
    // An offset never leaves its cell, e.g. where that is hidden or smaller now.
    x = Math.min(x, column(at.from[1]));
    y = Math.min(y, row(at.from[0]));
  }
  for (let c = 1; c < at.from[1]; c++) x += column(c);
  for (let r = 1; r < at.from[0]; r++) y += row(r);
  if (!at.to) return { x, y, w: at.size[0], h: at.size[1] };
  let [w, h] = [Math.min(at.to[3], column(at.to[1])) - Math.min(at.from[3], column(at.from[1])), Math.min(at.to[2], row(at.to[0])) - Math.min(at.from[2], row(at.from[0]))];
  for (let c = at.from[1]; c < at.to[1]; c++) w += column(c);
  for (let r = at.from[0]; r < at.to[0]; r++) h += row(r);
  return { x, y, w: Math.max(0, w), h: Math.max(0, h) };
}
const round = (n: number) => Math.round(n * 100) / 100;
function cornerOf(x: number, y: number, { row, column }: Sizes, last: boolean): Corner {
  const find = (at: number, size: (n: number) => number, end: number): [number, number] => {
    let n = 1;
    for (let px = size(n); n < end && (last ? at > px : at >= px); px = size(++n)) at -= px;
    return [n, round(Math.min(at, size(n)))];
  };
  const [c, dx] = find(Math.max(0, x), column, LAST_COLUMN),
    [r, dy] = find(Math.max(0, y), row, LAST_ROW);
  return [r, c, dy, dx];
}
// The same kind of place there. `free`: whether it grows with its cells.
export const placeAt = (rect: Rect, sizes: Sizes, free = false): Place => {
  const x = Math.max(0, rect.x),
    y = Math.max(0, rect.y);
  return { from: cornerOf(x, y, sizes, false), ...(free ? {} : { to: cornerOf(x + rect.w, y + rect.h, sizes, true) }), size: [round(rect.w), round(rect.h)] };
};
