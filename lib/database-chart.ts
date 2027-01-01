import { z } from "zod";
import { cellText } from "./cell-text";
import { calculatedNumberText, formatFieldDate } from "./field-format";
import { cellLabel, numberField, type CellLabelContext } from "./cell-label";
import { validDateValue } from "./date-values";
import { LOCALE_TAG } from "./locale-tag";
import { MAX_FLOW_UNIT, cleanFlowUnit, flowGraph, type FlowGraph } from "./flow-diagram";
import type { Field, Row, User } from "./types";

// Further values next to the main one (e.g. costs beside revenue): each
// becomes a series. Not combined with seriesField. Also in a dashboard's
// chart tile (lib/dashboard-schema.ts, #1812).
export const chartMeasuresSchema = z
  .array(
    z.object({
      field: z.string().min(1).max(500),
      aggregate: z.enum(["sum", "average", "min", "max"]),
    }),
  )
  .max(4);
export const chartSchema = z.object({
  kind: z.enum(["bar", "horizontal", "line", "donut", "flow"]),
  xField: z.string().min(1).max(500).optional(),
  yField: z.string().min(1).max(500).optional(),
  aggregate: z.enum(["count", "sum", "average", "min", "max"]),
  dateBucket: z.enum(["day", "week", "month", "year"]),
  order: z.enum(["label_asc", "label_desc", "value_asc", "value_desc"]),
  includeEmpty: z.boolean(),
  showValues: z.boolean(),
  // Optional breakdown of every group into data series.
  seriesField: z.string().min(1).max(500).optional(),
  seriesMode: z.enum(["grouped", "stacked"]).optional(),
  measures: chartMeasuresSchema.optional(),
  showLegend: z.boolean().optional(),
  palette: z.enum(["default", "warm", "cool", "pastel", "mono"]).optional(),
  showGrid: z.boolean().optional(),
  // Axis titles and a fixed value range (empty = automatic).
  groupAxisLabel: z.string().max(80).optional(),
  valueAxisLabel: z.string().max(80).optional(),
  valueMin: z.number().finite().optional(),
  valueMax: z.number().finite().optional(),
  // Flow diagrams (#427): every record flows from its xField value to its
  // targetField value, by its amount (count or sum of yField).
  targetField: z.string().min(1).max(500).optional(),
  unit: z.string().max(MAX_FLOW_UNIT).optional(),
});
// The value range of a chart: configured bounds when valid, otherwise from
// the data including zero. Values outside are clipped to the plot.
// The step of an axis that counts whole things: 1, 2 or 5 times a power of
// ten, about four steps over `span`.
function roundStep(span: number) {
  const raw = span / 5,
    power = 10 ** Math.floor(Math.log10(raw));
  // Nothing to divide, or numbers at the end of what a number can hold.
  if (!(raw > 0) || !(power > 0) || span > 1e300) return 0;
  return roundTo([1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw * (1 - 1e-9))!);
}
// Without the noise of binary fractions (0.30000000000000004).
const roundTo = (n: number) => Number(n.toPrecision(12));
// A sum without the digits of binary fractions (764.8919999999999).
const csvNumber = (n: number | null | undefined) => (typeof n === "number" && !Number.isInteger(n) ? Number(n.toPrecision(15)) : (n ?? null));
function wholeStep(span: number) {
  const raw = span / 4;
  if (raw <= 1) return 1;
  const power = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 5, 10].map((m) => m * power).find((s) => s >= raw)!;
}
export function chartDomain(extents: number[], config: ChartConfig) {
  let max = Math.max(0, ...extents),
    min = Math.min(0, ...extents);
  // Counting records: whole steps, and the axis ends on one of them (#1609).
  // A limit the person set stays as it is.
  const whole = config.aggregate === "count" && !config.measures?.length && extents.every((v) => Number.isInteger(v));
  if (whole && config.valueMax === undefined && max > 0) {
    const step = wholeStep(max - Math.min(config.valueMin ?? 0, max));
    max = Math.ceil(max / step) * step;
  }
  // Sums and averages: round steps too (0, 500, 1,000 …), and the axis ends
  // on one of them where the person set no limit.
  const step = whole ? 0 : roundStep(Math.max(max, config.valueMax ?? max) - Math.min(min, config.valueMin ?? min));
  if (step) {
    if (config.valueMax === undefined) max = roundTo(Math.ceil(max / step - 1e-9) * step);
    if (config.valueMin === undefined) min = roundTo(Math.floor(min / step + 1e-9) * step);
  }
  const fixedMin = config.valueMin ?? min,
    fixedMax = config.valueMax ?? max;
  if (fixedMax > fixedMin) {
    min = fixedMin;
    max = fixedMax;
  }
  // Normalize first to avoid overflowing a domain containing large positive
  // and negative values.
  const magnitude = Math.max(Math.abs(min), Math.abs(max), 1);
  const lo = min / magnitude,
    hi = max / magnitude || (min === 0 ? 1 : 0),
    span = hi - lo;
  const from = min,
    to = max || (min === 0 ? 1 : 0);
  let ticks = [0, 0.25, 0.5, 0.75, 1].map((part) => (lo + span * part) * magnitude);
  if (whole) {
    const step = wholeStep(to - from),
      first = Math.ceil(from / step);
    const steps = Array.from({ length: Math.max(0, Math.floor(to / step) - first + 1) }, (_, i) => (first + i) * step);
    // A range without a whole number in it (0.2 to 0.8) keeps its quarters.
    if (steps.length) ticks = steps;
  } else {
    const every = roundStep(to - from),
      first = Math.ceil(from / every - 1e-9);
    const steps = every ? Array.from({ length: Math.max(0, Math.floor(to / every + 1e-9) - first + 1) }, (_, i) => roundTo((first + i) * every)) : [];
    if (steps.length > 1) ticks = steps;
  }
  return {
    lo,
    span,
    magnitude,
    // The labelled lines of the value axis, as values.
    ticks,
    scale: (v: number) => Math.max(0, Math.min(1, (v / magnitude - lo) / span)),
  };
}
export const chartPalettes = {
  default: [
    "#4f70d5",
    "#299287",
    "#b07826",
    "#8d62bb",
    "#c26373",
    "#51849b",
    "#8c853b",
    "#9c6d56",
  ],
  warm: [
    "#c2553a",
    "#d98a2b",
    "#b8862f",
    "#a34d6a",
    "#d1683f",
    "#8f5a3c",
    "#c47a5a",
    "#9b3d3d",
  ],
  cool: [
    "#2f6fb0",
    "#2a8f8f",
    "#4d5fbf",
    "#3b9c6d",
    "#5b7fa6",
    "#6a58b0",
    "#2d7f9e",
    "#4a8a57",
  ],
  pastel: [
    "#7d9be0",
    "#6cc0b3",
    "#e0b36f",
    "#b79ae0",
    "#e39aa6",
    "#8fc0d6",
    "#c4c27a",
    "#d1a88f",
  ],
  mono: [
    "#1f3b73",
    "#2e5596",
    "#4570b4",
    "#5f8acc",
    "#7ea3dc",
    "#9dbbe8",
    "#bcd2f1",
    "#d7e4f7",
  ],
} as const;
export const chartPaletteNames: Record<keyof typeof chartPalettes, string> = {
  default: "Standard",
  warm: "Warm",
  cool: "Kühl",
  pastel: "Pastell",
  mono: "Einfarbig (Blau)",
};
export type ChartConfig = z.infer<typeof chartSchema>;
export const chartKinds = {
  bar: "Säulen",
  horizontal: "Balken",
  line: "Linie",
  donut: "Donut",
  flow: "Sankey-Diagramm (Flüsse)",
};
export const chartAggregates = {
  count: "Anzahl Einträge",
  sum: "Summe",
  average: "Mittelwert",
  min: "Minimum",
  max: "Maximum",
};
export const chartGroupField = (f: Field) =>
  !["files", "checklist", "button"].includes(f.type);
export const chartNumberField = (f: Field) =>
  ["number", "formula", "rollup"].includes(f.type);
export const chartDateField = (f?: Field) =>
  !!f && ["date", "created_at", "updated_at"].includes(f.type);
export function defaultChart(fields: Field[]): ChartConfig {
  return {
    kind: "bar",
    xField: fields.find((f) => f.type === "select")?.id,
    aggregate: "count",
    dateBucket: "month",
    order: "label_asc",
    includeEmpty: true,
    showValues: true,
  };
}
export function chartConfigError(
  config: ChartConfig,
  fields: Field[],
): string | null {
  if (config.kind === "flow") return flowConfigError(config, fields);
  if (
    config.xField &&
    !fields.some((f) => f.id === config.xField && chartGroupField(f))
  )
    return "Die Gruppierungs-Eigenschaft fehlt oder ist ungeeignet. Bitte das Diagramm konfigurieren.";
  if (
    config.aggregate !== "count" &&
    !fields.some((f) => f.id === config.yField && chartNumberField(f))
  )
    return "Für diese Berechnung eine Zahl-, Formel- oder Rollup-Eigenschaft wählen.";
  if (
    config.seriesField &&
    (config.seriesField === config.xField ||
      !fields.some((f) => f.id === config.seriesField && chartGroupField(f)))
  )
    return "Die Eigenschaft für Datenreihen fehlt, ist ungeeignet oder entspricht der Gruppierung.";
  if (config.measures?.length) {
    if (config.seriesField)
      return "Weitere Werte und Datenreihen lassen sich nicht kombinieren.";
    if (config.measures.some((m) => !fields.some((f) => f.id === m.field && chartNumberField(f))))
      return "Weitere Werte brauchen Zahl-, Formel- oder Rollup-Eigenschaften.";
  }
  return null;
}
function flowConfigError(config: ChartConfig, fields: Field[]): string | null {
  const usable = (id: string | undefined) => !!id && fields.some((f) => f.id === id && chartGroupField(f));
  if (!usable(config.xField))
    return "Ein Sankey-Diagramm braucht eine Eigenschaft für die Quelle. Bitte das Diagramm konfigurieren.";
  if (!usable(config.targetField) || config.targetField === config.xField)
    return "Ein Sankey-Diagramm braucht eine Eigenschaft für das Ziel, die sich von der Quelle unterscheidet.";
  if (config.aggregate !== "count" && config.aggregate !== "sum")
    return "Sankey-Diagramme zählen Einträge oder summieren einen Betrag.";
  if (config.aggregate === "sum" && !fields.some((f) => f.id === config.yField && chartNumberField(f)))
    return "Für den Betrag eine Zahl-, Formel- oder Rollup-Eigenschaft wählen.";
  return null;
}
// The chart without the further values whose property is not there: hidden
// from this person or deleted (as a dashboard's tile, lib/dashboard.ts).
export function readableChart(config: ChartConfig, fields: Pick<Field, "id">[]): ChartConfig {
  if (!config.measures?.length) return config;
  const measures = config.measures.filter((m) => fields.some((f) => f.id === m.field));
  return measures.length === config.measures.length ? config : { ...config, measures: measures.length ? measures : undefined };
}
// The groups a chart draws, at most MAX_DRAWN. Of a time series the newest
// periods, in the order chosen; sorted by value and of other groups the first.
export const MAX_DRAWN = 100;
export const drawnPoints = <P>(points: P[], config: Pick<ChartConfig, "order">, timeline: boolean) =>
  timeline && config.order === "label_asc" ? points.slice(-MAX_DRAWN) : points.slice(0, MAX_DRAWN);
export type ChartPoint = {
  // What it is sorted by where the label reads otherwise.
  order?: string;
  key: string;
  label: string;
  value: number | null;
  rows: Row[];
  numericCount: number;
};

function dateKey(
  value: unknown,
  bucket: ChartConfig["dateBucket"],
): string | null {
  const raw = cellText(value).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const date = new Date(raw + "T00:00:00Z");
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== raw
  )
    return null;
  if (bucket === "year") return raw.slice(0, 4);
  if (bucket === "month") return raw.slice(0, 7);
  if (bucket === "week")
    date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
}
function numeric(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && !value.trim()) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
// The reader's language for the texts a chart writes itself ("Ohne Wert",
// "Summe von …", #1804); German where no reader is known.
export type ChartTexts = (de: string, en: string) => string;
const german: ChartTexts = (de) => de;
// How a chart writes a value: a sum, average … in the terms of the property
// it comes from (#1813: "2.254,40 €"), counts and anything else plainly.
// `whole` drops the decimals of a currency (an axis of whole steps).
export function chartNumberText(value: number | null, aggregate: ChartConfig["aggregate"], fieldId: string | undefined, fields: Field[], whole = false, tag: string = LOCALE_TAG) {
  if (value === null) return "–";
  const field = aggregate === "count" ? undefined : fields.find((f) => f.id === fieldId);
  return calculatedNumberText(value, field && whole ? { ...field, decimals: 0 } : field, tag, 4);
}
// A date group in the property's date format and the reader's language;
// `label` ("2024-01", "Woche ab …") is what the groups are sorted by and what
// the CSV holds.
export function chartDateLabel(key: string, label: string, field: Field | undefined, bucket: ChartConfig["dateBucket"], t: ChartTexts = german, tag: string = LOCALE_TAG) {
  // Numbers and results as their cells say them; the empty group and the
  // merged rest are no values.
  // What a rollup lists stands in the label as its own property shows it.
  if (field?.type === "rollup" && field.aggregate?.startsWith("show_")) return label;
  if (field && VALUED.has(field.type) && key !== "empty" && key !== OTHER_SERIES) {
    try {
      const value: unknown = JSON.parse(key);
      if (typeof value === "number" || validDateValue(value)) return cellLabel(field, value, { t, tag }) || label;
    } catch {}
    return label;
  }
  if (!chartDateField(field) || field?.format === "iso") return label;
  const [, year, month, day] = /^"(\d{4})-(\d{2})(?:-(\d{2}))?"$/.exec(key) || [];
  if (!month) return label;
  if (!day) return new Intl.DateTimeFormat(tag, { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${year}-${month}-01T00:00:00Z`));
  const text = formatFieldDate(`${year}-${month}-${day}`, field, "UTC", undefined, tag);
  return bucket === "week" ? t(`Woche ab ${text}`, `Week of ${text}`) : text;
}
const VALUED = new Set<Field["type"]>(["number", "formula", "rollup", "progress", "time", "last_contact", "next_step"]);
// What the names of a sprint or of a rollup's listed values come from.
export type ChartNames = Pick<CellLabelContext, "schemas" | "sprints" | "fields">;
// `order`: what a group is sorted by where its label reads otherwise.
type Group = { key: string; label: string; order?: string; rows: Row[] };
// Groups rows by a property; multi-value cells count once in each group.
function chartGroups(
  rows: Row[],
  field: Field | undefined,
  config: ChartConfig,
  includeEmpty: boolean,
  related: Record<string, Row[]>,
  members: Pick<User, "id" | "name">[],
  t: ChartTexts,
  names: ChartNames = {},
) {
  const groups = new Map<string, Group>();
  for (const row of rows) {
    const raw = field ? row.cells[field.id] : t("Alle Einträge", "All records");
    const values = Array.isArray(raw)
      ? raw.length
        ? [...new Set(raw)]
        : [null]
      : [raw];
    const added = new Set<string>();
    for (let value of values) {
      if (chartDateField(field)) value = dateKey(value, config.dateBucket);
      if (
        typeof value === "string" &&
        /^#(?:ACCESS|CYCLE|ERROR|REF|VALUE|DIV)/.test(value)
      )
        value = null;
      const empty = value == null || value === "";
      if (empty && !includeEmpty) continue;
      const key = empty ? "empty" : JSON.stringify(value);
      if (added.has(key)) continue;
      added.add(key);
      if (!groups.has(key)) {
        let label = empty ? t("Ohne Wert", "No value") : cellText(value);
        if (!empty && field?.type === "relation")
          label =
            cellText(
              related[field.relationPage || ""]?.find((r) => r.id === value)
                ?.cells.title,
            ) || t("Nicht verfügbar", "Not available");
        if (
          !empty &&
          field &&
          ["person", "created_by", "updated_by"].includes(field.type)
        )
          label =
            members.find((m) => m.id === value)?.name || t("Unbekannte Person", "Unknown person");
        // Formatted text plain, states and sprints by name, what a rollup lists
        // as its own property shows it.
        if (!empty && (field?.type === "text" || field?.type === "sla" || field?.type === "sprint" || (field?.type === "formula" && typeof value === "boolean") || (field?.type === "rollup" && Array.isArray(raw))))
          label = cellLabel(field, field.type === "rollup" ? [value] : value, { ...names, related, members, t }) || (field.type === "sprint" ? t("Nicht verfügbar", "Not available") : label);
        if (!empty && field?.type === "checkbox")
          label = value ? t("Abgehakt", "Checked") : t("Nicht abgehakt", "Not checked");
        if (!empty && chartDateField(field) && config.dateBucket === "week")
          label = t(`Woche ab ${label}`, `Week of ${label}`);
        const listed = !empty && field?.type === "rollup" && Array.isArray(raw) && (typeof value === "number" || validDateValue(value));
        groups.set(key, { key, label, ...(listed ? { order: String(value) } : {}), rows: [] });
      }
      groups.get(key)!.rows.push(row);
    }
  }
  return [...groups.values()];
}
function aggregateRows(rows: Row[], config: ChartConfig) {
  if (config.aggregate === "count")
    return { value: rows.length, numericCount: 0 };
  let sum = 0,
    min = Infinity,
    max = -Infinity,
    average = 0,
    numericCount = 0;
  for (const row of rows) {
    const n = numeric(row.cells[config.yField || ""]);
    if (n === null) continue;
    numericCount++;
    sum += n;
    average = average * ((numericCount - 1) / numericCount) + n / numericCount;
    min = Math.min(min, n);
    max = Math.max(max, n);
  }
  if (!numericCount) return { value: null, numericCount };
  const value =
    config.aggregate === "sum"
      ? sum
      : config.aggregate === "average"
        ? average
        : config.aggregate === "min"
          ? min
          : max;
  return { value: Number.isFinite(value) ? value : null, numericCount };
}
// Rows must already be computed and filtered with queryRows and its authorized related data.
export function chartPoints(
  rows: Row[],
  fields: Field[],
  config: ChartConfig,
  related: Record<string, Row[]> = {},
  members: Pick<User, "id" | "name">[] = [],
  t: ChartTexts = german,
  names: ChartNames = {},
): ChartPoint[] {
  if (chartConfigError(config, fields)) return [];
  const field = fields.find((f) => f.id === config.xField);
  const points: ChartPoint[] = chartGroups(
    rows,
    field,
    config,
    config.includeEmpty,
    related,
    members,
    t,
    { fields, ...names },
  ).map((g) => ({ ...g, ...aggregateRows(g.rows, config) }));
  const direction = config.order.endsWith("desc") ? -1 : 1;
  return points.sort((a, b) => {
    if (config.order.startsWith("value")) {
      if (a.value === null && b.value !== null) return 1;
      if (b.value === null && a.value !== null) return -1;
      if (a.value !== b.value)
        return ((a.value || 0) - (b.value || 0)) * direction;
    }
    return (
      (a.order ?? a.label).localeCompare(b.order ?? b.label, "de", { numeric: true }) *
        (config.order.startsWith("label") ? direction : 1) ||
      a.key.localeCompare(b.key)
    );
  });
}

export const MAX_SERIES = 12;
export const OTHER_SERIES = "other";
export type ChartSeries = { key: string; label: string };
export type SeriesValue = { value: number | null; rows: Row[] };
// Stacking only adds up for counts and sums.
export const canStack = (config: ChartConfig) =>
  !config.measures?.length && (config.aggregate === "count" || config.aggregate === "sum");
// Splits every group into series. The largest MAX_SERIES - 1 series stay
// separate, the remainder is merged into "Weitere".
// Name of one value: "Summe von Umsatz", "Anzahl Einträge".
export function measureLabel(aggregate: ChartConfig["aggregate"], fieldId: string | undefined, fields: Field[], t: ChartTexts = german) {
  const name = fields.find((f) => f.id === fieldId)?.name || "?";
  switch (aggregate) {
    case "count":
      return t("Anzahl Einträge", "Number of records");
    case "sum":
      return t(`Summe von ${name}`, `Sum of ${name}`);
    case "average":
      return t(`Mittelwert von ${name}`, `Average of ${name}`);
    case "min":
      return t(`Minimum von ${name}`, `Minimum of ${name}`);
    case "max":
      return t(`Maximum von ${name}`, `Maximum of ${name}`);
  }
}
// Main value plus the further values, each as a series.
function measureSeries(points: ChartPoint[], fields: Field[], config: ChartConfig, t: ChartTexts) {
  const measures = [
    { aggregate: config.aggregate, field: config.yField },
    ...(config.measures || []).map((m) => ({ aggregate: m.aggregate, field: m.field as string | undefined })),
  ];
  const series = measures.map((m, i) => ({ key: `m${i}`, label: measureLabel(m.aggregate, m.field, fields, t) }));
  const values = new Map<string, Map<string, SeriesValue>>();
  for (const point of points)
    values.set(
      point.key,
      new Map(
        measures.map((m, i) => [
          `m${i}`,
          { value: aggregateRows(point.rows, { ...config, aggregate: m.aggregate, yField: m.field }).value, rows: point.rows },
        ]),
      ),
    );
  return { series, values };
}
export function chartSeries(
  points: ChartPoint[],
  fields: Field[],
  config: ChartConfig,
  related: Record<string, Row[]> = {},
  members: Pick<User, "id" | "name">[] = [],
  t: ChartTexts = german,
  names: ChartNames = {},
) {
  if (config.measures?.length && !chartConfigError(config, fields))
    return measureSeries(points, fields, config, t);
  const field = fields.find((f) => f.id === config.seriesField);
  if (!field || chartConfigError(config, fields))
    return {
      series: [] as ChartSeries[],
      values: new Map<string, Map<string, SeriesValue>>(),
    };
  const all = [
    ...new Map(points.flatMap((p) => p.rows).map((r) => [r.id, r])).values(),
  ];
  let groups = chartGroups(all, field, config, true, related, members, t, { fields, ...names }).sort(
    (a, b) =>
      b.rows.length - a.rows.length ||
      a.label.localeCompare(b.label, "de", { numeric: true }),
  );
  if (groups.length > MAX_SERIES) {
    const rest = groups.slice(MAX_SERIES - 1);
    groups = [
      ...groups.slice(0, MAX_SERIES - 1),
      {
        key: OTHER_SERIES,
        label: t("Weitere", "Other"),
        rows: [
          ...new Map(
            rest.flatMap((g) => g.rows).map((r) => [r.id, r]),
          ).values(),
        ],
      },
    ];
  }
  groups.sort(
    (a, b) =>
      Number(a.key === OTHER_SERIES) - Number(b.key === OTHER_SERIES) ||
      a.label.localeCompare(b.label, "de", { numeric: true }) ||
      a.key.localeCompare(b.key),
  );
  const values = new Map<string, Map<string, SeriesValue>>();
  for (const point of points) {
    const inPoint = new Set(point.rows.map((r) => r.id));
    const row = new Map<string, SeriesValue>();
    for (const group of groups) {
      const rows = group.rows.filter((r) => inPoint.has(r.id));
      row.set(group.key, {
        value:
          rows.length || config.aggregate === "count"
            ? aggregateRows(rows, config).value
            : null,
        rows,
      });
    }
    values.set(point.key, row);
  }
  return {
    series: groups.map(({ key, label }) => ({ key, label })),
    values,
  };
}

// A flow diagram from records (#427): every record adds its amount (1 when
// counting, else its yField value) to the flow from its source value to its
// target value; multi-value cells give one flow per combination. Equal
// values in both properties are one node, so flows can be chained.
export type ChartFlow = { source: string; target: string; value: number; rows: Row[] };
export function chartFlows(
  rows: Row[],
  fields: Field[],
  config: ChartConfig,
  related: Record<string, Row[]> = {},
  members: Pick<User, "id" | "name">[] = [],
  t: ChartTexts = german,
  names: ChartNames = {},
  tag: string = LOCALE_TAG,
): { flows: ChartFlow[]; graph: FlowGraph & { dropped: number } } {
  const empty = { flows: [], graph: flowGraph([]) };
  if (config.kind !== "flow" || chartConfigError(config, fields)) return empty;
  const labels = (fieldId: string | undefined) => {
    const byRow = new Map<string, string[]>();
    const field = fields.find((f) => f.id === fieldId);
    for (const group of chartGroups(rows, field, config, config.includeEmpty, related, members, t, { fields, ...names })) {
      const label = chartDateLabel(group.key, group.label, field && numberField(field, { fields, ...names }), config.dateBucket, t, tag);
      for (const row of group.rows) byRow.set(row.id, [...(byRow.get(row.id) || []), label]);
    }
    return byRow;
  };
  const sources = labels(config.xField),
    targets = labels(config.targetField);
  const pairs = new Map<string, ChartFlow>();
  for (const row of rows) {
    const amount = config.aggregate === "count" ? 1 : numeric(row.cells[config.yField || ""]);
    if (amount === null) continue;
    for (const source of sources.get(row.id) || [])
      for (const target of targets.get(row.id) || []) {
        const key = JSON.stringify([source, target]);
        if (!pairs.has(key)) pairs.set(key, { source, target, value: 0, rows: [] });
        const pair = pairs.get(key)!;
        pair.value += amount;
        pair.rows.push(row);
      }
  }
  const flows = [...pairs.values()];
  return { flows, graph: flowGraph(flows) };
}
export const chartFlowUnit = (config: ChartConfig) => cleanFlowUnit(config.unit);

// "Auswertung als CSV": one row per group (or flow) with its series, its
// value and how many records it counts. The rows are the chart's own – on a
// dashboard tile only the records and properties the person may read
// (lib/dashboard.ts), as with "CSV (aktuelle Ansicht)" of the view (#850).
export function chartCsvRows(
  points: ChartPoint[],
  series: ChartSeries[],
  values: Map<string, Map<string, SeriesValue>>,
  { withSeries, measured }: { withSeries: boolean; measured: boolean },
  t: (de: string, en: string) => string,
): Record<string, unknown>[] {
  return points.map((p) => ({
    [t("Gruppe", "Group")]: p.label,
    ...(withSeries ? Object.fromEntries(series.map((x) => [x.label, csvNumber(values.get(p.key)?.get(x.key)?.value)])) : {}),
    // With further values the main value is already a column.
    ...(measured ? {} : { [withSeries ? t("Gesamt", "Total") : t("Wert", "Value")]: csvNumber(p.value) }),
    [t("Einträge", "Records")]: p.rows.length,
  }));
}
