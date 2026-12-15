// Writes ink into a copy of a PDF as vector graphics on top of each page
// ("Download with annotations"). The original bytes are not changed; the
// result is a new PDF with the same pages. Pen strokes with pressure become
// filled outlines, other strokes lines with round ends, the highlighter a
// translucent multiply layer under the ink, text in the nearest standard
// PDF font of its face (modules/shared/ink/fonts.ts: Helvetica, Times, Courier – also
// bold, italic), aligned, underlined and spaced as on the page.
import { z } from "zod";
import {
  LineCapStyle,
  LineJoinStyle,
  PDFDocument,
  PDFName,
  beginText,
  clip,
  closePath,
  concatTransformationMatrix,
  drawObject,
  drawSvgPath,
  endPath,
  endText,
  fill,
  lineTo,
  moveTo,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  rgb,
  setFillingColor,
  setFontAndSize,
  setGraphicsState,
  setLineCap,
  setLineJoin,
  setDashPattern,
  setLineWidth,
  setStrokingColor,
  setTextMatrix,
  showText,
  stroke,
  type PDFFont,
  type PDFImage,
  type PDFOperator,
  type PDFPage,
  type PDFRef,
} from "pdf-lib";
import { viewToPdfMatrix, type Matrix } from "@/modules/shared/ink/coords";
import { penPolygons } from "../pen-outline";
import { lineWidth, strokeOutline, strokePoints, variesInWidth } from "./geometry";
import type { InkDoc, InkImage, InkItem, InkStroke, InkText } from "@/modules/shared/ink/model";
import { fullBox, imageCentre } from "./image";
import { builtinSticker, shapePaint } from "./stickers";
import { splitHighlights } from "./svg";
import { HIGHLIGHTER_OPACITY } from "./presets";
import { inkPdfFont, type InkPdfFont } from "@/modules/shared/ink/fonts";
import { baselineY, textAnchorX } from "./text-style";
import { dashArray, shapeParts, SHAPE_FILL_OPACITY, type XY } from "@/modules/shared/ink/shapes";

const color = (hex: string) => rgb(parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255);
const n = (v: number) => Math.round(v * 100) / 100;

type ColorMap = Record<string, string>;
const mapped = (hex: string, map?: ColorMap) => color(map?.[hex] || hex);

function strokeOps(item: InkStroke, map?: ColorMap): PDFOperator[] {
  const points = strokePoints(item);
  if (!points.length) return [];
  if (variesInWidth(item)) {
    // Discs and bands, one fill (non-zero): their union (modules/notebooks/pen-outline.ts).
    const polys = penPolygons(strokeOutline(points, item.width));
    return [
      setFillingColor(mapped(item.color, map)),
      ...polys.flatMap((poly) => [moveTo(n(poly[0][0]), n(poly[0][1])), ...poly.slice(1).map(([x, y]) => lineTo(n(x), n(y))), closePath()]),
      fill(),
    ];
  }
  const path = points.length === 1 ? [points[0], { ...points[0], x: points[0].x + 0.01 }] : points;
  return [
    setStrokingColor(mapped(item.color, map)),
    setLineWidth(n(lineWidth(item))),
    setLineCap(LineCapStyle.Round),
    setLineJoin(LineJoinStyle.Round),
    moveTo(n(path[0].x), n(path[0].y)),
    ...path.slice(1).map((p) => lineTo(n(p.x), n(p.y))),
    stroke(),
  ];
}

// A shape: its fill (translucent, `fillState`), the outline with its
// dashes, arrow heads solid.
function figureOps(item: InkStroke, fillState: PDFName | null, map?: ColorMap): PDFOperator[] {
  const figure = item.shape!;
  const { body, closed, heads } = shapeParts(figure, item.width);
  if (!body.length) return [];
  const path = (list: XY[], close: boolean) => [moveTo(n(list[0].x), n(list[0].y)), ...list.slice(1).map((p) => lineTo(n(p.x), n(p.y))), ...(close ? [closePath()] : [])];
  const ops: PDFOperator[] = [];
  if (closed && figure.fill && fillState)
    ops.push(pushGraphicsState(), setGraphicsState(fillState), setFillingColor(mapped(figure.fill, map)), ...path(body, true), fill(), popGraphicsState());
  const width = lineWidth(item);
  const dash = dashArray(figure.dash, width);
  ops.push(setStrokingColor(mapped(item.color, map)), setLineWidth(n(width)), setLineCap(LineCapStyle.Round), setLineJoin(LineJoinStyle.Round));
  if (dash) ops.push(setDashPattern(dash, 0));
  ops.push(...path(body, closed), stroke());
  if (dash) ops.push(setDashPattern([], 0));
  for (const head of heads) ops.push(...path(head, false), stroke());
  return ops;
}

// Characters the standard fonts (WinAnsi) cannot show become "?".
function encodable(font: PDFFont, text: string) {
  let out = "";
  for (const ch of text) {
    try {
      font.encodeText(ch);
      out += ch;
    } catch {
      out += "?";
    }
  }
  return out;
}
// Each line at its place in the box (alignment: modules/notebooks/ink/text-style.ts,
// measured with the font's own widths), underlined with a thin bar.
function textOps(item: InkText, font: PDFFont, fontName: PDFName, map?: ColorMap): PDFOperator[] {
  const ops: PDFOperator[] = [setFillingColor(mapped(item.color, map))];
  // The page system has y downwards: the text matrix turns the glyphs upright.
  // Turned text (rotation, clockwise on the page) turns around its top left.
  const a = ((item.rotation || 0) * Math.PI) / 180;
  const cos = Math.cos(a),
    sin = Math.sin(a);
  // A point `along` the line and `down` from the box's top left, turned.
  const at = (along: number, down: number) => ({ x: item.x + along * cos - down * sin, y: item.y + along * sin + down * cos });
  const anchor = textAnchorX(item) - item.x;
  item.text.split("\n").forEach((line, i) => {
    if (!line) return;
    const shown = encodable(font, line);
    const width = font.widthOfTextAtSize(shown, item.size);
    const start = anchor - (item.align === "center" ? width / 2 : item.align === "right" ? width : 0);
    const down = baselineY(item, i) - item.y;
    const p = at(start, down);
    ops.push(beginText(), setFontAndSize(fontName, item.size), setTextMatrix(cos, sin, sin, -cos, n(p.x), n(p.y)), showText(font.encodeText(shown)), endText());
    if (item.underline) {
      const top = down + item.size * 0.1,
        bottom = top + Math.max(0.4, item.size * 0.06);
      const corners = [at(start, top), at(start + width, top), at(start + width, bottom), at(start, bottom)];
      ops.push(moveTo(n(corners[0].x), n(corners[0].y)), ...corners.slice(1).map((c) => lineTo(n(c.x), n(c.y))), closePath(), fill());
    }
  });
  return ops;
}

export class InkExportError extends Error {}
const loadFailure = z.custom<{ message?: unknown }>((value) => z.util.isObject(value) || Array.isArray(value) || z.function().safeParse(value).success);

// The bytes of a picture's file as PNG or JPEG (other types are converted
// by the caller, e.g. through a canvas in the browser); `orientation` is the
// EXIF orientation of a JPEG still to apply (1: none). null: not available.
export type InkImageBytes = { bytes: Uint8Array | ArrayBuffer; type: "png" | "jpg"; orientation?: number };
export type InkImageLoader = (file: string) => Promise<InkImageBytes | null>;
// Resources shared by the pages of one PDF (fonts, highlighter and shape
// fill state, pictures – each file embedded once).
export type InkPdfContext = {
  pdf: PDFDocument;
  fonts: Partial<Record<InkPdfFont, PDFFont>>;
  highlighter: PDFRef | null;
  fillOpacityState?: PDFRef | null;
  loadImage?: InkImageLoader;
  images: Map<string, Promise<{ image: PDFImage; orientation: number } | null>>;
  alphas: Map<number, PDFRef>;
};
export const inkPdfContext = (pdf: PDFDocument, { loadImage }: { loadImage?: InkImageLoader } = {}): InkPdfContext => ({
  pdf,
  fonts: {},
  highlighter: null,
  fillOpacityState: null,
  loadImage,
  images: new Map(),
  alphas: new Map(),
});

// (o11, o12, o13, o21, o22, o23): where a point (a, b) of the stored JPEG
// (0–1, b down) is shown, per EXIF orientation.
const ORIENT = Object.fromEntries<Matrix>([
  [1, [1, 0, 0, 0, 1, 0]],
  [2, [-1, 0, 1, 0, 1, 0]],
  [3, [-1, 0, 1, 0, -1, 1]],
  [4, [1, 0, 0, 0, -1, 1]],
  [5, [0, 1, 0, 1, 0, 0]],
  [6, [0, -1, 1, 1, 0, 0]],
  [7, [0, -1, 1, -1, 0, 1]],
  [8, [0, 1, 0, -1, 0, 1]],
]);
const matrixValue = (value: number) => n(value) || 0;
// The matrix that puts an image XObject (unit square, y up) into the box
// (page units, y down), turned by the EXIF orientation.
export function imageMatrix(box: { x: number; y: number; w: number; h: number }, orientation = 1): Matrix {
  const [o11, o12, o13, o21, o22, o23] = ORIENT[orientation] || ORIENT[1];
  return [
    matrixValue(box.w * o11),
    matrixValue(box.h * o21),
    matrixValue(-box.w * o12),
    matrixValue(-box.h * o22),
    matrixValue(box.x + box.w * (o12 + o13)),
    matrixValue(box.y + box.h * (o22 + o23)),
  ];
}
// Turning around the centre (degrees clockwise, page units y down).
function rotation(item: InkImage): Matrix | null {
  if (!item.rotation) return null;
  const a = (item.rotation * Math.PI) / 180,
    c = Math.cos(a),
    s = Math.sin(a);
  const { x: cx, y: cy } = imageCentre(item);
  return [c, s, -s, c, cx - c * cx + s * cy, cy - s * cx - c * cy];
}
function alphaState(context: InkPdfContext, page: PDFPage, opacity: number) {
  const key = Math.round(opacity * 100);
  let ref = context.alphas.get(key);
  if (!ref) {
    ref = context.pdf.context.register(context.pdf.context.obj({ Type: "ExtGState", CA: key / 100, ca: key / 100 }));
    context.alphas.set(key, ref);
  }
  return page.node.newExtGState(`FlowplanInkAlpha${key}`, ref);
}
async function embedded(context: InkPdfContext, file: string) {
  if (!context.loadImage) return null;
  if (!context.images.has(file))
    context.images.set(
      file,
      context
        .loadImage(file)
        .then(async (loaded) => {
          if (!loaded) return null;
          const image = loaded.type === "png" ? await context.pdf.embedPng(loaded.bytes) : await context.pdf.embedJpg(loaded.bytes);
          return { image, orientation: loaded.orientation || 1 };
        })
        .catch(() => {
          console.debug("Ink image could not be loaded or embedded");
          return null;
        }),
    );
  return context.images.get(file)!;
}
async function imageOps(context: InkPdfContext, page: PDFPage, item: InkImage): Promise<PDFOperator[]> {
  const ops: PDFOperator[] = [pushGraphicsState()];
  const turn = rotation(item);
  if (turn) ops.push(concatTransformationMatrix(...turn));
  if (item.opacity !== undefined && item.opacity < 1) ops.push(setGraphicsState(alphaState(context, page, item.opacity)));
  const sticker = builtinSticker(item.sticker);
  if (sticker) {
    ops.push(concatTransformationMatrix(n(item.w / 100), 0, 0, n(-item.h / 100), n(item.x), n(item.y)), setLineJoin(LineJoinStyle.Round));
    for (const stickerPath of sticker.shapes) {
      const fill = shapePaint(sticker, stickerPath.fill, item.color);
      const line = shapePaint(sticker, stickerPath.stroke, item.color);
      ops.push(
        ...drawSvgPath(stickerPath.d, {
          x: 0,
          y: 0,
          scale: 1,
          color: fill ? color(fill) : undefined,
          borderColor: line ? color(line) : undefined,
          borderWidth: line ? stickerPath.width || 1 : 0,
          borderLineCap: LineCapStyle.Round,
          graphicsState: stickerPath.opacity !== undefined ? alphaState(context, page, stickerPath.opacity) : undefined,
        }),
      );
    }
  } else {
    const found = item.file ? await embedded(context, item.file) : null;
    // The shown part only.
    ops.push(rectangle(n(item.x), n(item.y), n(item.w), n(item.h)), clip(), endPath());
    if (found) {
      const name = page.node.newXObject("FlowplanInkImage", found.image.ref);
      ops.push(concatTransformationMatrix(...imageMatrix(fullBox(item), found.orientation)), drawObject(name));
    } else
      ops.push(
        setFillingColor(rgb(0.91, 0.93, 0.94)),
        rectangle(n(item.x), n(item.y), n(item.w), n(item.h)),
        fill(),
      );
  }
  ops.push(popGraphicsState());
  return ops;
}
// The standard fonts' names are pdf-lib's StandardFonts values.
function fontKey(face: InkPdfFont) {
  if (face === "Helvetica") return "FlowplanInkFont";
  if (face === "Times-Roman") return "FlowplanInkSerif";
  if (face === "Courier") return "FlowplanInkMono";
  return `FlowplanInk${face.replace(/-/g, "")}`;
}

// Draws ink onto a page; `matrix` takes page units (top left, y down) to
// the page's PDF user space. `colors` swaps ink colours (dark paper).
export async function drawInk(context: InkPdfContext, page: PDFPage, items: InkItem[], matrix: Matrix, colors?: ColorMap) {
  if (!items.length) return;
  const ops: PDFOperator[] = [pushGraphicsState(), concatTransformationMatrix(...matrix)];
  // Highlighter under the ink – those above a picture in order, multiplied over it.
  const under = splitHighlights(items);
  const highlights = items.filter((i, index): i is InkStroke => i.type === "highlighter" && index < under);
  let highlightName: PDFName | null = null;
  const highlightState = () => {
    context.highlighter ??= context.pdf.context.register(
      context.pdf.context.obj({ Type: "ExtGState", CA: HIGHLIGHTER_OPACITY, ca: HIGHLIGHTER_OPACITY, BM: "Multiply" }),
    );
    return (highlightName ??= page.node.newExtGState("FlowplanInkHighlight", context.highlighter));
  };
  if (highlights.length) ops.push(pushGraphicsState(), setGraphicsState(highlightState()), ...highlights.flatMap((h) => strokeOps(h, colors)), popGraphicsState());
  const fontNames: Partial<Record<InkPdfFont, PDFName>> = {};
  let fillState: PDFName | null = null;
  if (items.some((i) => i.type === "pen" && i.shape?.fill)) {
    context.fillOpacityState ??= context.pdf.context.register(context.pdf.context.obj({ Type: "ExtGState", ca: SHAPE_FILL_OPACITY }));
    fillState = page.node.newExtGState("FlowplanInkShapeFill", context.fillOpacityState);
  }
  for (const [index, item] of items.entries()) {
    if (item.type === "highlighter" && index >= under) ops.push(pushGraphicsState(), setGraphicsState(highlightState()), ...strokeOps(item, colors), popGraphicsState());
    else if (item.type === "image") ops.push(...(await imageOps(context, page, item)));
    else if (item.type === "pen" && item.shape) ops.push(...figureOps(item, fillState, colors));
    else if (item.type === "pen") ops.push(...strokeOps(item, colors));
    else if (item.type === "text") {
      const face = inkPdfFont(item.font, { bold: item.bold, italic: item.italic });
      const font = (context.fonts[face] ??= await context.pdf.embedFont(face));
      const fontName = (fontNames[face] ??= page.node.newFontDictionary(fontKey(face), font.ref));
      ops.push(...textOps(item, font, fontName, colors));
    }
  }
  ops.push(popGraphicsState());
  page.pushOperators(...ops);
}

// The matrix of a page as shown (rotation, crop box): what pdf.js shows at
// scale 1 is where the ink was drawn.
export const shownPageMatrix = (page: PDFPage) => viewToPdfMatrix(page.getRotation().angle, page.getCropBox());

// The PDF with the ink of `doc` (page keys "1", "2", … = page numbers).
export async function flattenInk(original: Uint8Array | ArrayBuffer, doc: InkDoc): Promise<Uint8Array> {
  let pdf: PDFDocument;
  try {
    pdf = await PDFDocument.load(original, { updateMetadata: false });
  } catch (error) {
    // Encrypted (password-protected) PDFs cannot be written again.
    const message = error instanceof Error ? error.message : loadFailure.safeParse(error).data?.message;
    throw new InkExportError(/encrypt/i.test(String(message)) ? "encrypted" : "unreadable");
  }
  const pages = pdf.getPages();
  const context = inkPdfContext(pdf);
  for (const [key, items] of Object.entries(doc.pages)) {
    const index = Number(key) - 1;
    const page = pages[index];
    if (!page || !Number.isInteger(index) || !items.length) continue;
    await drawInk(context, page, items, shownPageMatrix(page));
  }
  return pdf.save();
}
