// Charts in spreadsheets (modules/office/ui/sheet/charts.ts, chart-*.ts):
// read from files, drawn, changed by several people and written back.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import init, { Model } from "@ironcalc/wasm";
import { openFile, writeFile, engine, type Workbook } from "@/modules/office/ui/sheet/file";
import { bytesOf, read, unzip, zip } from "@/modules/office/ui/sheet/package";
import { Session } from "@/modules/office/ui/sheet/session";
import { SheetView } from "@/modules/office/ui/sheet/view";
import { chartsData, type ChartData } from "@/modules/office/ui/sheet/chart-data";
import { drawChart, scaleOf, written, type Look } from "@/modules/office/ui/sheet/chart-draw";
import { asKind, blockOf, guess, newChart, seriesOf } from "@/modules/office/ui/sheet/chart-form";
import { writeNumber } from "@/modules/office/ui/sheet/chart-numbers";
import { chartXml, patchChart, readChart, themeColors } from "@/modules/office/ui/sheet/chart-xml";
import { placeAt, rectOf, shiftedPlace } from "@/modules/office/ui/sheet/charts";
import type { Chart, Kind, Op, Place, Spec } from "@/modules/office/ui/sheet/op";
import type { Shift } from "@/modules/office/ui/sheet/refs";

await init({ module_or_path: readFileSync("node_modules/@ironcalc/wasm/wasm_bg.wasm") });
const CELLS = [
  ["Month", "North", "South", "Note"],
  ["Jan", "120", "80", "x"],
  ["Feb", "135.5", "", "y"],
  ["Mar", "=B2/7", "-20", "z"],
];
function start(info: Partial<Workbook["info"]> = {}) {
  const model = new Model("x", "en", "UTC", "en");
  model.renameSheet(0, "Sales 1");
  CELLS.forEach((row, r) => row.forEach((text, c) => text && model.setUserInput(0, r + 1, c + 1, text)));
  model.updateRangeStyle({ sheet: 0, row: 4, column: 2, width: 1, height: 1 }, "num_fmt", "0.0");
  return { bytes: model.toBytes(), info: { ids: ["s1"], dims: { s1: [4, 4] as [number, number] }, trace: [], order: { past: [], behind: {} }, rules: {}, lists: {}, charts: {}, drawn: true as const, ...info } };
}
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
  all() {
    this.log.push(...this.up.splice(0));
    for (const person of this.people)
      while (person.at < this.log.length) {
        const next = this.log[person.at];
        person.s.receive(++person.at, next.from === person.s.me, next.data);
      }
  }
}
const viewOf = (s: Session) => {
  const view = new SheetView(s, "en", (error) => {
    throw error;
  });
  view.size = { width: 1400, height: 800 };
  return view;
};
const AT: Place = { from: [6, 2, 5, 10], to: [16, 6, 0, 20], size: [400, 250] };
const SPEC: Spec = {
  kind: "column",
  title: { text: "Sales & more" },
  legend: "b",
  x: {},
  y: { grid: true, title: { text: "Euro" } },
  gap: 80,
  series: [
    { name: { f: "'Sales 1'!$B$1" }, cat: { f: "'Sales 1'!$A$2:$A$4" }, val: { f: "'Sales 1'!$B$2:$B$4" }, color: "#257DE0" },
    { name: { f: "'Sales 1'!$C$1" }, cat: { f: "'Sales 1'!$A$2:$A$4" }, val: { f: "'Sales 1'!$C$2:$C$4" }, color: "#F47230" },
  ],
};
const add = (id: string, spec = SPEC, at = AT): Op => ({ k: "chart", s: "s1", id, at, spec });
const shift = (k: Shift["k"], at: number, n = 1): Op => ({ k, s: "s1", at, n, name: "Sales 1" });
const charts = (s: Session, of = "s1") => s.live.info.charts?.[of] ?? [];
const formulas = (chart: Chart) => chart.spec.series.map((one) => one.val.f);
const THEME = themeColors("");
const LOOK: Look = { width: 460, height: 300, language: "en", paper: "#fff", ink: "", point: 1.2, foreign: "", hints: false };
const dataOf = (s: Session, chart: Chart) => chartsData(s.live, [chart]).get(chart)!;

// A file with these charts, each in an anchor of a drawing with a picture.
const C = 'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"',
  TYPE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const SHAPE = '<xdr:oneCellAnchor><xdr:from><xdr:col>1</xdr:col><xdr:colOff>7</xdr:colOff><xdr:row>30</xdr:row><xdr:rowOff>9</xdr:rowOff></xdr:from><xdr:ext cx="90000" cy="80000"/><xdr:sp macro=""><xdr:nvSpPr><xdr:cNvPr id="77" name="Box"/><xdr:cNvSpPr/></xdr:nvSpPr><xdr:spPr/></xdr:sp><xdr:clientData/></xdr:oneCellAnchor>';
async function fileWith(xmls: string[]): Promise<Uint8Array> {
  const first = start(),
    made = await writeFile({ ...(await openFile(await blank(first))), info: first.info, bytes: first.bytes });
  const parts = await unzip(new Uint8Array(await made.arrayBuffer())),
    sheet = [...parts.keys()].find((name) => /^xl\/worksheets\/[^/]+\.xml$/.test(name))!,
    ways = sheet.replace("worksheets/", "worksheets/_rels/") + ".rels";
  const put = (name: string, xml: string) => void parts.set(name, bytesOf(xml));
  put(sheet, read(parts, sheet).replace(/<\/worksheet>\s*$/, `<drawing xmlns:r="${TYPE}" r:id="rIdD"/></worksheet>`));
  put(ways, `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdD" Type="${TYPE}/drawing" Target="../drawings/drawing5.xml"/></Relationships>`);
  put(
    "xl/drawings/drawing5.xml",
    `<?xml version="1.0"?>\n<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">${SHAPE}${xmls.map((_, i) => `<xdr:twoCellAnchor editAs="oneCell"><xdr:from><xdr:col>5</xdr:col><xdr:colOff>9525</xdr:colOff><xdr:row>${i * 10}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>9</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${i * 10 + 9}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${i + 2}" name="Chart ${i}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart ${C} r:id="rId${i + 1}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`).join("")}</xdr:wsDr>`,
  );
  put("xl/drawings/_rels/drawing5.xml.rels", `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${xmls.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${TYPE}/chart" Target="../charts/chart${i + 1}.xml"/>`).join("")}</Relationships>`);
  xmls.forEach((xml, i) => {
    put(`xl/charts/chart${i + 1}.xml`, xml);
    put(`xl/charts/_rels/chart${i + 1}.xml.rels`, `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.microsoft.com/office/2011/relationships/chartStyle" Target="style${i + 1}.xml"/></Relationships>`);
    put(`xl/charts/style${i + 1}.xml`, `<cs:chartStyle xmlns:cs="http://schemas.microsoft.com/office/drawing/2012/chartStyle" id="${i}"/>`);
  });
  const more = [["/xl/drawings/drawing5.xml", "application/vnd.openxmlformats-officedocument.drawing+xml"], ...xmls.flatMap((_, i) => [[`/xl/charts/chart${i + 1}.xml`, "application/vnd.openxmlformats-officedocument.drawingml.chart+xml"], [`/xl/charts/style${i + 1}.xml`, "application/vnd.ms-office.chartstyle+xml"]])];
  put("[Content_Types].xml", read(parts, "[Content_Types].xml").replace("</Types>", `${more.map(([name, type]) => `<Override PartName="${name}" ContentType="${type}"/>`).join("")}</Types>`));
  return new Uint8Array(Buffer.concat((await zip(parts)) as Uint8Array[]));
}
// The smallest file there is, for its parts.
async function blank(_: unknown): Promise<Uint8Array> {
  const parts = new Map<string, Uint8Array>(
    Object.entries({
      "[Content_Types].xml": '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
      "_rels/.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${TYPE}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      "xl/workbook.xml": `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${TYPE}"><sheets><sheet name="Sales 1" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      "xl/_rels/workbook.xml.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${TYPE}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
      "xl/worksheets/sheet1.xml": '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/></worksheet>',
    }).map(([name, xml]) => [name, bytesOf(xml)]),
  );
  return new Uint8Array(Buffer.concat((await zip(parts)) as Uint8Array[]));
}
const partsOf = async (file: Blob) => unzip(new Uint8Array(await file.arrayBuffer()));
const reopened = async (file: Blob) => openFile(new Uint8Array(await file.arrayBuffer()));
const chartParts = (parts: Map<string, Uint8Array>) => [...parts.keys()].filter((name) => /^xl\/charts\/chart\d+\.xml$/.test(name)).sort();
// Every relation leads somewhere, every part has a type.
function sound(parts: Map<string, Uint8Array>) {
  const types = read(parts, "[Content_Types].xml");
  for (const name of parts.keys()) {
    if (/\.rels$/.test(name)) {
      const from = name.replace("_rels/", "").replace(/\.rels$/, "").split("/").slice(0, -1);
      for (const [, target] of read(parts, name).matchAll(/Target="([^"]+)"(?![^>]*External)/g)) {
        const path = target.startsWith("/") ? target.slice(1) : target.split("/").reduce((at, step) => (step === ".." ? at.slice(0, -1) : [...at, step]), from).join("/");
        assert.ok(parts.has(path), `${name}: ${path}`);
      }
    } else if (/^xl\/(charts|drawings)\//.test(name)) assert.ok(types.includes(`"/${name}"`), name);
  }
}
const FOREIGN = (group: string, more = "") =>
  `<?xml version="1.0"?>\n<c:chartSpace ${C}><c:roundedCorners val="0"/><c:chart><c:title><c:tx><c:rich><a:bodyPr rot="0"/><a:p><a:pPr><a:defRPr sz="1800" i="1"/></a:pPr><a:r><a:rPr lang="de-DE" sz="1800" i="1"/><a:t>From &amp; file</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>${more}<c:autoTitleDeleted val="0"/><c:plotArea><c:layout/>${group}<c:catAx><c:axId val="11"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:numFmt formatCode="General" sourceLinked="1"/><c:tickLblPos val="nextTo"/><c:crossAx val="12"/></c:catAx><c:valAx><c:axId val="12"/><c:scaling><c:orientation val="minMax"/><c:max val="200"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines/><c:minorGridlines><c:spPr><a:ln w="77"/></c:spPr></c:minorGridlines><c:numFmt formatCode="0.00" sourceLinked="0"/><c:tickLblPos val="nextTo"/><c:crossAx val="11"/></c:valAx></c:plotArea><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart><c:extLst><c:ext uri="{X}"><x:own xmlns:x="urn:x"/></c:ext></c:extLst></c:chartSpace>`;
const SER = '<c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:strRef><c:f>\'Sales 1\'!$B$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>North</c:v></c:pt></c:strCache></c:strRef></c:tx><c:spPr><a:solidFill><a:srgbClr val="AA3300"/></a:solidFill><a:effectLst><a:glow rad="5"/></a:effectLst></c:spPr><c:trendline><c:trendlineType val="linear"/></c:trendline><c:val><c:numRef><c:f>\'Sales 1\'!$B$2:$B$4</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="3"/><c:pt idx="0"><c:v>120</c:v></c:pt><c:pt idx="1"><c:v>135.5</c:v></c:pt><c:pt idx="2"><c:v>17.142857142857142</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser>';
const BARS = `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>${SER}<c:gapWidth val="219"/><c:axId val="11"/><c:axId val="12"/></c:barChart>`;
const CUBES = FOREIGN(BARS.replaceAll("barChart", "bar3DChart"), "").replace("<c:plotArea>", '<c:view3D><c:rotX val="15"/></c:view3D><c:plotArea>');

test("where a chart is: by its cells, and along with rows and columns", () => {
  const sizes = { row: () => 25, column: () => 90 };
  const rect = rectOf(AT, sizes);
  assert.deepEqual(rect, { x: 100, y: 130, w: 370, h: 245 });
  assert.deepEqual(rectOf(placeAt(rect, sizes), sizes), rect);
  assert.deepEqual(rectOf(placeAt(rect, sizes, true), sizes), rect);
  const by = (k: Shift["k"], at: number, n: number) => ({ k, s: "s1", at, n, name: "x" }) as Shift;
  assert.deepEqual(shiftedPlace(AT, by("ir", 3, 2)).from, [8, 2, 5, 10]);
  assert.deepEqual(shiftedPlace(AT, by("ir", 8, 2)).to, [18, 6, 0, 20]);
  assert.deepEqual(shiftedPlace(AT, by("ic", 40, 2)), AT);
  // All its rows are gone: as large as it was made.
  const bare = shiftedPlace(AT, by("dr", 5, 20));
  assert.equal(bare.to, undefined);
  assert.deepEqual(bare.size, [400, 250]);
});

test("scales and their numbers", () => {
  const ticks = (low: number, high: number, zero: boolean, axis = {}) => scaleOf(low, high, axis, 5, zero).ticks;
  assert.deepEqual(ticks(12, 190, true), [0, 50, 100, 150, 200]);
  assert.deepEqual(ticks(-20, 95, true), [-25, 0, 25, 50, 75, 100]);
  assert.deepEqual(ticks(0.1, 0.32, true), [0, 0.1, 0.2, 0.3, 0.4]);
  // Lines show what changes, columns stand on 0.
  assert.ok(ticks(1000, 1010, false)[0] >= 990);
  assert.equal(ticks(1000, 1010, true)[0], 0);
  assert.deepEqual(ticks(5, 5, false), ticks(0, 5, false));
  assert.deepEqual(ticks(0, 90, true, { max: 60, major: 20 }), [0, 20, 40, 60]);
  assert.ok(ticks(0, 90, true, { major: 0.0001 }).length < 20);
  for (const [value, format, language, text] of [
    [1234.5, "General", "de", "1234,5"],
    [1234.5, '#,##0.00 "€"', "de", "1.234,50 €"],
    [-1234.5, "#,##0;[Red](#,##0)", "en", "(1,235)"],
    [0.256, "0%", "en", "26%"],
    [1500000, "0.0,,\\M", "en", "1.5M"],
    [46023, "dd.mm.yyyy", "de", "01.01.2026"],
    [46023.5625, "h:mm AM/PM", "en", "1:30 PM"],
    [46023, "mmm yy", "de", "Jan 26"],
    [1234, "[$€-407] #,##0", "de", "€ 1.234"],
  ] as const)
    assert.equal(writeNumber(value, format, language), text, format);
});

test("every kind is drawn, with gaps, errors, much and nothing", () => {
  const s = new Net().join("a");
  const parts = (kind: Kind, change: Partial<Spec> = {}, look: Partial<Look> = {}, data?: ChartData) => {
    const chart: Chart = { id: "c", at: AT, spec: { ...SPEC, kind, ...change } };
    const html = written(drawChart(chart.spec, data ?? dataOf(s, chart), { ...LOOK, ...look }));
    assert.doesNotMatch(html, /NaN|Infinity|undefined/, `${kind} ${JSON.stringify(look)}`);
    return html;
  };
  for (const kind of ["column", "bar", "line", "area", "pie", "doughnut", "scatter"] as const)
    for (const group of [undefined, "stacked", "percent"] as const)
      for (const look of [{}, { width: 90, height: 70 }, { width: 5, height: 5 }, { hints: true, language: "de" }]) {
        const html = parts(kind, { group, labels: { value: true, category: true } }, look);
        if (!look.width) assert.match(html, /Sales &amp; more/);
        parts(kind, { group, series: [] }, look);
        const empty = { numbers: [null, NaN], texts: ["", "#N/A"], format: "" };
        parts(kind, { group, legend: "r" }, look, { series: [{ name: "", val: empty, cat: null }, { name: "b", val: empty, cat: null }], title: "", x: "", y: "" });
        const many = { numbers: Array.from({ length: 5000 }, (_, i) => Math.sin(i / 50) * 1e6), texts: Array.from({ length: 5000 }, (_, i) => `n${i}`), format: "#,##0" };
        const html2 = parts(kind, { group, series: SPEC.series.slice(0, 1) }, look, { series: [{ name: "long", val: many, cat: many }], title: "", x: "", y: "" });
        if (!isRoundKind(kind)) assert.ok(html2.length < 400_000, `${kind}: ${html2.length}`);
      }
  // The names of the legend and the axis, and a color as the file has it.
  const html = parts("column");
  for (const text of ["North", "South", "Jan", "Mar", "Euro", "#257DE0", "#F47230"]) assert.ok(html.includes(text), text);
  // A gap in a line ends it; the rest goes on, or not.
  const lines = (blanks?: Spec["blanks"]) => (parts("line", { blanks, series: [{ val: { values: [1, 2, null, 4, 5] } }], legend: undefined }).match(/<path d="M[^"]*" fill="none" stroke="#/g) ?? []).length;
  assert.equal(lines(), 2);
  assert.equal(lines("span"), 1);
  assert.equal(lines("zero"), 1);
});
const isRoundKind = (kind: Kind) => kind === "pie" || kind === "doughnut";

test("the values are those of the cells, exact and as shown", () => {
  const s = new Net().join("a", "de");
  s.change([add("c1")]);
  const [north, south] = dataOf(s, charts(s)[0]).series;
  assert.equal(north.name, "North");
  assert.deepEqual(north.val.numbers.slice(0, 2), [120, 135.5]);
  assert.ok(Math.abs(north.val.numbers[2]! - 120 / 7) < 1e-12);
  assert.equal(north.val.texts[2], "17,1");
  assert.deepEqual(south.val.numbers, [80, null, -20]);
  assert.deepEqual(north.cat?.texts, ["Jan", "Feb", "Mar"]);
  // Hidden rows are left out, as in other programs.
  s.change([{ k: "hide", s: "s1", by: "rows", from: 3, to: 3, on: true }]);
  assert.deepEqual(dataOf(s, charts(s)[0]).series[1].val.numbers, [80, -20]);
});

test("everybody has the same charts; what is chosen follows its cells; undo is each one's own", () => {
  const net = new Net(),
    a = net.join("a"),
    b = net.join("b");
  a.change([add("c1")]);
  net.all();
  assert.equal(charts(b).length, 1);
  // At the same time: moved by one, renamed by the other, a row above all.
  a.change([{ k: "chart", s: "s1", id: "c1", at: { ...AT, from: [7, 3, 0, 0] } }]);
  b.change([{ k: "chart", s: "s1", id: "c1", spec: { ...SPEC, title: { text: "New" } } }]);
  b.change([shift("ir", 1), { k: "name", s: "s1", from: "Sales 1", to: "Turnover" }]);
  net.all();
  assert.deepEqual(charts(a), charts(b));
  const [now] = charts(a);
  assert.equal(now.spec.title?.text, "New");
  assert.deepEqual(now.at.from.slice(0, 2), [8, 3]);
  assert.deepEqual(formulas(now), ["Turnover!$B$3:$B$5", "Turnover!$C$3:$C$5"]);
  // Taking back the place leaves the other one's title.
  a.undo();
  net.all();
  assert.deepEqual(charts(b)[0].at.from, [7, 2, 5, 10]);
  assert.equal(charts(b)[0].spec.title?.text, "New");
  b.change([{ k: "chart", s: "s1", id: "c1", gone: true }]);
  net.all();
  assert.equal(charts(a).length, 0);
  b.undo();
  net.all();
  assert.deepEqual(charts(a), charts(b));
  assert.equal(charts(a)[0].spec.title?.text, "New");
  // A copied sheet takes its chart along, showing its own cells.
  a.change([{ k: "copy", s: "s2", of: "s1" }]);
  net.all();
  assert.deepEqual(formulas(charts(b, "s2")[0]), ["'Turnover (1)'!$B$3:$B$5", "'Turnover (1)'!$C$3:$C$5"]);
  assert.deepEqual(formulas(charts(b)[0]), ["Turnover!$B$3:$B$5", "Turnover!$C$3:$C$5"]);
  // Cells that go take their values out of the chart; undo brings them back.
  a.change([shift("dc", 2)]);
  net.all();
  assert.match(formulas(charts(b)[0])[0]!, /#REF!/);
  a.undo();
  net.all();
  assert.deepEqual(formulas(charts(b)[0]), ["Turnover!$B$3:$B$5", "Turnover!$C$3:$C$5"]);
});

test("a new chart from the selection, and back to its range", () => {
  const s = new Net().join("a"),
    view = viewOf(s);
  view.go("s1", [2, 2, 2, 2]);
  const found = guess(view)!;
  // The notes beside the numbers are none.
  assert.deepEqual(found, { block: { s: "s1", a: [1, 1, 4, 3], heading: true, names: true, by: "columns" }, kind: "column" });
  const made = newChart(view, found);
  assert.deepEqual(blockOf(view, made.spec), found.block);
  assert.deepEqual(formulas(made), ["'Sales 1'!$B$2:$B$4", "'Sales 1'!$C$2:$C$4"]);
  assert.equal(made.spec.legend, "b");
  // Rows as series, no heading, one column only.
  for (const block of [
    { ...found.block, by: "rows" as const },
    { ...found.block, a: [2, 2, 4, 3] as [number, number, number, number], heading: false, names: false },
    { ...found.block, a: [1, 2, 4, 2] as [number, number, number, number], names: false },
    { ...found.block, heading: false, a: [2, 1, 4, 3] as [number, number, number, number], by: "rows" as const },
  ])
    assert.deepEqual(blockOf(view, { kind: "line", series: seriesOf(view, block, "line") }), block);
  // Series from here and there are no block.
  assert.equal(blockOf(view, { kind: "line", series: [SPEC.series[0], { val: { f: "'Sales 1'!$D$1:$D$3" } }] }), null);
  view.go("s1", [2, 4, 4, 4]);
  assert.equal(guess(view), null);
  const stacked = asKind(SPEC, "bar", "stacked");
  assert.deepEqual([stacked.kind, stacked.group, stacked.overlap], ["bar", "stacked", 100]);
  const plain = asKind(stacked, "column", "");
  assert.deepEqual([plain.group, plain.overlap, plain.series.length], [undefined, undefined, 2]);
});

test("a new chart in a file: complete, and read as it was made", async () => {
  const s = new Net().join("a");
  for (const kind of ["column", "bar", "line", "area", "pie", "doughnut", "scatter"] as const) {
    const spec = asKind(SPEC, kind, "");
    s.change([{ k: "chart", s: "s1", id: kind, at: AT, spec: kind === "pie" ? { ...spec, series: spec.series.slice(0, 1) } : spec }]);
  }
  const work: Workbook = { ...(await openFile(await blank(0))), bytes: s.live.model.toBytes(), info: { ...s.live.info, order: { past: [], behind: {} } } as Workbook["info"] };
  const file = await writeFile(work),
    parts = await partsOf(file);
  sound(parts);
  assert.equal(chartParts(parts).length, 7);
  assert.match(read(parts, chartParts(parts)[0]), /<c:v>17\.142857142857\d*<\/c:v>/);
  const again = await reopened(file),
    list = again.info.charts![again.info.ids[0]];
  assert.deepEqual(again.unseen, []);
  assert.deepEqual(list.map((chart) => chart.spec.kind), ["column", "bar", "line", "area", "pie", "doughnut", "scatter"]);
  for (const chart of list) {
    assert.deepEqual(chart.at.from, AT.from);
    assert.deepEqual(chart.at.to, AT.to);
    assert.deepEqual([chart.spec.title?.text, chart.spec.legend], ["Sales & more", "b"]);
  }
  assert.deepEqual(list[0].spec.series, SPEC.series);
  // Nothing changed since: the same parts, byte for byte.
  const same = await partsOf(await writeFile(again));
  for (const name of parts.keys()) if (/^xl\/(charts|drawings)\//.test(name)) assert.equal(read(same, name), read(parts, name), name);
});

test("a file's own charts stay as they are, except for what is changed", async () => {
  const xmls = [FOREIGN(BARS), CUBES],
    bytes = await fileWith(xmls),
    work = await openFile(bytes);
  assert.deepEqual(work.unseen, ["pictures"]);
  const [bars, cubes] = work.info.charts![work.info.ids[0]];
  assert.deepEqual([bars.spec.kind, bars.spec.y?.max, bars.spec.y?.format, bars.spec.gap, bars.spec.series[0].color], ["column", 200, "0.00", 219, "#AA3300"]);
  assert.deepEqual([cubes.spec.kind, cubes.spec.what, cubes.spec.title?.text], ["other", "3d", "From & file"]);
  const before = await unzip(bytes),
    drawing = "xl/drawings/drawing5.xml";
  const same = await partsOf(await writeFile(work));
  sound(same);
  for (const name of ["xl/charts/chart1.xml", "xl/charts/chart2.xml", drawing]) assert.equal(read(same, name), read(before, name), name);

  const s = new Session(engine, work.bytes, work.info, "en", 0, "a", () => {}),
    of = s.live.info.ids[0];
  s.change([
    { k: "chart", s: of, id: bars.id, spec: { ...bars.spec, title: { text: "Mine" }, series: [{ ...bars.spec.series[0], color: "#00AA00" }] } },
    { k: "chart", s: of, id: cubes.id, at: { ...cubes.at, from: [40, 1, 0, 0], to: [50, 4, 0, 0] } },
    { k: "in", s: of, r: 2, c: 2, t: "999", l: "en" },
    add("new"),
    { k: "copy", s: "s9", of },
  ].map((op) => ("s" in op && op.s === "s1" ? { ...op, s: of } : op)) as Op[]);
  const next = { ...work, bytes: s.live.model.toBytes(), info: { ...work.info, ...s.live.info } as Workbook["info"] },
    out = await partsOf(await writeFile(next));
  sound(out);
  const one = read(out, "xl/charts/chart1.xml");
  // The look of the title, the trend line, the glow and the unknown part.
  for (const kept of ["<a:t>Mine</a:t>", 'sz="1800" i="1"', "<c:trendline>", '<a:glow rad="5"/>', '<x:own xmlns:x="urn:x"/>', '<a:ln w="77"/>', '<a:srgbClr val="00AA00">', "<c:v>999</c:v>"]) assert.ok(one.includes(kept), kept);
  assert.equal(read(out, "xl/charts/chart2.xml"), CUBES);
  const drawn = read(out, drawing);
  assert.ok(drawn.includes(SHAPE));
  assert.match(drawn, /<xdr:twoCellAnchor editAs="oneCell"><xdr:from><xdr:col>0<\/xdr:col><xdr:colOff>0<\/xdr:colOff><xdr:row>39<\/xdr:row>/);
  assert.equal(chartParts(out).length, 6);
  const again = await reopened(await writeFile(next)),
    [first, second] = again.info.ids.map((id) => again.info.charts![id]);
  assert.deepEqual(first.map((chart) => chart.spec.what ?? chart.spec.kind), ["column", "3d", "column"]);
  assert.deepEqual(second.map((chart) => chart.spec.what ?? chart.spec.kind), ["column", "3d", "column"]);
  assert.equal(second[0].spec.series[0].val.f, "'Sales 1 (1)'!$B$2:$B$4");

  // Without the charts the shape is still there; without that, no drawing.
  s.change(s.live.info.charts![of].map((chart) => ({ k: "chart", s: of, id: chart.id, gone: true }) as Op));
  s.change([{ k: "drop", s: "s9" }]);
  const less = await partsOf(await writeFile({ ...work, bytes: s.live.model.toBytes(), info: { ...work.info, ...s.live.info } as Workbook["info"] }));
  sound(less);
  assert.deepEqual(chartParts(less), []);
  assert.ok(read(less, drawing).includes(SHAPE));
  assert.doesNotMatch(read(less, "[Content_Types].xml"), /charts/);
  // Someone with an older Flowplan does not know them: they stay.
  const { drawn: _, charts: __, ...old } = work.info;
  void _;
  void __;
  assert.deepEqual(chartParts(await partsOf(await writeFile({ ...work, info: old as Workbook["info"] }))), ["xl/charts/chart1.xml", "xl/charts/chart2.xml"]);
});

test("a line chart of LibreOffice is a line chart: its high-low lines are not drawn", () => {
  const lines = (look: string) => FOREIGN(BARS.replaceAll("barChart", "lineChart").replace('<c:gapWidth val="219"/>', `<c:hiLowLines>${look}</c:hiLowLines><c:marker val="0"/>`));
  assert.equal(readChart(lines('<c:spPr><a:ln w="0"><a:noFill/></a:ln></c:spPr>'), THEME).kind, "line");
  // Those of Excel are to be seen.
  assert.equal(readChart(lines(""), THEME).what, "stock");
});

test("kinds that are not drawn are named", () => {
  const what = (xml: string) => readChart(xml, THEME).what;
  assert.equal(what(CUBES), "3d");
  for (const [tag, name] of [["radarChart", "radar"], ["stockChart", "stock"], ["bubbleChart", "bubble"], ["surfaceChart", "surface"], ["ofPieChart", "ofPie"], ["fooChart", "unknown"]]) assert.equal(what(FOREIGN(BARS.replaceAll("barChart", tag))), name, tag);
  assert.equal(what(FOREIGN(BARS + BARS.replaceAll("barChart", "lineChart"))), "combo");
  assert.equal(what(FOREIGN(BARS).replace('<c:max val="200"/>', '<c:logBase val="10"/>')), "log");
  assert.equal(what('<cx:chartSpace xmlns:cx="http://schemas.microsoft.com/office/drawing/2014/chartex"><cx:chart><cx:plotArea/></cx:chart></cx:chartSpace>'), "newer");
});

test("a file's chart as another kind keeps its axes and stays readable", () => {
  const xml = FOREIGN(BARS),
    old = readChart(xml, THEME),
    data: ChartData = { title: "From & file", x: "", y: "", series: [{ name: "North", cat: null, val: { numbers: [120, 135.5, 120 / 7], texts: ["120", "135.5", "17.1"], format: "" } }] };
  assert.equal(patchChart(xml, old, old, data), xml);
  for (const kind of ["bar", "line", "area", "pie", "scatter"] as const) {
    const now = asKind(old, kind, ""),
      next = patchChart(xml, old, now, data),
      back = readChart(next, THEME);
    assert.equal(back.kind, kind);
    assert.deepEqual(back.series.map((one) => one.val.f), old.series.map((one) => one.val.f));
    assert.match(next, /<x:own/);
    if (kind === "line") assert.match(next, /<a:ln w="77"\/>/);
    // From there on nothing more changes.
    assert.equal(patchChart(next, back, back, data), next);
  }
  const fresh = readChart(chartXml(SPEC, { ...data, series: [data.series[0], data.series[0]] }), THEME);
  assert.deepEqual(fresh.series, SPEC.series);
});
