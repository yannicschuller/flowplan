// Charts of a dashboard's tiles: one series, its values as text beside the
// marks (nobody points at a television), colours only where the model gives
// them. Bars are elements, lines and rings SVG.
import type { ChartPoint } from "../../types";
import { color } from "./blocks";
import { h, svg } from "./dom";

type Chart = { kind: string; points: ChartPoint[] };

export function chart({ kind, points }: Chart): HTMLElement | null {
  if (!points || !points.length) return h("div", "empty", "–");
  if (kind === "bar") return bars(points);
  if (kind === "horizontal") return horizontal(points);
  if (kind === "line") return line(points);
  if (kind === "donut") return donut(points);
  return null;
}
const range = (points: ChartPoint[]) => {
  const values = points.map((p) => p.value);
  const low = Math.min(0, ...values),
    high = Math.max(0, ...values);
  return { low, span: high - low || 1 };
};
// Every n-th label, so that they do not run into each other.
const every = (count: number, room: number) => Math.max(1, Math.ceil(count / room));
const mark = (p: ChartPoint) => `mark-${color(p.color) ? "c" : "a"} ${color(p.color)}`;

function bars(points: ChartPoint[]) {
  const { low, span } = range(points);
  const labels = every(points.length, 8);
  return h(
    "div",
    `bars${points.length > 12 ? " many" : ""}`,
    ...points.map((p, i) => {
      const bar = h("div", `bar ${mark(p)}`);
      bar.style.height = `${(Math.abs(p.value) / span) * 100}%`;
      bar.style.bottom = `${((Math.min(0, p.value) - low) / span) * 100}%`;
      const value = h("div", "value", points.length <= 12 ? p.text : "");
      value.style.bottom = `${((Math.max(0, p.value) - low) / span) * 100}%`;
      return h("div", "column", h("div", "plot", bar, value), h("div", "label", i % labels ? "" : p.label));
    }),
  );
}
function horizontal(points: ChartPoint[]) {
  const { low, span } = range(points);
  return h(
    "div",
    "rows",
    ...points.map((p) => {
      const bar = h("div", `bar ${mark(p)}`);
      bar.style.width = `${(Math.abs(p.value) / span) * 100}%`;
      bar.style.left = `${((Math.min(0, p.value) - low) / span) * 100}%`;
      return h("div", "row", h("div", "label", p.label), h("div", "plot", bar), h("div", "value", p.text));
    }),
  );
}
function line(points: ChartPoint[]) {
  const { low, span } = range(points);
  const x = (i: number) => (points.length > 1 ? (i / (points.length - 1)) * 100 : 50),
    y = (value: number) => 100 - ((value - low) / span) * 100;
  const path = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(2)} ${y(p.value).toFixed(2)}`).join("");
  const last = points[points.length - 1];
  const dot = h("div", "dot"),
    value = h("div", "value", last.text);
  dot.style.left = `${x(points.length - 1)}%`;
  dot.style.top = value.style.top = `${y(last.value)}%`;
  const labels = every(points.length, 6);
  return h(
    "div",
    "line",
    h("div", "plot", svg("svg", { viewBox: "0 0 100 100", preserveAspectRatio: "none" }, svg("path", { d: `${path}L${x(points.length - 1)} ${y(0)}L${x(0)} ${y(0)}Z`, class: "area" }), svg("path", { d: path, class: "stroke", "vector-effect": "non-scaling-stroke" })), dot, value),
    h("div", "labels", ...points.filter((_, i) => i % labels === 0).map((p) => h("span", "", p.label))),
  );
}
function donut(points: ChartPoint[]) {
  const shown = points.filter((p) => p.value > 0);
  const total = shown.reduce((sum, p) => sum + p.value, 0) || 1;
  const around = 2 * Math.PI * 40;
  let at = 0;
  const ring = svg("svg", { viewBox: "0 0 100 100", class: "ring" });
  for (const p of shown) {
    const length = (p.value / total) * around;
    // A gap between neighbours, never the whole of a small part.
    const gap = shown.length > 1 ? Math.min(1.6, length / 2) : 0;
    ring.appendChild(svg("circle", { cx: 50, cy: 50, r: 40, class: mark(p), "stroke-dasharray": `${length - gap} ${around - length + gap}`, "stroke-dashoffset": -at, transform: "rotate(-90 50 50)" }));
    at += length;
  }
  return h("div", "donut", ring, h("div", "legend", ...shown.map((p) => h("div", "entry", h("span", `swatch ${mark(p)}`), h("span", "label", p.label), h("span", "value", p.text)))));
}
