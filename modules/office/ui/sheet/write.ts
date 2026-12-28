// The workbook as an xlsx: the file it was read from (read.ts), with its
// cells, looks, sizes and names written anew. What the engine does not know
// – charts, pictures, comments, rules, tables, pivot tables, print settings –
// is taken over from there, moved along with the rows and columns that came
// and went since.
import { z } from "zod";
import type { CellStyle, CfRuleInput, Color, Dxf } from "@ironcalc/wasm";
import { areaName, areaOf, cellName, columnName, inBlock, LAST_COLUMN, LAST_ROW, movedArea, movedSpan, shiftFormula, type Area, type Structural } from "./refs";
import { attributes, bytesOf, child, children, escape, parse, pieces, read, relations, relationsPath, zip, type Attributes, type Parts } from "./package";
import { ACROSS, borderName, BUILT_IN, columnWidth, EXTRA, ROW_PX, type Extra, type Kept } from "./read";
import { colourOf } from "./xml-values";
import type { Book } from "./book";
import { prepareCharts, writeCharts } from "./chart-file";
import { listOf, listXml } from "./lists";
import { corner } from "./own";
import type { List, Rule } from "./op";
import { areaList, areaNames, dxfXml, ruleOf, ruleXml } from "./rules";

const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
  REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  TYPES = "application/vnd.openxmlformats-officedocument.spreadsheetml.";
const DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const ORDER =
  "sheetPr dimension sheetViews sheetFormatPr cols sheetData sheetCalcPr sheetProtection protectedRanges scenarios autoFilter sortState dataConsolidate customSheetViews mergeCells phoneticPr conditionalFormatting dataValidations hyperlinks printOptions pageMargins pageSetup headerFooter rowBreaks colBreaks customProperties cellWatches ignoredErrors smartTags drawing legacyDrawing legacyDrawingHF picture oleObjects controls webPublishItems tableParts extLst".split(" ");

// ---- Formulas ----

const NEWER = new Set(
  "ACOT ACOTH AGGREGATE ARABIC ARRAYTOTEXT BASE BETA.DIST BETA.INV BINOM.DIST BINOM.DIST.RANGE BINOM.INV BITAND BITLSHIFT BITOR BITRSHIFT BITXOR BYCOL BYROW CEILING.MATH CEILING.PRECISE CHISQ.DIST CHISQ.DIST.RT CHISQ.INV CHISQ.INV.RT CHISQ.TEST CHOOSECOLS CHOOSEROWS COMBINA CONCAT CONFIDENCE.NORM CONFIDENCE.T COT COTH COVARIANCE.P COVARIANCE.S CSC CSCH DAYS DECIMAL DROP ERF.PRECISE ERFC.PRECISE EXPAND EXPON.DIST F.DIST F.DIST.RT F.INV F.INV.RT F.TEST FILTERXML FLOOR.MATH FLOOR.PRECISE FORECAST.ETS FORECAST.LINEAR FORMULATEXT GAMMA GAMMA.DIST GAMMA.INV GAMMALN.PRECISE GAUSS GROUPBY HSTACK HYPGEOM.DIST IFNA IFS IMAGE IMCOSH IMCOT IMCSC IMCSCH IMSEC IMSECH IMSINH IMTAN ISFORMULA ISOMITTED ISOWEEKNUM LAMBDA LET LOGNORM.DIST LOGNORM.INV MAKEARRAY MAP MAXIFS MINIFS MODE.MULT MODE.SNGL MUNIT NEGBINOM.DIST NORM.DIST NORM.INV NORM.S.DIST NORM.S.INV NUMBERVALUE PDURATION PERCENTILE.EXC PERCENTILE.INC PERCENTRANK.EXC PERCENTRANK.INC PERMUTATIONA PHI PIVOTBY POISSON.DIST QUARTILE.EXC QUARTILE.INC RANDARRAY RANK.AVG RANK.EQ REDUCE RRI SCAN SEC SECH SEQUENCE SHEET SHEETS SINGLE SKEW.P SORTBY STDEV.P STDEV.S SWITCH T.DIST T.DIST.2T T.DIST.RT T.INV T.INV.2T T.TEST TAKE TEXTAFTER TEXTBEFORE TEXTJOIN TEXTSPLIT TOCOL TOROW TRIMRANGE UNICHAR UNICODE UNIQUE VALUETOTEXT VAR.P VAR.S VSTACK WEBSERVICE WEIBULL.DIST WRAPCOLS WRAPROWS XLOOKUP XMATCH XOR Z.TEST".split(" "),
);
const SPILLING = /\b(UNIQUE|FILTER|SORT|SORTBY|SEQUENCE|RANDARRAY|VSTACK|HSTACK|TOCOL|TOROW|WRAPROWS|WRAPCOLS|TAKE|DROP|EXPAND|CHOOSECOLS|CHOOSEROWS|TEXTSPLIT|MAP|REDUCE|SCAN|BYROW|BYCOL|MAKEARRAY)\(/i;
const STRINGS = /("(?:[^"]|"")*"|'(?:[^']|'')*')/;
const outside = (formula: string, change: (part: string) => string) => formula.split(STRINGS).map((part, i) => (i % 2 ? part : change(part))).join("");
// LET(name;…) and LAMBDA(name;…) mark their names in files.
function ownNames(formula: string): Set<string> {
  const names = new Set<string>();
  const clean = formula.replace(new RegExp(STRINGS, "g"), (s) => "_".repeat(s.length));
  for (const m of clean.matchAll(/\b(LET|LAMBDA)\(/gi)) {
    const parts: string[] = [];
    let depth = 1,
      from = m.index + m[0].length;
    for (let i = from; i < clean.length && depth; i++) {
      if ("({".includes(clean[i])) depth++;
      else if (")}".includes(clean[i])) depth--;
      if (!depth || (depth === 1 && clean[i] === ",")) {
        parts.push(clean.slice(from, i).trim());
        from = i + 1;
      }
    }
    parts.slice(0, -1).forEach((part, i) => {
      if ((m[1].toUpperCase() === "LAMBDA" || i % 2 === 0) && /^[\p{L}_][\p{L}\p{N}_.]*$/u.test(part)) names.add(part.toLowerCase());
    });
  }
  return names;
}
export function fileFormula(formula: string): string {
  const names = /\b(LET|LAMBDA)\(/i.test(formula) ? ownNames(formula) : null;
  return outside(formula, (part) =>
    part
      .replace(/(\$?[A-Za-z]{1,3}\$?\d{1,7})#(?!REF)/g, "_xlfn.ANCHORARRAY($1)")
      .replace(/@/g, "")
      .replace(/([\p{L}_][\p{L}\p{N}_.]*)(\s*\()?/gu, (all, word: string, call?: string) => {
        if (names?.has(word.toLowerCase())) return `_xlpm.${all}`;
        if (!call) return all;
        const upper = word.toUpperCase();
        return NEWER.has(upper) ? `_xlfn.${upper}${call}` : upper === "FILTER" || upper === "SORT" ? `_xlfn._xlws.${upper}${call}` : all;
      }),
  );
}
// Whether Excel has to calculate with whole ranges to get the same.
const wants = (formula: string) => {
  if (SPILLING.test(formula) || /[A-Z]\d+#(?!REF)/i.test(formula)) return true;
  if (/\b(SUMPRODUCT|MMULT|LOOKUP|LET|LAMBDA)\(/i.test(formula)) return false;
  const range = "(?:\\$?[A-Z]{1,3}\\$?\\d+:\\$?[A-Z]{1,3}\\$?\\d+|\\$?[A-Z]{1,3}:\\$?[A-Z]{1,3})";
  return !formula.includes("@") && outside(formula, (p) => (new RegExp(`${range}\\s*[-+*/^=<>&]|[-+*/^=<>&]\\s*${range}`, "i").test(p) ? "\u0000" : "")).includes("\u0000") && !/^=\s*[^(]*$/.test(formula);
};

// ---- Looks ----

const colour = (tag: string, value: Color) => (Array.isArray(value) ? `<${tag} theme="${value[0]}"${value[1] ? ` tint="${value[1]}"` : ""}/>` : value ? `<${tag} rgb="FF${value.replace("#", "").toUpperCase()}"/>` : "");
class Looks {
  private groups: Record<"numFmts" | "fonts" | "fills" | "borders", string[]>;
  private seen = new Map<string, number>();
  private xfs: string[];
  private known = new Map<string, number>();
  private formats = new Map<string, number>();
  private next = 164;
  private xml;
  constructor(
    source: string,
    private extras: Extra[],
    private base: Kept["base"],
  ) {
    this.xml = pieces(source || `<styleSheet xmlns="${NS}"></styleSheet>`);
    const list = (name: string) => pieces(this.xml.parts.find((p) => p.name === name)?.raw ?? `<${name}/>`).parts.map((p) => p.raw);
    this.groups = { numFmts: list("numFmts"), fonts: list("fonts"), fills: list("fills"), borders: list("borders") };
    if (!this.groups.fonts.length) this.groups.fonts.push(`<font><sz val="11"/><name val="Calibri"/></font>`);
    while (this.groups.fills.length < 2) this.groups.fills.push(`<fill><patternFill patternType="${this.groups.fills.length ? "gray125" : "none"}"/></fill>`);
    if (!this.groups.borders.length) this.groups.borders.push("<border><left/><right/><top/><bottom/><diagonal/></border>");
    this.xfs = [list("cellXfs")[0] ?? '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
    for (const [id, code] of BUILT_IN) if (!this.formats.has(code)) this.formats.set(code, id);
    for (const raw of this.groups.numFmts) {
      const at = attributes(raw);
      this.next = Math.max(this.next, +at.numFmtId + 1);
      if (!this.formats.has(at.formatCode)) this.formats.set(at.formatCode, +at.numFmtId);
    }
  }
  private put(group: "fonts" | "fills" | "borders", raw: string) {
    const key = group + raw;
    let at = this.seen.get(key);
    if (at === undefined) {
      at = this.groups[group].indexOf(raw);
      if (at < 0) at = this.groups[group].push(raw) - 1;
      this.seen.set(key, at);
    }
    return at;
  }
  // The look of a rule among the file's (their numbers stay).
  private dxfs: string[] | null = null;
  rule(dxf: Dxf): number {
    this.dxfs ??= pieces(this.xml.parts.find((p) => p.name === "dxfs")?.raw ?? "<dxfs/>").parts.map((p) => p.raw);
    const raw = dxfXml(dxf),
      at = this.dxfs.indexOf(raw);
    return at < 0 ? this.dxfs.push(raw) - 1 : at;
  }
  // The cell nobody has touched (the engine's own look).
  plain(style: CellStyle) {
    const { font: f } = style;
    return f.name === "Inter" && (f.sz === 12 || f.sz === Math.round(this.base.size)) && !f.b && !f.i && !f.u && !f.strike && !f.color && !style.fill.color && style.num_fmt === "general" && !style.quote_prefix && !Object.values(style.border).some(Boolean) && (!style.alignment || ((style.alignment.horizontal ?? "general") === "general" && (style.alignment.vertical ?? "bottom") === "bottom" && !style.alignment.wrap_text));
  }
  of(style: CellStyle): number {
    if (this.plain(style)) return 0;
    const key = JSON.stringify(style);
    const known = this.known.get(key);
    if (known !== undefined) return known;
    const { font: f, alignment: a, border: b } = style;
    const extra = f.family >= EXTRA ? this.extras[f.family - EXTRA] : undefined,
      own = f.name === "Inter";
    const flag = (name: string, set: boolean) => (set ? `<${name}/>` : "");
    const font = this.put(
      "fonts",
      `<font>${flag("b", f.b)}${flag("i", f.i)}${flag("strike", f.strike)}${flag("u", f.u)}<sz val="${f.sz}"/>${colour("color", f.color)}<name val="${escape(own ? this.base.name : f.name)}"/><family val="${extra ? (extra.family ?? 2) : f.family}"/>${!own && (f.scheme === "minor" || f.scheme === "major") ? `<scheme val="${f.scheme}"/>` : ""}</font>`,
    );
    const fill = extra?.fill && extra.shown === JSON.stringify(style.fill.color ?? "") ? this.put("fills", extra.fill) : style.fill.color ? this.put("fills", `<fill><patternFill patternType="solid">${colour("fgColor", style.fill.color)}<bgColor indexed="64"/></patternFill></fill>`) : 0;
    const side = (name: "left" | "right" | "top" | "bottom") => (b[name] ? `<${name} style="${borderName(b[name]!.style)}">${colour("color", b[name]!.color) || '<color auto="1"/>'}</${name}>` : `<${name}/>`);
    const border = b.left || b.right || b.top || b.bottom ? this.put("borders", `<border>${side("left")}${side("right")}${side("top")}${side("bottom")}<diagonal/></border>`) : 0;
    let format = this.formats.get(style.num_fmt);
    if (format === undefined) {
      this.formats.set(style.num_fmt, (format = this.next++));
      this.groups.numFmts.push(`<numFmt numFmtId="${format}" formatCode="${escape(style.num_fmt)}"/>`);
    }
    const align: Attributes = {};
    if (a?.horizontal && a.horizontal !== "general") align.horizontal = ACROSS.find((one) => one.toLowerCase() === a.horizontal.toLowerCase()) ?? a.horizontal;
    if (a?.vertical && a.vertical !== "bottom") align.vertical = a.vertical;
    if (a?.wrap_text) align.wrapText = "1";
    Object.assign(align, extra?.align);
    const list = (o: Record<string, string>) => Object.entries(o).map(([k, v]) => ` ${k}="${escape(v)}"`).join("");
    const inner = (Object.keys(align).length ? `<alignment${list(align)}/>` : "") + (extra?.protect ? `<protection${list(extra.protect)}/>` : "");
    const xf = `<xf numFmtId="${format}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="${extra?.xf ?? 0}"${format ? ' applyNumberFormat="1"' : ""} applyFont="1"${fill ? ' applyFill="1"' : ""}${border ? ' applyBorder="1"' : ""}${Object.keys(align).length ? ' applyAlignment="1"' : ""}${extra?.protect ? ' applyProtection="1"' : ""}${style.quote_prefix ? ' quotePrefix="1"' : ""}${inner ? `>${inner}</xf>` : "/>"}`;
    let at = this.xfs.indexOf(xf, 1);
    if (at < 0) at = this.xfs.push(xf) - 1;
    this.known.set(key, at);
    return at;
  }
  toString() {
    const group = (name: string, list: string[]) => (list.length ? `<${name} count="${list.length}">${list.join("")}</${name}>` : "");
    const own = new Map(Object.entries(this.groups).map(([name, list]) => [name, group(name, list)]));
    own.set("cellXfs", group("cellXfs", this.xfs));
    const old = Object.fromEntries(this.xml.parts.map((p) => [p.name, p.raw]));
    if (this.dxfs?.length) own.set("dxfs", group("dxfs", this.dxfs));
    old.cellStyleXfs ??= '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>';
    return DECLARATION + this.xml.root + ["numFmts", "fonts", "fills", "borders", "cellStyleXfs", "cellXfs", "cellStyles", "dxfs", "tableStyles", "colors", "extLst"].map((name) => own.get(name) ?? old[name] ?? "").join("") + "</styleSheet>";
  }
}

// ---- What moved since ----

const areas = (list: string, by: Structural) =>
  by.k === "name"
    ? list
    : list
        .split(/\s+/)
        .flatMap((one) => {
          const a = areaOf(one);
          if (!a) return [one];
          const b = movedArea(a, by);
          return b ? [areaName(b)] : [];
        })
        .join(" ");
// The parts of a sheet that point at its own cells. "" where nothing is left.
function followed(raw: string, own: string, mine: boolean, by: Structural): string {
  const formula = (text: string) => escape(shiftFormula(parse(`<a>${text}</a>`).text, own, by));
  let out = raw.replace(/<((?:\w+:)?(?:f|formula|formula1|formula2))>([^<]*)<\/\1>/g, (_, tag, text) => `<${tag}>${formula(text)}</${tag}>`);
  if (!mine || by.k === "name") return out;
  let gone = false;
  out = out.replace(/\s(sqref|ref|activeCell|topLeftCell)="([^"]*)"/g, (_, name, list) => {
    const next = areas(list, by);
    if (!next) gone = true;
    return ` ${name}="${next}"`;
  });
  out = out.replace(/<(\w+:)?sqref>([^<]*)<\/\1sqref>/g, (_, p = "", list) => `<${p}sqref>${areas(list, by) || "XFD1048576"}</${p}sqref>`);
  if (/^<(\w+:)?(rowBreaks|colBreaks)/.test(out) && /rowBreaks/.test(out.slice(0, 20)) === (by.k === "ir" || by.k === "dr")) out = out.replace(/\sid="(\d+)"/g, (_, id) => ` id="${movedSpan(1, Math.max(1, +id), by)?.[1] ?? 1}"`);
  return gone && /^<(\w+:)?(autoFilter|conditionalFormatting|sortState|table)\b/.test(out) ? "" : out;
}
// Pictures and charts sit between cells, counted from 0.
function anchored(xml: string, by: Structural): string {
  if (by.k === "name") return xml;
  const tag = by.k === "ir" || by.k === "dr" ? "row" : "col";
  return xml.replace(new RegExp(`<((?:\\w+:)?${tag})>(\\d+)</\\1>`, "g"), (_, name, n) => `<${name}>${(movedSpan(+n + 1, +n + 1, by)?.[0] ?? by.at) - 1}</${name}>`);
}
function comments(xml: string, by: Structural): string {
  if (by.k === "name") return xml;
  return xml.replace(/<((?:\w+:)?(?:comment|threadedComment))\s([^>]*?)ref="([^"]+)"([^>]*)>([\s\S]*?)<\/\1>/g, (_, tag, a, ref, b, inner) => {
    const next = areas(ref, by);
    return next ? `<${tag} ${a}ref="${next}"${b}>${inner}</${tag}>` : "";
  });
}
// The boxes of comments, in the drawing format from before.
function boxes(xml: string, by: Structural): string {
  if (by.k === "name") return xml;
  const rows = by.k === "ir" || by.k === "dr";
  return xml.replace(/<v:shape\s[\s\S]*?<\/v:shape>/g, (drawn) => {
    const at = new RegExp(`<x:${rows ? "Row" : "Column"}>(\\d+)</x:${rows ? "Row" : "Column"}>`).exec(drawn);
    if (!at) return drawn;
    const span = movedSpan(+at[1] + 1, +at[1] + 1, by);
    if (!span) return "";
    const d = span[0] - 1 - +at[1];
    return drawn.replace(at[0], at[0].replace(at[1], String(+at[1] + d))).replace(/<x:Anchor>([^<]*)<\/x:Anchor>/, (_, list: string) => {
      const n = list.split(",").map(Number);
      for (const i of rows ? [2, 6] : [0, 4]) n[i] = Math.max(0, n[i] + d);
      return `<x:Anchor>${n.join(", ")}</x:Anchor>`;
    });
  });
}

// Marks the file's rules while they follow their cells (own.ts, `src`).
const SOURCE = "flowplan-src";
// The rules of a sheet: those of the file as they stand there, with the cells
// they are for now, new and changed ones written; what the engine does not
// know stays as it was. Gone ones go from the newer list at the end, too.
function conditional(frame: Frame, rules: Rule[], looks: Looks) {
  const id = (raw: string) => /<(?:\w+:)?id>([^<]*)<\/(?:\w+:)?id>/.exec(raw)?.[1];
  const known = new Map<number, { raw: string; areas: Area[] }>(),
    out: string[] = [],
    ends = frame.parts.find((p) => p.name === "extLst");
  let more = rules.length;
  for (const part of frame.parts.filter((p) => p.name === "conditionalFormatting")) {
    const { root, parts } = pieces(part.raw);
    const others = parts.map(({ name, raw }) => {
      const clean = raw.replace(new RegExp(` ${SOURCE}="\\d+"`), "");
      if (name !== "cfRule") return clean;
      if (!ruleOf(parse(raw), [])) return clean.replace(/\spriority="\d+"/, () => ` priority="${++more}"`);
      known.set(+attributes(raw.slice(0, raw.indexOf(">")))[SOURCE], { raw: clean, areas: areaList(attributes(root).sqref ?? "") });
      return "";
    }).join("");
    if (/<cfRule\b/.test(others)) out.push(`${root}${others}</conditionalFormatting>`);
  }
  rules.forEach((rule, n) => {
    const old = rule.src === undefined ? undefined : known.get(rule.src),
      says = (one: CfRuleInput | null) => JSON.stringify({ ...one, format: {} });
    const raw = old && !old.raw.includes("#REF!") && String(corner(old.areas)) === String(corner(rule.areas)) && says(ruleOf(parse(old.raw), [])) === says(rule.rule) ? old.raw : null;
    if (raw) known.delete(rule.src!);
    const xml = raw ? raw.replace(/^(<cfRule\b[^>]*?)\spriority="\d+"/, `$1 priority="${n + 1}"`) : ruleXml(rule, n + 1, fileFormula, (dxf) => looks.rule(dxf));
    // Without the newer list there is nothing it could point at.
    if (xml) out.push(`<conditionalFormatting sqref="${areaNames(rule.areas)}">${raw && !ends ? xml.replace(/<extLst>[\s\S]*?<\/extLst>/, "") : xml}</conditionalFormatting>`);
  });
  for (const { raw } of known.values()) {
    const name = id(raw);
    if (name && ends) ends.raw = ends.raw.replace(new RegExp(`<(\\w+:)?cfRule\\b[^>]*\\sid="${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^>]*(?:/>|>[\\s\\S]*?</\\1cfRule>)`), "").replace(/<(\w+:)?conditionalFormatting\b[^>]*>\s*(?:<\w+:sqref>[^<]*<\/\w+:sqref>)?\s*<\/\1conditionalFormatting>/g, "");
  }
  if (ends) {
    ends.raw = ends.raw.replace(/<ext\b[^>]*>\s*<(\w+:)?conditionalFormattings\b[^>]*>\s*<\/\1conditionalFormattings>\s*<\/ext>/g, "");
    if (!/<ext\b/.test(ends.raw)) frame.parts = frame.parts.filter((p) => p !== ends);
  }
  frame.parts = frame.parts.filter((p) => p.name !== "conditionalFormatting");
  frame.parts.push(...out.map((raw) => ({ name: "conditionalFormatting", raw })));
}

// The dropdown lists of a sheet, all in one place; its other validations stay.
function chosen(frame: Frame, lists: List[], all: boolean) {
  const rest = (raw: string) => {
    const { root, parts } = pieces(raw);
    const kept = parts.filter((p) => !/(^|:)dataValidation$/.test(p.name) || (!(all && listOf(parse(p.raw))) && !/\ssqref="\s*"/.test(p.raw)));
    return { root, kept: kept.map((p) => p.raw) };
  };
  const old = frame.parts.find((p) => p.name === "dataValidations"),
    { root, kept } = old ? rest(old.raw) : { root: "<dataValidations>", kept: [] };
  frame.parts = frame.parts.filter((p) => p !== old);
  const own = [...kept, ...lists.map((list) => listXml(list, fileFormula))];
  if (own.length) frame.parts.push({ name: "dataValidations", raw: `${root.replace(/\scount="\d*"/, "").replace(/>$/, ` count="${own.length}">`)}${own.join("")}</dataValidations>` });
  const ends = frame.parts.find((p) => p.name === "extLst");
  if (!ends || !all) return;
  ends.raw = ends.raw.replace(/<ext\b[^>]*>\s*(<(\w+:)?dataValidations\b[\s\S]*?<\/\2dataValidations>)\s*<\/ext>/g, (ext, inner: string) => {
    const { root, kept } = rest(inner);
    if (!kept.length) return "";
    return ext.replace(inner, () => `${root.replace(/\scount="\d*"/, ` count="${kept.length}"`)}${kept.join("")}${/<\/[^>]*>$/.exec(inner)![0]}`);
  });
  if (!/<ext\b/.test(ends.raw)) frame.parts = frame.parts.filter((p) => p !== ends);
}

type Frame = { path: string; root: string; parts: { name: string; raw: string }[]; rows: Record<number, string>; columns: Record<number, string>; relations: string };
const renumber = (list: Record<number, string>, by: Structural, rows: boolean) => {
  if (by.k === "name" || (by.k === "ir" || by.k === "dr") !== rows) return list;
  return Object.fromEntries(Object.entries(list).flatMap(([n, v]) => {
    const span = movedSpan(+n, +n, by);
    return span ? [[span[0], v]] : [];
  }));
};

// `readLists`: its dropdown lists were read, too (sessions from before that keep
// what the file has).
export async function writeXlsx(book: Book, kept: Kept, pause: () => Promise<void> = async () => {}, readLists = true): Promise<Uint8Array[]> {
  const m = book.model,
    parts: Parts = new Map(kept.parts);
  const text = (path: string) => read(parts, path),
    put = (path: string, xml: string) => {
      parts.set(path, bytesOf(xml));
    };
  const office = [...relations(parts, "").values()].find((r) => r.type === "officeDocument")?.target ?? "xl/workbook.xml",
    folder = office.slice(0, office.lastIndexOf("/") + 1);
  const links = relations(parts, office);
  const place = (type: string, name: string) => [...links.values()].find((r) => r.type === type)?.target ?? folder + name;

  // The frames of the sheets as they were read, brought to where they are now.
  const frames: Record<string, Frame> = {},
    names: Record<string, string> = {};
  const tags = children(child(parse(text(office)), "sheets"), "sheet");
  for (const [id, sheet] of Object.entries(kept.sheets)) {
    const { root, parts: list } = pieces(text(sheet.path));
    let src = 0;
    const numbered = (p: { name: string; raw: string }) => (p.name === "conditionalFormatting" ? { ...p, raw: p.raw.replace(/<cfRule\b/g, (tag) => `${tag} ${SOURCE}="${src++}"`) } : p);
    frames[id] = { ...sheet, root, parts: list.filter((p) => p.name !== "cols" && p.name !== "sheetData").map(numbered), relations: text(relationsPath(sheet.path)) };
    names[id] = tags.find((t) => links.get(t.at["r:id"] ?? t.at.id)?.target === sheet.path)?.at.name ?? "";
  }
  const everywhere = [...parts.keys()].filter((path) => /\/(charts|pivotCache)\/[^/]+\.xml$/.test(path));
  const definedNames = kept.names.map((n) => ({ ...n }));
  let free = 1 + Math.max(0, ...[...parts.keys()].map((path) => +(/worksheets\/sheet(\d+)\.xml$/.exec(path)?.[1] ?? 0)));
  for (const step of book.info.trace) {
    if (step.k === "copy") {
      const source = frames[step.of];
      // The copy goes without what belongs to one sheet only.
      if (source) frames[step.s] = { ...source, path: `${folder}worksheets/sheet${free++}.xml`, relations: "", parts: source.parts.filter((p) => !/^(drawing|legacyDrawing|legacyDrawingHF|picture|oleObjects|controls|tableParts|pageSetup|customProperties|extLst)$/.test(p.name)) };
      continue;
    }
    const by: Structural = step.k === "name" ? step : { ...step, name: names[step.s] ?? step.name };
    for (const [id, frame] of Object.entries(frames)) {
      const mine = id === step.s;
      frame.parts = frame.parts.flatMap((p) => {
        const raw = followed(p.raw, names[id] ?? "", mine, by);
        return raw ? [{ ...p, raw }] : [];
      });
      if (!mine) continue;
      frame.rows = renumber(frame.rows, by, true);
      frame.columns = renumber(frame.columns, by, false);
      for (const way of relationsOf(frame, parts)) {
        const old = text(way.target);
        const change = way.type === "drawing" ? anchored : way.type === "comments" || way.type === "threadedComment" ? comments : way.type === "vmlDrawing" ? boxes : way.type === "table" || way.type === "pivotTable" ? (xml: string, b: Structural) => followed(xml, by.k === "name" ? "" : by.name, true, b) : null;
        if (old && change) put(way.target, change(old, by));
      }
    }
    for (const path of everywhere) {
      let xml = followed(text(path), "", false, by);
      xml = xml.replace(/<worksheetSource\s[^>]*>/, (tag) => {
        const at = attributes(tag);
        if (by.k === "name") return at.sheet === by.from ? tag.replace(/sheet="[^"]*"/, `sheet="${escape(by.to)}"`) : tag;
        return at.sheet === by.name && at.ref ? tag.replace(/\sref="[^"]*"/, ` ref="${areas(at.ref, by) || at.ref}"`) : tag;
      });
      put(path, xml);
    }
    for (const name of definedNames) name.text = shiftFormula(name.text, name.scope ? (names[name.scope] ?? "") : "", by);
    if (step.k === "name") names[step.s] = step.to;
  }

  const added = new Map<string, string>();
  writeCharts(book, parts, frames, prepareCharts(book), added);

  // The engine shows cells with their conditional formats, and dates as
  // dates: from here on it is asked for bare looks and bare numbers.
  const sheets = book.sheets();
  const looks = new Looks(text(place("styles", "styles.xml")), kept.extras, kept.base);
  const strings = new Map<string, number>(),
    texts: string[] = [];
  const string = (value: string) => {
    let at = strings.get(value);
    if (at === undefined) {
      strings.set(value, (at = texts.length));
      texts.push(Object.hasOwn(kept.rich, value) ? kept.rich[value] : `<si><t${/^\s|\s$|\n/.test(value) ? ' xml:space="preserve"' : ""}>${escape(value)}</t></si>`);
    }
    return at;
  };
  let spills = false,
    since = Date.now();
  const rest = async () => {
    if (Date.now() - since < 24) return;
    await pause();
    since = Date.now();
  };
  const colourValue = (value: Color) => m.resolveColor(value);
  for (const [i, sheet] of sheets.entries()) {
    const id = sheet.id,
      [rows, columns] = book.size(id);
    for (let n = m.getConditionalFormattingList(i).length; n > 0; n--) m.deleteConditionalFormatting(i, 0);
    const frame = (frames[id] ??= { path: `${folder}worksheets/sheet${free++}.xml`, root: `<worksheet xmlns="${NS}">`, parts: [], rows: {}, columns: {}, relations: "" });
    conditional(frame, book.info.rules?.[id] ?? [], looks);
    chosen(frame, book.info.lists?.[id] ?? [], readLists);
    const hiddenRows = new Set<number>(),
      hiddenColumns = new Set<number>();
    for (let c = 1; c <= columns; c++) if (m.getColumnWidth(i, c) === 0) hiddenColumns.add(c);
    for (let r = 1; r <= rows; r++) if (m.getRowHeight(i, r) === 0) hiddenRows.add(r);
    if (hiddenColumns.size) m.setColumnsHidden(i, 1, columns, false);
    if (hiddenRows.size) m.setRowsHidden(i, 1, rows, false);
    // Columns.
    const cols: { from: number; to: number; at: string }[] = [];
    for (let c = 1; c <= Math.max(columns, 1); c++) {
      const px = m.getColumnWidth(i, c),
        style = m.getCellStyle(i, LAST_ROW, c).style,
        xf = looks.of(style);
      const at = `${px !== 90 ? ` width="${columnWidth(px)}" customWidth="1"` : xf || hiddenColumns.has(c) || frame.columns[c] ? ' width="10.85"' : ""}${xf ? ` style="${xf}"` : ""}${hiddenColumns.has(c) ? ' hidden="1"' : ""}${frame.columns[c] ?? ""}`;
      const last = cols[cols.length - 1];
      if (!at) continue;
      if (last?.to === c - 1 && last.at === at) last.to = c;
      else cols.push({ from: c, to: c, at });
    }
    // Looks first, then the numbers without their formats.
    type Cell = { c: number; xf: number };
    const lines: { r: number; xf: number; px: number; cells: Cell[] }[] = [];
    for (let r = 1; r <= rows; r++) {
      const cells = [...m.getColumnsWithData(i, r)].sort((a, b) => a - b).map((c): Cell => ({ c, xf: looks.of(m.getCellStyle(i, r, c).style) }));
      const xf = looks.of(m.getCellStyle(i, r, LAST_COLUMN).style),
        px = m.getRowHeight(i, r);
      if (cells.length || xf || px !== 25 || hiddenRows.has(r) || frame.rows[r]) lines.push({ r, xf, px, cells });
      await rest();
    }
    if (columns) m.updateRangeStyle({ sheet: i, row: 1, column: 1, width: columns, height: LAST_ROW }, "num_fmt", "0.00000000000000E+00");
    const data: string[] = [];
    let last = 1;
    for (const { r, xf, px, cells } of lines) {
      let line = `<row r="${r}"${xf ? ` s="${xf}" customFormat="1"` : ""}${px !== 25 ? ` ht="${Math.round((px / ROW_PX) * 100) / 100}" customHeight="1"` : ""}${hiddenRows.has(r) ? ' hidden="1"' : ""}${frame.rows[r] ?? ""}>`;
      for (const { c, xf: s } of cells) {
        last = Math.max(last, c);
        const content = m.getCellContent(i, r, c),
          kind = m.getCellType(i, r, c),
          style = s ? ` s="${s}"` : "";
        const open = `<c r="${cellName(r, c)}"${style}`;
        const array = content ? m.getCellArrayStructure(i, r, c) : "SingleCell";
        const child = inBlock(array) && ("DynamicChild" in array || "ArrayChild" in array);
        const formula = content.startsWith("=") && !child;
        if (!content) {
          if (s === xf && s) continue;
          line += `${open}/>`;
          continue;
        }
        const shown = formula || child ? m.getFormattedCellValue(i, r, c) : "";
        let f = "",
          more = "";
        if (formula) {
          const anchor = inBlock(array) ? ("DynamicAnchor" in array ? array.DynamicAnchor : "ArrayAnchor" in array ? array.ArrayAnchor : null) : null;
          const fixed = inBlock(array) && "ArrayAnchor" in array;
          const [w, h] = anchor ?? [1, 1];
          if (fixed || w > 1 || h > 1 || wants(content)) {
            if (!fixed) {
              spills = true;
              more = ' cm="1"';
            }
            f = `<f t="array" ref="${areaName([r, c, r + h - 1, c + w - 1])}">${escape(fileFormula(content.slice(1)))}</f>`;
          } else f = `<f>${escape(fileFormula(content.slice(1)))}</f>`;
        }
        if (kind === 1) {
          const n = Number(formula || child ? shown : content);
          line += Number.isFinite(n) ? `${open}${more}>${f}<v>${n}</v></c>` : `${open}${more}>${f}</c>`;
        } else if (kind === 4) line += `${open}${more} t="b">${f}<v>${(formula || child ? shown : content) === "TRUE" ? 1 : 0}</v></c>`;
        else if (kind === 16) {
          const error = formula || child ? shown : content;
          // Names the engine does not know: Excel may.
          line += /^#(DIV\/0!|N\/A|NULL!|NUM!|REF!|VALUE!)$/.test(error) ? `${open}${more} t="e">${f}<v>${error}</v></c>` : `${open}${more}>${f}</c>`;
        } else if (formula || child) line += `${open}${more} t="str">${f}<v>${escape(shown)}</v></c>`;
        else line += `${open} t="s"><v>${string(content.startsWith("'") ? content.slice(1) : content)}</v></c>`;
      }
      data.push(`${line}</row>`);
      await rest();
    }

    // Everything around the cells.
    const now = new Map<string, string>();
    const old = (name: string) => frame.parts.find((p) => p.name === name)?.raw ?? "";
    now.set("dimension", `<dimension ref="${areaName([1, 1, Math.max(1, lines[lines.length - 1]?.r ?? 1), last])}"/>`);
    const view = attributes(/<sheetView\b[^>]*>/.exec(old("sheetViews"))?.[0] ?? "");
    for (const name of ["tabSelected", "showGridLines", "topLeftCell", "workbookViewId"]) delete view[name];
    const [fr, fc] = [m.getFrozenRowsCount(i), m.getFrozenColumnsCount(i)];
    const pane = fr || fc ? `<pane${fc ? ` xSplit="${fc}"` : ""}${fr ? ` ySplit="${fr}"` : ""} topLeftCell="${cellName(fr + 1, fc + 1)}" activePane="${fr && fc ? "bottomRight" : fr ? "bottomLeft" : "topRight"}" state="frozen"/>` : "";
    const open = i === firstShown(sheets);
    now.set("sheetViews", `<sheetViews><sheetView${Object.entries(view).map(([k, v]) => ` ${k}="${escape(v)}"`).join("")}${m.getShowGridLines(i) ? "" : ' showGridLines="0"'}${open ? ' tabSelected="1"' : ""} workbookViewId="0">${pane}</sheetView></sheetViews>`);
    now.set("sheetFormatPr", old("sheetFormatPr") || '<sheetFormatPr defaultRowHeight="15"/>');
    if (cols.length) now.set("cols", `<cols>${cols.map((c) => `<col min="${c.from}" max="${c.to}"${c.at}/>`).join("")}</cols>`);
    now.set("sheetData", `<sheetData>${data.join("")}</sheetData>`);
    const sheetPr = old("sheetPr"),
      had = colourOf(child(parse(sheetPr || "<a/>"), "tabColor"));
    if (colourValue(sheet.color) !== colourValue(had)) {
      const tab = colour("tabColor", sheet.color),
        clean = sheetPr.replace(/<tabColor\b[^>]*?(\/>|>[\s\S]*?<\/tabColor>)/, "");
      now.set("sheetPr", !clean ? `<sheetPr>${tab}</sheetPr>` : clean.endsWith("/>") && !clean.includes("</sheetPr>") ? clean.replace(/\/>$/, `>${tab}</sheetPr>`) : clean.replace(/^(<sheetPr\b[^>]*>)/, `$1${tab}`));
    }
    const merged = m.getMergedCells(i);
    now.set("mergeCells", merged.length ? `<mergeCells count="${merged.length}">${merged.map((a) => `<mergeCell ref="${areaName([a.row, a.column, a.row + a.height - 1, a.column + a.width - 1])}"/>`).join("")}</mergeCells>` : "");
    const ways = children(parse(frame.relations || "<a/>"), "Relationship").filter((t) => !t.at.Type.endsWith("/hyperlink")).map((t) => t.at);
    const hyperlinks = m.getLinks(i).filter((l) => !l.dynamic).map((l, n) => {
      const tip = l.tooltip ? ` tooltip="${escape(l.tooltip)}"` : "",
        ref = cellName(l.row, l.column);
      if (l.type === "Internal") return `<hyperlink ref="${ref}" location="${escape(l.location)}"${tip}/>`;
      ways.push({ Id: `fpLink${n + 1}`, Type: `${REL}/hyperlink`, Target: l.target, TargetMode: "External" });
      return `<hyperlink xmlns:r="${REL}" ref="${ref}" r:id="fpLink${n + 1}"${tip}/>`;
    });
    now.set("hyperlinks", hyperlinks.length ? `<hyperlinks>${hyperlinks.join("")}</hyperlinks>` : "");
    // Tables name their columns after the cells above them.
    let tables = old("tableParts");
    for (const at of ways.filter((w) => w.Type.endsWith("/table"))) {
      const path = relations(new Map([[relationsPath(frame.path), bytesOf(frame.relations)]]), frame.path).get(at.Id)!.target;
      const xml = table(text(path), (r, c) => (m.getCellType(i, r, c) === 2 ? m.getCellContent(i, r, c).replace(/^'/, "") : m.getFormattedCellValue(i, r, c)));
      if (xml) put(path, xml);
      else {
        tables = tables.replace(new RegExp(`<tablePart\\b[^>]*"${at.Id}"[^>]*/>`), "");
        ways.splice(ways.indexOf(at), 1);
      }
    }
    if (tables) now.set("tableParts", /<tablePart\b/.test(tables) ? tables.replace(/count="\d+"/, `count="${tables.match(/<tablePart\b/g)!.length}"`) : "");
    const all = [...frame.parts.filter((p) => !now.has(p.name)), ...[...now].filter(([, raw]) => raw).map(([name, raw]) => ({ name, raw }))];
    const rank = (name: string) => (ORDER.indexOf(name) + 1 || (name.includes(":") ? ORDER.indexOf("controls") : ORDER.length)) - 0;
    const body = all.map((p, n) => ({ ...p, n })).sort((a, b) => rank(a.name) - rank(b.name) || a.n - b.n);
    put(frame.path, `${DECLARATION}${frame.root}${body.map((p) => p.raw).join("")}</worksheet>`);
    if (ways.length) put(relationsPath(frame.path), relationsXml(ways));
    else parts.delete(relationsPath(frame.path));
    await rest();
  }

  // The workbook, and what belongs to all of it.
  const book_ = pieces(text(office));
  const bookLinks = children(parse(text(relationsPath(office))), "Relationship").map((t) => t.at).filter((at) => !/\/(calcChain|sharedStrings|styles|sheetMetadata|worksheet)$/.test(at.Type));
  const others = tags.filter((t) => links.get(t.at["r:id"] ?? t.at.id)?.type !== "worksheet");
  const relative = (path: string) => (path.startsWith(folder) ? path.slice(folder.length) : `/${path}`);
  let sheetId = Math.max(0, ...tags.map((t) => +t.at.sheetId || 0));
  const list = sheets.map((sheet, i) => {
    bookLinks.push({ Id: `fpSheet${i + 1}`, Type: `${REL}/worksheet`, Target: relative(frames[sheet.id].path) });
    const before = kept.sheets[sheet.id] && tags.find((t) => links.get(t.at["r:id"] ?? t.at.id)?.target === kept.sheets[sheet.id].path);
    return `<sheet xmlns:r="${REL}" name="${escape(sheet.name)}" sheetId="${before ? before.at.sheetId : ++sheetId}"${sheet.hidden ? ` state="${before?.at.state === "veryHidden" ? "veryHidden" : "hidden"}"` : ""} r:id="fpSheet${i + 1}"/>`;
  });
  // Chart sheets stay behind the sheet they followed.
  const places = sheets.map((sheet) => sheet.id);
  for (const t of others) {
    const before = tags.slice(0, tags.indexOf(t)).reverse().map((one) => (others.includes(one) ? one.at.name : Object.keys(kept.sheets).find((id) => kept.sheets[id].path === links.get(one.at["r:id"] ?? one.at.id)?.target))).find((id) => id !== undefined && places.includes(id));
    const at = before === undefined ? 0 : places.indexOf(before) + 1;
    places.splice(at, 0, t.at.name);
    list.splice(at, 0, `<sheet xmlns:r="${REL}" name="${escape(t.at.name)}" sheetId="${t.at.sheetId}"${t.at.state ? ` state="${t.at.state}"` : ""} r:id="${t.at["r:id"] ?? t.at.id}"/>`);
  }
  put(place("styles", "styles.xml"), looks.toString());
  bookLinks.push({ Id: "fpStyles", Type: `${REL}/styles`, Target: relative(place("styles", "styles.xml")) });
  const stringsPath = place("sharedStrings", "sharedStrings.xml");
  parts.delete(stringsPath);
  if (texts.length) {
    put(stringsPath, `${DECLARATION}<sst xmlns="${NS}" uniqueCount="${texts.length}">${texts.join("")}</sst>`);
    bookLinks.push({ Id: "fpStrings", Type: `${REL}/sharedStrings`, Target: relative(stringsPath) });
  }
  for (const [path] of parts) if (/\/(calcChain|metadata)\.xml$/.test(path)) parts.delete(path);
  if (spills) {
    put(`${folder}metadata.xml`, `${DECLARATION}<metadata xmlns="${NS}" xmlns:xda="http://schemas.microsoft.com/office/spreadsheetml/2017/dynamicarray"><metadataTypes count="1"><metadataType name="XLDAPR" minSupportedVersion="120000" copy="1" pasteAll="1" pasteValues="1" merge="1" splitFirst="1" rowColShift="1" clearFormats="1" clearComments="1" assign="1" coerce="1" cellMeta="1"/></metadataTypes><futureMetadata name="XLDAPR" count="1"><bk><extLst><ext uri="{bdbb8cdc-fa1e-496e-a857-3c3f30c029c3}"><xda:dynamicArrayProperties fDynamic="1" fCollapsed="0"/></ext></extLst></bk></futureMetadata><cellMetadata count="1"><bk><rc t="1" v="0"/></bk></cellMetadata></metadata>`);
    bookLinks.push({ Id: "fpMetadata", Type: `${REL}/sheetMetadata`, Target: "metadata.xml" });
  }
  put(relationsPath(office), relationsXml(bookLinks));
  const modelNames = m.getDefinedNameList();
  const named = [
    ...modelNames.map((n) => {
      const old = definedNames.find((d) => d.name.toLowerCase() === n.name.toLowerCase() && (d.scope === null ? undefined : book.index(d.scope)) === n.scope);
      const at: Attributes = { ...(old && savedAttributes(old.raw)), name: n.name };
      return { at, scope: n.scope, text: fileFormula(n.formula.replace(/^=/, "")) };
    }),
    // Print areas and what else the engine did not take.
    ...definedNames
      .filter((d) => !modelNames.some((n) => n.name.toLowerCase() === d.name.toLowerCase() && n.scope === (d.scope === null ? undefined : book.index(d.scope))))
      .filter((d) => (d.scope === null || (d.scope !== "" && book.index(d.scope) >= 0)) && !(d.name.startsWith("_xlnm.") && d.text.includes("#REF!")))
      .map((d) => ({ at: savedAttributes(d.raw), scope: d.scope === null ? undefined : book.index(d.scope), text: d.text })),
  ].map(({ at, scope, text: value }) => {
    delete at.localSheetId;
    return `<definedName${Object.entries(at).map(([k, v]) => ` ${k}="${escape(v)}"`).join("")}${scope === undefined ? "" : ` localSheetId="${places.indexOf(sheets[scope].id)}"`}>${escape(value)}</definedName>`;
  });
  const front = places.indexOf(sheets[firstShown(sheets)].id);
  const own = new Map([
    ["sheets", `<sheets>${list.join("")}</sheets>`],
    ["definedNames", named.length ? `<definedNames>${named.join("")}</definedNames>` : ""],
    ["calcPr", '<calcPr calcId="191029" fullCalcOnLoad="1"/>'],
  ]);
  const bookParts = book_.parts.filter((p) => !own.has(p.name)).map((p) => (p.name === "bookViews" ? { ...p, raw: p.raw.replace(/\s(activeTab|firstSheet)="\d+"/g, "").replace(/<workbookView\b/, `<workbookView activeTab="${front}"`) } : p));
  const order = "fileVersion fileSharing workbookPr workbookProtection bookViews sheets functionGroups externalReferences definedNames calcPr oleSize customWorkbookViews pivotCaches".split(" ");
  const position = (name: string) => order.indexOf(name) + 1 || (name.includes(":") ? 3.5 : 99);
  const whole = [...bookParts, ...[...own].map(([name, raw]) => ({ name, raw }))].map((p, n) => ({ ...p, n })).sort((a, b) => position(a.name) - position(b.name) || a.n - b.n);
  put(office, `${DECLARATION}${book_.root}${whole.map((p) => p.raw).join("")}</workbook>`);

  // Only what something still points at stays in the file.
  const reached = new Set<string>(["[Content_Types].xml"]);
  const visit = (path: string) => {
    const at = path ? relationsPath(path) : "_rels/.rels";
    if (!parts.has(at)) return;
    reached.add(at);
    for (const { target, external } of relations(parts, path).values())
      if (!external && parts.has(target) && !reached.has(target)) {
        reached.add(target);
        visit(target);
      }
  };
  visit("");
  for (const path of parts.keys()) if (!reached.has(path)) parts.delete(path);
  const types = parse(text("[Content_Types].xml"));
  const overrides = new Map(children(types, "Override").map((t) => [t.at.PartName.replace(/^\//, ""), t.at.ContentType]));
  for (const { path } of Object.values(frames)) overrides.set(path, `${TYPES}worksheet+xml`);
  for (const [path, type] of added) overrides.set(path, type);
  overrides.set(place("styles", "styles.xml"), `${TYPES}styles+xml`);
  overrides.set(stringsPath, `${TYPES}sharedStrings+xml`);
  overrides.set(`${folder}metadata.xml`, `${TYPES}sheetMetadata+xml`);
  put(
    "[Content_Types].xml",
    `${DECLARATION}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${children(types, "Default").map((t) => `<Default Extension="${escape(t.at.Extension)}" ContentType="${escape(t.at.ContentType)}"/>`).join("")}${[...overrides].filter(([path]) => parts.has(path)).map(([path, type]) => `<Override PartName="/${escape(path)}" ContentType="${escape(type)}"/>`).join("")}</Types>`,
  );
  return zip(parts);
}
// What read.ts noted down of a name in the file.
const noted = z.record(z.string(), z.string());
const savedAttributes = (raw: string): Attributes => noted.parse(JSON.parse(raw));
const firstShown = (sheets: { hidden: boolean }[]) => Math.max(0, sheets.findIndex((s) => !s.hidden));
const relationsXml = (list: Record<string, string>[]) => `${DECLARATION}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map((at) => `<Relationship ${Object.entries(at).map(([k, v]) => `${k}="${escape(v)}"`).join(" ")}/>`).join("")}</Relationships>`;
const relationsOf = (frame: Frame, parts: Parts) => (frame.relations ? [...relations(new Map([...parts, [relationsPath(frame.path), bytesOf(frame.relations)]]), frame.path).values()].filter((w) => !w.external) : []);

// A table whose columns are those of its first row; "": it is gone.
function table(xml: string, cell: (r: number, c: number) => string): string {
  if (!xml) return "";
  const { root, parts } = pieces(xml),
    at = attributes(root),
    area = areaOf(at.ref ?? "");
  if (!area) return "";
  if (at.headerRowCount === "0") return xml;
  const old = children(child(parse(xml), "tableColumns"), "tableColumn"),
    raws = pieces(parts.find((p) => p.name === "tableColumns")?.raw ?? "<a/>").parts.map((p) => p.raw);
  const taken = new Set<string>();
  let id = Math.max(0, ...old.map((t) => +t.at.id || 0));
  const columns: string[] = [];
  let same = old.length === area[3] - area[1] + 1;
  for (let c = area[1]; c <= area[3]; c++) {
    let name = cell(area[0], c) || `${columnName(c)}`;
    while (taken.has(name.toLowerCase())) name += "_";
    taken.add(name.toLowerCase());
    const known = old.findIndex((t) => t.at.name.replace(/_x000a_/gi, "\n") === name);
    if (known !== c - area[1]) same = false;
    columns.push(known >= 0 ? raws[known] : `<tableColumn id="${++id}" name="${escape(name).replace(/\n/g, "_x000a_")}"/>`);
  }
  if (same) return xml;
  const body = parts.map((p) => (p.name === "tableColumns" ? `<tableColumns count="${columns.length}">${columns.join("")}</tableColumns>` : p.raw));
  return `${DECLARATION}${root}${body.join("")}</table>`;
}
