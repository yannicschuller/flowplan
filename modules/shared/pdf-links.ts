// Links and the outline of a PDF (#813), read with pdf.js in the browser:
// the link annotations of a page (page.getAnnotations) and the document's
// outline (doc.getOutline). Used by the PDF viewer and side panel
// (modules/ui/ui/pdf-links.tsx) and by notebooks made from a PDF – their
// sheets keep the PDF page as background, so a link to page n jumps to the
// sheet made from page n (pdfPageSheet), and the outline is taken into the
// notebook's contents when the PDF is imported (modules/notebooks/notebook-organize-model.ts
// mergePdfOutline).
//
// PDFs are untrusted: only so many annotations and outline items are
// looked at, titles are cleaned, and a link either jumps within the PDF
// (a destination or a named page action) or opens an absolute http(s) or
// mailto address. JavaScript actions, launching files (Launch, GoToR),
// embedded files (GoToE), form actions and every other scheme are ignored.
// pdf.js reports no action type, only what it made of it: a URL recovered
// from JavaScript (app.launchURL) and a launched file come with
// `newWindow`, which a plain URI action never has – those are dropped, and
// the raw address (`unsafeUrl`, not pdf.js's repaired `url`) must itself be
// an absolute http(s)/mailto URL.
// Pure functions over a minimal shape of pdf.js's objects: tested in node.

import type { JsonValue } from "@/modules/shared/json-value";
import { z } from "zod";

export const MAX_ANNOTATIONS_PER_PAGE = 1000;
export const MAX_LINKS_PER_PAGE = 200;
export const MAX_OUTLINE_ITEMS = 500;
// Outline items looked at (with those that are dropped), and their depth.
const MAX_OUTLINE_VISITS = 2000;
export const MAX_OUTLINE_DEPTH = 8;
export const PDF_TITLE_MAX = 200;
export const MAX_URL_LENGTH = 2048;
const MAX_DEST_NAME = 512;

// A place in the PDF: page from 1, y in points from the page's top.
export type PdfPlace = { page: number; y?: number };
export type PdfLinkTarget = PdfPlace | { url: string };
// x, y, w, h: fractions of the page (0–1), from its top left.
export type PdfLink = { x: number; y: number; w: number; h: number; target: PdfLinkTarget };
export type PdfOutlineItem = { title: string; level: number; page: number; y?: number };

type Viewport = {
  width: number;
  height: number;
  convertToViewportPoint(x: number, y: number): number[];
};
type PageLike = { getAnnotations(params?: { intent?: string }): Promise<unknown[]>; getViewport(params: { scale: number }): Viewport };
export type PdfDocLike = {
  numPages: number;
  getPage(number: number): Promise<PageLike>;
  getDestination(id: string): Promise<JsonValue[] | null>;
  getPageIndex(ref: { num: number; gen: number }): Promise<number>;
  getOutline(): Promise<unknown[] | null>;
};

export const isPlace = (target: PdfLinkTarget): target is PdfPlace => "page" in target;

function unary<Input, Output>(parse: (value: Input) => Output) {
  return (value: Input) => parse(value);
}

// An address a PDF may open: absolute http(s) without credentials in it
// ("https://bank.example@evil.example"), or mailto. Anything else: null.
const externalUrl = z.string().trim().transform((text): string | null => {
  if (!text || text.length > MAX_URL_LENGTH || /[\p{Cc} ]/u.test(text)) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol === "http:" || url.protocol === "https:") return url.hostname && !url.username && !url.password ? url.href : null;
  if (url.protocol === "mailto:") return url.pathname || url.search ? url.href : null;
  return null;
}).catch(null);
export const safeExternalUrl = unary(externalUrl.parse);

// What the question before opening names: the host, or the address of a
// mailto link.
export function linkLabel(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "mailto:") return decodeURIComponent(parsed.pathname) || url;
    return parsed.host;
  } catch {
    return url;
  }
}

// A title from a PDF: one line, no control or direction characters.
const pdfTitle = z.string().transform((value) =>
  value
    .replace(/[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, PDF_TITLE_MAX)
    .trim(),
).catch("");
export const cleanPdfTitle = unary(pdfTitle.parse);

const coordinate = z.number();
const rectangle = z.tuple([coordinate, coordinate, coordinate, coordinate]);
const round = (n: number, digits = 4) => Math.round(n * 10 ** digits) / 10 ** digits;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

// An annotation's rectangle (PDF user space) as fractions of the page as
// shown (rotation and crop box applied by the viewport).
export function linkBox(rect: JsonValue | undefined, viewport: Viewport): { x: number; y: number; w: number; h: number } | null {
  if (!Array.isArray(rect) || rect.length !== 4) return null;
  const parsed = rectangle.safeParse(rect);
  if (!parsed.success) return null;
  const [a, b, c, d] = parsed.data;
  const [x1, y1] = viewport.convertToViewportPoint(a, b);
  const [x2, y2] = viewport.convertToViewportPoint(c, d);
  const { width, height } = viewport;
  if (!(width > 0 && height > 0) || ![x1, y1, x2, y2].every(Number.isFinite)) return null;
  const left = clamp(Math.min(x1, x2), 0, width),
    right = clamp(Math.max(x1, x2), 0, width),
    top = clamp(Math.min(y1, y2), 0, height),
    bottom = clamp(Math.max(y1, y2), 0, height);
  // Too small to hit (or outside the page).
  if (right - left < 1 || bottom - top < 1) return null;
  return { x: round(left / width), y: round(top / height), w: round((right - left) / width), h: round((bottom - top) / height) };
}

async function optionalPdfData<T>(request: Promise<T>): Promise<T | null> {
  try {
    return await request;
  } catch {
    return null;
  }
}

// Viewports of the pages a call asked for (several links to one page).
type Cache = Map<number, Promise<Viewport | null>>;
function viewportOf(doc: PdfDocLike, page: number, cache: Cache) {
  let viewport = cache.get(page);
  if (!viewport) {
    viewport = optionalPdfData(doc.getPage(page).then((p) => p.getViewport({ scale: 1 })));
    cache.set(page, viewport);
  }
  return viewport;
}

const pdfText = z.string();
const pdfName = z.object({ name: z.string() });
const pageIndex = z.number().refine(Number.isInteger);
const pageReference = z.custom<{ num: number; gen: number }>((ref) =>
  (z.util.isObject(ref) || Array.isArray(ref)) && "num" in ref && Number.isInteger(ref.num) && "gen" in ref && Number.isInteger(ref.gen),
);

// A destination (named or explicit) as a page and, where it says, the
// height on the page. Unknown, broken or out-of-range: null.
export async function resolveDest(doc: PdfDocLike, dest: JsonValue | undefined, cache: Cache = new Map()): Promise<PdfPlace | null> {
  const name = pdfText.safeParse(dest);
  let explicit = dest;
  if (name.success) {
    if (!name.data || name.data.length > MAX_DEST_NAME) return null;
    explicit = await optionalPdfData(doc.getDestination(name.data));
  }
  if (!Array.isArray(explicit) || !explicit.length || explicit.length > 6) return null;
  const ref: unknown = explicit[0];
  const direct = pageIndex.safeParse(ref);
  let index: number | null;
  if (direct.success) index = direct.data;
  else {
    const reference = pageReference.safeParse(ref);
    if (!reference.success) return null;
    index = await optionalPdfData(doc.getPageIndex(reference.data));
  }
  if (index === null || !Number.isInteger(index) || index < 0 || index >= doc.numPages) return null;
  const page = index + 1;
  // /XYZ left top zoom, /FitH top, /FitBH top: the height to show.
  const kind = pdfName.safeParse(explicit[1]).data?.name;
  const top = coordinate.safeParse(kind === "XYZ" ? explicit[3] : kind === "FitH" || kind === "FitBH" ? explicit[2] : null);
  if (!top.success) return { page };
  const viewport = await viewportOf(doc, page, cache);
  if (!viewport) return { page };
  const left = (kind === "XYZ" && coordinate.safeParse(explicit[2]).data) || 0;
  const y = viewport.convertToViewportPoint(left, top.data)[1];
  if (!Number.isFinite(y)) return { page };
  const at = round(clamp(y, 0, viewport.height), 2);
  return at > 0 ? { page, y: at } : { page };
}

// Named actions of a link that go to a page.
export function namedTarget(action: JsonValue | undefined, page: number, pages: number): PdfPlace | null {
  const to = action === "NextPage" ? page + 1 : action === "PrevPage" ? page - 1 : action === "FirstPage" ? 1 : action === "LastPage" ? pages : 0;
  return to >= 1 && to <= pages ? { page: to } : null;
}

type RawAnnotation = { subtype?: unknown; rect?: JsonValue; dest?: JsonValue; action?: unknown; unsafeUrl?: unknown; newWindow?: unknown; attachment?: unknown };

const linkAnnotation = z.custom<RawAnnotation & { subtype: "Link" }>((raw) =>
  (z.util.isObject(raw) || Array.isArray(raw)) && "subtype" in raw && raw.subtype === "Link",
);

// Where an external link goes, or null (see the top of this file).
export function externalTarget(annotation: RawAnnotation): string | null {
  if (annotation.newWindow !== undefined || annotation.attachment) return null;
  return safeExternalUrl(annotation.unsafeUrl);
}

// The links of page `number`: internal (to a page of this PDF) and
// external, at most MAX_LINKS_PER_PAGE of the first
// MAX_ANNOTATIONS_PER_PAGE annotations.
export async function pageLinks(doc: PdfDocLike, number: number): Promise<PdfLink[]> {
  const page = await doc.getPage(number);
  const viewport = page.getViewport({ scale: 1 });
  const annotations = await page.getAnnotations({ intent: "display" });
  if (!Array.isArray(annotations)) return [];
  const cache: Cache = new Map([[number, Promise.resolve(viewport)]]);
  const links: PdfLink[] = [];
  for (const raw of annotations.slice(0, MAX_ANNOTATIONS_PER_PAGE)) {
    if (links.length >= MAX_LINKS_PER_PAGE) break;
    const parsed = linkAnnotation.safeParse(raw);
    if (!parsed.success) continue;
    const annotation = parsed.data;
    const box = linkBox(annotation.rect, viewport);
    if (!box) continue;
    let target: PdfLinkTarget | null = null;
    if (annotation.dest !== undefined && annotation.dest !== null) target = await resolveDest(doc, annotation.dest, cache);
    else {
      const action = pdfText.safeParse(annotation.action);
      if (action.success) target = namedTarget(action.data, number, doc.numPages);
      else {
        const url = externalTarget(annotation);
        if (url) target = { url };
      }
    }
    if (target) links.push({ ...box, target });
  }
  return links;
}

type RawOutline = { title?: unknown; dest?: JsonValue; items?: unknown };
const outlineEntry = z.custom<RawOutline>((item) => z.util.isObject(item) || Array.isArray(item));

// The outline, depth first, as a flat list with levels (0 = top). Items
// that lead nowhere in the PDF (an external link, a broken destination)
// take the place of the first item below them that does, or go; at most
// MAX_OUTLINE_ITEMS items of at most MAX_OUTLINE_DEPTH levels.
export async function pdfOutline(doc: PdfDocLike): Promise<PdfOutlineItem[]> {
  const root = await optionalPdfData(doc.getOutline());
  if (!Array.isArray(root)) return [];
  const cache: Cache = new Map();
  const found: { title: string; level: number; place: PdfPlace | null }[] = [];
  const stack: { item: unknown; level: number }[] = root
    .slice(0, MAX_OUTLINE_ITEMS)
    .reverse()
    .map((item) => ({ item, level: 0 }));
  let visits = 0;
  while (stack.length && found.length < MAX_OUTLINE_ITEMS && visits++ < MAX_OUTLINE_VISITS) {
    const { item: raw, level } = stack[stack.length - 1];
    stack.pop();
    const parsed = outlineEntry.safeParse(raw);
    if (!parsed.success) continue;
    const item = parsed.data;
    const title = cleanPdfTitle(item.title);
    const place = item.dest !== undefined && item.dest !== null ? await resolveDest(doc, item.dest, cache) : null;
    const kids = Array.isArray(item.items) && item.items.length > 0 && level + 1 < MAX_OUTLINE_DEPTH ? item.items : null;
    // An item that leads nowhere counts only for what is below it.
    if (title && (place || kids)) found.push({ title, level, place });
    if (kids && stack.length < MAX_OUTLINE_VISITS)
      for (const child of kids.slice(0, MAX_OUTLINE_ITEMS).reverse()) stack.push({ item: child, level: level + 1 });
  }
  const items: PdfOutlineItem[] = [];
  found.forEach((entry, index) => {
    let place = entry.place;
    for (let i = index + 1; !place && i < found.length && found[i].level > entry.level; i++) place = found[i].place;
    if (place) items.push({ title: entry.title, level: entry.level, ...place });
  });
  return items;
}

// The sheet of a notebook made from page `page` of the PDF `file` (the
// first one, should it be there twice); null when it is not in the notebook.
export function pdfPageSheet(sheets: { id: string; background?: { file: string; page: number } | null }[], file: string, page: number): string | null {
  const key = file.toLowerCase();
  return sheets.find((s) => s.background?.page === page && s.background.file.toLowerCase() === key)?.id ?? null;
}
