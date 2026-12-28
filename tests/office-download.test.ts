import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import init, { Model } from "@ironcalc/wasm";
import { read, utils, write } from "xlsx";
import { sheetCsv } from "@/modules/office/ui/sheet/csv";
import { bookOds, odfFormat } from "@/modules/office/ui/sheet/ods";
import { openFile, writeFile, type Workbook } from "@/modules/office/ui/sheet/file";
import { read as part, unzip } from "@/modules/office/ui/sheet/package";
import { Session } from "@/modules/office/ui/sheet/session";
import { SheetView } from "@/modules/office/ui/sheet/view";
import { docHtml, docMarkdown, docText, type DocSource } from "@/modules/office/office-doc-text";

type Json = DocSource["doc"];
const run = (text: string, ...marks: (string | Record<string, unknown>)[]): Json => ({ type: "run", content: [{ type: "text", text, marks: marks.map((m) => (typeof m === "string" ? { type: m } : m)) }] }) as Json;
const p = (content: Json[], attrs: Record<string, unknown> = {}): Json => ({ type: "paragraph", attrs, content });
const styled = (styleId: string) => ({ paragraphProperties: { styleId } });
const item = (sign: string, path: number[], ilvl: number, numberingType = "bullet") => ({ paragraphProperties: { numberingProperties: { ilvl, numId: 1 } }, listRendering: { markerText: sign, path, numberingType } });
const cell = (text: string, attrs: Record<string, unknown> = {}): Json => ({ type: "tableCell", attrs: { colspan: 1, rowspan: 1, ...attrs }, content: [p([run(text)])] });
const source = (...content: Json[]): DocSource => ({
  doc: { type: "doc", content },
  style: (id) => ({ Titel: { name: "Title" }, berschrift2: { name: "heading 2", outline: 1 }, Zitat: { name: "Quote" } })[id],
  picture: (src) => (src === "word/media/a.png" ? "data:image/png;base64,AAAA" : undefined),
  footnotes: { "7": [p([run(" Quelle "), run("hier", "bold")])] },
  endnotes: {},
});

test("a text document as Markdown keeps what Markdown knows", () => {
  const out = docMarkdown(
    source(
      p([run("Bericht", "bold")], styled("Titel")),
      p([run("Zahlen")], styled("berschrift2")),
      p([run("Wie "), run("fett ", "bold"), run("a"), run("(b)", "bold"), run("c und "), run("bei", "italic"), run("des* a_b")]),
      p([run("Neu", { type: "trackInsert" }), run("Alt", { type: "trackDelete" }), run(" seit "), run("hier", { type: "link", attrs: { href: "https://example.org/a(1)" } })]),
      p([run("Skript", { type: "link", attrs: { href: "javascript:alert(1)" } })]),
      p([run("Eins")], item("•", [1], 0)),
      p([run("Eins a")], item("o", [1, 1], 1)),
      p([run("Drittens")], item("3.", [3], 0, "decimal")),
      p([run("1. kein Punkt"), { type: "run", content: [{ type: "footnoteReference", attrs: { id: "7" } }] }]),
      p([{ type: "run", content: [{ type: "image", attrs: { src: "word/media/a.png", alt: "Bild" } }] }]),
      { type: "table", content: [{ type: "tableRow", content: [cell("A"), cell("B|C")] }, { type: "tableRow", content: [cell("breit", { colspan: 2 })] }] },
      p([run("Weg", { type: "trackDelete" })]),
    ),
  );
  assert.equal(
    out,
    `# Bericht

## Zahlen

Wie **fett** a<strong>(b)</strong>c und *bei*des\\* a_b

Neu seit [hier](<https://example.org/a(1)>)

Skript

- Eins
  - Eins a
3. Drittens

1\\. kein Punkt[^1]

![Bild][image1]

| A | B\\|C |
| --- | --- |
| breit |  |

[^1]: Quelle **hier**

[image1]: <data:image/png;base64,AAAA>
`,
  );
});

test("a text document as a web page nests lists, merges cells and lets nothing through", () => {
  const out = docHtml(
    source(
      p([run("Eins")], item("•", [1], 0)),
      p([run("Eins a")], item("a)", [1, 1], 1, "lowerLetter")),
      p([run("Zwei")], item("•", [2], 0)),
      p([run('<script>"&', "bold"), run("rot", { type: "textStyle", attrs: { color: '#ff0000;}"><x', fontFamily: 'A"><x' } }), run("böse", { type: "link", attrs: { href: 'https://x.org/"><script>' } })]),
      { type: "table", content: [{ type: "tableRow", content: [cell("breit", { colspan: 2, background: { color: "ffee00" } })] }] },
    ),
    "A < B",
  );
  assert.ok(out.includes('<ul>\n<li>Eins<ol type="a">\n<li value="1">Eins a</li></ol></li>\n<li>Zwei</li></ul>'), out);
  assert.ok(out.includes("<title>A &lt; B</title>"));
  assert.ok(out.includes("<strong>&lt;script&gt;&quot;&amp;</strong>"));
  assert.ok(!/<script|<x/.test(out));
  assert.ok(out.includes('<td colspan="2" style="background: #ffee00"><p>breit</p></td>'));
});

test("a text document as plain text", () => {
  assert.equal(
    docText(source(p([run("Titel")], styled("Titel")), p([run("Eins")], item("•", [1], 0)), p([run("b")], item("b)", [1, 2], 1, "lowerLetter")), { type: "table", content: [{ type: "tableRow", content: [cell("A"), cell("B")] }] }, p([run("Ende"), { type: "run", content: [{ type: "footnoteReference", attrs: { id: "7" } }] }]))),
    "Titel\n\n• Eins\n  b) b\n\nA\tB\n\nEnde[1]\n\n[1] Quelle hier\n",
  );
});

// ---- Tables ----

await init({ module_or_path: readFileSync("node_modules/@ironcalc/wasm/wasm_bg.wasm") });
const engine = { fromBytes: (bytes: Uint8Array, language: string) => Model.fromBytes(bytes, language) };
async function table(language: string) {
  const model = new Model("x", "en", "UTC", "en");
  const cells: Record<string, string> = { "1:1": "Posten; Art", "1:2": "Preis", "2:1": "'=1+1", "2:2": "1234.5", "3:1": "'+49 30", "3:2": "=B2/3", "4:1": "-", "4:2": "-0.195", "5:1": "=1/0", "5:2": "46000" };
  for (const [at, text] of Object.entries(cells)) model.setUserInput(0, ...(at.split(":").map(Number) as [number, number]), text);
  const style = (r: number, path: string, value: string) => model.updateRangeStyle({ sheet: 0, row: r, column: 2, width: 1, height: 1 }, path, value);
  style(2, "num_fmt", '#,##0.00 "€"');
  style(3, "num_fmt", "0.0");
  style(4, "num_fmt", "0.0%");
  style(5, "num_fmt", "dd.mm.yyyy");
  style(2, "fill.color", "#FFEE00");
  model.newSheet();
  model.setUserInput(1, 1, 1, "geheim");
  model.hideSheet(1);
  model.setSelectedSheet(0);
  const info = { ids: ["s1", "s2"], dims: { s1: [5, 2], s2: [1, 1] } as Record<string, [number, number]>, trace: [], order: { past: [], behind: {} } };
  const session = new Session(engine, model.toBytes(), info, language, 0, "a", () => {});
  return new SheetView(session, language, (error) => assert.fail(String(error)));
}

test("CSV is what a spreadsheet of the language reads, and runs nothing", async () => {
  assert.equal(sheetCsv(await table("de")), "\ufeff\"Posten; Art\";Preis\r\n'=1+1;1234,5\r\n'+49 30;411,5\r\n'-;-19,5%\r\n#DIV/0!;09.12.2025\r\n");
  assert.equal(sheetCsv(await table("en")).split("\r\n")[1], "'=1+1,1234.5");
});

test("OpenDocument keeps values, formulas, looks and what is hidden", async () => {
  const view = await table("de"),
    base = await openFile(new Uint8Array(write({ SheetNames: ["Sheet1"], Sheets: { Sheet1: utils.aoa_to_sheet([["x"]]) } }, { type: "array" }) as ArrayBuffer));
  const made = await bookOds(view, () => writeFile({ ...base, ...view.session.capture() } as Workbook));
  assert.ok("file" in made);
  const bytes = new Uint8Array(await made.file.arrayBuffer()),
    book = read(bytes);
  assert.deepEqual(book.SheetNames, ["Sheet1", "Sheet2"]);
  assert.equal(book.Sheets.Sheet1.B2.v, 1234.5);
  assert.equal(book.Sheets.Sheet1.B3.f, "B2/3");
  assert.equal(utils.sheet_to_json<string[]>(book.Sheets.Sheet1, { header: 1 })[1][0], "=1+1");
  const xml = part(await unzip(bytes), "content.xml")!;
  assert.match(xml, /fo:background-color="#FFEE00"/i);
  assert.equal(xml.match(/table:style-name="hiddenSheet"/g)?.length, 1);
  assert.match(xml, /office:value="46000"/);
});

test("number formats as OpenDocument says them", () => {
  assert.equal(odfFormat("General", "f"), "");
  assert.equal(odfFormat("dd.mm.yyyy", "f"), '<number:date-style style:name="f"><number:day number:style="long"/><number:text>.</number:text><number:month number:style="long"/><number:text>.</number:text><number:year number:style="long"/></number:date-style>');
  assert.equal(odfFormat("[h]:mm", "f"), '<number:time-style style:name="f" number:truncate-on-overflow="false"><number:hours/><number:text>:</number:text><number:minutes number:style="long"/></number:time-style>');
  const euro = '<number:number number:decimal-places="2" number:min-decimal-places="2" number:min-integer-digits="1" number:grouping="true"/><number:text> €</number:text>';
  assert.equal(
    odfFormat('#,##0.00 "€";[Red]-#,##0.00 [$€-407]', "f"),
    `<number:number-style style:name="fP0" style:volatile="true">${euro}</number:number-style><number:number-style style:name="f"><style:text-properties fo:color="#ff0000"/><number:text>-</number:text>${euro}<style:map style:condition="value()&gt;=0" style:apply-style-name="fP0"/></number:number-style>`,
  );
});
