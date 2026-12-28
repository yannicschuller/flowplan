// From chosen cells to a chart, and from a chart back to the cells and
// choices its panel shows (chart-panel.tsx).
import type { SheetView } from "./view";
import { areaName, quoted, type Area } from "./refs";
import { newId } from "./own";
import { COLORS, placeAt, type Sizes } from "./charts";
import type { Chart, Kind, Series, Source, Spec } from "./op";
import { rangesOf } from "./chart-data";
import { isDate } from "./chart-numbers";
import { isLine, isRound } from "./chart-xml";
import { heading, region } from "./sort";

// A block of cells: what its first row and column hold, and whether each
// column is a series or each row.
export type Block = { s: string; a: Area; heading: boolean; names: boolean; by: "columns" | "rows" };
export type Grouping = "" | "stacked" | "percent";
// More would neither be readable nor quick.
export const MOST_SERIES = 100;

const absolute = (view: SheetView, s: string, a: Area) =>
  `${quoted(view.book.name(s))}!${areaName(a)
    .split(":")
    .map((cell) => cell.replace(/^([A-Z]+)(\d+)$/, "$$$1$$$2"))
    .join(":")}`;
export const seriesCount = ({ a, heading, names, by }: Block) => (by === "columns" ? a[3] - a[1] + (names ? 0 : 1) : a[2] - a[0] + (heading ? 0 : 1));

// Series of the block; those there were before keep their looks.
export function seriesOf(view: SheetView, { s, a: [r1, c1, r2, c2], heading, names, by }: Block, kind: Kind, old: Series[] = []): Series[] {
  const [top, left] = [r1 + (heading ? 1 : 0), c1 + (names ? 1 : 0)],
    source = (a: Area): Source => ({ f: absolute(view, s, a) });
  const list: Series[] = [];
  const add = (name: Area | null, cat: Area | null, val: Area) => {
    const n = list.length,
      was = old[n] ?? old[0];
    const { points, color } = old[n] ?? {};
    list.push({
      ...(was?.labels ? { labels: was.labels } : {}),
      ...(was?.line ? { line: was.line } : {}),
      ...(was?.marker || (!was && kind === "scatter") ? { marker: true as const } : {}),
      ...(was?.smooth ? { smooth: true as const } : {}),
      ...(was?.width ? { width: was.width } : {}),
      ...(!was && kind === "scatter" ? { line: "none" as const } : {}),
      color: color ?? COLORS[n % COLORS.length],
      ...(points ? { points } : {}),
      ...(name ? { name: source(name) } : {}),
      ...(cat ? { cat: source(cat) } : {}),
      val: source(val),
    });
  };
  if (by === "columns") for (let c = left; c <= c2 && list.length < MOST_SERIES; c++) add(heading ? [r1, c, r1, c] : null, names ? [top, c1, r2, c1] : null, [top, c, r2, c]);
  else for (let r = top; r <= r2 && list.length < MOST_SERIES; r++) add(names ? [r, c1, r, c1] : null, heading ? [r1, left, r1, c2] : null, [r, left, r, c2]);
  return list;
}
const same = (a: Area, b: Area) => a.every((n, i) => n === b[i]);
// The block a chart shows; null where its series are no such block.
export function blockOf(view: SheetView, spec: Spec): Block | null {
  if (!spec.series.length || spec.pivot || spec.kind === "other") return null;
  const one = (source: Source | undefined) => {
    if (!source) return undefined;
    const ranges = source.f === undefined ? null : rangesOf(view.book, source.f);
    return ranges?.length === 1 ? ranges[0] : null;
  };
  const all = spec.series.map(({ name, cat, val }) => ({ name: one(name), cat: one(cat), val: one(val) }));
  const [first] = all;
  if (!first.val || all.some(({ name, cat, val }) => !val || name === null || cat === null || [name, cat, val].some((range) => range && range.s !== first.val!.s))) return null;
  const { s } = first.val,
    last = all[all.length - 1].val!.a;
  for (const by of first.val.a[1] === first.val.a[3] ? (["columns", "rows"] as const) : (["rows", "columns"] as const)) {
    const [heading, names] = by === "columns" ? [!!first.name, !!first.cat] : [!!first.cat, !!first.name],
      a: Area = [first.val.a[0] - (heading ? 1 : 0), first.val.a[1] - (names ? 1 : 0), last[2], last[3]];
    if (a[0] < 1 || a[1] < 1 || a[2] < a[0] || a[3] < a[1]) continue;
    const block: Block = { s, a, heading, names, by };
    if (seriesCount(block) !== all.length) continue;
    const should = seriesOf(view, block, "line");
    const fits = (source: Source | undefined, is: { a: Area } | null | undefined) => (source ? !!is && same(rangesOf(view.book, source.f!)?.[0].a ?? [0, 0, 0, 0], is.a) : !is);
    if (should.every((one, i) => fits(one.val, all[i].val) && fits(one.name, all[i].name) && fits(one.cat, all[i].cat))) return block;
  }
  return null;
}

// The cells a new chart is most likely meant for.
export function guess(view: SheetView): { block: Block; kind: Kind } | null {
  const { s, a, r, c } = view.selection(),
    m = view.live,
    i = view.index,
    single = a[0] === a[2] && a[1] === a[3];
  let area = single ? region(view, r, c) : view.within(a);
  const text = (r: number, c: number) => m.getFormattedCellValue(i, r, c),
    numeric = (r: number, c: number) => text(r, c) !== "" && m.getCellType(i, r, c) === 1,
    dated = (r: number, c: number) => isDate(m.getCellStyle(i, r, c).style.num_fmt),
    // Enough of a column to know what is in it.
    some = (from: number, to: number) => Array.from({ length: Math.min(40, to - from + 1) }, (_, n) => from + n);
  if ((area[2] - area[0] + 1) * (area[3] - area[1] + 1) > 200_000) return null;
  // Empty rows and columns around it are not meant.
  let [r1, c1, r2, c2] = area;
  const emptyRow = (r: number) => some(c1, c2).every((c) => text(r, c) === ""),
    emptyColumn = (c: number) => some(r1, r2).every((r) => text(r, c) === "") && [...m.getRowsWithData(i, c)].every((r) => r < r1 || r > r2);
  while (r1 < r2 && emptyRow(r1)) r1++;
  while (r2 > r1 && emptyRow(r2)) r2--;
  while (c1 < c2 && emptyColumn(c1)) c1++;
  while (c2 > c1 && emptyColumn(c2)) c2--;
  area = [r1, c1, r2, c2];
  // Texts above numbers; numbers next to an empty corner are headings, too (years).
  const corner = text(r1, c1) === "" && r2 > r1 && c2 > c1;
  let top = r2 > r1 && (heading(view, area) || corner);
  const body = (c: number) => some(r1 + (top ? 1 : 0), r2);
  const names = c2 > c1 && (corner || body(c1).some((r) => (text(r, c1) !== "" && !numeric(r, c1)) || (numeric(r, c1) && dated(r, c1))));
  if (!top && names && r2 > r1) top = some(c1 + 1, c2).every((c) => text(r1, c) !== "" && !numeric(r1, c));
  // Columns of texts at its end are notes, not values.
  while (c2 > c1 + (names ? 1 : 0) && !body(c2).some((r) => numeric(r, c2))) c2--;
  area = [r1, c1, r2, c2];
  const rows = r2 - r1 + (top ? 0 : 1),
    columns = c2 - c1 + (names ? 0 : 1);
  if (!some(r1 + (top ? 1 : 0), r2).some((r) => some(c1 + (names ? 1 : 0), c2).some((c) => numeric(r, c)))) return null;
  const by = columns > rows ? "rows" : "columns",
    // Days follow each other: a line.
    days = by === "columns" ? names && body(c1).every((r) => text(r, c1) === "" || dated(r, c1)) : top && some(c1 + 1, c2).every((c) => numeric(r1, c) && dated(r1, c));
  return { block: { s, a: area, heading: top, names, by }, kind: days ? "line" : "column" };
}

// The same chart as another kind: what does not fit that one goes.
export function asKind(spec: Spec, kind: Kind, group: Grouping): Spec {
  const { group: was, overlap, varied, edge, labels, ...rest } = spec,
    bars = kind === "column" || kind === "bar",
    stacks = bars || kind === "area" || kind === "line",
    dots = kind === "scatter" && spec.kind !== "scatter";
  void was;
  void varied;
  const stacked = stacks && group !== "";
  return {
    ...rest,
    kind,
    ...(stacked ? { group: group as "stacked" | "percent" } : {}),
    ...(bars && stacked ? { overlap: 100 } : bars && !spec.group && overlap !== undefined ? { overlap } : {}),
    ...(kind === "area" ? { edge: true as const } : edge && kind === "line" ? { edge } : {}),
    ...(labels ? { labels: isRound(kind) ? { percent: true } : { value: true } } : {}),
    ...(isRound(kind) || rest.x ? {} : { x: {} }),
    ...(isRound(kind) ? {} : { y: { ...(rest.y ?? { grid: true }), ...(spec.group === "percent" && group !== "percent" && rest.y?.format === "0%" ? { format: undefined } : {}) } }),
    series: spec.series.map(({ line, marker, smooth, width, ...one }) => (dots ? { ...one, line: "none", marker: true } : isLine(kind) && isLine(spec.kind) && kind === spec.kind ? { ...one, line, marker, smooth, width } : one)).map((one) => JSON.parse(JSON.stringify(one)) as Series),
  };
}
export function newChart(view: SheetView, { block, kind }: { block: Block; kind: Kind }): Chart {
  const series = seriesOf(view, block, kind),
    several = series.length > 1;
  const spec: Spec = { kind, ...(several ? { legend: "b" as const } : series[0]?.name ? { title: {} } : {}), x: {}, y: { grid: true }, series, gap: 80 };
  const i = view.index,
    m = view.live,
    sizes: Sizes = { row: (n) => m.getRowHeight(i, n), column: (n) => m.getColumnWidth(i, n) };
  const edge = (to: number, size: (n: number) => number) => {
    let at = 0;
    for (let n = 1; n < to; n++) at += size(n);
    return at;
  };
  // Beside its cells where there is room, else below them, always in sight.
  const box = view.box([1, 1, block.a[2], block.a[3]]),
    seen = m.getSelectedView(),
    // Its panel takes a part of a wide window.
    room = view.size.width > 768 ? view.size.width - 320 : view.size.width,
    [w, h] = [Math.min(520, Math.max(260, room - 70)), 320];
  const [left, top] = [edge(seen.left_column, sizes.column), edge(seen.top_row, sizes.row)],
    beside = box && box.left + box.width + w + 30 < room,
    under = box && !beside && box.top + box.height + h * 0.6 < view.size.height;
  const x = beside ? edge(block.a[3] + 1, sizes.column) + 20 : Math.max(left, edge(block.a[1], sizes.column)) + 10,
    y = beside ? Math.max(top, edge(block.a[0], sizes.row)) + (block.a[0] > 1 ? 0 : 6) : under ? edge(block.a[2] + 1, sizes.row) + 14 : top + Math.max(20, Math.min(120, view.size.height - h - 60));
  // Not right on top of another one.
  const there = new Set((view.book.info.charts?.[view.sheet] ?? []).map(({ at }) => at.from.slice(0, 2).join()));
  let at = placeAt({ x, y, w, h }, sizes);
  for (let n = 1; n < 20 && there.has(at.from.slice(0, 2).join()); n++) at = placeAt({ x: x + n * 30, y: y + n * 30, w, h }, sizes);
  return { id: `n${newId()}`, at, spec };
}
