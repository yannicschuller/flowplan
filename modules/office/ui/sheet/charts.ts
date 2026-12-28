// A chart as Flowplan keeps it beside the engine (own.ts): where it is on
// its sheet and what it shows. Read from a file's own XML and written back
// into it (chart-xml.ts), filled with the cells' values (chart-data.ts) and
// drawn (chart-draw.ts). Pure functions, no engine here.
import type { Chart, ChartOp, Corner, Op, Place, Source, Spec } from "./op";
import { isShift, LAST_COLUMN, LAST_ROW, movedSpan, retargeted, shiftFormula, type Area, type Structural } from "./refs";

// Colors for new charts: told apart by most people in this order, on light
// and dark paper; the first ones carry most charts.
export const COLORS = ["#257DE0", "#F47230", "#00A888", "#E09A00", "#E06A9B", "#008A17", "#7E62E6", "#EC4647"];

// ---- What it speaks of ----

const source = <T extends Source | undefined>(one: T, change: (f: string) => string): T => (one?.f === undefined ? one : { ...one, f: change(one.f) });
const titled = <T extends { title?: Source }>(one: T, change: (f: string) => string): T => (one.title ? { ...one, title: source(one.title, change) } : { ...one });
export function withFormulas(spec: Spec, change: (f: string) => string): Spec {
  const out = titled(spec, change);
  if (out.x) out.x = titled(out.x, change);
  if (out.y) out.y = titled(out.y, change);
  out.series = spec.series.map((series) => {
    const one = { ...series };
    if (one.name) one.name = source(one.name, change);
    if (one.cat) one.cat = source(one.cat, change);
    one.val = source(one.val, change);
    return one;
  });
  return out;
}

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
  const { to: _gone, ...rest } = place;
  return { ...rest, from };
}
export const shiftedChart = <T extends { at?: Place; spec?: Spec }>(chart: T, own: string, by: Structural, mine: boolean): T => {
  const there = chart.at && mine ? { ...chart, at: shiftedPlace(chart.at, by) } : { ...chart };
  return chart.spec ? { ...there, spec: withFormulas(chart.spec, (f) => shiftFormula(f, own, by)) } : there;
};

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
      const { [op.s]: _gone, ...rest } = all;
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
      } else if (at >= 0) {
        const chart = { ...list[at] };
        if (op.at) chart.at = op.at;
        if (op.spec) chart.spec = op.spec;
        list[at] = chart;
      } else if (op.at && op.spec) {
        const chart: Chart = { id: op.id, at: op.at, spec: op.spec };
        if (op.src !== undefined) chart.src = op.src;
        list.splice(Math.min(list.length, op.z ?? list.length), 0, chart);
      } else return all;
      const { [op.s]: _old, ...rest } = all;
      return list.length ? { ...all, [op.s]: list } : rest;
    }
    default:
      return all;
  }
}
const same = <T>(a: T, b: T) => JSON.stringify(a) === JSON.stringify(b);
// The records that make a sheet's charts `mine` again where they are `theirs`.
export function restoredCharts(s: string, mine: Chart[] = [], theirs: Chart[] = []): Op[] {
  if (mine === theirs || same(mine, theirs)) return [];
  const out: Op[] = theirs.filter((chart) => !mine.some((one) => one.id === chart.id)).map((chart) => ({ k: "chart", s, id: chart.id, gone: true }));
  mine.forEach((chart, z) => {
    const there = theirs.find((one) => one.id === chart.id),
      { id, at, spec, src } = chart;
    if (!there) {
      const op: ChartOp = { k: "chart", s, id, at, spec, z };
      if (src !== undefined) op.src = src;
      out.push(op);
    } else if (!same(there, chart)) {
      const op: ChartOp = { k: "chart", s, id };
      if (!same(there.at, at)) op.at = at;
      if (!same(there.spec, spec)) op.spec = spec;
      out.push(op);
    }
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
// As the records carry it: without what is undefined, and with nothing shared.
export const plain = <T>(one: T): T => JSON.parse(JSON.stringify(one));
export const placeAt = (rect: Rect, sizes: Sizes, free = false): Place => {
  const x = Math.max(0, rect.x),
    y = Math.max(0, rect.y);
  const from = cornerOf(x, y, sizes, false),
    size: Place["size"] = [round(rect.w), round(rect.h)];
  return free ? { from, size } : { from, to: cornerOf(x + rect.w, y + rect.h, sizes, true), size };
};
