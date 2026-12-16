import { isOneOf } from "@/modules/shared/is-one-of";
import type { JsonValue } from "@/modules/shared/json-value";
import { z } from "zod";
import { storedObject } from "@/modules/shared/stored-object";

// Paper of notebook sheets (modules/notebooks/notebook.ts): templates, sizes, colours and
// the lines and dots they consist of. Free of React and the DOM: the sheet
// view (SVG), the published page and the PDF export draw the same marks.
//
// Units are points (1/72 inch) like the ink on top (modules/notebooks/ink/README.md),
// origin top left, y down.

// The id form of a sheet: the server's and the one a device chose for the
// first sheet of a notebook made offline (modules/offline/client-ids.ts).
export const SHEET_ID = /^[\w-]{1,40}$/;

export const PAPER_TEMPLATES = ["blank", "lined-college", "lined-wide", "grid", "dotted", "cornell", "music"] as const;
// "custom": its own width and height (`custom`, points, portrait).
export const PAPER_SIZES = ["a4", "letter", "a5", "b5", "square", "widescreen", "custom"] as const;
export const PAPER_ORIENTATIONS = ["portrait", "landscape"] as const;
// Only "dark" is dark paper (the default black ink shows light on it).
export const PAPER_COLORS = ["light", "cream", "gray", "blue", "green", "dark"] as const;
export type PaperTemplate = (typeof PAPER_TEMPLATES)[number];
export type PaperSize = (typeof PAPER_SIZES)[number];
export type PaperOrientation = (typeof PAPER_ORIENTATIONS)[number];
export type PaperColor = (typeof PAPER_COLORS)[number];
// An own paper template (modules/notebooks/notebook-library.ts) on the paper: a picture
// or a PDF page under the ink instead of the template's lines, stretched to
// the sheet or tiled at its own size. `file` is the copy attached to the
// notebook page (so the paper stays when the template is deleted);
// `template` names the template it came from. Before the copy exists (a
// choice in the paper dialog) only `template` and `fit` are set; the server
// fills in the rest. Versions before own templates drop `image` and show
// `template` (the built-in template underneath, "blank" by default).
export const PAPER_FITS = ["stretch", "tile"] as const;
export type PaperFit = (typeof PAPER_FITS)[number];
export type PaperImage = {
  file?: string;
  template?: string;
  name?: string;
  kind?: "image" | "pdf";
  // Its own size in points (tiles; the proportions of the preview).
  width?: number;
  height?: number;
  fit: PaperFit;
};
// An own size (size "custom"): width and height in points, upright.
// Versions before 0.13.0 drop the sizes and colours they do not know and
// show the notebook's (or the default) instead.
export type PaperCustomSize = { width: number; height: number };
export const CUSTOM_SIZE_LIMITS = { min: 72, max: 2880 };
export type Paper = {
  template: PaperTemplate;
  size: PaperSize;
  orientation: PaperOrientation;
  color: PaperColor;
  image?: PaperImage | null;
  custom?: PaperCustomSize;
};
// A sheet's own choices; what it leaves out comes from the notebook
// (`image: null`: no own template on this sheet although the notebook has one).
export type PaperOverride = Partial<Paper>;

export const DEFAULT_PAPER: Paper = { template: "lined-college", size: "a4", orientation: "portrait", color: "light" };

export const MM = 72 / 25.4;
// Portrait sizes in points.
export const SHEET_SIZES = {
  a4: { width: 595.28, height: 841.89 },
  letter: { width: 612, height: 792 },
  a5: { width: 419.53, height: 595.28 },
  // ISO B5, 176 × 250 mm.
  b5: { width: 498.9, height: 708.66 },
  square: { width: 595.28, height: 595.28 },
  // 16:9 like a presentation (13.33 × 7.5 in), upright.
  widescreen: { width: 540, height: 960 },
} satisfies Record<Exclude<PaperSize, "custom">, { width: number; height: number }>;
// An own size as stored: points within the limits, two decimals.
export function cleanCustomSize(raw: JsonValue | undefined): PaperCustomSize | null {
  const value = storedObject.safeParse(raw).data;
  if (!value) return null;
  const w = Number(value.width),
    h = Number(value.height);
  if (!Number.isFinite(w) || !Number.isFinite(h)) return null;
  const clampSize = (n: number) => Math.round(Math.min(CUSTOM_SIZE_LIMITS.max, Math.max(CUSTOM_SIZE_LIMITS.min, n)) * 100) / 100;
  return { width: clampSize(w), height: clampSize(h) };
}
// Line spacing: college ruled 9/32 in (7.1 mm), wide ruled 11/32 in (8.7 mm).
export const RULING = { college: 20.25, wide: 24.75 };
export const GRID_STEP = 5 * MM;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function cleanPaperImage(raw: JsonValue | undefined): PaperImage | null {
  const value = storedObject.safeParse(raw).data;
  if (!value) return null;
  const fit: PaperFit = isOneOf(PAPER_FITS, value.fit) ? value.fit : "stretch";
  const out: PaperImage = { fit };
  const template = z.string().regex(UUID).safeParse(value.template).data;
  if (template) out.template = template.toLowerCase();
  const file = z.string().regex(UUID).safeParse(value.file).data;
  if (file) {
    const w = Number(value.width),
      h = Number(value.height);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w < 1 || h < 1) return null;
    out.file = file.toLowerCase();
    out.kind = value.kind === "pdf" ? "pdf" : "image";
    out.width = Math.round(Math.min(14400, w) * 100) / 100;
    out.height = Math.round(Math.min(14400, h) * 100) / 100;
    const name = z.string().safeParse(value.name).data?.trim();
    if (name) out.name = name.slice(0, 200);
  }
  return out.file || out.template ? out : null;
}
export function cleanPaper(raw: JsonValue | undefined): PaperOverride {
  const out: PaperOverride = {};
  const value = storedObject.safeParse(raw).data;
  if (!value) return out;
  if (value.image === null) out.image = null;
  else if (value.image !== undefined) {
    const image = cleanPaperImage(value.image);
    if (image) out.image = image;
  }
  if (isOneOf(PAPER_TEMPLATES, value.template)) out.template = value.template;
  if (isOneOf(PAPER_SIZES, value.size)) out.size = value.size;
  if (isOneOf(PAPER_ORIENTATIONS, value.orientation)) out.orientation = value.orientation;
  if (isOneOf(PAPER_COLORS, value.color)) out.color = value.color;
  // An own size needs its measures; without them the size is left out.
  if (out.size === "custom") {
    const custom = cleanCustomSize(value.custom);
    if (custom) out.custom = custom;
    else delete out.size;
  }
  return out;
}
export const fullPaper = (raw: JsonValue | undefined): Paper => ({ ...DEFAULT_PAPER, ...cleanPaper(raw) });
// The paper a sheet shows: its own choices over the notebook's.
export const effectivePaper = (defaults: Paper, override: PaperOverride | null | undefined): Paper => {
  const paper = { ...defaults, ...cleanPaper(override) };
  if (!paper.image) delete paper.image;
  if (paper.size !== "custom") delete paper.custom;
  return paper;
};
// The own template a sheet shows (a copy on the page), or null.
export const paperImageOf = (paper: Pick<Paper, "image">): (PaperImage & { file: string; width: number; height: number }) | null =>
  paper.image?.file && paper.image.width && paper.image.height ? { ...paper.image, file: paper.image.file, width: paper.image.width, height: paper.image.height } : null;
// Tiles of an own template on a sheet (page units): the whole sheet when
// stretched, its own size from the top left when tiled (at most 400).
export function paperImageTiles(image: Pick<PaperImage, "fit" | "width" | "height">, size: { width: number; height: number }) {
  if (image.fit !== "tile" || !image.width || !image.height) return [{ x: 0, y: 0, w: size.width, h: size.height }];
  const w = Math.max(image.width, size.width / 20),
    h = Math.max(image.height, size.height / 20);
  const out: { x: number; y: number; w: number; h: number }[] = [];
  for (let y = 0; y < size.height && out.length < 400; y += h) for (let x = 0; x < size.width && out.length < 400; x += w) out.push({ x: r2(x), y: r2(y), w: r2(w), h: r2(h) });
  return out;
}

export function paperSize(paper: Pick<Paper, "size" | "orientation" | "custom">) {
  const base = (paper.size === "custom" ? cleanCustomSize(paper.custom) : SHEET_SIZES[paper.size]) || SHEET_SIZES.a4;
  return paper.orientation === "landscape" ? { width: base.height, height: base.width } : { ...base };
}

export type PaperMark =
  | { type: "line"; x1: number; y1: number; x2: number; y2: number; width: number; color: string }
  | { type: "dot"; x: number; y: number; r: number; color: string };
export type PaperLayout = { width: number; height: number; background: string; marks: PaperMark[]; image?: PaperImage };

export const PAPER_TONES = {
  light: { background: "#ffffff", line: "#c9d6e8", margin: "#eaa9a9", grid: "#d9dfe7", dot: "#a9b2be", staff: "#8f98a3", text: "#1f1f1f" },
  cream: { background: "#fbf5e4", line: "#d6cba8", margin: "#e3a29a", grid: "#e4dabf", dot: "#b3a789", staff: "#988d72", text: "#1f1f1f" },
  gray: { background: "#eef0f2", line: "#c3ccd6", margin: "#e0a4a4", grid: "#d3d9e0", dot: "#9aa3ae", staff: "#868f9a", text: "#1f1f1f" },
  blue: { background: "#eaf2fb", line: "#b5c8e2", margin: "#e5a3a8", grid: "#c9d8ec", dot: "#93a7c2", staff: "#7f93ad", text: "#1f1f1f" },
  green: { background: "#ecf6ec", line: "#b9d3bd", margin: "#e2a6a0", grid: "#cde2cf", dot: "#97b09b", staff: "#7f9883", text: "#1f1f1f" },
  dark: { background: "#1f2125", line: "#3c424c", margin: "#6e3f43", grid: "#353a42", dot: "#5d6571", staff: "#6d7581", text: "#f1f3f5" },
} as const;

const r2 = (n: number) => Math.round(n * 100) / 100;
const line = (x1: number, y1: number, x2: number, y2: number, width: number, color: string): PaperMark => ({
  type: "line",
  x1: r2(x1),
  y1: r2(y1),
  x2: r2(x2),
  y2: r2(y2),
  width,
  color,
});

// Horizontal rules from `top` while they stay above `bottom`.
function rules(from: number, to: number, top: number, bottom: number, step: number, color: string) {
  const out: PaperMark[] = [];
  for (let y = top; y <= bottom + 0.01; y += step) out.push(line(from, y, to, y, 0.5, color));
  return out;
}

// The lines and dots of a template on a sheet of `size` (paper size by
// default; imported PDF pages bring their own).
export function paperLayout(paper: Paper, size = paperSize(paper)): PaperLayout {
  const tone = PAPER_TONES[paper.color] || PAPER_TONES.light;
  const { width: w, height: h } = size;
  const marks: PaperMark[] = [];
  // An own template replaces the lines.
  const own = paperImageOf(paper);
  if (own) return { width: w, height: h, background: tone.background, marks, image: own };
  switch (paper.template) {
    case "lined-college":
    case "lined-wide": {
      const step = paper.template === "lined-wide" ? RULING.wide : RULING.college;
      marks.push(...rules(0, w, 72, h - 36, step, tone.line));
      // The margin on the left.
      marks.push(line(90, 0, 90, h, 0.75, tone.margin));
      break;
    }
    case "grid": {
      const step = GRID_STEP;
      const ox = (w % step) / 2,
        oy = (h % step) / 2;
      for (let x = ox; x <= w + 0.01; x += step) marks.push(line(x, 0, x, h, 0.4, tone.grid));
      for (let y = oy; y <= h + 0.01; y += step) marks.push(line(0, y, w, y, 0.4, tone.grid));
      break;
    }
    case "dotted": {
      const step = GRID_STEP;
      const ox = (w % step) / 2 || step,
        oy = (h % step) / 2 || step;
      for (let y = oy + step; y < h - step / 2; y += step)
        for (let x = ox + step; x < w - step / 2; x += step) marks.push({ type: "dot", x: r2(x), y: r2(y), r: 0.8, color: tone.dot });
      break;
    }
    case "cornell": {
      // Title band at the top, cue column on the left, summary at the bottom.
      const header = 72,
        summary = h - Math.round(h * 0.18),
        cue = Math.round(w * 0.3);
      marks.push(...rules(0, w, header + RULING.college, summary - RULING.college / 2, RULING.college, tone.line));
      marks.push(line(0, header, w, header, 1, tone.staff));
      marks.push(line(0, summary, w, summary, 1, tone.staff));
      marks.push(line(cue, header, cue, summary, 1, tone.staff));
      break;
    }
    case "music": {
      const staves = h > w ? 12 : 8;
      const margin = 54,
        slot = (h - margin * 2) / staves;
      const gap = Math.min(5.5, (slot * 0.45) / 4);
      for (let s = 0; s < staves; s++) {
        const top = margin + s * slot + (slot - gap * 4) / 2;
        for (let l = 0; l < 5; l++) marks.push(line(36, top + l * gap, w - 36, top + l * gap, 0.6, tone.staff));
      }
      break;
    }
    default:
      break;
  }
  return { width: w, height: h, background: tone.background, marks };
}

// Paper of a drawing block in a document (modules/document-model/draw-block-node.ts): no
// margins, the background is the document's (transparent).
export function blockPaperLayout(kind: "blank" | "lined" | "grid", size: { width: number; height: number }): PaperLayout {
  const tone = PAPER_TONES.light;
  const marks: PaperMark[] = [];
  if (kind === "lined") marks.push(...rules(0, size.width, RULING.wide, size.height - 4, RULING.wide, tone.line));
  if (kind === "grid") {
    for (let x = GRID_STEP; x < size.width; x += GRID_STEP) marks.push(line(x, 0, x, size.height, 0.4, tone.grid));
    for (let y = GRID_STEP; y < size.height; y += GRID_STEP) marks.push(line(0, y, size.width, y, 0.4, tone.grid));
  }
  return { width: size.width, height: size.height, background: "transparent", marks };
}

// The marks as SVG elements (sheet view, published page, exports). An own
// template's picture is drawn when `imageHref` gives its address (PDF pages
// cannot be drawn in SVG: the sheet view and published pages draw those
// with pdf.js under the SVG).
export function paperSvg(layout: PaperLayout, { imageHref }: { imageHref?: (file: string) => string | null } = {}) {
  let out =
    layout.background === "transparent" ? "" : `<rect x="0" y="0" width="${r2(layout.width)}" height="${r2(layout.height)}" fill="${layout.background}"/>`;
  const href = layout.image?.file && layout.image.kind !== "pdf" ? imageHref?.(layout.image.file) : null;
  if (layout.image && href) {
    const safe = href.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
    for (const tile of paperImageTiles(layout.image, layout))
      out += `<image href="${safe}" x="${tile.x}" y="${tile.y}" width="${tile.w}" height="${tile.h}" preserveAspectRatio="none"/>`;
  }
  for (const s of layout.marks)
    out +=
      s.type === "line"
        ? `<line x1="${s.x1}" y1="${s.y1}" x2="${s.x2}" y2="${s.y2}" stroke="${s.color}" stroke-width="${s.width}"/>`
        : `<circle cx="${s.x}" cy="${s.y}" r="${s.r}" fill="${s.color}"/>`;
  return out;
}

// ---- Order of sheets ----

// Sheets of one notebook, and pages one PDF import may bring (checked by
// modules/notebooks/notebook.ts, shown before an upload by the notebook view).
export const MAX_SHEETS = 1000;
export const MAX_IMPORT_PAGES = 500;

// `ids` with `id` inserted after `after` (null: at the end).
export function insertAfter(ids: string[], id: string, after: string | null) {
  const list = ids.filter((x) => x !== id);
  const index = after === null ? -1 : list.indexOf(after);
  if (index < 0) return [...list, id];
  return [...list.slice(0, index + 1), id, ...list.slice(index + 1)];
}
// `ids` with `id` moved to position `to` (clamped).
export function moveTo(ids: string[], id: string, to: number) {
  if (!ids.includes(id)) return ids;
  const list = ids.filter((x) => x !== id);
  const index = Math.max(0, Math.min(list.length, Math.round(to)));
  return [...list.slice(0, index), id, ...list.slice(index)];
}
// Whether `next` holds exactly the sheets of `current` (a reorder, nothing lost).
export function sameSheets(current: string[], next: string[]) {
  if (current.length !== next.length || new Set(next).size !== next.length) return false;
  const known = new Set(current);
  return next.every((id) => known.has(id));
}
