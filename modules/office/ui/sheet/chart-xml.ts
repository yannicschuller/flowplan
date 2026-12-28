// Charts in files (DrawingML): what one shows, read from its part of the
// xlsx, and back. A chart of a file keeps everything in its XML that is not
// said otherwise here: only what somebody changed is written anew, the rest
// stays word for word.
import { COLORS } from "./charts";
import type { Axis, Foreign, Kind, Labels, Legend, Series, Source, Spec } from "./op";
import type { ChartData, Points } from "./chart-data";
import { child, children, escape, parse, pieces, type Tag } from "./package";

export const CHART = "http://schemas.openxmlformats.org/drawingml/2006/chart",
  MAIN = "http://schemas.openxmlformats.org/drawingml/2006/main",
  REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

export const isLine = (kind: Spec["kind"]) => kind === "line" || kind === "scatter";
export const isRound = (kind: Spec["kind"]) => kind === "pie" || kind === "doughnut";
export const isBar = (kind: Spec["kind"]) => kind === "column" || kind === "bar";

// ---- Colors ----

// "accent1" → "#4472C4", from the file's theme.
export interface Theme {
  [name: string]: string;
}
export function themeColors(xml: string): Theme {
  const scheme = child(child(parse(xml || "<a/>"), "themeElements"), "clrScheme"),
    out: Theme = {};
  for (const one of scheme?.in ?? []) out[one.name] = `#${(child(one, "srgbClr")?.at.val ?? child(one, "sysClr")?.at.lastClr ?? "000000").toUpperCase()}`;
  const plain = { dk1: "#000000", lt1: "#FFFFFF", dk2: "#44546A", lt2: "#E7E6E6", accent1: "#4472C4", accent2: "#ED7D31", accent3: "#A5A5A5", accent4: "#FFC000", accent5: "#5B9BD5", accent6: "#70AD47", hlink: "#0563C1", folHlink: "#954F72" };
  const all = { ...plain, ...out };
  return { ...all, tx1: all.dk1, bg1: all.lt1, tx2: all.dk2, bg2: all.lt2 };
}
const NAMED = new Map([["black", "#000000"], ["white", "#FFFFFF"], ["red", "#FF0000"], ["green", "#008000"], ["blue", "#0000FF"], ["yellow", "#FFFF00"], ["gray", "#808080"], ["grey", "#808080"], ["orange", "#FFA500"]]);
const two = (n: number) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, "0").toUpperCase();
// Lighter and darker, as the format says it: of the luminance, or mixed.
function changed(hex: string, tag: Tag): string {
  let rgb = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)),
    alpha = 1;
  for (const { name, at } of tag.in) {
    const share = Number(at.val) / 100000;
    if (name === "alpha") alpha = share;
    else if (name === "tint") rgb = rgb.map((v) => 255 - (255 - v) * share);
    else if (name === "shade") rgb = rgb.map((v) => v * share);
    else if (name === "lumMod" || name === "lumOff") {
      const [max, min] = [Math.max(...rgb) / 255, Math.min(...rgb) / 255],
        light = (max + min) / 2,
        next = Math.min(1, Math.max(0, name === "lumMod" ? light * share : light + share));
      const spread = max === min ? 0 : (max - min) / (1 - Math.abs(2 * light - 1)),
        wide = (1 - Math.abs(2 * next - 1)) * spread,
        low = next - wide / 2;
      rgb = rgb.map((v) => (max === min ? next : low + ((v / 255 - min) / (max - min)) * wide) * 255);
    }
  }
  return `#${rgb.map(two).join("")}${alpha < 0.995 ? two(alpha * 255) : ""}`;
}
function colorIn(tag: Tag | undefined, theme: Theme): string | undefined {
  for (const one of tag?.in ?? []) {
    const hex = one.name === "srgbClr" ? `#${one.at.val}` : one.name === "schemeClr" ? theme[one.at.val] : one.name === "sysClr" ? `#${one.at.lastClr ?? "000000"}` : one.name === "prstClr" ? NAMED.get(one.at.val) : undefined;
    if (hex && /^#[\da-f]{6}$/i.test(hex)) return changed(hex.toUpperCase(), one);
  }
  return undefined;
}
// Of a gradient its first color, of a pattern its lines.
function fillOf(tag: Tag | undefined, theme: Theme): string | undefined {
  if (!tag) return undefined;
  if (child(tag, "noFill")) return "none";
  const solid = child(tag, "solidFill"),
    gradient = child(child(tag, "gradFill"), "gsLst"),
    pattern = child(tag, "pattFill");
  return colorIn(solid, theme) ?? colorIn(child(gradient, "gs"), theme) ?? colorIn(child(pattern, "fgClr"), theme);
}
// What has no color of its own gets the theme's, darker from the seventh on.
const automatic = (n: number, theme: Theme): string => {
  const base = theme[`accent${(n % 6) + 1}`],
    round = Math.floor(n / 6) % 4;
  return round ? changed(base, { name: "", text: "", at: {}, in: [{ name: "lumMod", at: { val: String([0, 60000, 80000, 50000][round]) }, in: [], text: "" }] }) : base;
};

// ---- Reading ----

const on = (tag: Tag | undefined, missing = false) => (tag ? !["0", "false"].includes(tag.at.val ?? "1") : missing);
const number = (tag: Tag | undefined) => (tag && Number.isFinite(Number(tag.at.val)) ? Number(tag.at.val) : undefined);
const KINDS = new Map<string, Kind>([["barChart", "column"], ["lineChart", "line"], ["areaChart", "area"], ["pieChart", "pie"], ["doughnutChart", "doughnut"], ["scatterChart", "scatter"]]);
const OTHERS = new Map<string, Foreign>([["bar3DChart", "3d"], ["line3DChart", "3d"], ["area3DChart", "3d"], ["pie3DChart", "3d"], ["surfaceChart", "surface"], ["surface3DChart", "surface"], ["radarChart", "radar"], ["stockChart", "stock"], ["bubbleChart", "bubble"], ["ofPieChart", "ofPie"]]);

export const LEGENDS: Legend[] = ["r", "l", "t", "b", "tr"];

function sourceOf(tag: Tag | undefined): Source | undefined {
  if (!tag) return undefined;
  const ref = tag.in.find((one) => /^(str|num|multiLvlStr)Ref$/.test(one.name)),
    literal = tag.in.find((one) => /^(str|num)Lit$/.test(one.name)),
    cache = ref?.in.find((one) => one.name.endsWith("Cache")) ?? literal;
  const f = ref ? (child(ref, "f")?.text.trim() ?? "") : undefined,
    format = child(cache, "formatCode")?.text;
  // Values with cells in this file come from there.
  if (f && !/\[|#REF!/.test(f)) return { f };
  const text = f === undefined && !literal ? (child(tag, "v")?.text ?? words(child(tag, "rich"))) : undefined;
  if (text !== undefined) return { text };
  const points = children(cache?.name === "multiLvlStrCache" ? child(cache, "lvl") : cache, "pt"),
    values: (string | number | null)[] = Array(Math.min(32000, number(child(cache, "ptCount")) ?? points.length)).fill(null);
  for (const pt of points) {
    const v = child(pt, "v")?.text ?? "";
    if (+pt.at.idx < values.length) values[+pt.at.idx] = cache!.name.startsWith("num") ? (Number.isFinite(Number(v)) && v !== "" ? Number(v) : null) : v;
  }
  return { ...(f && { f }), values, ...(format && !/^general$/i.test(format) && { format }) };
}
const words = (rich: Tag | undefined): string | undefined =>
  rich &&
  children(rich, "p")
    .map((p) => p.in.map((run) => (run.name === "r" || run.name === "fld" ? (child(run, "t")?.text ?? "") : run.name === "br" ? "\n" : "")).join(""))
    .join("\n");
const titleOf = (tag: Tag | undefined): Source | undefined => tag && (sourceOf(child(tag, "tx")) ?? {});
function labelsOf(tag: Tag | undefined): Labels | undefined {
  if (!tag) return undefined;
  if (on(child(tag, "delete"))) return {};
  return { ...(on(child(tag, "showVal")) && { value: true }), ...(on(child(tag, "showPercent")) && { percent: true }), ...(on(child(tag, "showCatName")) && { category: true }), ...(on(child(tag, "showSerName")) && { series: true }) };
}
const sized = (tag: Tag | undefined): number | undefined => {
  for (const p of children(tag, "p")) {
    const size = p.in.map((run) => child(run, "rPr")?.at.sz).find(Boolean) ?? child(child(p, "pPr"), "defRPr")?.at.sz;
    if (size) return Number(size) / 100 || undefined;
  }
  return undefined;
};
const clean = <T extends object>(one: T): T => {
  for (const [name, value] of Object.entries(one)) if (value === undefined) Reflect.deleteProperty(one, name);
  return one;
};

function axisOf(tag: Tag): Axis {
  const scaling = child(tag, "scaling"),
    format = child(tag, "numFmt"),
    place = child(tag, "tickLblPos")?.at.val,
    unit = child(tag, "baseTimeUnit")?.at.val;
  return clean<Axis>({
    title: titleOf(child(tag, "title")),
    min: number(child(scaling, "min")),
    max: number(child(scaling, "max")),
    major: number(child(tag, "majorUnit")),
    format: format && ["0", "false", undefined].includes(format.at.sourceLinked) ? format.at.formatCode : undefined,
    // Without saying so, newer programs leave it out.
    hidden: on(child(tag, "delete"), true) || undefined,
    labels: place === "none" || place === "low" || place === "high" ? place : undefined,
    grid: child(tag, "majorGridlines") ? true : undefined,
    reverse: child(scaling, "orientation")?.at.val === "maxMin" || undefined,
    end: child(tag, "crosses")?.at.val === "max" || undefined,
    date: tag.name === "dateAx" ? (unit === "days" || unit === "months" || unit === "years" ? unit : "days") : undefined,
  });
}

// LibreOffice writes them into every line chart, without a line.
const unlessBare = (lines: Tag | undefined, theme: Theme) => !!lines && fillOf(child(child(lines, "spPr"), "ln"), theme) !== "none";
const foreign = (what: Foreign, title?: Source): Spec => clean<Spec>({ kind: "other", what, title, series: [] });
export function readChart(xml: string, theme: Theme): Spec {
  const root = parse(xml);
  if (root.name !== "chartSpace" || Object.values(root.at).some((space) => /chartex$/i.test(space))) return foreign("newer");
  const chart = child(root, "chart"),
    area = child(chart, "plotArea"),
    title = titleOf(child(chart, "title"));
  const groups = (area?.in ?? []).filter((one) => one.name.endsWith("Chart")),
    axes = (area?.in ?? []).filter((one) => one.name.endsWith("Ax")),
    group = groups[0];
  if (!group) return foreign("unknown", title);
  if (groups.length > 1) return foreign(groups.some((one) => one.name === "stockChart") ? "stock" : "combo", title);
  let kind = KINDS.get(group.name);
  if (child(chart, "view3D") || OTHERS.has(group.name) || !kind) return foreign(OTHERS.get(group.name) ?? (KINDS.has(group.name) ? "3d" : "unknown"), title);
  if (child(group, "upDownBars") || unlessBare(child(group, "hiLowLines"), theme)) return foreign("stock", title);
  if (axes.some((one) => child(child(one, "scaling"), "logBase"))) return foreign("log", title);
  if (kind === "column" && child(group, "barDir")?.at.val === "bar") kind = "bar";
  const lines = isLine(kind),
    round = isRound(kind);
  const list = children(group, "ser").sort((a, b) => (number(child(a, "order")) ?? 0) - (number(child(b, "order")) ?? 0));
  const varied = on(child(group, "varyColors"), round) && (round || list.length === 1) && !lines && kind !== "area";
  const all = labelsOf(child(group, "dLbls"));
  const series = list.map((ser, n): Series => {
    const at = number(child(ser, "idx")) ?? n,
      look = child(ser, "spPr"),
      line = child(look, "ln"),
      marker = child(child(ser, "marker"), "symbol")?.at.val,
      dots = child(child(ser, "marker"), "spPr");
    const points: Record<string, string> = {};
    if (!lines)
      for (const point of children(ser, "dPt")) {
        const color = fillOf(child(point, "spPr"), theme);
        if (color) points[String(number(child(point, "idx")) ?? 0)] = color;
      }
    const bare = fillOf(line, theme) === "none",
      own = lines ? ((bare ? undefined : fillOf(line, theme)) ?? fillOf(dots, theme)) : fillOf(look, theme),
      labels = labelsOf(child(ser, "dLbls"));
    return clean<Series>({
      name: sourceOf(child(ser, "tx")),
      cat: sourceOf(child(ser, kind === "scatter" ? "xVal" : "cat")),
      val: sourceOf(child(ser, kind === "scatter" ? "yVal" : "val")) ?? { values: [] },
      color: varied ? undefined : (own ?? automatic(at, theme)),
      points: varied ? Object.fromEntries([...new Set([...Array(24).keys(), ...Object.keys(points).map(Number)])].map((n) => [n, points[n] ?? own ?? automatic(n, theme)])) : Object.keys(points).length ? points : undefined,
      line: lines && bare ? "none" : undefined,
      marker: lines && marker !== "none" && (marker !== undefined || kind === "scatter" || on(child(group, "marker"))) ? true : undefined,
      smooth: lines && on(child(ser, "smooth"), true) ? true : undefined,
      width: lines && line?.at.w ? Math.round((Number(line.at.w) / 12700) * 100) / 100 : undefined,
      labels: labels && JSON.stringify(labels) !== JSON.stringify(all) ? labels : undefined,
    });
  });
  const [x, y] = axesOf(group, axes, kind);
  const paper = fillOf(child(root, "spPr"), theme),
    legend = child(chart, "legend"),
    side = child(legend, "legendPos")?.at.val ?? "r",
    unnamed = children(legend, "legendEntry").flatMap((one) => (on(child(one, "delete")) ? [number(child(one, "idx")) ?? 0] : []));
  const grouping = child(group, "grouping")?.at.val,
    blanks = child(chart, "dispBlanksAs")?.at.val ?? "zero";
  return clean<Spec>({
    kind,
    group: grouping === "stacked" ? "stacked" : grouping === "percentStacked" ? "percent" : undefined,
    title: title ?? (series.length === 1 && !on(child(chart, "autoTitleDeleted")) ? {} : undefined),
    legend: legend ? (LEGENDS.find((one) => one === side) ?? "r") : undefined,
    unnamed: unnamed.length ? unnamed : undefined,
    x: round || !x ? undefined : axisOf(x),
    y: round || !y ? undefined : axisOf(y),
    series,
    gap: isBar(kind) ? (number(child(group, "gapWidth")) ?? 150) : undefined,
    overlap: isBar(kind) ? number(child(group, "overlap")) || undefined : undefined,
    hole: kind === "doughnut" ? (number(child(group, "holeSize")) ?? 10) : undefined,
    angle: round ? number(child(group, "firstSliceAng")) || undefined : undefined,
    varied: varied || undefined,
    edge: kind !== "scatter" && (child(y, "crossBetween")?.at.val ?? (kind === "area" ? "midCat" : "")) === "midCat" ? true : undefined,
    blanks: blanks === "zero" || blanks === "span" ? blanks : undefined,
    hidden: on(child(chart, "plotVisOnly"), true) ? undefined : true,
    labels: all && Object.keys(all).length ? all : undefined,
    paper: paper && paper !== "#FFFFFF" ? paper : undefined,
    size: sized(child(root, "txPr")),
    titleSize: sized(child(child(child(chart, "title"), "tx"), "rich")) ?? sized(child(child(chart, "title"), "txPr")),
    pivot: child(root, "pivotSource") ? true : undefined,
  });
}
// The one its points are along, and the one of their values.
function axesOf(group: Tag, axes: Tag[], kind: Spec["kind"]): [Tag | undefined, Tag | undefined] {
  const [first, second] = children(group, "axId").map((id) => axes.find((one) => child(one, "axId")?.at.val === id.at.val));
  const turned = kind === "scatter" ? /^[lr]$/.test(child(first, "axPos")?.at.val ?? "") : first?.name === "valAx";
  return turned ? [second, first] : [first, second];
}

// ---- Writing: the parts of a chart ----

const flag = (name: string, set: boolean) => `<c:${name} val="${set ? 1 : 0}"/>`;
const solid = (color: string) => (color === "none" ? "<a:noFill/>" : `<a:solidFill><a:srgbClr val="${color.slice(1, 7)}">${color.length > 7 ? `<a:alpha val="${Math.round((parseInt(color.slice(7), 16) / 255) * 100000)}"/>` : ""}</a:srgbClr></a:solidFill>`);
const GREY = '<a:solidFill><a:schemeClr val="tx1"><a:lumMod val="15000"/><a:lumOff val="85000"/></a:schemeClr></a:solidFill>';
const text = (size: number) => `<a:defRPr sz="${size * 100}" b="0"/>`;

const point = (idx: number, v: string) => `<c:pt idx="${idx}"><c:v>${escape(v)}</c:v></c:pt>`;
const numbers = (tag: string, { numbers: list, format }: Points) => `<c:${tag}><c:formatCode>${escape(!format || /^general$/i.test(format) ? "General" : format)}</c:formatCode><c:ptCount val="${list.length}"/>${list.map((n, i) => (n === null || Number.isNaN(n) ? "" : point(i, String(n)))).join("")}</c:${tag}>`;
const strings = (tag: string, list: string[]) => `<c:${tag}><c:ptCount val="${list.length}"/>${list.map((one, i) => (one === "" ? "" : point(i, one))).join("")}</c:${tag}>`;
type As = "numbers" | "texts" | "either";
// Values are numbers; what is along them is only if all of it is.
function sourceXml(one: Source, points: Points | null, as: As): string {
  const whole = points ?? { numbers: [], texts: [], format: "" };
  const number = as === "numbers" || (as === "either" && whole.numbers.some((n) => n !== null) && whole.numbers.every((n, i) => n !== null || whole.texts[i] === ""));
  if (one.f === undefined) return number ? numbers("numLit", whole) : strings("strLit", whole.texts);
  const f = `<c:f>${escape(one.f)}</c:f>`;
  return number ? `<c:numRef>${f}${numbers("numCache", whole)}</c:numRef>` : `<c:strRef>${f}${strings("strCache", whole.texts)}</c:strRef>`;
}
const nameXml = (one: Source | undefined, shown: string) => (one ? `<c:tx>${one.f === undefined ? `<c:v>${escape(one.text ?? "")}</c:v>` : `<c:strRef><c:f>${escape(one.f)}</c:f>${strings("strCache", [shown])}</c:strRef>`}</c:tx>` : "");
function titleXml(title: Source, shown: string, size: number, turned = false): string {
  const body = `<a:bodyPr${turned ? ' rot="-5400000" vert="horz"' : ""}/>`;
  const tx =
    title.f !== undefined
      ? `<c:tx><c:strRef><c:f>${escape(title.f)}</c:f>${strings("strCache", [shown])}</c:strRef></c:tx>`
      : title.text === undefined
        ? ""
        : `<c:tx><c:rich>${body}<a:p><a:pPr>${text(size)}</a:pPr>${title.text
            .split("\n")
            .map((line) => `<a:r><a:rPr lang="de-DE" sz="${size * 100}" b="0"/><a:t>${escape(line)}</a:t></a:r>`)
            .join("<a:br/>")}</a:p></c:rich></c:tx>`;
  return `<c:title>${tx}<c:overlay val="0"/>${title.text === undefined ? `<c:txPr>${body}<a:p><a:pPr>${text(size)}</a:pPr><a:endParaRPr lang="de-DE"/></a:p></c:txPr>` : ""}</c:title>`;
}
const labelsXml = (labels: Labels | undefined) =>
  labels ? `<c:dLbls>${flag("showLegendKey", false)}${flag("showVal", !!labels.value)}${flag("showCatName", !!labels.category)}${flag("showSerName", !!labels.series)}${flag("showPercent", !!labels.percent)}${flag("showBubbleSize", false)}</c:dLbls>` : "";

const lineXml = ({ color = COLORS[0], line, width = 2.25 }: Series) => (line === "none" ? "<c:spPr><a:ln><a:noFill/></a:ln></c:spPr>" : `<c:spPr><a:ln w="${Math.round(width * 12700)}" cap="rnd">${solid(color)}<a:round/></a:ln></c:spPr>`);
const dotsXml = ({ color = COLORS[0], marker }: Series, symbol = "circle") => (marker ? `<c:marker><c:symbol val="${symbol}"/><c:size val="6"/><c:spPr>${solid(color)}<a:ln>${solid(color)}</a:ln></c:spPr></c:marker>` : '<c:marker><c:symbol val="none"/></c:marker>');
// Pieces without a color of their own have Flowplan's in other programs, too.
const pointsXml = (one: Series, kind: Spec["kind"], count: number) =>
  Object.entries({ ...(isRound(kind) && Object.fromEntries(Array.from({ length: Math.min(count, 500) }, (_, i) => [i, COLORS[i % COLORS.length]]))), ...one.points })
    .filter(([i]) => +i < count)
    .map(([i, color]) => `<c:dPt><c:idx val="${i}"/>${isBar(kind) ? '<c:invertIfNegative val="0"/>' : ""}<c:bubble3D val="0"/><c:spPr>${solid(color)}${isRound(kind) ? '<a:ln w="19050"><a:solidFill><a:schemeClr val="bg1"/></a:solidFill></a:ln>' : ""}</c:spPr></c:dPt>`)
    .join("");
function seriesXml(one: Series, n: number, spec: Spec, data: ChartData): string {
  const { kind } = spec,
    of = data.series[n],
    [along, values] = kind === "scatter" ? ["xVal", "yVal"] : ["cat", "val"];
  const parts = [
    `<c:idx val="${n}"/><c:order val="${n}"/>`,
    nameXml(one.name, of?.name ?? ""),
    isLine(kind) ? lineXml(one) : isRound(kind) ? "" : `<c:spPr>${solid(one.color ?? COLORS[n % COLORS.length])}</c:spPr>`,
    isBar(kind) ? '<c:invertIfNegative val="0"/>' : "",
    isLine(kind) ? dotsXml(one) : pointsXml(one, kind, of?.val.numbers.length ?? 0),
    labelsXml(one.labels),
    one.cat ? `<c:${along}>${sourceXml(one.cat, of?.cat ?? null, "either")}</c:${along}>` : "",
    `<c:${values}>${sourceXml(one.val, of?.val ?? null, "numbers")}</c:${values}>`,
    isLine(kind) ? flag("smooth", !!one.smooth) : "",
  ];
  return `<c:ser>${parts.join("")}</c:ser>`;
}
const TAGS = { column: "barChart", bar: "barChart", line: "lineChart", area: "areaChart", pie: "pieChart", doughnut: "doughnutChart", scatter: "scatterChart" } satisfies Record<Kind, string>;
// What is not drawn here is not written either.
const tagOf = (kind: Spec["kind"]) => (kind === "other" ? "" : TAGS[kind]);
type Ids = [string, string];
const NEW: Ids = ["500000001", "500000002"];
const GROUPING = ({ group, kind }: Spec) => (group === "stacked" ? "stacked" : group === "percent" ? "percentStacked" : isBar(kind) ? "clustered" : "standard");
function groupXml(spec: Spec, series: string[], ids: Ids): string {
  const { kind } = spec,
    grouping = GROUPING(spec);
  const head = isBar(kind) ? `<c:barDir val="${kind === "bar" ? "bar" : "col"}"/><c:grouping val="${grouping}"/>` : kind === "line" || kind === "area" ? `<c:grouping val="${grouping}"/>` : kind === "scatter" ? '<c:scatterStyle val="lineMarker"/>' : "";
  const angle = `<c:firstSliceAng val="${spec.angle ?? 0}"/>`;
  const tail = isBar(kind) ? `<c:gapWidth val="${spec.gap ?? 80}"/>${spec.overlap ? `<c:overlap val="${spec.overlap}"/>` : ""}` : kind === "line" ? '<c:marker val="1"/>' : kind === "pie" ? angle : kind === "doughnut" ? `${angle}<c:holeSize val="${spec.hole ?? 60}"/>` : "";
  return `<c:${tagOf(kind)}>${head}${flag("varyColors", isRound(kind) || !!spec.varied)}${series.join("")}${labelsXml(spec.labels)}${tail}${isRound(kind) ? "" : ids.map((id) => `<c:axId val="${id}"/>`).join("")}</c:${tagOf(kind)}>`;
}
const gridXml = `<c:majorGridlines><c:spPr><a:ln w="9525">${GREY}</a:ln></c:spPr></c:majorGridlines>`;
const formatXml = (axis: Axis, along: boolean, { group }: Spec) => {
  const format = axis.format ?? (!along && group === "percent" ? "0%" : undefined);
  return `<c:numFmt formatCode="${escape(format ?? "General")}" sourceLinked="${format === undefined ? 1 : 0}"/>`;
};
function axisXml(axis: Axis, along: boolean, spec: Spec, ids: Ids, shown: string): string {
  const { kind } = spec,
    tag = !along || kind === "scatter" ? "valAx" : axis.date ? "dateAx" : "catAx",
    lying = along === (kind !== "bar"),
    [id, other] = along ? ids : [ids[1], ids[0]];
  const scaling = `<c:scaling><c:orientation val="${axis.reverse ? "maxMin" : "minMax"}"/>${axis.max === undefined ? "" : `<c:max val="${axis.max}"/>`}${axis.min === undefined ? "" : `<c:min val="${axis.min}"/>`}</c:scaling>`;
  const line = `<c:spPr><a:ln w="9525">${along ? GREY : "<a:noFill/>"}</a:ln></c:spPr>`;
  const end =
    tag === "valAx"
      ? `<c:crossBetween val="${kind === "scatter" || spec.edge ? "midCat" : "between"}"/>${axis.major === undefined ? "" : `<c:majorUnit val="${axis.major}"/>`}`
      : tag === "dateAx"
        ? `<c:auto val="0"/><c:lblOffset val="100"/><c:baseTimeUnit val="${axis.date}"/>`
        : '<c:auto val="0"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/>';
  return `<c:${tag}><c:axId val="${id}"/>${scaling}${flag("delete", !!axis.hidden)}<c:axPos val="${lying ? "b" : "l"}"/>${axis.grid ? gridXml : ""}${axis.title ? titleXml(axis.title, shown, 10, !lying) : ""}${formatXml(axis, along, spec)}<c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="${axis.labels ?? "nextTo"}"/>${line}<c:crossAx val="${other}"/><c:crosses val="${axis.end ? "max" : "autoZero"}"/>${end}</c:${tag}>`;
}
const axesXml = (spec: Spec, ids: Ids, data: ChartData) => (isRound(spec.kind) ? "" : axisXml(spec.x ?? {}, true, spec, ids, data.x) + axisXml(spec.y ?? {}, false, spec, ids, data.y));
const DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
export function chartXml(spec: Spec, data: ChartData): string {
  const series = spec.series.map((one, n) => seriesXml(one, n, spec, data));
  return `${DECLARATION}<c:chartSpace xmlns:c="${CHART}" xmlns:a="${MAIN}" xmlns:r="${REL}"><c:date1904 val="0"/><c:roundedCorners val="0"/><c:chart>${spec.title ? titleXml(spec.title, data.title, 14) : ""}${flag("autoTitleDeleted", !spec.title)}<c:plotArea><c:layout/>${groupXml(spec, series, NEW)}${axesXml(spec, NEW, data)}</c:plotArea>${spec.legend ? `<c:legend><c:legendPos val="${spec.legend}"/><c:overlay val="0"/></c:legend>` : ""}${flag("plotVisOnly", !spec.hidden)}<c:dispBlanksAs val="${spec.blanks ?? "gap"}"/></c:chart><c:spPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill><a:ln w="9525">${GREY}</a:ln></c:spPr><c:txPr><a:bodyPr/><a:p><a:pPr>${text(10)}</a:pPr><a:endParaRPr lang="de-DE"/></a:p></c:txPr></c:chartSpace>`;
}

// ---- Writing: into the chart of a file ----

type Part = { name: string; raw: string };
const bareName = (name: string) => name.slice(name.indexOf(":") + 1);
const find = (parts: Part[], name: string) => parts.findIndex((p) => bareName(p.name) === name);
// One element, its children changed; word for word where none is.
function edit(raw: string, change: (parts: Part[]) => Part[]): string {
  const { head, root, parts } = pieces(raw),
    tag = /^<([\w.:-]+)/.exec(root)![1];
  const next = change(parts.map((p) => ({ ...p })));
  if (next.length === parts.length && next.every((p, i) => p.raw === parts[i].raw)) return raw;
  return `${head}${root}${next.map((p) => p.raw).join("")}</${tag}>`;
}
// What comes after what in the format; elsewhere a file counts as broken.
const names = (list: string) => list.split(" ");
const ORDER = {
  chart: names("title autoTitleDeleted pivotFmts view3D floor sideWall backWall plotArea legend plotVisOnly dispBlanksAs extLst"),
  series: names("idx order tx spPr invertIfNegative pictureOptions marker explosion dPt dLbls trendline errBars cat xVal val yVal smooth shape extLst"),
  axis: names("axId scaling delete axPos majorGridlines minorGridlines title numFmt majorTickMark minorTickMark tickLblPos spPr txPr crossAx crosses crossesAt crossBetween auto lblOffset majorUnit extLst"),
  legend: names("legendPos legendEntry layout overlay spPr txPr extLst"),
  title: names("tx layout overlay spPr txPr extLst"),
  look: names("xfrm custGeom prstGeom noFill solidFill gradFill blipFill pattFill grpFill ln effectLst effectDag scene3d sp3d extLst"),
  line: names("noFill solidFill gradFill pattFill prstDash custDash round bevel miter headEnd tailEnd extLst"),
  scaling: names("logBase orientation max min extLst"),
};
// In its place; "": without it.
function put(parts: Part[], of: keyof typeof ORDER, name: string, raw: string): Part[] {
  const i = find(parts, name),
    rest = parts.filter((p) => bareName(p.name) !== name);
  if (!raw) return rest;
  const rank = ORDER[of].indexOf(name),
    next = rest.findIndex((p) => ORDER[of].indexOf(bareName(p.name)) > rank),
    at = i >= 0 ? Math.min(i, rest.length) : next < 0 ? rest.length : next;
  return [...rest.slice(0, at), { name, raw }, ...rest.slice(at)];
}
const inside = (parts: Part[], name: string, change: (raw: string) => string) => parts.map((p) => (bareName(p.name) === name ? { ...p, raw: change(p.raw) } : p));
const differs = <T>(one: T, two: T) => JSON.stringify(one) !== JSON.stringify(two);
const FILLS = ["noFill", "solidFill", "gradFill", "blipFill", "pattFill", "grpFill"];
const words1 = (shown: string): Points => ({ numbers: [null], texts: [shown], format: "" });

// `old`: what the XML says, `now`: what it is to say.
export function patchChart(xml: string, old: Spec, now: Spec, data: ChartData): string {
  if (old.kind === "other" || now.kind === "other") return xml;
  const { root } = pieces(xml),
    prefix = (space: string) => [...root.matchAll(/xmlns:([\w.-]+)="([^"]*)"/g)].find((m) => m[2] === space)?.[1],
    [c, a] = [prefix(CHART), prefix(MAIN)];
  // As the file calls the two languages in it.
  const own = (raw: string) =>
    raw
      .replace(/<(\/?)c:/g, c ? `<$1${c}:` : "<$1")
      .replace(/<(\/?)a:(\w+)/g, (_, end, name) => (a ? `<${end}${a}:${name}` : end ? `</a:${name}` : `<a:${name} xmlns:a="${MAIN}"`));

  // The values a file keeps with a chart, for programs that do not calculate.
  const filled = (raw: string, points: Points | null, as: As) =>
    !points || !/(str|num)Cache/.test(raw)
      ? raw
      : edit(raw, (parts) =>
          parts.map((p) =>
            !/(str|num)Ref$/.test(p.name)
              ? p
              : {
                  ...p,
                  raw: edit(p.raw, (inner) =>
                    inner.flatMap((q) => {
                      if (!/(str|num)Cache$/.test(q.name)) return [q];
                      const isNumber = q.name.endsWith("numCache");
                      if (isNumber && as === "either" && points.numbers.some((n, i) => n === null && points.texts[i] !== "")) return [];
                      const cache = parse(q.raw),
                        was = new Map(children(cache, "pt").map((pt) => [+pt.at.idx, child(pt, "v")?.text ?? ""])),
                        list = isNumber ? points.numbers.map((n) => (n === null || Number.isNaN(n) ? "" : String(n))) : points.texts;
                      const close = (one: string, two: string) => one === two || (isNumber && one !== "" && two !== "" && Math.abs(+one - +two) <= 1e-9 * Math.max(Math.abs(+one), Math.abs(+two)));
                      if ((number(child(cache, "ptCount")) ?? was.size) === list.length && list.every((one, i) => close(one, was.get(i) ?? ""))) return [q];
                      const format = pieces(q.raw).parts.find((one) => bareName(one.name) === "formatCode")?.raw,
                        made = own(isNumber ? numbers("numCache", points) : strings("strCache", points.texts));
                      return [{ ...q, raw: isNumber && format ? made.replace(/<([\w.-]+:)?formatCode>[^<]*<\/\1formatCode>/, () => format) : made }];
                    }),
                  ),
                },
          ),
        );
  // A fill in place of the one there was; everything else of the look stays.
  const paint = (raw: string, of: "look" | "line", color: string) =>
    edit(raw, (parts) => put(parts.filter((p) => !FILLS.includes(bareName(p.name))), of, color === "none" ? "noFill" : "solidFill", own(solid(color))));
  const painted = (raw: string | undefined, color: string, line: boolean) => {
    const look = raw ?? own("<c:spPr></c:spPr>");
    if (!line) return paint(look, "look", color);
    return edit(look, (parts) => (find(parts, "ln") >= 0 ? inside(parts, "ln", (ln) => paint(ln, "line", color)) : put(parts, "look", "ln", own(`<a:ln w="28575" cap="rnd">${solid(color)}<a:round/></a:ln>`))));
  };
  const titled = (raw: string | undefined, was: Source | undefined, one: Source, shown: string, size: number, turned: boolean): string => {
    if (raw && !differs(was, one)) return one.f === undefined ? raw : edit(raw, (parts) => inside(parts, "tx", (tx) => filled(tx, words1(shown), "texts")));
    const made = own(titleXml(one, shown, size, turned));
    if (!raw) return made;
    // Another text with the look the title had.
    const look = (tag: string) => new RegExp(`<(?:[\\w.-]+:)?${tag}\\b(?:[^>]*/>|[\\s\\S]*?</(?:[\\w.-]+:)?${tag}>)`),
      letters = look("rPr").exec(raw)?.[0],
      lines = look("pPr").exec(raw)?.[0];
    let tx = pieces(made).parts.find((p) => bareName(p.name) === "tx")?.raw ?? "";
    if (letters) tx = tx.replace(new RegExp(look("rPr").source, "g"), () => letters);
    if (lines) tx = tx.replace(look("pPr"), () => lines);
    return edit(raw, (parts) => put(parts, "title", "tx", tx));
  };

  const oneSeries = (raw: string, was: Series, one: Series, n: number): string =>
    edit(raw, (parts) => {
      const of = data.series[n],
        line = isLine(now.kind);
      if (differs(was.name, one.name)) parts = put(parts, "series", "tx", own(nameXml(one.name, of?.name ?? "")));
      else if (one.name?.f !== undefined) parts = inside(parts, "tx", (tx) => filled(tx, words1(of?.name ?? ""), "texts"));
      const [along, values] = now.kind === "scatter" ? ["xVal", "yVal"] : ["cat", "val"];
      const sources: [string, Source | undefined, Source | undefined, Points | null, As][] = [
        [along, was.cat, one.cat, of?.cat ?? null, "either"],
        [values, was.val, one.val, of?.val ?? null, "numbers"],
      ];
      for (const [name, before, after, points, as] of sources)
        parts = differs(before, after) ? put(parts, "series", name, after ? own(`<c:${name}>${sourceXml(after, points, as)}</c:${name}>`) : "") : inside(parts, name, (one) => filled(one, points, as));
      if (differs([was.line, was.smooth, !!was.marker], [one.line, one.smooth, !!one.marker]) && line) {
        if (was.line !== one.line) parts = put(parts, "series", "spPr", own(lineXml(one)));
        parts = put(parts, "series", "marker", own(dotsXml(one)));
        parts = put(parts, "series", "smooth", own(flag("smooth", !!one.smooth)));
      }
      if (one.color && differs(was.color, one.color)) {
        if (!line || one.line !== "none") parts = put(parts, "series", "spPr", painted(parts[find(parts, "spPr")]?.raw, one.color, line));
        if (line && one.marker) parts = put(parts, "series", "marker", own(dotsXml(one, /symbol\b[^>]*val="(?!auto)(\w+)"/.exec(parts[find(parts, "marker")]?.raw ?? "")?.[1])));
      }
      if (differs(was.points, one.points)) {
        parts = parts.filter((p) => bareName(p.name) !== "dPt");
        const more = own(pointsXml(one, now.kind, of?.val.numbers.length ?? 0));
        if (more) parts = put(parts, "series", "dPt", more);
      }
      return differs(was.labels, one.labels) ? put(parts, "series", "dLbls", own(labelsXml(one.labels))) : parts;
    });
  const oneAxis = (raw: string, was: Axis, one: Axis, along: boolean, shown: string): string =>
    edit(raw, (parts) => {
      const lying = along === (now.kind !== "bar");
      parts = put(parts, "axis", "title", one.title ? titled(parts[find(parts, "title")]?.raw, was.title, one.title, shown, 10, !lying) : "");
      if ((now.kind === "bar") !== (old.kind === "bar")) parts = put(parts, "axis", "axPos", own(`<c:axPos val="${lying ? "b" : "l"}"/>`));
      if (was.format !== one.format || (!along && old.group !== now.group)) parts = put(parts, "axis", "numFmt", own(formatXml(one, along, now)));
      if (was.grid !== one.grid) parts = put(parts, "axis", "majorGridlines", one.grid ? own(gridXml) : "");
      for (const edge of ["max", "min"] as const) if (was[edge] !== one[edge]) parts = inside(parts, "scaling", (scaling) => edit(scaling, (inner) => put(inner, "scaling", edge, one[edge] === undefined ? "" : own(`<c:${edge} val="${one[edge]}"/>`))));
      return parts;
    });
  const plot = (raw: string): string =>
    edit(raw, (parts) => {
      const isAxis = (p: Part) => p.name.endsWith("Ax"),
        group = parts.find((p) => p.name.endsWith("Chart"))!,
        axes = parts.filter(isAxis);
      const [x, y] = axesOf(
          parse(group.raw),
          axes.map((p) => parse(p.raw)),
          old.kind,
        ).map((tag) => child(tag, "axId")?.at.val),
        id = (p: Part) => child(parse(p.raw), "axId")?.at.val;
      const again = tagOf(now.kind) !== tagOf(old.kind),
        fits = !isRound(now.kind) && x !== undefined && y !== undefined && (now.kind === "scatter") === (old.kind === "scatter"),
        ids: Ids = fits ? [x, y] : NEW;
      const lines = axes.map((p) => (id(p) === x ? { ...p, raw: oneAxis(p.raw, old.x ?? {}, now.x ?? {}, true, data.x) } : id(p) === y ? { ...p, raw: oneAxis(p.raw, old.y ?? {}, now.y ?? {}, false, data.y) } : p));
      const made = again
        ? own(
            groupXml(
              now,
              now.series.map((one, n) => seriesXml(one, n, now, data)),
              ids,
            ),
          )
        : edit(group.raw, (inner) => {
            const isSeries = (q: Part) => bareName(q.name) === "ser",
              order = (q: Part) => number(child(parse(q.raw), "order")) ?? 0,
              list = inner.filter(isSeries).sort((p, q) => order(p) - order(q)),
              rest = inner.filter((q) => !isSeries(q)),
              first = inner.findIndex(isSeries),
              at = first >= 0 ? first : Math.max(0, rest.findIndex((q) => !/barDir|grouping|varyColors|scatterStyle/.test(q.name)));
            const next = now.series.map((one, n) => ({ name: "ser", raw: list[n] ? oneSeries(list[n].raw, old.series[n], one, n) : own(seriesXml(one, n, now, data)) }));
            // The same series are numbered as before.
            if (next.length > list.length) next.forEach((q, n) => n >= list.length && (q.raw = q.raw.replace(/(<(?:[\w.-]+:)?(?:idx|order) val=")\d+"/g, (all, head, at) => (at < 200 ? `${head}${Math.max(n, ...list.map(order).map((o) => o + 1 + n - list.length))}"` : all))));
            for (const q of rest) {
              const name = bareName(q.name);
              if (name === "barDir" && now.kind !== old.kind) q.raw = own(`<c:barDir val="${now.kind === "bar" ? "bar" : "col"}"/>`);
              if (name === "grouping" && now.group !== old.group) q.raw = own(`<c:grouping val="${GROUPING(now)}"/>`);
            }
            if (isBar(now.kind) && now.overlap !== old.overlap) {
              const i = rest.findIndex((q) => bareName(q.name) === "overlap"),
                raw = now.overlap ? [{ name: "overlap", raw: own(`<c:overlap val="${now.overlap}"/>`) }] : [];
              const after = rest.findIndex((q) => bareName(q.name) === "gapWidth"),
                before = rest.findIndex((q) => /serLines|axId/.test(q.name));
              if (i >= 0) rest.splice(i, 1, ...raw);
              else rest.splice(after >= 0 ? after + 1 : before, 0, ...raw);
            }
            if (!differs(old.labels, now.labels)) return [...rest.slice(0, at), ...next, ...rest.slice(at)];
            const bare = rest.filter((q) => bareName(q.name) !== "dLbls");
            return [...bare.slice(0, at), ...next, ...(now.labels ? [{ name: "dLbls", raw: own(labelsXml(now.labels)) }] : []), ...bare.slice(at)];
          });
      if (!again) return parts.map((p) => (p === group ? { ...p, raw: made } : isAxis(p) ? lines[axes.indexOf(p)] : p));
      const rest = parts.filter((p) => p !== group && !isAxis(p) && bareName(p.name) !== "layout"),
        layout = parts.filter((p) => bareName(p.name) === "layout");
      return [...layout, { name: "group", raw: made }, ...(isRound(now.kind) ? [] : fits ? lines : [{ name: "axes", raw: own(axesXml(now, NEW, data)) }]), ...rest];
    });
  const out = edit(xml, (top) =>
    inside(top, "chart", (raw) =>
      edit(raw, (parts) => {
        const there = parts[find(parts, "title")]?.raw;
        if (there || differs(old.title, now.title)) parts = put(parts, "chart", "title", now.title ? titled(there, old.title, now.title, data.title, 14, false) : "");
        if (!!old.title !== !!now.title) parts = put(parts, "chart", "autoTitleDeleted", own(flag("autoTitleDeleted", !now.title)));
        parts = inside(parts, "plotArea", plot);
        if (old.legend === now.legend) return parts;
        if (!now.legend) return put(parts, "chart", "legend", "");
        const side = own(`<c:legendPos val="${now.legend}"/>`);
        // At another side its own place no longer fits.
        if (find(parts, "legend") >= 0) return inside(parts, "legend", (legend) => edit(legend, (inner) => put(put(inner, "legend", "layout", ""), "legend", "legendPos", side)));
        return put(parts, "chart", "legend", own(`<c:legend><c:legendPos val="${now.legend}"/><c:overlay val="0"/></c:legend>`));
      }),
    ),
  );
  return out;
}
