// Links and the outline of a PDF (#813), read with pdf.js in the browser:
// the link annotations of a page (page.getAnnotations) and the document's
// outline (doc.getOutline). Used by the PDF viewer and side panel
// (components/pdf-links.tsx) and by notebooks made from a PDF – their
// sheets keep the PDF page as background, so a link to page n jumps to the
// sheet made from page n (pdfPageSheet), and the outline is taken into the
// notebook's contents when the PDF is imported (lib/notebook-organize-model.ts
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
  getDestination(id: string): Promise<unknown[] | null>;
  getPageIndex(ref: { num: number; gen: number }): Promise<number>;
  getOutline(): Promise<unknown[] | null>;
};

export const isPlace = (target: PdfLinkTarget): target is PdfPlace => "page" in target;

// An address a PDF may open: absolute http(s) without credentials in it
// ("https://bank.example@evil.example"), or mailto. Anything else: null.
export function safeExternalUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  if (!text || text.length > MAX_URL_LENGTH || /[\u0000- \u007f-\u009f]/.test(text)) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol === "http:" || url.protocol === "https:") return url.hostname && !url.username && !url.password ? url.href : null;
  if (url.protocol === "mailto:") return url.pathname || url.search ? url.href : null;
  return null;
}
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
export function cleanPdfTitle(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, PDF_TITLE_MAX)
    .trim();
}

const round = (n: number, digits = 4) => Math.round(n * 10 ** digits) / 10 ** digits;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

// An annotation's rectangle (PDF user space) as fractions of the page as
// shown (rotation and crop box applied by the viewport).
export function linkBox(rect: unknown, viewport: Viewport): { x: number; y: number; w: number; h: number } | null {
  if (!Array.isArray(rect) || rect.length !== 4 || !rect.every((n) => typeof n === "number" && Number.isFinite(n))) return null;
  const [a, b, c, d] = rect as number[];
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

// Viewports of the pages a call asked for (several links to one page).
type Cache = Map<number, Promise<Viewport | null>>;
function viewportOf(doc: PdfDocLike, page: number, cache: Cache) {
  let viewport = cache.get(page);
  if (!viewport) {
    viewport = doc
      .getPage(page)
      .then((p) => p.getViewport({ scale: 1 }))
      .catch(() => null);
    cache.set(page, viewport);
  }
  return viewport;
}

// A destination (named or explicit) as a page and, where it says, the
// height on the page. Unknown, broken or out-of-range: null.
export async function resolveDest(doc: PdfDocLike, dest: unknown, cache: Cache = new Map()): Promise<PdfPlace | null> {
  let explicit: unknown = dest;
  if (typeof dest === "string") {
    if (!dest || dest.length > MAX_DEST_NAME) return null;
    explicit = await doc.getDestination(dest).catch(() => null);
  }
  if (!Array.isArray(explicit) || !explicit.length || explicit.length > 6) return null;
  const ref = explicit[0] as unknown;
  let index: number | null = null;
  if (typeof ref === "number" && Number.isInteger(ref)) index = ref;
  else if (ref && typeof ref === "object" && Number.isInteger((ref as { num?: unknown }).num) && Number.isInteger((ref as { gen?: unknown }).gen))
    index = await doc.getPageIndex(ref as { num: number; gen: number }).catch(() => null);
  if (index === null || !Number.isInteger(index) || index < 0 || index >= doc.numPages) return null;
  const page = index + 1;
  // /XYZ left top zoom, /FitH top, /FitBH top: the height to show.
  const kind = (explicit[1] as { name?: unknown } | undefined)?.name;
  const top = kind === "XYZ" ? explicit[3] : kind === "FitH" || kind === "FitBH" ? explicit[2] : null;
  if (typeof top !== "number" || !Number.isFinite(top)) return { page };
  const viewport = await viewportOf(doc, page, cache);
  if (!viewport) return { page };
  const left = kind === "XYZ" && typeof explicit[2] === "number" && Number.isFinite(explicit[2]) ? explicit[2] : 0;
  const y = viewport.convertToViewportPoint(left, top)[1];
  if (!Number.isFinite(y)) return { page };
  const at = round(clamp(y, 0, viewport.height), 2);
  return at > 0 ? { page, y: at } : { page };
}

// Named actions of a link that go to a page.
export function namedTarget(action: unknown, page: number, pages: number): PdfPlace | null {
  const to = action === "NextPage" ? page + 1 : action === "PrevPage" ? page - 1 : action === "FirstPage" ? 1 : action === "LastPage" ? pages : 0;
  return to >= 1 && to <= pages ? { page: to } : null;
}

type RawAnnotation = { subtype?: unknown; rect?: unknown; dest?: unknown; action?: unknown; unsafeUrl?: unknown; newWindow?: unknown; attachment?: unknown };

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
    const annotation = raw as RawAnnotation | null;
    if (!annotation || typeof annotation !== "object" || annotation.subtype !== "Link") continue;
    const box = linkBox(annotation.rect, viewport);
    if (!box) continue;
    let target: PdfLinkTarget | null = null;
    if (annotation.dest !== undefined && annotation.dest !== null) target = await resolveDest(doc, annotation.dest, cache);
    else if (typeof annotation.action === "string") target = namedTarget(annotation.action, number, doc.numPages);
    else {
      const url = externalTarget(annotation);
      if (url) target = { url };
    }
    if (target) links.push({ ...box, target });
  }
  return links;
}

type RawOutline = { title?: unknown; dest?: unknown; items?: unknown };

// The outline, depth first, as a flat list with levels (0 = top). Items
// that lead nowhere in the PDF (an external link, a broken destination)
// take the place of the first item below them that does, or go; at most
// MAX_OUTLINE_ITEMS items of at most MAX_OUTLINE_DEPTH levels.
export async function pdfOutline(doc: PdfDocLike): Promise<PdfOutlineItem[]> {
  const root = await doc.getOutline().catch(() => null);
  if (!Array.isArray(root)) return [];
  const cache: Cache = new Map();
  const found: { title: string; level: number; place: PdfPlace | null }[] = [];
  const stack: { item: RawOutline; level: number }[] = root
    .slice(0, MAX_OUTLINE_ITEMS)
    .reverse()
    .map((item) => ({ item: item as RawOutline, level: 0 }));
  let visits = 0;
  while (stack.length && found.length < MAX_OUTLINE_ITEMS && visits++ < MAX_OUTLINE_VISITS) {
    const { item, level } = stack.pop()!;
    if (!item || typeof item !== "object") continue;
    const title = cleanPdfTitle(item.title);
    const place = item.dest !== undefined && item.dest !== null ? await resolveDest(doc, item.dest, cache) : null;
    const kids = Array.isArray(item.items) && item.items.length > 0 && level + 1 < MAX_OUTLINE_DEPTH;
    // An item that leads nowhere counts only for what is below it.
    if (title && (place || kids)) found.push({ title, level, place });
    if (kids && stack.length < MAX_OUTLINE_VISITS)
      for (const child of (item.items as unknown[]).slice(0, MAX_OUTLINE_ITEMS).reverse()) stack.push({ item: child as RawOutline, level: level + 1 });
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
