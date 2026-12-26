// The presentations: a pitch and a status report. Titles and texts stand in
// the places of their layouts, colours come from the theme, so new slides
// look like the ones that are there.
import { type DeckDesign, type Parts, type Place, pptx, xmlText } from "../office-blank";
import type { Words } from "./index";

// A slide is 12192000 wide and 6858000 high; an inch has 914400.
const LEFT = 838200,
  WIDE = 10515600;
// Cards and tables start where the text of a title does.
const INNER = LEFT + 91440,
  INNER_WIDE = WIDE - 182880;
const scheme = (colour: string) => `<a:solidFill><a:schemeClr val="${colour}"/></a:solidFill>`;
type Box = [x: number, y: number, w: number, h: number];
const place = ([x, y, w, h]: Box, tag = "a:xfrm") => `<${tag}><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></${tag}>`;
// What a layout draws itself.
const block = (id: number, at: Box, fill: string, form = "rect") =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Shape ${id}"/><p:cNvSpPr/><p:nvPr userDrawn="1"/></p:nvSpPr><p:spPr>${place(at)}<a:prstGeom prst="${form}"><a:avLst/></a:prstGeom>${scheme(fill)}<a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p/></p:txBody></p:sp>`;
type Line = [text: string, size: number, ink: string, bold?: boolean];
const card = (lang: string, id: number, at: Box, fill: string, lines: Line[]) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Card ${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${place(at)}<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 5000"/></a:avLst></a:prstGeom>${scheme(fill)}<a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr lIns="228600" tIns="228600" rIns="228600" bIns="228600" anchor="t"/><a:lstStyle/>${lines
    .map(([text, size, ink, bold]) => `<a:p><a:pPr algn="l"><a:spcAft><a:spcPts val="600"/></a:spcAft></a:pPr><a:r><a:rPr lang="${lang}" sz="${size}"${bold ? ' b="1"' : ""}>${scheme(ink)}<a:latin typeface="+mn-lt"/></a:rPr><a:t>${xmlText(text)}</a:t></a:r></a:p>`)
    .join("")}</p:txBody></p:sp>`;
const cards = (lang: string, list: { fill: string; lines: Line[] }[], top: number, height: number) => {
  const gap = 304800,
    w = Math.round((INNER_WIDE - gap * (list.length - 1)) / list.length);
  return list.map(({ fill, lines }, i) => card(lang, 10 + i, [INNER + i * (w + gap), top, w, height], fill, lines)).join("");
};
// The colours stand in the cells: not every program knows the table style.
const table = (lang: string, shares: number[], rows: string[][]) => {
  const height = 560000,
    all = shares.reduce((a, b) => a + b, 0),
    cols = shares.map((s) => Math.round((s / all) * INNER_WIDE));
  return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="10" name="Table"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>${place([INNER, 1828800, INNER_WIDE, height * rows.length], "p:xfrm")}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1" bandRow="1"><a:tableStyleId>{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}</a:tableStyleId></a:tblPr><a:tblGrid>${cols.map((w) => `<a:gridCol w="${w}"/>`).join("")}</a:tblGrid>${rows
    .map((row, r) => `<a:tr h="${height}">${row.map((text) => `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="${lang}" sz="1800"${r ? "" : ' b="1"'}>${scheme(r ? "tx1" : "bg1")}<a:latin typeface="+mn-lt"/></a:rPr><a:t>${xmlText(text)}</a:t></a:r></a:p></a:txBody><a:tcPr marL="137160" marR="137160" anchor="ctr">${["L", "R", "T", "B"].map((side) => `<a:ln${side} w="0"><a:noFill/></a:ln${side}>`).join("")}${scheme(r ? (r % 2 ? "bg1" : "bg2") : "accent1")}</a:tcPr></a:tc>`).join("")}</a:tr>`)
    .join("")}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
};

const title: Place & { size: number } = { type: "title", at: [LEFT, 548640, WIDE, 960120], size: 3600, anchor: "ctr", ink: "tx2" };
const CONTENT: Box = [LEFT, 1828800, WIDE, 4206240];
const mark = block(20, [INNER, 502920, 640080, 54864], "accent2");
function design(t: Words, colours: Record<string, string>, first: { place: Place[]; back: string; ground: string }, slides: DeckDesign["slides"]): Parts {
  const half = (WIDE - 457200) / 2;
  return pptx({
    lang: t("de-DE", "en-US"),
    colours,
    title,
    body: { type: "body", idx: 1, at: CONTENT },
    sizes: [2400, 2000, 1800, 1600, 1600],
    layouts: [
      { type: "title", name: t("Titel", "Title"), places: first.place, back: first.back, ground: first.ground },
      { type: "obj", name: t("Titel und Inhalt", "Title and Content"), places: [{ type: "title" }, { idx: 1 }], back: mark },
      { type: "twoObj", name: t("Zwei Spalten", "Two Content"), places: [{ type: "title" }, { idx: 1, at: [LEFT, CONTENT[1], half, CONTENT[3]] }, { idx: 2, at: [LEFT + half + 457200, CONTENT[1], half, CONTENT[3]] }], back: mark },
      {
        type: "twoTxTwoObj",
        name: t("Vergleich", "Comparison"),
        places: [{ type: "title" }, ...[0, half + 457200].flatMap((x, i): Place[] => [{ type: "body", idx: i * 2 + 1, at: [LEFT + x, CONTENT[1], half, 548640], size: 2000, anchor: "b", bold: true, ink: "accent1" }, { idx: i * 2 + 2, at: [LEFT + x, CONTENT[1] + 640080, half, CONTENT[3] - 640080] }])],
        back: mark,
      },
      { type: "titleOnly", name: t("Nur Titel", "Title Only"), places: [{ type: "title" }], back: mark },
      { type: "secHead", name: t("Abschnitt", "Section Header"), places: [{ type: "title", at: [LEFT, 2011680, WIDE, 1554480], size: 4800, anchor: "b", bold: true, ink: "bg1" }, { type: "body", idx: 1, at: [LEFT, 3749040, WIDE, 1371600], size: 2200, ink: "bg1" }], ground: "tx2" },
      { type: "blank", name: t("Leer", "Blank"), places: [] },
    ],
    slides,
  });
}

export function pitch(t: Words): Parts {
  const lang = t("de-DE", "en-US");
  const step = (n: string, name: string, text: string) => ({ fill: "bg2", lines: [[n, 3200, "accent1", true], [name, 2000, "tx2", true], [text, 1600, "tx1"]] as Line[] });
  const figure = (number: string, text: string, fill: string, ink: string) => ({ fill, lines: [[number, 4400, ink, true], [text, 1800, ink]] as Line[] });
  return design(
    t,
    { dk1: "222B3A", dk2: "1B2A49", lt2: "EEF2F8", accent1: "2F5DA8", accent2: "E39A2D", accent3: "4F8A8B", accent4: "B8506B", accent5: "7A89A6", accent6: "5B8C5A", hlink: "2F5DA8", folHlink: "6B5B95" },
    {
      ground: "tx2",
      place: [{ type: "ctrTitle", at: [LEFT, 1737360, 7315200, 1828800], size: 5400, anchor: "b", bold: true, ink: "bg1" }, { type: "subTitle", idx: 1, at: [LEFT, 3749040, 7315200, 1188720], size: 2400, ink: "bg1" }],
      back: block(20, [9326880, 0, 2865120, 6858000], "accent1") + block(21, [9326880, 4572000, 2865120, 2286000], "accent2"),
    },
    [
      { layout: "title", texts: [[t("[Name deiner Idee]", "[Name of your idea]")], [t("[Ein Satz, der sagt, was sie für wen besser macht]", "[One sentence: what it improves, and for whom]")]] },
      { layout: "obj", texts: [[t("Das Problem", "The problem")], [t("[Wer hat das Problem?]", "[Who has the problem?]"), t("[Was kostet es heute an Zeit, Geld oder Nerven?]", "[What does it cost today in time, money or patience?]"), t("[Warum reicht das nicht, was es schon gibt?]", "[Why is what already exists not enough?]")]] },
      { layout: "twoObj", texts: [[t("Unsere Lösung", "Our solution")], [t("[Was du anbietest]", "[What you offer]"), t("[Der wichtigste Nutzen]", "[The main benefit]")], [t("[Was es anders macht]", "[What makes it different]"), t("[Ein Beispiel aus der Praxis]", "[An example from practice]")]] },
      { layout: "titleOnly", texts: [[t("So funktioniert es", "How it works")]], more: cards(lang, [step("1", t("[Erster Schritt]", "[First step]"), t("[Was die Leute tun]", "[What people do]")), step("2", t("[Zweiter Schritt]", "[Second step]"), t("[Was dann passiert]", "[What happens then]")), step("3", t("[Ergebnis]", "[Result]"), t("[Was sie davon haben]", "[What they get out of it]"))], CONTENT[1], 2834640) },
      { layout: "titleOnly", texts: [[t("Der Markt in Zahlen", "The market in numbers")]], more: cards(lang, [figure(t("[Zahl]", "[Number]"), t("[Menschen oder Firmen mit dem Problem]", "[People or companies with the problem]"), "accent1", "bg1"), figure(t("[Zahl]", "[Number]"), t("[Umsatz im Jahr]", "[Revenue per year]"), "tx2", "bg1"), figure(t("[Zahl]", "[Number]"), t("[Wachstum]", "[Growth]"), "bg2", "tx2")], CONTENT[1], 2468880) },
      { layout: "titleOnly", texts: [[t("Der Plan", "The plan")]], more: table(lang, [2, 5, 4], [[t("Wann", "When"), t("Was", "What"), t("Woran wir es messen", "How we measure it")], ...[1, 2, 3, 4].map((n) => [t(`[Quartal ${n}]`, `[Quarter ${n}]`), t("[Ziel]", "[Goal]"), t("[Kennzahl]", "[Metric]")])]) },
      { layout: "obj", texts: [[t("Das Team", "The team")], [t("[Name]: [Rolle und Erfahrung]", "[Name]: [role and experience]"), t("[Name]: [Rolle und Erfahrung]", "[Name]: [role and experience]"), t("[Name]: [Rolle und Erfahrung]", "[Name]: [role and experience]")]] },
      { layout: "secHead", texts: [[t("Was wir von dir brauchen", "What we need from you")], [t("[Der nächste Schritt]", "[The next step]"), t("[Name, E-Mail, Telefon]", "[Name, email, phone]")]] },
    ],
  );
}

export function status(t: Words): Parts {
  const lang = t("de-DE", "en-US");
  const light = (name: string, state: string, fill: string) => ({ fill, lines: [[name, 1800, "bg1"], [state, 2800, "bg1", true], [t("[Ein Satz dazu]", "[One sentence about it]"), 1600, "bg1"]] as Line[] });
  return design(
    t,
    { dk1: "24302E", dk2: "173F3B", lt2: "EDF4F2", accent1: "1F6F63", accent2: "D08A1D", accent3: "B24A38", accent4: "3E6E9E", accent5: "8F5E12", accent6: "6A8F3C", hlink: "1F6F63", folHlink: "6B5B95" },
    {
      ground: "bg1",
      place: [{ type: "ctrTitle", at: [LEFT, 1371600, WIDE, 1645920], size: 5400, anchor: "b", bold: true, ink: "tx2" }, { type: "subTitle", idx: 1, at: [LEFT, 3200400, WIDE, 1097280], size: 2400, ink: "tx1" }],
      back: block(20, [0, 5212080, 12192000, 1645920], "tx2") + block(21, [INNER, 5120640, 1828800, 182880], "accent2"),
    },
    [
      { layout: "title", texts: [[t("Statusbericht", "Status report")], [t("[Projekt]", "[Project]"), t("[Zeitraum]", "[Period]")]] },
      { layout: "titleOnly", texts: [[t("Auf einen Blick", "At a glance")]], more: cards(lang, [light(t("Zeitplan", "Schedule"), t("Im Plan", "On track"), "accent1"), light(t("Budget", "Budget"), t("Beobachten", "Watch"), "accent5"), light(t("Umfang", "Scope"), t("Klärung nötig", "Needs a decision"), "accent3")], CONTENT[1], 2468880) },
      { layout: "twoTxTwoObj", texts: [[t("Seit dem letzten Bericht", "Since the last report")], [t("Geschafft", "Done")], [t("[Ergebnis]", "[Result]"), t("[Ergebnis]", "[Result]")], [t("Als Nächstes", "Next")], [t("[Aufgabe]", "[Task]"), t("[Aufgabe]", "[Task]")]] },
      { layout: "titleOnly", texts: [[t("Meilensteine", "Milestones")]], more: table(lang, [5, 2, 2, 3], [[t("Meilenstein", "Milestone"), t("Geplant", "Planned"), t("Erwartet", "Expected"), t("Stand", "Status")], ...[1, 2, 3, 4].map((n) => [t(`[Meilenstein ${n}]`, `[Milestone ${n}]`), t("[Datum]", "[Date]"), t("[Datum]", "[Date]"), t("[offen]", "[open]")])]) },
      { layout: "titleOnly", texts: [[t("Risiken", "Risks")]], more: table(lang, [4, 4, 3], [[t("Risiko", "Risk"), t("Was wir tun", "What we do about it"), t("Wer", "Who")], ...[1, 2, 3].map((n) => [t(`[Risiko ${n}]`, `[Risk ${n}]`), t("[Maßnahme]", "[Measure]"), t("[Name]", "[Name]")])]) },
      { layout: "obj", texts: [[t("Was wir entscheiden müssen", "What we have to decide")], [t("[Entscheidung], bis [Datum]", "[Decision], by [date]"), t("[Entscheidung], bis [Datum]", "[Decision], by [date]")]] },
    ],
  );
}
