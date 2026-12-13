// A notebook as PDF: one page per sheet – the imported PDF page (copied with
// its vectors and text) or the paper drawn as vectors – with the ink on top
// as vectors (modules/notebooks/ink/pdf-export.ts). Runs in the browser ("Export as PDF")
// and on the server (Markdown export), with pdf-lib.
import { exportSheetPaper } from "../sheet-paper";
import {
  LineCapStyle,
  PDFDocument,
  closePath,
  concatTransformationMatrix,
  fill,
  lineTo,
  moveTo,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  setFillingColor,
  setLineCap,
  setLineWidth,
  setStrokingColor,
  stroke,
  type PDFEmbeddedPage,
  type PDFOperator,
} from "pdf-lib";
import type { Matrix, PageSize } from "@/modules/shared/ink/coords";
import type { InkDoc, InkItem } from "@/modules/shared/ink/model";
import { paperImageTiles, paperLayout, type Paper, type PaperLayout, type PaperOverride } from "@/modules/shared/notebook-paper";
import { drawInk, inkPdfContext, shownPageMatrix, type InkImageLoader } from "./pdf-export";
import { DARK_INK } from "./svg";

export type NotebookPdfSheet = {
  size: PageSize;
  // Paper drawn under the ink (null: none, e.g. a PDF background).
  paper: PaperLayout | null;
  dark?: boolean;
  // Page `page` (from 1) of the PDF `file` as background.
  background?: { file: string; page: number } | null;
  items: InkItem[];
};

// The pages of a notebook as stored (modules/notebooks/notebook.ts NotebookSheetData).
export function notebookPdfSheets(
  defaults: Paper,
  sheets: { id: string; paper: PaperOverride; background: { file: string; page: number; width: number; height: number } | null; ink: InkDoc }[],
): NotebookPdfSheet[] {
  return sheets.map((sheet) => {
    const { paper, size } = exportSheetPaper(defaults, sheet);
    return {
      size,
      paper: paperLayout(paper, size),
      dark: paper.color === "dark",
      background: sheet.background ? { file: sheet.background.file, page: sheet.background.page } : null,
      items: sheet.ink.pages[sheet.id] || [],
    };
  });
}

const n = (v: number) => Math.round(v * 100) / 100;
const hex = (value: string) =>
  /^#[0-9a-f]{6}$/i.test(value)
    ? rgb(parseInt(value.slice(1, 3), 16) / 255, parseInt(value.slice(3, 5), 16) / 255, parseInt(value.slice(5, 7), 16) / 255)
    : rgb(1, 1, 1);

function paperOps(layout: PaperLayout, matrix: Matrix): PDFOperator[] {
  const ops: PDFOperator[] = [pushGraphicsState(), concatTransformationMatrix(...matrix)];
  if (layout.background !== "transparent")
    ops.push(
      setFillingColor(hex(layout.background)),
      moveTo(0, 0),
      lineTo(n(layout.width), 0),
      lineTo(n(layout.width), n(layout.height)),
      lineTo(0, n(layout.height)),
      closePath(),
      fill(),
    );
  for (const paperMark of layout.shapes) {
    if (paperMark.type === "line")
      ops.push(setStrokingColor(hex(paperMark.color)), setLineWidth(paperMark.width), moveTo(paperMark.x1, paperMark.y1), lineTo(paperMark.x2, paperMark.y2), stroke());
    // A dot: a line of no length with round ends.
    else
      ops.push(
        setStrokingColor(hex(paperMark.color)),
        setLineWidth(n(paperMark.r * 2)),
        setLineCap(LineCapStyle.Round),
        moveTo(paperMark.x, paperMark.y),
        lineTo(n(paperMark.x + 0.01), paperMark.y),
        stroke(),
      );
  }
  ops.push(popGraphicsState());
  return ops;
}

// `load` gives the bytes of a background PDF (null when it is gone);
// `loadImage` those of pictures on the sheets and of own paper templates
// (PNG or JPEG; without it they show as grey boxes).
export async function notebookPdf(
  sheets: NotebookPdfSheet[],
  load: (file: string) => Promise<Uint8Array | ArrayBuffer | null>,
  { title = "", loadImage }: { title?: string; loadImage?: InkImageLoader } = {},
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  if (title) pdf.setTitle(title);
  pdf.setCreator("K-Note");
  const context = inkPdfContext(pdf, { loadImage });
  const embeddedPages = new Map<string, Promise<PDFEmbeddedPage | null>>();
  const sources = new Map<string, Promise<PDFDocument | null>>();
  const source = (file: string) => {
    if (!sources.has(file))
      sources.set(
        file,
        load(file)
          .then((bytes) => (bytes ? PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true }) : null))
          .catch(() => {
            console.debug("Notebook PDF background could not be loaded");
            return null;
          }),
      );
    return sources.get(file)!;
  };
  for (const sheet of sheets) {
    const doc = sheet.background ? await source(sheet.background.file) : null;
    let copied = null;
    if (doc && sheet.background && sheet.background.page <= doc.getPageCount()) {
      try {
        [copied] = await pdf.copyPages(doc, [sheet.background.page - 1]);
      } catch {
        copied = null;
      }
    }
    if (copied) {
      const page = pdf.addPage(copied);
      await drawInk(context, page, sheet.items, shownPageMatrix(page));
      continue;
    }
    // Paper (or a background that is gone: an empty page of its size).
    const page = pdf.addPage([n(sheet.size.width), n(sheet.size.height)]);
    const matrix: Matrix = [1, 0, 0, -1, 0, n(sheet.size.height)];
    if (sheet.paper) page.pushOperators(...paperOps(sheet.paper, matrix));
    // An own template: the picture or PDF page, stretched or tiled (PDF
    // space has y upwards).
    const own = sheet.paper?.image;
    if (own?.file) {
      const tiles = paperImageTiles(own, sheet.size);
      const H = sheet.size.height;
      if (own.kind === "pdf") {
        const key = own.file;
        if (!embeddedPages.has(key))
          embeddedPages.set(
            key,
            source(own.file)
              .then(async (doc) => (doc && doc.getPageCount() ? (await pdf.embedPages([doc.getPage(0)]))[0] : null))
              .catch(() => {
                console.debug("Notebook PDF template could not be embedded");
                return null;
              }),
          );
        const embeddedPage = await embeddedPages.get(key)!;
        if (embeddedPage) for (const t of tiles) page.drawPage(embeddedPage, { x: t.x, y: n(H - t.y - t.h), width: t.w, height: t.h });
      } else if (loadImage) {
        const found = await context.images.get(own.file) ?? (await (async () => {
          const loaded = await loadImage(own.file!).catch(() => {
            console.debug("Notebook image template could not be loaded");
            return null;
          });
          if (!loaded) return null;
          try {
            return { image: loaded.type === "png" ? await pdf.embedPng(loaded.bytes) : await pdf.embedJpg(loaded.bytes), orientation: loaded.orientation || 1 };
          } catch {
            return null;
          }
        })());
        if (found) {
          context.images.set(own.file, Promise.resolve(found));
          for (const t of tiles) page.drawImage(found.image, { x: t.x, y: n(H - t.y - t.h), width: t.w, height: t.h });
        }
      }
    }
    await drawInk(context, page, sheet.items, matrix, sheet.dark ? DARK_INK : undefined);
  }
  return pdf.save();
}
