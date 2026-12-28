import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import init, { Model } from "@ironcalc/wasm";
import { Session, type SessionInfo } from "@/modules/office/ui/sheet/session";
import { Book } from "@/modules/office/ui/sheet/book";
import { textCells } from "@/modules/office/ui/sheet/clipboard";
import { openFile, packState, unpackState, writeFile } from "@/modules/office/ui/sheet/file";
import { decimals, kindOf } from "@/modules/office/ui/sheet/actions";
import { bytesOf, read, unzip, zip } from "@/modules/office/ui/sheet/package";
import type { Op } from "@/modules/office/ui/sheet/op";
import { areaOf, nowhere, relativeFormula, shiftFormula, type Shift } from "@/modules/office/ui/sheet/refs";

await init({ module_or_path: readFileSync("node_modules/@ironcalc/wasm/wasm_bg.wasm") });
const engine = { fromBytes: (bytes: Uint8Array, language: string) => Model.fromBytes(bytes, language) };
const EMPTY: SessionInfo = { ids: ["s1"], dims: {}, trace: [], order: { past: [], behind: {} } };
function start() {
  const model = new Model("x", "en", "UTC", "en");
  model.renameSheet(0, "Sheet1");
  for (let r = 1; r <= 12; r++) for (let c = 1; c <= 5; c++) model.setUserInput(0, r, c, c === 5 ? `=SUM(A${r}:D${r})` : String(r * 10 + c));
  model.setUserInput(0, 13, 5, "=SUM(E1:E12)");
  const info: SessionInfo = { ...EMPTY, dims: { s1: [13, 5] } };
  return { bytes: model.toBytes(), info };
}
// A server that puts everything in one order, and people on slow lines.
class Net {
  log: { from: string; data: Uint8Array }[] = [];
  up: { from: string; data: Uint8Array }[] = [];
  people: { s: Session; at: number }[] = [];
  constructor(readonly first = start()) {}
  join(name: string, language = "en", from?: { bytes: Uint8Array; info: SessionInfo; seq: number }) {
    const source = from ?? { ...this.first, seq: 0 };
    const s = new Session(engine, source.bytes, source.info, language, source.seq, name, (data) => this.up.push({ from: name, data }));
    const person = { s, at: source.seq };
    this.people.push(person);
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
const text = (s: Session) => {
  const m = s.live.model,
    out: string[] = [];
  m.setLanguage("en");
  if (m.getLocale() !== "en") m.setLocale("en");
  s.live.sheets().forEach((sheet, i) => {
    out.push(`${sheet.id} ${sheet.name}`);
    for (let r = 1; r <= 40; r++) for (let c = 1; c <= 12; c++) out.push(`${m.getCellContent(i, r, c)}|${m.getFormattedCellValue(i, r, c)}|${m.getCellStyle(i, r, c).style.font.b ?? ""}`);
  });
  return out.join("\n");
};
const at = (s: Session, r: number, c: number, sheet = 0) => s.live.model.getCellContent(sheet, r, c);
const type = (r: number, c: number, t: string, l = "en"): Op => ({ k: "in", s: "s1", r, c, t, l });
const row = (k: Shift["k"], n: number, count = 1): Op => ({ k, s: "s1", at: n, n: count, name: "Sheet1" });

test("references follow inserted and deleted rows, strings and other sheets do not", () => {
  const by = (k: Shift["k"], n: number, count = 1): Shift => ({ k, s: "s1", at: n, n: count, name: "Sheet1" });
  assert.equal(shiftFormula('=SUM(A1:A5)+$B$3&"A3"+Other!A3+LOG10(3)', "Sheet1", by("ir", 3, 2)), '=SUM(A1:A7)+$B$5&"A3"+Other!A3+LOG10(3)');
  assert.equal(shiftFormula("=A3+'Sheet1'!A4", "Else", by("dr", 4)), "=A3+#REF!");
  assert.equal(shiftFormula("=SUM(A3:A9)", "Sheet1", by("dr", 2, 3)), "=SUM(A2:A6)");
  assert.equal(shiftFormula("=SUM(B:D)*AB1", "Sheet1", by("dc", 3)), "=SUM(B:C)*AA1");
  assert.equal(shiftFormula("=Sheet1!A1+'Sheet1'!B2", "x", { k: "name", s: "s1", from: "Sheet1", to: "My plan" }), "='My plan'!A1+'My plan'!B2");
  assert.equal(relativeFormula("=A1+$A$1+B$2:C3", 2, 1), "=B3+$A$1+C$2:D5");
  assert.deepEqual(areaOf("$B$2:a1"), [1, 1, 2, 2]);
  assert.equal(areaOf("Q9999999"), null);
});

test("what is on its way moves with rows somebody else inserts or deletes", () => {
  const net = new Net(),
    a = net.join("a"),
    b = net.join("b");
  a.change([row("ir", 2, 2)]);
  b.change([type(5, 1, "=SUM(A1:A4)")]);
  b.change([type(1, 7, "stays")]);
  net.all();
  assert.equal(at(b, 7, 1), "=SUM(A1:A6)");
  assert.equal(at(b, 1, 7), "stays");
  assert.equal(text(a), text(b));
  // Deleted under it: the change goes with the row.
  a.change([row("dr", 7)]);
  b.change([type(7, 2, "gone"), type(8, 2, "kept")]);
  net.all();
  assert.equal(at(a, 7, 2), "kept");
  assert.equal(text(a), text(b));
  // Both insert at the same place, and what was typed there afterwards.
  a.change([row("ir", 3)]);
  a.change([type(3, 1, "from a")]);
  b.change([row("ir", 3)]);
  b.change([type(3, 1, "from b")]);
  net.all();
  assert.deepEqual([at(b, 3, 1), at(b, 4, 1)], ["from a", "from b"]);
  assert.equal(text(a), text(b));
  // Rows inserted into those somebody deletes stay.
  a.change([row("ir", 9), type(9, 1, "in between")]);
  b.change([row("dr", 7, 5)]);
  net.all();
  assert.equal(at(b, 7, 1), "in between");
  assert.equal(text(a), text(b));
});

test("a download has what is still on its way, the state for the server does not", () => {
  const net = new Net(),
    a = net.join("a");
  a.change([type(1, 1, "sent")]);
  net.all();
  a.change([type(2, 1, "typed last")]);
  const content = (bytes: Uint8Array) => {
    const model = Model.fromBytes(bytes, "en");
    return [1, 2].map((r) => model.getCellContent(0, r, 1));
  };
  assert.deepEqual(content(a.now().bytes), ["sent", "typed last"]);
  assert.deepEqual(content(a.capture().bytes), ["sent", "21"]);
  net.all();
  assert.equal(at(a, 2, 1), "typed last");
});

test("each writes in their own language", () => {
  const net = new Net(),
    de = net.join("de", "de"),
    en = net.join("en");
  de.change([type(1, 8, "=SUMME(A1;1,5)", "de"), type(2, 8, "2,5", "de")]);
  en.change([type(3, 8, "=IF(A1>1,2.5,0)")]);
  net.all();
  assert.equal(at(en, 1, 8), "=SUM(A1,1.5)");
  assert.equal(at(en, 2, 8), "2.5");
  assert.equal(at(de, 3, 8), "=WENN(A1>1;2,5;0)");
});

test("undo takes back the own changes only", () => {
  const net = new Net(),
    a = net.join("a"),
    b = net.join("b");
  a.change([type(4, 2, "mine")]);
  a.change([{ k: "style", s: "s1", a: [1, 1, 1048576, 1], p: "font.b", v: "true" }]);
  net.all();
  b.change([row("ir", 1), type(1, 1, "title")]);
  net.all();
  a.undo();
  a.undo();
  net.all();
  assert.equal(at(b, 5, 2), "42");
  assert.equal(at(b, 1, 1), "title");
  assert.ok(!b.live.model.getCellStyle(0, 5, 1).style.font.b);
  a.redo();
  net.all();
  assert.equal(at(b, 5, 2), "mine");
  // Somebody else has written there since: that stays.
  b.change([type(5, 2, "theirs")]);
  net.all();
  a.undo();
  net.all();
  assert.equal(at(a, 5, 2), "theirs");
  assert.equal(text(a), text(b));
  // Deleted rows come back with the formulas that lost them.
  const before = text(a);
  a.change([row("dr", 13, 2)]);
  assert.notEqual(text(a), before);
  a.undo();
  net.all();
  assert.equal(text(a), before);
  assert.equal(text(b), before);
});

test("whoever joins later starts from the state and ends with the same", () => {
  const net = new Net(),
    a = net.join("a"),
    b = net.join("b");
  a.change([row("ir", 3)]);
  net.order();
  // b does not know the row yet when c takes over the state.
  b.change([type(6, 1, "late")]);
  net.hear(net.people[0]);
  const { bytes, info } = a.capture();
  const c = net.join("c", "de", { bytes, info: JSON.parse(JSON.stringify(info)), seq: 1 });
  net.all();
  assert.equal(at(c, 7, 1), "late");
  assert.equal(text(a), text(b));
  assert.equal(text(a), text(c));
});

test("three people at once always end with the same workbook", () => {
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  let changes = 0;
  for (let round = 0; round < 25; round++) {
    const net = new Net();
    ["a", "b", "c"].forEach((name) => net.join(name));
    for (let i = 0; i < 90; i++) {
      const person = net.people[random(3)],
        dice = random(100);
      if (dice < 40) {
        const r = 1 + random(16),
          c = 1 + random(7),
          what = random(16),
          sheets = person.s.live.info.ids,
          s = sheets[random(sheets.length)],
          name = person.s.live.name(s);
        const put = (r: number, c: number, t: string): Op => ({ k: "in", s, r, c, t, l: "en" });
        const shift = (k: Shift["k"], n: number): Op => ({ k, s, at: n, n: 1 + random(3), name });
        changes++;
        if (what < 5) person.s.change([put(r, c, String(random(999)))]);
        else if (what < 7) person.s.change([put(r, c, `=SUM(A${1 + random(9)}:B${9 + random(5)})+Sheet1!C${1 + random(9)}`)]);
        else if (what === 7) person.s.change([shift("ir", r)]);
        else if (what === 8) person.s.change([shift("dr", r)]);
        else if (what === 9) person.s.change([shift(random(2) ? "ic" : "dc", c)]);
        else if (what === 10) person.s.change([{ k: "style", s, a: [r, c, r + 3, c + 1], p: "font.b", v: "true" }]);
        else if (what === 11) person.s.change([{ k: "clear", s, a: [r, c, r + 1, c + 2], what: "all" }]);
        else if (what === 12 && sheets.length < 4) person.s.change([{ k: "add", s: `${person.s.me}${i}`, name: "New" }]);
        else if (what === 13) person.s.change([shift("ir", r), put(r, 1, "in the new row")]);
        else if (random(2)) person.s.undo();
        else person.s.redo();
      } else if (dice < 65) net.order();
      else net.hear(person);
    }
    net.all();
    const [first, ...others] = net.people.map((p) => text(p.s));
    for (const other of others) assert.equal(other, first, `round ${round}`);
    net.people.forEach((p) => p.s.free());
  }
  assert.ok(changes > 700);
});

test("a range without its first or last row is shorter, a reference to nothing says so in every language", () => {
  for (const language of ["en", "de"]) {
    const { bytes, info } = start();
    const book = Book.open(engine, bytes, info, language);
    book.apply([
      { k: "in", s: "s1", r: 15, c: 1, t: "=SUM(A2:A4)", l: "en" },
      { k: "in", s: "s1", r: 16, c: 1, t: "=A4+1", l: "en" },
      { k: "dr", s: "s1", at: 4, n: 1, name: "Sheet1" },
      { k: "dr", s: "s1", at: 2, n: 1, name: "Sheet1" },
    ]);
    book.model.setLanguage("en");
    assert.equal(book.model.getCellContent(0, 13, 1), "=SUM(A2:A2)");
    assert.equal(book.model.getCellContent(0, 14, 1), "=#REF!+1");
    assert.equal(book.model.getFormattedCellValue(0, 13, 1), "31");
    book.free();
  }
  assert.equal(nowhere('=SUMME(Team!#REF!;"#REF!")', "de"), '=SUMME(#BEZUG!;"#REF!")');
});

// ---- Files ----

const MAIN = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const relationships = (...list: [string, string, string][]) => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, target]) => `<Relationship Id="${id}" Type="${OFFICE}/${type}" Target="${target}"/>`).join("")}</Relationships>`;
async function workbook() {
  const parts = {
    "[Content_Types].xml": `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/><Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/><Override PartName="/xl/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/></Types>`,
    "_rels/.rels": relationships(["rId1", "officeDocument", "xl/workbook.xml"]),
    "xl/workbook.xml": `<workbook ${MAIN}><sheets><sheet name="Kosten" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="Alles">Kosten!$B$2:$B$4</definedName></definedNames></workbook>`,
    "xl/_rels/workbook.xml.rels": relationships(["rId1", "worksheet", "worksheets/sheet1.xml"], ["rId2", "styles", "styles.xml"], ["rId3", "sharedStrings", "sharedStrings.xml"]),
    "xl/styles.xml": `<styleSheet ${MAIN}><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" applyFont="1"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`,
    "xl/sharedStrings.xml": `<sst ${MAIN} count="1" uniqueCount="1"><si><t>Miete</t></si></sst>`,
    "xl/worksheets/sheet1.xml": `<worksheet ${MAIN}><sheetData><row r="1"><c r="A1" s="1" t="inlineStr"><is><t>Posten</t></is></c></row><row r="2"><c r="A2" t="s"><v>0</v></c><c r="B2"><v>1.5</v></c><c r="C2" s="2"><v>46000</v></c></row><row r="3"><c r="B3"><v>2</v></c></row><row r="4"><c r="B4"><v>3</v></c></row><row r="5"><c r="B5"><f>SUM(B2:B4)</f><v>6.5</v></c><c r="C5"><f>_xlfn.TEXTJOIN(",",TRUE,B2:B4)</f><v>1</v></c></row></sheetData><dataValidations count="1"><dataValidation type="list" allowBlank="1" sqref="A2:A4"><formula1>"Miete,Strom"</formula1></dataValidation></dataValidations><drawing r:id="rId1"/></worksheet>`,
    "xl/worksheets/_rels/sheet1.xml.rels": relationships(["rId1", "drawing", "../drawings/drawing1.xml"]),
    "xl/drawings/drawing1.xml": `<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><xdr:twoCellAnchor><xdr:from><xdr:col>4</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>5</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>9</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>15</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame><xdr:nvGraphicFramePr><xdr:cNvPr id="2" name="Chart 1"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="${OFFICE}" r:id="rId1"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>`,
    "xl/drawings/_rels/drawing1.xml.rels": relationships(["rId1", "chart", "../charts/chart1.xml"]),
    "xl/charts/chart1.xml": `<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart><c:plotArea><c:barChart><c:ser><c:val><c:numRef><c:f>Kosten!$B$2:$B$4</c:f></c:numRef></c:val></c:ser></c:barChart></c:plotArea></c:chart></c:chartSpace>`,
  };
  return joined(await zip(new Map(Object.entries(parts).map(([name, text]) => [name, bytesOf(text)]))));
}
const joined = (list: Uint8Array[]) => new Uint8Array(Buffer.concat(list));

test("an xlsx is read, changed and written: charts, rules and names go along with the rows", async () => {
  const opened = await openFile(await workbook());
  assert.deepEqual(opened.unseen, []);
  assert.equal(Object.values(opened.info.charts ?? {}).flat().length, 1);
  assert.deepEqual(opened.losses, []);
  // By way of the state somebody gets who joins later.
  const joining = await unpackState(await packState(opened));
  const sent: Uint8Array[] = [];
  const session = new Session(engine, joining.bytes, joining.info, "de", 0, "olga", (data) => sent.push(data));
  const s = joining.info.ids[0];
  assert.equal(session.live.model.getCellContent(0, 5, 2), "=SUMME(B2:B4)");
  session.change([{ k: "ir", s, at: 3, n: 2, name: "Kosten" }]);
  session.change([{ k: "in", s, r: 3, c: 2, t: "10,5", l: "de" }]);
  session.change([{ k: "in", s, r: 9, c: 2, t: "=SUMME(Alles)", l: "de" }]);
  assert.equal(session.live.model.getFormattedCellValue(0, 9, 2), "17");
  sent.forEach((data, i) => session.receive(i + 1, true, data));
  const { bytes, info } = session.capture();
  const parts = await unzip(new Uint8Array(await (await writeFile({ ...joining, bytes, info })).arrayBuffer()));
  const sheet = read(parts, "xl/worksheets/sheet1.xml")!;
  assert.match(sheet, /<f>SUM\(B2:B6\)<\/f><v>17<\/v>/);
  assert.match(sheet, /<f>_xlfn\.TEXTJOIN\(/);
  assert.match(sheet, /<dataValidation [^>]*sqref="A2:A6"/);
  assert.match(sheet, /<drawing /);
  assert.match(read(parts, "xl/charts/chart1.xml")!, /Kosten!\$B\$2:\$B\$6/);
  assert.match(read(parts, "xl/drawings/drawing1.xml")!, /<xdr:row>7<\/xdr:row>/);
  assert.match(read(parts, "xl/workbook.xml")!, /Kosten!\$B\$2:\$B\$6/);
  assert.match(read(parts, "xl/styles.xml")!, /numFmtId="14"/);
  // And once more: the same workbook.
  const again = await openFile(joined(await zip(parts)));
  const model = Model.fromBytes(again.bytes, "en");
  assert.equal(model.getCellContent(0, 2, 1), "Miete");
  assert.equal(model.getCellStyle(0, 1, 1).style.font.b, true);
  assert.equal(model.getFormattedCellValue(0, 7, 2), "17");
});

test("what is not a workbook is refused", async () => {
  await assert.rejects(openFile(bytesOf("no workbook at all")));
});

test("pasted text: lines and tabs, or a list with separators", () => {
  assert.deepEqual(textCells("a\tb\r\n1\t2\r\n"), [["a", "b"], ["1", "2"]]);
  assert.deepEqual(textCells('a;b\n"x;y";2\n'), [["a", "b"], ["x;y", "2"]]);
  assert.deepEqual(textCells("Hallo, Welt"), [["Hallo, Welt"]]);
});

test("number formats: their kind, one decimal place more or less", () => {
  assert.deepEqual(["general", "#,##0.00", '#,##0.00 "€"', "0%", "dd.mm.yyyy", "hh:mm", "@"].map(kindOf), ["general", "number", "currency", "percent", "date", "time", "text"]);
  assert.equal(decimals('#,##0.00 "€"', 1, ""), '#,##0.000 "€"');
  assert.equal(decimals("#,##0.0", -1, ""), "#,##0");
  assert.equal(decimals("0%", 1, ""), "0.0%");
  assert.equal(decimals("general", -1, "1,25"), "0.0");
  assert.equal(decimals('#,##0.00;[Red]-#,##0.00', -1, ""), "#,##0.0;[Red]-#,##0.0");
});
