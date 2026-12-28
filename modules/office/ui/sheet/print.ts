"use client";
// A workbook on paper: every visible sheet that has something in it, as wide
// as the page – upright if it fits, else on its side – and, when that would be
// too small to read, side by side in parts with the frozen columns in each.
// Frozen rows repeat on every page. Numbers, colors, borders, merged cells,
// data bars, symbols and charts are as in the grid (IronCalc draws it on a canvas,
// which would only give a picture).
import type { CellStyle, Color, ExtendedCellStyle, Icon } from "@ironcalc/wasm";
import { TooLarge } from "../types";
import { escapeHtml, fontFaces, PLAIN_LINKS, printDocumentOf } from "../print-view";
import { chartsData } from "./chart-data";
import { drawChart, inkOn, written } from "./chart-draw";
import { chartName, foreignText } from "./chart-names";
import { placeAt, rectOf } from "./charts";
import { tr } from "@/modules/i18n/locale-tag";
import { measure, POINT, type SheetView } from "./view";
import { alignName } from "./xml-values";

const MOST = 100_000;
// What fits between the margins of A4 and Letter alike.
const UPRIGHT = 718,
  ACROSS = 980,
  // No smaller than this; in parts there is no need to be that small.
  LEAST = 0.5,
  PARTS = 0.75;
const PADDING = 4,
  LINE = 1.5;

type Cell = { text: string; type: number; look: ExtendedCellStyle };
type Side = "top" | "right" | "bottom" | "left";

export function printBook(view: SheetView, name: string): string {
  const sheets = view.book.sheets().filter((sheet) => !sheet.hidden);
  const rules = new Map<string, string>(),
    pages: string[] = [];
  // Every look once, by a class.
  const look = (css: string) => {
    if (!css) return "";
    if (!rules.has(css)) rules.set(css, `book-look${rules.size}`);
    return rules.get(css)!;
  };
  let left = MOST;
  const parts = sheets.flatMap((sheet, n) => {
    const made = sheetHtml(view, view.book.index(sheet.id), look, (cells) => {
      if ((left -= cells) < 0) throw new TooLarge();
    });
    if (!made) return [];
    pages.push(`@page sheet${n} { size: ${made.across ? "landscape" : "portrait"}; margin: 10mm 10mm 12mm; @bottom-center { content: counter(page) " / " counter(pages); font: 11px ${view.font}; color: #666; }${sheets.length > 1 ? ` @bottom-left { content: ${JSON.stringify(sheet.name).replace(/</g, "\\3c ")}; font: 11px ${view.font}; color: #666; }` : ""} }\n.book-sheet${n} { page: sheet${n}; }`);
    return made.parts.map((html) => `<section class="book-sheet book-sheet${n}">${html}</section>`);
  });
  const css = `${fontFaces(view.font)}
@page { margin: 10mm; }
${pages.join("\n")}
html, body { margin: 0; padding: 0; background: #fff; }
.book-sheet { break-after: page; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
.book-sheet:last-child { break-after: auto; }
table { border-collapse: collapse; table-layout: fixed; font-family: ${view.font}; color: #000; }
tr, .book-whole { break-inside: avoid; }
td { padding: 0; box-sizing: border-box; line-height: ${LINE}; vertical-align: bottom; text-align: left; position: relative; }
td > div { overflow: hidden; white-space: pre; }
td > div.book-wrap { white-space: pre-wrap; overflow-wrap: break-word; }
td > svg, td > i { position: absolute; }
a { color: inherit; }
${PLAIN_LINKS}
${[...rules].map(([rule, name]) => `.${name} { ${rule} }`).join("\n")}`;
  return printDocumentOf(name, css, `<main>${parts.join("") || "<section></section>"}</main>`);
}

function sheetHtml(view: SheetView, i: number, look: (css: string) => string, takes: (cells: number) => void): { across: boolean; parts: string[] } | null {
  const m = view.live,
    kept = new Map<string, Cell>();
  const cell = (r: number, c: number): Cell => {
    const key = `${r}:${c}`;
    let found = kept.get(key);
    if (!found) kept.set(key, (found = { text: m.getFormattedCellValue(i, r, c), type: m.getCellType(i, r, c), look: m.getCellStyle(i, r, c) }));
    return found;
  };
  const merges = m.getMergedCells(i);
  // Charts lie over their cells, which have to be there for that.
  const sizes = { row: (n: number) => m.getRowHeight(i, n), column: (n: number) => m.getColumnWidth(i, n) };
  const charts = (view.book.info.charts?.[view.book.info.ids[i]] ?? []).flatMap((chart) => {
    const rect = rectOf(chart.at, sizes),
      { from, to = from } = placeAt(rect, sizes);
    return rect.w >= 1 && rect.h >= 1 ? [{ chart, rect, from, to }] : [];
  });
  const used = extent(view, i, cell, takes);
  if (!used && !charts.length) return null;
  const area: [number, number] = used ?? [1, 1];
  for (const { to } of charts) {
    area[0] = Math.max(area[0], to[0]);
    area[1] = Math.max(area[1], to[1]);
  }
  for (const one of merges)
    if (one.row <= area[0] && one.column <= area[1]) {
      area[0] = Math.max(area[0], one.row + one.height - 1);
      area[1] = Math.max(area[1], one.column + one.width - 1);
    }
  takes(area[0] * area[1]);
  const widths = Array.from({ length: area[1] + 1 }, (_, c) => (c ? m.getColumnWidth(i, c) : 0)),
    heights = Array.from({ length: area[0] + 1 }, (_, r) => (r ? m.getRowHeight(i, r) : 0));
  const rows = heights.flatMap((height, r) => (height > 0 ? [r] : [])),
    columns = widths.flatMap((width, c) => (width > 0 ? [c] : []));
  if (!rows.length || !columns.length) return null;
  const sum = (list: number[]) => list.reduce((all, c) => all + widths[c], 0);

  // Text next to an empty cell goes on in it, also beyond the last column.
  const covered = new Map<string, { r: number; c: number; h: number; w: number }>();
  for (const one of merges) for (let r = one.row; r < one.row + one.height; r++) for (let c = one.column; c < one.column + one.width; c++) covered.set(`${r}:${c}`, { r: one.row, c: one.column, h: one.height, w: one.width });

  const total = sum(columns),
    across = total > UPRIGHT,
    room = across ? ACROSS : UPRIGHT;
  let scale = Math.min(1, room / total),
    parts = [columns];
  const frozen = columns.filter((c) => c <= m.getFrozenColumnsCount(i));
  if (scale < LEAST) {
    scale = PARTS;
    const again = sum(frozen) < room / scale / 2 ? frozen : [];
    const space = room / scale - sum(again);
    parts = [];
    let part: number[] = [],
      wide = 0;
    for (const c of columns.filter((c) => !again.includes(c))) {
      if (part.length && wide + widths[c] > space) {
        // A chart that would be cut goes to the next part as a whole.
        const whole = charts.filter(({ from, to, rect }) => from[1] < c && to[1] >= c && rect.w <= space).map(({ from }) => from[1]),
          cut = part.findIndex((one) => one >= Math.min(...whole)),
          rest = cut > 0 ? part.splice(cut) : [];
        parts.push([...again, ...part]);
        part = rest;
        wide = sum(rest);
        if (part.length && wide + widths[c] > space) {
          parts.push([...again, ...part]);
          part = [];
          wide = 0;
        }
      }
      part.push(c);
      wide += widths[c];
    }
    parts.push([...again, ...part]);
  }
  const px = (n: number) => `${+(n * scale).toFixed(2)}px`;

  const hex = (color: Color) => {
    const found = color ? m.resolveColor(color) : "";
    return /^#[\da-f]{6}$/i.test(found) ? found : "";
  };
  const fill = (r: number, c: number) => {
    const at = covered.get(`${r}:${c}`);
    return r < 1 || c < 1 || r > area[0] || c > area[1] ? "" : hex(cell(at?.r ?? r, at?.c ?? c).look.style.fill.color);
  };
  const grid = m.getShowGridLines(i);
  // A line belongs to both cells beside it; the one that has it says so.
  const edge = (r: number, c: number, side: Side, spilled: boolean): string => {
    const other = side === "top" ? [r - 1, c] : side === "bottom" ? [r + 1, c] : side === "left" ? [r, c - 1] : [r, c + 1],
      facing = ({ top: "bottom", bottom: "top", left: "right", right: "left" } as const)[side];
    const own = r <= area[0] && c <= area[1] ? cell(r, c).look.style.border[side] : undefined,
      line = own ?? (other[0] > 0 && other[1] > 0 && other[0] <= area[0] && other[1] <= area[1] ? cell(other[0], other[1]).look.style.border[facing] : undefined);
    if (line) return `${line.style === "double" ? "3px double" : `${line.style === "thick" ? 2.5 : line.style.startsWith("medium") ? 1.75 : 1}px ${line.style === "dotted" ? "dotted" : /dash/i.test(line.style) ? "dashed" : "solid"}`} ${hex(line.color) || "#000"}`;
    return grid && !spilled && !fill(r, c) && !fill(other[0], other[1]) ? "0.5px solid #d9d9d9" : "";
  };
  const empty = (r: number, c: number) => !covered.has(`${r}:${c}`) && (c > area[1] || cell(r, c).text === "");

  // In the cell each begins in, so it goes along to that one's page.
  const pictures = new Map<string, string>();
  if (charts.length) {
    const data = chartsData(
        view.book,
        charts.map(({ chart }) => chart),
      ),
      before = (list: number[], n: number) => list.slice(0, n).reduce((all, one) => all + one, 0);
    for (const { chart, rect, from } of charts) {
      let [r, c] = [rows.find((n) => n >= from[0]) ?? rows.at(-1)!, columns.find((n) => n >= from[1]) ?? columns.at(-1)!];
      const merge = covered.get(`${r}:${c}`);
      if (merge) [r, c] = [rows.find((n) => n >= merge.r)!, columns.find((n) => n >= merge.c)!];
      const { spec } = chart,
        paper = spec.paper && spec.paper !== "none" ? spec.paper.slice(0, 7) : "#ffffff",
        css = `left: ${px(rect.x - before(widths, c))}; top: ${px(rect.y - before(heights, r))}; width: ${px(rect.w)}; height: ${px(rect.h)}; z-index: 1; color: ${inkOn(spec.paper) || "#1b1c20"}${spec.paper === "none" ? "" : `; background: ${paper}; outline: 0.5px solid #d9d9d9; outline-offset: -0.5px`}`;
      const inside = written(drawChart(spec, data.get(chart)!, { width: rect.w, height: rect.h, language: view.language, paper, ink: "", point: POINT, foreign: foreignText(spec, tr), hints: false }));
      pictures.set(`${r}:${c}`, `${pictures.get(`${r}:${c}`) ?? ""}<svg class="${look(css)}" viewBox="0 0 ${+rect.w.toFixed(2)} ${+rect.h.toFixed(2)}" role="img" aria-label="${escapeHtml(chartName(spec, data.get(chart)!, tr))}">${inside}</svg>`);
    }
  }

  const row = (r: number, part: number[], from: number, to: number): string => {
    let html = "";
    // Where a text goes over the line between two columns.
    const crossed = new Set<number>(),
      cells: { c: number; own: number; w: number; h: number; inside: string; css: string }[] = [];
    for (let at = 0; at < part.length; at++) {
      const c = part[at],
        merge = covered.get(`${r}:${c}`);
      let own = c,
        source = r,
        w = 1,
        h = 1;
      if (merge) {
        // The first of its cells on this part of this page stands for it.
        const shownRows = rows.filter((y) => y >= merge.r && y < merge.r + merge.h && y >= from && y <= to);
        const shownColumns = part.filter((x) => x >= merge.c && x < merge.c + merge.w);
        if (shownRows[0] !== r || shownColumns[0] !== c) continue;
        [source, own, w, h] = [merge.r, merge.c, shownColumns.length, shownRows.length];
      }
      const { text, type, look: extended } = cell(source, own),
        { style } = extended,
        font = style.font,
        size = font.sz * POINT;
      let width = part.slice(at, at + w).reduce((all, x) => all + widths[x], 0);
      const tall = h > 1 ? rows.filter((y) => y >= r && y < r + (merge?.h ?? 1)).slice(0, h).reduce((all, y) => all + heights[y], 0) : heights[r];
      const horizontal = alignName(style.alignment?.horizontal ?? "general"),
        align = /^(left|center|right|justify)$/.test(horizontal) ? horizontal : horizontal === "centerContinuous" ? "center" : horizontal !== "general" ? "left" : type === 1 ? "right" : type === 4 ? "center" : "left";
      const wrap = !!style.alignment?.wrap_text && type !== 1;
      const signs = extended.icon ? (extended.icon.show_value ? 20 : 0) : extended.rating?.show_value ? extended.rating.count * size : 0;
      const silent = [extended.icon, extended.data_bar, extended.rating].some((one) => one && !one.show_value);
      let inside = "",
        shift = 0,
        less = 1,
        written = silent ? "" : text;
      if (written && !wrap) {
        const need = Math.max(...written.split("\n").map((line) => measure(line, `${font.i ? "italic " : ""}${font.b ? "bold " : ""}${size}px ${view.font}`))) + 2 * PADDING + signs + 1;
        if (need > width && !merge) {
          const over = need - width,
            before = align === "right" ? over : align === "center" ? over / 2 : 0,
            after = over - before;
          let right = 0,
            left = 0;
          for (let x = own + 1, n = at + 1; right < after && (n < part.length ? part[n] >= x : part.at(-1) === area[1] || x > area[1]) && x <= area[1] + 40 && empty(r, x); x++) {
            const wide = x > area[1] ? m.getColumnWidth(i, x) : widths[x];
            if (n < part.length && part[n] === x) {
              crossed.add(x);
              n++;
            } else if (x <= area[1] && wide > 0) break;
            right += wide;
          }
          for (let n = at - 1; left < before && n >= 0 && empty(r, part[n]); n--) {
            crossed.add(part[n + 1]);
            left += widths[part[n]];
          }
          shift = Math.min(left, before);
          width += shift + (part.at(-1) === area[1] && right > after ? after : Math.min(right, after));
        }
        // A number that is cut off would be another number.
        if (need > width + 1 && type === 1) {
          less = Math.max(0.6, (width - 2 * PADDING - signs - 1) / (need - 2 * PADDING - signs - 1));
          if ((need - 2 * PADDING - signs) * less > width - 2 * PADDING - signs + 1) written = "###";
        }
      }
      if (written) {
        const css = [
          `font-size: ${px(size * less)}`,
          `padding: 0 ${px(PADDING)} 0 ${px(PADDING + signs)}`,
          align !== "left" && `text-align: ${align}`,
          font.b && "font-weight: 700",
          font.i && "font-style: italic",
          (font.u || font.strike) && `text-decoration: ${[font.u && "underline", font.strike && "line-through"].filter(Boolean).join(" ")}`,
          hex(font.color) && !/^#000000$/.test(hex(font.color)) && `color: ${hex(font.color)}`,
          !merge && width !== widths[c] && `width: ${px(width)}; box-sizing: border-box`,
          shift && `margin-left: -${px(shift)}`,
          !wrap && `max-height: ${px(tall)}`,
          extended.data_bar && "position: relative",
        ].filter(Boolean);
        const link = m.getCellLink(i, source, own),
          href = link?.type === "External" && /^(https?:|mailto:|tel:)/i.test(link.target) ? link.target : "";
        const words = escapeHtml(written);
        inside = `<div class="${look(css.join("; "))}${wrap ? " book-wrap" : ""}" dir="auto">${href ? `<a href="${escapeHtml(href)}">${words}</a>` : words}</div>`;
        if (align === "left") inside = inside.replace(' dir="auto"', type === 2 && /[\u0590-\u08ff]/.test(written) ? ' dir="auto"' : "");
        else inside = inside.replace(' dir="auto"', "");
      }
      if (extended.data_bar) inside = bar(extended.data_bar, hex, look) + inside;
      if (extended.icon) inside += sign(extended.icon.icon, hex(extended.icon.color), size, 0, look, px);
      if (extended.rating) for (let n = 0; n < extended.rating.count; n++) inside += sign(extended.rating.icon, hex(extended.rating.color), size, n, look, px);
      cells.push({ c, own: c, w, h, inside, css: vertical(style) + (hex(style.fill.color) ? `background: ${hex(style.fill.color)}; ` : "") });
    }
    for (const { c, w, h, inside, css } of cells) {
      const at = part.indexOf(c),
        lastColumn = part[at + w - 1],
        lastRow = rows[rows.indexOf(r) + h - 1];
      const lines = (["top", "right", "bottom", "left"] as const).map((side) => {
        const line = side === "top" ? edge(r, c, side, false) : side === "bottom" ? edge(lastRow, c, side, false) : side === "left" ? edge(r, c, side, crossed.has(c)) : edge(r, lastColumn, side, crossed.has(part[at + w]));
        return line && `border-${side}: ${line}; `;
      });
      const name = look((css + lines.join("")).trim());
      html += `<td${name ? ` class="${name}"` : ""}${w > 1 ? ` colspan="${w}"` : ""}${h > 1 ? ` rowspan="${h}"` : ""}>${inside}${pictures.get(`${r}:${c}`) ?? ""}</td>`;
    }
    return `<tr class="${look(`height: ${px(heights[r])}`)}">${html}</tr>`;
  };
  // Frozen rows on every page, unless they would fill most of it.
  const top = rows.filter((r) => r <= m.getFrozenRowsCount(i)),
    repeat = top.reduce((all, r) => all + heights[r], 0) * scale < 300 && !charts.some(({ from }) => from[0] <= m.getFrozenRowsCount(i)) ? top : [],
    rest = rows.filter((r) => !repeat.includes(r));
  const body = (list: number[], part: number[]) => list.map((r) => row(r, part, list[0], list.at(-1)!)).join("");
  // The rows under a chart stay on one page, if they fit on one.
  const most = (across ? 660 : 960) / scale;
  const blocks = (list: number[], part: number[]) => {
    const kept: [number, number][] = [];
    for (const { from, to } of [...charts].filter(({ from }) => part.includes(columns.find((c) => c >= from[1]) ?? columns.at(-1)!)).sort((a, b) => a.from[0] - b.from[0])) {
      const last = kept.at(-1),
        end = Math.max(last?.[1] ?? 0, to[0]);
      const tall = list.filter((r) => last && r >= last[0] && r <= end).reduce((all, r) => all + heights[r], 0);
      if (last && from[0] <= last[1] && tall <= most) last[1] = end;
      else kept.push([Math.max(from[0], (last?.[1] ?? 0) + 1), to[0]]);
    }
    const out: { keep: boolean; list: number[] }[] = [];
    let of: [number, number] | null = null;
    for (const r of list) {
      const keep = kept.find(([a, b]) => r >= a && r <= b) ?? null;
      if (!out.length || keep !== of) out.push({ keep: !!keep, list: [] });
      of = keep;
      out.at(-1)!.list.push(r);
    }
    return out.map(({ keep, list: some }) => `<tbody${keep ? ' class="book-whole"' : ""}>${some.map((r) => row(r, part, list[0], list.at(-1)!)).join("")}</tbody>`).join("");
  };
  return {
    across,
    parts: parts.map(
      (part) =>
        `<table class="${look(`width: ${px(sum(part))}`)}"><colgroup>${part.map((c) => `<col class="${look(`width: ${px(widths[c])}`)}">`).join("")}</colgroup>${repeat.length && rest.length ? `<thead>${body(repeat, part)}</thead>` : ""}${blocks(rest.length ? rest : repeat, part)}</table>`,
    ),
  };
}
const vertical = (style: CellStyle) => (style.alignment?.vertical === "center" ? "vertical-align: middle; " : style.alignment?.vertical === "top" ? "vertical-align: top; " : "");

// The last row and column that have a text, a color or a line.
function extent(view: SheetView, i: number, cell: (r: number, c: number) => Cell, takes: (cells: number) => void): [number, number] | null {
  const m = view.live,
    [rows, columns] = view.book.size(view.book.info.ids[i]);
  let last = 0,
    widest = 0;
  for (let r = 1; r <= rows; r++)
    for (const c of m.getColumnsWithData(i, r))
      if ((r > last || c > widest) && m.getFormattedCellValue(i, r, c) !== "") {
        last = r;
        widest = Math.max(widest, c);
      }
  // Beyond that only looks are left; where there are too many cells to ask,
  // the texts decide.
  if (rows * columns <= MOST)
    for (let r = 1; r <= rows; r++)
      for (let c = 1; c <= columns; c++) {
        if (r <= last && c <= widest) continue;
        const { look } = cell(r, c),
          { fill, border } = look.style;
        if (fill.color || border.left || border.right || border.top || border.bottom || look.data_bar || look.icon) {
          last = Math.max(last, r);
          widest = Math.max(widest, c);
        }
      }
  else if (last * widest > MOST) takes(last * widest);
  return last && widest ? [last, widest] : null;
}

function bar({ value, axis_position: axis, is_gradient, positive_color, negative_color }: NonNullable<ExtendedCellStyle["data_bar"]>, hex: (color: Color) => string, look: (css: string) => string): string {
  const color = hex(value >= axis ? positive_color : negative_color);
  if (!color || value === axis) return "";
  const pale = `color-mix(in srgb, ${color} 40%, #fff)`,
    share = (n: number) => `${+(n * 100).toFixed(1)}%`;
  const paint = !is_gradient ? color : `linear-gradient(to right, ${value >= axis ? `${pale}, ${color}` : `${color}, ${pale}`})`;
  return `<i class="${look(`top: 15%; bottom: 15%; left: ${share(Math.min(axis, value))}; width: ${share(Math.abs(value - axis))}; background: ${paint}`)}"></i>`;
}

// The symbols of conditional formatting, on 24 by 24.
const ROUND = "M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0";
type Sign = [path: string, stroke?: number];
const SIGNS = {
  ArrowUp: ["m5 12 7-7 7 7M12 19V5", 2],
  ArrowRight: ["M5 12h14m-7-7 7 7-7 7", 2],
  ArrowDown: ["M12 5v14m7-7-7 7-7-7", 2],
  ArrowAngleUp: ["M7 7h10v10M7 17 17 7", 2],
  ArrowAngleDown: ["m7 7 10 10m0-10v10H7", 2],
  Circle: [ROUND],
  TriangleUp: ["m18 15-6-6-6 6", 3],
  TriangleDown: ["m6 9 6 6 6-6", 3],
  FlatRectangle: ["M5 12h14", 4],
  Rhombus: ["M12 2 22 12 12 22 2 12Z"],
  Flag: ["M5 22V3l14 5-14 6", 2],
  Check: ["M20 6 9 17l-5-5", 3],
  Cross: ["M18 6 6 18M6 6l12 12", 3],
  Exclamation: [`${ROUND}M12 6.5v7M12 15.5v2`, 2],
  Star: ["m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.900L12 17.8 5.8 21.1 7 14.2 2 9.300l6.9-1Z"],
  Heart: ["M12 21 3.5 12.500a5.5 5.5 0 0 1 8.5-7 5.5 5.5 0 0 1 8.5 7Z"],
  ThumbsUp: ["M7 10v12M15 5.9 14 10h6a2 2 0 0 1 2 2.500l-2.5 8a2 2 0 0 1-2 1.500H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h3l5-8a3 3 0 0 1 3 3.900Z", 1.5],
  ThumbsDown: ["M17 14V2M9 18.1 10 14H4a2 2 0 0 1-2-2.500l2.5-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-3l-5 8a3 3 0 0 1-3-3.900Z", 1.5],
  TriangleUpFilled: ["M12 3 23 21H1Z"],
  TriangleDownFilled: ["M12 21 1 3h22Z"],
} satisfies Record<Icon, Sign>;
function sign(icon: Icon, color: string, size: number, n: number, look: (css: string) => string, px: (n: number) => string): string {
  const drawn: Sign = SIGNS[icon] ?? SIGNS.Circle,
    [path, stroke] = drawn;
  const name = look(`left: ${px(3 + n * size)}; top: calc(50% - ${px(size / 2)}); width: ${px(size)}; height: ${px(size)}; ${stroke ? `fill: none; stroke: ${color || "#000"}; stroke-width: ${stroke}` : `fill: ${color || "#000"}`}`);
  return `<svg class="${name}" viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
}
