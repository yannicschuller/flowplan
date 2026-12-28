// The outlines of the shapes offered here, drawn for their size (so a round
// corner stays round), the room for text in them, lines and their ends.
// Other shapes of a file bring their outline along and are stretched.
import type { LineEl } from "./model";

type Adj = Record<string, number> | undefined;
const p = (...points: [number, number][]) => `M${points.map(([x, y]) => `${+x.toFixed(2)} ${+y.toFixed(2)}`).join("L")}Z`;
const mirrored = (w: number, points: [number, number][]) => points.map(([x, y]): [number, number] => [w - x, y]);
const turned = (points: [number, number][]) => points.map(([x, y]): [number, number] => [y, x]);
const arrow = (w: number, h: number, adj: Adj): [number, number][] => {
  const thick = ((adj?.adj1 ?? 50000) / 100000) * h,
    tip = Math.min(w, ((adj?.adj2 ?? 50000) / 100000) * Math.min(w, h));
  return [[0, (h - thick) / 2], [w - tip, (h - thick) / 2], [w - tip, 0], [w, h / 2], [w - tip, h], [w - tip, (h + thick) / 2], [0, (h + thick) / 2]];
};
const part = (adj: Adj, otherwise: number, ...names: string[]) => (names.map((n) => adj?.[n]).find((n) => n !== undefined) ?? otherwise) / 100000;
const round = (w: number, h: number, r: number) => `M${r} 0H${w - r}A${r} ${r} 0 0 1 ${w} ${r}V${h - r}A${r} ${r} 0 0 1 ${w - r} ${h}H${r}A${r} ${r} 0 0 1 0 ${h - r}V${r}A${r} ${r} 0 0 1 ${r} 0Z`;

type Outline = (w: number, h: number, adj: Adj) => string;
const BASIC = {
  rect: (w, h) => p([0, 0], [w, 0], [w, h], [0, h]),
  roundRect: (w, h, adj) => round(w, h, Math.min(0.5, part(adj, 16667, "adj")) * Math.min(w, h)),
  ellipse: (w, h) => `M0 ${h / 2}A${w / 2} ${h / 2} 0 0 1 ${w} ${h / 2}A${w / 2} ${h / 2} 0 0 1 0 ${h / 2}Z`,
  triangle: (w, h, adj) => p([part(adj, 50000, "adj") * w, 0], [w, h], [0, h]),
  rtTriangle: (w, h) => p([0, 0], [w, h], [0, h]),
  diamond: (w, h) => p([w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]),
  parallelogram: (w, h, adj) => {
    const a = Math.min(w, part(adj, 25000, "adj") * Math.min(w, h));
    return p([a, 0], [w, 0], [w - a, h], [0, h]);
  },
  hexagon: (w, h, adj) => {
    const a = Math.min(w / 2, part(adj, 25000, "adj") * Math.min(w, h));
    return p([a, 0], [w - a, 0], [w, h / 2], [w - a, h], [a, h], [0, h / 2]);
  },
  rightArrow: (w, h, adj) => p(...arrow(w, h, adj)),
  leftArrow: (w, h, adj) => p(...mirrored(w, arrow(w, h, adj))),
  downArrow: (w, h, adj) => p(...turned(arrow(h, w, adj))),
  upArrow: (w, h, adj) => p(...turned(mirrored(h, arrow(h, w, adj)))),
  leftRightArrow: (w, h, adj) => {
    const thick = part(adj, 50000, "adj1") * h,
      tip = Math.min(w / 2, part(adj, 50000, "adj2") * Math.min(w, h)),
      a = (h - thick) / 2,
      b = (h + thick) / 2;
    return p([0, h / 2], [tip, 0], [tip, a], [w - tip, a], [w - tip, 0], [w, h / 2], [w - tip, h], [w - tip, b], [tip, b], [tip, h]);
  },
  homePlate: (w, h, adj) => {
    const a = Math.min(w, part(adj, 50000, "adj") * Math.min(w, h));
    return p([0, 0], [w - a, 0], [w, h / 2], [w - a, h], [0, h]);
  },
  chevron: (w, h, adj) => {
    const a = Math.min(w, part(adj, 50000, "adj") * Math.min(w, h));
    return p([0, 0], [w - a, 0], [w, h / 2], [w - a, h], [0, h], [a, h / 2]);
  },
  star5: (w, h) =>
    p(
      ...Array.from({ length: 10 }, (_, i): [number, number] => {
        const r = i % 2 ? 0.382 : 1,
          a = (i * Math.PI) / 5;
        return [(w / 2) * (1 + (Math.sin(a) * r) / 0.951), (h / 1.809) * (1 - Math.cos(a) * r)];
      }),
    ),
  mathPlus: (w, h) => {
    const t = Math.min(w, h) * 0.118,
      x = w * 0.133,
      y = h * 0.133,
      a = w / 2,
      b = h / 2;
    return p([x, b - t], [a - t, b - t], [a - t, y], [a + t, y], [a + t, b - t], [w - x, b - t], [w - x, b + t], [a + t, b + t], [a + t, h - y], [a - t, h - y], [a - t, b + t], [x, b + t]);
  },
  wedgeRoundRectCallout: (w, h, adj) => {
    const r = Math.min(0.5, part(adj, 16667, "adj3")) * Math.min(w, h),
      x = w / 2 + part(adj, -20833, "adj1") * w,
      y = h / 2 + part(adj, 62500, "adj2") * h;
    const left = x < w / 2 ? w / 6 : (w * 7) / 12,
      tail: [string, string] = y >= h ? ["", `L${left + w / 4} ${h}L${x} ${y}L${left} ${h}`] : [`L${left} 0L${x} ${y}L${left + w / 4} 0`, ""];
    return `M${r} 0${tail[0]}L${w - r} 0A${r} ${r} 0 0 1 ${w} ${r}L${w} ${h - r}A${r} ${r} 0 0 1 ${w - r} ${h}${tail[1]}L${r} ${h}A${r} ${r} 0 0 1 0 ${h - r}L0 ${r}A${r} ${r} 0 0 1 ${r} 0Z`;
  },
} satisfies Record<string, Outline>;
// More of what files have.
const star = (points: number, inner: number) => (w: number, h: number) =>
  p(
    ...Array.from({ length: points * 2 }, (_, i): [number, number] => {
      const r = i % 2 ? inner : 1,
        a = (i * Math.PI) / points;
      return [(w / 2) * (1 + Math.sin(a) * r), (h / 2) * (1 - Math.cos(a) * r)];
    }),
  );
// Corners cut or rounded: top left, top right, bottom right, bottom left.
const corners = (curved: boolean, which: [number, number, number, number]) => (w: number, h: number, adj: Adj) => {
  const [a, b, c, d] = which.map((n) => n * Math.min(0.5, part(adj, 16667, "adj", "adj1")) * Math.min(w, h)),
    to = (r: number, x: number, y: number) => (curved && r ? `A${r} ${r} 0 0 1 ${x} ${y}` : `L${x} ${y}`);
  return `M${a} 0L${w - b} 0${to(b, w, b)}L${w} ${h - c}${to(c, w - c, h)}L${d} ${h}${to(d, 0, h - d)}L0 ${a}${to(a, a, 0)}Z`;
};
const MORE = {
  trapezoid: (w, h, adj) => {
    const a = Math.min(w / 2, part(adj, 25000, "adj") * Math.min(w, h));
    return p([a, 0], [w - a, 0], [w, h], [0, h]);
  },
  octagon: (w, h, adj) => {
    const a = Math.min(0.5, part(adj, 29289, "adj")) * Math.min(w, h);
    return p([a, 0], [w - a, 0], [w, a], [w, h - a], [w - a, h], [a, h], [0, h - a], [0, a]);
  },
  pentagon: (w, h) => p([w / 2, 0], [w, h * 0.382], [w * 0.809, h], [w * 0.191, h], [0, h * 0.382]),
  plus: (w, h, adj) => {
    const a = Math.min(0.5, part(adj, 25000, "adj")) * Math.min(w, h);
    return p([a, 0], [w - a, 0], [w - a, a], [w, a], [w, h - a], [w - a, h - a], [w - a, h], [a, h], [a, h - a], [0, h - a], [0, a], [a, a]);
  },
  donut: (w, h, adj) => {
    const a = Math.min(0.5, part(adj, 25000, "adj")) * Math.min(w, h),
      x = w / 2 - a,
      y = h / 2 - a;
    return `${BASIC.ellipse(w, h)}M${a} ${h / 2}A${x} ${y} 0 0 0 ${w - a} ${h / 2}A${x} ${y} 0 0 0 ${a} ${h / 2}Z`;
  },
  frame: (w, h, adj) => {
    const a = Math.min(0.5, part(adj, 12500, "adj1")) * Math.min(w, h);
    return `${BASIC.rect(w, h)}M${a} ${a}V${h - a}H${w - a}V${a}Z`;
  },
  can: (w, h, adj) => {
    const r = Math.min(h / 4, (part(adj, 25000, "adj") * Math.min(w, h)) / 2);
    return `M0 ${r}A${w / 2} ${r} 0 0 1 ${w} ${r}V${h - r}A${w / 2} ${r} 0 0 1 0 ${h - r}ZM${w} ${r}A${w / 2} ${r} 0 0 1 0 ${r}`;
  },
  heart: (w, h) => `M${w / 2} ${h / 4}C${w * 0.708} ${-h * 0.333} ${w * 1.51} ${h / 4} ${w / 2} ${h}C${-w * 0.51} ${h / 4} ${w * 0.292} ${-h * 0.333} ${w / 2} ${h / 4}Z`,
  cloud: (w, h) => {
    const around: [number, number][] = [[0.09, 0.36], [0.32, 0.12], [0.52, 0.08], [0.69, 0.05], [0.89, 0.13], [0.98, 0.42], [0.87, 0.7], [0.65, 0.9], [0.38, 0.93], [0.13, 0.84], [0.03, 0.6]];
    return `M${around.map(([x, y]) => `${x * w} ${y * h}`).reduce((path, to) => `${path}A${w * 0.14} ${h * 0.17} 0 0 1 ${to}`)}A${w * 0.14} ${h * 0.17} 0 0 1 ${around[0][0] * w} ${around[0][1] * h}Z`;
  },
  star4: star(4, 0.25),
  star6: star(6, 0.577),
  star8: star(8, 0.765),
  star12: star(12, 0.75),
  star16: star(16, 0.75),
  star24: star(24, 0.75),
  gear6: star(6, 0.78),
  gear9: star(9, 0.82),
  irregularSeal1: star(11, 0.62),
  irregularSeal2: star(12, 0.62),
  wedgeRectCallout: (w, h, adj) => BASIC.wedgeRoundRectCallout(w, h, { adj1: -20833, adj2: 62500, ...adj, adj3: 0 }),
  wedgeEllipseCallout: (w, h, adj) => {
    const x = w / 2 + part(adj, -20833, "adj1") * w,
      y = h / 2 + part(adj, 62500, "adj2") * h,
      a = Math.atan2(y - h / 2, x - w / 2),
      at = (t: number) => `${(w / 2) * (1 + Math.cos(t))} ${(h / 2) * (1 + Math.sin(t))}`;
    return `M${at(a + 0.2)}A${w / 2} ${h / 2} 0 1 1 ${at(a - 0.2)}L${x} ${y}Z`;
  },
  round1Rect: corners(true, [0, 1, 0, 0]),
  round2SameRect: corners(true, [1, 1, 0, 0]),
  round2DiagRect: corners(true, [1, 0, 1, 0]),
  snip1Rect: corners(false, [0, 1, 0, 0]),
  snip2SameRect: corners(false, [1, 1, 0, 0]),
  snip2DiagRect: corners(false, [0, 1, 0, 1]),
  flowChartTerminator: (w, h) => round(w, h, Math.min(w, h) / 2),
  flowChartDocument: (w, h) => `M0 0H${w}V${h * 0.8}C${w / 2} ${h * 0.8} ${w / 2} ${h * 1.1} 0 ${h * 0.93}Z`,
  flowChartManualOperation: (w, h) => p([0, 0], [w, 0], [w * 0.8, h], [w * 0.2, h]),
  flowChartMerge: (w, h) => p([0, 0], [w, 0], [w / 2, h]),
  flowChartInputOutput: (w, h) => p([w / 5, 0], [w, 0], [w * 0.8, h], [0, h]),
} satisfies Record<string, Outline>;
const OUTLINES = new Map<string, Outline>([...Object.entries(BASIC), ...Object.entries(MORE)]);
const SAME = { flowChartProcess: "rect", flowChartPredefinedProcess: "rect", flowChartInternalStorage: "rect", flowChartAlternateProcess: "roundRect", flowChartDecision: "diamond", flowChartConnector: "ellipse", flowChartPreparation: "hexagon", flowChartExtract: "triangle", flowChartMagneticDisk: "can", cloudCallout: "cloud", mathMinus: "rect", bevel: "rect", foldedCorner: "rect", plaque: "roundRect" };
for (const [name, like] of Object.entries(SAME)) {
  const known = OUTLINES.get(like);
  if (known) OUTLINES.set(name, known);
}

// The shapes of the menu.
export const FIGURES = ["rect", "roundRect", "ellipse", "triangle", "diamond", "parallelogram", "hexagon", "rightArrow", "leftArrow", "upArrow", "downArrow", "leftRightArrow", "chevron", "homePlate", "star5", "wedgeRoundRectCallout"] as const;
export const outline = (prst: string, w: number, h: number, adj?: Adj): string | null => OUTLINES.get(prst)?.(Math.max(0.1, w), Math.max(0.1, h), adj) ?? null;

// The part of a shape its text stands in, as shares of left, top, right, bottom.
export function textRoom(prst: string, w: number, h: number, adj?: Adj): [number, number, number, number] {
  const side = Math.min(w, h) / (w || 1);
  if (prst === "chevron") return [part(adj, 50000, "adj") * side, 0, part(adj, 50000, "adj") * side, 0];
  if (prst === "homePlate") return [0, 0, (part(adj, 50000, "adj") * side) / 2, 0];
  if (prst === "can") return [0, 0.2, 0, 0];
  if (prst === "ellipse" || /^(cloud|heart|donut|gear|flowChartConnector|wedgeEllipse)/.test(prst)) return [0.146, 0.146, 0.146, 0.146];
  if (prst === "diamond" || prst === "flowChartDecision") return [0.25, 0.25, 0.25, 0.25];
  if (prst === "triangle") return [0.25, 0.5, 0.25, 0];
  if (prst === "star5") return [0.31, 0.38, 0.31, 0.24];
  if (prst === "hexagon") return [0.12, 0.12, 0.12, 0.12];
  if (prst === "roundRect") {
    const r = Math.min(0.5, part(adj, 16667, "adj")) * Math.min(w, h) * 0.293;
    return [r / (w || 1), r / (h || 1), r / (w || 1), r / (h || 1)];
  }
  return [0, 0, 0, 0];
}

// Lines in shares of their width as PowerPoint draws them.
const DASHES = new Map([
  ["dash", [4, 3]],
  ["sysDash", [3, 1]],
  ["dot", [1, 3]],
  ["sysDot", [1, 1]],
  ["lgDash", [8, 3]],
  ["dashDot", [4, 3, 1, 3]],
  ["lgDashDot", [8, 3, 1, 3]],
  ["lgDashDotDot", [8, 3, 1, 3, 1, 3]],
  ["sysDashDot", [3, 1, 1, 1]],
  ["sysDashDotDot", [3, 1, 1, 1, 1, 1]],
]);
export const dashes = (kind: string | undefined, width: number) =>
  kind
    ? DASHES.get(kind)
        ?.map((n) => +(n * width).toFixed(2))
        .join(" ")
    : undefined;

type Point = [number, number];
// From where to where a line goes, in its own box.
export function lineEnds(el: Pick<LineEl, "w" | "h" | "fh" | "fv">): [Point, Point] {
  const [x1, x2] = el.fh ? [el.w, 0] : [0, el.w],
    [y1, y2] = el.fv ? [el.h, 0] : [0, el.h];
  return [[x1, y1], [x2, y2]];
}
type LinePath = { d: string; ends: { at: Point; angle: number }[] };
export function linePath(el: LineEl): LinePath {
  const [[x1, y1], [x2, y2]] = lineEnds(el);
  const angle = (a: Point, b: Point) => (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
  const mx = (x1 + x2) / 2;
  if (el.prst.startsWith("bentConnector") && el.prst !== "bentConnector2") return { d: `M${x1} ${y1}H${mx}V${y2}H${x2}`, ends: [{ at: [x1, y1], angle: x1 < x2 ? 180 : 0 }, { at: [x2, y2], angle: x1 < x2 ? 0 : 180 }] };
  if (el.prst === "bentConnector2") return { d: `M${x1} ${y1}H${x2}V${y2}`, ends: [{ at: [x1, y1], angle: x1 < x2 ? 180 : 0 }, { at: [x2, y2], angle: y1 < y2 ? 90 : -90 }] };
  if (el.prst.startsWith("curvedConnector")) return { d: `M${x1} ${y1}C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}`, ends: [{ at: [x1, y1], angle: x1 < x2 ? 180 : 0 }, { at: [x2, y2], angle: x1 < x2 ? 0 : 180 }] };
  return { d: `M${x1} ${y1}L${x2} ${y2}`, ends: [{ at: [x1, y1], angle: angle([x2, y2], [x1, y1]) }, { at: [x2, y2], angle: angle([x1, y1], [x2, y2]) }] };
}
// The end of a line, its tip at 0/0 and pointing right; sizes in line widths.
type EndPath = { d: string; open?: boolean };
export function endPath(type: string): EndPath {
  if (type === "oval") return { d: "M-1.5 0A1.5 1.5 0 0 1 1.5 0A1.5 1.5 0 0 1 -1.5 0Z" };
  if (type === "diamond") return { d: "M-1.5 0L0 -1.5L1.5 0L0 1.5Z" };
  if (type === "arrow") return { d: "M-2.6 -1.7L0 0L-2.6 1.7", open: true };
  if (type === "stealth") return { d: "M0 0L-3 -1.5L-2 0L-3 1.5Z" };
  return { d: "M0 0L-3 -1.5L-3 1.5Z" };
}
