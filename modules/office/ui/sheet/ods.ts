// The whole workbook as an OpenDocument spreadsheet. SheetJS turns the xlsx
// into one with values, formulas, merged cells, links and comments; it knows
// nothing of how cells look, writes dates without their dots and shows hidden
// sheets. So the looks go in here, as OpenDocument styles made from what the
// grid shows.
import type { CellStyle } from "@ironcalc/wasm";
import { read, utils, write } from "xlsx";
import { tr } from "@/modules/i18n/locale-tag";
import type { OfficeExport } from "../types";
import { blobPart, bytesOf, read as readPart, unzip, zip } from "./package";
import type { SheetView } from "./view";
import { alignName } from "./xml-values";

const MOST = 100_000;
type Sheet = { hidden: boolean; rows: number; columns: number; widths: number[]; heights: number[]; looks: Map<string, string>; rules: boolean };
type Styles = { cells: Map<string, string>; formats: Map<string, string>; xml: string[] };

export function bookOds(view: SheetView, file: () => Promise<Blob>): Promise<OfficeExport> {
  // The looks of this moment, before the file is waited for.
  const styles: Styles = { cells: new Map(), formats: new Map(), xml: [] },
    m = view.live;
  const sheets = view.book.sheets().map((sheet, i): Sheet => {
    const [rows, columns] = view.book.size(sheet.id),
      looks = new Map<string, string>(),
      all = rows * columns <= MOST;
    for (let r = 1; r <= rows; r++)
      for (const c of all ? Array.from({ length: columns }, (_, n) => n + 1) : m.getColumnsWithData(i, r)) {
        const name = cellStyle(m.getCellStyle(i, r, c).style, (color) => (color ? m.resolveColor(color) : ""), styles);
        if (name) looks.set(`${r}:${c}`, name);
      }
    return {
      hidden: sheet.hidden,
      rows,
      columns,
      widths: Array.from({ length: columns }, (_, n) => m.getColumnWidth(i, n + 1)),
      heights: Array.from({ length: rows }, (_, n) => m.getRowHeight(i, n + 1)),
      looks,
      rules: m.getConditionalFormattingList(i).length > 0,
    };
  });
  return file().then((made) => packed(made, sheets, styles));
}

async function packed(xlsx: Blob, sheets: Sheet[], styles: Styles): Promise<OfficeExport> {
  const bytes = new Uint8Array(await xlsx.arrayBuffer()),
    book = read(bytes, { cellNF: true, cellFormula: true });
  book.SheetNames.forEach((name, i) => {
    const sheet = book.Sheets[name];
    delete sheet["!cols"];
    delete sheet["!rows"];
    const { rows, columns } = sheets[i] ?? {};
    if (rows && columns) sheet["!ref"] = utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows - 1, c: columns - 1 } });
    for (const [at, cell] of Object.entries(sheet))
      if (!at.startsWith("!") && cell) {
        // The looks have the format, too.
        delete cell.z;
        // An error is left out with its formula: it comes as its text.
        if (cell.t === "e") Object.assign(cell, { t: "s", v: cell.w ?? "#N/A" });
      }
  });
  const made: ArrayBuffer = write(book, { bookType: "ods", type: "array" }),
    parts = await unzip(new Uint8Array(made));
  const from = await unzip(bytes),
    content = readPart(parts, "content.xml");
  if (!content) throw new Error("ods");
  parts.set("content.xml", bytesOf(withLooks(content, sheets, styles.xml.join("\n"))));
  // The font of every cell without one, as the file has it.
  const looks = readPart(parts, "styles.xml"),
    basic = /<font>.*?<\/font>|<font\b.*?<\/font>/s.exec(readPart(from, "xl/styles.xml") ?? "")?.[0] ?? "",
    face = /<name val="([^"<>]*)"/.exec(basic)?.[1] ?? "Calibri",
    points = Number(/<sz val="([\d.]+)"/.exec(basic)?.[1]) || 11;
  if (looks)
    parts.set(
      "styles.xml",
      bytesOf(looks.replace("<office:master-styles>", (all) => `<office:styles><style:style style:name="Default" style:family="table-cell"><style:text-properties fo:font-family="${face}" fo:font-size="${points}pt"/></style:style></office:styles>${all}`)),
    );
  // By its first part a program knows the file.
  const mimetype = parts.get("mimetype")!;
  parts.delete("mimetype");
  const whole = new Map([["mimetype", mimetype], ...parts]);
  // What OpenDocument could hold but nothing here writes.
  const names = [...from.keys()],
    sheetXml = names.filter((name) => /^xl\/worksheets\/[^/]+\.xml$/.test(name)).map((name) => readPart(from, name) ?? "");
  const lost = [
    sheets.some((sheet) => sheet.rules) && tr("die Regeln der bedingten Formatierung", "the rules of the conditional formatting"),
    sheetXml.some((xml) => xml.includes("<dataValidation ")) && tr("die Auswahllisten", "the dropdown lists"),
    names.some((name) => name.startsWith("xl/charts/")) && tr("die Diagramme", "the charts"),
    names.some((name) => name.startsWith("xl/media/")) && tr("die Bilder", "the pictures"),
  ].filter((one) => one !== false);
  return {
    file: new Blob((await zip(whole)).map(blobPart), { type: "application/vnd.oasis.opendocument.spreadsheet" }),
    extension: "ods",
    note: lost.length ? tr(`In der OpenDocument-Datei fehlen: ${lost.join(", ")}.`, `The OpenDocument file is without: ${lost.join(", ")}.`) : undefined,
  };
}

// SheetJS writes a row and a cell per line: each gets its style.
export function withLooks(xml: string, sheets: Pick<Sheet, "hidden" | "widths" | "heights" | "looks">[], cellStyles: string): string {
  const more = [cellStyles, '<style:style style:name="hiddenSheet" style:family="table" style:master-page-name="mp1"><style:table-properties table:display="false"/></style:style>'],
    known = new Set<string>();
  const size = (kind: "column" | "row", px: number) => {
    const name = `${kind}${Math.round(px)}`;
    if (!known.has(name)) {
      known.add(name);
      const measure = `${+(px * 0.75).toFixed(2)}pt`;
      more.push(`<style:style style:name="${name}" style:family="table-${kind}"><style:table-${kind}-properties ${kind === "row" ? `style:row-height="${measure}" style:use-optimal-row-height="false"` : `style:column-width="${measure}"`}/></style:style>`);
    }
    return ` table:style-name="${name}"`;
  };
  let sheet: (typeof sheets)[number] | undefined,
    n = -1,
    r = 0,
    c = 0;
  const lines = xml.split("\n").map((line) => {
    if (line.startsWith("      <table:table ")) {
      sheet = sheets[++n];
      r = 0;
      if (!sheet) return line;
      const columns = sheet.widths.map((px) => `<table:table-column${px > 0 ? size("column", px) : ' table:visibility="collapse"'}/>`).join("");
      return (sheet.hidden ? line.replace('table:style-name="ta1"', 'table:style-name="hiddenSheet"') : line) + columns;
    }
    if (line.startsWith("        <table:table-row") && sheet) {
      const px = sheet.heights[r++] ?? 0;
      c = 0;
      return line.replace("<table:table-row", `<table:table-row${px > 0 ? size("row", px) : ' table:visibility="collapse"'}`);
    }
    const cell = /^ {10}<table:(?:covered-)?table-cell/.exec(line);
    if (!cell || !sheet) return line;
    const name = sheet.looks.get(`${r}:${++c}`);
    return name ? `${cell[0]} table:style-name="${name}"${line.slice(cell[0].length)}` : line;
  });
  return lines.join("\n").replace(" </office:automatic-styles>", () => `${more.join("\n")}\n </office:automatic-styles>`);
}

const escaped = (text: string) => text.replace(/[&<>"]/g, (sign) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[sign]!);
const ALONG = new Map([["left", "start"], ["center", "center"], ["centerContinuous", "center"], ["right", "end"], ["justify", "justify"]]);
function cellStyle({ fill, font, border, alignment, num_fmt }: CellStyle, hex: (color: CellStyle["font"]["color"]) => string, styles: Styles): string {
  const line = (side: "left" | "right" | "top" | "bottom") => {
    const one = border[side];
    if (!one) return "";
    const thick = one.style === "thick" ? "2.25pt" : one.style === "double" ? "2.25pt" : one.style.startsWith("medium") ? "1.5pt" : "0.75pt";
    return ` fo:border-${side}="${thick} ${one.style === "double" ? "double" : one.style === "dotted" ? "dotted" : /dash/i.test(one.style) ? "dashed" : "solid"} ${hex(one.color) || "#000000"}"`;
  };
  const across = ALONG.get(alignName(alignment?.horizontal ?? "general"));
  const cell = `${fill.color ? ` fo:background-color="${hex(fill.color)}"` : ""}${line("left")}${line("right")}${line("top")}${line("bottom")}${alignment?.wrap_text ? ' fo:wrap-option="wrap"' : ""}${alignment?.vertical === "top" ? ' style:vertical-align="top"' : alignment?.vertical === "center" ? ' style:vertical-align="middle"' : ' style:vertical-align="bottom"'}${across ? ' style:text-align-source="fix"' : ""}`;
  const ink = hex(font.color);
  // "Inter" in 12 points is what the grid gives a cell without a font.
  const own = font.name === "Inter";
  const text = `${own && font.sz === 12 ? "" : ` fo:font-size="${font.sz}pt"`}${own ? "" : ` fo:font-family="${escaped(font.name)}"`}${ink && ink !== "#000000" ? ` fo:color="${ink}"` : ""}${font.b ? ' fo:font-weight="bold"' : ""}${font.i ? ' fo:font-style="italic"' : ""}${font.u ? ' style:text-underline-style="solid" style:text-underline-width="auto" style:text-underline-color="font-color"' : ""}${font.strike ? ' style:text-line-through-style="solid"' : ""}`;
  const key = `${num_fmt}\n${cell}\n${text}\n${across}`;
  let name = styles.cells.get(key);
  if (name === undefined) {
    let format = styles.formats.get(num_fmt);
    if (format === undefined) {
      const xml = odfFormat(num_fmt, `format${styles.formats.size}`);
      styles.formats.set(num_fmt, (format = xml ? `format${styles.formats.size}` : ""));
      if (xml) styles.xml.push(xml);
    }
    name = `cell${styles.cells.size}`;
    styles.cells.set(key, name);
    styles.xml.push(
      `<style:style style:name="${name}" style:family="table-cell" style:parent-style-name="Default"${format ? ` style:data-style-name="${format}"` : ""}><style:table-cell-properties${cell}/>${across ? `<style:paragraph-properties fo:text-align="${across}"/>` : ""}<style:text-properties${text}/></style:style>`,
    );
  }
  return name;
}

// ---- Number formats ----

const COLORS = new Map([["black", "#000000"], ["red", "#ff0000"], ["green", "#00ff00"], ["blue", "#0000ff"], ["yellow", "#ffff00"], ["magenta", "#ff00ff"], ["cyan", "#00ffff"], ["white", "#ffffff"]]);
// "#,##0.00 "€";[Red]-#,##0.00" as OpenDocument says it.
export function odfFormat(code: string, name: string): string {
  if (/^general$/i.test(code)) return "";
  const sections = code.match(/(?:"[^"]*"|\\.|\[[^\]]*\]|[^;])+/g) ?? [];
  if (!sections.length) return "";
  // Above zero, below zero, zero: each has its own; the last one is the style itself.
  const signed = sections.slice(0, 3),
    parts = signed.slice(0, -1).map((section, n) => one(section, `${name}P${n}`, ` style:volatile="true"`)),
    when = signed.length === 2 ? ["value()>=0"] : ["value()>0", "value()<0"];
  const maps = parts.map((_, n) => `<style:map style:condition="${escaped(when[n])}" style:apply-style-name="${name}P${n}"/>`).join("");
  return [...parts, one(signed.at(-1)!, name, "", maps)].join("");
}
function one(section: string, name: string, more: string, maps = ""): string {
  const tokens: string[] = section.match(/"[^"]*"|\\.|\[[^\]]*\]|_.|\*.|General|AM\/PM|A\/P|y+|m+|d+|h+|s+(?:\.0+)?|[#0?](?:[#0?,. ]*[#0?])?,*(?:E[+-]0+|\s*\/\s*[#0?\d]+)?|@|./gi) ?? [];
  const style = (longer: boolean) => (longer ? ' number:style="long"' : "");
  const time = tokens.some((token) => /^(h+|s+(\.0+)?|\[[hms]+\])$/i.test(token)),
    date = tokens.some((token) => /^(y+|d+)$/i.test(token)) || (!time && tokens.some((token) => /^m+$/i.test(token)));
  let kind = date ? "date" : time ? "time" : tokens.includes("%") ? "percentage" : tokens.includes("@") ? "text" : "number",
    color = "",
    beyond = false,
    words = "",
    out = "";
  const flush = () => {
    if (words) out += `<number:text>${escaped(words)}</number:text>`;
    words = "";
  };
  const add = (xml: string) => {
    flush();
    out += xml;
  };
  // Minutes stand behind hours or before seconds.
  const parts = tokens.filter((token) => /^(?:[ymdhs]+(?:\.0+)?|\[[hms]+\])$/i.test(token));
  let at = -1;
  for (const token of tokens) {
    const low = token.toLowerCase(),
      unit = low.replace(/^\[|\]$/g, "");
    if (/^".*"$/.test(token)) words += token.slice(1, -1);
    else if (token.startsWith("\\") && token.length > 1) words += token[1];
    else if (/^_./.test(token)) words += " ";
    else if (/^\*./.test(token)) continue;
    else if (token.startsWith("[$")) words += token.slice(2, -1).replace(/-[\da-f]+$/i, "");
    else if ((date || time) && (/^[ymdhs]+(\.0+)?$/.test(unit) || /^s+\.0+$/.test(unit))) {
      at++;
      if (token.startsWith("[")) beyond = true;
      const minutes = unit[0] === "m" && unit.length < 3 && (/^\[?h/i.test(parts[at - 1] ?? "") || /^\[?s/i.test(parts[at + 1] ?? ""));
      if (unit[0] === "y") add(`<number:year${style(unit.length > 2)}/>`);
      else if (unit[0] === "d") add(unit.length > 2 ? `<number:day-of-week${style(unit.length > 3)}/>` : `<number:day${style(unit.length > 1)}/>`);
      else if (unit[0] === "h") add(`<number:hours${style(unit.length > 1)}/>`);
      else if (unit[0] === "s") add(`<number:seconds${style(unit.startsWith("ss"))}${unit.includes(".") ? ` number:decimal-places="${unit.split(".")[1].length}"` : ""}/>`);
      else if (minutes || beyond) add(`<number:minutes${style(unit.length > 1)}/>`);
      else add(unit.length > 2 ? `<number:month number:textual="true"${style(unit.length > 3)}/>` : `<number:month${style(unit.length > 1)}/>`);
    } else if (token.startsWith("[")) color ||= COLORS.get(unit) ?? "";
    else if (/^(am\/pm|a\/p)$/.test(low)) add("<number:am-pm/>");
    else if (low === "general") add('<number:number number:min-integer-digits="1"/>');
    else if (token === "@") add("<number:text-content/>");
    else if (/^[#0?]/.test(token) && !date && !time) {
      const [, digits, commas, tail = ""] = /^([#0?,. ]*?)(,*)(E[+-]0+|\s*\/\s*[#0?\d]+)?$/i.exec(token) ?? ["", token, ""],
        [whole, decimals = ""] = digits.split("."),
        least = (whole.match(/0/g) ?? []).length,
        grouped = /[#0?],[#0?]/.test(whole) ? ' number:grouping="true"' : "";
      const places = ` number:decimal-places="${decimals.length}" number:min-decimal-places="${(decimals.match(/0/g) ?? []).length}"`;
      if (/^E/i.test(tail)) add(`<number:scientific-number${places} number:min-integer-digits="${least}" number:min-exponent-digits="${tail.length - 2}"/>`);
      else if (tail) {
        const under = tail.replace(/[\s/]/g, ""),
          over = whole.trim().split(/\s+/);
        add(`<number:fraction${over.length > 1 ? ' number:min-integer-digits="0"' : ""} number:min-numerator-digits="1"${/^\d+$/.test(under) && +under ? ` number:denominator-value="${under}"` : ` number:min-denominator-digits="${under.length}"`}/>`);
      } else add(`<number:number${places} number:min-integer-digits="${least}"${grouped}${commas ? ` number:display-factor="${1000 ** commas.length}"` : ""}/>`);
    } else words += token;
  }
  flush();
  if (kind === "text" && !out.includes("text-content")) kind = "number";
  return `<number:${kind}-style style:name="${name}"${more}${beyond ? ' number:truncate-on-overflow="false"' : ""}>${color ? `<style:text-properties fo:color="${color}"/>` : ""}${out}${maps}</number:${kind}-style>`;
}
