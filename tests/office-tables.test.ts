// The spreadsheet's rules, lists, sorting and searching (modules/office/ui/
// sheet/own.ts, rules.ts, …): alone, among several people, and in files.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import init, { Model, type CfRuleInput } from "@ironcalc/wasm";
import { openFile, writeFile, engine, type Workbook } from "@/modules/office/ui/sheet/file";
import { bytesOf, read, unzip, zip } from "@/modules/office/ui/sheet/package";
import { copyCells } from "@/modules/office/ui/sheet/clipboard";
import { bookOds } from "@/modules/office/ui/sheet/ods";
import { after, joined, listAt, restoring, without } from "@/modules/office/ui/sheet/own";
import type { Op, Own } from "@/modules/office/ui/sheet/op";
import { Session } from "@/modules/office/ui/sheet/session";
import { columnsOf, insert as insertDatabase, occupied, placeFor, serial, table } from "@/modules/office/ui/sheet/database";
import { databaseCsv } from "@/modules/databases/database-csv";
import type { Field, View } from "@/modules/shared/types";
import { choices, matching, typedList, typedValues } from "@/modules/office/ui/sheet/lists";
import { heading, region, sort, sorting } from "@/modules/office/ui/sheet/sort";
import { nextHit, replaceAll, search, type Search } from "@/modules/office/ui/sheet/find";
import { SheetView } from "@/modules/office/ui/sheet/view";
import { fit, spare } from "@/modules/office/ui/sheet/ops";
import { LAST_ROW, relativeFormula, type Area, type Shift } from "@/modules/office/ui/sheet/refs";

await init({ module_or_path: readFileSync("node_modules/@ironcalc/wasm/wasm_bg.wasm") });
const EMPTY = { past: [], behind: {} };
function start() {
  const model = new Model("x", "en", "UTC", "en");
  model.renameSheet(0, "Sheet1");
  for (let r = 1; r <= 12; r++) for (let c = 1; c <= 5; c++) model.setUserInput(0, r, c, c === 5 ? `=SUM(A${r}:D${r})` : c === 4 ? `t${r % 4}` : String((r * 7) % 12));
  const info: Workbook["info"] = { ids: ["s1"], dims: { s1: [12, 5] }, trace: [], order: EMPTY };
  return { bytes: model.toBytes(), info };
}
// Everybody's changes in one order; `hear` is how far each has got.
class Net {
  log: { from: string; data: Uint8Array }[] = [];
  up: { from: string; data: Uint8Array }[] = [];
  people: { s: Session; at: number }[] = [];
  constructor(readonly first: { bytes: Uint8Array; info: Workbook["info"] } = start()) {}
  join(name: string, language = "en") {
    const s = new Session(engine, this.first.bytes, this.first.info, language, 0, name, (data) => this.up.push({ from: name, data }));
    this.people.push({ s, at: 0 });
    return s;
  }
  order() {
    const next = this.up.shift();
    if (next) this.log.push(next);
  }
  hear(person: { s: Session; at: number }) {
    const next = this.log[person.at];
    if (next) person.s.receive(++person.at, next.from === person.s.me, next.data);
  }
  all() {
    while (this.up.length) this.order();
    for (const person of this.people) while (person.at < this.log.length) this.hear(person);
  }
}
// All there is: cells, looks as shown and the own things.
const all = (s: Session) => {
  const m = s.live.model,
    out: string[] = [];
  const speaks = m.getLanguage();
  m.setLanguage("en");
  m.setLocale("en");
  s.live.sheets().forEach((sheet, i) => {
    out.push(`${sheet.id} ${sheet.name}`, JSON.stringify(m.getConditionalFormattingList(i).map((r) => [r.range, { ...r.cf_rule, dxf_id: 0 }])));
    for (let r = 1; r <= 24; r++) for (let c = 1; c <= 8; c++) out.push(`${r}:${c} ${m.getCellContent(i, r, c)}|${m.getFormattedCellValue(i, r, c)}|${JSON.stringify(m.getCellStyle(i, r, c).style.fill)}`);
  });
  m.setLanguage(speaks);
  m.setLocale(speaks);
  // Which list each cell has, seen from it.
  const lists = s.live.sheets().flatMap(({ id }) => Array.from({ length: 24 * 8 }, (_, n) => [1 + (n >> 3), 1 + (n & 7)]).flatMap(([r, c]) => {
    const list = listAt(s.live.info, id, r, c);
    return list ? [`${r}:${c} ${relativeFormula(list.formula, r - Math.min(...list.areas.map((a) => a[0])), c - Math.min(...list.areas.map((a) => a[1])))} ${list.strict} ${JSON.stringify(list.more)}`] : [];
  }));
  return [...out, ...lists, JSON.stringify(s.live.info.rules)].join("\n");
};
const RED = { fill: { color: "#FFC7CE" }, font: { b: true, color: "#9C0006" } };
const above = (n: string, areas: Area[]) => {
  const rule: CfRuleInput = { type: "CellIs", operator: "GreaterThan", formula: n, formula2: null, format: RED, stop_if_true: false };
  return { areas, rule };
};
const formulaOf = (rule: CfRuleInput) => ("formula" in rule ? rule.formula : null);
const moving = (k: Shift["k"], at: number, n = 1): Shift => ({ k, s: "s1", at, n, name: "Sheet1" });
const shift = (k: Shift["k"], at: number, n = 1): Op => moving(k, at, n);
const type = (r: number, c: number, t: string): Op => ({ k: "in", s: "s1", r, c, t, l: "en" });
const fill = (s: Session, r: number, c: number) => s.live.model.getCellStyle(0, r, c).style.fill.color ?? "";
const joinedBytes = (list: Uint8Array[]) => new Uint8Array(Buffer.concat(list));

test("areas: cut out, joined, and rules that follow their cells", () => {
  assert.deepEqual(without([1, 1, 5, 5], [2, 2, 3, 3]), [[1, 1, 1, 5], [2, 1, 3, 1], [2, 4, 3, 5], [4, 1, 5, 5]]);
  assert.deepEqual(joined([[1, 1, 3, 1]], [4, 1, 6, 1]), [[1, 1, 6, 1]]);
  assert.deepEqual(joined([[1, 1, 3, 1]], [2, 1, 2, 1]), [[1, 1, 3, 1]]);
  const own: Own = { rules: { s1: [{ id: "a", areas: [[2, 1, 6, 1]], rule: { type: "Formula", formula: "$B2>$D$9", format: RED, stop_if_true: false } }] } };
  const name = () => "Sheet1";
  // Without its first row the formula speaks of the next one.
  const next = after(own, shift("dr", 2, 2), name).rules!.s1[0];
  assert.deepEqual(next.areas, [[2, 1, 4, 1]]);
  assert.equal(formulaOf(next.rule), "$B2>$D$7");
  assert.equal(after(own, shift("dr", 1, 9), name).rules!.s1, undefined);
  // Pasted elsewhere in the sheet: the same rule for more cells.
  const pasted = after(own, { k: "paste", s: "s1", a: [2, 3, 3, 3], from: "s1", fa: [2, 1, 3, 1], cells: [], cut: false, l: "en" }, name).rules!.s1;
  assert.deepEqual(pasted.map((rule) => rule.areas), [[[2, 1, 6, 1], [2, 3, 3, 3]]]);
  const undo = restoring("s1", own, { rules: { s1: pasted } });
  assert.deepEqual(undo.reduce<Own>((now, op) => after(now, op, name), { rules: { s1: pasted } }), own);
});

test("conditional formats: made, changed, taken back, and kept with their cells", () => {
  const net = new Net(),
    a = net.join("a"),
    b = net.join("b", "de");
  const before = all(a);
  a.change([{ k: "rule", s: "s1", id: "r1", rule: above("5.5", [[1, 1, 12, 1]]) }]);
  net.all();
  assert.equal(fill(b, 1, 1), "#FFC7CE");
  assert.equal(fill(b, 5, 1), "#FFC7CE");
  assert.equal(fill(b, 7, 1), "");
  // The look of the cell itself has nothing of it.
  assert.equal(b.live.looks("s1").getCellStyle(0, 1, 1).style.fill.color, undefined);
  // Rows somebody inserts, and a change made without knowing it.
  b.change([shift("ir", 1)]);
  a.change([{ k: "rule", s: "s1", id: "r1", rule: above("10", [[1, 1, 12, 1]]) }]);
  net.all();
  assert.deepEqual(b.live.info.rules!.s1[0].areas, [[2, 1, 13, 1]]);
  assert.equal(fill(a, 2, 1), "");
  assert.equal(fill(a, 6, 1), "#FFC7CE");
  assert.equal(all(a), all(b));
  // Typing into such a cell, and back: no color stays behind.
  a.change([type(6, 1, "1")]);
  a.undo();
  a.undo();
  net.all();
  assert.equal(formulaOf(a.live.info.rules!.s1[0].rule), "5.5");
  a.undo();
  b.undo();
  net.all();
  assert.equal(all(a), before);
  assert.equal(all(b), before);
  // Deleted rows bring their part of a rule back.
  a.change([{ k: "rule", s: "s1", id: "r1", rule: above("5", [[2, 1, 4, 1]]) }]);
  const ruled = all(a);
  a.change([shift("dr", 1, 6)]);
  assert.equal(a.live.info.rules!.s1, undefined);
  a.undo();
  net.all();
  assert.equal(all(a), ruled);
  assert.equal(all(b), ruled);
});

test("somebody else's change of a rule is not undone with the own one", () => {
  const net = new Net(),
    a = net.join("a"),
    b = net.join("b");
  a.change([{ k: "rule", s: "s1", id: "r1", rule: above("5", [[1, 1, 4, 1]]) }]);
  net.all();
  b.change([{ k: "rule", s: "s1", id: "r1", rule: above("9", [[1, 1, 4, 1]]) }]);
  net.all();
  a.undo();
  net.all();
  assert.equal(formulaOf(a.live.info.rules!.s1[0].rule), "9");
  assert.equal(all(a), all(b));
});

// ---- Files ----

const MAIN = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const X14 = 'xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main" xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"';
const relationships = (...list: [string, string, string][]) => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, target]) => `<Relationship Id="${id}" Type="${OFFICE}/${type}" Target="${target}"/>`).join("")}</Relationships>`;
async function file(sheet: string, second = "") {
  const type = "application/vnd.openxmlformats-officedocument.spreadsheetml.";
  const parts = {
    "[Content_Types].xml": `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${type}worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="${type}worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${type}styles+xml"/></Types>`,
    "_rels/.rels": relationships(["rId1", "officeDocument", "xl/workbook.xml"]),
    "xl/workbook.xml": `<workbook ${MAIN}><sheets><sheet name="Kosten" sheetId="1" r:id="rId1"/><sheet name="Listen" sheetId="2" r:id="rId3"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": relationships(["rId1", "worksheet", "worksheets/sheet1.xml"], ["rId2", "styles", "styles.xml"], ["rId3", "worksheet", "worksheets/sheet2.xml"]),
    "xl/styles.xml": `<styleSheet ${MAIN}><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellXfs><dxfs count="1"><dxf><font><color rgb="FF9C0006"/></font><fill><patternFill><bgColor rgb="FFFFC7CE"/></patternFill></fill></dxf></dxfs></styleSheet>`,
    "xl/worksheets/sheet1.xml": `<worksheet ${MAIN}><sheetData>${Array.from({ length: 6 }, (_, i) => `<row r="${i + 1}"><c r="A${i + 1}"><v>${i + 1}</v></c><c r="B${i + 1}"><v>${(i + 1) * 10}</v></c></row>`).join("")}</sheetData>${sheet}</worksheet>`,
    "xl/worksheets/sheet2.xml": `<worksheet ${MAIN}><sheetData>${second}</sheetData></worksheet>`,
  };
  return joinedBytes(await zip(new Map(Object.entries(parts).map(([name, text]) => [name, bytesOf(text)]))));
}
async function changed(opened: Workbook, change: (s: Session) => void) {
  const sent: Uint8Array[] = [];
  const session = new Session(engine, opened.bytes, opened.info, "de", 0, "olga", (data) => sent.push(data));
  change(session);
  sent.forEach((data, i) => session.receive(i + 1, true, data));
  const bytes = new Uint8Array(await (await writeFile({ ...opened, ...session.capture() })).arrayBuffer());
  session.free();
  return { bytes, parts: await unzip(bytes) };
}
const FILED = `<conditionalFormatting sqref="A1:A6 B1:B2"><cfRule type="cellIs" dxfId="0" priority="2" operator="greaterThan"><formula>3</formula></cfRule><cfRule type="futureKind" priority="3"><formula>A1</formula></cfRule></conditionalFormatting><conditionalFormatting sqref="B1:B6"><cfRule type="dataBar" priority="1"><dataBar><cfvo type="min"/><cfvo type="max"/><color rgb="FF638EC6"/></dataBar><extLst><ext uri="{B025F937-C7B1-47D3-B67F-A62EFF666E3E}" ${X14}><x14:id>{AAAA-1}</x14:id></ext></extLst></cfRule></conditionalFormatting><extLst><ext uri="{78C0D931-6437-407d-A8EE-F0AAD7539E65}" ${X14}><x14:conditionalFormattings><x14:conditionalFormatting><x14:cfRule type="dataBar" id="{AAAA-1}"><x14:dataBar minLength="0" maxLength="100"><x14:cfvo type="autoMin"/><x14:cfvo type="autoMax"/></x14:dataBar></x14:cfRule><xm:sqref>B1:B6</xm:sqref></x14:conditionalFormatting></x14:conditionalFormattings></ext></extLst>`;

test("rules of a file: shown, kept word for word, changed and written", async () => {
  const opened = await openFile(await file(FILED));
  assert.deepEqual(opened.info.rules!.s1.map((r) => [r.rule.type, r.areas]), [["DataBar", [[1, 2, 6, 2]]], ["CellIs", [[1, 1, 6, 1], [1, 2, 2, 2]]]]);
  // Moved, otherwise untouched: as they were, the unknown one, too.
  const same = read((await changed(opened, (s) => s.change([{ k: "ir", s: "s1", at: 2, n: 1, name: "Kosten" }]))).parts, "xl/worksheets/sheet1.xml");
  assert.match(same, /<conditionalFormatting sqref="B1:B7"><cfRule type="dataBar" priority="1"><dataBar>[\s\S]*?<x14:id>\{AAAA-1\}/);
  assert.match(same, /<conditionalFormatting sqref="A1:A7 B1:B3"><cfRule type="cellIs" dxfId="0" priority="2"/);
  assert.match(same, /<cfRule type="futureKind" priority="3">/);
  assert.match(same, /<x14:cfRule type="dataBar"/);
  // Changed, gone and new.
  const { bytes, parts } = await changed(opened, (s) => {
    const [bar, cell] = s.live.info.rules!.s1;
    s.change([{ k: "rule", s: "s1", id: bar.id, rule: null }]);
    s.change([{ k: "rule", s: "s1", id: cell.id, rule: above("4", [[1, 1, 6, 1]]) }]);
    const add = (id: string, rule: CfRuleInput, areas: Area[] = [[1, 1, 6, 1]]) => s.change([{ k: "rule", s: "s1", id, rule: { areas, rule } }]);
    const look = { format: RED, stop_if_true: false };
    add("n1", { type: "Text", operator: "Contains", value: 'a"<b', ...look });
    add("n2", { type: "DuplicateValues", ...look });
    add("n3", { type: "Bottom10", rank: 20, percent: true, ...look });
    add("n4", { type: "ColorScale", thresholds: [{ cfvo: "Min", color: "#F8696B" }, { cfvo: { Percentile: 50 }, color: "#FFEB84" }, { cfvo: "Max", color: "#63BE7B" }] });
    add("n5", { type: "DataBar", min: "Min", max: "Max", positive_color: "#638EC6", negative_color: "#FF0000", is_gradient: true, show_value: true });
    add("n6", { type: "Formula", formula: "AND($A1>2,SUM($B$1:$B$6)>1)", ...look }, [[1, 1, 6, 2]]);
    add("n7", { type: "TimePeriod", time_period: "ThisMonth", date1: null, date2: null, ...look });
  });
  const xml = read(parts, "xl/worksheets/sheet1.xml");
  assert.doesNotMatch(xml, /x14:cfRule|AAAA-1|flowplan-src/);
  assert.match(xml, /<cfRule type="cellIs" operator="greaterThan" dxfId="1" priority="8"><formula>4<\/formula>/);
  assert.match(xml, /type="futureKind"/);
  assert.match(xml, /SEARCH\(&quot;a&quot;&quot;&lt;b&quot;,A1\)/);
  assert.match(xml, /<formula>AND\(\$A1&gt;2,SUM\(\$B\$1:\$B\$6\)&gt;1\)<\/formula>/);
  if (process.env.OUT) (await import("node:fs")).writeFileSync(`${process.env.OUT}/rules.xlsx`, bytes);
  const again = await openFile(bytes);
  assert.deepEqual(again.info.rules!.s1.map((r) => r.rule.type), ["TimePeriod", "Formula", "DataBar", "ColorScale", "Bottom10", "DuplicateValues", "Text", "CellIs"]);
  const { rule } = again.info.rules!.s1[7];
  assert.deepEqual("format" in rule && rule.format, { font: { b: true, color: "#9C0006" }, fill: { color: "#FFC7CE" } });
});

test("text centred across cells: in a cell, a column and a row, undone, written, copied", async () => {
  const parts = await unzip(await file("")),
    put = (path: string, from: string, to: string) => parts.set(path, bytesOf(read(parts, path).replace(from, to))),
    sheet = "xl/worksheets/sheet1.xml",
    centred = "centerContinuous";
  put("xl/styles.xml", "</cellXfs>", `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" applyAlignment="1"><alignment horizontal="${centred}"/></xf></cellXfs>`);
  put(sheet, '<c r="A1">', '<c r="A1" s="1">');
  put(sheet, "<sheetData>", '<cols><col min="4" max="4" width="10" style="1"/></cols><sheetData>');
  put(sheet, '<row r="5">', '<row r="5" s="1" customFormat="1">');
  const opened = await openFile(joinedBytes(await zip(parts)));
  const across = (s: Session, r: number, c: number) => s.live.model.getCellStyle(0, r, c).style.alignment?.horizontal.toLowerCase();
  const { parts: written } = await changed(opened, (s) => {
    const seen = () => [across(s, 1, 1), across(s, 9, 4), across(s, 5, 9), across(s, 9, 9)];
    const before = seen();
    assert.deepEqual(before.slice(0, 3), Array(3).fill(centred.toLowerCase()));
    s.change([{ k: "style", s: "s1", a: [1, 4, LAST_ROW, 4], p: "alignment.horizontal", v: "right" }]);
    assert.equal(across(s, 9, 4), "right");
    s.undo();
    assert.deepEqual(seen(), before);
  });
  assert.match(read(written, "xl/styles.xml"), /<alignment horizontal="centerContinuous"/);
  const view = new SheetView(new Session(engine, opened.bytes, opened.info, "de", 0, "a", () => {}), "de", boom);
  assert.match(copyCells(view, "f", false)!.html, /text-align:center[;"]/);
  const ods = await bookOds(view, () => writeFile(opened));
  assert.ok("file" in ods);
  assert.match(read(await unzip(new Uint8Array(await ods.file.arrayBuffer())), "content.xml"), /fo:text-align="center"/);
  view.session.free();
});

// ---- Sorting ----

const boom = (cause: unknown) => {
  throw cause;
};
// A workbook of these cells, looked at in German.
function sheetOf(rows: string[][], prepare: (m: Model) => void = () => {}) {
  const model = new Model("x", "en", "UTC", "en");
  model.renameSheet(0, "Sheet1");
  model.setLanguage("de");
  model.setLocale("de");
  rows.forEach((line, r) => line.forEach((t, c) => t && model.setUserInput(0, r + 1, c + 1, t)));
  prepare(model);
  const net = new Net({ bytes: model.toBytes(), info: { ids: ["s1"], dims: { s1: [rows.length, rows[0].length] }, trace: [], order: EMPTY } });
  const s = net.join("a", "de"),
    view = new SheetView(s, "de", boom);
  return { net, s, view, column: (c: number, n = rows.length) => Array.from({ length: n }, (_, r) => s.live.model.getFormattedCellValue(0, r + 1, c)), select: (a: Area, r = a[0], c = a[1]) => (s.live.model.setSelectedCell(r, c), s.live.model.setSelectedRange(...a)) };
}
const bold = (m: Model, r: number, c: number) => m.updateRangeStyle({ sheet: 0, row: r, column: c, width: 1, height: 1 }, "font.b", "true");
const format = (m: Model, r: number, c: number, f: string) => m.updateRangeStyle({ sheet: 0, row: r, column: c, width: 1, height: 1 }, "num_fmt", f);

test("sorting: rows move with their looks, formulas, dates and links, and back", () => {
  const { net, s, view, column, select } = sheetOf(
    [
      ["Name", "Menge", "Doppelt", "Wann", "Fest"],
      ["Birne", "10", "=B2*2", "46381,55", "=$B$2"],
      ["apfel", "2,5", "=B3*2", "46380", "=Sheet1!B3"],
      ["", "", "", "", ""],
      ["Äpfel 10", "", "", "46382", ""],
      ["Äpfel 9", "WAHR", "=B6*2", "", ""],
      ["Zimt", "Text", "", "46300", ""],
    ],
    (m) => {
      bold(m, 3, 1);
      for (let r = 2; r <= 7; r++) format(m, r, 4, "mmm-yy");
      m.setCellLink(0, 2, 1, { type: "External", target: "https://example.org" });
    },
  );
  select([1, 1, 7, 5], 1, 2);
  const now = sorting(view);
  assert.deepEqual(now, { a: [1, 1, 7, 5], column: 2, header: true });
  const before = all(s);
  assert.equal(sort(view, now, false), null);
  assert.deepEqual(column(1), ["Name", "apfel", "Birne", "Zimt", "Äpfel 9", "", "Äpfel 10"]);
  const m = s.live.model;
  // Its own row goes along, a fixed cell and a named sheet stay.
  assert.deepEqual([m.getCellContent(0, 3, 3), m.getCellContent(0, 3, 5), m.getCellContent(0, 2, 5)], ["=B3*2", "=$B$2", "=Sheet1!B3"]);
  assert.equal(m.getCellStyle(0, 2, 1).style.font.b, true);
  assert.ok(!m.getCellStyle(0, 3, 1).style.font.b);
  assert.deepEqual(m.getLinks(0).map((one) => [one.row, one.column]), [[3, 1]]);
  assert.equal(s.live.exact(0, 3, 4), "46381,55");
  assert.equal(m.getCellStyle(0, 3, 4).style.num_fmt, "mmm-yy");
  s.undo();
  assert.equal(all(s), before);
  assert.equal(s.live.exact(0, 2, 4), "46381,55");
  s.redo();
  assert.equal(sort(view, { a: [1, 1, 7, 5], column: 1, header: true }, true), null);
  assert.deepEqual(column(1), ["Name", "Zimt", "Birne", "Äpfel 10", "Äpfel 9", "apfel", ""]);
  net.all();
  s.undo();
  s.undo();
  net.all();
  assert.equal(all(s), before);
});

test("sorting: what belongs together, headings, and what cannot be sorted", () => {
  const { view, select } = sheetOf(
    [
      ["Titel", "", "", ""],
      ["", "", "", ""],
      ["Name", "Zahl", "", "weit weg"],
      ["b", "2", "", ""],
      ["a", "1", "", ""],
      ["", "", "", ""],
      ["Summe", "", "", ""],
      ["b", "a", "", ""],
      ["x", "y", "", ""],
    ],
    (m) => {
      m.mergeCells({ sheet: 0, row: 7, column: 1, width: 2, height: 1 });
    },
  );
  assert.deepEqual(region(view, 4, 2), [3, 1, 5, 2]);
  assert.equal(heading(view, [3, 1, 5, 2]), true);
  assert.equal(heading(view, [8, 1, 9, 2]), false);
  select([8, 1, 8, 1]);
  const now = sorting(view);
  assert.deepEqual(now.a, [7, 1, 9, 2]);
  assert.equal(sort(view, { ...now, header: false }, false), "merged");
  assert.equal(sort(view, { a: [1, 1, 1, 1], column: 1, header: false }, false), "little");
});

test("sorting beside others: rows that came or went, and their own changes", () => {
  const op: Op = { k: "sort", s: "s1", a: [2, 1, 5, 2], order: [3, 1, 0, 2] };
  const names = () => "Sheet1";
  const wider = fit(op, moving("ir", 4, 2), names);
  assert.deepEqual(wider && "order" in wider && wider.order, [5, 1, 2, 3, 0, 4]);
  assert.deepEqual(fit(op, moving("dr", 1, 2), names), { ...op, a: [1, 1, 3, 2], order: [2, 0, 1] });
  assert.deepEqual(fit(op, moving("dr", 3), names), { ...op, a: [2, 1, 4, 2], order: [2, 0, 1] });
  assert.equal(spare(op, { s: "s1", a: [4, 2, 4, 2] }), op);
  assert.equal(spare(op, { s: "s1", a: [4, 2, 4, 2], sorted: true }), null);
  const net = new Net(),
    a = net.join("a"),
    b = net.join("b", "de");
  a.change([{ k: "sort", s: "s1", a: [1, 1, 4, 5], order: [3, 1, 0, 2] }]);
  b.change([shift("ir", 3)]);
  net.all();
  assert.equal(all(a), all(b));
  // Somebody else's cell stays theirs when the rows go back.
  b.change([type(1, 1, "99")]);
  net.all();
  a.undo();
  net.all();
  assert.equal(all(a), all(b));
  assert.equal(a.live.model.getCellContent(0, 5, 1), "99");
});

// ---- Searching ----

test("search and replace: values, formulas, whole cells, all sheets, one step back", () => {
  const { s, view } = sheetOf([
    ["Haus", "haus 12", "=VERKETTEN(\"Haus\";1)", "1200"],
    ["Hausboot", "", "1200,5", "25.12.2026"],
    ["a+b", "'12", "", ""],
  ], (m) => format(m, 1, 4, '#,##0.00 "€"'));
  const plain: Search = { query: "haus", exact: false, whole: false, formulas: false, everywhere: false };
  const at = (what: Partial<Search>) => search(view, { ...plain, ...what }).map((hit) => `${hit.r}:${hit.c}`);
  assert.deepEqual(at({}), ["1:1", "1:2", "1:3", "2:1"]);
  assert.deepEqual(at({ exact: true }), ["1:2"]);
  assert.deepEqual(at({ whole: true }), ["1:1"]);
  assert.deepEqual(at({ query: "1.200" }), ["1:4"]);
  assert.deepEqual(at({ query: "1200" }), ["1:4", "2:3"]);
  assert.deepEqual(at({ query: "verketten" }), []);
  assert.deepEqual(at({ query: "verketten", formulas: true }), ["1:3"]);
  const hits = search(view, plain);
  assert.equal(nextHit(view, hits, false), 1);
  assert.equal(nextHit(view, hits, true), 3);
  const before = all(s);
  assert.deepEqual(replaceAll(view, hits, plain, "Hof"), { done: 3, kept: 1 });
  const read = (r: number, c: number) => s.live.model.getCellContent(0, r, c);
  assert.deepEqual([read(1, 1), read(1, 2), read(2, 1)], ["Hof", "Hof 12", "Hofboot"]);
  s.undo();
  assert.equal(all(s), before);
  replaceAll(view, search(view, { ...plain, query: "2026" }), { ...plain, query: "2026" }, "2027");
  assert.equal(read(2, 4), "25.12.2027");
  const signs = { ...plain, query: "a+b" };
  replaceAll(view, search(view, signs), signs, "$&");
  assert.equal(read(3, 1), "$&");
  const quoted = { ...plain, query: "12", whole: true };
  replaceAll(view, search(view, quoted), quoted, "13");
  assert.equal(read(3, 2), "'13");
  const inside = { ...plain, formulas: true };
  assert.equal(replaceAll(view, search(view, inside), inside, "Hof").kept, 0);
  assert.equal(s.live.model.getFormattedCellValue(0, 1, 3), "Hof1");
});

// ---- Dropdown lists ----

test("dropdown lists: values, what is typed, and cells that move", () => {
  const { net, s, view, select } = sheetOf([
    ["Art", "", "Birne", "", ""],
    ["", "", "Apfel", "", ""],
    ["", "", "1,5", "", ""],
    ["", "", "Birne", "", ""],
  ]);
  const b = net.join("b");
  const list = (a: Area, formula: string, strict: "stop" | "warning" = "stop") => view.run([{ k: "list", s: "s1", a, list: { formula, strict } }]);
  assert.deepEqual(typedValues(typedList(['a "b"', "c"])), ['a "b"', "c"]);
  list([1, 1, 3, 1], "$C$1:$C$4");
  const from = choices(view, listAt(s.live.info, "s1", 2, 1)!, 2, 1);
  assert.deepEqual(from.map((one) => one.shown), ["Birne", "Apfel", "1,5"]);
  assert.equal(matching(view, from, " apfel"), "Apfel");
  assert.equal(matching(view, from, "1,50"), "1,5");
  assert.equal(matching(view, from, "Kiwi"), null);
  // Calculated, and from the cell's own place.
  list([1, 2, 4, 2], 'INDIRECT("C2:C4")');
  assert.deepEqual(choices(view, listAt(s.live.info, "s1", 1, 2)!, 1, 2).map((one) => one.shown), ["Apfel", "1,5", "Birne"]);
  list([1, 4, 4, 4], "C1:C2");
  assert.deepEqual(choices(view, listAt(s.live.info, "s1", 2, 4)!, 2, 4).map((one) => one.shown), ["Apfel", "1,5"]);
  // Typing: refused, written as in the list, or only told.
  let told = 0;
  view.offered = () => told++;
  select([2, 1, 2, 1]);
  view.model.setUserInput(0, 2, 1, "Kiwi");
  assert.equal(s.live.model.getCellContent(0, 2, 1), "");
  view.model.setUserInput(0, 2, 1, "birne");
  assert.equal(s.live.model.getCellContent(0, 2, 1), "Birne");
  list([3, 1, 3, 1], '"ja,nein"', "warning");
  view.model.setUserInput(0, 3, 1, "vielleicht");
  assert.deepEqual([s.live.model.getCellContent(0, 3, 1), told], ["vielleicht", 2]);
  // Rows of others, and a rename.
  net.all();
  const before = all(s);
  b.change([shift("ir", 1, 2), { k: "name", s: "s1", from: "Sheet1", to: "Neu" }]);
  net.all();
  assert.deepEqual(s.live.info.lists!.s1.map((one) => [one.areas, one.formula]), [
    [[[3, 1, 4, 1]], "$C$3:$C$6"],
    [[[3, 2, 6, 2]], 'INDIRECT("C2:C4")'],
    [[[3, 4, 6, 4]], "C3:C4"],
    [[[5, 1, 5, 1]], '"ja,nein"'],
  ]);
  assert.equal(all(s), all(b));
  b.undo();
  net.all();
  assert.equal(all(s), before);
  // Copied cells bring theirs, cleared contents keep them.
  s.change([{ k: "paste", s: "s1", a: [3, 5, 3, 5], from: "s1", fa: [3, 1, 3, 1], cells: [], cut: false, l: "de" }]);
  assert.equal(listAt(s.live.info, "s1", 3, 5)!.formula, '"ja,nein"');
  s.undo();
  assert.equal(listAt(s.live.info, "s1", 3, 5), null);
  net.all();
  // One somebody else has given the cells since stays.
  view.run([{ k: "list", s: "s1", a: [1, 5, 4, 5], list: { formula: '"mein"', strict: "stop" } }]);
  net.all();
  b.change([{ k: "list", s: "s1", a: [2, 5, 2, 5], list: { formula: '"dein"', strict: "stop" } }]);
  net.all();
  s.undo();
  net.all();
  assert.deepEqual([1, 2, 3].map((r) => listAt(b.live.info, "s1", r, 5)?.formula), [undefined, '"dein"', undefined]);
  assert.equal(all(s), all(b));
});

test("dropdown lists of a file: both kinds are read and written, other checks stay", async () => {
  const sheet = `<dataValidations count="3"><dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1" errorTitle="Halt" error="Nur aus der Liste" sqref="A1:A3 A5"><formula1>"ja,nein &amp; ""so"""</formula1></dataValidation><dataValidation type="whole" operator="greaterThan" sqref="B1:B6"><formula1>5</formula1></dataValidation><dataValidation type="list" errorStyle="warning" showErrorMessage="1" sqref="C1"><formula1>$B$1:$B$3</formula1></dataValidation></dataValidations><extLst><ext uri="{CCE6A557-97BC-4b89-ADB6-D9C93CAAB3DF}" ${X14}><x14:dataValidations count="1"><x14:dataValidation type="list" allowBlank="1" showErrorMessage="1"><x14:formula1><xm:f>Listen!$A$1:$A$2</xm:f></x14:formula1><xm:sqref>D1:D6</xm:sqref></x14:dataValidation></x14:dataValidations></ext></extLst>`;
  const opened = await openFile(await file(sheet, '<row r="1"><c r="A1"><v>7</v></c></row><row r="2"><c r="A2"><v>8</v></c></row>'));
  assert.deepEqual(opened.unseen, []);
  assert.deepEqual(opened.info.lists!.s1.map((one) => [one.formula, one.strict, one.areas.length]), [
    ['"ja,nein & ""so"""', "stop", 2],
    ["$B$1:$B$3", "warning", 1],
    ["Listen!$A$1:$A$2", "stop", 1],
  ]);
  const { bytes, parts } = await changed(opened, (s) => {
    s.change([{ k: "dr", s: "s1", at: 1, n: 1, name: "Kosten" }]);
    s.change([{ k: "list", s: "s1", a: [1, 6, 4, 6], list: { formula: '"neu"', strict: "none" } }]);
  });
  const xml = read(parts, "xl/worksheets/sheet1.xml");
  assert.match(xml, /<dataValidations count="4">/);
  assert.match(xml, /<dataValidation type="whole" operator="greaterThan" sqref="B1:B5">/);
  assert.match(xml, /errorTitle="Halt" error="Nur aus der Liste" showErrorMessage="1" sqref="A1:A2 A4"/);
  assert.match(xml, /sqref="D1:D5"><formula1>Listen!\$A\$1:\$A\$2<\/formula1>/);
  assert.doesNotMatch(xml, /x14:dataValidation|extLst|sqref=""/);
  if (process.env.OUT) (await import("node:fs")).writeFileSync(`${process.env.OUT}/lists.xlsx`, bytes);
  const again = await openFile(bytes);
  assert.deepEqual(again.info.lists!.s1.map((one) => one.strict), ["stop", "stop", "none"]);
});

// ---- A Flowplan database ----

test("a database becomes cells: numbers, dates, texts that look like something else, one step to undo", () => {
  const F = (id: string, type: Field["type"], more: Partial<Field> = {}): Field => ({ id, name: id, type, ...more });
  const fields = [F("title", "text"), F("Preis", "number", { format: "eur" }), F("Anteil", "number", { format: "percent" }), F("Am", "date", { format: "eu" }), F("Um", "date"), F("Fertig", "checkbox"), F("2026", "select"), F("Zeit", "time"), F("Gewicht", "number", { unit: "kg" }), F("Summe", "formula"), F("Weg", "text")];
  const view: View = { id: "v", name: "V", type: "table", filters: [], sorts: [], hiddenFields: ["Weg"], fieldOrder: ["title", "Preis"] };
  const columns = columnsOf(view, fields);
  assert.deepEqual(columns.map((f) => f.id), ["title", "Preis", "Anteil", "Am", "Um", "Fertig", "2026", "Zeit", "Gewicht", "Summe"]);
  const csv = databaseCsv(
    columns,
    fields,
    [
      { cells: { title: "=1+1", Preis: 1234.5, Anteil: 0.125, Am: "2026-02-03", Um: "2026-02-03T08:30:00Z", Fertig: true, "2026": "007", Zeit: 95400, Gewicht: 2.25, Summe: 3 } },
      { cells: { title: "Zwei, \"und\"\nmehr", Preis: -2, Anteil: null, Am: "", Um: "2026-07-03", Fertig: false, "2026": "wahr", Zeit: 0, Gewicht: 1, Summe: 4.5 } },
    ],
    { untitled: "", unavailable: "" },
  );
  const data = table(csv, columns, "de", "Europe/Berlin");
  assert.deepEqual([data.rows, data.total], [2, 2]);
  const { s, view: v } = sheetOf([["", "alt"]]);
  const before = all(s);
  const a = placeFor(2, 2, columns.length, data.rows)!;
  assert.deepEqual(a, [2, 2, 4, 11]);
  assert.equal(occupied(v, "s1", a), false);
  assert.equal(occupied(v, "s1", [1, 1, 2, 2]), true);
  assert.equal(placeFor(1_048_576, 1, 2, 1), null);
  insertDatabase(v, "s1", a, data.columns);
  const shown = (r: number) => Array.from({ length: 10 }, (_, x) => s.live.model.getFormattedCellValue(0, r, 2 + x));
  assert.deepEqual(shown(2), ["title", "Preis", "Anteil", "Am", "Um", "Fertig", "2026", "Zeit", "Gewicht", "Summe"]);
  assert.deepEqual(shown(3), ["=1+1", "1.234,50 €", "12,5%", "03.02.2026", "03.02.2026 09:30", "WAHR", "007", "26:30", "2,25 kg", "3"]);
  assert.deepEqual(shown(4), ['Zwei, "und"\nmehr', "-2,00 €", "", "", "03.07.2026 00:00", "FALSCH", "wahr", "0:00", "1,00 kg", "4,5"]);
  // Numbers and dates calculate, texts stay texts.
  assert.deepEqual([2, 3, 4, 5, 7, 8, 9].map((c) => s.live.model.getCellType(0, 3, c)), [2, 1, 1, 1, 4, 2, 1]);
  assert.equal(s.live.model.getCellStyle(0, 2, 3).style.font.b, true);
  s.undo();
  assert.equal(all(s), before);
  assert.equal(serial("1899-01-01", "UTC"), null);
  // Too many: the first ones, and how many there are.
  const many = table(`N\r\n${Array.from({ length: 10_050 }, (_, n) => n).join("\r\n")}`, [F("N", "number")], "de");
  assert.deepEqual([many.rows, many.total, many.columns[0].cells.at(-1)], [10_000, 10_050, "9999"]);
  // An empty title is a record all the same.
  assert.equal(table("N\r\na\r\n\r\nb", [F("N", "text")], "de").total, 3);
});

// ---- All at once ----

const random = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};
test("three people with rules and sorting end with the same workbook, and undo everything alone", () => {
  for (let seed = 1; seed <= 25; seed++) {
    const rand = random(seed),
      n = (to: number) => 1 + Math.floor(rand() * to),
      net = new Net();
    const people = ["a", "b", "c"].map((name, i) => net.join(name, i === 1 ? "de" : "en"));
    const area = (): Area => {
      const [r, c] = [n(10), n(5)];
      return [r, c, r + n(4) - 1, c + n(3) - 1];
    };
    const one = (s: Session): Op => {
      const i = n(12),
        name = s.live.name("s1");
      if (i > 10) return { k: "list", s: "s1", a: area(), list: rand() < 0.2 ? null : { formula: rand() < 0.5 ? '"x,y"' : `$A$${n(9)}:$A$12`, strict: "stop" } };
      if (i <= 2) return type(n(12), n(5), String(n(99)));
      if (i === 3) return { ...moving(rand() < 0.5 ? "ir" : "dr", n(9), n(2)), name };
      if (i === 4) return { ...moving(rand() < 0.5 ? "ic" : "dc", n(4)), name };
      if (i <= 6) return { k: "rule", s: "s1", id: `r${n(3)}`, rule: rand() < 0.2 ? null : { areas: [area(), area()], rule: rand() < 0.5 ? above(String(n(9)), []).rule : { type: "Formula", formula: `$A${n(9)}>B${n(9)}`, format: RED, stop_if_true: false } }, at: n(3) - 1 };
      if (i <= 8) {
        const a = area(),
          order = Array.from({ length: a[2] - a[0] + 1 }, (_, y) => y).sort(() => rand() - 0.5);
        return { k: "sort", s: "s1", a, order };
      }
      if (i === 9) return { k: "fill", s: "s1", a: area(), to: 16, by: "rows" };
      const fa = area();
      return { k: "paste", s: "s1", a: [n(12), n(5), 1, 1], from: "s1", fa, cells: [], cut: rand() < 0.3, l: "en" };
    };
    for (let step = 0; step < 30; step++) {
      const s = people[n(3) - 1],
        what = rand();
      if (what < 0.12) s.undo();
      else if (what < 0.16) s.redo();
      else {
        const op = one(s);
        if (op.k === "paste") op.a = [op.a[0], op.a[1], op.a[0] + op.fa[2] - op.fa[0], op.a[1] + op.fa[3] - op.fa[1]];
        s.change([op]);
      }
      if (rand() < 0.5) net.order();
      for (const person of net.people) if (rand() < 0.5) net.hear(person);
    }
    net.all();
    const [a, b, c] = people.map(all);
    assert.equal(b, a, `seed ${seed}`);
    assert.equal(c, a, `seed ${seed}`);
  }
  // Alone, everything comes back.
  for (let seed = 1; seed <= 15; seed++) {
    const rand = random(seed + 100),
      n = (to: number) => 1 + Math.floor(rand() * to),
      net = new Net(),
      s = net.join("a");
    const before = all(s);
    for (let i = 0; i < 12; i++) {
      const r = n(6),
        order = Array.from({ length: 5 }, (_, y) => y).sort(() => rand() - 0.5);
      const some: Op[] = [{ k: "sort", s: "s1", a: [r, 1, r + 4, 5], order }, type(n(12), 1, "7"), shift(rand() < 0.5 ? "dr" : "ir", n(9)), { k: "rule", s: "s1", id: `r${n(3)}`, rule: above("3", [[r, 1, r + 3, 2]]) }, { k: "list", s: "s1", a: [r, 2, r + 2, n(4) + 1], list: { formula: rand() < 0.5 ? '"x,y"' : `A${n(5)}:A9`, strict: "stop" } }, { k: "fill", s: "s1", a: [r, 1, r, 4], to: r + 4, by: "rows" }, { k: "paste", s: "s1", a: [r, 6, r + 1, 7], from: "s1", fa: [n(9), 2, 0, 3], cells: [], cut: rand() < 0.4, l: "en" }];
      s.change([some.map((op): Op => (op.k === "paste" ? { ...op, fa: [op.fa[0], 2, op.fa[0] + 1, 3] } : op))[n(7) - 1]]);
    }
    while (s.canUndo) s.undo();
    assert.equal(all(s), before, `seed ${seed}`);
  }
});
