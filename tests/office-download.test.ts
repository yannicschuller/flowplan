import test from "node:test";
import assert from "node:assert/strict";
import { docHtml, docMarkdown, docText, type DocSource } from "@/lib/office-doc-text";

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
