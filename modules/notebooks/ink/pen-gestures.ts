// Pen styles and the scratch-out gesture (#815). Loaded by the ink layer
// (modules/notebooks/ui/ink/ink-layer.tsx) with a dynamic import when an editor is
// there, so pages that only show ink do not carry it. Free of React and
// the DOM.
//
// Pen styles change only the pressures a stroke is stored with (modules/shared/ink/
// model.ts: x, y, pressure triples), so every version and every renderer
// (SVG, PDF, the server) draws them without knowing the style:
// - "fountain": the pen as before – the width follows the pen's pressure;
// - "ball": a ballpoint – one pressure for the whole stroke (constant
//   width, drawn as a line);
// - "brush": the pressure counts more, and the ends taper.
//
// Scratch-out: a fast zigzag written over strokes erases the strokes it
// covers (and itself) – conservative: enough quick turns back and forth
// along one axis, and only strokes lying for the most part inside the
// zigzag's band. A zigzag over nothing stays as ink.
import type { InkItem } from "@/modules/shared/ink/model";
import type { PenStyle } from "./presets";

type P = { x: number; y: number; p: number };
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const r2 = (n: number) => Math.round(n * 100) / 100;

// The pressures of a stroke drawn with a pen style; `width` is the line
// width in page units (the taper of a brush is about three widths long).
export function styledPressures<T extends P>(points: T[], style: PenStyle, width: number): T[] {
  if (style === "fountain" || !points.length) return points;
  if (style === "ball") return points.map((pt) => ({ ...pt, p: 0.5 }));
  // Brush: a steeper response to pressure, then the ends thin out.
  const along: number[] = [0];
  for (let i = 1; i < points.length; i++) along.push(along[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y));
  const total = along[along.length - 1];
  const taper = Math.max(width * 3, 2);
  return points.map((pt, i) => {
    const heavy = clamp01(0.5 + (pt.p - 0.5) * 1.8);
    const end = total > 0 ? Math.min(1, along[i] / taper, (total - along[i]) / taper) : 1;
    return { ...pt, p: r2(clamp01(heavy * (0.15 + 0.85 * Math.sqrt(Math.max(0, end))))) };
  });
}

// ---- Scratch-out ----

type XY = { x: number; y: number };
export const SCRATCH = {
  // Turns back and forth along the main axis (a "W" has three).
  minReversals: 4,
  // A leg must cover this share of the zigzag's length along its axis.
  legShare: 0.45,
  // The pen travels at least this many times the zigzag's length.
  minTravel: 3.5,
  // Fast: at most this long per leg on average (ms), and in all.
  maxLegMs: 260,
  maxMs: 2500,
  // Smallest zigzag (page units) – a tiny scribble is writing.
  minLength: 8,
  // A covered stroke has this share of its points inside the band.
  coverShare: 0.75,
};

// The zigzag's own frame: its main axis (principal component) and the band
// it sweeps (along the axis and across it).
function frame(points: XY[]) {
  const n = points.length;
  const cx = points.reduce((s, p) => s + p.x, 0) / n,
    cy = points.reduce((s, p) => s + p.y, 0) / n;
  let sxx = 0,
    syy = 0,
    sxy = 0;
  for (const p of points) {
    sxx += (p.x - cx) ** 2;
    syy += (p.y - cy) ** 2;
    sxy += (p.x - cx) * (p.y - cy);
  }
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const ux = Math.cos(angle),
    uy = Math.sin(angle);
  const u = (p: { x: number; y: number }) => (p.x - cx) * ux + (p.y - cy) * uy;
  const v = (p: { x: number; y: number }) => -(p.x - cx) * uy + (p.y - cy) * ux;
  const us = points.map(u),
    vs = points.map(v);
  return { u, v, us, minU: Math.min(...us), maxU: Math.max(...us), minV: Math.min(...vs), maxV: Math.max(...vs) };
}

// Whether a stroke is a scratch-out zigzag (by its shape and speed alone):
// its points and how long it took to draw (ms).
export function isScratchOut(points: XY[], ms: number): boolean {
  if (points.length < 12 || !(ms >= 0) || ms > SCRATCH.maxMs) return false;
  const f = frame(points);
  const length = f.maxU - f.minU;
  if (length < SCRATCH.minLength) return false;
  // Turns along the axis, with hysteresis: a leg counts once it went far enough.
  const leg = length * SCRATCH.legShare;
  let reversals = 0,
    dir = 0,
    hi = f.us[0],
    lo = f.us[0];
  for (const x of f.us) {
    if (dir >= 0) {
      hi = Math.max(hi, x);
      if (hi - x >= leg) {
        if (dir > 0) reversals++;
        dir = -1;
        lo = x;
        continue;
      }
    }
    if (dir <= 0) {
      lo = Math.min(lo, x);
      if (x - lo >= leg) {
        if (dir < 0) reversals++;
        dir = 1;
        hi = x;
      }
    }
  }
  if (reversals < SCRATCH.minReversals) return false;
  let travel = 0;
  for (let i = 1; i < points.length; i++) travel += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  if (travel < length * SCRATCH.minTravel) return false;
  return ms / (reversals + 1) <= SCRATCH.maxLegMs;
}

// The strokes (pen and highlighter) a zigzag covers: most of their points
// inside its band (with a margin of `pad` page units). Text and pictures
// are never taken.
export function scratchedItems(items: InkItem[], points: XY[], pad: number): string[] {
  if (points.length < 2) return [];
  const f = frame(points);
  const inside = (p: { x: number; y: number }) => {
    const a = f.u(p),
      b = f.v(p);
    return a >= f.minU - pad && a <= f.maxU + pad && b >= f.minV - pad && b <= f.maxV + pad;
  };
  const out: string[] = [];
  for (const item of items) {
    if (item.type !== "pen" && item.type !== "highlighter") continue;
    const pts = item.points;
    let count = 0,
      all = 0;
    for (let i = 0; i + 1 < pts.length; i += 3) {
      all++;
      if (inside({ x: pts[i], y: pts[i + 1] })) count++;
    }
    if (all && count / all >= SCRATCH.coverShare) out.push(item.id);
  }
  return out;
}

// The page after a scratch-out: the covered strokes gone, or null when the
// stroke is no scratch-out or covers nothing (it stays as ink).
export function scratchOut(items: InkItem[], points: XY[], ms: number, pad: number): InkItem[] | null {
  if (!isScratchOut(points, ms)) return null;
  const hit = new Set(scratchedItems(items, points, pad));
  if (!hit.size) return null;
  return items.filter((i) => !hit.has(i.id));
}
