// An empty text document, spreadsheet or presentation (#1664; those with
// something in them are in modules/office/office-start/): the smallest
// package Word, Excel, PowerPoint, LibreOffice, Collabora and OnlyOffice
// accept, written by hand – no template file, nothing in it but an empty
// page, sheet or slide. Without a language: the editor's applies.
import { storedZipParts } from "@/modules/shared/stored-zip";
import { OFFICE_MIMES, type OfficeExtension } from "@/modules/shared/office-formats";

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const PACKAGE = "http://schemas.openxmlformats.org/package/2006",
  DOCUMENT = "http://schemas.openxmlformats.org/officeDocument/2006",
  RELATION = `${DOCUMENT}/relationships`;
export type Parts = [name: string, xml: string][];

export const xmlText = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const relations = (entries: [id: string, type: string, target: string][]) =>
  `<Relationships xmlns="${PACKAGE}/relationships">${entries.map(([id, type, target]) => `<Relationship Id="${id}" Type="${RELATION}/${type}" Target="${target}"/>`).join("")}</Relationships>`;
export const types = (entries: [part: string, type: string][]) =>
  `<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${entries
    .map(([part, type]) => `<Override PartName="${part}" ContentType="application/vnd.openxmlformats-officedocument.${type}+xml"/>`)
    .join("")}</Types>`;

const docx = (): Parts => {
  const w = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"`;
  const heading = (level: number, size: number) =>
    `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="${level - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${size}"/></w:rPr></w:style>`;
  return [
    ["[Content_Types].xml", types([["/word/document.xml", "wordprocessingml.document.main"], ["/word/styles.xml", "wordprocessingml.styles"]])],
    ["_rels/.rels", relations([["rId1", "officeDocument", "word/document.xml"]])],
    ["word/_rels/document.xml.rels", relations([["rId1", "styles", "styles.xml"]])],
    // A4 with margins of 2.5 cm.
    ["word/document.xml", `<w:document ${w}><w:body><w:p/><w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1417" w:right="1417" w:bottom="1417" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`],
    [
      "word/styles.xml",
      `<w:styles ${w}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${heading(1, 32)}${heading(2, 28)}${heading(3, 24)}</w:styles>`,
    ],
  ];
};
const xlsx = (): Parts => {
  const s = `xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"`;
  return [
    ["[Content_Types].xml", types([["/xl/workbook.xml", "spreadsheetml.sheet.main"], ["/xl/worksheets/sheet1.xml", "spreadsheetml.worksheet"], ["/xl/styles.xml", "spreadsheetml.styles"]])],
    ["_rels/.rels", relations([["rId1", "officeDocument", "xl/workbook.xml"]])],
    ["xl/_rels/workbook.xml.rels", relations([["rId1", "worksheet", "worksheets/sheet1.xml"], ["rId2", "styles", "styles.xml"]])],
    ["xl/workbook.xml", `<workbook ${s} xmlns:r="${RELATION}"><sheets><sheet name="1" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ["xl/worksheets/sheet1.xml", `<worksheet ${s}><sheetData/></worksheet>`],
    [
      "xl/styles.xml",
      `<styleSheet ${s}><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    ],
  ];
};
// The layouts of a presentation by their type, and what a deck with a design
// of its own changes: colours by the theme's names, the layouts' places,
// their ground and shapes, and the slides.
export type Place = { type?: string; idx?: number; at?: [x: number, y: number, cx: number, cy: number]; size?: number; anchor?: "b" | "ctr"; centred?: boolean; bold?: boolean; ink?: string };
export type DeckSlide = { layout: string; texts: string[][]; more?: string };
export type DeckDesign = {
  lang: string;
  // Fonts for Chinese and for Devanagari (complex scripts).
  faces: { asian?: string; complex?: string };
  colours: Record<string, string>;
  title: Place & { size: number };
  body: Place;
  sizes: number[];
  layouts: { type: string; name: string; places: Place[]; ground?: string; back?: string }[];
  slides: DeckSlide[];
};
// The theme's fonts for a text, whatever its script.
export const FACE = '<a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/>';
export const pptx = (design?: DeckDesign): Parts => {
  const ns = `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${RELATION}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`;
  const group = `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>`;
  const said = (lines: string[] | undefined) => (lines?.length ? lines.map((line) => `<a:p><a:r><a:rPr lang="${design!.lang}"/><a:t>${xmlText(line)}</a:t></a:r></a:p>`).join("") : "<a:p/>");
  // Titles and contents of a 16:9 slide by layout: type, index, place, and
  // for texts that look different from the master's their size and anchor.
  const box = (id: number, { type, idx, at, size, anchor, centred, bold, ink }: Place, empty = false, lines?: string[]) =>
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${type ?? "content"} ${id}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph${type ? ` type="${type}"` : ""}${idx ? ` idx="${idx}"` : ""}/></p:nvPr></p:nvSpPr><p:spPr>${at && !empty ? `<a:xfrm><a:off x="${at[0]}" y="${at[1]}"/><a:ext cx="${at[2]}" cy="${at[3]}"/></a:xfrm>` : ""}</p:spPr><p:txBody><a:bodyPr${anchor && !empty ? ` anchor="${anchor}"` : ""}/><a:lstStyle>${size && !empty ? `<a:lvl1pPr marL="0" indent="0"${centred ? ' algn="ctr"' : ""}><a:buNone/>${ink || bold ? `<a:defRPr sz="${size}"${bold ? ' b="1"' : ""}>${ink ? `<a:solidFill><a:schemeClr val="${ink}"/></a:solidFill>` : ""}</a:defRPr>` : `<a:defRPr sz="${size}"/>`}</a:lvl1pPr>` : ""}</a:lstStyle>${said(lines)}</p:txBody></p:sp>`;
  const title: Place = { type: "title" };
  const layouts: DeckDesign["layouts"] = design?.layouts ?? [
    { type: "title", name: "Title", places: [{ type: "ctrTitle", at: [1524000, 1122363, 9144000, 2387600], size: 6000, anchor: "b", centred: true }, { type: "subTitle", idx: 1, at: [1524000, 3602038, 9144000, 1655762], size: 2400, centred: true }] },
    { type: "obj", name: "Title and Content", places: [title, { idx: 1 }] },
    { type: "twoObj", name: "Two Content", places: [title, { idx: 1, at: [838200, 1825625, 5181600, 4351338] }, { idx: 2, at: [6172200, 1825625, 5181600, 4351338] }] },
    { type: "secHead", name: "Section Header", places: [{ type: "title", at: [831850, 1709738, 10515600, 2852737], size: 6000, anchor: "b" }, { type: "body", idx: 1, at: [831850, 4589463, 10515600, 1500187], size: 2400 }] },
    { type: "blank", name: "Blank", places: [] },
  ];
  const boxes = (places: Place[], empty = false, texts?: string[][]) => places.map((place, i) => box(i + 2, place, empty, texts?.[i])).join("");
  const slides: DeckSlide[] = design?.slides ?? [{ layout: "title", texts: [] }],
    layoutOf = (slide: DeckSlide) => layouts.findIndex((l) => l.type === slide.layout);
  // The slides' ids of their relationships: rId2, and after the theme's rId3.
  const slideRel = (i: number) => `rId${i ? i + 3 : 2}`;
  const ground = (colour: string | undefined) => (colour ? `<p:bg><p:bgPr><a:solidFill><a:schemeClr val="${colour}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>` : "");
  const master = box(2, design?.title ?? { type: "title", at: [838200, 365125, 10515600, 1325563], anchor: "ctr" }) + box(3, design?.body ?? { type: "body", idx: 1, at: [838200, 1825625, 10515600, 4351338] });
  // Five levels with bullets, smaller step by step.
  const outline = `<p:bodyStyle>${(design?.sizes ?? [2800, 2400, 2000, 1800, 1800]).map((size, n) => `<a:lvl${n + 1}pPr marL="${228600 + 457200 * n}" indent="-228600"><a:lnSpc><a:spcPct val="90000"/></a:lnSpc><a:spcBef><a:spcPts val="${n ? 500 : 1000}"/></a:spcBef><a:buFont typeface="Arial"/><a:buChar char="•"/><a:defRPr sz="${size}"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill>${FACE}</a:defRPr></a:lvl${n + 1}pPr>`).join("")}</p:bodyStyle>`;
  const levels = (tag: string, size: number, more = "") => `<p:${tag}><a:lvl1pPr><a:defRPr sz="${size}"${more}><a:solidFill><a:schemeClr val="tx1"/></a:solidFill>${FACE}</a:defRPr></a:lvl1pPr></p:${tag}>`;
  const colours: [string, string][] = [["dk1", "000000"], ["lt1", "FFFFFF"], ["dk2", "44546A"], ["lt2", "E7E6E6"], ["accent1", "4472C4"], ["accent2", "ED7D31"], ["accent3", "A5A5A5"], ["accent4", "FFC000"], ["accent5", "5B9BD5"], ["accent6", "70AD47"], ["hlink", "0563C1"], ["folHlink", "954F72"]].map(([name, value]) => [name, design?.colours[name] ?? value]);
  const face = `<a:latin typeface="Calibri"/><a:ea typeface="${design?.faces.asian ?? ""}"/><a:cs typeface="${design?.faces.complex ?? ""}"/>`,
    fill = `<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>`,
    line = `<a:ln w="6350">${fill}</a:ln>`,
    effect = `<a:effectStyle><a:effectLst/></a:effectStyle>`;
  return [
    [
      "[Content_Types].xml",
      types([
        ["/ppt/presentation.xml", "presentationml.presentation.main"],
        ["/ppt/slideMasters/slideMaster1.xml", "presentationml.slideMaster"],
        ...layouts.map((_, i): [string, string] => [`/ppt/slideLayouts/slideLayout${i + 1}.xml`, "presentationml.slideLayout"]),
        ...slides.map((_, i): [string, string] => [`/ppt/slides/slide${i + 1}.xml`, "presentationml.slide"]),
        ["/ppt/theme/theme1.xml", "theme"],
      ]),
    ],
    ["_rels/.rels", relations([["rId1", "officeDocument", "ppt/presentation.xml"]])],
    ["ppt/_rels/presentation.xml.rels", relations([["rId1", "slideMaster", "slideMasters/slideMaster1.xml"], ["rId2", "slide", "slides/slide1.xml"], ["rId3", "theme", "theme/theme1.xml"], ...slides.slice(1).map((_, i): [string, string, string] => [slideRel(i + 1), "slide", `slides/slide${i + 2}.xml`])])],
    ["ppt/presentation.xml", `<p:presentation ${ns}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="${slideRel(i)}"/>`).join("")}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`],
    ["ppt/slideMasters/_rels/slideMaster1.xml.rels", relations([...layouts.map((_, i): [string, string, string] => [`rId${i + 1}`, "slideLayout", `../slideLayouts/slideLayout${i + 1}.xml`]), ["rIdTheme", "theme", "../theme/theme1.xml"]])],
    [
      "ppt/slideMasters/slideMaster1.xml",
      `<p:sldMaster ${ns}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${group}${master}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst>${layouts.map((_, i) => `<p:sldLayoutId id="${2147483649 + i}" r:id="rId${i + 1}"/>`).join("")}</p:sldLayoutIdLst><p:txStyles>${levels("titleStyle", design?.title.size ?? 4400, design && ' b="1"')}${outline}${levels("otherStyle", 1800)}</p:txStyles></p:sldMaster>`,
    ],
    ...layouts.flatMap(({ type, name, places, ground: own, back }, i): Parts => [
      [`ppt/slideLayouts/_rels/slideLayout${i + 1}.xml.rels`, relations([["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"]])],
      [`ppt/slideLayouts/slideLayout${i + 1}.xml`, `<p:sldLayout ${ns} type="${type}" preserve="1"><p:cSld name="${xmlText(name)}">${ground(own)}<p:spTree>${group}${back ?? ""}${boxes(places)}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`],
    ]),
    ...slides.flatMap((slide, i): Parts => [
      [`ppt/slides/_rels/slide${i + 1}.xml.rels`, relations([["rId1", "slideLayout", `../slideLayouts/slideLayout${layoutOf(slide) + 1}.xml`]])],
      [`ppt/slides/slide${i + 1}.xml`, `<p:sld ${ns}><p:cSld><p:spTree>${group}${boxes(layouts[layoutOf(slide)].places, true, slide.texts)}${slide.more ?? ""}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`],
    ]),
    [
      "ppt/theme/theme1.xml",
      `<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office"><a:themeElements><a:clrScheme name="Office">${colours.map(([name, value]) => `<a:${name}><a:srgbClr val="${value}"/></a:${name}>`).join("")}</a:clrScheme><a:fontScheme name="Office"><a:majorFont>${face}</a:majorFont><a:minorFont>${face}</a:minorFont></a:fontScheme><a:fmtScheme name="Office"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${line.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${effect.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`,
    ],
  ];
};
const odf = (extension: "odt" | "ods" | "odp"): Parts => {
  const NAMES = ["office", "style", "text", "table", "draw", "presentation"] as const;
  const ns = NAMES.map((n) => `xmlns:${n}="urn:oasis:names:tc:opendocument:xmlns:${n === "draw" ? "drawing" : n}:1.0"`).join(" ") + ' xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"';
  const mime = OFFICE_MIMES[extension];
  const body = {
    odt: "<office:text><text:p/></office:text>",
    ods: '<office:spreadsheet><table:table table:name="1"><table:table-column/><table:table-row><table:table-cell/></table:table-row></table:table></office:spreadsheet>',
    odp: '<office:presentation><draw:page draw:name="1" draw:master-page-name="Default"/></office:presentation>',
  }[extension];
  const [width, height, margin] = extension === "odp" ? ["28cm", "15.75cm", "0cm"] : ["21cm", "29.7cm", "2cm"];
  const page = `<style:page-layout style:name="pm1"><style:page-layout-properties fo:page-width="${width}" fo:page-height="${height}" fo:margin-top="${margin}" fo:margin-bottom="${margin}" fo:margin-left="${margin}" fo:margin-right="${margin}" style:print-orientation="${extension === "odp" ? "landscape" : "portrait"}"/></style:page-layout>`;
  return [
    ["content.xml", `<office:document-content ${ns} office:version="1.2"><office:body>${body}</office:body></office:document-content>`],
    ["styles.xml", `<office:document-styles ${ns} office:version="1.2"><office:automatic-styles>${page}</office:automatic-styles><office:master-styles><style:master-page style:name="${extension === "odp" ? "Default" : "Standard"}" style:page-layout-name="pm1"/></office:master-styles></office:document-styles>`],
    [
      "META-INF/manifest.xml",
      `<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:version="1.2" manifest:media-type="${mime}"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/></manifest:manifest>`,
    ],
  ];
};

export type BlankExtension = Extract<OfficeExtension, "docx" | "xlsx" | "pptx" | "odt" | "ods" | "odp">;
export const blankOfficeFile = (extension: BlankExtension): Buffer => packed(extension, extension === "docx" ? docx() : extension === "xlsx" ? xlsx() : extension === "pptx" ? pptx() : odf(extension));
export function packed(extension: BlankExtension, parts: Parts): Buffer {
  const encoder = new TextEncoder();
  const files = parts.map(([name, xml]) => ({ name, data: encoder.encode(XML + xml) }));
  // OpenDocument names its type in the first entry, uncompressed.
  if (extension === "odt" || extension === "ods" || extension === "odp") files.unshift({ name: "mimetype", data: encoder.encode(OFFICE_MIMES[extension]) });
  return Buffer.concat(storedZipParts(files, { paths: true }));
}
