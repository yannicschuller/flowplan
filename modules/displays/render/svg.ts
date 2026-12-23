// A picture Flowplan draws as SVG (a whiteboard, a diagram, a drawing) made
// ready for a renderer without a browser (librsvg in sharp, picture.ts):
//
//   - Texts: Flowplan's SVGs hold texts as HTML in <foreignObject>, which
//     librsvg leaves out. They become <text> here, wrapped by estimated
//     widths – close to the board, not exactly as the browser breaks lines.
//     Tables and tag chips of whiteboards are laid out as well.
//   - Nothing external: no address but references within the picture and
//     embedded raster images; styles without url(…) to anything else, no
//     scripts, no document type. (librsvg given a buffer opens no file and
//     no address anyway; this does not rely on it.)
//   - Emoji: no font of the image has them; left out rather than drawn as
//     empty boxes (as in the PDF files, modules/import-export/export-typst.ts plainText).
import { DomUtils, parseDocument } from "htmlparser2";
import { Element, Text, type ChildNode, type ParentNode } from "domhandler";
import { cssUrlAddress, MAX_INLINE_CSS, replaceCssCalls } from "@/modules/shared/css-calls";

type Box = { x: number; y: number; width: number; height: number };
type Look = { size: number; bold: boolean; italic: boolean; underline: boolean; color: string; family: string; align: "left" | "center" | "right"; leading: number };
type Run = { text: string; look: Look };
type Line = { runs: Run[]; indent: number };

const PICTOGRAPHS = /[\u{1F000}-\u{1FAFF}\u200D\uFE0F\u{E0020}-\u{E007F}]/gu;
const RASTER = /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=\s]*$/;
const isElement = (node: ChildNode): node is Element => node.type === "tag" || node.type === "style" || node.type === "script";
const num = (value: unknown, fallback = 0) => {
  const n = parseFloat(String(value ?? ""));
  return Number.isFinite(n) ? n : fallback;
};
const r = (n: number) => Math.round(n * 100) / 100;

// The size a picture says it has, from its viewBox (else width, height).
export function svgSize(svg: string): { width: number; height: number } | null {
  // Searched once each: people send these texts (no `[^>]*>` over all of it).
  const open = svg.search(/<svg\b/i),
    close = open < 0 ? -1 : svg.indexOf(">", open);
  const tag = close < 0 ? "" : svg.slice(open, close + 1);
  const box = /\bviewBox\s*=\s*["']\s*[-\d.e]+[\s,]+[-\d.e]+[\s,]+([\d.e]+)[\s,]+([\d.e]+)/i.exec(tag);
  const width = num(box?.[1] ?? /\swidth\s*=\s*["']([\d.]+)(?:px)?["']/i.exec(tag)?.[1]),
    height = num(box?.[2] ?? /\sheight\s*=\s*["']([\d.]+)(?:px)?["']/i.exec(tag)?.[1]);
  return width > 0 && height > 0 ? { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) } : null;
}

// The picture drawn `width` × `height` pixels large.
export function rasterSvg(svg: string, width: number, height: number): string | null {
  const own = svgSize(svg);
  const doc = parseDocument(svg.replace(/&nbsp;/g, "\u00a0"), { xmlMode: true, decodeEntities: true });
  const root = doc.children.find((node): node is Element => isElement(node) && node.name === "svg");
  if (!root || !own) return null;
  if (!root.attribs.viewBox) root.attribs.viewBox = `0 0 ${own.width} ${own.height}`;
  clean(root);
  Object.assign(root.attribs, { xmlns: "http://www.w3.org/2000/svg", "xmlns:xlink": "http://www.w3.org/1999/xlink", width: String(width), height: String(height) });
  delete root.attribs.style;
  return DomUtils.getOuterHTML(root, { xmlMode: true });
}

// In linear time, whatever the text holds (modules/shared/css-calls.ts).
const safeCss = (css: string) => replaceCssCalls(css.replace(/@import[^;]*;?/gi, ""), /url\(/gi, (inner, whole) => (cssUrlAddress(inner).startsWith("#") && whole.endsWith(")") ? whole : "none"));
const DROPPED = new Set(["script", "iframe", "object", "embed", "audio", "video", "set", "animate", "animateTransform", "animateMotion"]);
function clean(node: Element) {
  for (const [name, value] of Object.entries(node.attribs)) {
    if (/^on/i.test(name) || name === "xml:base") delete node.attribs[name];
    else if (name === "href" || name === "xlink:href" || name === "src") {
      if (!value.startsWith("#") && !RASTER.test(value)) delete node.attribs[name];
    } else if (/url\(|@import/i.test(value)) {
      if (value.length > MAX_INLINE_CSS) delete node.attribs[name];
      else node.attribs[name] = safeCss(value);
    }
  }
  for (const child of [...node.children]) {
    if (child.type === "text") {
      (child as Text).data = (child as Text).data.replace(PICTOGRAPHS, "");
      continue;
    }
    if (!isElement(child) || DROPPED.has(child.name)) {
      DomUtils.removeElement(child);
      continue;
    }
    // draw.io: a label as HTML and, for viewers without it, as a drawing.
    if (child.name === "switch") {
      const fallback = child.children.filter((c): c is Element => isElement(c) && c.name !== "foreignObject");
      if (fallback.length) for (const c of child.children.filter((c) => isElement(c) && c.name === "foreignObject")) DomUtils.removeElement(c);
      for (const c of child.children) if (isElement(c)) delete c.attribs.requiredFeatures;
    }
    if (child.name === "foreignObject") {
      replaceLabel(child);
      continue;
    }
    if (child.name === "style") {
      for (const text of child.children) if (text.type === "text") (text as Text).data = safeCss((text as Text).data);
      continue;
    }
    clean(child);
  }
}

// ---- HTML labels as <text> ----

const el = (name: string, attribs: Record<string, string>, children: ChildNode[] = []) => new Element(name, attribs, children);
const styleOf = (node: Element) => {
  const out: Record<string, string> = {};
  for (const part of (node.attribs.style || "").split(";")) {
    const at = part.indexOf(":");
    if (at > 0) out[part.slice(0, at).trim().toLowerCase()] = part.slice(at + 1).trim();
  }
  return out;
};
// What the classes of a whiteboard's texts say (modules/whiteboards/whiteboard-svg.ts STYLE).
const CLASSES: Record<string, { size?: number; bold?: true; color?: string; align?: Look["align"]; middle?: true }> = {
  "wb-frame-title": { size: 14, bold: true, color: "#495057" },
  "wb-card-body": { size: 14, middle: true },
  "wb-connector-label": { size: 13, middle: true, align: "center" },
  "wb-emoji-glyph": { middle: true, align: "center" },
  "wb-frame-folded": { size: 12, color: "#868e96", middle: true },
  "wb-table-grid": { size: 14 },
};
const COLOR = /^(#[0-9a-f]{3,8}|[a-z]{3,20}|rgba?\([\d.,\s%]+\))$/i;
function lookOf(node: Element, base: Look): Look {
  const look = { ...base };
  for (const name of (node.attribs.class || "").split(/\s+/)) {
    const known = CLASSES[name];
    if (known) Object.assign(look, { ...(known.size ? { size: known.size } : {}), ...(known.bold ? { bold: true } : {}), ...(known.color ? { color: known.color } : {}), ...(known.align ? { align: known.align } : {}) });
  }
  if (["b", "strong", "th"].includes(node.name)) look.bold = true;
  if (["i", "em"].includes(node.name)) look.italic = true;
  if (node.name === "u") look.underline = true;
  if (node.name === "small") look.size = Math.min(12, look.size);
  const style = styleOf(node);
  const font = /(?:^|\s)(\d{3})?\s*([\d.]+)px/.exec(style.font || "");
  if (font) {
    look.size = num(font[2], look.size);
    if (Number(font[1]) >= 600) look.bold = true;
  }
  const size = style["font-size"];
  if (size?.endsWith("px")) look.size = num(size, look.size);
  else if (size?.endsWith("em")) look.size *= num(size, 1);
  if (style["font-weight"]) look.bold = style["font-weight"] === "bold" || Number(style["font-weight"]) >= 600;
  if (style["font-style"]) look.italic = style["font-style"] === "italic";
  if (style["text-decoration"]?.includes("underline")) look.underline = true;
  if (style.color && COLOR.test(style.color) && !/^(inherit|currentcolor|initial|unset)$/i.test(style.color)) look.color = style.color;
  if (/^(left|center|right|justify)$/.test(style["text-align"] || "")) look.align = style["text-align"] === "justify" ? "left" : (style["text-align"] as Look["align"]);
  if (style["font-family"]) look.family = /mono|courier/i.test(style["font-family"]) ? "monospace" : /serif/i.test(style["font-family"].replace(/sans-serif/gi, "")) ? "serif" : "sans-serif";
  const leading = num(style["line-height"]);
  if (leading > 0 && leading < 4) look.leading = leading;
  return look;
}
const BLOCKS = new Set(["div", "p", "li", "ul", "ol", "h1", "h2", "h3", "h4", "h5", "h6", "tr", "table", "blockquote", "pre"]);
const hasClass = (node: Element, name: string) => (node.attribs.class || "").split(/\s+/).includes(name);
const find = (node: ParentNode, name: string) => DomUtils.findOne((e) => hasClass(e, name), node.children as Element[], true);

function replaceLabel(node: Element) {
  const a = node.attribs;
  const box: Box = { x: num(a.x), y: num(a.y), width: num(a.width), height: num(a.height) };
  const parts: ChildNode[] = [];
  const base: Look = { size: 16, bold: false, italic: false, underline: false, color: "#1f2937", family: "sans-serif", align: "left", leading: 1.3 };
  const holder = node.children.find(isElement);
  if (holder) {
    // draw.io: "100%" of the picture, placed by margins and paddings.
    if (/%/.test(a.width || "")) {
      const style = styleOf(holder);
      Object.assign(box, { x: num(style["margin-left"]), y: num(style["padding-top"]) - 500, width: Math.max(20, num(style.width, 200)), height: 1000 });
    }
    const grid = find(node, "wb-table-grid");
    if (grid) parts.push(...table(grid, box, base));
    else if (chips(holder)) parts.push(...chipRow(holder, box, base));
    else parts.push(...label(holder, box, base, /%/.test(a.width || "")));
  }
  const group = el("g", a.transform ? { transform: a.transform } : {}, parts);
  DomUtils.replaceElement(node, group);
}

// The lines of a label with their looks.
function linesOf(node: Element, look: Look): { lines: Line[]; look: Look; middle: boolean; padding: number } {
  const lines: Line[] = [{ runs: [], indent: 0 }];
  let middle = false,
    padding = 0,
    first: Look | null = null;
  const next = (indent: number) => {
    if (lines[lines.length - 1].runs.length) lines.push({ runs: [], indent });
    else lines[lines.length - 1].indent = indent;
  };
  const walk = (element: Element, inherited: Look, indent: number, counter?: { n: number }) => {
    const own = lookOf(element, inherited),
      style = styleOf(element);
    if (!["span", "b", "i", "u", "a", "strong", "em", "small"].includes(element.name) || hasClass(element, "wb-connector-pill")) first = own;
    if (/center/.test(`${style["justify-content"] ?? ""}${style["align-items"] ?? ""}`) || (element.attribs.class || "").split(/\s+/).some((name) => CLASSES[name]?.middle)) middle = true;
    if (style["align-items"] === "center" && style["text-align"] === undefined && hasClass(element, "wb-card-body")) own.align = "center";
    padding = Math.max(padding, num(style.padding));
    if (element.name === "br") return void lines.push({ runs: [], indent });
    // Inside a card every element is a line of its own (a column).
    const block = BLOCKS.has(element.name) || (!!element.parent && isElement(element.parent as ChildNode) && hasClass(element.parent as Element, "wb-card-body"));
    const deeper = element.name === "ul" || element.name === "ol" ? indent + 1 : indent;
    if (block) next(deeper);
    if (element.name === "li") lines[lines.length - 1].runs.push({ text: counter ? `${counter.n++}. ` : "• ", look: own });
    const count = element.name === "ol" ? { n: num(element.attribs.start, 1) } : undefined;
    for (const child of element.children) {
      if (child.type === "text")
        (child as Text).data
          .replace(PICTOGRAPHS, "")
          .replace(/ {2,}/g, " ")
          .split("\n")
          .forEach((text, i) => {
            if (i) lines.push({ runs: [], indent: deeper });
            if (text) lines[lines.length - 1].runs.push({ text, look: own });
          });
      else if (isElement(child)) walk(child, own, deeper, count ?? (element.name === "ol" ? counter : undefined));
    }
    if (block) next(indent);
  };
  walk(node, look, 0);
  while (lines.length > 1 && !lines[lines.length - 1].runs.length) lines.pop();
  return { lines, look: first ?? look, middle, padding };
}

// Widths of Liberation Sans (Arial) in thousandths of the size, roughly.
const NARROW = /[ijl|!'.,:;ftI/\\()[\]{}\-`\s]/,
  WIDE = /[mwMW@%—]/,
  UPPER = /[A-Z\u00c0-\u00de&]/;
function charWidth(char: string) {
  const code = char.codePointAt(0)!;
  if (code >= 0x1100 && (code <= 0x115f || (code >= 0x2e80 && code <= 0xa4cf) || (code >= 0xac00 && code <= 0xd7a3) || (code >= 0xf900 && code <= 0xfaff) || (code >= 0xfe30 && code <= 0xff60) || code >= 0x20000)) return 1;
  return NARROW.test(char) ? 0.29 : WIDE.test(char) ? 0.87 : UPPER.test(char) ? 0.69 : 0.55;
}
export function textWidth(text: string, look: Pick<Look, "size" | "bold" | "family">) {
  if (look.family === "monospace") return text.length * 0.602 * look.size;
  let width = 0;
  for (const char of text) width += charWidth(char);
  return width * look.size * (look.bold ? 1.07 : 1);
}
// The lines broken to `width`: at spaces, a longer word anywhere.
function wrap(lines: Line[], width: number): Line[] {
  const out: Line[] = [];
  for (const line of lines) {
    const room = Math.max(8, width - line.indent * 18);
    let current: Line = { runs: [], indent: line.indent },
      used = 0;
    const put = (text: string, look: Look) => {
      const last = current.runs[current.runs.length - 1];
      if (last?.look === look) last.text += text;
      else current.runs.push({ text, look });
    };
    const br = () => {
      out.push(current);
      current = { runs: [], indent: line.indent };
      used = 0;
    };
    for (const { text, look } of line.runs)
      // CJK breaks between any two characters.
      for (const token of text.match(/\s+|[\u2e80-\ua4cf\uf900-\ufaff\uff00-\uff60]|[^\s\u2e80-\ua4cf\uf900-\ufaff\uff00-\uff60]+/g) || []) {
        let rest = token;
        let w = textWidth(rest, look);
        if (/^\s/.test(token)) {
          if (used + w > room) {
            if (used) br();
            continue;
          }
        } else if (used + w > room && used) br();
        while (w > room && rest.length > 1) {
          let cut = 1;
          while (cut < rest.length && textWidth(rest.slice(0, cut + 1), look) <= room) cut++;
          put(rest.slice(0, cut), look);
          br();
          rest = rest.slice(cut);
          w = textWidth(rest, look);
        }
        put(rest, look);
        used += w;
      }
    out.push(current);
  }
  return out;
}
const lineHeight = (line: Line, look: Look) => Math.max(look.size, ...line.runs.map((run) => run.look.size)) * look.leading;

function label(holder: Element, box: Box, base: Look, overflow = false): ChildNode[] {
  const { lines, look, middle, padding } = linesOf(holder, base);
  if (!lines.some((line) => line.runs.length)) return [];
  const inner = { x: box.x + padding, y: box.y + padding, width: Math.max(4, box.width - padding * 2), height: Math.max(4, box.height - padding * 2) };
  const wrapped = wrap(lines, inner.width);
  const out = drawn(wrapped, look, inner, middle, overflow || !!DomUtils.findOne((e) => "data-fit" in e.attribs, [holder], true));
  // A connector's label interrupts its line: a white sheet behind it.
  if (hasClass(holder, "wb-connector-label") || find(holder, "wb-connector-label")) {
    const width = Math.min(box.width, Math.max(...wrapped.map((line) => line.runs.reduce((sum, run) => sum + textWidth(run.text, run.look), 0))) + 8),
      height = Math.min(box.height, wrapped.reduce((sum, line) => sum + lineHeight(line, look), 0) + 4);
    out.unshift(el("rect", { x: String(r(box.x + (box.width - width) / 2)), y: String(r(box.y + (box.height - height) / 2)), width: String(r(width)), height: String(r(height)), rx: "4", fill: "#ffffff" }));
  }
  return out;
}
function drawn(lines: Line[], look: Look, box: Box, middle: boolean, overflow: boolean): ChildNode[] {
  const heights = lines.map((line) => lineHeight(line, look));
  const total = heights.reduce((a, b) => a + b, 0);
  // Centred text higher than its box starts at the top, as a flex column does not lose its beginning here.
  let y = box.y + (middle ? Math.max(0, (box.height - total) / 2) : 0);
  const out: ChildNode[] = [];
  lines.forEach((line, i) => {
    const height = heights[i];
    const visible = overflow || y + height * 0.6 <= box.y + box.height || !i;
    if (visible && line.runs.length) {
      const last = line.runs[line.runs.length - 1];
      last.text = last.text.trimEnd();
      const align = line.runs[0].look.align;
      const x = align === "center" ? box.x + box.width / 2 : align === "right" ? box.x + box.width : box.x + line.indent * 18;
      const size = Math.max(...line.runs.map((run) => run.look.size));
      out.push(
        el(
          "text",
          { x: String(r(x)), y: String(r(y + height / 2 + size * 0.35)), "text-anchor": align === "center" ? "middle" : align === "right" ? "end" : "start", "xml:space": "preserve" },
          line.runs.map((run) => tspan(run)),
        ),
      );
    }
    y += height;
  });
  return out;
}
const tspan = ({ text, look }: Run) =>
  el(
    "tspan",
    {
      "font-family": look.family,
      "font-size": String(r(look.size)),
      fill: look.color,
      ...(look.bold ? { "font-weight": "700" } : {}),
      ...(look.italic ? { "font-style": "italic" } : {}),
      ...(look.underline ? { "text-decoration": "underline" } : {}),
    },
    [new Text(text)],
  );

// A whiteboard's table: a grid of equal cells.
function table(grid: Element, box: Box, base: Look): ChildNode[] {
  const cells = grid.children.filter((c): c is Element => isElement(c) && hasClass(c, "wb-cell"));
  const columns = Math.max(1, num(/repeat\((\d+)/.exec(styleOf(grid)["grid-template-columns"] || "")?.[1], 1));
  const rows = Math.max(1, Math.ceil(cells.length / columns));
  const width = box.width / columns,
    height = box.height / rows;
  const look = lookOf(grid, base);
  return cells.flatMap((cell, i) => {
    const at: Box = { x: box.x + (i % columns) * width, y: box.y + Math.floor(i / columns) * height, width, height };
    const head = hasClass(cell, "head");
    const background = styleOf(cell).background;
    const fill = background && COLOR.test(background) ? background : head ? "#f1f3f5" : "none";
    const content = linesOf(cell, { ...look, bold: look.bold || head });
    const inner = { x: at.x + 6, y: at.y + 4, width: Math.max(4, width - 12), height: Math.max(4, height - 8) };
    return [
      el("rect", { x: String(r(at.x)), y: String(r(at.y)), width: String(r(width)), height: String(r(height)), fill, stroke: "#dee2e6" }),
      ...drawn(wrap(content.lines, inner.width), content.look, inner, false, false),
    ];
  });
}
// The tags of a note: chips in a row.
const chips = (holder: Element) => {
  const row = holder.children.find(isElement);
  return !!row && styleOf(row).display === "flex" && row.children.length > 0 && row.children.every((c) => isElement(c) && c.name === "span" && !!styleOf(c).background);
};
function chipRow(holder: Element, box: Box, base: Look): ChildNode[] {
  const out: ChildNode[] = [];
  let x = box.x;
  for (const chip of holder.children.find(isElement)!.children.filter(isElement)) {
    const look = lookOf(chip, base),
      text = DomUtils.textContent(chip).replace(PICTOGRAPHS, "").trim(),
      width = textWidth(text, look) + 14;
    if (x + width > box.x + box.width + 1) break;
    const fill = styleOf(chip).background;
    out.push(el("rect", { x: String(r(x)), y: String(r(box.y)), width: String(r(width)), height: "18", rx: "9", fill: COLOR.test(fill) ? fill : "#e9ecef" }));
    out.push(el("text", { x: String(r(x + width / 2)), y: String(r(box.y + 13)), "text-anchor": "middle" }, [tspan({ text, look })]));
    x += width + 4;
  }
  return out;
}
