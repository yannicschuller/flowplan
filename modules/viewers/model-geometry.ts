// The arithmetic of the 3D viewer (#384, modules/viewers/ui/viewer3d): distances
// for the measuring tool, the size of the bounding box, the standard views
// and how far the camera stands to show the whole model. Pure, for the
// tests; the scene (modules/viewers/ui/viewer3d/scene.ts) applies it to three.js.
// Also the view cube and the dimension lines (#791).

export type Vec3 = [number, number, number];
export type Up = "y" | "z";

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const length = (v: Vec3) => Math.hypot(v[0], v[1], v[2]);
const normalize = (v: Vec3): Vec3 => {
  const l = length(v) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};

// The distance of two points in the model's units. `scale`: model units per
// scene unit, when the scene shows the model scaled (1: it does not).
export function measureDistance(a: Vec3, b: Vec3, scale = 1) {
  return length(sub(a, b)) * scale;
}

// The edges of the bounding box (width, depth, height in the model's axes).
export function boxSize(min: Vec3, max: Vec3): Vec3 {
  return [Math.max(0, max[0] - min[0]), Math.max(0, max[1] - min[1]), Math.max(0, max[2] - min[2])];
}
export const boxCenter = (min: Vec3, max: Vec3): Vec3 => [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
export const boxRadius = (min: Vec3, max: Vec3) => length(sub(max, min)) / 2;

// Significant digits that suit the size: 0.012 mm, 1.25 mm, 12.5 mm, 125 mm.
export function roundLength(value: number) {
  if (!Number.isFinite(value) || value === 0) return 0;
  const magnitude = Math.floor(Math.log10(Math.abs(value)));
  const decimals = Math.max(0, Math.min(6, 2 - magnitude));
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}
// A length with its unit, in the reader's notation ("12,5 mm", "12.5 mm").
export function formatLength(value: number, unit: string, locale = "en") {
  const rounded = roundLength(value);
  const text = rounded.toLocaleString(locale, { maximumFractionDigits: 6 });
  return unit ? `${text} ${unit}` : text;
}
// "30 × 20 × 10 mm", "120 × 80 mm" (the drawing viewer)
export function formatBox(size: readonly number[], unit: string, locale = "en") {
  const text = size.map((v) => roundLength(v).toLocaleString(locale, { maximumFractionDigits: 6 })).join(" × ");
  return unit ? `${text} ${unit}` : text;
}

// The view cube (#791): a direction is a key [right, front, up], each −1,
// 0 or 1 – a face (one non-zero), an edge (two) or a corner (three). The
// faces are the standard views; the isometric view is the corner front,
// right, top.
export type FaceView = "front" | "back" | "left" | "right" | "top" | "bottom";
export type StandardView = FaceView | "iso";
export type CubeKey = [number, number, number];
export const VIEW_KEYS = {
  front: [0, 1, 0],
  back: [0, -1, 0],
  left: [-1, 0, 0],
  right: [1, 0, 0],
  top: [0, 0, 1],
  bottom: [0, 0, -1],
  iso: [1, 1, 1],
} satisfies Record<StandardView, CubeKey>;
export const FACE_VIEWS: FaceView[] = ["front", "back", "left", "right", "top", "bottom"];

const dot = (v: Vec3, w: Vec3) => v[0] * w[0] + v[1] * w[1] + v[2] * w[2];
const vector = (coordinate: (i: number) => number): Vec3 => [coordinate(0), coordinate(1), coordinate(2)];
// +0 turns −0 into 0 (the tests compare exactly).
const combine = (a: Vec3, b: Vec3, c: Vec3, k: Vec3): Vec3 => vector((i) => k[0] * a[i] + k[1] * b[i] + k[2] * c[i] + 0);

// The model's right, front (where the camera of the front view stands) and
// up in its own axes. Z-up (CAD, STL, 3MF, STEP): the front looks along +Y
// (camera at −Y). Y-up (glTF, OBJ): the front looks along −Z (camera at +Z).
export function modelAxes(up: Up): { right: Vec3; front: Vec3; up: Vec3 } {
  return up === "z" ? { right: [1, 0, 0], front: [0, -1, 0], up: [0, 0, 1] } : { right: [1, 0, 0], front: [0, 0, 1], up: [0, 1, 0] };
}
const fromModel = (up: Up, r: number, f: number, u: number) => {
  const axes = modelAxes(up);
  return combine(axes.right, axes.front, axes.up, [r, f, u]);
};

// Where the camera looks from (a unit vector from the model's centre to
// the camera) and which way is up on the screen, for a direction of the
// view cube. Up on the screen is the model's up, except straight from
// above (the back at the top of the screen, as when tilting the front view
// down) and straight from below (the front at the top).
export function cubeDirection(key: CubeKey, up: Up) {
  const axes = modelAxes(up);
  const direction = normalize(fromModel(up, key[0], key[1], key[2]));
  const from = vector((i) => direction[i] + 0);
  if (key[0] === 0 && key[1] === 0) return { from, up: vector((i) => (key[2] > 0 ? -axes.front[i] : axes.front[i]) + 0) };
  return { from, up: axes.up };
}
// Where the camera looks from for a standard view (the faces and iso).
export function viewDirection(view: StandardView, up: Up): { from: Vec3; up: Vec3 } {
  return cubeDirection(VIEW_KEYS[view], up);
}
// The name of a cube direction: a standard view, or its faces joined
// ("front-right", "back-left-bottom").
export function cubeViewName(key: CubeKey): string {
  for (const [name, direction] of Object.entries(VIEW_KEYS)) if (direction.every((c, i) => c === key[i])) return name;
  const parts = [key[1] > 0 ? "front" : key[1] < 0 ? "back" : "", key[0] > 0 ? "right" : key[0] < 0 ? "left" : "", key[2] > 0 ? "top" : key[2] < 0 ? "bottom" : ""];
  return parts.filter(Boolean).join("-");
}

// The CSS transform of the view cube – a cube of DOM faces in CSS's axes
// (x right, y down, z towards the viewer), its front face towards the
// viewer and its top face up – for the camera's rotation `rows` (world →
// view in three.js's axes: x right, y up, z towards the viewer; row-major
// 3×3). Column-major 4×4, for matrix3d().
export function cubeMatrix(rows: number[], up: Up): number[] {
  const axes = modelAxes(up);
  // The cube's x, y and z in the model: right, down, front.
  const columns: Vec3[] = [axes.right, vector((i) => -axes.up[i]), axes.front];
  const out: number[] = [];
  for (const column of columns) {
    for (let i = 0; i < 3; i++) {
      const value = rows[i * 3] * column[0] + rows[i * 3 + 1] * column[1] + rows[i * 3 + 2] * column[2];
      // y points down in CSS.
      out.push(Math.round((i === 1 ? -value : value) * 1e5) / 1e5 + 0);
    }
    out.push(0);
  }
  out.push(0, 0, 0, 1);
  return out;
}

// A camera move between two directions (unit vectors from the centre) at
// progress t (0–1), the way the orbit turns: round the up axis and up or
// down, never through the model – from straight above to straight below
// over the front.
export function orbitDirection(a: Vec3, b: Vec3, t: number, up: Up): Vec3 {
  const axes = modelAxes(up);
  const angles = (v: Vec3) => ({ polar: Math.acos(Math.max(-1, Math.min(1, dot(v, axes.up)))), azimuth: Math.atan2(dot(v, axes.right), dot(v, axes.front)) });
  const pole = (v: Vec3) => Math.abs(dot(v, axes.up)) > 0.999999;
  const from = angles(a),
    to = angles(b);
  if (pole(a)) from.azimuth = pole(b) ? 0 : to.azimuth;
  if (pole(b)) to.azimuth = from.azimuth;
  let turn = to.azimuth - from.azimuth;
  if (turn > Math.PI) turn -= 2 * Math.PI;
  if (turn <= -Math.PI) turn += 2 * Math.PI;
  const polar = from.polar + (to.polar - from.polar) * t;
  const azimuth = from.azimuth + turn * t;
  const s = Math.sin(polar);
  return fromModel(up, s * Math.sin(azimuth), s * Math.cos(azimuth), Math.cos(polar));
}

// The dimension lines (#791) of a bounding box, as on a drawing: the width
// along the bottom front edge, the depth along the bottom right edge, the
// height up the front left edge – each a gap outside the box, with
// extension lines from the box and arrowheads at both ends. `label` is the
// middle of the line, where the value is shown. An edge of length 0 (a
// flat model) gets no line. That is for a camera in front and to the
// right; `side` moves the lines to the edges the camera sees (dimensionSide).
export type DimensionAxis = "width" | "depth" | "height";
export type DimensionLine = { axis: DimensionAxis; value: number; from: Vec3; to: Vec3; label: Vec3; segments: [Vec3, Vec3][] };
// Which side of the model the camera is on, for dimensionLines: right (1)
// or left (−1), front (1) or back (−1), and whether it looks more at the
// front or back than at a side.
export type DimensionSide = { right: 1 | -1; front: 1 | -1; frontish: boolean };
export function dimensionSide(from: Vec3, up: Up): DimensionSide {
  const axes = modelAxes(up);
  const r = dot(from, axes.right),
    f = dot(from, axes.front);
  return { right: r < 0 ? -1 : 1, front: f < 0 ? -1 : 1, frontish: Math.abs(f) >= Math.abs(r) - 1e-9 };
}
export function dimensionLines(min: Vec3, max: Vec3, up: Up, side: DimensionSide = { right: 1, front: 1, frontish: true }): DimensionLine[] {
  const axes = modelAxes(up);
  const directions = [axes.right, axes.front, axes.up];
  // The box in the model's right / front / up.
  const lo = directions.map((a) => Math.min(dot(min, a), dot(max, a)));
  const hi = directions.map((a) => Math.max(dot(min, a), dot(max, a)));
  const size = hi.map((h, i) => h - lo[i]);
  const largest = Math.max(...size) || 1;
  const gap = largest * 0.12;
  const over = gap * 0.35;
  const world = (p: Vec3) => fromModel(up, p[0], p[1], p[2]);
  // The camera's side of the box, and the other.
  const near = (i: number, sign: number) => (sign > 0 ? hi[i] : lo[i]);
  const r = near(0, side.right),
    f = near(1, side.front);
  const farR = near(0, -side.right),
    farF = near(1, -side.front);
  // The height on the silhouette: seen more from the front (or back) at the
  // far side's edge of the near face, moved out sideways; else at the far
  // edge of the near side, moved out to the back (or front).
  const height: [DimensionAxis, number, Vec3, Vec3, number, number] = side.frontish
    ? ["height", 2, [farR, f, lo[2]], [farR, f, hi[2]], 0, -side.right]
    : ["height", 2, [r, farF, lo[2]], [r, farF, hi[2]], 1, -side.front];
  // [axis, the index it runs along, start, end (right, front, up), the
  // index it is moved out along, and which way]
  const specs: [DimensionAxis, number, Vec3, Vec3, number, number][] = [
    ["width", 0, [lo[0], f, lo[2]], [hi[0], f, lo[2]], 1, side.front],
    ["depth", 1, [r, hi[1], lo[2]], [r, lo[1], lo[2]], 0, side.right],
    height,
  ];
  const lines: DimensionLine[] = [];
  for (const [axis, along, start, end, out, sign] of specs) {
    const value = size[along];
    if (!(value > 0)) continue;
    const shift = (p: Vec3, by: number) => vector((i) => (i === out ? p[i] + sign * by : p[i]));
    const a = shift(start, gap),
      b = shift(end, gap);
    const head = Math.min(largest * 0.05, value / 4);
    const wing = head * 0.35;
    const direction = end[along] >= start[along] ? 1 : -1;
    const arrow = (p: Vec3, way: number, side: number) => vector((i) => p[i] + (i === along ? way * head : 0) + (i === out ? side * wing : 0));
    const segments: [Vec3, Vec3][] = [
      // The extension lines, from the box to a little past the line.
      [start, shift(start, gap + over)],
      [end, shift(end, gap + over)],
      // The line and its arrowheads, pointing outwards.
      [a, b],
      [a, arrow(a, direction, 1)],
      [a, arrow(a, direction, -1)],
      [b, arrow(b, -direction, 1)],
      [b, arrow(b, -direction, -1)],
    ];
    lines.push({
      axis,
      value,
      from: world(a),
      to: world(b),
      label: world(vector((i) => (a[i] + b[i]) / 2)),
      segments: segments.map(([p, q]) => [world(p), world(q)]),
    });
  }
  return lines;
}

// How far from the centre a perspective camera stands so that a sphere of
// `radius` fits the view (vertical field of view `fovDeg`, width/height
// `aspect`) with a margin around it.
export function fitDistance(radius: number, fovDeg: number, aspect: number, margin = 1.15) {
  const r = radius > 0 && Number.isFinite(radius) ? radius : 1;
  const vertical = (fovDeg * Math.PI) / 360;
  const horizontal = Math.atan(Math.tan(vertical) * (aspect > 0 ? aspect : 1));
  return (r * margin) / Math.sin(Math.min(vertical, horizontal));
}

// Zoom buttons move the camera towards or away from the point it looks at;
// the distance stays between a hundredth and twenty times the fitted one.
export function zoomDistance(distance: number, direction: 1 | -1, fitted: number, step = 1.25) {
  const next = direction > 0 ? distance / step : distance * step;
  return Math.min(fitted * 20, Math.max(fitted / 100, next));
}

// The scale of a sprite that does not shrink with distance (three.js,
// sizeAttenuation off) for a height of `pixels` in a view `viewHeight`
// pixels tall.
export function screenScale(pixels: number, viewHeight: number, fovDeg: number) {
  return (pixels / Math.max(1, viewHeight)) * 2 * Math.tan((fovDeg * Math.PI) / 360);
}
