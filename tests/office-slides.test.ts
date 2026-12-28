// The presentation editor without a page (modules/office/ui/slides): what a
// pptx becomes, what is written back, and that everybody ends with the same
// deck. The files are made here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { blankOfficeFile } from "../modules/office/office-blank";
import { deck as filled } from "./helpers/office-deck";
import { openPptx, readRels } from "../modules/office/ui/slides/import";
import { writePptx } from "../modules/office/ui/slides/export";
import { packOps, packPicture, packState, unpack, unpackState } from "../modules/office/ui/slides/codec";
import { DeckStore, type Deck, type El, type Op, type Para, type FigureEl, type Slide, type TableEl, apply, applyAll, copyEl, copySlide, textIn } from "../modules/office/ui/slides/model";
import { bullets, insert, remove, split, styled, toggleList, whole } from "../modules/office/ui/slides/text";
import { Zip, relsOf } from "../modules/office/ui/slides/zip";
import { parseXml, writeXml } from "../modules/office/ui/slides/xml";

const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS = `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${REL}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main"`;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const xfrm = (x: number, y: number, w: number, h: number, tag = "a:xfrm") => `<${tag}><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></${tag}>`;
const figure = (id: number, name: string, text: string, more = "", ph = "") =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr/><p:nvPr>${ph}</p:nvPr></p:nvSpPr><p:spPr>${ph ? "" : `${xfrm(1000000, 1000000, 2000000, 800000)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`}${more}</p:spPr><p:txBody><a:bodyPr/><a:lstStyle/>${text}</p:txBody></p:sp>`;
const slideXml = (body: string, after = "") => `<?xml version="1.0"?><p:sld ${NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${body}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>${after}</p:sld>`;
const TIMING = `<p:transition spd="med"><p:fade/></p:transition><p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst><p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>${[4, 5].map((n) => `<p:par><p:cTn id="${n * 10}" fill="hold"><p:childTnLst><p:par><p:cTn id="${n * 10 + 1}" presetID="1" presetClass="entr" fill="hold"><p:childTnLst><p:set><p:cBhvr><p:cTn id="${n * 10 + 2}" dur="1"/><p:tgtEl><p:spTgt spid="${n}"/></p:tgtEl></p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>`).join("")}</p:childTnLst></p:cTn></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>`;

// A deck with what real files have: a place without a type, notes, sections,
// animations, a table whose style the file only names, an alternative, a
// picture, a diagram, a chart, a hidden shape and a link between slides.
async function realFile(): Promise<Buffer> {
  const zip = Zip.read(blankOfficeFile("pptx"));
  const parts: [string, string, string?][] = [];
  const slide = (n: number, body: string, rels: [string, string, string][], after = "") => {
    parts.push([`ppt/slides/slide${n}.xml`, slideXml(body, after), "presentationml.slide+xml"]);
    zip.set(relsOf(`ppt/slides/slide${n}.xml`), `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/slideLayout" Target="../slideLayouts/slideLayout2.xml"/>${rels.map(([id, type, target]) => `<Relationship Id="${id}" Type="${type.startsWith("http") ? type : `${REL}/${type}`}" Target="${target}"/>`).join("")}</Relationships>`);
  };
  slide(
    2,
    figure(2, "Title", "<a:p><a:r><a:t>Goals</a:t></a:r></a:p>", "", '<p:ph type="title"/>') +
      figure(3, "Content", '<a:p><a:r><a:rPr lang="de-DE" dirty="0"/><a:t>First &amp; best</a:t></a:r></a:p><a:p><a:pPr lvl="1"/><a:r><a:rPr lang="de-DE"><a:solidFill><a:schemeClr val="accent2"/></a:solidFill></a:rPr><a:t>Second</a:t></a:r></a:p>', "", '<p:ph idx="1"/>') +
      figure(4, "Box A", '<a:p><a:r><a:rPr><a:hlinkClick r:id="rId9" action="ppaction://hlinksldjump"/></a:rPr><a:t>To the table</a:t></a:r></a:p>', '<a:solidFill><a:schemeClr val="accent1"><a:lumMod val="75000"/></a:schemeClr></a:solidFill>') +
      figure(5, "Box B", "<a:p/>") +
      `<p:sp><p:nvSpPr><p:cNvPr id="6" name="Secret" hidden="1"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/></p:sp>`,
    [["rId2", "notesSlide", "../notesSlides/notesSlide1.xml"], ["rId9", "slide", "slide3.xml"]],
    TIMING,
  );
  parts.push(["ppt/notesSlides/notesSlide1.xml", `<?xml version="1.0"?><p:notes ${NS}><p:cSld><p:spTree><p:nvGrpSpPr/><p:grpSpPr/>${figure(3, "Notes", "<a:p><a:r><a:t>Say hello</a:t></a:r></a:p>", "", '<p:ph type="body" idx="1"/>')}</p:spTree></p:cSld></p:notes>`, "presentationml.notesSlide+xml"]);
  zip.set(relsOf("ppt/notesSlides/notesSlide1.xml"), `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/slide" Target="../slides/slide2.xml"/></Relationships>`);
  const cell = (text: string) => `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${text}</a:t></a:r></a:p></a:txBody><a:tcPr/></a:tc>`;
  slide(
    3,
    `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="2" name="Table"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>${xfrm(500000, 500000, 6000000, 800000, "p:xfrm")}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1" bandRow="1"><a:tableStyleId>{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}</a:tableStyleId></a:tblPr><a:tblGrid><a:gridCol w="3000000"/><a:gridCol w="3000000"/></a:tblGrid><a:tr h="400000">${cell("Area")}${cell("Plan")}</a:tr><a:tr h="400000">${cell("Sales")}${cell("12")}</a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>` +
      `<mc:AlternateContent><mc:Choice Requires="p14">${figure(3, "New", "<a:p><a:r><a:t>new</a:t></a:r></a:p>")}</mc:Choice><mc:Fallback>${figure(3, "Old", "<a:p><a:r><a:t>old</a:t></a:r></a:p>")}</mc:Fallback></mc:AlternateContent>` +
      `<p:pic><p:nvPicPr><p:cNvPr id="4" name="Dot" descr="A dot"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId3"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrm(0, 0, 900000, 900000)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>` +
      `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="5" name="Diagram"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>${xfrm(500000, 3000000, 4000000, 2000000, "p:xfrm")}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/diagram"><dgm:relIds xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" r:dm="rId4" r:lo="rId5" r:qs="rId5" r:cs="rId5"/></a:graphicData></a:graphic></p:graphicFrame>`,
    [["rId3", "image", "../media/image1.png"], ["rId4", "diagramData", "../diagrams/data1.xml"], ["rId5", "diagramLayout", "../diagrams/layout1.xml"], ["rId6", "http://schemas.microsoft.com/office/2007/relationships/diagramDrawing", "../diagrams/drawing1.xml"]],
  );
  parts.push(["ppt/diagrams/data1.xml", `<dgm:dataModel xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><dgm:extLst><a:ext uri="x"><dsp:dataModelExt xmlns:dsp="http://schemas.microsoft.com/office/drawing/2008/diagram" relId="rId6"/></a:ext></dgm:extLst></dgm:dataModel>`]);
  parts.push(["ppt/diagrams/layout1.xml", "<x/>"]);
  parts.push(["ppt/diagrams/drawing1.xml", `<dsp:drawing xmlns:dsp="http://schemas.microsoft.com/office/drawing/2008/diagram" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><dsp:spTree><dsp:nvGrpSpPr/><dsp:grpSpPr/><dsp:sp><dsp:nvSpPr><dsp:cNvPr id="0" name="Step"/><dsp:cNvSpPr/></dsp:nvSpPr><dsp:spPr>${xfrm(0, 0, 2000000, 1000000)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></dsp:spPr><dsp:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>Step one</a:t></a:r></a:p></dsp:txBody></dsp:sp></dsp:spTree></dsp:drawing>`]);
  zip.set("ppt/media/image1.png", new Uint8Array(PNG));
  for (const [name, text] of parts) zip.set(name, text);
  const edit = async (name: string, change: (text: string) => string) => zip.set(name, change((await zip.text(name))!));
  await edit("[Content_Types].xml", (t) => t.replace("</Types>", `<Default Extension="png" ContentType="image/png"/>${parts.flatMap(([name, , type]) => (type ? [`<Override PartName="/${name}" ContentType="application/vnd.openxmlformats-officedocument.${type}"/>`] : [])).join("")}</Types>`));
  await edit("ppt/_rels/presentation.xml.rels", (t) => t.replace("</Relationships>", `<Relationship Id="rId12" Type="${REL}/slide" Target="slides/slide2.xml"/><Relationship Id="rId13" Type="${REL}/slide" Target="slides/slide3.xml"/></Relationships>`));
  await edit("ppt/presentation.xml", (t) =>
    t
      .replace("</p:sldIdLst>", '<p:sldId id="257" r:id="rId12"/><p:sldId id="258" r:id="rId13"/></p:sldIdLst>')
      .replace("</p:presentation>", '<p:extLst><p:ext uri="{521415D9-36F7-43E2-AB2F-B90AF26B5E84}"><p14:sectionLst xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main"><p14:section name="Start" id="{1}"><p14:sldIdLst><p14:sldId id="256"/></p14:sldIdLst></p14:section><p14:section name="Rest" id="{2}"><p14:sldIdLst><p14:sldId id="257"/><p14:sldId id="258"/></p14:sldIdLst></p14:section></p14:sectionLst></p:ext></p:extLst></p:presentation>'),
  );
  return Buffer.from(await (await zip.write()).arrayBuffer());
}
const saved = async (file: Uint8Array, change: (deck: Deck) => Deck, media: Parameters<typeof writePptx>[2] = () => null) => {
  const opened = await openPptx(file);
  const out = new Uint8Array(await (await writePptx(opened, change(opened.deck), media)).arrayBuffer());
  await sound(out);
  return { zip: Zip.read(out), again: await openPptx(out), out };
};
// Every part a relationship names is there and has a content type, every
// part is XML, and no shape number is there twice on a slide.
async function sound(file: Uint8Array) {
  const zip = Zip.read(file),
    types = (await zip.text("[Content_Types].xml"))!;
  for (const name of zip.names) {
    if (/\.(xml|rels)$/.test(name)) parseXml((await zip.text(name))!);
    if (name !== "[Content_Types].xml") assert.ok(types.includes(`PartName="/${name}"`) || types.includes(`Extension="${name.split(".").pop()}"`), `type of ${name}`);
    if (name.endsWith(".rels")) continue;
    for (const rel of await readRels(zip, name)) if (!rel.external) assert.ok(zip.has(rel.target), `${name} → ${rel.target}`);
    if (/^ppt\/slides\/[^/]+$/.test(name)) {
      const ids = [...(await zip.text(name))!.replace(/<mc:Fallback>.*?<\/mc:Fallback>/gs, "").matchAll(/<p:cNvPr id="(\d+)"/g)].map((m) => m[1]);
      assert.equal(new Set(ids).size, ids.length, `${name}: ${ids.join()}`);
      const used = [...(await zip.text(name))!.matchAll(/ r:(?:id|embed|link|dm|lo|qs|cs)="([^"]+)"/g)].map((m) => m[1]),
        there = (await readRels(zip, name)).map((r) => r.id);
      for (const id of used) assert.ok(there.includes(id), `${name}: ${id}`);
    }
  }
}
const at = (deck: Deck, slide: number, name: string) => deck.slides[slide].els.find((e) => e.name === name)!;
const asFigure = (el: El): FigureEl => {
  assert.ok(el.kind === "shape", el.kind);
  return el;
};
const asTable = (el: El): TableEl => {
  assert.ok(el.kind === "table", el.kind);
  return el;
};
const textOf = (el: El) => textIn(asFigure(el).paras);

test("XML and ZIP come out as they went in", async () => {
  const xml = `<?xml version="1.0"?>\n<!-- a > b --><a:x b="1 &gt; &#x41;" c='>"'>t &amp; <a:y/><![CDATA[<z>]]></a:x>`;
  const { head, root } = parseXml(xml);
  assert.equal(head + writeXml(root), xml.replace(`'>"'`, '">&quot;"'));
  for (const bad of ["<a><b></a>", "<a", "<a>", "no"]) assert.throws(() => parseXml(bad), /XML/, bad);
  const file = await realFile(),
    zip = Zip.read(file),
    again = Zip.read(await (await zip.write()).arrayBuffer());
  for (const name of zip.names) assert.deepEqual(await again.bytes(name), await zip.bytes(name), name);
});

test("a new file opens as a title slide with five layouts", async () => {
  const { deck } = await openPptx(blankOfficeFile("pptx"));
  assert.deepEqual([deck.w, deck.h], [1920, 1080]);
  assert.deepEqual(deck.layouts.map((l) => l.type), ["title", "obj", "twoObj", "secHead", "blank"]);
  assert.deepEqual(deck.layouts.map((l) => l.places.length), [2, 2, 3, 2, 0]);
  const [title, sub] = deck.slides[0].els.map(asFigure);
  assert.equal(title.ph?.type, "ctrTitle");
  assert.deepEqual([title.levels![0].s, title.levels![0].al, title.anchor, sub.levels![0].s], [60, "ctr", "b", 24]);
  // The content's levels have bullets and get smaller.
  assert.deepEqual(deck.layouts[1].places[1].levels!.map((l) => [l.bu, l.s]), [["char", 28], ["char", 24], ["char", 20], ["char", 18], ["char", 18]]);
});

test("what a file has is there: places without a type, notes, table colours, alternatives, diagrams, hidden shapes", async () => {
  const { deck, media } = await openPptx(await realFile());
  assert.equal(deck.slides.length, 3);
  assert.equal(deck.slides[1].notes, "Say hello");
  const content = asFigure(at(deck, 1, "Content"));
  assert.equal(textOf(content), "First & best\nSecond");
  assert.equal(content.paras![1].runs[0].c, "#ed7d31");
  assert.equal(content.w, 1656);
  assert.equal(asFigure(at(deck, 1, "Box A")).fill, "#2f5597");
  assert.equal(deck.slides[1].els.at(-1)!.kind, "other");
  const table = asTable(at(deck, 2, "Table"));
  assert.deepEqual([table.look.head.fill, table.look.head.c], ["#4472c4", "#ffffff"]);
  assert.equal(textIn(table.rows[1].cells[0].paras), "Sales");
  assert.equal(textOf(at(deck, 2, "Old")), "old");
  const dot = at(deck, 2, "Dot");
  assert.ok(dot.kind === "image" && media.get(dot.src2)?.startsWith("data:image/png"));
  const diagram = at(deck, 2, "Diagram");
  assert.ok(diagram.kind === "group" && diagram.fixed && textOf(diagram.kids[0]) === "Step one");
  // The same file gives everybody the same names.
  assert.deepEqual((await openPptx(await realFile())).deck, deck);
});

test("saving without a change keeps every part", async () => {
  const file = await realFile();
  const { zip } = await saved(file, (d) => d);
  for (const name of Zip.read(file).names) assert.deepEqual(await zip.bytes(name), await Zip.read(file).bytes(name), name);
});

test("one text changes, everything beside it stays", async () => {
  const file = await realFile(),
    before = Zip.read(file);
  const { zip, again } = await saved(file, (deck) => {
    const el = asFigure(at(deck, 1, "Content"));
    return apply(deck, { o: "el=", on: deck.slides[1].id, id: el.id, set: { paras: [el.paras![0], { ...el.paras![1], runs: [{ ...el.paras![1].runs[0], t: "Changed <b>", b: true }] }] } });
  });
  const xml = (await zip.text("ppt/slides/slide2.xml"))!;
  // The first paragraph's XML, the place without a type, the colour of the
  // theme, the transition and the animations.
  assert.ok(xml.includes('<a:r><a:rPr lang="de-DE" dirty="0"/><a:t>First &amp; best</a:t></a:r>'));
  assert.ok(xml.includes('<p:ph idx="1"/>'));
  assert.ok(xml.includes('<a:rPr lang="de-DE" b="1"><a:solidFill><a:schemeClr val="accent2"/></a:solidFill></a:rPr><a:t>Changed &lt;b&gt;</a:t>'));
  assert.ok(xml.includes("<p:fade/>") && xml.includes('spid="4"') && xml.includes('spid="5"'));
  for (const name of before.names.filter((n) => !/slide2\.xml|Content_Types|presentation\.xml/.test(n))) assert.deepEqual(await zip.bytes(name), await before.bytes(name), name);
  assert.equal(textOf(at(again.deck, 1, "Content")), "First & best\nChanged <b>");
  assert.equal(again.deck.slides[1].notes, "Say hello");
});

test("moving, colours, outline, form, alignment and order", async () => {
  const { again, zip } = await saved(await realFile(), (deck) => {
    const on = deck.slides[1].id,
      box = asFigure(at(deck, 1, "Box B"));
    return applyAll(deck, [
      { o: "el=", on, id: box.id, set: { x: 100, y: 200, w: 300, h: 150, rot: 30, fill: "#ff0000", line: { c: "#00ff00", w: 4, d: "dash" }, prst: "ellipse", anchor: "ctr", z: 0, paras: [{ runs: [{ t: "Hi", s: 40 }], al: "ctr" }] } },
      { o: "slide=", id: on, set: { bg: "#123456", notes: "New\nnotes", hidden: true } },
    ]);
  });
  const slide = again.deck.slides[1],
    box = asFigure(at(again.deck, 1, "Box B"));
  assert.equal(slide.els[0].name, "Box B");
  assert.deepEqual([box.x, box.y, box.w, box.h, box.rot, box.fill, box.prst, box.anchor], [100, 200, 300, 150, 30, "#ff0000", "ellipse", "ctr"]);
  assert.deepEqual(box.line, { c: "#00ff00", w: 4, d: "dash" });
  assert.deepEqual([box.paras![0].al, box.paras![0].runs[0].s], ["ctr", 40]);
  assert.deepEqual([slide.bg, slide.notes, slide.hidden], ["#123456", "New\nnotes", true]);
  assert.ok((await zip.text("ppt/slides/slide2.xml"))!.includes("<p:timing>"));
});

test("a table's cells, rows and columns", async () => {
  const { again } = await saved(await realFile(), (deck) => {
    const on = deck.slides[2].id,
      table = asTable(at(deck, 2, "Table"));
    const rows = table.rows.map((r) => ({ ...r, cells: [...r.cells, { paras: [{ runs: [{ t: "x" }] }], fill: "#abcdef" }] }));
    rows.push({ h: 60, cells: [1, 2, 3].map((n) => ({ paras: [{ runs: [{ t: `n${n}` }] }] })) });
    return apply(deck, { o: "el=", on, id: table.id, set: { cols: [...table.cols, 200], rows } });
  });
  const table = asTable(at(again.deck, 2, "Table"));
  assert.deepEqual(table.rows.map((r) => r.cells.map((c) => textIn(c.paras))), [["Area", "Plan", "x"], ["Sales", "12", "x"], ["n1", "n2", "n3"]]);
  assert.equal(table.rows[0].cells[2].fill, "#abcdef");
  assert.equal(table.cols[2], 200);
});

test("slides: new, copied, moved and deleted, with their notes, pictures and sections", async () => {
  const { again, zip } = await saved(
    await realFile(),
    (deck) => {
      const [first, second, third] = deck.slides,
        layout = deck.layouts[1];
      const fresh: Slide = { id: "new", layout: layout.id, notes: "for the new one", els: [...layout.places.map((p, i): El => ({ ...p, id: `n${i}`, z: i + 1, paras: [{ runs: [{ t: `Text ${i}` }] }] })), { id: "pic", kind: "image", z: 9, x: 10, y: 20, w: 100, h: 100, src2: "m:abc" }] };
      return applyAll(deck, [
        { o: "slide+", slide: fresh, after: first.id },
        { o: "slide+", slide: copySlide(third), after: third.id },
        { o: "slide+", slide: { ...copySlide(second) }, after: null },
        { o: "slide-", id: third.id },
      ]);
    },
    (key) => (key === "m:abc" ? { type: "image/png", data: new Uint8Array(PNG) } : null),
  );
  const slides = again.deck.slides;
  assert.deepEqual(slides.map((s) => s.notes), ["Say hello", "", "for the new one", "Say hello", ""]);
  assert.equal(textOf(slides[2].els[1]), "Text 1");
  assert.equal(slides[2].els[2].kind, "image");
  assert.equal(at(again.deck, 4, "Diagram").kind, "group");
  // The deleted slide's own parts are gone, and the link to it.
  assert.ok(!zip.has("ppt/slides/slide3.xml") && !zip.has("ppt/diagrams/data1.xml"));
  assert.ok(!(await zip.text("ppt/slides/slide2.xml"))!.includes("hlinkClick"));
  const sections = [...(await zip.text("ppt/presentation.xml"))!.matchAll(/<p14:sldIdLst>(.*?)<\/p14:sldIdLst>/g)].map((m) => m[1].match(/id=/g)?.length ?? 0);
  assert.deepEqual(sections, [3, 2]);
});

test("a deleted element takes only its own animation along; a copied one gets its own number", async () => {
  const { zip, again } = await saved(await realFile(), (deck) => {
    const on = deck.slides[1].id,
      box = at(deck, 1, "Box A");
    return applyAll(deck, [{ o: "el-", on, id: at(deck, 1, "Box B").id }, { o: "el+", on, el: { ...copyEl(box), x: box.x + 50, z: 20 } }]);
  });
  const xml = (await zip.text("ppt/slides/slide2.xml"))!;
  assert.ok(xml.includes('spid="4"') && !xml.includes('spid="5"'));
  assert.equal(again.deck.slides[1].els.filter((e) => e.name === "Box A").length, 2);
});

test("what goes through the channel comes out the same", async () => {
  const { deck } = await openPptx(blankOfficeFile("pptx"));
  const ops: Op[] = [{ o: "el-", on: "s1", id: "ü" }];
  assert.deepEqual(unpack(packOps(ops)), { ops });
  const picture = { type: "image/png", data: new Uint8Array(PNG) };
  assert.deepEqual(unpack(packPicture("m:1", picture)), { key: "m:1", picture });
  const state = { file: new Uint8Array(blankOfficeFile("pptx")), deck, pictures: new Map([["m:1", picture]]) };
  assert.deepEqual(unpackState(packState(state)), state);
});

test("typing: insert, delete, Enter, styles and lists", () => {
  let paras: Para[] = [{ runs: [{ t: "Hello world" }] }];
  paras = styled(paras, { from: { p: 0, o: 6 }, to: { p: 0, o: 11 } }, { b: true });
  assert.deepEqual(paras[0].runs, [{ t: "Hello " }, { t: "world", b: true }]);
  const typed = insert(paras, { p: 0, o: 11 }, "!\nnext");
  assert.deepEqual(typed.paras.map((p) => p.runs), [[{ t: "Hello " }, { t: "world!", b: true }], [{ t: "next", b: true }]]);
  assert.deepEqual(typed.at, { p: 1, o: 4 });
  const broken = split(typed.paras, { p: 0, o: 5 });
  assert.equal(textIn(broken.paras), "Hello\n world!\nnext");
  assert.equal(textIn(remove(broken.paras, { from: { p: 0, o: 5 }, to: { p: 2, o: 0 } }).paras), "Hellonext");
  assert.deepEqual(styled(paras, whole(paras), { b: undefined })[0].runs, [{ t: "Hello world" }]);
  const list = toggleList(typed.paras, whole(typed.paras), "num", undefined, 50);
  assert.deepEqual(bullets(list, undefined), ["1.", "2."]);
  assert.deepEqual(bullets(toggleList(list, whole(list), "num", undefined, 50), undefined), ["", ""]);
});

// A small random number generator with a seed, so a failure can be repeated.
function dice(seed: number) {
  return (n: number) => {
    seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9) | 0;
    return ((seed ^ (seed >>> 13)) >>> 0) % n;
  };
}
test("everybody ends with the same deck, whatever happens at the same time", async () => {
  const { deck } = await openPptx(await realFile());
  for (let seed = 1; seed <= 40; seed++) {
    const roll = dice(seed * 7919);
    const log: { from: number; ops: Op[] }[] = [],
      outbox: Op[][][] = [[], [], []],
      read = [0, 0, 0];
    const people = outbox.map((box) => new DeckStore(structuredClone(deck), (ops) => box.push(structuredClone(ops))));
    let made = 0;
    const act = (me: number) => {
      const store = people[me],
        slides = store.view.slides,
        slide = slides[roll(slides.length)],
        el = slide.els[roll(Math.max(1, slide.els.length))],
        id = `x${seed}.${made++}`;
      const box: El = { id, kind: "shape", prst: "rect", fill: "#111111", line: null, z: roll(9), x: roll(500), y: roll(500), w: 10, h: 10, paras: [] };
      const ops: Op[][] = [
        [{ o: "slide+", slide: { id, layout: "", notes: "", els: [] }, after: roll(3) ? slide.id : null }],
        [{ o: "slide-", id: slide.id }],
        [{ o: "slide>", id: slide.id, after: roll(3) ? slides[roll(slides.length)].id : null }],
        [{ o: "slide=", id: slide.id, set: roll(2) ? { notes: id } : { bg: roll(2) ? "#222222" : null } }],
        [{ o: "el+", on: slide.id, el: box }],
        el ? [{ o: "el-", on: slide.id, id: el.id }] : [],
      ];
      const kind = roll(12);
      if (kind < 6) store.commit(ops[kind]);
      else if (kind === 6) store.undo();
      else if (kind === 7) store.redo();
      else if (el) store.commit([{ o: "el=", on: slide.id, id: el.id, set: roll(2) ? { x: roll(1000), y: roll(1000) } : { fill: `#${roll(9)}00000`, z: roll(9) } }], roll(2) ? "drag" : undefined);
    };
    const send = (me: number) => {
      const ops = outbox[me].shift();
      if (ops) log.push({ from: me, ops });
    };
    const receive = (me: number) => {
      const next = log[read[me]];
      if (!next) return;
      read[me]++;
      people[me].receive(structuredClone(next.ops), next.from === me);
    };
    for (let i = 0; i < 300; i++) [act, send, receive, receive][roll(4)](roll(3));
    for (let me = 0; me < 3; me++) while (outbox[me].length) send(me);
    for (let me = 0; me < 3; me++) while (read[me] < log.length) receive(me);
    for (const store of people) {
      assert.deepEqual(store.view, people[0].view, `seed ${seed}`);
      assert.deepEqual(store.view, store.shared, `seed ${seed}`);
    }
    assert.ok(people[0].view.slides.length > 0);
  }
});

test("undo takes back the own change and leaves the others'", async () => {
  const { deck } = await openPptx(blankOfficeFile("pptx"));
  const sent: Op[][] = [];
  const store = new DeckStore(deck, (ops) => sent.push(ops));
  const on = deck.slides[0].id,
    [a, b] = deck.slides[0].els;
  const now = (id: string) => store.view.slides[0].els.find((e) => e.id === id);
  store.commit([{ o: "el=", on, id: a.id, set: { x: 1, fill: "#111111" } }]);
  store.commit([{ o: "el-", on, id: b.id }]);
  // Somebody else moves the first one, after the own changes.
  store.receive(sent[0], true);
  store.receive(sent[1], true);
  store.receive([{ o: "el=", on, id: a.id, set: { x: 77 } }], false);
  store.undo();
  assert.deepEqual(now(b.id), b);
  store.undo();
  assert.deepEqual([now(a.id)!.x, asFigure(now(a.id)!).fill], [77, "none"]);
  assert.equal(store.canUndo, false);
  store.redo();
  assert.deepEqual([now(a.id)!.x, asFigure(now(a.id)!).fill], [77, "#111111"]);
  // While an own change is on its way, somebody else's to the same field
  // does not make it jump.
  store.commit([{ o: "el=", on, id: a.id, set: { y: 5 } }]);
  store.receive([{ o: "el=", on, id: a.id, set: { y: 900 } }], false);
  assert.equal(now(a.id)!.y, 5);
});

test("titles and lists of a file without own places stand where the layout puts them", async () => {
  const { deck } = await openPptx(await filled([{ title: "Kitchen", text: "Our plan" }, { title: "Dates", body: ["Paint", "Tiles"] }, { title: "Costs", table: [["Item", "Amount"], ["Paint", "240"]] }]));
  assert.equal(deck.slides.length, 3);
  for (const slide of deck.slides) {
    assert.equal(slide.els.length, 2);
    for (const el of slide.els) assert.ok(el.w > 100 && el.h > 20, JSON.stringify(el).slice(0, 200));
  }
});
