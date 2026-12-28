// The spreadsheets: a budget, a timesheet and an invoice. Every formula is
// written together with its value, so a preview or a program that does not
// calculate shows the right numbers, too (tests/office-deck.test.ts checks
// them against the engine).
import { type Parts, relations, types, xmlText } from "../office-blank";
import type { Words } from "./words";

const NS = `xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"`;
const INK = "1F2933",
  ACCENT = "1F6F5C",
  PALE = "E3F0EC",
  FIELD = "F6F8F7",
  LINE = "D5DEDA",
  QUIET = "5B6770";
type Look = { b?: boolean; size?: number; ink?: string; bg?: string; nf?: string; al?: "left" | "center" | "right"; wrap?: boolean; line?: "thin" | "medium"; over?: boolean; gap?: boolean };
type Value = string | number | { f: string; v: string | number };
const isNumber = (value: Value): value is number => typeof value === "number";
const isText = (value: Value): value is string => typeof value === "string";

class Sheet {
  private cells = new Map<number, Map<number, [Value | null, number]>>();
  private letters: string;
  private fonts: string[];
  private fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
  private borders = ["<border><left/><right/><top/><bottom/><diagonal/></border>"];
  private formats: string[] = [];
  private looks = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
  private texts: string[] = [];
  heights = new Map<number, number>();
  merged: string[] = [];
  // Rows that stay on top.
  frozen = 0;
  constructor(
    private name: string,
    private widths: number[],
    face: string,
  ) {
    this.letters = `<name val="${face}"/><family val="2"/>`;
    this.fonts = [`<font><sz val="11"/><color rgb="FF${INK}"/>${this.letters}</font>`];
  }
  private no(list: string[], xml: string) {
    const i = list.indexOf(xml);
    return i >= 0 ? i : list.push(xml) - 1;
  }
  private look({ b, size, ink, bg, nf, al, wrap, line, over, gap }: Look): number {
    const font = this.no(this.fonts, `<font>${b ? "<b/>" : ""}<sz val="${size ?? 11}"/><color rgb="FF${ink ?? INK}"/>${this.letters}</font>`),
      fill = bg ? this.no(this.fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${bg}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const side = line ? ` style="${line}"><color rgb="FF${line === "medium" ? ACCENT : LINE}"/>` : "";
    const border = line ? this.no(this.borders, `<border><left/><right/>${over ? `<top${side}</top><bottom/>` : `<top/><bottom${side}</bottom>`}<diagonal/></border>`) : 0;
    const format = nf ? 164 + this.no(this.formats, nf) : 0;
    // `gap`: away from the numbers at the right edge of the column before.
    const align = al || wrap || gap ? `<alignment${al || gap ? ` horizontal="${al ?? "left"}"` : ""} vertical="center"${gap ? ' indent="1"' : ""}${wrap ? ' wrapText="1"' : ""}/>` : '<alignment vertical="center"/>';
    return this.no(this.looks, `<xf numFmtId="${format}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0"${format ? ' applyNumberFormat="1"' : ""} applyFont="1"${fill ? ' applyFill="1"' : ""}${border ? ' applyBorder="1"' : ""} applyAlignment="1">${align}</xf>`);
  }
  // From a cell to the right; null only gets the look.
  put(at: string, values: (Value | null)[], look: Look | ((i: number) => Look) = {}) {
    const [, letter, row] = /^([A-Z])(\d+)$/.exec(at)!;
    const cells = this.cells.get(+row) ?? new Map<number, [Value | null, number]>();
    this.cells.set(+row, cells);
    values.forEach((value, i) => cells.set(letter.charCodeAt(0) - 65 + i, [value, this.look(look instanceof Function ? look(i) : look)]));
  }
  parts(): Parts {
    const cell = (at: string, value: Value | null, style: number) => {
      const s = ` r="${at}" s="${style}"`;
      if (value === null) return `<c${s}/>`;
      if (isNumber(value)) return `<c${s}><v>${value}</v></c>`;
      if (isText(value)) return `<c${s} t="s"><v>${this.no(this.texts, value)}</v></c>`;
      return `<c${s}${isText(value.v) ? ' t="str"' : ""}><f>${xmlText(value.f)}</f><v>${isText(value.v) ? xmlText(value.v) : value.v}</v></c>`;
    };
    const rows = [...this.cells]
      .sort(([a], [b]) => a - b)
      .map(([r, cells]) => {
        const height = this.heights.get(r) ?? 20;
        return `<row r="${r}" ht="${height}" customHeight="1">${[...cells].sort(([a], [b]) => a - b).map(([c, [value, style]]) => cell(`${String.fromCharCode(65 + c)}${r}`, value, style)).join("")}</row>`;
      })
      .join("");
    const pane = this.frozen ? `<pane ySplit="${this.frozen}" topLeftCell="A${this.frozen + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft"/>` : "";
    return [
      ["[Content_Types].xml", types([["/xl/workbook.xml", "spreadsheetml.sheet.main"], ["/xl/worksheets/sheet1.xml", "spreadsheetml.worksheet"], ["/xl/styles.xml", "spreadsheetml.styles"], ["/xl/sharedStrings.xml", "spreadsheetml.sharedStrings"]])],
      ["_rels/.rels", relations([["rId1", "officeDocument", "xl/workbook.xml"]])],
      ["xl/_rels/workbook.xml.rels", relations([["rId1", "worksheet", "worksheets/sheet1.xml"], ["rId2", "styles", "styles.xml"], ["rId3", "sharedStrings", "sharedStrings.xml"]])],
      ["xl/workbook.xml", `<workbook ${NS} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${xmlText(this.name)}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
      [
        "xl/worksheets/sheet1.xml",
        `<worksheet ${NS}><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView showGridLines="0" workbookViewId="0">${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="20" customHeight="1"/><cols>${this.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols><sheetData>${rows}</sheetData>${this.merged.length ? `<mergeCells count="${this.merged.length}">${this.merged.map((ref) => `<mergeCell ref="${ref}"/>`).join("")}</mergeCells>` : ""}<pageMargins left="0.6" right="0.6" top="0.7" bottom="0.7" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="0"/></worksheet>`,
      ],
      ["xl/sharedStrings.xml", `<sst ${NS} count="${this.texts.length}" uniqueCount="${this.texts.length}">${this.texts.map((text) => `<si><t xml:space="preserve">${xmlText(text)}</t></si>`).join("")}</sst>`],
      [
        "xl/styles.xml",
        `<styleSheet ${NS}>${this.formats.length ? `<numFmts count="${this.formats.length}">${this.formats.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${xmlText(f)}"/>`).join("")}</numFmts>` : ""}<fonts count="${this.fonts.length}">${this.fonts.join("")}</fonts><fills count="${this.fills.length}">${this.fills.join("")}</fills><borders count="${this.borders.length}">${this.borders.join("")}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${this.looks.length}">${this.looks.join("")}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
      ],
    ];
  }
}
const TITLE: Look = { b: true, size: 20, ink: ACCENT },
  HINT: Look = { ink: QUIET },
  HEAD: Look = { b: true, ink: "FFFFFF", bg: ACCENT },
  ROW: Look = { line: "thin" },
  TOTAL: Look = { b: true, bg: PALE, line: "medium", over: true };
const sum = (list: number[]) => +list.reduce((a, b) => a + b, 0).toFixed(2);
// Days as Excel counts them.
const serial = (year: number, month: number, day: number) => Date.UTC(year, month, day) / 86400000 + 25569;

export function budget(word: Words, today: Date): Parts {
  const s = new Sheet(word("Budget", "Budget"), [32, 15, 15, 15, 12], word.form.face),
    nf = word.form.money;
  const income: [string, number, number][] = [[word("Verkäufe", "Sales"), 12000, 11400], [word("Dienstleistungen", "Services"), 4500, 5200], [word("Sonstige Einnahmen", "Other income"), 500, 350]];
  const costs: [string, number, number][] = [[word("Personal", "Staff"), 7200, 7200], [word("Miete", "Rent"), 1500, 1500], [word("Software", "Software"), 420, 465], [word("Marketing", "Marketing"), 900, 780], [word("Reisen", "Travel"), 350, 410], [word("Büro und Material", "Office and supplies"), 250, 190], [word("Versicherungen", "Insurance"), 180, 180], [word("Sonstige Ausgaben", "Other expenses"), 200, 120]];
  const FIRST = 11,
    SUM_IN = FIRST + income.length,
    COSTS = SUM_IN + 3,
    SUM_OUT = COSTS + costs.length;
  const [pi, ai, po, ao] = [income, costs].flatMap((list) => ([1, 2] as const).map((c) => sum(list.map((row) => row[c]))));
  s.put("A1", [`${word("Budget", "Budget")} ${today.getUTCFullYear()}`], TITLE);
  s.heights.set(1, 34);
  s.put("A2", [word("Beispielzahlen: Trag deine eigenen unter Geplant und Ist ein, der Rest rechnet mit.", "Sample figures: enter your own under Planned and Actual, the rest adds up.")], HINT);
  const head = (at: string, name: string, share = false) => s.put(at, [name, word("Geplant", "Planned"), word("Ist", "Actual"), word("Unterschied", "Difference"), share ? word("Anteil", "Share") : null], (i) => ({ ...HEAD, al: i ? "right" : undefined }));
  const numbers = (look: Look) => (i: number): Look => ({ ...look, nf: i === 4 ? "0%" : i ? nf : undefined });
  head("A4", word("Übersicht", "Overview"));
  s.put("A5", [word("Einnahmen", "Income"), { f: `B${SUM_IN}`, v: pi }, { f: `C${SUM_IN}`, v: ai }, { f: "C5-B5", v: ai - pi }, null], numbers(ROW));
  s.put("A6", [word("Ausgaben", "Expenses"), { f: `B${SUM_OUT}`, v: po }, { f: `C${SUM_OUT}`, v: ao }, { f: "B6-C6", v: po - ao }, null], numbers(ROW));
  s.put("A7", [word("Ergebnis", "Result"), { f: "B5-B6", v: pi - po }, { f: "C5-C6", v: ai - ao }, { f: "C7-B7", v: ai - ao - pi + po }, null], numbers(TOTAL));
  s.put("A8", [word("Ein Plus beim Unterschied heißt: besser als geplant.", "A positive difference means better than planned.")], HINT);
  const block = (list: [string, number, number][], from: number, name: string, better: (r: number) => string, sign: 1 | -1) => {
    const to = from + list.length - 1,
      actual = sum(list.map((row) => row[2]));
    head(`A${from - 1}`, name, true);
    list.forEach(([label, plan, real], i) => {
      const r = from + i;
      s.put(`A${r}`, [label, plan, real, { f: better(r), v: sign * (real - plan) || 0 }, { f: `IF(C$${to + 1}=0,0,C${r}/C$${to + 1})`, v: real / actual }], (c) => ({ ...numbers(ROW)(c), bg: c === 1 || c === 2 ? FIELD : undefined }));
    });
    const total = (c: string) => `SUM(${c}${from}:${c}${to})`;
    const plan = sum(list.map((row) => row[1]));
    s.put(`A${to + 1}`, [word("Summe", "Total"), { f: total("B"), v: plan }, { f: total("C"), v: actual }, { f: total("D"), v: sign * (actual - plan) }, { f: total("E"), v: 1 }], numbers(TOTAL));
  };
  block(income, FIRST, word("Einnahmen", "Income"), (r) => `C${r}-B${r}`, 1);
  block(costs, COSTS, word("Ausgaben", "Expenses"), (r) => `B${r}-C${r}`, -1);
  return s.parts();
}

export function timesheet(word: Words, today: Date): Parts {
  const s = new Sheet(word("Zeiten", "Hours"), [17, 14, 11, 11, 15, 11, 34], word.form.face);
  const year = today.getUTCFullYear(),
    month = today.getUTCMonth(),
    first = serial(year, month, 1),
    days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  // Written out by name: the format "dddd" speaks the language of the program.
  const { weekdays } = word.form;
  const TOP = 9,
    END = TOP + 31;
  const field: Look = { ...ROW, bg: FIELD };
  s.put("A1", [word("Zeiterfassung", "Timesheet")], TITLE);
  s.heights.set(1, 34);
  s.put("A2", [word("Trag Beginn und Ende als 8:30 ein. Für einen neuen Monat änderst du das Datum bei „Monat ab“.", "Enter start and end as 8:30. For another month, change the date at “Month starting”.")], HINT);
  s.put("A4", [word("Name", "Name")], { ...ROW, b: true });
  s.put("B4", [word("[Name]", "[Name]"), null], field);
  s.put("A5", [word("Monat ab", "Month starting")], { ...ROW, b: true });
  s.put("B5", [first, null], (i) => ({ ...field, nf: i ? undefined : word.form.date, al: "left" }));
  s.put("A6", [word("Stunden pro Tag", "Hours per day")], { ...ROW, b: true });
  s.put("B6", [8, null], (i) => ({ ...field, nf: i ? undefined : "0.00", al: "left" }));
  const F = `F${TOP + 1}:F${END}`;
  const facts: [string, string][] = [[word("Gearbeitet", "Worked"), `SUM(${F})`], [word("Soll für diese Tage", "Target for these days"), `COUNT(${F})*B6`], [word("Unterschied", "Difference"), "F4-F5"]];
  facts.forEach(([label, f], i) => {
    const look = i === 2 ? TOTAL : ROW;
    s.put(`D${4 + i}`, [label, null], { ...look, b: true });
    s.put(`F${4 + i}`, [{ f, v: 0 }], { ...look, b: true, nf: "0.00" });
  });
  s.put(`A${TOP}`, [word("Datum", "Date"), word("Tag", "Day"), word("Beginn", "Start"), word("Ende", "End"), word("Pause (Min.)", "Break (min)"), word("Stunden", "Hours"), word("Notiz", "Note")], (i) => ({ ...HEAD, al: i > 1 && i < 6 ? "right" : undefined, gap: i === 6 }));
  s.frozen = TOP;
  for (let i = 0; i < 31; i++) {
    const r = TOP + 1 + i,
      day = i < days ? first + i : "";
    s.put(`A${r}`, [{ f: i ? `IF(A${r - 1}="","",IF(MONTH(A${r - 1}+1)=MONTH($B$5),A${r - 1}+1,""))` : "$B$5", v: day }], { ...ROW, nf: word.form.date, al: "left" });
    s.put(`B${r}`, [{ f: `IF(A${r}="","",CHOOSE(WEEKDAY(A${r}),${weekdays.map((name) => `"${name}"`).join(",")}))`, v: day === "" ? "" : weekdays[new Date(Date.UTC(year, month, i + 1)).getUTCDay()] }], { ...ROW, al: "left" });
    s.put(`C${r}`, [null, null], { ...field, nf: "h:mm" });
    s.put(`E${r}`, [null], { ...field, nf: "0" });
    s.put(`F${r}`, [{ f: `IF(OR(C${r}="",D${r}=""),"",MOD(D${r}-C${r},1)*24-E${r}/60)`, v: "" }], { ...ROW, nf: "0.00" });
    s.put(`G${r}`, [null], { ...field, gap: true });
  }
  return s.parts();
}

export function invoice(word: Words, today: Date): Parts {
  const s = new Sheet(word("Rechnung", "Invoice"), [6, 40, 12, 16, 19, 16], word.form.face),
    nf = word.form.money;
  const items: [string, number, string, number][] = [[word("Beispiel: Beratung", "Example: consulting"), 4, word("Std.", "hrs"), 85], [word("Beispiel: Material", "Example: materials"), 1, word("Stück", "pcs"), 49.9]];
  const TOP = 14,
    ROWS = 10,
    SUB = TOP + ROWS + 1;
  s.put("A1", [word("[Dein Unternehmen]", "[Your company]")], { b: true, size: 14 });
  s.heights.set(1, 26);
  s.put("A2", [word("[Anschrift]", "[Address]")]);
  s.put("A3", [word("[E-Mail, Telefon]", "[Email, phone]")]);
  s.put("A5", [word("Rechnung", "Invoice")], TITLE);
  s.heights.set(5, 34);
  s.put("A7", [word("Für", "Bill to")], { b: true });
  s.put("A8", [word("[Name]", "[Name]")]);
  s.put("A9", [word("[Straße und Hausnummer]", "[Street address]")]);
  s.put("A10", [word("[PLZ Ort]", "[Town, postcode]")]);
  const facts: [string, Value, string?][] = [[word("Rechnungsnummer", "Invoice number"), word("[Nummer]", "[Number]")], [word("Rechnungsdatum", "Invoice date"), serial(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()), word.form.date], [word("Leistungszeitraum", "Service period"), word("[Zeitraum]", "[Period]")], [word("Zahlbar bis", "Due date"), word("[Datum]", "[Date]")]];
  facts.forEach(([label, value, format], i) => {
    s.put(`E${7 + i}`, [label], { ...ROW, b: true });
    s.put(`F${7 + i}`, [value], { ...ROW, nf: format, al: "right" });
  });
  s.put(`A${TOP}`, [word("Nr.", "No."), word("Leistung", "Description"), word("Menge", "Quantity"), word("Einheit", "Unit"), word("Einzelpreis", "Unit price"), word("Betrag", "Amount")], (i) => ({ ...HEAD, al: i === 0 || i === 1 || i === 3 ? "left" : "right", gap: i === 3 }));
  let subtotal = 0;
  for (let i = 0; i < ROWS; i++) {
    const r = TOP + 1 + i,
      item = items[i],
      amount = item ? +(item[1] * item[3]).toFixed(2) : "";
    if (isNumber(amount)) subtotal = +(subtotal + amount).toFixed(2);
    s.put(`A${r}`, [{ f: `IF(B${r}="","",ROW()-${TOP})`, v: item ? i + 1 : "" }], { ...ROW, al: "left" });
    s.put(`B${r}`, [item?.[0] ?? null, item?.[1] ?? null, item?.[2] ?? null, item?.[3] ?? null], (c) => ({ ...ROW, bg: FIELD, nf: c === 3 ? nf : undefined, al: c === 1 || c === 3 ? "right" : "left", gap: c === 2 }));
    s.put(`F${r}`, [{ f: `IF(OR(C${r}="",E${r}=""),"",ROUND(C${r}*E${r},2))`, v: amount }], { ...ROW, nf, al: "right" });
  }
  s.put(`D${SUB}`, [word("Zwischensumme", "Subtotal"), null], { ...ROW, gap: true });
  s.put(`F${SUB}`, [{ f: `SUM(F${TOP + 1}:F${TOP + ROWS})`, v: subtotal }], { ...ROW, nf });
  s.put(`D${SUB + 1}`, [word("Steuersatz", "Tax rate")], { ...ROW, gap: true });
  s.put(`E${SUB + 1}`, [0], { ...ROW, bg: FIELD, nf: "0.0%", al: "right" });
  s.put(`F${SUB + 1}`, [{ f: `ROUND(F${SUB}*E${SUB + 1},2)`, v: 0 }], { ...ROW, nf });
  s.put(`D${SUB + 2}`, [word("Gesamtbetrag", "Total"), null], { ...TOTAL, gap: true });
  s.put(`F${SUB + 2}`, [{ f: `F${SUB}+F${SUB + 1}`, v: subtotal }], { ...TOTAL, nf });
  s.put(`A${SUB + 4}`, [word("[Bankverbindung und Verwendungszweck]", "[Bank details and payment reference]")]);
  s.put(`A${SUB + 5}`, [word("[Weitere Angaben, die auf deine Rechnung gehören, zum Beispiel die Steuernummer]", "[Further details your invoice needs, for example your tax number]")]);
  s.put(`A${SUB + 6}`, [word("Trag bei „Steuersatz“ ein, was für dich gilt.", "Enter the rate that applies to you at “Tax rate”.")], HINT);
  return s.parts();
}
