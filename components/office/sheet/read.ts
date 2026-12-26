// An xlsx in IronCalc's engine. The engine's package for browsers cannot read
// one, so this does: values, formulas, looks, sizes, merged cells, frozen
// panes, names, links and conditional formats. Everything the engine does
// not know stays behind as the file's own XML (Kept) and goes back into it
// when it is written (write.ts). The same file gives the same workbook in
// every browser: people who open it at once each read it themselves.
import type { CellStyle, CfRuleInput, Cfvo, Color, Dxf, Model } from "@ironcalc/wasm";
import { areaOf, columnNumber, LAST_COLUMN, LAST_ROW, nowhere, relativeFormula, type Area } from "./ops";
import { attributes, child, children, parse, pieces, read, relations, unescape, unzip, bytesOf, type Parts, type Tag } from "./package";
import type { BookInfo } from "./book";

// What a look has beyond the engine's: under a number in the font's family,
// which the engine keeps with the cell wherever it goes.
export type Extra = { align?: Record<string, string>; protect?: Record<string, string>; fill?: string; shown?: string; xf?: string; family?: number };
export const EXTRA = 1000;
export type KeptSheet = { path: string; rows: Record<number, string>; columns: Record<number, string> };
export type Kept = {
  parts: Parts;
  sheets: Record<string, KeptSheet>;
  extras: Extra[];
  // Text with several looks in one cell, by its plain text.
  rich: Record<string, string>;
  // The look of cells nobody has touched.
  base: { size: number; name: string };
  names: { name: string; scope: string | null; raw: string; text: string }[];
};
export type Loss = "calculated" | "protected";
export type Unseen = "charts" | "pictures" | "comments" | "pivots" | "dropdowns" | "sheets" | "tables";
export type Read = { model: Model; info: BookInfo; kept: Kept; unseen: Unseen[]; losses: Loss[] };

// The engine counts in its own pixels: a row of 15 points is 25 high.
export const ROW_PX = 5 / 3;
export const columnPx = (width: number) => Math.round((width * 7 + 5) * 1.1 * 100) / 100;
export const columnWidth = (px: number) => Math.round(((px / 1.1 - 5) / 7) * 100) / 100;

// 14 and 22 are dates as each country writes them; the "@" tells them from a
// format somebody chose.
const FORMATS: Record<number, string> = {
  0: "general", 1: "0", 2: "0.00", 3: "#,##0", 4: "#,##0.00", 9: "0%", 10: "0.00%", 11: "0.00E+00", 12: "# ?/?", 13: "# ??/??", 14: "dd.mm.yyyy;@", 15: "d-mmm-yy", 16: "d-mmm", 17: "mmm-yy",
  18: "h:mm AM/PM", 19: "h:mm:ss AM/PM", 20: "h:mm", 21: "h:mm:ss", 22: "dd.mm.yyyy hh:mm;@", 37: "#,##0 ;(#,##0)", 38: "#,##0 ;[Red](#,##0)", 39: "#,##0.00;(#,##0.00)", 40: "#,##0.00;[Red](#,##0.00)",
  44: '_("$"* #,##0.00_);_("$"* \\(#,##0.00\\);_("$"* "-"??_);_(@_)', 45: "mm:ss", 46: "[h]:mm:ss", 47: "mmss.0", 48: "##0.0E+0", 49: "@",
};
export const BUILT_IN = FORMATS;
const PALETTE = "000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 800000 008000 000080 808000 800080 008080 C0C0C0 808080 9999FF 993366 FFFFCC CCFFFF 660066 FF8080 0066CC CCCCFF 000080 FF00FF FFFF00 00FFFF 800080 800000 008080 0000FF 00CCFF CCFFFF CCFFCC FFFF99 99CCFF FF99CC CC99FF FFCC99 3366FF 33CCCC 99CC00 FFCC00 FF9900 FF6600 666699 969696 003366 339966 003300 333300 993300 993366 333399 333333".split(" ");

export function colourOf(tag: Tag | undefined): Color {
  if (!tag) return undefined;
  const { rgb, theme, tint, indexed } = tag.at;
  if (theme !== undefined && +theme >= 0 && +theme < 12) return [+theme, Number(tint ?? 0) || 0];
  if (rgb && /^[\da-f]{6,8}$/i.test(rgb)) return `#${rgb.slice(-6).toUpperCase()}`;
  if (indexed !== undefined && PALETTE[+indexed]) return `#${PALETTE[+indexed]}`;
  return undefined;
}
const on = (tag: Tag | undefined) => !!tag && !["0", "false", "none"].includes(tag.at.val ?? "1");
const BORDERS: Record<string, string> = { hair: "dotted", dashed: "mediumdashed", dashDot: "mediumdashdot", dashDotDot: "mediumdashdotdot", mediumDashed: "mediumdashed", mediumDashDot: "mediumdashdot", mediumDashDotDot: "mediumdashdotdot", slantDashDot: "slantdashdot" };
export const borderName = (style: string) => Object.entries(BORDERS).find(([name, own]) => own === style && !["hair", "dashed", "dashDot", "dashDotDot"].includes(name))?.[0] ?? style;
const styleName = (style: string) => BORDERS[style] ?? style;
function border(tag: Tag | undefined): CellStyle["border"] {
  const out: Record<string, unknown> = {};
  for (const side of ["left", "right", "top", "bottom"]) {
    const line = child(tag, side) ?? child(tag, side === "left" ? "start" : side === "right" ? "end" : "-");
    if (line?.at.style && line.at.style !== "none") out[side] = { style: styleName(line.at.style), color: colourOf(child(line, "color")) };
  }
  return out as CellStyle["border"];
}

type Looks = { styles: CellStyle[]; dxfs: Dxf[]; extras: Extra[]; base: Kept["base"] };
function looks(parts: Parts, path: string): Looks {
  const root = parse(read(parts, path));
  const formats = new Map(children(child(root, "numFmts"), "numFmt").map((t) => [t.at.numFmtId, t.at.formatCode]));
  const format = (id: string | undefined) => (formats.get(id ?? "0") ?? FORMATS[+(id ?? 0)] ?? "general").replace(/^general$/i, "general");
  const raw = read(parts, path);
  const rawFills = pieces(pieces(raw).parts.find((p) => p.name === "fills")?.raw ?? "<a/>").parts.map((p) => p.raw);
  const list = (group: string, name: string) => children(child(root, group), name);
  const fonts = list("fonts", "font"),
    fills = list("fills", "fill"),
    borders = list("borders", "border");
  const first = fonts[+(list("cellXfs", "xf")[0]?.at.fontId ?? 0)];
  const base = { size: Number(child(first, "sz")?.at.val ?? 11), name: child(first, "name")?.at.val ?? "Calibri" };
  const extras: Extra[] = [];
  // Without the keys nothing is known about: the engine stumbles over them.
  const styles = list("cellXfs", "xf").map((xf): CellStyle => {
    const font = fonts[+(xf.at.fontId ?? 0)],
      pattern = child(fills[+(xf.at.fillId ?? 0)], "patternFill"),
      gradient = child(fills[+(xf.at.fillId ?? 0)], "gradientFill");
    const { horizontal, vertical, wrapText, ...align } = child(xf, "alignment")?.at ?? {};
    const kind = pattern?.at.patternType;
    const fill = gradient ? colourOf(child(child(gradient, "stop"), "color")) : kind && kind !== "none" ? (colourOf(child(pattern, "fgColor")) ?? (kind === "solid" ? undefined : colourOf(child(pattern, "bgColor")))) : undefined;
    const extra: Extra = {};
    if (Object.keys(align).length) extra.align = align;
    const protect = child(xf, "protection")?.at;
    if (protect && Object.keys(protect).length) extra.protect = protect;
    if (gradient || (kind && kind !== "none" && kind !== "solid" && kind !== "gray125") || (kind === "gray125" && +(xf.at.fillId ?? 0) > 1)) {
      extra.fill = rawFills[+(xf.at.fillId ?? 0)];
      extra.shown = JSON.stringify(fill ?? "");
    }
    if (+(xf.at.xfId ?? 0)) extra.xf = xf.at.xfId;
    let family = Number(child(font, "family")?.at.val ?? 2);
    if (Object.keys(extra).length) {
      extra.family = family;
      const key = JSON.stringify(extra);
      let at = extras.findIndex((e) => JSON.stringify(e) === key);
      if (at < 0) at = extras.push(extra) - 1;
      family = EXTRA + at;
    }
    const colour = colourOf(child(font, "color"));
    return JSON.parse(JSON.stringify({
      read_only: false,
      quote_prefix: xf.at.quotePrefix === "1" || xf.at.quotePrefix === "true",
      num_fmt: format(xf.at.numFmtId),
      fill: { color: fill },
      font: {
        b: on(child(font, "b")),
        i: on(child(font, "i")),
        u: on(child(font, "u")),
        strike: on(child(font, "strike")),
        sz: Math.round(Number(child(font, "sz")?.at.val ?? 11)),
        name: child(font, "name")?.at.val ?? base.name,
        family,
        scheme: child(font, "scheme")?.at.val ?? "none",
        color: colour,
      },
      border: border(borders[+(xf.at.borderId ?? 0)]),
      ...(horizontal || vertical || wrapText ? { alignment: { horizontal: horizontal ?? "general", vertical: vertical ?? "bottom", wrap_text: wrapText === "1" || wrapText === "true" } as CellStyle["alignment"] } : {}),
    }));
  });
  const dxfs = list("dxfs", "dxf").map((dxf): Dxf => {
    const font = child(dxf, "font"),
      pattern = child(child(dxf, "fill"), "patternFill"),
      lines = child(dxf, "border"),
      number = child(dxf, "numFmt");
    const flag = (name: string) => (child(font, name) ? on(child(font, name)) : undefined);
    return {
      ...(font ? { font: { b: flag("b"), i: flag("i"), u: flag("u"), strike: flag("strike"), color: colourOf(child(font, "color")) } } : {}),
      ...(pattern ? { fill: { color: colourOf(child(pattern, "bgColor")) ?? colourOf(child(pattern, "fgColor")) } } : {}),
      ...(lines ? { border: border(lines) as Dxf["border"] } : {}),
      ...(number ? { num_fmt: { num_fmt_id: +number.at.numFmtId, format_code: number.at.formatCode } } : {}),
    };
  });
  return { styles, dxfs, extras, base };
}

// Newer functions are written with a prefix in files (write.ts puts it back).
export const bare = (formula: string) => formula.replace(/_xlfn\.ANCHORARRAY\(([^()]+)\)/g, "$1#").replace(/_xlfn\.(?:_xlws\.)?|_xlpm\./g, "");
const plainRich = (si: Tag): string => si.in.map((t) => (t.name === "t" ? t.text : t.name === "r" ? plainRich(t) : "")).join("");
// What a cell shows although it looks like a number, a date or a formula.
// true: it had to be quoted.
const literal = (model: Model, i: number, r: number, c: number, text: string): boolean => {
  const quote = /^['=]/.test(text);
  if (!quote) model.setUserInput(i, r, c, text);
  if (!quote && !(/[\d.%€$£]|^(true|false)$|^#/i.test(text) && model.getCellType(i, r, c) !== 2)) return false;
  model.setUserInput(i, r, c, `'${text}`);
  return true;
};

const CELL = /<c\b((?:[^>"']|"[^"]*"|'[^']*')*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
const ROW = /<row\b((?:[^>"']|"[^"]*"|'[^']*')*?)(?:\/>|>([\s\S]*?)<\/row>)/g;

export async function readXlsx(data: Uint8Array, blank: () => Model): Promise<Read> {
  if (data[0] === 0xd0 && data[1] === 0xcf) throw new Error("protected");
  const parts = await unzip(data);
  const office = [...relations(parts, "").values()].find((r) => r.type === "officeDocument")?.target ?? "xl/workbook.xml";
  const book = parse(read(parts, office)),
    links = relations(parts, office);
  const part = (type: string) => [...links.values()].find((r) => r.type === type)?.target ?? "";
  const { styles, dxfs, extras, base } = looks(parts, part("styles"));
  // Cells that look like nothing special need nothing said about them.
  const first = styles[0],
    plain = !first || (!first.font.b && !first.font.i && !first.font.u && !first.font.strike && first.font.family < EXTRA && (!first.font.color || String(first.font.color) === "1,0") && !first.fill.color && first.num_fmt === "general" && !first.alignment && !Object.keys(first.border).length);
  const model = blank();
  model.pauseEvaluation();
  const theme = child(child(parse(read(parts, part("theme"))), "themeElements"), "clrScheme");
  if (theme) {
    const colour = (name: string) => `#${(child(child(theme, name), "srgbClr")?.at.val ?? child(child(theme, name), "sysClr")?.at.lastClr ?? "000000").toUpperCase()}`;
    const names = ["dk1", "lt1", "dk2", "lt2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6", "hlink"];
    model.setTheme({ name: theme.at.name ?? "Office", ...Object.fromEntries(names.map((n) => [n, colour(n)])), fol_hlink: colour("folHlink") } as never);
  }
  const rich: Record<string, string> = {};
  const strings = pieces(read(parts, part("sharedStrings")) || "<sst/>").parts.filter((p) => p.name === "si").map(({ raw }) => {
    const text = plainRich(parse(raw));
    if (/<r[\s>]/.test(raw)) rich[text] = raw;
    return text;
  });

  const info: BookInfo = { ids: [], dims: {}, trace: [] };
  const kept: Kept = { parts, sheets: {}, extras, rich, base, names: [] };
  const unseen = new Set<Unseen>(),
    losses = new Set<Loss>();
  const all = children(child(book, "sheets"), "sheet").map((tag) => ({ tag, link: links.get(tag.at["r:id"] ?? tag.at.id) }));
  const sheets = all.filter(({ link }) => link?.type === "worksheet" && parts.has(link.target));
  if (!sheets.length) throw new Error("sheets");
  if (sheets.length < all.length) unseen.add("sheets");
  // Named first: a formula may speak of a sheet further back.
  sheets.forEach(({ tag }, i) => {
    if (i) model.newSheet();
    // Not one of the names still to come.
    model.renameSheet(i, `${i}_flowplan`);
    info.ids.push(`s${i + 1}`);
  });
  sheets.forEach(({ tag }, i) => model.renameSheet(i, tag.at.name));
  for (const tag of children(child(book, "definedNames"), "definedName")) {
    const scope = tag.at.localSheetId === undefined ? null : sheets.indexOf(all[+tag.at.localSheetId] as (typeof sheets)[number]);
    const text = tag.text.trim();
    kept.names.push({ name: tag.at.name, scope: scope === null ? null : (info.ids[scope] ?? ""), raw: JSON.stringify(tag.at), text });
    if (tag.at.name.startsWith("_xlnm.") || scope === -1) continue;
    try {
      model.newDefinedName(tag.at.name, scope, bare(text));
    } catch {}
  }

  const after: (() => void)[] = [];
  for (const [i, { tag, link }] of sheets.entries()) {
    const id = info.ids[i],
      path = link!.target,
      xml = read(parts, path);
    // A table of 100,000 rows is no tree: its cells are read one by one.
    const from = xml.search(/<sheetData[\s>]/),
      to = xml.indexOf("</sheetData>");
    const cells = from >= 0 && to >= 0 ? xml.slice(xml.indexOf(">", from) + 1, to) : "";
    const frame = from < 0 ? xml : xml.slice(0, from) + "<sheetData/>" + (to >= 0 ? xml.slice(to + 12) : xml.slice(xml.indexOf(">", from) + 1));
    parts.set(path, bytesOf(frame));
    const root = parse(frame);
    const sheet: KeptSheet = (kept.sheets[id] = { path, rows: {}, columns: {} });
    const dims: [number, number] = (info.dims[id] = [0, 0]);
    // Cells nobody has touched have the file's size of writing.
    const area = (r: number, c: number, w = 1, h = 1) => ({ sheet: i, row: r, column: c, width: w, height: h });
    if (base.size !== 12) model.updateRangeStyle(area(1, 1, 200, LAST_ROW), "font.size", String(Math.round(base.size)));
    // The look of a whole column or row, one property at a time.
    const line = (style: CellStyle | undefined, a: ReturnType<typeof area>) => {
      if (!style) return;
      const put = (path: string, value: string) => model.updateRangeStyle(a, path, value);
      for (const key of ["b", "i", "u", "strike"] as const) if (style.font[key]) put(`font.${key}`, "true");
      if (style.font.sz !== 12) put("font.size", String(style.font.sz));
      if (style.font.color) put("font.color", colourText(style.font.color));
      if (style.fill.color) put("fill.color", colourText(style.fill.color));
      if (style.num_fmt !== "general") put("num_fmt", style.num_fmt);
      if (style.alignment) {
        put("alignment.horizontal", style.alignment.horizontal);
        put("alignment.vertical", style.alignment.vertical);
        if (style.alignment.wrap_text) put("alignment.wrap_text", "true");
      }
    };
    const format = child(root, "sheetFormatPr")?.at ?? {};
    if (format.defaultColWidth) model.setColumnsWidth(i, 1, 200, columnPx(+format.defaultColWidth));
    const hidden: [number, number, boolean][] = [];
    for (const { at } of children(child(root, "cols"), "col")) {
      const [a, b] = [+at.min, Math.min(+at.max, LAST_COLUMN)];
      // Some programs describe all 16,384; those behind the content are alike.
      const end = b - a > 1000 ? Math.min(b, a + 200) : b;
      if (!(a >= 1 && end >= a)) continue;
      if (at.width) model.setColumnsWidth(i, a, end, columnPx(+at.width));
      if (at.style && +at.style) line(styles[+at.style], area(1, a, end - a + 1, LAST_ROW));
      if (at.hidden === "1" || at.hidden === "true") hidden.push([a, end, false]);
      if (at.outlineLevel) for (let c = a; c <= end; c++) sheet.columns[c] = ` outlineLevel="${+at.outlineLevel}"${at.collapsed ? ' collapsed="1"' : ""}`;
      dims[1] = Math.max(dims[1], end);
    }
    const shared = new Map<string, { text: string; r: number; c: number }>();
    model.setSelectedSheet(i);
    let r = 0;
    const plainCells: [number, number, string][] = [];
    // Looks go in as blocks: a cell at a time takes ten times as long.
    let block: { r: number; c: number; w: number; rows: CellStyle[][] } | null = null;
    const flush = () => {
      if (!block) return;
      model.setSelectedCell(block.r, block.c);
      model.setSelectedRange(block.r, block.c, block.r + block.rows.length - 1, block.c + block.w - 1);
      model.onPasteStyles(block.rows);
      block = null;
    };
    for (const rowMatch of cells.matchAll(ROW)) {
      const row = attributes(rowMatch[1]);
      r = row.r ? +row.r : r + 1;
      if (r > LAST_ROW) break;
      dims[0] = Math.max(dims[0], r);
      if (row.s && +row.s && (row.customFormat === "1" || row.customFormat === "true")) line(styles[+row.s], area(r, 1, LAST_COLUMN));
      const rowNumber = r;
      if (row.ht && Math.abs(+row.ht - 15) > 0.01) after.push(() => model.setRowsHeight(i, rowNumber, rowNumber, +row.ht * ROW_PX));
      if (row.hidden === "1" || row.hidden === "true") hidden.push([r, r, true]);
      if (row.outlineLevel) sheet.rows[r] = ` outlineLevel="${+row.outlineLevel}"${row.collapsed ? ' collapsed="1"' : ""}`;
      let c = 0;
      const run: { c: number; style: CellStyle }[] = [];
      for (const m of (rowMatch[2] ?? "").matchAll(CELL)) {
        const at = attributes(m[1]),
          inner = m[2] ?? "";
        c = at.r ? columnNumber(at.r.replace(/\d+$/, "")) : c + 1;
        if (c > LAST_COLUMN) break;
        dims[1] = Math.max(dims[1], c);
        const formula = /<f\b((?:[^>"']|"[^"]*"|'[^']*')*?)(?:\/>|>([\s\S]*?)<\/f>)/.exec(inner);
        const value = /<v[^>]*>([\s\S]*?)<\/v>/.exec(inner)?.[1];
        let style = +(at.s ?? 0) || !plain ? styles[+(at.s ?? 0)] : undefined;
        let quotes = false;
        if (formula) {
          const f = attributes(formula[1]);
          let text = bare(unescape(formula[2] ?? "")).trim();
          if (f.t === "shared" && f.si !== undefined) {
            if (text) shared.set(f.si, { text, r, c });
            else {
              const source = shared.get(f.si);
              text = source ? relativeFormula(source.text, r - source.r, c - source.c) : "";
            }
          }
          if (f.t === "dataTable") {
            losses.add("calculated");
            text = "";
          }
          if (text) {
            const range = f.t === "array" && f.ref ? areaOf(f.ref) : null;
            if (range && at.cm === undefined && (range[2] > range[0] || range[3] > range[1])) model.setUserArrayFormula(i, r, c, range[3] - range[1] + 1, range[2] - range[0] + 1, nowhere(`=${text}`, "en"));
            else {
              model.setUserInput(i, r, c, nowhere(`=${text}`, "en"));
              if (at.cm === undefined && f.t !== "array" && /[A-Za-z]\$?\d*:|\d:\$?\d/.test(text)) plainCells.push([r, c, text]);
            }
          } else if (value) model.setUserInput(i, r, c, unescape(value));
        } else if (at.t === "s" && value) quotes = literal(model, i, r, c, strings[+value] ?? "");
        else if (at.t === "inlineStr") {
          const is = parse(inner);
          const text = plainRich(is);
          if (/<r[\s>]/.test(inner)) rich[text] = inner.replace(/^[\s\S]*?<is[^>]*>/, "<si>").replace(/<\/is>[\s\S]*$/, "</si>");
          if (text) quotes = literal(model, i, r, c, text);
        } else if (value !== undefined && value !== "") {
          const text = unescape(value);
          if (at.t === "str") quotes = literal(model, i, r, c, text);
          else if (at.t === "b") model.setUserInput(i, r, c, text === "1" || text === "true" ? "TRUE" : "FALSE");
          else if (at.t === "d") model.setUserInput(i, r, c, String(Math.round((Date.parse(/[zZ]$/.test(text) ? text : `${text}Z`) / 86400000 + 25569) * 1e8) / 1e8));
          else model.setUserInput(i, r, c, text);
        }
        if (style) {
          if (quotes) {
            style = { ...style, quote_prefix: true };
          }
          run.push({ c, style });
        }
      }
      // Rows with cells in the same columns make one block.
      for (let x = 0; x < run.length; x++) {
        const first = x;
        while (run[x + 1]?.c === run[x].c + 1) x++;
        const w = x - first + 1,
          list = run.slice(first, x + 1).map((e) => e.style),
          whole = first === 0 && x === run.length - 1;
        if (block && whole && block.c === run[first].c && block.w === w && block.r + block.rows.length === r && block.rows.length < 500) block.rows.push(list);
        else {
          flush();
          block = { r, c: run[first].c, w, rows: [list] };
        }
      }
    }
    flush();
    model.setSelectedCell(1, 1);
    // A formula from before formulas could fill several cells: it means the
    // cell of the range next to it.
    after.push(() => {
      for (const [row, column, text] of plainCells) {
        const array = model.getCellArrayStructure(i, row, column);
        if (typeof array === "string" || !("DynamicAnchor" in array) || (array.DynamicAnchor[0] === 1 && array.DynamicAnchor[1] === 1)) continue;
        const { style } = model.getCellStyle(i, row, column);
        model.setUserInput(i, row, column, `=${intersect(text)}`);
        model.setSelectedSheet(i);
        model.setSelectedCell(row, column);
        model.onPasteStyles([[style]]);
      }
    });
    after.push(() => hidden.forEach(([a, b, rows]) => (rows ? model.setRowsHidden(i, a, b, true) : model.setColumnsHidden(i, a, b, true))));

    for (const { at } of children(child(root, "mergeCells"), "mergeCell")) {
      const a = areaOf(at.ref ?? "");
      if (!a) continue;
      dims[0] = Math.max(dims[0], a[2]);
      dims[1] = Math.max(dims[1], a[3]);
      after.push(() => attempt(() => merge(model, i, a)));
    }
    const view = child(child(root, "sheetViews"), "sheetView"),
      pane = child(view, "pane");
    if (pane && (pane.at.state === "frozen" || pane.at.state === "frozenSplit")) {
      if (+pane.at.ySplit) model.setFrozenRowsCount(i, Math.round(+pane.at.ySplit));
      if (+pane.at.xSplit) model.setFrozenColumnsCount(i, Math.round(+pane.at.xSplit));
    }
    if (view?.at.showGridLines === "0" || view?.at.showGridLines === "false") model.setShowGridLines(i, false);
    const colour = colourOf(child(child(root, "sheetPr"), "tabColor"));
    if (colour) attempt(() => model.setSheetColor(i, colour));
    const ways = relations(parts, path);
    for (const { at } of children(child(root, "hyperlinks"), "hyperlink")) {
      const a = areaOf(at.ref ?? ""),
        way = ways.get(at["r:id"]);
      const target = way ? way.target + (at.location ? `#${at.location}` : "") : "";
      if (a && (target || at.location))
        after.push(() => {
          const { style } = model.getCellStyle(i, a[0], a[1]);
          attempt(() => model.setCellLink(i, a[0], a[1], (target ? { type: "External", target, tooltip: at.tooltip ?? null } : { type: "Internal", location: at.location, tooltip: at.tooltip ?? null }) as never));
          model.setSelectedSheet(i);
          model.setSelectedCell(a[0], a[1]);
          model.onPasteStyles([[style]]);
        });
    }
    const rules: { priority: number; range: string; rule: CfRuleInput }[] = [];
    for (const group of children(root, "conditionalFormatting"))
      for (const rule of children(group, "cfRule")) {
        const made = ruleOf(rule, dxfs);
        if (made) rules.push({ priority: +(rule.at.priority ?? 0), range: group.at.sqref, rule: made });
      }
    // The engine puts the newest first.
    rules.sort((a, b) => b.priority - a.priority);
    after.push(() => rules.forEach(({ range, rule }) => range.split(/\s+/).forEach((one) => attempt(() => model.addConditionalFormatting(i, one, rule)))));

    for (const { type } of ways.values()) {
      if (type === "comments" || type === "threadedComment") unseen.add("comments");
      if (type === "pivotTable") unseen.add("pivots");
      if (type === "table") unseen.add("tables");
      if (type === "drawing") for (const { type: inside } of relations(parts, [...ways.values()].find((w) => w.type === "drawing")!.target).values()) unseen.add(inside === "image" ? "pictures" : "charts");
    }
    if (children(child(root, "dataValidations"), "dataValidation").some((t) => t.at.type === "list")) unseen.add("dropdowns");
    const state = tag.at.state;
    if (state === "hidden" || state === "veryHidden") after.push(() => attempt(() => model.hideSheet(i)));
  }
  model.resumeEvaluation();
  model.evaluate();
  for (const step of after) step();
  const active = Math.min(sheets.length - 1, +(child(child(book, "bookViews"), "workbookView")?.at.activeTab ?? 0));
  const shown = sheets.findIndex(({ tag }, i) => i >= active && !/hidden/i.test(tag.at.state ?? ""));
  attempt(() => model.setSelectedSheet(Math.max(0, shown >= 0 ? shown : sheets.findIndex(({ tag }) => !/hidden/i.test(tag.at.state ?? "")))));
  model.evaluate();
  model.flushSendQueue();
  return { model, info, kept, unseen: [...unseen], losses: [...losses] };
}
const attempt = (what: () => void) => {
  try {
    what();
  } catch (error) {
    if (error instanceof WebAssembly.RuntimeError) throw error;
  }
};
export const colourText = (colour: Color) => (Array.isArray(colour) ? JSON.stringify(colour) : (colour ?? ""));
// The engine refuses to merge cells that all hold something.
function merge(model: Model, i: number, [r1, c1, r2, c2]: Area) {
  if (r2 - r1 < 1000)
    for (let r = r1; r <= r2; r++)
      for (let c = c1; c <= Math.min(c2, c1 + 200); c++) if ((r > r1 || c > c1) && model.getCellContent(i, r, c)) model.rangeClearContents(i, r, c, r, c);
  model.mergeCells({ sheet: i, row: r1, column: c1, width: c2 - c1 + 1, height: r2 - r1 + 1 });
}
// "@" before the ranges that are not inside a function.
function intersect(text: string) {
  let depth = 0;
  return text.replace(/"(?:[^"]|"")*"|(?:'(?:[^']|'')+'!|[\p{L}_][\p{L}\p{N}_.]*!)?(?:\$?[A-Z]{1,3}\$?\d+:\$?[A-Z]{1,3}\$?\d+|\$?[A-Z]{1,3}:\$?[A-Z]{1,3}(?![\p{L}\p{N}(])|\$?\d+:\$?\d+)|[()]/giu, (m) => {
    if (m === "(") depth++;
    else if (m === ")") depth--;
    else if (!m.startsWith('"') && !depth) return `@${m}`;
    return m;
  });
}

const OPERATORS: Record<string, string> = { equal: "Equal", notEqual: "NotEqual", greaterThan: "GreaterThan", greaterThanOrEqual: "GreaterThanOrEqual", lessThan: "LessThan", lessThanOrEqual: "LessThanOrEqual", between: "Between", notBetween: "NotBetween" };
const PERIODS: Record<string, string> = { yesterday: "Yesterday", today: "Today", tomorrow: "Tomorrow", last7Days: "Last7Days", lastWeek: "LastWeek", thisWeek: "ThisWeek", nextWeek: "NextWeek", lastMonth: "LastMonth", thisMonth: "ThisMonth", nextMonth: "NextMonth" };
// null: shown without this rule; the file keeps it either way.
function ruleOf(tag: Tag, dxfs: Dxf[]): CfRuleInput | null {
  const { type, operator, text, rank, percent, bottom, aboveAverage, timePeriod } = tag.at;
  const formulas = children(tag, "formula").map((f) => bare(f.text));
  const yes = (value: string | undefined) => value === "1" || value === "true";
  const common = { format: dxfs[+(tag.at.dxfId ?? -1)] ?? {}, stop_if_true: yes(tag.at.stopIfTrue) };
  const cfvo = (t: Tag): Cfvo => {
    const n = Number(t.at.val);
    if (t.at.type === "min") return "Min";
    if (t.at.type === "max") return "Max";
    if (t.at.type === "percent") return { Percent: n || 0 };
    if (t.at.type === "percentile") return { Percentile: n || 0 };
    return t.at.type === "num" && Number.isFinite(n) ? { Number: n } : { Formula: String(t.at.val) };
  };
  switch (type) {
    case "cellIs":
      return OPERATORS[operator] && formulas[0] ? ({ type: "CellIs", operator: OPERATORS[operator], formula: formulas[0], formula2: formulas[1] ?? null, ...common } as CfRuleInput) : null;
    case "expression":
      return formulas[0] ? { type: "Formula", formula: formulas[0], ...common } : null;
    case "containsText":
    case "notContainsText":
    case "beginsWith":
    case "endsWith":
      return text ? { type: "Text", operator: ({ containsText: "Contains", notContainsText: "DoesNotContain", beginsWith: "BeginsWith", endsWith: "EndsWith" } as const)[type], value: text, ...common } : null;
    case "duplicateValues":
      return { type: "DuplicateValues", ...common };
    case "uniqueValues":
      return { type: "UniqueValues", ...common };
    case "containsBlanks":
      return { type: "Blanks", ...common };
    case "notContainsBlanks":
      return { type: "NotBlanks", ...common };
    case "containsErrors":
      return { type: "Errors", ...common };
    case "notContainsErrors":
      return { type: "NoErrors", ...common };
    case "top10":
      return { type: yes(bottom) ? "Bottom10" : "Top10", rank: +(rank ?? 10), percent: yes(percent), ...common };
    case "aboveAverage":
      return { type: aboveAverage === "0" ? "BelowAverage" : "AboveAverage", ...common };
    case "timePeriod":
      return PERIODS[timePeriod] ? ({ type: "TimePeriod", time_period: PERIODS[timePeriod], date1: null, date2: null, ...common } as CfRuleInput) : null;
    case "colorScale": {
      const scale = child(tag, "colorScale"),
        colours = children(scale, "color");
      return { type: "ColorScale", thresholds: children(scale, "cfvo").map((t, i) => ({ cfvo: cfvo(t), color: colourOf(colours[i]) })) };
    }
    case "dataBar": {
      const bar = child(tag, "dataBar"),
        [min, max] = children(bar, "cfvo");
      const colour = colourOf(child(bar, "color"));
      return min && max ? { type: "DataBar", min: cfvo(min), max: cfvo(max), positive_color: colour, negative_color: "#FF0000", is_gradient: true, show_value: bar!.at.showValue !== "0" } : null;
    }
    default:
      return null;
  }
}
