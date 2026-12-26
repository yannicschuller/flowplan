// The spreadsheet's rules, lists, sorting and searching (components/office/
// sheet/own.ts, rules.ts, …): alone, among several people, and in files.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import init, { Model, type CfRuleInput } from "@ironcalc/wasm";
import { openFile, writeFile, engine, type Workbook } from "@/components/office/sheet/file";
import { bytesOf, read, unzip, zip } from "@/components/office/sheet/package";
import { after, joined, restoring, without, type Own } from "@/components/office/sheet/own";
import { Session } from "@/components/office/sheet/session";
import type { Area, Op, Shift } from "@/components/office/sheet/ops";

await init({ module_or_path: readFileSync("node_modules/@ironcalc/wasm/wasm_bg.wasm") });
const EMPTY = { past: [], behind: {} };
function start() {
  const model = new Model("x", "en", "UTC", "en");
  model.renameSheet(0, "Sheet1");
  for (let r = 1; r <= 12; r++) for (let c = 1; c <= 5; c++) model.setUserInput(0, r, c, c === 5 ? `=SUM(A${r}:D${r})` : c === 4 ? `t${r % 4}` : String((r * 7) % 12));
  return { bytes: model.toBytes(), info: { ids: ["s1"], dims: { s1: [12, 5] as [number, number] }, trace: [], order: EMPTY } };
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
  return [...out, JSON.stringify(s.live.info.rules)].join("\n");
};
const RED = { fill: { color: "#FFC7CE" }, font: { b: true, color: "#9C0006" } };
const above = (n: string, areas: Area[]) => ({ areas, rule: { type: "CellIs", operator: "GreaterThan", formula: n, formula2: null, format: RED, stop_if_true: false } as CfRuleInput });
const shift = (k: Shift["k"], at: number, n = 1): Op => ({ k, s: "s1", at, n, name: "Sheet1" });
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
  assert.equal((next.rule as { formula: string }).formula, "$B2>$D$7");
  assert.equal(after(own, shift("dr", 1, 9), name).rules!.s1, undefined);
  // Pasted elsewhere in the sheet: the same rule for more cells.
  const pasted = after(own, { k: "paste", s: "s1", a: [2, 3, 3, 3], from: "s1", fa: [2, 1, 3, 1], cells: [], cut: false, l: "en" }, name).rules!.s1;
  assert.deepEqual(pasted.map((rule) => rule.areas), [[[2, 1, 6, 1], [2, 3, 3, 3]]]);
  const undo = restoring("s1", own, { rules: { s1: pasted } });
  assert.deepEqual(undo.reduce((now, op) => after(now, op, name), { rules: { s1: pasted } } as Own), own);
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
  assert.equal((a.live.info.rules!.s1[0].rule as { formula: string }).formula, "5.5");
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
  assert.equal((a.live.info.rules!.s1[0].rule as { formula: string }).formula, "9");
  assert.equal(all(a), all(b));
});

// ---- Files ----

const MAIN = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const X14 = 'xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main" xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"';
const relationships = (...list: [string, string, string][]) => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, target]) => `<Relationship Id="${id}" Type="${OFFICE}/${type}" Target="${target}"/>`).join("")}</Relationships>`;
async function file(sheet: string, second = "") {
  const type = "application/vnd.openxmlformats-officedocument.spreadsheetml.";
  const parts: Record<string, string> = {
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
  assert.deepEqual((again.info.rules!.s1[7].rule as { format: unknown }).format, { font: { b: true, color: "#9C0006" }, fill: { color: "#FFC7CE" } });
});
