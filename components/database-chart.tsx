"use client";
import { counted } from "@/lib/counted";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { ChartMeasures } from "./chart-measures";
import { useT } from "./i18n";
import { Select } from "./select";
import { useReportDirty } from "./settings-draft";
import { DialogFooter, SettingsBlock, SettingsGroup, SettingsRow, SettingsToggle } from "./settings-dialog";
import { useEffect, useId, useMemo, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { nextGridIndex } from "@/lib/menu-keys";
import Papa from "papaparse";
import { DownloadSimple, SlidersHorizontal } from "@phosphor-icons/react";
import {
  chartAggregates,
  chartConfigError,
  chartDateLabel,
  chartNumberText,
  chartDateField,
  chartGroupField,
  chartDomain,
  chartFlowUnit,
  chartFlows,
  chartKinds,
  chartNumberField,
  chartPaletteNames,
  chartPalettes,
  chartPoints,
  MAX_DRAWN,
  drawnPoints,
  readableChart,
  chartSeries,
  chartCsvRows,
  canStack,
  defaultChart,
  type ChartConfig,
  type ChartPoint,
  type ChartSeries,
  type SeriesValue,
} from "@/lib/database-chart";
import { numberFields } from "@/lib/cell-label";
import { cellText } from "@/lib/cell-text";
import { recordTitleText } from "@/lib/record-title-text";
import { barLayout, chartTextWidth, fitChartText, fittedWidth, labelEvery, widestText } from "@/lib/chart-text";
import { flowSvg } from "@/lib/flow-diagram";
import type { Field, Row, User, View } from "@/lib/types";
import { inkOn } from "@/lib/workspace-theme";
import { Modal, download } from "./ui";
const paletteOf = (config: ChartConfig) =>
  chartPalettes[config.palette || "default"];
type NumberText = (n: number | null) => string;
const plainNumber: NumberText = (n) =>
  n === null
    ? "–"
    : new Intl.NumberFormat(LOCALE_TAG, { maximumFractionDigits: 4 }).format(n);
const short = (s: string, max = 22) =>
  s.length > max ? s.slice(0, max - 2) + "…" : s;
// The graphics' widths (#346, #1813): 85 px a group and at least a fixed
// width where there is room, otherwise the box's width.
const COLUMN_MIN = 650;
const columnWidth = (room: number | undefined, groups: number, step: number, least: number, left: number) =>
  fittedWidth(room, Math.max(COLUMN_MIN, groups * step + 110), groups, least, left + EDGE);
// Free space right of the plot.
const EDGE = 12;
// Values are written into the graphic only where all of them have space: a
// few among many would lie on the line and on the neighbours.
const valueRoom = (points: ChartPoint[], format: NumberText) => widestText(points.map((p) => format(p.value))) + 6;
// Labels at 30°: this much space from one to the next.
const LABEL_STEP = 28;
// How the groups' labels stand: level where they fit (dates leave some out),
// otherwise slanted.
function groupLabels(texts: string[], slot: number, dates: boolean, bucket: ChartConfig["dateBucket"]) {
  const widest = widestText(texts.map((x) => short(x)));
  const level = dates || widest + 10 <= slot;
  const every = labelEvery(slot, level ? widest + 14 : LABEL_STEP);
  // Months in steps people count in: quarters, half years, years.
  return { level, every: level && dates && bucket === "month" ? ([1, 2, 3, 6, 12, 24, 60].find((n) => n >= every) ?? every) : every };
}
// One group's label below the plot.
function GroupLabel({ text, x, width, level }: { text: string; x: number; width: number; level: boolean }) {
  if (!level)
    return (
      <text transform={`translate(${x + 4},282) rotate(-30)`} textAnchor="end">
        {slanted(text, x - 4)}
      </text>
    );
  const half = chartTextWidth(short(text)) / 2;
  return half <= width - x + EDGE ? (
    <text x={Math.max(half, Math.min(x, width - half))} y="285" textAnchor="middle">
      {short(text)}
    </text>
  ) : null;
}
// Labels left out for want of space: those between, and one at the left
// edge that would be cut to a few letters.
const labelShown = (i: number, every: number, text: string, room: number) =>
  i % every === 0 && (every === 1 || room / 0.87 >= Math.min(60, chartTextWidth(short(text))));
// The dots of a line: smaller where they are close together.
const dotSize = (slot: number, most: number) => Math.max(1, Math.min(most, slot * 0.18));
// Left of a value axis: its numbers and, before them, the axis title.
const axisRoom = (ticks: string[], title?: string) => Math.max(36, widestText(ticks.map((tick) => short(tick))) + 12 + (title ? 24 : 0));
// Labels below the columns run up to their column (30°): as long as there is
// room left of it, and high enough.
const slanted = (text: string, room: number) => fitChartText(short(text), Math.min(room / 0.87, 135));
// Optional axis titles; the value axis is vertical except in bar charts.
function AxisTitles({
  config,
  height,
  horizontal,
  plotTop,
  plotBottom,
  plotLeft,
  plotRight,
}: {
  config: ChartConfig;
  height: number;
  horizontal: boolean;
  plotTop: number;
  plotBottom: number;
  plotLeft: number;
  plotRight: number;
}) {
  const across = horizontal ? config.valueAxisLabel : config.groupAxisLabel,
    up = horizontal ? config.groupAxisLabel : config.valueAxisLabel;
  return (
    <>
      {across && (
        <text
          className="chart-axis-title"
          x={(plotLeft + plotRight) / 2}
          y={height - 6}
          textAnchor="middle"
        >
          {across}
        </text>
      )}
      {up && (
        <text
          className="chart-axis-title"
          transform={`translate(14,${(plotTop + plotBottom) / 2}) rotate(-90)`}
          textAnchor="middle"
        >
          {up}
        </text>
      )}
    </>
  );
}
// The values of a chart: one stop for Tab, the arrow keys, Home and End move
// from there. `keys` are the drawn ones in their order.
function usePointStop(keys: string[]) {
  const [at, setAt] = useState<string | null>(null);
  const stop = at !== null && keys.includes(at) ? at : keys[0];
  return (key: string) => ({
    tabIndex: key === stop ? 0 : -1,
    onFocus: () => setAt(key),
    move: (e: ReactKeyboardEvent<SVGElement>) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const points = [...(e.currentTarget.ownerSVGElement?.querySelectorAll<SVGElement>(".chart-point") ?? [])];
      const next = nextGridIndex(e.key, points.indexOf(e.currentTarget), points.length, 1);
      if (next === null) return;
      e.preventDefault();
      points[next].focus();
    },
  });
}
// Also used outside databases (time reports) with `describe` for the labels.
export function ChartGraphic({
  points,
  config,
  onSelect,
  describe,
  room,
  format = plainNumber,
  axisFormat = format,
  timeline = false,
}: {
  points: ChartPoint[];
  config: ChartConfig;
  onSelect: (key: string) => void;
  describe?: (p: ChartPoint) => string;
  // The width of the box the chart is shown in, once measured.
  room?: number;
  // How values are written, and the whole or broken steps of the axis.
  format?: NumberText;
  axisFormat?: (n: number, whole: boolean) => string;
  // The groups are dates: one colour, and labels that leave some out.
  timeline?: boolean;
}) {
  const t = useT();
  const colors = paletteOf(config);
  const available = drawnPoints(points, config, timeline),
    values = available.map((p) => p.value ?? 0);
  const { magnitude, ticks, scale } = chartDomain(values, config);
  const wholeSteps = ticks.every(Number.isInteger),
    axis = (tick: number) => axisFormat(tick, wholeSteps);
  const label = (p: ChartPoint) =>
    describe?.(p) ??
    `${p.label}: ${format(p.value)} · ${p.rows.length === 1 ? t("1 Eintrag", "1 record") : t(`${p.rows.length} Einträge`, `${p.rows.length} records`)}`;
  // A donut leaves out what has no part in it.
  const point = usePointStop(available.filter((p) => config.kind !== "donut" || p.value).map((p) => p.key));
  const interaction = (p: ChartPoint) => {
    const { move, ...stop } = point(p.key);
    return {
      role: "button",
      ...stop,
      "aria-label": label(p),
      onClick: () => onSelect(p.key),
      onKeyDown: (e: ReactKeyboardEvent<SVGElement>) => {
        if (e.key !== "Enter" && e.key !== " ") return move(e);
        e.preventDefault();
        onSelect(p.key);
      },
      className: "chart-point",
    };
  };
  if (!available.length)
    return (
      <p className="muted">
        {t("Keine Daten für diese Auswertung. Passe Filter, Suche oder Gruppierung an.", "No data for this chart. Adjust filters, search or grouping.")}
      </p>
    );
  if (config.kind === "donut") {
    if (available.some((p) => p.value !== null && p.value < 0))
      return (
        <p role="status">
          {t("Ein Donut kann negative Werte nicht darstellen. Wähle Balken oder Linie. Alle Ergebnisse stehen in der Wertetabelle.", "A donut cannot show negative values. Choose bars or a line. All results are in the value table.")}
        </p>
      );
    const total = available.reduce(
      (sum, p) => sum + (p.value ?? 0) / magnitude,
      0,
    );
    if (!total)
      return (
        <p role="status">
          {t("Für einen Donut werden positive Werte benötigt. Alle Ergebnisse stehen in der Wertetabelle.", "A donut needs positive values. All results are in the value table.")}
        </p>
      );
    let offset = 0;
    return (
      <svg
        viewBox="0 0 440 330"
        width="440"
        height="330"
        className="chart-donut"
        aria-label={t("Donutdiagramm", "Donut chart")}
      >
        {available.map((p, i) => {
          const part = (p.value ?? 0) / magnitude / total;
          const start = offset;
          offset += part;
          if (!part) return null;
          const a = start * Math.PI * 2 - Math.PI / 2,
            b = offset * Math.PI * 2 - Math.PI / 2;
          const x = (r: number, t: number) => 220 + r * Math.cos(t),
            y = (r: number, t: number) => 165 + r * Math.sin(t);
          return (
            <g key={p.key} {...interaction(p)}>
              <title>{label(p)}</title>
              {part === 1 ? (
                <circle
                  cx="220"
                  cy="165"
                  r="104"
                  fill="none"
                  stroke={colors[i % colors.length]}
                  strokeWidth="52"
                />
              ) : (
                <path
                  fill={colors[i % colors.length]}
                  d={`M ${x(130, a)} ${y(130, a)} A 130 130 0 ${part > 0.5 ? 1 : 0} 1 ${x(130, b)} ${y(130, b)} L ${x(78, b)} ${y(78, b)} A 78 78 0 ${part > 0.5 ? 1 : 0} 0 ${x(78, a)} ${y(78, a)} Z`}
                />
              )}
              {config.showValues && part >= 0.08 && (
                <text
                  x={x(104, (a + b) / 2)}
                  y={y(104, (a + b) / 2) + 4}
                  textAnchor="middle"
                  className="chart-segment-label"
                  style={{ fill: inkOn(colors[i % colors.length]) }}
                >
                  {short(format(p.value))}
                </text>
              )}
            </g>
          );
        })}
        <text x="220" y="161" textAnchor="middle" className="chart-center">
          {available.length}
        </text>
        <text x="220" y="185" textAnchor="middle">
          {t("Gruppen", "Groups")}
        </text>
      </svg>
    );
  }
  if (config.kind === "horizontal") {
    const written = (below: boolean) => (config.showValues ? available.filter((p) => (p.value ?? 0) < 0 === below).map((p) => format(p.value)) : []);
    const { width, left, extent, label: labelMax, names, written: showValues } = barLayout(room, available.map((p) => short(p.label)), written(false), !!config.groupAxisLabel, written(true)),
      height = Math.max(150, available.length * 42 + 50);
    const x = (v: number) => left + scale(v) * extent,
      zero = x(0);
    return (
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        aria-label={t("Balkendiagramm", "Bar chart")}
      >
        <AxisTitles
          config={config}
          height={height}
          horizontal
          plotTop={10}
          plotBottom={height - 35}
          plotLeft={left}
          plotRight={left + extent}
        />
        <line
          x1={zero}
          x2={zero}
          y1="10"
          y2={height - 35}
          className="chart-axis"
        />
        {available.map((p, i) => (
          <g key={p.key} {...interaction(p)}>
            <title>{label(p)}</title>
            <rect
              x="0"
              y={i * 42 + 10}
              width={width}
              height="40"
              fill="transparent"
            />
            <text x={names} y={i * 42 + 34} textAnchor="end">
              {fitChartText(short(p.label), labelMax)}
            </text>
            <rect
              x={Math.min(zero, x(p.value ?? 0))}
              y={i * 42 + 15}
              width={Math.max(1, Math.abs(x(p.value ?? 0) - zero))}
              height="27"
              rx="3"
              fill={colors[timeline ? 0 : i % colors.length]}
            />
            {config.showValues && showValues && (
              <text
                x={x(p.value ?? 0) + ((p.value ?? 0) < 0 ? -5 : 5)}
                y={i * 42 + 34}
                textAnchor={(p.value ?? 0) < 0 ? "end" : "start"}
              >
                {format(p.value)}
              </text>
            )}
          </g>
        ))}
      </svg>
    );
  }
  const left = axisRoom(ticks.map(axis), config.valueAxisLabel),
    valueWidth = config.showValues ? valueRoom(available, format) : 0,
    width = columnWidth(room, available.length, Math.max(85, valueWidth), config.kind === "line" ? 0 : 4, left),
    plot = 235,
    bottom = 265;
  const y = (v: number) => bottom - scale(v) * plot,
    step = (width - left - EDGE) / available.length;
  const x = (i: number) => left + step * (i + 0.5),
    zero = y(0);
  const labels = groupLabels(available.map((p) => p.label), step, timeline, config.dateBucket),
    height = labels.level ? (config.groupAxisLabel ? 320 : 298) : 365,
    showValues = config.showValues && valueWidth <= step;
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-label={config.kind === "line" ? t("Liniendiagramm", "Line chart") : t("Säulendiagramm", "Column chart")}
    >
      <AxisTitles
        config={config}
        height={height}
        horizontal={false}
        plotTop={bottom - plot}
        plotBottom={bottom}
        plotLeft={left}
        plotRight={width - EDGE + 4}
      />
      {ticks.map((tick) => (
        <g key={tick}>
          <line
            x1={left}
            x2={width - EDGE + 4}
            y1={y(tick)}
            y2={y(tick)}
            className="chart-grid"
          />
          <text x={left - 8} y={y(tick) + 4} textAnchor="end">
            {short(axis(tick))}
          </text>
        </g>
      ))}
      <line
        x1={left}
        x2={width - EDGE + 4}
        y1={zero}
        y2={zero}
        className="chart-axis"
      />
      {config.kind === "line" && available.length > 1 && available.every((p) => p.value !== null) && (
        <path
          d={`M ${x(0)} ${zero} ${available.map((p, i) => `L ${x(i)} ${y(p.value!)}`).join(" ")} L ${x(available.length - 1)} ${zero} Z`}
          fill={colors[0]}
          fillOpacity="0.1"
        />
      )}
      {config.kind === "line" &&
        available.map((p, i) =>
          i > 0 && p.value !== null && available[i - 1].value !== null ? (
            <line
              key={p.key}
              x1={x(i - 1)}
              x2={x(i)}
              y1={y(available[i - 1].value!)}
              y2={y(p.value)}
              stroke={colors[0]}
              strokeWidth="2"
              strokeLinecap="round"
            />
          ) : null,
        )}
      {available.map((p, i) => (
        <g key={p.key} {...interaction(p)}>
          <title>{label(p)}</title>
          <rect
            x={left + step * i}
            y="0"
            width={step}
            height={height}
            fill="transparent"
          />
          {p.value !== null &&
            (config.kind === "line" ? (
              <circle cx={x(i)} cy={y(p.value)} r={dotSize(step, 4)} fill={colors[0]} />
            ) : (
              <rect
                x={x(i) - Math.min(44, step * 0.6) / 2}
                y={Math.min(zero, y(p.value))}
                width={Math.min(44, step * 0.6)}
                height={Math.max(1, Math.abs(y(p.value) - zero))}
                rx={Math.min(3, step * 0.15)}
                fill={colors[timeline ? 0 : i % colors.length]}
              />
            ))}
          {showValues && (
            <text
              x={x(i)}
              y={y(p.value ?? 0) + ((p.value ?? 0) < 0 ? 17 : -10)}
              textAnchor="middle"
            >
              {format(p.value)}
            </text>
          )}
          {(labels.level ? i % labels.every === 0 : labelShown(i, labels.every, p.label, x(i) - 4)) && (
            <GroupLabel text={p.label} x={x(i)} width={width} level={labels.level} />
          )}
        </g>
      ))}
    </svg>
  );
}
const SEP = "\u001f";
function SeriesGraphic({
  points,
  series,
  values,
  config,
  onSelect,
  room,
  format,
  formatOf,
  axisFormat,
  timeline,
}: {
  points: ChartPoint[];
  series: ChartSeries[];
  values: Map<string, Map<string, SeriesValue>>;
  config: ChartConfig;
  onSelect: (key: string) => void;
  room?: number;
  format: NumberText;
  // Further values keep the format of their own property.
  formatOf: (series: string) => NumberText;
  axisFormat: (n: number, whole: boolean) => string;
  timeline: boolean;
}) {
  const t = useT();
  const colors = paletteOf(config);
  const available = drawnPoints(points, config, timeline);
  const stacked =
    config.kind !== "line" &&
    config.seriesMode === "stacked" &&
    canStack(config);
  const cell = (p: ChartPoint, s: ChartSeries) =>
    values.get(p.key)?.get(s.key) || { value: null, rows: [] };
  // Stacks grow separately above and below zero.
  const extents = available.flatMap((p) => {
    if (!stacked) return series.map((s) => cell(p, s).value ?? 0);
    let pos = 0,
      neg = 0;
    for (const s of series) {
      const v = cell(p, s).value ?? 0;
      if (v >= 0) pos += v;
      else neg += v;
    }
    return [pos, neg];
  });
  const { ticks, scale } = chartDomain(extents, config);
  const wholeSteps = ticks.every(Number.isInteger),
    axis = (tick: number) => axisFormat(tick, wholeSteps);
  const label = (p: ChartPoint, s: ChartSeries) => {
    const n = cell(p, s).rows.length;
    return `${p.label} · ${s.label}: ${formatOf(s.key)(cell(p, s).value)} · ${n === 1 ? t("1 Eintrag", "1 record") : t(`${n} Einträge`, `${n} records`)}`;
  };
  const point = usePointStop(available.flatMap((p) => series.filter((s) => cell(p, s).value !== null).map((s) => p.key + SEP + s.key)));
  const interaction = (p: ChartPoint, s: ChartSeries) => {
    const key = p.key + SEP + s.key;
    const { move, ...stop } = point(key);
    return {
      role: "button",
      ...stop,
      "aria-label": label(p, s),
      onClick: () => onSelect(key),
      onKeyDown: (e: ReactKeyboardEvent<SVGElement>) => {
        if (e.key !== "Enter" && e.key !== " ") return move(e);
        e.preventDefault();
        onSelect(key);
      },
      className: "chart-point",
    };
  };
  const color = (i: number) => colors[i % colors.length];
  if (!available.length)
    return (
      <p className="muted">
        {t("Keine Daten für diese Auswertung. Passe Filter, Suche oder Gruppierung an.", "No data for this chart. Adjust filters, search or grouping.")}
      </p>
    );
  // Segments of one group: offsets for stacks, slots for grouped bars.
  const segments = (p: ChartPoint) => {
    let pos = 0,
      neg = 0;
    return series.map((s, i) => {
      const v = cell(p, s).value;
      if (!stacked) return { s, i, v, from: 0, to: v ?? 0 };
      const base = (v ?? 0) >= 0 ? pos : neg;
      if ((v ?? 0) >= 0) pos += v ?? 0;
      else neg += v ?? 0;
      return { s, i, v, from: base, to: base + (v ?? 0) };
    });
  };
  if (config.kind === "horizontal") {
    const band = stacked ? 42 : Math.max(42, series.length * 14 + 14);
    const { width, left, extent, label: labelMax } = barLayout(room, available.map((p) => short(p.label)), [], !!config.groupAxisLabel),
      height = Math.max(150, available.length * band + 50);
    const x = (v: number) => left + scale(v) * extent,
      zero = x(0);
    return (
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        aria-label={t("Balkendiagramm mit Datenreihen", "Bar chart with series")}
      >
        <AxisTitles
          config={config}
          height={height}
          horizontal
          plotTop={10}
          plotBottom={height - 35}
          plotLeft={left}
          plotRight={left + extent}
        />
        <line
          x1={zero}
          x2={zero}
          y1="10"
          y2={height - 35}
          className="chart-axis"
        />
        {available.map((p, row) => {
          const top = row * band + 10,
            inner = band - 12,
            thickness = stacked ? inner : inner / series.length;
          return (
            <g key={p.key}>
              <text x={left - 10} y={top + band / 2 + 4} textAnchor="end">
                {fitChartText(short(p.label), labelMax)}
              </text>
              {segments(p).map(({ s, i, v, from, to }) =>
                v === null ? null : (
                  <g key={s.key} {...interaction(p, s)}>
                    <title>{label(p, s)}</title>
                    <rect
                      x={Math.min(x(from), x(to))}
                      y={top + 4 + (stacked ? 0 : i * thickness)}
                      width={Math.max(1, Math.abs(x(to) - x(from)))}
                      height={Math.max(2, thickness - (stacked ? 0 : 2))}
                      rx="2"
                      fill={color(i)}
                    />
                  </g>
                ),
              )}
            </g>
          );
        })}
      </svg>
    );
  }
  const step =
    stacked || config.kind === "line"
      ? 85
      : Math.max(85, series.length * 18 + 20);
  const left = axisRoom(ticks.map(axis), config.valueAxisLabel),
    valueWidth = config.showValues && stacked ? valueRoom(available, format) : 0,
    width = columnWidth(room, available.length, Math.max(step, valueWidth), config.kind === "line" ? 0 : stacked ? 4 : series.length * 3 + 2, left),
    plot = 235,
    bottom = 265;
  const y = (v: number) => bottom - scale(v) * plot,
    slot = (width - left - EDGE) / available.length;
  const svgWidth = width;
  const x = (i: number) => left + slot * (i + 0.5),
    zero = y(0);
  const labels = groupLabels(available.map((p) => p.label), slot, timeline, config.dateBucket),
    height = labels.level ? (config.groupAxisLabel ? 320 : 298) : 365,
    showValues = config.showValues && stacked && valueWidth <= slot;
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-label={
        config.kind === "line"
          ? t("Liniendiagramm mit Datenreihen", "Line chart with series")
          : t("Säulendiagramm mit Datenreihen", "Column chart with series")
      }
    >
      <AxisTitles
        config={config}
        height={height}
        horizontal={false}
        plotTop={bottom - plot}
        plotBottom={bottom}
        plotLeft={left}
        plotRight={width - EDGE + 4}
      />
      {ticks.map((tick) => (
        <g key={tick}>
          <line
            x1={left}
            x2={width - EDGE + 4}
            y1={y(tick)}
            y2={y(tick)}
            className="chart-grid"
          />
          <text x={left - 8} y={y(tick) + 4} textAnchor="end">
            {short(axis(tick))}
          </text>
        </g>
      ))}
      <line
        x1={left}
        x2={width - EDGE + 4}
        y1={zero}
        y2={zero}
        className="chart-axis"
      />
      {config.kind === "line" &&
        series.map((s, si) => (
          <polyline
            key={s.key}
            fill="none"
            stroke={color(si)}
            strokeWidth="2"
            strokeLinejoin="round"
            points={available
              .map((p, i) =>
                cell(p, s).value === null
                  ? null
                  : `${x(i)},${y(cell(p, s).value!)}`,
              )
              .filter(Boolean)
              .join(" ")}
          />
        ))}
      {available.map((p, i) => {
        const width = Math.min(
          stacked ? 44 : 16,
          (slot * 0.8) / (stacked ? 1 : series.length),
        );
        const start =
          x(i) - (stacked ? width / 2 : (width * series.length) / 2);
        return (
          <g key={p.key}>
            {segments(p).map(({ s, i: si, v, from, to }) =>
              v === null ? null : config.kind === "line" ? (
                <g key={s.key} {...interaction(p, s)}>
                  <title>{label(p, s)}</title>
                  <circle cx={x(i)} cy={y(v)} r={dotSize(slot, 4)} fill={color(si)} />
                  {/* Small dots stay easy to hit. */}
                  <circle cx={x(i)} cy={y(v)} r="6" fill="transparent" />
                </g>
              ) : (
                <g key={s.key} {...interaction(p, s)}>
                  <title>{label(p, s)}</title>
                  <rect
                    x={stacked ? start : start + si * width}
                    y={Math.min(y(from), y(to))}
                    width={Math.max(2, width - (stacked ? 0 : Math.min(2, width / 4)))}
                    height={Math.max(1, Math.abs(y(to) - y(from)))}
                    rx="2"
                    fill={color(si)}
                  />
                </g>
              ),
            )}
            {showValues && (
              <text x={x(i)} y={y(p.value ?? 0) - 8} textAnchor="middle">
                {format(p.value)}
              </text>
            )}
            {(labels.level ? i % labels.every === 0 : labelShown(i, labels.every, p.label, x(i) - 4)) && (
              <GroupLabel text={p.label} x={x(i)} width={svgWidth} level={labels.level} />
            )}
          </g>
        );
      })}
    </svg>
  );
}
function ChartSettings({
  initial,
  fields,
  version,
  editable,
  onSave,
  onDirty,
  onClose,
}: {
  initial: ChartConfig;
  fields: Field[];
  version: number;
  editable: boolean;
  onSave: (c: ChartConfig, version: number) => Promise<unknown>;
  onDirty: (dirty: boolean) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [draft, setDraft] = useState(initial),
    [baseVersion, setBaseVersion] = useState(version),
    [dirty, setDirty] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const remote = JSON.stringify(initial);
  useEffect(() => {
    if (!dirty) {
      setDraft(JSON.parse(remote));
      setBaseVersion(version);
    }
  }, [remote, version, dirty]);
  useReportDirty(dirty && !busy, onDirty);
  const stale = dirty && version !== baseVersion;
  const patch = (p: Partial<ChartConfig>) => {
    setDraft((d) => ({ ...d, ...p }));
    setDirty(true);
    setError("");
  };
  const invalid = chartConfigError(readableChart(draft, fields), fields);
  const flow = draft.kind === "flow";
  const id = useId();
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (invalid || stale || !editable || busy) return;
        setBusy(true);
        try {
          if (await onSave(draft, baseVersion)) onClose();
          else
            setError(
              t("Das Diagramm konnte nicht gespeichert werden. Bitte erneut versuchen.", "The chart could not be saved. Please try again."),
            );
        } catch {
          setError(t("Speichern fehlgeschlagen. Versuche es noch einmal.", "Saving failed. Try again."));
        } finally {
          setBusy(false);
        }
      }}
    >
      <fieldset className="schema-settings sd-fieldset chart-settings" disabled={busy || !editable}>
        <SettingsGroup title={t("Daten", "Data")}>
          <SettingsRow label={t("Diagrammtyp", "Chart type")} htmlFor={`${id}-kind`}>
            <Select
              id={`${id}-kind`}
              value={draft.kind}
              onChange={(e) =>
                patch({ kind: e.target.value as ChartConfig["kind"] })
              }
            >
              {Object.entries(chartKinds).map(([value, title]) => (
                <option key={value} value={value}>
                  {t(title)}
                </option>
              ))}
            </Select>
          </SettingsRow>
          <SettingsRow label={flow ? t("Quelle", "Source") : t("Gruppierung", "Grouping")} htmlFor={`${id}-x`}>
            <Select
              id={`${id}-x`}
              value={draft.xField || ""}
              onChange={(e) => patch({ xField: e.target.value || undefined })}
            >
              <option value="">{flow ? t("Eigenschaft wählen", "Choose property") : t("Alle Einträge", "All records")}</option>
              {fields.filter(chartGroupField).map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </Select>
          </SettingsRow>
          {flow && (
            <SettingsRow label={t("Ziel", "Target||destination")} htmlFor={`${id}-target`}>
              <Select
                id={`${id}-target`}
                value={draft.targetField || ""}
                onChange={(e) => patch({ targetField: e.target.value || undefined })}
              >
                <option value="">{t("Eigenschaft wählen", "Choose property")}</option>
                {fields
                  .filter((f) => chartGroupField(f) && f.id !== draft.xField)
                  .map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
              </Select>
            </SettingsRow>
          )}
          {chartDateField(fields.find((f) => f.id === draft.xField)) && (
            <SettingsRow label={t("Datumsintervall", "Date interval")} htmlFor={`${id}-bucket`}>
              <Select
                id={`${id}-bucket`}
                value={draft.dateBucket}
                onChange={(e) =>
                  patch({
                    dateBucket: e.target.value as ChartConfig["dateBucket"],
                  })
                }
              >
                <option value="day">{t("Tag", "Day")}</option>
                <option value="week">{t("Woche (Montag–Sonntag)", "Week (Monday–Sunday)")}</option>
                <option value="month">{t("Monat", "Month")}</option>
                <option value="year">{t("Jahr", "Year")}</option>
              </Select>
            </SettingsRow>
          )}
          <SettingsRow label={t("Berechnung", "Calculation")} htmlFor={`${id}-aggregate`}>
            <Select
              id={`${id}-aggregate`}
              value={draft.aggregate}
              onChange={(e) =>
                patch({
                  aggregate: e.target.value as ChartConfig["aggregate"],
                  yField: draft.yField || fields.find(chartNumberField)?.id,
                })
              }
            >
              {Object.entries(chartAggregates)
                .filter(([value]) => !flow || value === "count" || value === "sum")
                .map(([value, title]) => (
                  <option key={value} value={value}>
                    {t(title)}
                  </option>
                ))}
            </Select>
          </SettingsRow>
          {draft.aggregate !== "count" && (
            <SettingsRow label={t("Messwert", "Measure")} htmlFor={`${id}-measure`}>
              <Select
                id={`${id}-measure`}
                value={draft.yField || ""}
                onChange={(e) => patch({ yField: e.target.value || undefined })}
              >
                <option value="">{t("Eigenschaft wählen", "Choose property")}</option>
                {fields.filter(chartNumberField).map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </Select>
            </SettingsRow>
          )}
          {flow && (
            <SettingsRow label={t("Einheit (optional)", "Unit (optional)")}>
              <input
                className="chart-settings-short"
                aria-label={t("Einheit", "Unit")}
                maxLength={16}
                placeholder={t("z. B. €", "e.g. €")}
                value={draft.unit || ""}
                onChange={(e) => patch({ unit: e.target.value || undefined })}
              />
            </SettingsRow>
          )}
          {!flow && (
            <SettingsRow label={t("Datenreihen", "Series")}>
              <Select
                aria-label={t("Datenreihen", "Series")}
                disabled={!!draft.measures?.length}
                value={draft.seriesField || ""}
                onChange={(e) =>
                  patch({ seriesField: e.target.value || undefined })
                }
              >
                <option value="">{t("Keine (eine Reihe)", "None (one series)")}</option>
                {fields
                  .filter((f) => chartGroupField(f) && f.id !== draft.xField)
                  .map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
              </Select>
            </SettingsRow>
          )}
          {!flow && !draft.seriesField && draft.kind !== "donut" && (
            <SettingsRow
              label={t("Weitere Werte", "More values")}
              hint={!fields.some(chartNumberField) ? t("Braucht eine Zahl-, Formel- oder Rollup-Eigenschaft.", "Needs a number, formula or rollup property.") : undefined}
              wide={!!draft.measures?.length}
            >
              <ChartMeasures measures={draft.measures || []} fields={fields} onChange={(measures) => patch({ measures: measures.length ? measures : undefined })} />
            </SettingsRow>
          )}
          {!flow && draft.seriesField &&
            draft.kind !== "line" &&
            draft.kind !== "donut" && (
              <SettingsRow label={t("Darstellung der Reihen", "Series layout")}>
                <Select
                  aria-label={t("Darstellung der Reihen", "Series layout")}
                  value={
                    canStack(draft) ? draft.seriesMode || "grouped" : "grouped"
                  }
                  disabled={!canStack(draft)}
                  onChange={(e) =>
                    patch({
                      seriesMode: e.target.value as ChartConfig["seriesMode"],
                    })
                  }
                >
                  <option value="grouped">{t("Nebeneinander", "Side by side")}</option>
                  <option value="stacked">{t("Gestapelt", "Stacked")}</option>
                </Select>
              </SettingsRow>
            )}
          <SettingsToggle
            label={
              flow
                ? t("Einträge ohne Quelle oder Ziel als „Ohne Wert“ anzeigen", "Show records without source or target as “No value”")
                : t("Einträge ohne Gruppierungswert anzeigen", "Show records without a grouping value")
            }
            checked={draft.includeEmpty}
            onChange={(on) => patch({ includeEmpty: on })}
          />
        </SettingsGroup>
        <SettingsGroup title={t("Darstellung", "Appearance")}>
          <SettingsRow label={t("Farben", "Colours")}>
            <Select
              aria-label={t("Farbpalette", "Colour palette")}
              value={draft.palette || "default"}
              onChange={(e) =>
                patch({ palette: e.target.value as ChartConfig["palette"] })
              }
            >
              {Object.entries(chartPaletteNames).map(([key, label]) => (
                <option key={key} value={key}>
                  {t(label)}
                </option>
              ))}
            </Select>
          </SettingsRow>
          {!flow && (draft.seriesField || !!draft.measures?.length) && (
            <SettingsToggle label={t("Legende anzeigen", "Show legend")} checked={draft.showLegend !== false} onChange={(on) => patch({ showLegend: on })} />
          )}
          {!flow && <SettingsToggle label={t("Gitterlinien anzeigen", "Show grid lines")} checked={draft.showGrid !== false} onChange={(on) => patch({ showGrid: on })} />}
          {!flow && <SettingsToggle label={t("Werte im Diagramm anzeigen", "Show values in the chart")} checked={draft.showValues} onChange={(on) => patch({ showValues: on })} />}
          {!flow && (
            <SettingsRow label={t("Gruppen sortieren", "Sort groups")} htmlFor={`${id}-order`}>
              <Select
                id={`${id}-order`}
                value={draft.order}
                onChange={(e) =>
                  patch({ order: e.target.value as ChartConfig["order"] })
                }
              >
                <option value="label_asc">{t("Bezeichnung aufsteigend", "Label ascending")}</option>
                <option value="label_desc">{t("Bezeichnung absteigend", "Label descending")}</option>
                <option value="value_asc">{t("Wert aufsteigend", "Value ascending")}</option>
                <option value="value_desc">{t("Wert absteigend", "Value descending")}</option>
              </Select>
            </SettingsRow>
          )}
          {!flow && draft.kind !== "donut" && (
            <>
              <SettingsRow label={t("Beschriftung Gruppenachse", "Group axis label")}>
                <input
                  aria-label={t("Beschriftung Gruppenachse", "Group axis label")}
                  maxLength={80}
                  value={draft.groupAxisLabel || ""}
                  onChange={(e) =>
                    patch({ groupAxisLabel: e.target.value || undefined })
                  }
                />
              </SettingsRow>
              <SettingsRow label={t("Beschriftung Werteachse", "Value axis label")}>
                <input
                  aria-label={t("Beschriftung Werteachse", "Value axis label")}
                  maxLength={80}
                  value={draft.valueAxisLabel || ""}
                  onChange={(e) =>
                    patch({ valueAxisLabel: e.target.value || undefined })
                  }
                />
              </SettingsRow>
              <SettingsRow label={t("Werteachse", "Value axis")} hint={t("Leer: automatisch", "Empty: automatic")}>
                <div className="chart-range">
                  <input
                    aria-label={t("Werteachse von", "Value axis from")}
                    type="number"
                    step="any"
                    placeholder={t("von", "from||range")}
                    value={draft.valueMin ?? ""}
                    onChange={(e) =>
                      patch({
                        valueMin:
                          e.target.value === ""
                            ? undefined
                            : Number(e.target.value),
                      })
                    }
                  />
                  <span aria-hidden="true">–</span>
                  <input
                    aria-label={t("Werteachse bis", "Value axis to")}
                    type="number"
                    step="any"
                    placeholder={t("bis", "to||range")}
                    value={draft.valueMax ?? ""}
                    onChange={(e) =>
                      patch({
                        valueMax:
                          e.target.value === ""
                            ? undefined
                            : Number(e.target.value),
                      })
                    }
                  />
                </div>
              </SettingsRow>
              {draft.valueMin !== undefined &&
                draft.valueMax !== undefined &&
                draft.valueMax <= draft.valueMin && (
                  <SettingsBlock>
                    <p className="field-error" role="alert">
                      {t("Der Endwert muss größer als der Anfangswert sein; bis dahin wird automatisch skaliert.", "The end value must be greater than the start value; until then the scale is automatic.")}
                    </p>
                  </SettingsBlock>
                )}
            </>
          )}
        </SettingsGroup>
      </fieldset>
      {invalid && <p role="alert">{t(invalid)}</p>}
      {stale && (
        <div role="alert">
          <p>
            {t("Die Ansicht wurde inzwischen geändert. Dein Entwurf bleibt erhalten.", "The view was changed in the meantime. Your draft is kept.")}
          </p>
          <button
            type="button"
            className="button"
            onClick={() => {
              setDraft(initial);
              setBaseVersion(version);
              setDirty(false);
              setError("");
            }}
          >
            {t("Entwurf verwerfen und neu laden", "Discard draft and reload")}
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <DialogFooter>
        <button type="button" className="button" onClick={onClose}>
          {t("Abbrechen", "Cancel")}
        </button>
        {editable && (
          <button
            className="button primary"
            disabled={busy || stale || !!invalid}
          >
            {t("Anwenden", "Apply")}
          </button>
        )}
      </DialogFooter>
    </form>
  );
}
// A flow diagram from the records (#427); the SVG is built from escaped
// text by lib/flow-diagram.ts.
function FlowGraphic({ data, config }: { data: NonNullable<ReturnType<typeof chartFlows>>; config: ChartConfig }) {
  const t = useT();
  if (!data.graph.flows.length)
    return (
      <p className="muted">
        {t("Keine Flüsse für diese Auswertung. Passe Filter, Suche, Quelle oder Ziel an.", "No flows for this chart. Adjust filters, search, source or target.")}
      </p>
    );
  return (
    <>
      <div
        className="chart-flow"
        dangerouslySetInnerHTML={{
          __html: flowSvg(data.graph, { unit: chartFlowUnit(config), palette: paletteOf(config), t, label: t("Sankey-Diagramm", "Sankey diagram") }),
        }}
      />
      {data.graph.dropped > 0 && (
        <p className="muted" role="status">
          {data.graph.dropped === 1 ? t("1 Fluss fehlt im Diagramm (Kreis, gleiche Quelle und Ziel oder negativer Betrag); die Wertetabelle enthält alle.", "1 flow is left out of the diagram (cycle, same source and target or negative amount); the value table contains all of them.") : t(
            `${data.graph.dropped} Flüsse fehlen im Diagramm (Kreise, gleiche Quelle und Ziel oder negative Beträge); die Wertetabelle enthält alle.`,
            `${data.graph.dropped} flows are left out of the diagram (cycles, same source and target or negative amounts); the value table contains all of them.`,
          )}
        </p>
      )}
    </>
  );
}

export default function DatabaseChart({
  view,
  version,
  fields,
  rows,
  related,
  members,
  schemas,
  sprints,
  editable,
  valuesFolded = false,
  calculated = false,
  onSave,
  onOpenRow,
}: {
  view: View;
  version: number;
  fields: Field[];
  rows: Row[];
  related: Record<string, Row[]>;
  members: User[];
  // Names of sprints and of what a rollup lists, where the caller has them.
  schemas?: Record<string, Field[]>;
  sprints?: { id: string; name: string }[];
  editable: boolean;
  // The value table starts folded (a dashboard's tile, #1814).
  valuesFolded?: boolean;
  // The records hold calculated values ready made (lib/dashboard.ts).
  calculated?: boolean;
  onSave: (c: ChartConfig, version: number) => Promise<unknown>;
  onOpenRow: (id: string) => void;
}) {
  const t = useT();
  const names = useMemo(() => ({ schemas, sprints }), [schemas, sprints]);
  const [settings, setSettings] = useState(false),
    [unsaved, setUnsaved] = useState(false),
    [selected, setSelected] = useState<string | null>(null),
    [tablePage, setTablePage] = useState(0),
    [entryPage, setEntryPage] = useState(0),
    [valuesOpen, setValuesOpen] = useState(!valuesFolded),
    [room, setRoom] = useState<number>();
  // The chart's box, measured: a phone's chart fits its width (#346).
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!box || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setRoom(box.clientWidth || undefined));
    observer.observe(box);
    return () => observer.disconnect();
  }, [box]);
  // Further values of properties this person cannot see are left out, as on
  // a dashboard; the settings keep them.
  const stored = view.chart || defaultChart(fields);
  const config = useMemo(() => readableChart(stored, fields), [stored, fields]),
    invalid = chartConfigError(config, fields),
    colors = paletteOf(config);
  const flow = config.kind === "flow";
  const flowData = useMemo(
    () => (flow ? chartFlows(rows, fields, config, related, members, t, names) : null),
    [flow, rows, fields, config, related, members, t, names],
  );
  // A flow diagram's value table lists its flows ("Source → Target").
  const points = useMemo(
    () =>
      flowData
        ? flowData.flows.map((f) => ({
            key: JSON.stringify([f.source, f.target]),
            label: `${f.source} → ${f.target}`,
            value: f.value,
            rows: f.rows,
            numericCount: f.rows.length,
          }))
        : chartPoints(rows, fields, config, related, members, t, names),
    [flowData, rows, fields, config, related, members, t, names],
  );
  const { series, values } = useMemo(
    () =>
      flow
        ? { series: [] as ChartSeries[], values: new Map<string, Map<string, SeriesValue>>() }
        : chartSeries(points, fields, config, related, members, t, names),
    [flow, points, fields, config, related, members, t, names],
  );
  // What is shown: dates as the reader writes them (#1813). The CSV keeps
  // the sortable labels and plain numbers.
  // Numbers of a rollup in the currency and unit of what it sums up.
  const valued = useMemo(() => numberFields(fields, schemas), [fields, schemas]);
  const groupField = valued.find((f) => f.id === config.xField),
    seriesDate = valued.find((f) => f.id === config.seriesField);
  const timeline = !flow && chartDateField(groupField);
  const shownPoints = flow ? points : points.map((p) => ({ ...p, label: chartDateLabel(p.key, p.label, groupField, config.dateBucket, t) }));
  const shownSeries = config.measures?.length ? series : series.map((x) => ({ ...x, label: chartDateLabel(x.key, x.label, seriesDate, config.dateBucket, t) }));
  const number: NumberText = (n) => chartNumberText(n, config.aggregate, config.yField, valued);
  const numberOf = (key: string): NumberText => {
    const measure = config.measures?.[Number(key.slice(1)) - 1];
    return measure && series.length && key !== "m0" ? (n) => chartNumberText(n, measure.aggregate, measure.field, valued) : number;
  };
  // One axis for several values: with a format only if they share it.
  const oneFormat = !config.measures?.length || new Set(series.map((x) => numberOf(x.key)(1.5))).size <= 1;
  const axisNumber = (n: number, whole: boolean) => (oneFormat ? chartNumberText(n, config.aggregate, config.yField, valued, whole) : plainNumber(n));
  const withSeries = series.length > 0 && config.kind !== "donut";
  // Further values: series are measures, a total across them means nothing.
  const measured = !!config.measures?.length && series.length > 0;
  // Selections address a group or a group/series pair.
  const [selectedGroup, selectedSeries] = (selected || "").split(SEP);
  const groupPoint = shownPoints.find((p) => p.key === selectedGroup);
  const seriesInfo = shownSeries.find((x) => x.key === selectedSeries);
  const selectedPoint: ChartPoint | undefined =
    groupPoint && selectedSeries !== undefined
      ? seriesInfo && {
          ...groupPoint,
          label: `${groupPoint.label} · ${seriesInfo.label}`,
          value: values.get(groupPoint.key)?.get(seriesInfo.key)?.value ?? null,
          rows: values.get(groupPoint.key)?.get(seriesInfo.key)?.rows || [],
        }
      : groupPoint;
  const title =
    config.aggregate === "count"
      ? t(chartAggregates.count)
      : `${t(chartAggregates[config.aggregate])} · ${fields.find((f) => f.id === config.yField)?.name || t("Eigenschaft fehlt", "Property missing")}`;
  const page = Math.min(
      tablePage,
      Math.max(0, Math.ceil(points.length / 50) - 1),
    ),
    detailPage = Math.min(
      entryPage,
      Math.max(0, Math.ceil((selectedPoint?.rows.length || 0) / 50) - 1),
    );
  const select = (key: string) => {
    setSelected(key);
    setEntryPage(0);
  };
  return (
    <section className={`database-chart${valuesFolded ? " in-tile" : ""}`} aria-label={`${t("Datenbankdiagramm", "Database chart")}: ${view.name}, ${title}`}>
      <div className="chart-heading">
        <div>
          {/* In a tile with several values the legend names them. */}
          {!(valuesFolded && measured) && (valuesFolded ? <h3>{title}</h3> : <h2>{title}</h2>)}
          <p className="muted">
            {counted(t, "records", rows.length)} · {counted(t, flow ? "flows" : "groups", points.length)}
          </p>
        </div>
        <div className="chart-actions">
          {/* Only with the right to change the view (#850): not for readers,
              and not on a dashboard's tile, which has its own settings. */}
          {editable && (
            <button className="button compact" onClick={() => setSettings(true)}>
              <SlidersHorizontal size={16} />
              {t("Diagramm konfigurieren", "Configure chart")}
            </button>
          )}
          <button
            className={valuesFolded ? "icon-button" : "button compact"}
            aria-label={t("Auswertung als CSV", "Results as CSV")}
            title={valuesFolded ? t("Auswertung als CSV", "Results as CSV") : undefined}
            disabled={!!invalid || !points.length}
            onClick={() =>
              download(
                t(`${view.name}-Auswertung.csv`, `${view.name}-chart.csv`),
                Papa.unparse(chartCsvRows(points, series, values, { withSeries, measured }, t), { escapeFormulae: true }),
                "text/csv;charset=utf-8",
              )
            }
          >
            <DownloadSimple size={16} />
            {!valuesFolded && t("Auswertung als CSV", "Results as CSV")}
          </button>
        </div>
      </div>
      {invalid ? (
        <p role="alert">{t(invalid)}</p>
      ) : (
        <>
          {!flow && points.length > MAX_DRAWN && (
            <p role="status">
              {timeline && config.order.startsWith("label")
                ? t("Im Diagramm werden die neuesten 100 von", "The chart shows the newest 100 of")
                : t("Im Diagramm werden die ersten 100 von", "The chart shows the first 100 of")}{" "}{points.length} {t("Gruppen dargestellt. Die Wertetabelle und der CSV-Export enthalten alle Gruppen.", "groups. The value table and the CSV export contain all groups.")}
            </p>
          )}
          <div
            ref={setBox}
            className={`chart-scroll ${config.showGrid === false ? "no-grid" : ""}`}
            tabIndex={0}
            role="region"
            aria-label={`${view.name}, ${title}: ${t("Diagramm, bei Bedarf horizontal scrollen", "Chart, scroll horizontally if needed")}`}
          >
            {flowData ? (
              <FlowGraphic data={flowData} config={config} />
            ) : withSeries ? (
              <SeriesGraphic
                points={shownPoints}
                series={shownSeries}
                format={number}
                formatOf={numberOf}
                axisFormat={axisNumber}
                timeline={timeline}
                values={values}
                config={config}
                onSelect={select}
                room={room}
              />
            ) : (
              <ChartGraphic points={shownPoints} config={config} onSelect={select} room={room} format={number} axisFormat={axisNumber} timeline={timeline} />
            )}
          </div>
          {withSeries && config.showLegend !== false && (
            <ul className="chart-legend" aria-label={t("Legende", "Legend")}>
              {shownSeries.map((x, i) => (
                <li key={x.key}>
                  <span
                    className="chart-swatch"
                    style={{ background: colors[i % colors.length] }}
                  />
                  {x.label}
                </li>
              ))}
            </ul>
          )}
          {series.length > 0 && config.kind === "donut" && (
            <p className="muted" role="status">
              {t("Donutdiagramme zeigen keine Datenreihen; die Wertetabelle enthält die Aufschlüsselung.", "Donut charts show no series; the value table contains the breakdown.")}
            </p>
          )}
          <details className="chart-values" open={valuesOpen} onToggle={(e) => setValuesOpen(e.currentTarget.open)}>
            <summary className="fold-summary">{valuesOpen ? t("Werte ausblenden", "Hide values") : t("Werte anzeigen", "Show values")}</summary>
            <p className="chart-note muted">
              {t("Datenpunkt oder Gruppe auswählen, um Einträge zu öffnen. Mehrfachzuordnungen zählen in jeder Gruppe. Leere oder nicht numerische Messwerte werden ausgelassen; „–“ bedeutet kein berechenbarer Wert.", "Select a data point or group to open its records. Records in several groups count in each. Empty or non-numeric measures are left out; “–” means no computable value.")}
            </p>
            <div className="chart-table-scroll">
              <table className="chart-data">
                <caption>{t("Wertetabelle ·", "Value table ·")}{" "}{title}</caption>
                <thead>
                  <tr>
                    <th>{flow ? t("Fluss", "Flow||chart") : t("Gruppe", "Group")}</th>
                    {shownSeries.map((x) => (
                      <th key={x.key}>{x.label}</th>
                    ))}
                    {!measured && <th>{series.length ? t("Gesamt", "Total") : t("Wert", "Value")}</th>}
                    <th>{t("Einträge", "Records")}</th>
                  </tr>
                </thead>
                <tbody>
                  {shownPoints.slice(page * 50, page * 50 + 50).map((p, i) => (
                    <tr key={p.key}>
                      <td>
                        <button onClick={() => select(p.key)}>
                          {/* The colour of the group's own mark, where it has one. */}
                          {!timeline && !shownSeries.length && <span className="chart-swatch" style={{ background: colors[(page * 50 + i) % colors.length] }} />}
                          {p.label}
                        </button>
                      </td>
                      {shownSeries.map((x) => (
                        <td key={x.key}>
                          <button
                            aria-label={t(`${p.label} · ${x.label}: Einträge anzeigen`, `${p.label} · ${x.label}: show records`)}
                            onClick={() => select(p.key + SEP + x.key)}
                          >
                            {numberOf(x.key)(values.get(p.key)?.get(x.key)?.value ?? null)}
                          </button>
                        </td>
                      ))}
                      {!measured && <td>{number(p.value)}</td>}
                      <td>{p.rows.length}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {points.length > 50 && (
              <div className="chart-pagination">
                <button
                  className="button compact"
                  disabled={!page}
                  onClick={() => setTablePage(page - 1)}
                >
                  {t("Vorherige Gruppen", "Previous groups")}
                </button>
                <span>
                  {page + 1} / {Math.ceil(points.length / 50)}
                </span>
                <button
                  className="button compact"
                  disabled={(page + 1) * 50 >= points.length}
                  onClick={() => setTablePage(page + 1)}
                >
                  {t("Weitere Gruppen", "More groups")}
                </button>
              </div>
            )}
          </details>
        </>
      )}
      {settings && editable && (
        <Modal
          open
          title={t("Diagramm konfigurieren", "Configure chart")}
          onClose={() => setSettings(false)}
          dirty={unsaved}
          sheet
        >
          <ChartSettings
            initial={config}
            fields={fields}
            version={version}
            editable={editable}
            onSave={onSave}
            onDirty={setUnsaved}
            onClose={() => setSettings(false)}
          />
        </Modal>
      )}
      <Modal sheet
        open={selected !== null}
        title={selectedPoint ? t(`Einträge · ${selectedPoint.label}`, `Records · ${selectedPoint.label}`) : t("Einträge", "Records")}
        onClose={() => setSelected(null)}
      >
        <p className="muted">
          {counted(t, "records", selectedPoint?.rows.length || 0)} · {title}:{" "}
          {(selectedSeries === undefined ? number : numberOf(selectedSeries))(selectedPoint?.value ?? null)}
        </p>
        <div className="chart-entry-list">
          {selectedPoint?.rows
            .slice(detailPage * 50, detailPage * 50 + 50)
            .map((r) => (
              <button
                key={r.id}
                onClick={() => {
                  setSelected(null);
                  onOpenRow(r.id);
                }}
              >
                <span>{recordTitleText(r, fields, { fields, members, related, ...names, t, calculated }) || t("Ohne Titel", "Untitled")}</span>
                {config.aggregate !== "count" && (
                  <small>{typeof r.cells[config.yField || ""] === "number" ? number(r.cells[config.yField || ""] as number) : cellText(r.cells[config.yField || ""]) || "–"}</small>
                )}
              </button>
            ))}
        </div>
        {!selectedPoint && (
          <p>
            {t("Diese Gruppe ist in der aktuellen Auswertung nicht mehr enthalten.", "This group is no longer part of the current chart.")}
          </p>
        )}
        {selectedPoint && selectedPoint.rows.length > 50 && (
          <div className="chart-pagination">
            <button
              className="button compact"
              disabled={!detailPage}
              onClick={() => setEntryPage(detailPage - 1)}
            >
              {t("Zurück", "Back")}
            </button>
            <span>
              {detailPage + 1} / {Math.ceil(selectedPoint.rows.length / 50)}
            </span>
            <button
              className="button compact"
              disabled={(detailPage + 1) * 50 >= selectedPoint.rows.length}
              onClick={() => setEntryPage(detailPage + 1)}
            >
              {t("Weiter", "Next")}
            </button>
          </div>
        )}
      </Modal>
    </section>
  );
}
