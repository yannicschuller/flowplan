// A presentation to look at (the gallery): Flowplan's empty one, filled as
// PowerPoint fills it – titles and lists take their place from the layout.
import { blankOfficeFile } from "../../modules/office/office-blank";
import { Zip, relsOf } from "../../modules/office/ui/slides/zip";

const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS = `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${REL}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`;
export type DeckSlide = { title: string; text?: string; body?: string[]; table?: string[][] };
const para = (text: string) => `<a:p><a:r><a:t>${text.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</a:t></a:r></a:p>`;
const place = (id: number, ph: string, lines: string[]) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Place ${id}"/><p:cNvSpPr/><p:nvPr><p:ph ${ph}/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${lines.map(para).join("")}</p:txBody></p:sp>`;
const table = (rows: string[][]) =>
  `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="Table"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="838200" y="1825625"/><a:ext cx="${rows[0].length * 3500000}" cy="${rows.length * 620000}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1" bandRow="1"><a:tableStyleId>{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}</a:tableStyleId></a:tblPr><a:tblGrid>${rows[0].map(() => `<a:gridCol w="3500000"/>`).join("")}</a:tblGrid>${rows
    .map((row) => `<a:tr h="620000">${row.map((cell) => `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${para(cell)}</a:txBody><a:tcPr/></a:tc>`).join("")}</a:tr>`)
    .join("")}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;

export async function deck(slides: DeckSlide[]): Promise<Buffer> {
  const zip = Zip.read(blankOfficeFile("pptx"));
  slides.forEach((slide, i) => {
    const name = `ppt/slides/slide${i + 1}.xml`;
    const first = slide.text !== undefined;
    const body = place(2, `type="${first ? "ctrTitle" : "title"}"`, [slide.title]) + (slide.text !== undefined ? place(3, `type="subTitle" idx="1"`, [slide.text]) : "") + (slide.body ? place(3, `idx="1"`, slide.body) : "") + (slide.table ? table(slide.table) : "");
    zip.set(name, `<?xml version="1.0"?><p:sld ${NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${body}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`);
    zip.set(relsOf(name), `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/slideLayout" Target="../slideLayouts/slideLayout${first ? 1 : 2}.xml"/></Relationships>`);
  });
  const more = slides.map((_, i) => i + 1).slice(1);
  const edit = async (name: string, change: (text: string) => string) => zip.set(name, change((await zip.text(name))!));
  await edit("[Content_Types].xml", (t) => t.replace("</Types>", `${more.map((n) => `<Override PartName="/ppt/slides/slide${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join("")}</Types>`));
  await edit("ppt/_rels/presentation.xml.rels", (t) => t.replace("</Relationships>", `${more.map((n) => `<Relationship Id="rId${n + 20}" Type="${REL}/slide" Target="slides/slide${n}.xml"/>`).join("")}</Relationships>`));
  await edit("ppt/presentation.xml", (t) => t.replace("</p:sldIdLst>", `${more.map((n) => `<p:sldId id="${255 + n}" r:id="rId${n + 20}"/>`).join("")}</p:sldIdLst>`));
  return Buffer.from(await (await zip.write()).arrayBuffer());
}
