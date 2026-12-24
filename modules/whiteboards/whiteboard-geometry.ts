// Geometry of whiteboard items, free of React: used by the board
// (modules/whiteboards/ui/render.tsx) and by the server (modules/whiteboards/whiteboard-svg.ts).
import { connectorPoint, endAnchor, type AnchorSide, type ConnectorEnd, type Point, type ShapeKind, type WhiteboardItem } from "./whiteboard-model";
import { cableRoute } from "./whiteboard-rack";

// Outline of a shape in a w×h box, as an SVG path.
export function shapePath(kind: ShapeKind = "rectangle", w: number, h: number) {
  switch (kind) {
    case "ellipse":
      return `M ${w / 2} 0 A ${w / 2} ${h / 2} 0 1 1 ${w / 2 - 0.01} 0 Z`;
    case "triangle":
      return `M ${w / 2} 0 L ${w} ${h} L 0 ${h} Z`;
    case "diamond":
      return `M ${w / 2} 0 L ${w} ${h / 2} L ${w / 2} ${h} L 0 ${h / 2} Z`;
    case "hexagon":
      return `M ${w * 0.25} 0 L ${w * 0.75} 0 L ${w} ${h / 2} L ${w * 0.75} ${h} L ${w * 0.25} ${h} L 0 ${h / 2} Z`;
    case "parallelogram":
      return `M ${w * 0.2} 0 L ${w} 0 L ${w * 0.8} ${h} L 0 ${h} Z`;
    case "arrow":
      return `M 0 ${h * 0.3} L ${w * 0.6} ${h * 0.3} L ${w * 0.6} 0 L ${w} ${h / 2} L ${w * 0.6} ${h} L ${w * 0.6} ${h * 0.7} L 0 ${h * 0.7} Z`;
    case "star": {
      const points: string[] = [];
      for (let i = 0; i < 10; i++) {
        const angle = -Math.PI / 2 + (i * Math.PI) / 5,
          r = i % 2 ? 0.4 : 1;
        points.push(
          `${w / 2 + (Math.cos(angle) * r * w) / 2} ${h / 2 + (Math.sin(angle) * r * h) / 2}`,
        );
      }
      return `M ${points.join(" L ")} Z`;
    }
    case "cloud":
      return `M ${w * 0.25} ${h * 0.8} C ${w * 0.02} ${h * 0.8} ${w * 0.02} ${h * 0.45} ${w * 0.22} ${h * 0.45} C ${w * 0.2} ${h * 0.12} ${w * 0.55} ${h * 0.05} ${w * 0.62} ${h * 0.3} C ${w * 0.8} ${h * 0.15} ${w * 0.98} ${h * 0.35} ${w * 0.88} ${h * 0.52} C ${w * 1.02} ${h * 0.62} ${w * 0.92} ${h * 0.85} ${w * 0.75} ${h * 0.8} Z`;
    case "rounded": {
      const r = Math.min(16, w / 4, h / 4);
      return `M ${r} 0 H ${w - r} Q ${w} 0 ${w} ${r} V ${h - r} Q ${w} ${h} ${w - r} ${h} H ${r} Q 0 ${h} 0 ${h - r} V ${r} Q 0 0 ${r} 0 Z`;
    }
    default:
      return `M 0 0 H ${w} V ${h} H 0 Z`;
  }
}
// Route of a connector between its two ends.
export function connectorGeometry(
  item: WhiteboardItem,
  items: Map<string, WhiteboardItem>,
) {
  const isCable = item.cable || item.from?.port || item.to?.port;
  if (item.route === "elbow" && !isCable) {
    // Elbows leave and enter the shapes at right angles to their sides, so
    // the arrowhead points into the shape (#942).
    return elbowRoute(item.from, item.to, items);
  }
  const rawA = connectorPoint(item.from, items),
    rawB = connectorPoint(item.to, items);
  const a = connectorPoint(item.from, items, rawB),
    b = connectorPoint(item.to, items, rawA);
  let d: string;
  let endDir: Point, startDir: Point;
  // Cables between racks run along the racks' cable channels (#90).
  const routed = isCable ? cableRoute(item, items, a, b) : null;
  if (routed) {
    d = routed;
    endDir = { x: 1, y: 0 };
    startDir = { x: -1, y: 0 };
  } else if (item.route === "elbow" || (isCable && !item.route)) {
    const mx = (a.x + b.x) / 2;
    d = `M ${a.x} ${a.y} H ${mx} V ${b.y} H ${b.x}`;
    endDir = { x: Math.sign(b.x - mx) || 1, y: 0 };
    startDir = { x: Math.sign(a.x - mx) || -1, y: 0 };
  } else if (item.mindLine) {
    // Lines of mind maps stay in the gap between two levels, however far
    // apart the topics are: the tangents reach to the middle of the gap only.
    const down = endAnchor(item.from)?.side === "bottom";
    const mx = (a.x + b.x) / 2,
      my = (a.y + b.y) / 2;
    d = down ? `M ${a.x} ${a.y} C ${a.x} ${my} ${b.x} ${my} ${b.x} ${b.y}` : `M ${a.x} ${a.y} C ${mx} ${a.y} ${mx} ${b.y} ${b.x} ${b.y}`;
    endDir = down ? { x: 0, y: 1 } : { x: Math.sign(b.x - a.x) || 1, y: 0 };
    startDir = { x: -endDir.x || 0, y: -endDir.y || 0 };
  } else if (item.route === "curved" && (fixedSide(item.from, items) || fixedSide(item.to, items))) {
    // A fixed end leaves its side at a right angle (#942); a floating one
    // keeps the horizontal tangent of before.
    const reach = Math.max(30, Math.hypot(b.x - a.x, b.y - a.y) / 2);
    const sa = fixedSide(item.from, items) || { x: Math.sign(b.x - a.x) || 1, y: 0 },
      sb = fixedSide(item.to, items) || { x: -(Math.sign(b.x - a.x) || 1), y: 0 };
    d = `M ${a.x} ${a.y} C ${a.x + sa.x * reach} ${a.y + sa.y * reach} ${b.x + sb.x * reach} ${b.y + sb.y * reach} ${b.x} ${b.y}`;
    endDir = { x: -sb.x || 0, y: -sb.y || 0 };
    startDir = { x: -sa.x || 0, y: -sa.y || 0 };
  } else if (item.route === "curved") {
    const dx = (b.x - a.x) / 2;
    d = `M ${a.x} ${a.y} C ${a.x + dx} ${a.y} ${b.x - dx} ${b.y} ${b.x} ${b.y}`;
    endDir = { x: Math.sign(b.x - a.x) || 1, y: 0 };
    startDir = { x: -(Math.sign(b.x - a.x) || 1), y: 0 };
  } else {
    d = `M ${a.x} ${a.y} L ${b.x} ${b.y}`;
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    endDir = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
    startDir = { x: -endDir.x, y: -endDir.y };
  }
  return { a, b, d, endDir, startDir };
}
// The unit vector pointing out of a box side.
export const sideVector = (side: AnchorSide): Point =>
  side === "top" ? { x: 0, y: -1 } : side === "bottom" ? { x: 0, y: 1 } : side === "left" ? { x: -1, y: 0 } : { x: 1, y: 0 };
// The outward side of a fixed end on an element (#942); null when it floats,
// is loose or sits on a port.
function fixedSide(end: ConnectorEnd | undefined, items: Map<string, WhiteboardItem>): Point | null {
  const target = end?.id ? items.get(end.id) : undefined;
  if (!target || target.type === "connector" || end?.port) return null;
  const anchor = endAnchor(end);
  return anchor ? sideVector(anchor.side) : null;
}
// The side of a connector end an elbow leaves through, as the unit vector
// pointing out of the shape: the side of the shape facing `other` (relative
// to the shape's size), for a loose end the main direction towards `other`.
function elbowSide(end: ConnectorEnd | undefined, items: Map<string, WhiteboardItem>, other: Point): Point {
  const target = end?.id ? items.get(end.id) : undefined;
  // A fixed end leaves through the side it is fixed to (#942).
  const fixed = fixedSide(end, items);
  if (fixed) return fixed;
  const self = connectorPoint(end, items);
  const dx = other.x - self.x,
    dy = other.y - self.y;
  const hasBounds = target && target.type !== "connector";
  const rx = hasBounds ? Math.max(1, target.w / 2) : 1,
    ry = hasBounds ? Math.max(1, target.h / 2) : 1;
  return Math.abs(dx) / rx >= Math.abs(dy) / ry ? { x: Math.sign(dx) || 1, y: 0 } : { x: 0, y: Math.sign(dy) || 1 };
}
// Where an attached end sits on the side it leaves through: the outline
// straight out from the shape's middle (the middle of a box's side, the
// vertex of a diamond, the top of a circle).
function elbowAnchor(end: ConnectorEnd | undefined, items: Map<string, WhiteboardItem>, side: Point): Point {
  const target = end?.id ? items.get(end.id) : undefined;
  if (!end || !target || target.type === "connector") return { x: end?.x ?? 0, y: end?.y ?? 0 };
  if (fixedSide(end, items)) return connectorPoint(end, items);
  const c = { x: target.x + target.w / 2, y: target.y + target.h / 2 };
  return connectorPoint(end, items, { x: c.x + side.x, y: c.y + side.y });
}
// How far an elbow runs straight out of a shape before it turns.
const ELBOW_OUT = 24;
// An orthogonal route between two connector ends (#942): it leaves `from`
// perpendicular to its side and enters `to` perpendicular to its side.
// endDir is the direction of travel at the end (the arrowhead points into
// the shape), startDir the opposite of the travel at the start.
export function elbowRoute(from: ConnectorEnd | undefined, to: ConnectorEnd | undefined, items: Map<string, WhiteboardItem>) {
  const rawA = connectorPoint(from, items),
    rawB = connectorPoint(to, items);
  const sa = elbowSide(from, items, rawB),
    sb = elbowSide(to, items, rawA);
  const a = elbowAnchor(from, items, sa),
    b = elbowAnchor(to, items, sb);
  const points: Point[] = [a];
  const go = (x: number, y: number) => points.push({ x, y });
  const M = ELBOW_OUT;
  if (sa.x && sb.x) {
    if (sa.x === -sb.x && sa.x * (b.x - a.x) > 0) {
      // Facing sides: across in the middle.
      const mx = (a.x + b.x) / 2;
      go(mx, a.y);
      go(mx, b.y);
    } else if (sa.x === sb.x) {
      // The same side: around the outside.
      const x = sa.x > 0 ? Math.max(a.x, b.x) + M : Math.min(a.x, b.x) - M;
      go(x, a.y);
      go(x, b.y);
    } else {
      // Facing away: out, across in the middle, back in.
      const my = (a.y + b.y) / 2;
      go(a.x + sa.x * M, a.y);
      go(a.x + sa.x * M, my);
      go(b.x + sb.x * M, my);
      go(b.x + sb.x * M, b.y);
    }
  } else if (sa.y && sb.y) {
    if (sa.y === -sb.y && sa.y * (b.y - a.y) > 0) {
      const my = (a.y + b.y) / 2;
      go(a.x, my);
      go(b.x, my);
    } else if (sa.y === sb.y) {
      const y = sa.y > 0 ? Math.max(a.y, b.y) + M : Math.min(a.y, b.y) - M;
      go(a.x, y);
      go(b.x, y);
    } else {
      const mx = (a.x + b.x) / 2;
      go(a.x, a.y + sa.y * M);
      go(mx, a.y + sa.y * M);
      go(mx, b.y + sb.y * M);
      go(b.x, b.y + sb.y * M);
    }
  } else if (sa.x) {
    // Out sideways, in from above or below: one corner when it fits.
    if (sa.x * (b.x - a.x) > 0 && sb.y * (a.y - b.y) > 0) go(b.x, a.y);
    else {
      go(a.x + sa.x * M, a.y);
      go(a.x + sa.x * M, b.y + sb.y * M);
      go(b.x, b.y + sb.y * M);
    }
  } else if (sa.y * (b.y - a.y) > 0 && sb.x * (a.x - b.x) > 0) go(a.x, b.y);
  else {
    go(a.x, a.y + sa.y * M);
    go(b.x + sb.x * M, a.y + sa.y * M);
    go(b.x + sb.x * M, b.y);
  }
  points.push(b);
  // Corners on a straight run (facing sides at the same height) go.
  for (let i = points.length - 2; i > 0; i--) {
    const [p, q, s] = [points[i - 1], points[i], points[i + 1]];
    if ((p.x === q.x && q.x === s.x) || (p.y === q.y && q.y === s.y)) points.splice(i, 1);
  }
  const r = (v: number) => Math.round(v * 100) / 100;
  let d = `M ${r(a.x)} ${r(a.y)}`;
  for (let i = 1; i < points.length; i++) {
    const p = points[i],
      q = points[i - 1];
    if (p.x === q.x && p.y === q.y) continue;
    d += p.y === q.y ? ` H ${r(p.x)}` : p.x === q.x ? ` V ${r(p.y)}` : ` L ${r(p.x)} ${r(p.y)}`;
  }
  return { a, b, d, endDir: { x: -sb.x || 0, y: -sb.y || 0 }, startDir: { x: -sa.x || 0, y: -sa.y || 0 } };
}

// The view that shows `items` whole (a board opening, "Alles anzeigen"): in
// the middle of the canvas below the title card (`head`), at most 200 %.
// `toolbar` is the tool bar on the left, in the canvas's own pixels: only
// when an element would lie under it do they get the room beside it (#1585).
const FIT_MARGIN = 60,
  FIT_TOOLBAR_GAP = 16;
export function fitContentView(
  items: WhiteboardItem[],
  size: { width: number; height: number },
  { head = 0, toolbar = null }: { head?: number; toolbar?: { top: number; right: number; bottom: number } | null } = {},
) {
  const map = new Map(items.map((i) => [i.id, i]));
  const box = contentBounds(items, map);
  if (!box) return null;
  const fit = (left: number) => {
    const zoom = Math.max(0.1, Math.min(2, (size.width - left - FIT_MARGIN) / box.w, (size.height - head - FIT_MARGIN * 2) / box.h));
    return {
      zoom,
      x: box.x + box.w / 2 - (size.width + left - FIT_MARGIN) / zoom / 2,
      y: box.y + box.h / 2 - (size.height + head) / zoom / 2,
    };
  };
  const view = fit(FIT_MARGIN);
  if (!toolbar) return view;
  const left = Math.max(FIT_MARGIN, toolbar.right + FIT_TOOLBAR_GAP);
  const covered = items.some((item) => {
    const b = contentBounds([item], map);
    return (
      !!b &&
      (b.x - view.x) * view.zoom < left &&
      (b.y - view.y) * view.zoom < toolbar.bottom + FIT_TOOLBAR_GAP &&
      (b.y + b.h - view.y) * view.zoom > toolbar.top - FIT_TOOLBAR_GAP
    );
  });
  return covered ? fit(left) : view;
}

export function contentBounds(
  items: WhiteboardItem[],
  map: Map<string, WhiteboardItem>,
) {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const item of items) {
    let box = { x: item.x, y: item.y, w: item.w, h: item.h };
    if (item.type === "connector") {
      const { a, b } = connectorGeometry(item, map);
      box = {
        x: Math.min(a.x, b.x),
        y: Math.min(a.y, b.y),
        w: Math.abs(a.x - b.x),
        h: Math.abs(a.y - b.y),
      };
    }
    if (item.type === "frame") box = { ...box, y: box.y - 30, h: box.h + 30 };
    minX = Math.min(minX, box.x);
    minY = Math.min(minY, box.y);
    maxX = Math.max(maxX, box.x + box.w);
    maxY = Math.max(maxY, box.y + box.h);
  }
  return Number.isFinite(minX)
    ? { x: minX, y: minY, w: maxX - minX, h: maxY - minY }
    : null;
}

// "100 %" in the bar (#1544): the middle of the canvas stays where it is, as
// with + and −. If nothing would be in view there (zoomed out, the middle
// can lie between the elements), it goes to the nearest element.
export function actualSizeView(view: { x: number; y: number; zoom: number }, size: { width: number; height: number }, items: WhiteboardItem[]) {
  const middle = { x: view.x + size.width / view.zoom / 2, y: view.y + size.height / view.zoom / 2 };
  const around = (x: number, y: number) => ({ x: x - size.width / 2, y: y - size.height / 2, zoom: 1 });
  const map = new Map(items.map((item) => [item.id, item]));
  let nearest: { away: number; x: number; y: number } | null = null;
  for (const item of items) {
    const box = contentBounds([item], map);
    if (!box) continue;
    const dx = Math.max(box.x - middle.x, 0, middle.x - box.x - box.w);
    const dy = Math.max(box.y - middle.y, 0, middle.y - box.y - box.h);
    if (dx < size.width / 2 && dy < size.height / 2) return around(middle.x, middle.y);
    const away = Math.hypot(dx, dy);
    if (!nearest || away < nearest.away) nearest = { away, x: box.x + box.w / 2, y: box.y + box.h / 2 };
  }
  return nearest ? around(nearest.x, nearest.y) : around(middle.x, middle.y);
}

// ---------- Connector labels (#1053) ----------
// A connector's text sits centred on its line, half way along the route, on
// a pill of the canvas colour (modules/whiteboards/ui/render.tsx,
// app/whiteboard-board.css; white in the exports, whose sheet is white):
// the pill covers the line behind the text, with room around the letters,
// so line and text never touch – straight, elbow or curved, at any zoom
// (the pill is part of the drawing and scales with it). Before, the label's
// box hung from the line's middle with its text at the top of the box, so
// the line ran through the bottom of the letters.
export const CONNECTOR_LABEL = {
  // The board's font size of a connector's text, its line height and the
  // width the text wraps at.
  fontSize: 13,
  lineHeight: 1.3,
  width: 160,
  // The pill's room around the text, left/right and top/bottom.
  padX: 4,
  padY: 2,
  // The box is never lower than before (one line).
  minHeight: 28,
} as const;

// A point half way along an SVG path of the connectors' own commands
// (absolute M, L, H, V, C, Q, Z – what connectorGeometry, elbowRoute and
// cableRoute write); null for anything else or an empty path.
export function pathMidpoint(d: string): Point | null {
  const tokens = d.match(/[A-Za-z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi);
  if (!tokens?.length) return null;
  const points: Point[] = [];
  let cmd = "",
    i = 0,
    cur: Point = { x: 0, y: 0 },
    start: Point = { x: 0, y: 0 };
  const num = () => {
    const v = Number(tokens[i++]);
    if (!Number.isFinite(v)) throw new Error("path");
    return v;
  };
  // Curves become short straight pieces: plenty for the middle of a label.
  const STEPS = 24;
  try {
    while (i < tokens.length) {
      if (/[A-Za-z]/.test(tokens[i])) cmd = tokens[i++];
      switch (cmd) {
        case "M":
          cur = { x: num(), y: num() };
          start = cur;
          points.push(cur);
          // Further pairs after M are lines.
          cmd = "L";
          break;
        case "L":
          cur = { x: num(), y: num() };
          points.push(cur);
          break;
        case "H":
          cur = { x: num(), y: cur.y };
          points.push(cur);
          break;
        case "V":
          cur = { x: cur.x, y: num() };
          points.push(cur);
          break;
        case "C": {
          const p0 = cur,
            p1 = { x: num(), y: num() },
            p2 = { x: num(), y: num() },
            p3 = { x: num(), y: num() };
          for (let s = 1; s <= STEPS; s++) {
            const t = s / STEPS,
              u = 1 - t;
            points.push({
              x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
              y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
            });
          }
          cur = p3;
          break;
        }
        case "Q": {
          const p0 = cur,
            p1 = { x: num(), y: num() },
            p2 = { x: num(), y: num() };
          for (let s = 1; s <= STEPS; s++) {
            const t = s / STEPS,
              u = 1 - t;
            points.push({ x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x, y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y });
          }
          cur = p2;
          break;
        }
        case "Z":
        case "z":
          cur = start;
          points.push(cur);
          break;
        default:
          // Relative or other commands: not ours.
          return null;
      }
    }
  } catch {
    return null;
  }
  if (!points.length) return null;
  let total = 0;
  for (let k = 1; k < points.length; k++) total += Math.hypot(points[k].x - points[k - 1].x, points[k].y - points[k - 1].y);
  if (!(total > 0)) return { ...points[0] };
  let half = total / 2;
  for (let k = 1; k < points.length; k++) {
    const p = points[k - 1],
      q = points[k];
    const len = Math.hypot(q.x - p.x, q.y - p.y);
    if (len >= half && len > 0) {
      const t = half / len;
      return { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t };
    }
    half -= len;
  }
  return { ...points[points.length - 1] };
}

// How many lines a label takes in `width` (an estimate on the safe side:
// a wide average letter, CJK and emoji a full em), at least one.
export function connectorLabelLines(text: string, width: number = CONNECTOR_LABEL.width): number {
  const room = Math.max(1, width - CONNECTOR_LABEL.padX * 2);
  let lines = 0;
  for (const paragraph of text.split("\n")) {
    let em = 0;
    for (const ch of paragraph) em += (ch.codePointAt(0) ?? 0) >= 0x2e80 ? 1 : 0.62;
    lines += Math.max(1, Math.ceil((em * CONNECTOR_LABEL.fontSize) / room));
  }
  return Math.max(1, lines);
}

// The box (world coordinates) a connector's label is drawn in and edited
// in: centred on the middle of the route, as high as its lines plus the
// pill's room. The pill itself is as small as its text and centred in the
// box (CSS), so a generous estimate costs nothing.
type ConnectorLabelBox = { x: number; y: number; w: number; h: number; cx: number; cy: number };
export function connectorLabelBox(
  geometry: { a: Point; b: Point; d: string },
  text: string,
): ConnectorLabelBox {
  const mid = pathMidpoint(geometry.d) ?? { x: (geometry.a.x + geometry.b.x) / 2, y: (geometry.a.y + geometry.b.y) / 2 };
  const w = CONNECTOR_LABEL.width;
  const h = Math.max(
    CONNECTOR_LABEL.minHeight,
    Math.ceil(connectorLabelLines(text, w) * CONNECTOR_LABEL.fontSize * CONNECTOR_LABEL.lineHeight + CONNECTOR_LABEL.padY * 2 + 6),
  );
  return { x: mid.x - w / 2, y: mid.y - h / 2, w, h, cx: mid.x, cy: mid.y };
}
