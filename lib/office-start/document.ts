// The text documents: a letter, minutes and a quote.
import { type Parts, relations, types, xmlText } from "../office-blank";
import type { Words } from "./words";

const W = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"`;
const INK = "1F2933",
  ACCENT = "1D4E6B",
  QUIET = "5B6770",
  LINE = "CBD5DB";
// Bold and sizes stand twice: Word takes the second one for Devanagari.
const BOLD = "<w:b/><w:bCs/>";
const letterSize = (size: number) => `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>`;
// A4 with margins of 2.5 cm: the width of the text in twentieths of a point.
const WIDTH = 9072;

type Para = { style?: string; b?: boolean; quiet?: boolean; al?: "right"; after?: number; before?: number; keep?: boolean; list?: "dot" | "number" };
const run = (text: string, { b, quiet }: Para) => `<w:r>${b || quiet ? `<w:rPr>${b ? BOLD : ""}${quiet ? `<w:color w:val="${QUIET}"/>` : ""}</w:rPr>` : ""}<w:t xml:space="preserve">${xmlText(text)}</w:t></w:r>`;
// "Label: |text": what stands before the bar is bold.
const p = (text = "", look: Para = {}) => {
  const { style, al, after, before, keep, list } = look;
  const spacing = after === undefined && before === undefined ? "" : `<w:spacing${before === undefined ? "" : ` w:before="${before}"`}${after === undefined ? "" : ` w:after="${after}"`}/>`;
  const props = `${style || list ? `<w:pStyle w:val="${style ?? "ListParagraph"}"/>` : ""}${keep ? "<w:keepNext/>" : ""}${list ? `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${list === "dot" ? 1 : 2}"/></w:numPr>` : ""}${spacing}${al ? `<w:jc w:val="${al}"/>` : ""}`;
  const [first, rest] = text.includes("|") ? text.split("|") : [null, text];
  return `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ""}${first === null ? "" : run(first, { b: true })}${rest ? run(rest, look) : ""}</w:p>`;
};
const edge = (side: string, size: number, colour: string) => `<w:${side} w:val="${size ? "single" : "nil"}" w:sz="${size}" w:space="0" w:color="${colour}"/>`;
type Table = { widths: number[]; rows: string[][]; head?: boolean; right?: number[]; label?: boolean; bare?: boolean; foot?: number };
// Thin lines between the rows, a stronger one below the head.
function table({ widths, rows, head = true, right = [], label, bare, foot = 0 }: Table) {
  const sum = widths.reduce((a, b) => a + b, 0),
    grid = widths.map((w) => Math.round((w / sum) * WIDTH));
  const cell = (text: string, r: number, c: number) => {
    const top = head && r === 0,
      last = r >= rows.length - foot;
    const borders = bare ? "" : `<w:tcBorders>${edge("bottom", top ? 12 : 4, top ? ACCENT : LINE)}</w:tcBorders>`;
    return `<w:tc><w:tcPr><w:tcW w:w="${grid[c]}" w:type="dxa"/>${borders}</w:tcPr>${text
      .split("\n")
      .map((line) => p(line, { b: top || last || (label && c === 0), after: 0, al: right.includes(c) ? "right" : undefined }))
      .join("")}</w:tc>`;
  };
  return `<w:tbl><w:tblPr><w:tblW w:w="${WIDTH}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="${bare ? 20 : 80}" w:type="dxa"/><w:left w:w="0" w:type="dxa"/><w:bottom w:w="${bare ? 20 : 80}" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${grid.map((w) => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>${rows
    .map((row, r) => `<w:tr><w:trPr><w:cantSplit/>${head && r === 0 ? "<w:tblHeader/>" : ""}</w:trPr>${row.map((text, c) => cell(text, r, c)).join("")}</w:tr>`)
    .join("")}</w:tbl>`;
}

const style = (id: string, name: string, paragraph: string, letters: string) => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr>${paragraph}</w:pPr><w:rPr>${letters}</w:rPr></w:style>`;
const heading = (level: number, size: number) => style(`Heading${level}`, `heading ${level}`, `<w:keepNext/><w:spacing w:before="${level === 1 ? 360 : 240}" w:after="100"/><w:outlineLvl w:val="${level - 1}"/>`, `${BOLD}<w:color w:val="${ACCENT}"/>${letterSize(size)}`);
const list = (id: number, format: string, text: string) => `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="hybridMultilevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="397" w:hanging="397"/></w:pPr></w:lvl></w:abstractNum>`;
const document = ({ form: { lang, asian, complex } }: Words, body: string[]): Parts => [
  ["[Content_Types].xml", types([["/word/document.xml", "wordprocessingml.document.main"], ["/word/styles.xml", "wordprocessingml.styles"], ["/word/numbering.xml", "wordprocessingml.numbering"]])],
  ["_rels/.rels", relations([["rId1", "officeDocument", "word/document.xml"]])],
  ["word/_rels/document.xml.rels", relations([["rId1", "styles", "styles.xml"], ["rId2", "numbering", "numbering.xml"]])],
  ["word/document.xml", `<w:document ${W}><w:body>${body.join("")}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1247" w:right="1417" w:bottom="1134" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`],
  ["word/numbering.xml", `<w:numbering ${W}>${list(0, "bullet", "•")}${list(1, "decimal", "%1.")}<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>`],
  [
    "word/styles.xml",
    `<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="${asian ?? "Calibri"}" w:cs="${complex ?? "Calibri"}"/><w:color w:val="${INK}"/>${letterSize(22)}<w:lang w:val="${lang}"${asian ? ` w:eastAsia="${lang}"` : ""}${complex ? ` w:bidi="${lang}"` : ""}/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="271" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${style("Title", "Title", '<w:spacing w:after="60" w:line="240" w:lineRule="auto"/>', `${BOLD}<w:color w:val="${ACCENT}"/>${letterSize(48)}`)}${heading(1, 28)}${heading(2, 24)}${heading(3, 22)}${style("ListParagraph", "List Paragraph", '<w:spacing w:after="60"/>', "")}</w:styles>`,
  ],
];

export const letter = (word: Words): Parts =>
  document(word, [
    p(word("[Dein Name]", "[Your name]"), { b: true, al: "right", after: 0 }),
    p(word("[Straße und Hausnummer]", "[Street address]"), { al: "right", after: 0 }),
    p(word("[PLZ Ort]", "[Town, postcode]"), { al: "right", after: 0 }),
    p(word("[E-Mail oder Telefon]", "[Email or phone]"), { al: "right", after: 760 }),
    p(word("[Name der Empfängerin oder des Empfängers]", "[Recipient's name]"), { after: 0 }),
    p(word("[Straße und Hausnummer]", "[Street address]"), { after: 0 }),
    p(word("[PLZ Ort]", "[Town, postcode]"), { after: 760 }),
    p(word("[Ort, Datum]", "[Place, date]"), { al: "right", after: 480 }),
    p(word("[Betreff: worum es geht]", "[Subject: what this is about]"), { b: true, after: 280 }),
    p(word("Guten Tag [Name],", "Dear [Name],")),
    p(word("[Beginne mit dem, was die Empfängerin oder der Empfänger wissen oder tun soll. Ein bis zwei Sätze genügen.]", "[Start with what the reader should know or do. One or two sentences are enough.]")),
    p(word("[Erkläre die Einzelheiten: Hintergrund, Zahlen, Termine.]", "[Explain the details: background, figures, dates.]")),
    p(word("[Sag zum Schluss, wie es weitergeht und bis wann du eine Antwort brauchst.]", "[Close with the next step and when you need an answer.]"), { after: 280 }),
    p(word("Freundliche Grüße", "Kind regards"), { after: 900 }),
    p(word("[Dein Name]", "[Your name]")),
  ]);

export const minutes = (word: Words): Parts =>
  document(word, [
    p(word("Protokoll", "Meeting minutes"), { style: "Title" }),
    p(word("[Name der Besprechung]", "[Name of the meeting]"), { after: 240 }),
    table({
      widths: [24, 76],
      head: false,
      label: true,
      rows: [
        [word("Datum und Zeit", "Date and time"), word("[Datum, Beginn bis Ende]", "[Date, start to end]")],
        [word("Ort", "Place"), word("[Raum oder Link]", "[Room or link]")],
        [word("Dabei", "Present"), word("[Namen]", "[Names]")],
        [word("Entschuldigt", "Absent"), word("[Namen]", "[Names]")],
        [word("Protokoll", "Minutes by"), word("[Name]", "[Name]")],
      ],
    }),
    p(word("Themen", "Topics"), { style: "Heading1", before: 480 }),
    ...[1, 2].flatMap((n) => [p(word("[Thema {0}]", "[Topic {0}]", n), { style: "Heading2" }), p(word("[Was besprochen wurde, in zwei bis drei Sätzen.]", "[What was discussed, in two or three sentences.]")), p(word("Beschluss: |[Was entschieden wurde]", "Decision: |[What was decided]"))]),
    p(word("Aufgaben", "Action items"), { style: "Heading1" }),
    table({ widths: [52, 24, 24], rows: [[word("Aufgabe", "Task"), word("Wer", "Who"), word("Bis wann", "Due")], ...[1, 2, 3].map(() => [word("[Aufgabe]", "[Task]"), word("[Name]", "[Name]"), word("[Datum]", "[Date]")])] }),
    p(word("Nächster Termin", "Next meeting"), { style: "Heading1" }),
    p(word("[Datum, Zeit und Ort]", "[Date, time and place]")),
  ]);

export const quote = (word: Words): Parts =>
  document(word, [
    p(word("[Dein Unternehmen]", "[Your company]"), { b: true, after: 0 }),
    p(word("[Anschrift, E-Mail, Telefon]", "[Address, email, phone]"), { after: 480 }),
    p(word("Angebot", "Quote"), { style: "Title" }),
    p(word("[Wofür das Angebot ist]", "[What the quote is for]"), { after: 240 }),
    table({
      widths: [50, 50],
      head: false,
      bare: true,
      rows: [
        [word("Für: |[Name und Anschrift]", "For: |[Name and address]"), word("Nummer: |[Nummer]", "Number: |[Number]")],
        ["", word("Datum: |[Datum]", "Date: |[Date]")],
        ["", word("Gültig bis: |[Datum]", "Valid until: |[Date]")],
      ],
    }),
    p("", { after: 60 }),
    p(word("Guten Tag [Name],", "Dear [Name],")),
    p(word("vielen Dank für die Anfrage. [Fass in ein bis zwei Sätzen zusammen, was du verstanden hast und was du anbietest.]", "Thank you for your request. [Sum up in one or two sentences what you understood and what you offer.]")),
    p(word("Leistungen", "Services"), { style: "Heading1" }),
    table({
      widths: [44, 14, 21, 21],
      right: [1, 2, 3],
      foot: 1,
      rows: [
        [word("Leistung", "Service"), word("Menge", "Quantity"), word("Einzelpreis", "Unit price"), word("Preis", "Price")],
        ...[1, 2, 3].map((n) => [word("[Leistung {0}]", "[Service {0}]", n), "1", word.form.zero, word.form.zero]),
        [word("Summe", "Total"), "", "", word.form.zero],
      ],
    }),
    p(word("[Hinweis zu Steuern und Währung, falls nötig]", "[Note on taxes and currency, if needed]"), { before: 120 }),
    p(word("Ablauf", "Next steps"), { style: "Heading1" }),
    ...[word("[Erster Schritt und Termin]", "[First step and date]"), word("[Zweiter Schritt und Termin]", "[Second step and date]"), word("[Übergabe]", "[Handover]")].map((text) => p(text, { list: "number" })),
    p(word("Nicht enthalten", "Not included"), { style: "Heading1" }),
    p(word("[Was extra abgesprochen wird]", "[What has to be agreed separately]"), { list: "dot" }),
    p(word("Fragen beantworte ich gern. Ich freue mich auf deine Rückmeldung.", "I am happy to answer any questions and look forward to hearing from you."), { before: 280 }),
    p(word("[Dein Name]", "[Your name]")),
  ]);
