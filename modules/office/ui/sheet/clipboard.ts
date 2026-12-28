// Cells on the clipboard: as Flowplan's own record, as a table for Excel,
// mails and documents, and as text; and back from tables of Excel,
// LibreOffice, Google Sheets and web pages, and from text and CSV.
import { BorderStyle, type CellStyle, type Color, type HorizontalAlignment, type VerticalAlignment } from "@ironcalc/wasm";
import { z } from "zod";
import type { ClipCell, Op } from "./op";
import { inBlock, LAST_COLUMN, LAST_ROW, type Area } from "./refs";
import type { SheetView } from "./view";
import { alignName } from "./xml-values";

export const CELLS = "application/x-flowplan-cells";
type Clip = { v: 1; id: string; file: string; s: string; a: Area; l: string; cells: [number, [number, ClipCell][]][]; values: [number, number, string][]; merged: Area[] };
const envelope = z.object({ v: z.literal(1), id: z.string(), file: z.string(), s: z.string(), a: z.tuple([z.number(), z.number(), z.number(), z.number()]), l: z.string(), cells: z.array(z.unknown()), values: z.array(z.unknown()), merged: z.array(z.unknown()) });
const clipped = z.custom<Clip>((value) => envelope.safeParse(value).success);
export type Clipping = { text: string; html: string; cells: string };
const MOST = 200_000;

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function copyCells(view: SheetView, file: string, cut: boolean): Clipping | null {
  const { s, a: whole } = view.selection(),
    a = view.within(whole, s),
    i = view.index,
    m = view.live,
    bare = view.book.looks(s);
  if ((a[2] - a[0] + 1) * (a[3] - a[1] + 1) > MOST) return null;
  const id = crypto.randomUUID(),
    clip: Clip = { v: 1, id, file, s, a, l: view.language, cells: [], values: [], merged: m.getMergedCells(i).map((c): Area => [c.row, c.column, c.row + c.height - 1, c.column + c.width - 1]).filter((c) => c[0] >= a[0] && c[1] >= a[1] && c[2] <= a[2] && c[3] <= a[3]) };
  const number = view.numbers(a);
  const text: string[] = [],
    html: string[] = [];
  for (let r = a[0]; r <= a[2]; r++) {
    const line: [number, ClipCell][] = [],
      words: string[] = [],
      cells: string[] = [];
    for (let c = a[1]; c <= a[3]; c++) {
      const style = bare.getCellStyle(i, r, c).style,
        content = m.getCellContent(i, r, c),
        shown = m.getFormattedCellValue(i, r, c),
        array = content ? m.getCellArrayStructure(i, r, c) : "SingleCell";
      const spill = inBlock(array) && ("DynamicChild" in array || "ArrayChild" in array);
      line.push([c, { text: spill ? "" : content, style, is_spill: spill }]);
      if (spill || content.startsWith("=")) {
        const n = number(r, c);
        clip.values.push([r, c, n === null ? shown : view.number(n)]);
      }
      words.push(/[\t\n"]/.test(shown) ? `"${shown.replace(/"/g, '""')}"` : shown);
      const box = clip.merged.find((x) => r >= x[0] && r <= x[2] && c >= x[1] && c <= x[3]);
      if (box && (box[0] !== r || box[1] !== c)) continue;
      const span = box ? `${box[2] > r ? ` rowspan="${box[2] - r + 1}"` : ""}${box[3] > c ? ` colspan="${box[3] - c + 1}"` : ""}` : "";
      cells.push(`<td${span}${cssOf(style, (x) => m.resolveColor(x), m.getCellType(i, r, c) === 1)}>${escape(shown).replace(/\n/g, "<br>")}</td>`);
    }
    clip.cells.push([r, line]);
    text.push(words.join("\t"));
    html.push(`<tr>${cells.join("")}</tr>`);
  }
  if (cut) view.cut = { id, s, a };
  else view.cut = null;
  return { text: text.join("\n"), html: `<html><head><meta charset="utf-8"></head><body><table>${html.join("")}</table></body></html>`, cells: JSON.stringify(clip) };
}
function cssOf(style: CellStyle, hex: (colour: Color) => string, number: boolean): string {
  const { font: f, fill, alignment: a, border: b } = style;
  const side = (name: "left" | "right" | "top" | "bottom") => (b[name] ? `border-${name}:${/thick|double/.test(b[name]!.style) ? 2 : 1}px solid ${hex(b[name]!.color) || "#000000"}` : "");
  const css = [
    f.b && "font-weight:bold",
    f.i && "font-style:italic",
    (f.u || f.strike) && `text-decoration:${f.u ? "underline" : ""} ${f.strike ? "line-through" : ""}`.trimEnd(),
    f.color && `color:${hex(f.color)}`,
    `font-size:${f.sz}pt`,
    fill.color && `background-color:${hex(fill.color)}`,
    a?.horizontal && a.horizontal !== "general" ? `text-align:${alignName(a.horizontal) === "centerContinuous" ? "center" : a.horizontal}` : number && "text-align:right",
    side("left"),
    side("right"),
    side("top"),
    side("bottom"),
    style.num_fmt !== "general" && `mso-number-format:'${style.num_fmt.replace(/["\\]/g, "\\$&")}'`,
  ].filter(Boolean);
  return css.length ? ` style="${escape(css.join(";"))}"` : "";
}

export type Pasted = { get: (type: string) => string };
export type Pasting = { ops: Op[]; a: Area };
// What pasting changes; `values`: only what the cells say.
export function pasteCells(view: SheetView, file: string, from: Pasted, values = false): Pasting | null {
  const { s, a } = view.selection();
  const own = from.get(CELLS);
  if (own) {
    try {
      const clip = clipped.safeParse(JSON.parse(own));
      if (clip.success) return ownCells(view, file, clip.data, s, a, values);
    } catch {}
  }
  const html = from.get("text/html"),
    text = from.get("text/plain");
  const table = (html && /<t[dr]\b/i.test(html) && tableOf(html, view)) || (text ? { rows: textCells(text), styles: null, merged: [] } : null);
  if (!table || !table.rows.length) return null;
  const height = table.rows.length,
    width = Math.max(1, ...table.rows.map((row) => row.length));
  if (height * width > MOST) return null;
  const rows = table.rows.map((row) => Array.from({ length: width }, (_, i) => row[i] ?? ""));
  const styles: CellStyle[] = [],
    known = new Map<string, number>();
  const looks =
    values || !table.styles
      ? []
      : table.styles.map((row) =>
          Array.from({ length: width }, (_, i) => {
            const style = row[i];
            if (!style) return -1;
            const key = JSON.stringify(style);
            let at = known.get(key);
            if (at === undefined) known.set(key, (at = styles.push(style) - 1));
            return at;
          }),
        );
  const ops: Op[] = tiles(a, height, width).map(([r, c]) => ({ k: "cells", s, r, c, t: rows, y: looks, styles, l: view.language }));
  if (!values) for (const m of table.merged) ops.push({ k: "merge", s, a: [a[0] + m[0], a[1] + m[1], a[0] + m[2], a[1] + m[3]], how: "cells" });
  return { ops, a: covered(a, height, width) };
}
// A selection that is a multiple of what is pasted gets it that often.
function tiles(a: Area, height: number, width: number): [number, number][] {
  const down = (a[2] - a[0] + 1) / height,
    across = (a[3] - a[1] + 1) / width;
  if (a[2] === LAST_ROW || a[3] === LAST_COLUMN || down % 1 || across % 1 || down * across > 2000) return [[a[0], a[1]]];
  return Array.from({ length: down * across }, (_, n) => [a[0] + Math.floor(n / across) * height, a[1] + (n % across) * width]);
}
const covered = (a: Area, height: number, width: number): Area => {
  const list = tiles(a, height, width),
    end = list[list.length - 1];
  return [a[0], a[1], Math.min(LAST_ROW, end[0] + height - 1), Math.min(LAST_COLUMN, end[1] + width - 1)];
};
function ownCells(view: SheetView, file: string, clip: Clip, s: string, a: Area, values: boolean): Pasting {
  const height = clip.a[2] - clip.a[0] + 1,
    width = clip.a[3] - clip.a[1] + 1,
    here = clip.file === file && view.book.index(clip.s) >= 0,
    cut = here && !values && view.cut?.id === clip.id;
  const places: [number, number][] = cut ? [[a[0], a[1]]] : tiles(a, height, width);
  if (values) {
    const known = new Map(clip.values.map(([r, c, text]) => [`${r}:${c}`, text]));
    const t = clip.cells.map(([r, line]) => line.map(([c, cell]) => known.get(`${r}:${c}`) ?? cell.text));
    return { ops: places.map(([r, c]) => ({ k: "cells", s, r, c, t, y: [], styles: [], l: clip.l })), a: covered(a, height, width) };
  }
  const ops: Op[] = [];
  for (const [r, c] of places) {
    const box: Area = [r, c, r + height - 1, c + width - 1];
    ops.push({ k: "paste", s, a: box, from: here ? clip.s : "", fa: clip.a, cells: clip.cells, cut, l: clip.l });
    for (const m of clip.merged) ops.push({ k: "merge", s, a: [m[0] - clip.a[0] + r, m[1] - clip.a[1] + c, m[2] - clip.a[0] + r, m[3] - clip.a[1] + c], how: "cells" });
  }
  if (cut) view.cut = null;
  return { ops, a: cut ? [a[0], a[1], a[0] + height - 1, a[1] + width - 1] : covered(a, height, width) };
}

// ---- Text ----

export function textCells(text: string): string[][] {
  const clean = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  if (!clean) return [];
  if (clean.includes("\t")) return split(clean, "\t");
  const lines = clean.split("\n");
  // One line is one cell, whatever is in it.
  if (lines.length < 2) return [[clean]];
  for (const mark of [";", ",", "|"]) {
    const rows = split(clean, mark),
      width = rows[0].length;
    if (width > 1 && rows.length > 1 && rows.every((row) => row.length === width)) return rows;
  }
  return lines.map((line) => [line]);
}
function split(text: string, mark: string): string[][] {
  const rows: string[][] = [[]];
  let cell = "",
    quoted = false;
  for (let i = 0; i < text.length; i++) {
    const x = text[i];
    if (quoted) {
      if (x !== '"') cell += x;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (x === '"' && !cell) quoted = true;
    else if (x === mark || x === "\n") {
      rows[rows.length - 1].push(cell);
      cell = "";
      if (x === "\n") rows.push([]);
    } else cell += x;
  }
  rows[rows.length - 1].push(cell);
  return rows;
}

// ---- Tables ----

type Table = { rows: string[][]; styles: (CellStyle | null)[][]; merged: Area[] };
function tableOf(html: string, view: SheetView): Table | null {
  const doc = new DOMParser().parseFromString(html, "text/html"),
    table = doc.querySelector("table");
  if (!table) return null;
  // Excel's looks are classes in a style sheet of their own.
  const classes = new Map<string, string>();
  for (const sheet of doc.querySelectorAll("style"))
    for (const m of (sheet.textContent ?? "").matchAll(/([^{}]+)\{([^{}]*)\}/g))
      for (const part of m[1].split(",")) {
        // Excel puts its rules in a comment: "<!--" stands before the first.
        const name = part.trim().replace(/^[^\w.#@*]+/, "");
        classes.set(name, (classes.get(name) ?? "") + m[2] + ";");
      }
  const { s } = view.selection(),
    blank = view.look(LAST_ROW, LAST_COLUMN, s);
  const out: Table = { rows: [], styles: [], merged: [] };
  const taken = new Set<string>();
  // A web page's own colours for text and paper are not the table's.
  const office = /urn:schemas-microsoft-com:office|data-sheets|google-sheets|LibreOffice|flowplan/i.test(html);
  [...table.rows].slice(0, 20_000).forEach((tr, r) => {
    const texts: string[] = (out.rows[r] ??= []),
      looks: (CellStyle | null)[] = (out.styles[r] ??= []);
    let c = 0;
    for (const td of Array.from(tr.cells)) {
      while (taken.has(`${r}:${c}`)) texts[c++] ??= "";
      const [h, w] = [Math.min(td.rowSpan || 1, table.rows.length - r), Math.min(td.colSpan || 1, 200)];
      if (h > 1 || w > 1) {
        out.merged.push([r, c, r + h - 1, c + w - 1]);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) taken.add(`${r + y}:${c + x}`);
      }
      const raw = td.getAttribute("x:num") || td.getAttribute("sdval") || sheetsNumber(td.getAttribute("data-sheets-value"));
      texts[c] = raw && Number.isFinite(+raw) ? view.number(+raw) : wordsOf(td);
      const css = new Map<string, string>();
      const add = (text: string | null | undefined) => {
        for (const m of (text ?? "").matchAll(/([\w-]+)\s*:\s*((?:"[^"]*"|'[^']*'|[^;"'])*)/g)) css.set(m[1].toLowerCase(), m[2].trim());
      };
      add(classes.get("td"));
      for (const name of td.classList) add(classes.get(`.${name}`));
      if (td.getAttribute("bgcolor")) css.set("background-color", td.getAttribute("bgcolor")!);
      if (td.align) css.set("text-align", td.align);
      add(td.getAttribute("style"));
      looks[c] = lookOf(css, td, blank, office);
      c += w;
    }
  });
  const width = Math.max(0, ...out.rows.map((row) => row.length));
  return width ? { ...out, rows: out.rows.map((row) => Array.from({ length: width }, (_, i) => row[i] ?? "")) } : null;
}
// What Google Sheets says about a cell: its number is under "3".
const sheetsValue = z.object({ "3": z.number() });
const sheetsNumber = (value: string | null) => {
  try {
    const said = value ? sheetsValue.safeParse(JSON.parse(value)) : null;
    return said?.success ? String(said.data["3"]) : null;
  } catch {
    return null;
  }
};
// Stands for a new line while the spaces are tidied up.
const BREAKS = new RegExp(String.raw` ?\u0001 ?`, "g");
function wordsOf(td: Element): string {
  for (const br of td.querySelectorAll("br")) br.replaceWith("\u0001");
  for (const block of td.querySelectorAll("p,div,li")) if (block.nextElementSibling) block.append("\u0001");
  return (td.textContent ?? "").replace(/[\s\u00a0]+/g, " ").replace(BREAKS, "\n").trim();
}
const ACROSS: HorizontalAlignment[] = ["left", "center", "right", "justify"];
const LINES = new Map([
  ["double", BorderStyle.Double],
  ["dotted", BorderStyle.Dotted],
  ["dashed", BorderStyle.MediumDashed],
]);
const thick = (px: number) => (px > 2.4 ? BorderStyle.Thick : px > 1.4 ? BorderStyle.Medium : BorderStyle.Thin);
function lookOf(css: Map<string, string>, td: HTMLTableCellElement, blank: CellStyle, office: boolean): CellStyle | null {
  const style = structuredClone(blank);
  let any = false;
  const set = (change: () => void) => {
    change();
    any = true;
  };
  const weight = css.get("font-weight");
  const whole = (tag: string) => td.children.length === 1 && td.firstElementChild!.matches(tag) && td.firstElementChild!.textContent!.trim() === td.textContent!.trim();
  if (weight ? /bold/.test(weight) || +weight >= 600 : td.tagName === "TH" || whole("b,strong")) set(() => (style.font.b = true));
  if (/italic/.test(css.get("font-style") ?? "") || whole("i,em")) set(() => (style.font.i = true));
  const line = `${css.get("text-decoration") ?? ""} ${css.get("text-decoration-line") ?? ""}`;
  if (/underline/.test(line)) set(() => (style.font.u = true));
  if (/line-through/.test(line)) set(() => (style.font.strike = true));
  const align = /^(left|center|right|justify)/.exec(css.get("text-align") ?? "")?.[1],
    vertical = /^(top|middle|center)/.exec(css.get("vertical-align") ?? "")?.[1],
    wraps = office && /normal|pre-wrap/.test(css.get("white-space") ?? "") && (td.textContent ?? "").length > 0 && /pre-wrap|normal/.test(td.getAttribute("style") ?? "");
  if ((align && align !== "left") || (vertical && vertical !== "bottom" && office) || wraps) {
    const horizontal = ACROSS.find((one) => one === align) ?? "general",
      down: VerticalAlignment = vertical === "top" ? "top" : vertical ? "center" : "bottom";
    set(() => (style.alignment = { horizontal, vertical: down, wrap_text: !!wraps }));
  }
  if (!office) return any ? style : null;
  const colour = colourOf(css.get("color")),
    paper = colourOf(css.get("background-color") ?? css.get("background"));
  if (colour && colour !== "#000000") set(() => (style.font.color = colour));
  if (paper && paper !== "#FFFFFF") set(() => (style.fill = { color: paper }));
  const size = /^([\d.]+)(pt|px)/.exec(css.get("font-size") ?? "");
  if (size) {
    const points = Math.round(+size[1] * (size[2] === "px" ? 0.75 : 1));
    if (points >= 6 && points <= 96 && points !== style.font.sz) set(() => (style.font.sz = points));
  }
  for (const side of ["left", "right", "top", "bottom"] as const) {
    const m = css.get(`border-${side}`) ?? css.get("border");
    const px = /([\d.]+)(pt|px)/.exec(m ?? ""),
      kind = /solid|dashed|dotted|double/.exec(m ?? "")?.[0];
    if (!m || !px || !+px[1] || !kind) continue;
    const width = +px[1] * (px[2] === "pt" ? 4 / 3 : 1);
    set(() => (style.border[side] = { style: LINES.get(kind) ?? thick(width), color: colourOf(m.replace(px[0], "").replace(kind, "")) || "#000000" }));
  }
  const format = formatOf(css.get("mso-number-format")) ?? formatOf(/;([^;]*;)?([^;]+)$/.exec(td.getAttribute("sdnum") ?? "")?.[2]);
  if (format && format !== "general") set(() => (style.num_fmt = format));
  return any ? style : null;
}
const NAMED = new Map([["general", "general"], ["standard", "#,##0.00"], ["fixed", "0.00"], ["percent", "0.00%"], ["short date", "dd.mm.yyyy"], ["medium date", "d. mmm yy"], ["short time", "hh:mm"], ["long time", "hh:mm:ss"], ["scientific", "0.00E+00"], ["\\@", "@"]]);
function formatOf(text: string | undefined): string | null {
  if (!text) return null;
  const raw = text.replace(/^["']|["']$/g, "");
  const named = NAMED.get(raw.toLowerCase());
  if (named) return named;
  const code = raw.replace(/\\(?=[^\\])/g, "").replace(/^\[\$-[\w]+\]/, "");
  return /^[\s#0?,.%@;:"$€£\-+()/\\_*[\]a-zA-Z]+$/.test(code) && /[#0?dmyhs]/i.test(code) ? code : null;
}
let pencil: CanvasRenderingContext2D | null = null;
function colourOf(text: string | undefined): string | undefined {
  const value = text?.trim();
  if (!value || /^(windowtext|inherit|initial|transparent|none|currentcolor|auto|window)$/i.test(value)) return undefined;
  if (/^#[\da-f]{6}$/i.test(value)) return value.toUpperCase();
  pencil ??= document.createElement("canvas").getContext("2d");
  if (!pencil) return undefined;
  pencil.fillStyle = "#010203";
  pencil.fillStyle = value;
  const hex = String(pencil.fillStyle);
  return /^#[\da-f]{6}$/i.test(hex) && hex !== "#010203" ? hex.toUpperCase() : undefined;
}
