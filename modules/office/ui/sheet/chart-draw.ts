// Draws a chart as SVG: a small tree of elements that the sheet shows
// (chart-layer.tsx) and the print view writes down (print.ts). Texts and
// lines have the color of the text around it, so they can be read on any
// paper; the series keep the colors of the file. No interface here.
import { chartTextWidth, fitChartText } from "@/modules/ui/chart-text";
import { contrast } from "@/modules/appearance/workspace-theme";
import { COLORS } from "./charts";
import type { Axis, Legend, Spec } from "./op";
import { isNumber, type ChartData, type Points, type SeriesData } from "./chart-data";
import { dateOf, dayOf, writeNumber } from "./chart-numbers";
import { isBar, isLine, isRound } from "./chart-xml";

export type Node = [tag: string, attributes: Record<string, string | number>, children: (Node | string)[]];
export const isWords = (one: Node | string): one is string => typeof one === "string";
export type Look = {
  width: number;
  height: number;
  language: string;
  // Behind it and between its parts.
  paper: string;
  // Of the text, where the chart has a paper of its own ("" otherwise).
  ink: string;
  // Pixels of a point.
  point: number;
  // Said instead of drawing it.
  foreign: string;
  // Values shown under the pointer.
  hints: boolean;
};
type Box = { x: number; y: number; w: number; h: number };
const PAD = 10,
  FEW = 400;
const n2 = (n: number) => Math.round(n * 100) / 100;
const node = (tag: string, attributes: Record<string, string | number | undefined>, ...children: (Node | string | null)[]): Node => [tag, Object.fromEntries(Object.entries(attributes).filter(([, v]) => v !== undefined).map(([k, v]) => [k, isNumber(v) ? n2(v) : v!])), children.filter((one) => one !== null)];

// Text on a chart's own paper, whatever the sheet around it looks like.
export const inkOn = (paper: string | undefined) => (!paper || paper === "none" || paper.length > 7 ? "" : contrast(paper, "#ffffff") > contrast(paper, "#1b1c20") ? "#ffffff" : "#1b1c20");

// ---- Scales ----

const nice = (rough: number) => {
  const power = 10 ** Math.floor(Math.log10(rough)),
    share = rough / power;
  return (share <= 1 ? 1 : share <= 2 ? 2 : share <= 2.5 ? 2.5 : share <= 5 ? 5 : 10) * power;
};
export type Scale = { min: number; max: number; ticks: number[]; of: (value: number) => number };
// `zero`: columns and areas stand on it.
export function scaleOf(low: number, high: number, axis: Axis | undefined, count: number, zero: boolean): Scale {
  if (!Number.isFinite(low) || !Number.isFinite(high)) [low, high] = [0, 1];
  if (low > high) [low, high] = [high, low];
  let min = low,
    max = high;
  if (zero || low === high || (low >= 0 && (high - low) / high > 1 / 6)) min = Math.min(0, low);
  if (zero || low === high || (high <= 0 && (low - high) / low > 1 / 6)) max = Math.max(0, high);
  if (min === max) max = min + 1;
  const fixed = [axis?.min, axis?.max];
  if (fixed[0] !== undefined) min = fixed[0];
  if (fixed[1] !== undefined) max = fixed[1];
  if (min >= max) [min, max] = fixed[0] !== undefined ? [min, min + Math.max(1, Math.abs(min) * 0.1)] : [max - Math.max(1, Math.abs(max) * 0.1), max];
  let step = nice((max - min) / Math.max(1, count));
  if (axis?.major && axis.major > 0 && (max - min) / axis.major <= Math.max(40, count * 3)) step = axis.major;
  const digits = Math.max(0, Math.min(20, 2 - Math.floor(Math.log10(step)))),
    tidy = (n: number) => +n.toFixed(digits);
  if (fixed[0] === undefined) min = tidy(Math.floor(min / step + 1e-9) * step);
  if (fixed[1] === undefined) max = tidy(Math.ceil(max / step - 1e-9) * step);
  const ticks: number[] = [];
  for (let at = fixed[0] ?? Math.ceil(min / step - 1e-9) * step, n = 0; at <= max + step * 1e-6 && n < 500; at += step, n++) ticks.push(tidy(at));
  return { min, max, ticks, of: (value) => (value - min) / (max - min) };
}

// ---- Along the points ----

type Slots = { count: number; at: number[]; labels: string[] };
const STEPS = {
  days: { of: (n: number) => Math.floor(n), back: (n: number) => n },
  months: { of: (n: number) => dateOf(n).getUTCFullYear() * 12 + dateOf(n).getUTCMonth(), back: (n: number) => dayOf(new Date(Date.UTC(Math.floor(n / 12), n % 12, 1))) },
  years: { of: (n: number) => dateOf(n).getUTCFullYear(), back: (n: number) => dayOf(new Date(Date.UTC(n, 0, 1))) },
};
function slotsOf(spec: Spec, data: ChartData, language: string): Slots {
  const cat = data.series.find((one) => one.cat?.texts.length)?.cat ?? null,
    count = Math.max(0, ...data.series.map((one) => one.val.numbers.length)),
    date = spec.x?.date && cat?.numbers.length && cat.numbers.every((n) => n !== null && n >= 0 && n < 3e6) ? STEPS[spec.x.date] : null;
  if (date) {
    const at = cat!.numbers.map((n) => date.of(n!)),
      first = Math.min(...at),
      last = Math.max(...at);
    if (last - first < 40_000) {
      const format = spec.x!.format ?? cat!.format;
      return { count: last - first + 1, at: Array.from({ length: count }, (_, i) => (at[i] === undefined ? -1 : at[i] - first)), labels: Array.from({ length: last - first + 1 }, (_, i) => writeNumber(date.back(first + i), format, language)) };
    }
  }
  const own = spec.x?.format;
  return { count, at: Array.from({ length: count }, (_, i) => i), labels: Array.from({ length: count }, (_, i) => (own && isNumber(cat?.numbers[i]) && !Number.isNaN(cat.numbers[i]) ? writeNumber(cat.numbers[i], own, language) : (cat?.texts[i] ?? (cat ? "" : String(i + 1))))) };
}

// Of stacked series: from where to where each value goes.
// Columns below 0 have a stack of their own, lines and areas only add up.
function stacked(series: SeriesData[], group: Spec["group"], bars: boolean): [number, number][][] {
  const count = Math.max(0, ...series.map((one) => one.val.numbers.length)),
    up = Array<number>(count).fill(0),
    down = Array<number>(count).fill(0),
    whole = Array.from({ length: count }, (_, i) => series.reduce((sum, one) => sum + Math.abs(one.val.numbers[i] || 0), 0));
  return series.map((one) =>
    Array.from({ length: count }, (_, i) => {
      const value = one.val.numbers[i] || 0,
        share = group === "percent" ? (whole[i] ? value / whole[i] : 0) : value,
        side = bars && share < 0 ? down : up,
        from = side[i];
      side[i] += share;
      return [from, side[i]];
    }),
  );
}

// ---- The whole ----

export function drawChart(spec: Spec, data: ChartData, look: Look): Node[] {
  const { width, height } = look,
    size = Math.min(20, Math.max(7, spec.size ?? 9)) * look.point,
    out: Node[] = [];
  const text = (words: string, x: number, y: number, more: Record<string, string | number | undefined> = {}, px = size) => node("text", { x, y, "font-size": px, fill: "currentColor", ...more }, words);
  if (spec.paper && spec.paper !== "none") out.push(node("rect", { x: 0, y: 0, width, height, fill: spec.paper }));
  if (width < 40 || height < 30) return out;
  if (spec.kind === "other") return [...out, ...placeholder(data.title, look, size, text)];
  const box: Box = { x: PAD, y: PAD, w: width - 2 * PAD, h: height - 2 * PAD };
  const title = spec.title ? data.title || (spec.title.f === undefined && spec.title.text === undefined && data.series.length === 1 ? data.series[0].name : "") : "";
  if (title && height > 80) {
    const px = Math.min(32, Math.max(8, spec.titleSize ?? 13)) * look.point,
      lines = broken(title, box.w, px).slice(0, 3);
    lines.forEach((line, i) => out.push(text(line, width / 2, box.y + px * (i * 1.2 + 0.85), { "text-anchor": "middle", "font-weight": 600 }, px)));
    box.y += lines.length * px * 1.2 + 4;
    box.h -= lines.length * px * 1.2 + 4;
  }
  const round = isRound(spec.kind),
    colorOf = (s: number, i?: number) => (i === undefined ? undefined : spec.series[s].points?.[i]) ?? (round ? COLORS[(i ?? 0) % COLORS.length] : (spec.series[s].color ?? COLORS[s % COLORS.length]));
  // The legend names series, or the pieces of a pie.
  const byPoint = round || (spec.varied && spec.series.length === 1);
  const names = byPoint
    ? Array.from({ length: Math.max(0, ...data.series.map((one) => one.val.numbers.length)) }, (_, i) => ({ i, name: data.series[0]?.cat?.texts[i] || String(i + 1), color: colorOf(0, i) }))
    : data.series.map((one, i) => ({ i, name: one.name, color: colorOf(i) }));
  const listed = names.filter(({ i, name }) => !spec.unnamed?.includes(i) && name).map((one) => ({ ...one, line: isLine(spec.kind) && spec.series[one.i]?.line !== "none" }));
  if (spec.legend && listed.length && box.h > 60 && box.w > 80) out.push(...legend(spec.legend, listed, box, size, text));
  if (!data.series.some((one) => one.val.numbers.some((n) => n !== null))) return out;
  if (box.w < 30 || box.h < 24) return out;
  out.push(...(round ? pie(spec, data, look, box, size, colorOf, text) : plot(spec, data, look, box, size, colorOf, text)));
  return out;
}
type Text = (words: string, x: number, y: number, more?: Record<string, string | number | undefined>, px?: number) => Node;
type ColorOf = (series: number, point?: number) => string;

function broken(words: string, room: number, px: number): string[] {
  const out: string[] = [];
  for (const paragraph of words.split("\n")) {
    let line = "";
    for (const word of paragraph.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (line && chartTextWidth(next, px) > room) {
        out.push(line);
        line = word;
      } else line = next;
    }
    out.push(line);
  }
  return out.map((line) => fitChartText(line, room, px));
}
function placeholder(title: string, { width, height, foreign }: Look, size: number, text: Text): Node[] {
  const lines = broken(foreign, width - 40, size),
    head = title ? broken(title, width - 40, size * 1.2).slice(0, 2) : [],
    tall = 34 + (head.length + lines.length) * size * 1.4;
  let y = Math.max(16, (height - tall) / 2);
  const icon = node("path", { d: "M3 3v18h18M7 16l4-5 4 3 5-7", fill: "none", stroke: "currentColor", "stroke-width": 1.8, "stroke-linecap": "round", "stroke-linejoin": "round", opacity: 0.55, transform: `translate(${n2(width / 2 - 12)} ${n2(y)})` });
  y += 34;
  const out = [node("rect", { x: 6, y: 6, width: width - 12, height: height - 12, rx: 6, fill: "none", stroke: "currentColor", "stroke-dasharray": "5 4", opacity: 0.35 }), icon];
  for (const line of head) out.push(text(line, width / 2, (y += size * 1.4), { "text-anchor": "middle", "font-weight": 600 }, size * 1.2));
  for (const line of lines) if (y + size * 1.4 < height - 8) out.push(text(line, width / 2, (y += size * 1.4), { "text-anchor": "middle", opacity: 0.75 }));
  return out;
}
// Takes its room off the box.
function legend(side: Legend, names: { name: string; color: string; line: boolean }[], box: Box, size: number, text: Text): Node[] {
  const out: Node[] = [],
    row = size * 1.6,
    beside = side === "r" || side === "l" || side === "tr";
  const sign = (color: string, line: boolean, x: number, y: number) => (color === "none" ? null : line ? node("path", { d: `M${n2(x)} ${n2(y - size * 0.35)}h${n2(size * 1.2)}`, stroke: color, "stroke-width": 2.5, "stroke-linecap": "round" }) : node("rect", { x, y: y - size * 0.75, width: size * 0.8, height: size * 0.8, rx: 2, fill: color }));
  const mark = (line: boolean) => size * (line ? 1.2 : 0.8) + 6;
  if (beside) {
    const room = Math.min(box.w * 0.4, Math.max(...names.map(({ name, line }) => mark(line) + chartTextWidth(name, size)))),
      fit = Math.max(1, Math.floor(box.h / row)),
      shown = names.length > fit ? names.slice(0, fit - 1) : names,
      rest = names.length - shown.length,
      x = side === "l" ? box.x : box.x + box.w - room;
    let y = side === "tr" ? box.y + size : box.y + Math.max(size, (box.h - (shown.length + (rest ? 1 : 0)) * row) / 2 + size);
    for (const { name, color, line } of shown) {
      const one = sign(color, line, x, y);
      if (one) out.push(one);
      out.push(text(fitChartText(name, room - mark(line), size), x + mark(line), y));
      y += row;
    }
    if (rest) out.push(text(`+ ${rest}`, x, y, { opacity: 0.7 }));
    box.w -= room + 14;
    if (side === "l") box.x += room + 14;
    return out;
  }
  const lines: { name: string; color: string; line: boolean; w: number }[][] = [[]];
  let wide = 0;
  for (const one of names) {
    const name = fitChartText(one.name, box.w * 0.6, size),
      w = mark(one.line) + chartTextWidth(name, size) + 14;
    if (wide && wide + w > box.w) {
      lines.push([]);
      wide = 0;
    }
    lines[lines.length - 1].push({ ...one, name, w });
    wide += w;
  }
  const shown = lines.slice(0, Math.max(1, Math.floor((box.h * 0.35) / row))),
    rest = lines.slice(shown.length).flat().length,
    tall = shown.length * row;
  shown.forEach((line, i) => {
    const last = i === shown.length - 1 && rest ? chartTextWidth(`+ ${rest}`, size) : 0;
    let x = box.x + (box.w - line.reduce((sum, one) => sum + one.w, -14) - last) / 2;
    const y = (side === "t" ? box.y : box.y + box.h - tall) + i * row + size;
    for (const { name, color, line: isLine, w } of line) {
      const one = sign(color, isLine, x, y);
      if (one) out.push(one);
      out.push(text(name, x + mark(isLine), y));
      x += w;
    }
    if (last) out.push(text(`+ ${rest}`, Math.min(x, box.x + box.w - last), y, { opacity: 0.7 }));
  });
  box.h -= tall + 6;
  if (side === "t") box.y += tall + 6;
  return out;
}

// ---- Pies ----

function pie(spec: Spec, data: ChartData, look: Look, box: Box, size: number, colorOf: ColorOf, text: Text): Node[] {
  const out: Node[] = [],
    ring = spec.kind === "doughnut",
    series = ring ? data.series : data.series.slice(0, 1);
  const [cx, cy, r] = [box.x + box.w / 2, box.y + box.h / 2, Math.min(box.w, box.h) / 2 - 2],
    hole = ring ? (r * Math.min(90, Math.max(10, spec.hole ?? 50))) / 100 : 0,
    band = (r - hole) / Math.max(1, series.length);
  if (r < 8) return out;
  const names: Node[] = [];
  series.forEach((one, s) => {
    const values = one.val.numbers.map((n) => Math.abs(n || 0)),
      sum = values.reduce((a, b) => a + b, 0),
      [inner, outer] = [hole + band * s, hole + band * (s + 1)];
    if (!sum) return;
    let angle = ((spec.angle ?? 0) / 180) * Math.PI;
    values.forEach((value, i) => {
      const share = value / sum,
        from = angle,
        to = (angle += share * 2 * Math.PI);
      const color = colorOf(s, i);
      if (!share) return;
      const at = (a: number, radius: number) => `${n2(cx + Math.sin(a) * radius)} ${n2(cy - Math.cos(a) * radius)}`,
        large = to - from > Math.PI ? 1 : 0;
      const whole = (radius: number, sweep: number) => `M${at(0, radius)}A${n2(radius)} ${n2(radius)} 0 1 ${sweep} ${at(Math.PI, radius)}A${n2(radius)} ${n2(radius)} 0 1 ${sweep} ${at(0, radius)}Z`;
      const d = share > 0.99999 ? whole(outer, 1) + (inner ? whole(inner, 0) : "") : `M${at(from, outer)}A${n2(outer)} ${n2(outer)} 0 ${large} 1 ${at(to, outer)}${inner ? `L${at(to, inner)}A${n2(inner)} ${n2(inner)} 0 ${large} 0 ${at(from, inner)}` : `L${n2(cx)} ${n2(cy)}`}Z`;
      const percent = writeNumber(share, "0%", look.language),
        name = one.cat?.texts[i] || String(i + 1);
      out.push(node("path", { d, ...paint(color), stroke: look.paper, "stroke-width": share > 0.99999 ? 0 : 1.5, "stroke-linejoin": "round" }, hint(look, `${name}: ${one.val.texts[i]} (${percent})`)));
      const labels = spec.series[s].labels ?? spec.labels,
        words = labels && [labels.series && one.name, labels.category && name, labels.value && one.val.texts[i], labels.percent && percent].filter(Boolean).join(" ");
      if (!words || color === "none") return;
      const middle = (from + to) / 2,
        reach = inner ? (inner + outer) / 2 : outer * 0.66,
        room = Math.min(outer - inner || outer, share > 0.4 ? outer : 2 * reach * Math.sin(Math.min(Math.PI / 2, (to - from) / 2)));
      // Only where it fits into its piece.
      if (chartTextWidth(words, size) > Math.max(room, inner ? outer - inner : 0) * 1.1 || room < size) return;
      names.push(text(words, cx + Math.sin(middle) * reach, cy - Math.cos(middle) * reach + size * 0.35, { "text-anchor": "middle", fill: inkOn(color.slice(0, 7)) || "currentColor" }));
    });
  });
  return [...out, ...names];
}
const paint = (color: string) => (color === "none" ? { fill: "none" } : { fill: color.slice(0, 7), "fill-opacity": color.length > 7 ? parseInt(color.slice(7), 16) / 255 : undefined });
const hint = (look: Look, words: string): Node | null => (look.hints ? ["title", {}, [words]] : null);

// ---- Everything with axes ----

function plot(spec: Spec, data: ChartData, look: Look, box: Box, size: number, colorOf: ColorOf, text: Text): Node[] {
  const { kind, x: across = {}, y: upright = {} } = spec,
    lying = kind === "bar",
    scatter = kind === "scatter",
    bars = isBar(kind),
    out: Node[] = [];
  const slots = slotsOf(spec, data, look.language),
    parts = spec.group && !scatter ? stacked(data.series, spec.group, bars) : null;
  // Where nothing is: a gap, or as if it were 0.
  const value = (points: Points, i: number) => {
    const n = points.numbers[i];
    return n === null || n === undefined ? (spec.blanks === "zero" && !bars ? 0 : null) : n;
  };
  const all = parts ? parts.flat(2) : data.series.flatMap((one) => one.val.numbers.filter((n): n is number => n !== null && !Number.isNaN(n)));
  const steps = Math.max(1, Math.floor((lying ? box.w : box.h) / (size * (lying ? 5.5 : 3.2))));
  const extreme = (list: number[]) => list.reduce(([a, b], n) => [Math.min(a, n), Math.max(b, n)], [Infinity, -Infinity]);
  const [low, high] = extreme(all),
    percent = spec.group === "percent";
  const values = scaleOf(low, high, percent && high > 0.9999 ? { ...upright, max: upright.max ?? 1 } : upright, steps, bars || kind === "area");
  const format = upright.format ?? (percent ? "0%" : (data.series.find((one) => one.val.format)?.val.format ?? "")),
    valueLabels = values.ticks.map((n) => writeNumber(n, percent && !/%/.test(format) ? "0%" : format, look.language));
  // The points of a scatter chart lie on a scale of their own.
  const xs = (one: SeriesData) => (one.cat?.numbers.some((n) => n !== null) && one.cat.numbers.every((n, i) => n !== null || one.cat!.texts[i] === "") ? one.cat.numbers : one.val.numbers.map((_, i) => i + 1));
  const [left, right] = scatter ? extreme(data.series.flatMap((one) => xs(one).filter((n, i): n is number => n !== null && !Number.isNaN(n) && one.val.numbers[i] !== null))) : [0, 0];
  const along = scatter ? scaleOf(left, right, across, Math.max(1, Math.floor(box.w / (size * 6))), false) : null,
    alongLabels = along ? along.ticks.map((n) => writeNumber(n, across.format ?? data.series[0]?.cat?.format ?? "", look.language)) : slots.labels;

  // ---- Room for what is written beside it ----
  const area = { ...box },
    shownX = !across.hidden && across.labels !== "none",
    shownY = !upright.hidden && upright.labels !== "none";
  const titles: Node[] = [];
  const named = (words: string, below: boolean) => {
    if (!words) return;
    if (below) {
      titles.push(text(fitChartText(words, area.w, size), area.x + area.w / 2, area.y + area.h - size * 0.25, { "text-anchor": "middle" }));
      area.h -= size * 1.6;
    } else {
      const [tx, ty] = [area.x + size * 0.85, area.y + area.h / 2];
      titles.push(text(fitChartText(words, area.h, size), tx, ty, { "text-anchor": "middle", transform: `rotate(-90 ${n2(tx)} ${n2(ty)})` }));
      area.x += size * 1.6;
      area.w -= size * 1.6;
    }
  };
  named(lying ? data.x : data.y, false);
  named(lying ? data.y : data.x, true);
  // Beside: the names of bars, else values. Below: the other way round.
  const beside = lying ? alongLabels : valueLabels,
    below = lying ? valueLabels : alongLabels,
    besideShown = lying ? shownX : shownY,
    belowShown = lying ? shownY : shownX;
  // An axis at the end of a reversed one is on the other side.
  const farY = !!upright.end !== !!across.reverse || upright.labels === "high",
    farX = !!across.end !== !!upright.reverse || across.labels === "high",
    farBeside = lying ? farX : farY,
    farBelow = lying ? farY : farX;
  const widest = besideShown ? Math.min(box.w * 0.35, Math.max(0, ...beside.slice(0, 2000).map((one) => chartTextWidth(one, size)))) : 0,
    besideRoom = besideShown ? widest + 6 : 0;
  area.w -= besideRoom;
  if (!farBeside) area.x += besideRoom;
  if (besideShown && !lying) {
    area.y += size * 0.5;
    area.h -= size * 0.5;
  }
  let tilt = 0,
    every = 1;
  const slot = area.w / Math.max(1, slots.count),
    tall = belowShown ? Math.max(0, ...below.slice(0, 5000).map((one) => chartTextWidth(one, size))) : 0;
  let room = belowShown ? size * 1.7 : 0;
  if (belowShown && !lying && !scatter && slots.count) {
    if (tall + 6 > slot) {
      // Dates repeat in a rhythm; names are turned first, then thinned out.
      if (across.date || slots.count > 60) every = Math.ceil((tall + 14) / slot);
      else {
        tilt = 45;
        every = Math.max(1, Math.ceil((size * 1.25) / slot));
        room = Math.min(area.h * 0.35, tall * 0.72 + size * 1.2);
      }
    }
  } else if (belowShown && (lying || scatter)) {
    const between = area.w / Math.max(1, (lying ? values : along!).ticks.length - 1);
    every = Math.max(1, Math.ceil((tall + 10) / between));
    // Half of the last one goes beyond the plot.
    const over = Math.min(tall / 2, area.w * 0.1);
    area.w -= over;
  }
  area.h -= room;
  if (farBelow) area.y += room;
  if (area.w < 16 || area.h < 16) return [...out, ...titles];

  // ---- Places ----
  const flipX = lying ? !!upright.reverse : !!across.reverse,
    flipY = lying ? !across.reverse : !upright.reverse;
  const px = (share: number) => area.x + (flipX ? 1 - share : share) * area.w,
    py = (share: number) => area.y + (flipY ? 1 - share : share) * area.h;
  // A value's place on its axis; the middle of a slot on the other.
  const v = (n: number) => (lying ? px : py)(Math.min(1.5, Math.max(-0.5, values.of(n)))),
    share = (i: number) => (spec.edge && !bars && slots.count > 1 ? i / (slots.count - 1) : (i + 0.5) / Math.max(1, slots.count)),
    u = (i: number) => (lying ? py : px)(share(i));
  const base = Math.min(values.max, Math.max(values.min, 0));

  // ---- Lines and labels behind ----
  const line = (x1: number, y1: number, x2: number, y2: number, opacity: number) => node("path", { d: `M${n2(x1)} ${n2(y1)}L${n2(x2)} ${n2(y2)}`, stroke: "currentColor", "stroke-width": 1, opacity });
  const [r, b] = [area.x + area.w, area.y + area.h];
  if (upright.grid) for (const n of values.ticks) out.push(lying ? line(v(n), area.y, v(n), b, 0.14) : line(area.x, v(n), r, v(n), 0.14));
  if (across.grid && along) for (const n of along.ticks) out.push(line(px(along.of(n)), area.y, px(along.of(n)), b, 0.14));
  else if (across.grid && slots.count <= 200) for (let i = 0; i <= slots.count; i++) out.push(lying ? line(area.x, py(i / slots.count), r, py(i / slots.count), 0.14) : line(px(i / slots.count), area.y, px(i / slots.count), b, 0.14));
  const besideX = farBeside ? r + 6 : area.x - 6,
    anchor = farBeside ? "start" : "end";
  if (besideShown && lying) {
    const step = Math.max(1, Math.ceil((size * 1.25) / (area.h / Math.max(1, slots.count))));
    for (let i = 0; i < slots.count; i += step) out.push(text(fitChartText(beside[i], widest, size), besideX, u(i) + size * 0.35, { "text-anchor": anchor }));
  } else if (besideShown) values.ticks.forEach((n, i) => out.push(text(beside[i], besideX, v(n) + size * 0.35, { "text-anchor": anchor, opacity: 0.8 })));
  if (belowShown) {
    const y = farBelow ? area.y - 6 : b + size * 1.25;
    const put = (words: string, x: number, more: Record<string, string | number | undefined> = {}) => out.push(text(words, x, y, { "text-anchor": "middle", ...more }));
    if (lying) values.ticks.forEach((n, i) => i % every === 0 && put(below[i], v(n), { opacity: 0.8 }));
    else if (along) along.ticks.forEach((n, i) => i % every === 0 && put(below[i], px(along.of(n)), { opacity: 0.8 }));
    else
      for (let i = 0; i < slots.count; i += every) {
        const x = u(i);
        if (!below[i]) continue;
        if (!tilt) {
          // The first and last one stay inside.
          const half = chartTextWidth(below[i], size) / 2;
          if (x + half <= look.width - 2 && x - half >= 2) put(below[i], x);
        } else {
          const words = fitChartText(below[i], (room - size) / 0.72, size),
            down = farBelow ? y : b + size * 0.9;
          out.push(text(words, x, down, { "text-anchor": farBelow ? "start" : "end", transform: `rotate(-45 ${n2(x)} ${n2(down)})` }));
        }
      }
  }

  // ---- The series ----
  const inner: Node[] = [],
    notes: Node[] = [];
  const few = look.hints && data.series.reduce((sum, one) => sum + one.val.numbers.length, 0) <= FEW;
  const said = (s: number, i: number) => {
    const one = data.series[s],
      name = scatter ? (one.cat?.texts[i] ?? "") : (one.cat?.texts[i] ?? data.series[0]?.cat?.texts[i] ?? "");
    return [one.name, name && one.name ? `${name}:` : name, one.val.texts[i]].filter(Boolean).join(" · ").replace(": ·", ":");
  };
  const label = (s: number, i: number, x: number, y: number, more: Record<string, string | number | undefined> = {}) => {
    const labels = spec.series[s].labels ?? spec.labels;
    if (!labels) return;
    const one = data.series[s],
      words = [labels.series && one.name, labels.category && (one.cat?.texts[i] ?? slots.labels[slots.at[i]]), labels.value && one.val.texts[i]].filter(Boolean).join(" ");
    if (words && data.series.length * slots.count <= FEW) notes.push(text(words, x, y, { "text-anchor": "middle", ...more }, size * 0.92));
  };
  if (bars) {
    const across1 = (lying ? area.h : area.w) / Math.max(1, slots.count),
      overlap = Math.min(100, Math.max(-100, spec.overlap ?? 0)) / 100,
      k = data.series.length,
      wide = across1 / (k * (1 - overlap) + overlap + Math.max(0, spec.gap ?? 150) / 100),
      block = wide * (k * (1 - overlap) + overlap);
    data.series.forEach((one, s) => {
      const paths = new Map<string, string>();
      one.val.numbers.forEach((n, i) => {
        if (n === null || Number.isNaN(n) || slots.at[i] < 0) return;
        const [from, to] = parts ? parts[s][i] : [base, n],
          color = colorOf(s, spec.series[s].points ? i : undefined);
        // The series in their order, from the side the axis begins at.
        const forward = lying ? (flipY ? -1 : 1) : flipX ? -1 : 1,
          start = u(slots.at[i]) + forward * (-block / 2 + s * wide * (1 - overlap)),
          begin = forward > 0 ? start : start - wide;
        const clamp = (value: number) => Math.min(values.max, Math.max(values.min, value));
        const [p, q] = [v(clamp(from)), v(clamp(to))],
          length = Math.abs(q - p);
        if (color !== "none" && length > 0.05) {
          const w = Math.max(0.5, wide),
            d = lying ? `M${n2(Math.min(p, q))} ${n2(begin)}h${n2(length)}v${n2(w)}h${n2(-length)}Z` : `M${n2(begin)} ${n2(Math.min(p, q))}h${n2(w)}v${n2(length)}h${n2(-w)}Z`;
          if (few) inner.push(node("path", { d, ...paint(color), ...(parts && w > 6 && { stroke: look.paper, "stroke-width": 1 }) }, hint(look, said(s, i))));
          else paths.set(color, (paths.get(color) ?? "") + d);
        }
        const middle = begin + wide / 2;
        if (parts) {
          if (length > size * (lying ? 2 : 1.1) && color !== "none") label(s, i, lying ? (p + q) / 2 : middle, (lying ? middle : (p + q) / 2) + size * 0.33, { fill: inkOn(color.slice(0, 7)) || "currentColor" });
        } else if (lying) label(s, i, q + (q >= p ? 4 : -4), middle + size * 0.33, { "text-anchor": q >= p ? "start" : "end" });
        else label(s, i, middle, q > p ? q + size * 1.05 : q - 4);
      });
      for (const [color, d] of paths) inner.push(node("path", { d, ...paint(color) }));
    });
  } else {
    const order = kind === "area" && parts ? [...data.series.keys()].reverse() : [...data.series.keys()];
    for (const s of order) {
      const one = data.series[s],
        look1 = spec.series[s],
        color = colorOf(s),
        places = along ? xs(one) : null;
      type At = { x: number; y: number; i: number };
      const runs: At[][] = [[]];
      const last = () => runs[runs.length - 1];
      for (let i = 0; i < one.val.numbers.length; i++) {
        const n = parts ? parts[s][i]?.[1] : value(one.val, i),
          at = places ? places[i] : slots.at[i];
        if (n !== null && Number.isNaN(n)) continue;
        if (n === null || at === null || at === undefined || Number.isNaN(at) || (!places && at < 0)) {
          if (spec.blanks !== "span" && last().length) runs.push([]);
          continue;
        }
        last().push({ x: along ? px(along.of(at)) : u(at), y: v(n), i });
      }
      if (!along && spec.x?.date) for (const run of runs) run.sort((p, q) => slots.at[p.i] - slots.at[q.i]);
      if (kind === "area") {
        for (const run of runs.filter((one) => one.length)) {
          const floor = run.map(({ x, i }) => ({ x, y: parts ? v(parts[s][i][0]) : v(base) })).reverse(),
            d = `M${run.map(({ x, y }) => `${n2(x)} ${n2(y)}`).join("L")}L${floor.map(({ x, y }) => `${n2(x)} ${n2(y)}`).join("L")}Z`;
          if (color !== "none") inner.push(node("path", { d, ...paint(color) }, hint(look, one.name)));
        }
      } else if (look1.line !== "none" && color !== "none")
        for (const run of runs.filter((one) => one.length > 1)) inner.push(node("path", { d: look1.smooth ? curved(run) : `M${run.map(({ x, y }) => `${n2(x)} ${n2(y)}`).join("L")}`, fill: "none", stroke: color.slice(0, 7), "stroke-width": Math.min(8, (look1.width ?? 2.25) * look.point), "stroke-linejoin": "round", "stroke-linecap": "round" }, hint(look, one.name)));
      const points = runs.flat(),
        // A point without neighbors has no line to be seen by.
        alone = new Set(look1.line === "none" ? [] : runs.filter((one) => one.length === 1).flat());
      const radius = Math.max(2.2, 2.6 * look.point);
      if (kind !== "area" && color !== "none") {
        if (few) {
          for (const at of points) {
            const shown = look1.marker || alone.has(at);
            if (shown) inner.push(node("circle", { cx: at.x, cy: at.y, r: radius, fill: color.slice(0, 7), stroke: look.paper, "stroke-width": 1 }));
            inner.push(node("circle", { cx: at.x, cy: at.y, r: 9, fill: "transparent" }, hint(look, said(s, at.i))));
          }
        } else if (look1.marker || alone.size) {
          const dots = look1.marker ? points : [...alone],
            small = points.length > 1500 ? 1.4 : radius * 0.85;
          inner.push(node("path", { d: dots.map(({ x, y }) => `M${n2(x)} ${n2(y)}h0`).join(""), stroke: color.slice(0, 7), "stroke-width": small * 2, "stroke-linecap": "round", fill: "none" }));
        }
      }
      for (const { x, y, i } of points) label(s, i, x, y - size * 0.6);
    }
  }
  // What goes beyond an axis of the file's own ends at the plot.
  out.push(node("svg", { x: area.x, y: area.y, width: area.w, height: area.h, viewBox: `${n2(area.x)} ${n2(area.y)} ${n2(area.w)} ${n2(area.h)}`, overflow: beyond(upright) || (along && beyond(across)) ? "hidden" : "visible" }, ...inner));
  // The line the values stand on, in front of them.
  if (!across.hidden) {
    const at = v(across.labels === "low" && !bars && kind !== "area" ? values.min : base);
    out.push(lying ? line(at, area.y, at, b, 0.45) : line(area.x, at, r, at, 0.45));
  }
  if (scatter && !upright.hidden) {
    const at = px(farY ? 1 : along!.of(Math.min(along!.max, Math.max(along!.min, 0))));
    out.push(line(at, area.y, at, b, 0.45));
  }
  return [...out, ...notes, ...titles];
}
const beyond = (axis: Axis) => axis.min !== undefined || axis.max !== undefined;
// Through all points, as a file's "smoothed line".
function curved(run: { x: number; y: number }[]): string {
  let d = `M${n2(run[0].x)} ${n2(run[0].y)}`;
  for (let i = 0; i < run.length - 1; i++) {
    const [a, b, c, e] = [run[Math.max(0, i - 1)], run[i], run[i + 1], run[Math.min(run.length - 1, i + 2)]];
    d += `C${n2(b.x + (c.x - a.x) / 6)} ${n2(b.y + (c.y - a.y) / 6)} ${n2(c.x - (e.x - b.x) / 6)} ${n2(c.y - (e.y - b.y) / 6)} ${n2(c.x)} ${n2(c.y)}`;
  }
  return d;
}

const escaped = (words: string) => words.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
export const written = (nodes: (Node | string)[]): string => nodes.map((one) => (isWords(one) ? escaped(one) : `<${one[0]}${Object.entries(one[1]).map(([k, v]) => ` ${k}="${escaped(String(v))}"`).join("")}>${written(one[2])}</${one[0]}>`)).join("");
