"use client";
// Small charts without a library, for the administration's monitoring:
// a sparkline, a line/area chart with a crosshair, stacked columns and a
// donut. SVG measured to its box (crisp text at any width, no horizontal
// scrolling), colours from the --chart-* tokens of app/globals.css (light
// and dark), a title and description for screen readers, keyboard and
// touch to read values (arrow keys, tap or drag), and the data as a table
// below each chart (ChartTable).
import { useId, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from "react";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useResizeMeasure } from "@/modules/ui/ui/observer-effects";
import { useT } from "@/modules/i18n/ui/i18n";

import { SERIES, seriesColor } from "@/modules/ui/chart-colors";
import { shownLabels } from "@/modules/ui/chart-text";
export { SERIES, Sparkline } from "./sparkline";

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useResizeMeasure(ref, el => setWidth(el.clientWidth));
  return [ref, width] as const;
}

// 0, a "nice" step and its multiples up to at least max.
export function niceTicks(max: number, count = 3): number[] {
  if (!(max > 0)) return [0, 1];
  // Small whole maxima (counts like 1 sign-in): whole steps, never 0 · 0.5 · 1
  // that would read 0 · 1 · 1 once the labels are rounded.
  if (Number.isInteger(max) && max <= count) return Array.from({ length: max + 1 }, (_, i) => i);
  const raw = max / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw) || raw;
  const ticks: number[] = [];
  for (let v = 0; v < max + step * 0.999; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  if (ticks.length < 2) ticks.push(step);
  return ticks;
}

/* ---------- Shared pieces ---------- */

const isNumber = (value: Series["values"][number] | undefined): value is number => typeof value === "number";
export type Series = { key: string; label: string; values: (number | null)[]; color?: number };

export function Legend({ items }: { items: { label: string; color: number; value?: string; line?: boolean }[] }) {
  return (
    <ul className="vz-legend">
      {items.map((item) => (
        <li key={item.label}>
          <i className={item.line ? "line" : undefined} style={{ background: seriesColor(item.color, 0, items.length) }} aria-hidden />
          {item.label}
          {item.value !== undefined && <strong>{item.value}</strong>}
        </li>
      ))}
    </ul>
  );
}

// The chart's data as a table (collapsed): always there for screen
// readers, print and anyone who prefers numbers.
export function ChartTable({ caption, head, rows }: { caption: string; head: string[]; rows: (string | number)[][] }) {
  const t = useT();
  return (
    <details className="vz-table mt-fixed-8 [font-size:var(--text-md)]">
      <summary>{t("Als Tabelle", "As a table")}</summary>
      <div className="data-table-scroll">
        <table className="data-table border-collapse text-left">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              {head.map((h) => (
                <th key={h} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i}>
                {row.map((cell, j) => (j === 0 ? <th key={j} scope="row">{cell}</th> : <td key={j}>{cell}</td>))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

// Which index the pointer or the keyboard points at, and the tooltip.
function useCursor(count: number) {
  const [index, setIndex] = useState<number | null>(null);
  const [announce, setAnnounce] = useState(false);
  const onKeyDown = (e: KeyboardEvent) => {
    if (!count) return;
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : e.key === "End" ? count : e.key === "Home" ? -count : 0;
    if (!step) {
      if (e.key === "Escape") setIndex(null);
      return;
    }
    e.preventDefault();
    setAnnounce(true);
    setIndex((i) => Math.max(0, Math.min(count - 1, (i ?? (step > 0 ? -1 : count)) + step)));
  };
  return { index, setIndex, announce, setAnnounce, onKeyDown };
}

const MARGIN = { top: 10, right: 8, bottom: 27, left: 40 };

// The room the axis labels really take, measured with a hidden label in the
// chart (font, size on phones and tabular digits included): "300.000" or
// "954 MB" would stick out of the card with a fixed margin.
function useLabelRoom(ready: boolean, groups: Record<"left" | "right" | "across", string[]>) {
  const probe = useRef<SVGTextElement>(null);
  const [room, setRoom] = useState({ left: 0, right: 0, across: 0 });
  // Digits are all as wide (tabular), so "10:35" and "22:40" are measured
  // once: every measurement makes the browser lay the page out again, and a
  // day has 288 times. A sample is enough for long axes.
  const distinct = (texts: string[]) => [...new Set(texts.map((text) => text.replace(/\d/g, "0")))];
  const key = JSON.stringify([distinct(groups.left), distinct(groups.right), distinct(groups.across)]);
  useLayoutSync(() => {
    // The hidden label is drawn once the chart has a width.
    if (!ready) return;
    const measure = () => {
      const el = probe.current;
      if (!el) return;
      const samples: string[][] = JSON.parse(key);
      const [left, right, across] = samples.map((texts) => {
        let widest = 0;
        for (const text of texts) {
          el.textContent = text;
          widest = Math.max(widest, el.getComputedTextLength());
        }
        return Math.ceil(widest);
      });
      el.textContent = "";
      setRoom((old) => (old.left === left && old.right === right && old.across === across ? old : { left, right, across }));
    };
    measure();
    // Again once the interface font is there.
    const loading = document.fonts?.status === "loading" ? document.fonts : null;
    loading?.addEventListener("loadingdone", measure, { once: true });
    return () => loading?.removeEventListener("loadingdone", measure);
  }, [key, ready]);
  return [probe, room] as const;
}
const Probe = ({ of }: { of: RefObject<SVGTextElement | null> }) => <text ref={of} className="vz-axis text-[length:theme(--spacing-fixed-11)] [font-variant-numeric:tabular-nums]" visibility="hidden" aria-hidden />;

function Tooltip({ x, width, children }: { x: number; width: number; children: ReactNode }) {
  // Kept inside the chart: flips to the left of the cursor near the right edge.
  const right = x > width * 0.6;
  return (
    <div className="vz-tip absolute top-[0] z-3 display-grid gap-fixed-3 min-w-fixed-140 p-[theme(--spacing-fixed-8)_theme(--spacing-fixed-10)] [background:var(--bg)] shadow-raised [font-size:var(--text-sm)] whitespace-nowrap pointer-events-none" aria-hidden style={right ? { right: Math.max(0, width - x + 10) } : { left: Math.max(0, x + 10) }}>
      {children}
    </div>
  );
}

/* ---------- Line / area ---------- */

export function LineChart({
  title,
  description,
  x,
  series,
  formatX,
  formatTip,
  formatY = String,
  height = 200,
  area = true,
  maxY,
  right,
  onPick,
  marks,
}: {
  title: string;
  description: string;
  // Points to mark with a labelled vertical line (the optimise dialog: the
  // retention now and the recommended one).
  marks?: { index: number; label: string }[];
  // Time (ms) of each point.
  x: number[];
  series: Series[];
  // Axis labels (short) and the tooltip's heading (full).
  formatX: (at: number) => string;
  formatTip?: (at: number) => string;
  formatY?: (n: number) => string;
  height?: number;
  area?: boolean;
  maxY?: number;
  // Series on a second scale (lines, labelled on the right): e.g. CPU and
  // memory in % over the number of people.
  right?: { series: Series[]; format: (n: number) => string; max?: number };
  // A click (or Enter) on a point: its index (the monitoring filters its
  // error details to that time slot).
  onPick?: (index: number) => void;
}) {
  const [box, width] = useWidth<HTMLDivElement>();
  const id = useId();
  const cursor = useCursor(x.length);
  const max = Math.max(maxY ?? 0, ...series.flatMap((s) => s.values.filter((v): v is number => typeof v === "number")));
  const ticks = niceTicks(max);
  const top = Math.max(...ticks);
  const rightMax = right ? Math.max(right.max ?? 0, ...right.series.flatMap((s) => s.values.filter((v): v is number => typeof v === "number"))) : 0;
  const rightTop = right ? (right.max !== undefined && rightMax <= right.max ? right.max : Math.max(...niceTicks(rightMax))) : 1;
  const rightLabel = (tick: number) => (right ? right.format((tick / (top || 1)) * rightTop) : "");
  const [probe, room] = useLabelRoom(width > 0, { left: ticks.map(formatY), right: right ? ticks.map(rightLabel) : [], across: x.filter((_, i) => i % Math.ceil(x.length / 48) === 0).map(formatX) });
  const marginLeft = Math.max(MARGIN.left, room.left + 8);
  const marginRight = right ? Math.max(44, room.right + 8) : MARGIN.right;
  const innerWidth = Math.max(10, width - marginLeft - marginRight);
  const innerHeight = height - MARGIN.top - MARGIN.bottom;
  const count = x.length;
  const px = (i: number) => marginLeft + (count <= 1 ? innerWidth : (i / (count - 1)) * innerWidth);
  const py = (v: number, secondary = false) => MARGIN.top + (1 - v / ((secondary ? rightTop : top) || 1)) * innerHeight;
  const all = [...series.map((s) => ({ s, right: false })), ...(right?.series || []).map((s) => ({ s, right: true }))];
  const formatOf = (k: number) => (all[k]?.right && right ? right.format : formatY);
  const paths = all.map(({ s, right: secondary }) => {
    const parts: { line: string; area: string; dot: { x: number; y: number } | null }[] = [];
    let line = "",
      first = -1,
      last = -1;
    for (let i = 0; i <= s.values.length; i++) {
      if (i < s.values.length && !(i in s.values)) continue;
      const v = i === s.values.length ? null : s.values[i];
      if (isNumber(v)) {
        if (!line) first = i;
        last = i;
        line += `${line ? "L" : "M"}${px(i).toFixed(1)},${py(v, secondary).toFixed(1)}`;
      } else if (line) {
        const firstValue = s.values[first];
        parts.push({
          line,
          area: `${line}L${px(last).toFixed(1)},${py(0, secondary).toFixed(1)}L${px(first).toFixed(1)},${py(0, secondary).toFixed(1)}Z`,
          // A lone value has no line: it shows as a dot.
          dot: first === last && isNumber(firstValue) ? { x: px(first), y: py(firstValue, secondary) } : null,
        });
        line = "";
      }
    }
    return parts;
  });
  // One series alone in the first colour: the accent (#590).
  const colorOf = (k: number) => seriesColor(all[k].s.color, k, all.length);
  const valueText = (k: number, index: number) => {
    const v = all[k].s.values[index];
    return isNumber(v) ? formatOf(k)(v) : "–";
  };
  // About one x label per 90 px, more for long ones; none past the edge.
  const labelEvery = Math.max(1, Math.ceil(x.length / Math.max(2, Math.floor(innerWidth / Math.max(90, room.across + 16)))));
  const xLabels = x.map((at, i) => ({ at, i })).filter(({ i }) => i % labelEvery === 0 && px(i) < marginLeft + innerWidth - Math.max(30, room.across / 2 - marginRight));
  const pick = (e: PointerEvent) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const rel = (e.clientX - rect.left - marginLeft) / innerWidth;
    cursor.setAnnounce(false);
    cursor.setIndex(Math.max(0, Math.min(x.length - 1, Math.round(rel * (x.length - 1)))));
  };
  const i = cursor.index;
  return (
    <div className="vz" ref={box}>
      <div
        className="vz-plot relative rounded-[theme(--spacing-fixed-8)] [touch-action:pan-y] [outline:none]"
        tabIndex={0}
        role="region"
        aria-label={`${title}. ${description}`}
        onKeyDown={(e) => {
          if (onPick && e.key === "Enter" && cursor.index !== null) onPick(cursor.index);
          cursor.onKeyDown(e);
        }}
        onPointerMove={pick}
        onPointerDown={pick}
        onClick={
          onPick
            ? (e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                onPick(Math.max(0, Math.min(x.length - 1, Math.round(((e.clientX - rect.left - marginLeft) / innerWidth) * (x.length - 1)))));
              }
            : undefined
        }
        onPointerLeave={(e) => e.pointerType === "mouse" && cursor.setIndex(null)}
        onBlur={() => cursor.setIndex(null)}
        data-pickable={onPick ? "" : undefined}
      >
        {width > 0 && (
          <svg width={width} height={height} role="img" aria-labelledby={`${id}-title ${id}-desc`}>
            <title id={`${id}-title`}>{title}</title>
            <desc id={`${id}-desc`}>{description}</desc>
            <Probe of={probe} />
            {ticks.map((tick) => (
              <g key={tick}>
                <line x1={marginLeft} x2={marginLeft + innerWidth} y1={py(tick)} y2={py(tick)} className="vz-grid" />
                <text x={marginLeft - 6} y={py(tick)} dy="0.32em" textAnchor="end" className="vz-axis text-[length:theme(--spacing-fixed-11)] [font-variant-numeric:tabular-nums]">
                  {formatY(tick)}
                </text>
                {right && (
                  // The right scale at the same grid lines.
                  <text x={marginLeft + innerWidth + 6} y={py(tick)} dy="0.32em" textAnchor="start" className="vz-axis text-[length:theme(--spacing-fixed-11)] [font-variant-numeric:tabular-nums]">
                    {rightLabel(tick)}
                  </text>
                )}
              </g>
            ))}
            {xLabels.map(({ at, i: index }) => (
              <text key={at} x={px(index)} y={height - 6} textAnchor={index === 0 ? "start" : "middle"} className="vz-axis text-[length:theme(--spacing-fixed-11)] [font-variant-numeric:tabular-nums]">
                {formatX(at)}
              </text>
            ))}
            {marks?.map((mark, k) => (
              <g key={`mark-${mark.index}-${k}`} className="vz-mark">
                <line x1={px(mark.index)} x2={px(mark.index)} y1={MARGIN.top} y2={MARGIN.top + innerHeight} />
                <text x={px(mark.index)} y={MARGIN.top + 10 + k * 13} dx={px(mark.index) > marginLeft + innerWidth * 0.7 ? -4 : 4} textAnchor={px(mark.index) > marginLeft + innerWidth * 0.7 ? "end" : "start"} className="vz-axis text-[length:theme(--spacing-fixed-11)] [font-variant-numeric:tabular-nums]">
                  {mark.label}
                </text>
              </g>
            ))}
            {paths.map((parts, s) =>
              parts.map((part, k) => (
                <g key={`${s}-${k}`}>
                  {area && !all[s].right && <path d={part.area} fill={colorOf(s)} className="vz-area [fill-opacity:var(--chart-wash)]" />}
                  <path d={part.line} fill="none" stroke={colorOf(s)} strokeWidth={all[s].right ? 1.75 : 2} strokeLinejoin="round" strokeLinecap="round" />
                  {part.dot && <circle cx={part.dot.x} cy={part.dot.y} r={3} fill={colorOf(s)} />}
                </g>
              )),
            )}
            {i !== null && (
              <g>
                <line x1={px(i)} x2={px(i)} y1={MARGIN.top} y2={MARGIN.top + innerHeight} className="vz-cursor" />
                {all.map(({ s, right: secondary }, k) => {
                  const v = s.values[i];
                  return isNumber(v) ? <circle key={s.key} cx={px(i)} cy={py(v, secondary)} r={4} fill={colorOf(k)} className="vz-dot" /> : null;
                })}
              </g>
            )}
          </svg>
        )}
        {i !== null && width > 0 && (
          <Tooltip x={px(i)} width={width}>
            <strong>{(formatTip || formatX)(x[i])}</strong>
            {all.map(({ s }, k) => (
              <span key={s.key} className="vz-tip-row flex items-center gap-fixed-6 text-secondary-text">
                <i style={{ background: colorOf(k) }} />
                {s.label}
                <b>{valueText(k, i)}</b>
              </span>
            ))}
          </Tooltip>
        )}
      </div>
      {cursor.announce && (
        <p className="sr-only" aria-live="polite">
          {i !== null ? `${(formatTip || formatX)(x[i])}: ${all.map(({ s }, k) => `${s.label} ${valueText(k, i)}`).join(", ")}` : ""}
        </p>
      )}
    </div>
  );
}

/* ---------- Stacked columns ---------- */

export function BarChart({
  title,
  description,
  labels,
  tips,
  series,
  formatY = String,
  height = 190,
  total = true,
  limit,
}: {
  title: string;
  description: string;
  // Axis label per column (short) and the tooltip's heading (full).
  labels: string[];
  tips?: string[];
  series: Series[];
  formatY?: (n: number) => string;
  height?: number;
  // Show the column's sum in the tooltip (stacks of 2 or more).
  total?: boolean;
  // A limit per column as a dashed line (the AI quota per day, #382).
  limit?: { value: number; label: string } | null;
}) {
  const t = useT();
  const [box, width] = useWidth<HTMLDivElement>();
  const id = useId();
  const cursor = useCursor(labels.length);
  const sums = labels.map((_, i) => series.reduce((a, s) => a + (s.values[i] || 0), 0));
  const ticks = niceTicks(Math.max(...sums, limit?.value ?? 0, 0));
  const top = ticks[ticks.length - 1];
  const [probe, room] = useLabelRoom(width > 0, { left: ticks.map(formatY), right: [], across: labels });
  const marginLeft = Math.max(MARGIN.left, room.left + 8);
  const inner = { w: Math.max(10, width - marginLeft - MARGIN.right), h: height - MARGIN.top - MARGIN.bottom };
  const slot = inner.w / Math.max(1, labels.length);
  const barW = Math.max(3, Math.min(28, slot * 0.62));
  const py = (v: number) => MARGIN.top + (1 - v / (top || 1)) * inner.h;
  const cx = (i: number) => marginLeft + slot * (i + 0.5);
  const labelEvery = Math.max(1, Math.ceil(labels.length / Math.max(2, Math.floor(inner.w / Math.max(48, room.across + 10)))));
  const shown = new Set(shownLabels(labels, labelEvery));
  // A label wider than its column stays inside the chart.
  const labelX = (k: number) => Math.min(Math.max(cx(k), room.across / 2), Math.max(room.across / 2, width - room.across / 2));
  const pick = (e: PointerEvent) => {
    const rect = e.currentTarget.getBoundingClientRect();
    cursor.setAnnounce(false);
    cursor.setIndex(Math.max(0, Math.min(labels.length - 1, Math.floor((e.clientX - rect.left - marginLeft) / slot))));
  };
  const i = cursor.index;
  const tipText = (k: number) =>
    `${(tips || labels)[k]}: ${series.map((s) => `${s.label} ${formatY(s.values[k] || 0)}`).join(", ")}${series.length > 1 && total ? `, ${t("zusammen", "total")} ${formatY(sums[k])}` : ""}`;
  return (
    <div className="vz" ref={box}>
      <div
        className="vz-plot relative rounded-[theme(--spacing-fixed-8)] [touch-action:pan-y] [outline:none]"
        tabIndex={0}
        role="region"
        aria-label={`${title}. ${description}`}
        onKeyDown={cursor.onKeyDown}
        onPointerMove={pick}
        onPointerDown={pick}
        onPointerLeave={(e) => e.pointerType === "mouse" && cursor.setIndex(null)}
        onBlur={() => cursor.setIndex(null)}
      >
        {width > 0 && (
          <svg width={width} height={height} role="img" aria-labelledby={`${id}-title ${id}-desc`}>
            <title id={`${id}-title`}>{title}</title>
            <desc id={`${id}-desc`}>{description}</desc>
            <Probe of={probe} />
            {ticks.map((tick) => (
              <g key={tick}>
                <line x1={marginLeft} x2={marginLeft + inner.w} y1={py(tick)} y2={py(tick)} className="vz-grid" />
                <text x={marginLeft - 6} y={py(tick)} dy="0.32em" textAnchor="end" className="vz-axis text-[length:theme(--spacing-fixed-11)] [font-variant-numeric:tabular-nums]">
                  {formatY(tick)}
                </text>
              </g>
            ))}
            {i !== null && <rect x={marginLeft + slot * i} y={MARGIN.top} width={slot} height={inner.h} className="vz-hover fill-hover opacity-[0.7]" />}
            {limit && (
              <g>
                <line x1={marginLeft} x2={marginLeft + inner.w} y1={py(limit.value)} y2={py(limit.value)} className="vz-limit" />
                <text x={marginLeft + inner.w} y={py(limit.value) - 4} textAnchor="end" className="vz-axis text-[length:theme(--spacing-fixed-11)] [font-variant-numeric:tabular-nums] vz-limit-label">
                  {limit.label}
                </text>
              </g>
            )}
            {labels.map((label, k) => {
              let base = 0;
              const parts = series
                .map((s, n) => ({ s, n, v: s.values[k] || 0 }))
                .filter((p) => p.v > 0);
              return (
                <g key={k}>
                  {parts.map((p, n) => {
                    const y0 = py(base),
                      yTop = py(base + p.v);
                    base += p.v;
                    const isTop = n === parts.length - 1;
                    // A 2 px gap between stacked parts (surface colour shows).
                    const h = Math.max(1, y0 - yTop - (isTop ? 0 : 2));
                    // Taken off its top, so the lowest part stands on the axis.
                    const y1 = y0 - h;
                    const r = isTop ? Math.min(4, barW / 2, h) : 0;
                    const xl = cx(k) - barW / 2;
                    const d = r
                      ? `M${xl},${y1 + h}V${y1 + r}Q${xl},${y1} ${xl + r},${y1}H${xl + barW - r}Q${xl + barW},${y1} ${xl + barW},${y1 + r}V${y1 + h}Z`
                      : `M${xl},${y1 + h}V${y1}H${xl + barW}V${y1 + h}Z`;
                    return <path key={p.s.key} d={d} fill={seriesColor(p.s.color, p.n, series.length)} />;
                  })}
                  {shown.has(k) && (
                    <text x={labelX(k)} y={height - 6} textAnchor="middle" className="vz-axis text-[length:theme(--spacing-fixed-11)] [font-variant-numeric:tabular-nums]">
                      {label}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        )}
        {i !== null && width > 0 && (
          <Tooltip x={cx(i)} width={width}>
            <strong>{(tips || labels)[i]}</strong>
            {series.map((s, k) => (
              <span key={s.key} className="vz-tip-row flex items-center gap-fixed-6 text-secondary-text">
                <i style={{ background: seriesColor(s.color, k, series.length) }} />
                {s.label}
                <b>{formatY(s.values[i] || 0)}</b>
              </span>
            ))}
            {series.length > 1 && total && (
              <span className="vz-tip-row flex items-center gap-fixed-6 text-secondary-text total">
                {t("Zusammen", "Total")}
                <b>{formatY(sums[i])}</b>
              </span>
            )}
          </Tooltip>
        )}
      </div>
      {cursor.announce && (
        <p className="sr-only" aria-live="polite">
          {i !== null ? tipText(i) : ""}
        </p>
      )}
    </div>
  );
}

/* ---------- Donut ---------- */

export function Donut({
  title,
  segments,
  format,
  center,
  centerLabel,
  size = 148,
}: {
  title: string;
  segments: { key: string; label: string; value: number; color: number }[];
  format: (n: number) => string;
  center: string;
  centerLabel: string;
  size?: number;
}) {
  const [active, setActive] = useState<string | null>(null);
  const sum = segments.reduce((a, s) => a + s.value, 0) || 1;
  const r = size / 2 - 10,
    stroke = 18;
  const circumference = 2 * Math.PI * r;
  const arcs: { segment: (typeof segments)[number]; length: number; offset: number }[] = [];
  let nextOffset = 0;
  for (const segment of segments) {
    const length = (segment.value / sum) * circumference;
    arcs.push({ segment, length, offset: nextOffset });
    nextOffset += length;
  }
  const id = useId();
  return (
    <div className="vz-donut flex flex-wrap items-center gap-[theme(--spacing-fixed-12)_theme(--spacing-fixed-18)] min-w-[0]">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-labelledby={`${id}-title`}>
        <title id={`${id}-title`}>{`${title}: ${segments.map((s) => `${s.label} ${format(s.value)}`).join(", ")}`}</title>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" className="vz-track stroke-surface" strokeWidth={stroke} />
        {arcs.map(({ segment: s, length, offset }) => {
          // A 2 px gap between segments (only when there is room).
          const gap = segments.length > 1 && length > 4 ? 2 : 0;
          return (
            <circle
              key={s.key}
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={SERIES[s.color]}
              strokeWidth={active === s.key ? stroke + 4 : stroke}
              strokeDasharray={`${Math.max(0, length - gap)} ${circumference}`}
              strokeDashoffset={-offset}
              transform={`rotate(-90 ${size / 2} ${size / 2})`}
              opacity={active && active !== s.key ? 0.45 : 1}
            />
          );
        })}
        <text x="50%" y="47%" textAnchor="middle" className="vz-donut-value fill-foreground text-[length:theme(--spacing-fixed-15)] [font-weight:620] [font-variant-numeric:tabular-nums]">
          {active ? format(segments.find((s) => s.key === active)?.value || 0) : center}
        </text>
        <text x="50%" y="61%" textAnchor="middle" className="vz-axis text-[length:theme(--spacing-fixed-11)] [font-variant-numeric:tabular-nums]">
          {active ? segments.find((s) => s.key === active)?.label.slice(0, 22) : centerLabel}
        </text>
      </svg>
      <ul className="vz-legend vertical">
        {segments.map((s) => (
          <li key={s.key}>
            <button type="button" onMouseEnter={() => setActive(s.key)} onMouseLeave={() => setActive(null)} onFocus={() => setActive(s.key)} onBlur={() => setActive(null)} onClick={() => setActive((a) => (a === s.key ? null : s.key))}>
              <i style={{ background: SERIES[s.color] }} aria-hidden />
              <span>{s.label}</span>
              <strong>{format(s.value)}</strong>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
