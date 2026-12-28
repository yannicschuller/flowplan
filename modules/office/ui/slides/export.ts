// Writes the deck back into the file it was opened from. The original
// package is the start: a slide nobody touched stays byte for byte, an
// element nobody touched keeps its XML, and a changed one gets only what
// changed. So layouts, animations, transitions, SmartArt, charts, videos,
// comments and everything the editor does not know survive.
import { type XNode, attr, copyNode, deep, escapeXml, find, fragment, isNode, make, named, nodes, num, parseXml, put, setAttr, writeXml } from "./xml";
import { type Rel, Zip, relsOf, resolveTarget } from "./zip";
import { MEDIUM_STYLE, type Opened, type Theme, paraStyle, readRels, relKind, runStyle, writeRels } from "./import";
import { writeTransition } from "./transition";
import { type Cell, type Deck, type El, type Line, type Para, type ParaStyle, type Run, type RunStyle, type FigureEl, type Slide, type TableEl, same, stacked } from "./model";

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";
const TYPE = "application/vnd.openxmlformats-officedocument.presentationml.";
const DRAWN = new Set(["p:sp", "p:pic", "p:cxnSp", "p:graphicFrame", "p:grpSp", "mc:AlternateContent", "p:contentPart"]);
// The order the schema wants for children.
const SP = ["a:xfrm", "a:custGeom", "a:prstGeom", "a:noFill", "a:solidFill", "a:gradFill", "a:blipFill", "a:pattFill", "a:grpFill", "a:ln", "a:effectLst", "a:effectDag", "a:scene3d", "a:sp3d", "a:extLst"];
const FILLS = ["a:noFill", "a:solidFill", "a:gradFill", "a:blipFill", "a:pattFill", "a:grpFill"];
const LN = ["a:noFill", "a:solidFill", "a:gradFill", "a:pattFill", "a:prstDash", "a:custDash", "a:round", "a:bevel", "a:miter", "a:headEnd", "a:tailEnd", "a:extLst"];
const RPR = ["a:ln", ...FILLS, "a:effectLst", "a:effectDag", "a:highlight", "a:uLnTx", "a:uLn", "a:uFillTx", "a:uFill", "a:latin", "a:ea", "a:cs", "a:sym", "a:hlinkClick", "a:hlinkMouseOver", "a:rtl", "a:extLst"];
const PPR = ["a:lnSpc", "a:spcBef", "a:spcAft", "a:buClrTx", "a:buClr", "a:buSzTx", "a:buSzPct", "a:buSzPts", "a:buFontTx", "a:buFont", "a:buNone", "a:buAutoNum", "a:buChar", "a:buBlip", "a:tabLst", "a:defRPr", "a:extLst"];
const TCPR = ["a:lnL", "a:lnR", "a:lnT", "a:lnB", "a:lnTlToBr", "a:lnBlToTr", "a:cell3D", ...FILLS, "a:headers", "a:extLst"];
const SLD = ["p:cSld", "p:clrMapOvr", "mc:AlternateContent", "p:transition", "p:timing", "p:extLst"];

// ---- Values ----
const PLAIN_THEME: Theme = { colours: {}, map: {}, major: "", minor: "", lines: [] };
export function colourXml(value: string): XNode | null {
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex) return make("a:srgbClr", { val: hex[1].toUpperCase() });
  const m = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/.exec(value);
  if (!m) return null;
  const clr = make("a:srgbClr", { val: [m[1], m[2], m[3]].map((n) => (+n).toString(16).padStart(2, "0")).join("").toUpperCase() });
  if (m[4] !== undefined) clr.kids.push(make("a:alpha", { val: Math.round(+m[4] * 100000) }));
  return clr;
}
const fillXml = (value: string): XNode | null => {
  if (value === "none") return make("a:noFill");
  const colour = colourXml(value);
  return colour && make("a:solidFill", {}, colour);
};
function lineXml(line: Line, emu: number, was?: XNode, name = "a:ln"): XNode {
  const ln = was ? copyNode(was) : make(name);
  if (!line) {
    put(ln, make("a:noFill"), LN, FILLS);
    return ln;
  }
  setAttr(ln, "w", Math.round(line.w * emu));
  put(ln, fillXml(line.c), LN, FILLS);
  put(ln, line.d ? make("a:prstDash", { val: line.d }) : null, LN, ["a:prstDash", "a:custDash"]);
  return ln;
}

// ---- Text ----
type Ctx = { emu: number; theme: Theme };
function runProps(run: Run, ctx: Ctx, tag = "a:rPr"): XNode {
  const rPr = run.raw ? fragment(run.raw) : make(tag, { lang: "en-US" });
  rPr.name = tag;
  const was = runStyle(run.raw ? rPr : undefined, ctx);
  const changed = (key: keyof RunStyle) => !same(was[key], run[key]);
  if (changed("s")) setAttr(rPr, "sz", run.s && Math.round(run.s * 100));
  if (changed("b")) setAttr(rPr, "b", run.b === undefined ? undefined : run.b ? 1 : 0);
  if (changed("i")) setAttr(rPr, "i", run.i === undefined ? undefined : run.i ? 1 : 0);
  if (changed("u")) setAttr(rPr, "u", run.u === undefined ? undefined : run.u ? "sng" : "none");
  if (changed("x")) setAttr(rPr, "strike", run.x === undefined ? undefined : run.x ? "sngStrike" : "noStrike");
  if (changed("base")) setAttr(rPr, "baseline", run.base && Math.round(run.base * 1000));
  if (changed("c")) put(rPr, run.c ? fillXml(run.c) : null, RPR, FILLS);
  if (changed("hl")) {
    const colour = run.hl && colourXml(run.hl);
    put(rPr, colour ? make("a:highlight", {}, colour) : null, RPR, ["a:highlight"]);
  }
  if (changed("f")) {
    put(rPr, run.f ? make("a:latin", { typeface: run.f }) : null, RPR, ["a:latin"]);
    put(rPr, run.f ? make("a:cs", { typeface: run.f }) : null, RPR, ["a:cs"]);
  }
  if (!run.href) put(rPr, null, RPR, ["a:hlinkClick"]);
  return rPr;
}
function paraXml(p: Para, ctx: Ctx): XNode {
  const pPr = p.raw ? fragment(p.raw) : make("a:pPr");
  const was = p.raw ? paraStyle(pPr, ctx) : {};
  const changed = (...keys: (keyof ParaStyle)[]) => keys.some((key) => !same(was[key], p[key]));
  if ((num(pPr, "lvl") ?? 0) !== (p.lvl ?? 0)) setAttr(pPr, "lvl", p.lvl || undefined);
  if (changed("al")) setAttr(pPr, "algn", p.al);
  if (changed("ml")) setAttr(pPr, "marL", p.ml === undefined ? undefined : Math.round(p.ml * ctx.emu));
  if (changed("ind")) setAttr(pPr, "indent", p.ind === undefined ? undefined : Math.round(p.ind * ctx.emu));
  if (changed("lh")) put(pPr, p.lh ? make("a:lnSpc", {}, p.lh < 0 ? make("a:spcPts", { val: Math.round(-p.lh * 100) }) : make("a:spcPct", { val: Math.round(p.lh * 100000) })) : null, PPR, ["a:lnSpc"]);
  if (changed("bu", "ch", "nt")) {
    const bullet = p.bu === "none" ? make("a:buNone") : p.bu === "num" ? make("a:buAutoNum", { type: p.nt ?? "arabicPeriod" }) : p.bu === "char" ? make("a:buChar", { char: p.ch ?? "•" }) : null;
    put(pPr, null, PPR, ["a:buNone", "a:buAutoNum", "a:buChar", "a:buBlip", "a:buFont", "a:buFontTx"]);
    if (p.bu === "char") put(pPr, make("a:buFont", { typeface: "Arial" }), PPR);
    put(pPr, bullet, PPR);
  }
  const out = make("a:p");
  if (pPr.attrs.length || pPr.kids.length) out.kids.push(pPr);
  for (const run of p.runs) {
    const props = () => runProps(run, ctx);
    if (run.fld !== undefined) {
      out.kids.push(make("a:fld", { id: "{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}", type: run.fld }, props(), make("a:t", {}, escapeXml(run.t))));
      continue;
    }
    run.t.split("\v").forEach((text, i) => {
      if (i) out.kids.push(make("a:br", {}, props()));
      if (text) out.kids.push(make("a:r", {}, props(), make("a:t", {}, escapeXml(text))));
    });
  }
  // How empty paragraphs look, and what is typed after the last run.
  const last = p.runs.at(-1);
  if (last && !last.t) out.kids.push(runProps(last, ctx, "a:endParaRPr"));
  else if (p.end) out.kids.push(fragment(p.end));
  return out;
}
// The paragraphs of a text body: those that are as they were keep their XML.
function writeParas(body: XNode, paras: Para[], was: Para[] | undefined, ctx: Ctx) {
  const old = named(body, "a:p"),
    known = new Map(was?.map((p, i) => [JSON.stringify(p), old[i]]));
  body.kids = body.kids.filter((k) => !isNode(k) || k.name !== "a:p");
  for (const p of paras.length ? paras : [{ runs: [] }]) {
    const kept = known.get(JSON.stringify(p));
    body.kids.push(kept ? copyNode(kept) : paraXml(p, ctx));
  }
}

// ---- Elements ----
function place(xfrm: XNode, el: El, was: El | undefined, emu: number, turn = true) {
  const set = (tag: string, a: [string, number], b: [string, number], changed: [boolean, boolean]) => {
    let node = find(xfrm, tag);
    const fresh = !node;
    if (!node) put(xfrm, (node = make(tag, { [a[0]]: 0, [b[0]]: 0 })), ["a:off", "a:ext", "a:chOff", "a:chExt"]);
    if (fresh || changed[0]) setAttr(node, a[0], Math.round(a[1] * emu));
    if (fresh || changed[1]) setAttr(node, b[0], Math.round(b[1] * emu));
  };
  set("a:off", ["x", el.x], ["y", el.y], [el.x !== was?.x, el.y !== was?.y]);
  set("a:ext", ["cx", Math.max(0, el.w)], ["cy", Math.max(0, el.h)], [el.w !== was?.w, el.h !== was?.h]);
  if (!turn) return;
  if (el.rot !== was?.rot) setAttr(xfrm, "rot", el.rot ? Math.round(el.rot * 60000) : undefined);
  if (el.fh !== was?.fh) setAttr(xfrm, "flipH", el.fh ? 1 : undefined);
  if (el.fv !== was?.fv) setAttr(xfrm, "flipV", el.fv ? 1 : undefined);
}
const GEOMETRY = ["x", "y", "w", "h", "rot", "fh", "fv"] as const;
// The nodes that carry an element: both branches of an alternative.
const carriers = (node: XNode): XNode[] => (node.name === "mc:AlternateContent" ? nodes(node).flatMap((branch) => nodes(branch).filter((k) => DRAWN.has(k.name))).flatMap(carriers) : [node]);
function movePart(node: XNode, el: El, was: El | undefined, emu: number) {
  if (node.name === "p:graphicFrame") {
    let xfrm = find(node, "p:xfrm");
    if (!xfrm) put(node, (xfrm = make("p:xfrm")), ["p:nvGraphicFramePr", "p:xfrm", "a:graphic"]);
    place(xfrm, el, was, emu, false);
    const picture = find(deep(node, "p:pic")[0], "p:spPr", "a:xfrm");
    if (picture) place(picture, el, was, emu, false);
    return;
  }
  const pr = find(node, node.name === "p:grpSp" ? "p:grpSpPr" : "p:spPr");
  if (!pr) return;
  let xfrm = find(pr, "a:xfrm");
  if (!xfrm) pr.kids.unshift((xfrm = make("a:xfrm")));
  place(xfrm, el, was, emu);
}
function textProps(node: XNode, el: FigureEl, was: Partial<FigureEl>, ctx: Ctx) {
  let body = find(node, "p:txBody");
  if (!body) put(node, (body = make("p:txBody", {}, make("a:bodyPr"), make("a:lstStyle"))), ["p:nvSpPr", "p:spPr", "p:style", "p:txBody", "p:extLst"]);
  if (!same(el.paras, was.paras)) writeParas(body, el.paras ?? [], was.paras, ctx);
  const pr = find(body, "a:bodyPr");
  if (!pr) return;
  if (el.anchor !== was.anchor) setAttr(pr, "anchor", el.anchor);
  if (!same(el.ins, was.ins)) ["lIns", "tIns", "rIns", "bIns"].forEach((key, i) => setAttr(pr, key, el.ins && Math.round(el.ins[i] * ctx.emu)));
  if (el.nowrap !== was.nowrap) setAttr(pr, "wrap", el.nowrap ? "none" : "square");
  // How much smaller the text is shown to fit; PowerPoint reckons anew when
  // it is edited there.
  if (el.scale !== was.scale) put(pr, make("a:normAutofit", { fontScale: el.scale && Math.round(el.scale * 100000) }), ["a:prstTxWarp", "a:normAutofit", "a:scene3d", "a:sp3d", "a:flatTx", "a:extLst"], ["a:noAutofit", "a:normAutofit", "a:spAutoFit"]);
}
const geometryXml = (el: { prst: string; adj?: Record<string, number> }) => make("a:prstGeom", { prst: el.prst }, make("a:avLst", {}, ...Object.entries(el.adj ?? {}).map(([name, val]) => make("a:gd", { name, fmla: `val ${Math.round(val)}` }))));

function cellXml(cell: Cell, was: Cell | undefined, raw: XNode | undefined, ctx: Ctx): XNode {
  const tc = raw ? copyNode(raw) : fragment(`<a:tc><a:txBody><a:bodyPr/><a:lstStyle/></a:txBody><a:tcPr/></a:tc>`);
  setAttr(tc, "gridSpan", cell.cs);
  setAttr(tc, "rowSpan", cell.rs);
  if (!cell.cov) for (const key of ["hMerge", "vMerge"]) setAttr(tc, key, undefined);
  const body = find(tc, "a:txBody");
  if (body && !(was && same(cell.paras, was.paras))) writeParas(body, cell.paras, was?.paras, ctx);
  if (cell.fill !== was?.fill) {
    let pr = find(tc, "a:tcPr");
    if (!pr) put(tc, (pr = make("a:tcPr")), ["a:txBody", "a:tcPr", "a:extLst"]);
    put(pr, cell.fill ? fillXml(cell.fill) : null, TCPR, FILLS);
  }
  return tc;
}
function tableXml(tbl: XNode, el: TableEl, was: TableEl | undefined, ctx: Ctx) {
  const oldRows = named(tbl, "a:tr"),
    oldCols = named(find(tbl, "a:tblGrid"), "a:gridCol");
  const from = (cell: Cell | undefined) => cell?.src?.split(",").map(Number) ?? [];
  const props = find(tbl, "a:tblPr");
  if (props && el.hdr !== was?.hdr) setAttr(props, "firstRow", el.hdr ? 1 : undefined);
  if (props && el.band !== was?.band) setAttr(props, "bandRow", el.band ? 1 : undefined);
  const usedCols = new Set<number>(),
    usedRows = new Set<number>();
  const grid = el.cols.map((w, c) => {
    const at = el.rows.map((r) => from(r.cells[c])[1]).find((n) => n !== undefined && oldCols[n]);
    const fresh = at === undefined || usedCols.has(at);
    if (!fresh) usedCols.add(at);
    const col = fresh ? make("a:gridCol") : copyNode(oldCols[at]);
    if (fresh || was?.cols[at] !== w) setAttr(col, "w", Math.round(w * ctx.emu));
    return col;
  });
  const rows = el.rows.map((row) => {
    const at = row.cells.map((cell) => from(cell)[0]).find((n) => n !== undefined && oldRows[n]);
    const fresh = at === undefined || usedRows.has(at);
    if (!fresh) usedRows.add(at);
    const tr = fresh ? make("a:tr") : copyNode(oldRows[at]);
    if (fresh || was?.rows[at]?.h !== row.h) setAttr(tr, "h", Math.round(row.h * ctx.emu));
    const cells = row.cells.map((cell) => {
      const [r, c] = from(cell);
      return cellXml(cell, was?.rows[r]?.cells[c], named(oldRows[r], "a:tc")[c], ctx);
    });
    tr.kids = [...cells, ...nodes(tr).filter((k) => k.name !== "a:tc")];
    return tr;
  });
  tbl.kids = [...nodes(tbl).filter((k) => k.name === "a:tblPr"), make("a:tblGrid", {}, ...grid), ...rows];
}

// What differs from the element as it was opened, into its XML.
function change(raw: XNode, el: El, was: El, ctx: Ctx): XNode {
  let node = copyNode(raw);
  const { emu } = ctx;
  const now = new Map(Object.entries(el)),
    before = new Map(Object.entries(was));
  const differs = (...keys: string[]) => keys.some((k) => !same(now.get(k), before.get(k)));
  // An alternative whose contents change is only the part that was edited.
  if (node.name === "mc:AlternateContent" && el.kind === "shape" && differs("paras", "fill", "line", "prst", "anchor")) node = carriers(node).at(-1) ?? node;
  if (differs(...GEOMETRY)) for (const part of carriers(node)) movePart(part, el, was, emu);
  if (el.kind === "shape" && was.kind === "shape" && node.name === "p:sp") {
    const pr = find(node, "p:spPr");
    if (pr) {
      if (differs("prst", "adj")) put(pr, geometryXml(el), SP, ["a:prstGeom", "a:custGeom"]);
      if (differs("fill")) put(pr, fillXml(el.fill), SP, FILLS);
      if (differs("line")) put(pr, lineXml(el.line, emu, find(pr, "a:ln")), SP);
    }
    if (differs("paras", "anchor", "ins", "nowrap", "scale")) textProps(node, el, was, ctx);
  }
  if (el.kind === "line" && differs("line", "head", "tail")) {
    const pr = find(node, "p:spPr");
    if (pr) {
      const ln = lineXml(el.line, emu, find(pr, "a:ln"));
      put(ln, el.head ? make("a:headEnd", { type: el.head }) : null, LN, ["a:headEnd"]);
      put(ln, el.tail ? make("a:tailEnd", { type: el.tail }) : null, LN, ["a:tailEnd"]);
      put(pr, ln, SP);
    }
  }
  if (el.kind === "image" && was.kind === "image" && differs("alt")) for (const nv of deep(node, "p:cNvPr").slice(0, 1)) setAttr(nv, "descr", el.alt);
  if (el.kind === "table" && was.kind === "table" && differs("cols", "rows", "hdr", "band")) {
    const tbl = find(node, "a:graphic", "a:graphicData", "a:tbl");
    if (tbl) tableXml(tbl, el, was, ctx);
  }
  return node;
}

// An element that was made here.
function create(el: El, ctx: Ctx, places: FigureEl[], picture: (key: string) => string | null): XNode | null {
  const { emu } = ctx,
    xfrm = make("a:xfrm");
  place(xfrm, el, undefined, emu);
  const names = (kind: string, ...rest: XNode[]) => make(`p:nv${kind}Pr`, {}, make("p:cNvPr", { id: 0, name: el.name || el.kind }), ...rest);
  if (el.kind === "shape") {
    const pattern = el.ph && places.find((p) => p.ph?.type === el.ph!.type && p.ph?.idx === el.ph!.idx);
    if (pattern) {
      const spPr = make("p:spPr");
      if (GEOMETRY.some((k) => el[k] !== pattern[k])) spPr.kids.push(xfrm);
      const node = make("p:sp", {}, names("Sp", make("p:cNvSpPr", {}, make("a:spLocks", { noGrp: 1 })), make("p:nvPr", {}, make("p:ph", { type: el.ph!.type === "body" && el.ph!.idx !== undefined ? undefined : el.ph!.type, idx: el.ph!.idx }))), spPr);
      // As the layout writes it: a place for anything has no type.
      if (el.ph!.type === "body" && !pattern.ph?.type) setAttr(deep(node, "p:ph")[0], "type", undefined);
      if (el.fill !== pattern.fill) put(spPr, fillXml(el.fill), SP, FILLS);
      if (!same(el.line, pattern.line)) put(spPr, lineXml(el.line, emu), SP);
      textProps(node, { ...el, paras: el.paras ?? [] }, { ...pattern, paras: undefined }, ctx);
      return node;
    }
    const style = el.box ? [] : [fragment(`<p:style><a:lnRef idx="0"><a:schemeClr val="accent1"/></a:lnRef><a:fillRef idx="0"><a:schemeClr val="accent1"/></a:fillRef><a:effectRef idx="0"><a:schemeClr val="accent1"/></a:effectRef><a:fontRef idx="minor"><a:schemeClr val="lt1"/></a:fontRef></p:style>`)];
    const spPr = make("p:spPr", {}, xfrm, geometryXml(el));
    put(spPr, fillXml(el.fill) ?? make("a:noFill"), SP);
    put(spPr, lineXml(el.line, emu), SP);
    const node = make("p:sp", {}, names("Sp", make("p:cNvSpPr", { txBox: el.box ? 1 : undefined }), make("p:nvPr")), spPr, ...style);
    textProps(node, { ...el, paras: el.paras ?? [] }, {}, ctx);
    return node;
  }
  if (el.kind === "image") {
    const rel = picture(el.src2);
    if (!rel) return null;
    const names2 = names("Pic", make("p:cNvPicPr", {}, make("a:picLocks", { noChangeAspect: 1 })), make("p:nvPr"));
    setAttr(find(names2, "p:cNvPr")!, "descr", el.alt);
    return make("p:pic", {}, names2, make("p:blipFill", {}, make("a:blip", { "r:embed": rel }), make("a:stretch", {}, make("a:fillRect"))), make("p:spPr", {}, xfrm, make("a:prstGeom", { prst: "rect" }, make("a:avLst"))));
  }
  if (el.kind === "line") {
    const ln = lineXml(el.line, emu);
    if (el.head) put(ln, make("a:headEnd", { type: el.head }), LN);
    if (el.tail) put(ln, make("a:tailEnd", { type: el.tail }), LN);
    return make("p:cxnSp", {}, names("CxnSp", make("p:cNvCxnSpPr"), make("p:nvPr")), make("p:spPr", {}, xfrm, geometryXml(el), ln));
  }
  if (el.kind === "table") {
    const tbl = make("a:tbl", {}, make("a:tblPr", { firstRow: el.hdr ? 1 : undefined, bandRow: el.band ? 1 : undefined }, make("a:tableStyleId", {}, MEDIUM_STYLE)));
    tableXml(tbl, el, { ...el, cols: [], rows: [] }, ctx);
    const frame = make("p:xfrm", {}, ...xfrm.kids);
    return make("p:graphicFrame", {}, names("GraphicFrame", make("p:cNvGraphicFramePr", {}, make("a:graphicFrameLocks", { noGrp: 1 })), make("p:nvPr")), frame, make("a:graphic", {}, make("a:graphicData", { uri: "http://schemas.openxmlformats.org/drawingml/2006/table" }, tbl)));
  }
  return null;
}

// Animations of shapes that are gone: only those, not the slide's others.
function dropAnimations(root: XNode, ids: Set<string>) {
  const timing = find(root, "p:timing");
  if (!timing) return;
  const gone = (node: XNode) => deep(node, "p:spTgt").some((t) => !ids.has(attr(t, "spid") ?? ""));
  if (!gone(timing) && !deep(timing, "p:bldLst").some((b) => nodes(b).some((k) => !ids.has(attr(k, "spid") ?? "")))) return;
  const prune = (node: XNode) => {
    node.kids = node.kids.filter((kid) => {
      if (!isNode(kid)) return true;
      if (kid.name === "p:bldLst") {
        kid.kids = nodes(kid).filter((b) => ids.has(attr(b, "spid") ?? ""));
        return kid.kids.length > 0;
      }
      const inner = deep(kid, "p:par").length > 0;
      if (/^p:(par|audio|video|cmd|set|anim\w*)$/.test(kid.name) && !inner && gone(kid)) return false;
      prune(kid);
      return !(kid.name === "p:par" && inner && !nodes(find(kid, "p:cTn", "p:childTnLst")).length) && !(kid.name === "p:seq" && !nodes(find(kid, "p:cTn", "p:childTnLst")).length);
    });
  };
  prune(timing);
  if (gone(timing) || !deep(timing, "p:spTgt").length) root.kids = root.kids.filter((k) => k !== timing);
}

// ---- The package ----
export type Media = (key: string) => { data: Uint8Array; type: string } | null | undefined;
const MIME = new Map([["image/png", "png"], ["image/jpeg", "jpeg"], ["image/gif", "gif"], ["image/webp", "webp"], ["image/svg+xml", "svg"], ["image/bmp", "bmp"]]);
// The parts a copied element needs for itself; everything else is shared.
const SHARED = /^(image|media|video|audio|hyperlink|slide|slideLayout|slideMaster|theme|comments|tags)$/;

export async function writePptx(opened: Pick<Opened, "zip" | "deck" | "emu" | "themes">, deck: Deck, media: Media): Promise<Blob> {
  const { emu, deck: base } = opened,
    zip = opened.zip.copy();
  if (same(base.slides, deck.slides) && base.slides.some((s) => s.src)) return await zip.write();
  const contents = parseXml((await zip.text("[Content_Types].xml")) ?? "").root;
  const addType = (part: string, type: string) => {
    contents.kids = nodes(contents).filter((k) => attr(k, "PartName") !== `/${part}`);
    contents.kids.push(make("Override", { PartName: `/${part}`, ContentType: type }));
  };
  const typeOf = (part: string) => attr(nodes(contents).find((k) => attr(k, "PartName")?.toLowerCase() === `/${part}`.toLowerCase()), "ContentType");
  const addDefault = (extension: string, type: string) => {
    if (!nodes(contents).some((k) => attr(k, "Extension")?.toLowerCase() === extension)) contents.kids.unshift(make("Default", { Extension: extension, ContentType: type }));
  };
  const free = (dir: string, stem: string, extension: string) => {
    for (let n = 1; ; n++) if (!zip.has(`${dir}${stem}${n}.${extension}`)) return `${dir}${stem}${n}.${extension}`;
  };
  // Every part that hangs from the package.
  const reachable = async () => {
    const seen = new Set<string>(),
      queue = [""];
    for (let part; (part = queue.pop()) !== undefined; )
      for (const rel of await readRels(zip, part)) {
        if (rel.external || seen.has(rel.target) || !zip.has(rel.target)) continue;
        seen.add(rel.target);
        queue.push(rel.target);
      }
    return seen;
  };
  const before = await reachable();
  const main = (await readRels(zip, "")).find((r) => relKind(r) === "officeDocument")?.target ?? "ppt/presentation.xml";
  const presentation = parseXml((await zip.text(main))!);
  let mainRels = await readRels(zip, main);

  const sources = new Map<string, { root: XNode; head: string; rels: Rel[] }>();
  const source = async (part: string) => {
    let found = sources.get(part);
    if (!found) sources.set(part, (found = { ...parseXml((await zip.text(part)) ?? ""), rels: await readRels(zip, part) }));
    return found;
  };
  const baseSlides = new Map(base.slides.map((s) => [s.src, s]));
  const baseEls = new Map(base.slides.flatMap((s) => s.els.map((e) => [e.src, e] as const)));
  const rawOf = async (src: string) => {
    const [part, index] = src.split("#");
    return nodes(find((await source(part)).root, "p:cSld", "p:spTree"))[+index];
  };
  // A part and what belongs to it alone, once more.
  const again = async (part: string): Promise<string> => {
    const m = /^(.*\/)([^/]*?)(\d*)\.(\w+)$/.exec(part);
    const to = m ? free(m[1], `${m[2]}c`, m[4]) : `${part}c`;
    zip.link(part, to);
    const type = typeOf(part);
    if (type) addType(to, type);
    const rels = await readRels(zip, part);
    if (rels.length) {
      for (const rel of rels) if (!rel.external && !SHARED.test(relKind(rel)) && zip.has(rel.target)) rel.target = await again(rel.target);
      zip.set(relsOf(to), writeRels(rels));
    }
    return to;
  };
  // How often an element of the file is in the deck: its charts belong to
  // the first one, the others get their own.
  const claimed = new Set<string>();
  const touched = (slide: Slide) => {
    const was = baseSlides.get(slide.src);
    return !was || !same(was, slide);
  };
  for (const slide of deck.slides) if (!touched(slide)) for (const el of slide.els) if (el.src) claimed.add(el.src);

  const keepsSlides = new Set(deck.slides.map((s) => s.src).filter(Boolean));
  const goneParts = new Set(base.slides.map((s) => s.src!).filter((src) => src && !keepsSlides.has(src)));
  const written: { slide: Slide; part: string }[] = [];

  for (const slide of deck.slides) {
    const was = baseSlides.get(slide.src);
    const linksToGone = async (part: string) => (await readRels(zip, part)).some((r) => relKind(r) === "slide" && goneParts.has(r.target));
    if (was && slide.src && !touched(slide) && !(await linksToGone(slide.src))) {
      written.push({ slide, part: slide.src });
      continue;
    }
    const pattern = slide.src ?? slide.from;
    const part = slide.src ?? free("ppt/slides/", "slide", "xml");
    const layout = deck.layouts.find((l) => l.id === slide.layout);
    const from = pattern ? await source(pattern) : null;
    const root = from ? copyNode(from.root) : fragment(`<p:sld ${NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`);
    // A slide of its own keeps its relationships, a copy takes the layout's
    // and gets the others with the elements that need them.
    const rels: Rel[] = slide.src && from ? from.rels.map((r) => ({ ...r })) : [{ id: "rId1", type: `${REL}slideLayout`, target: slide.layout, external: false }];
    const addRel = (rel: Omit<Rel, "id">) => {
      const known = rels.find((r) => r.type === rel.type && r.target === rel.target && r.external === rel.external);
      if (known) return known.id;
      let n = rels.length + 1;
      while (rels.some((r) => r.id === `rId${n}`)) n++;
      rels.push({ ...rel, id: `rId${n}` });
      return `rId${n}`;
    };
    // The relationships an element of another place needs here.
    const bring = async (node: XNode, origin: string, own: boolean) => {
      const there = (await source(origin)).rels;
      const visit = async (n: XNode) => {
        for (const pair of n.attrs) {
          if (!pair[0].startsWith("r:") || !pair[1]) continue;
          const rel = there.find((r) => r.id === pair[1]);
          if (!rel) continue;
          const shared = rel.external || SHARED.test(relKind(rel));
          if (own && shared) continue;
          const target = shared ? rel.target : await again(rel.target);
          pair[1] = addRel({ ...rel, target });
          // A diagram's data names the drawing kept beside it by its
          // relationship, too.
          if (pair[0] !== "r:dm") continue;
          const data = (await zip.text(target)) ?? "",
            drawing = there.find((r) => r.id === /\brelId="([^"]+)"/.exec(data)?.[1] && relKind(r) === "diagramDrawing");
          if (drawing) {
            const id = addRel({ ...drawing, target: await again(drawing.target) });
            zip.set(target, data.replace(/\brelId="[^"]+"/, () => `relId="${id}"`));
          }
        }
        for (const kid of nodes(n)) await visit(kid);
      };
      await visit(node);
    };
    const picture = (key: string) => {
      const found = media(key),
        extension = found && MIME.get(found.type);
      if (!found || !extension) return null;
      const target = `ppt/media/flowplan-${key.replace(/^\w+:/, "").replace(/[^\w-]/g, "")}.${extension}`;
      if (!zip.has(target)) zip.set(target, found.data);
      addDefault(extension, found.type);
      return addRel({ type: `${REL}image`, target, external: false });
    };
    const tree = find(root, "p:cSld", "p:spTree")!;
    const drawn: XNode[] = [];
    for (const el of stacked(slide.els)) {
      const origin = el.src?.split("#")[0],
        raw = el.src && (await rawOf(el.src)),
        old = el.src && baseEls.get(el.src);
      let node: XNode | null;
      if (raw && old && origin) {
        const look = (e: El) => ({ ...e, id: "", z: 0 });
        const plain = el.kind === "group" ? GEOMETRY.every((k) => el[k] === old[k]) : same(look(el), look(old));
        node = plain ? copyNode(raw) : change(raw, el, old, { emu, theme: opened.themes.get(origin) ?? PLAIN_THEME });
        const first = !claimed.has(el.src!);
        claimed.add(el.src!);
        if (origin !== part || !first) await bring(node, origin, origin === part);
      } else node = create(el, { emu, theme: PLAIN_THEME }, layout?.places ?? [], picture);
      if (node) drawn.push(node);
    }
    tree.kids = [...tree.kids.filter((k) => isNode(k) && !DRAWN.has(k.name) && k.name !== "p:extLst"), ...drawn, ...named(tree, "p:extLst")];
    // Every shape its own number; the first with a number keeps it, because
    // animations and connectors name it.
    const taken = new Set<string>(["1"]);
    const all = deep(tree, "p:cNvPr").slice(find(tree, "p:nvGrpSpPr") ? 1 : 0);
    let next = Math.max(1, ...all.map((n) => num(n, "id") ?? 0));
    for (const n of all) {
      const id = attr(n, "id") ?? "0";
      if (id === "0" || taken.has(id)) setAttr(n, "id", ++next);
      taken.add(attr(n, "id")!);
    }
    for (const tag of ["a:stCxn", "a:endCxn"]) for (const holder of deep(tree, "p:cNvCxnSpPr")) holder.kids = holder.kids.filter((k) => !isNode(k) || k.name !== tag || taken.has(attr(k, "id") ?? ""));
    dropAnimations(root, taken);
    const model = baseSlides.get(pattern);
    if (slide.bg !== model?.bg) {
      const fill = slide.bg ? fillXml(slide.bg) : null;
      put(find(root, "p:cSld")!, fill && make("p:bg", {}, make("p:bgPr", {}, fill, make("a:effectLst"))), ["p:bg", "p:spTree"], ["p:bg"]);
    } else if (!slide.src && pattern) {
      const bg = find(root, "p:cSld", "p:bg");
      if (bg) await bring(bg, pattern, false);
    }
    if (!!slide.hidden !== !!model?.hidden) setAttr(root, "show", slide.hidden ? 0 : undefined);
    // Nothing said (a deck from before Flowplan knew them, too): as it is.
    if (slide.tr && !same(slide.tr, model?.tr)) writeTransition(root, slide.tr);
    // Links to slides that are gone.
    const dead = new Set(rels.filter((r) => relKind(r) === "slide" && goneParts.has(r.target)).map((r) => r.id));
    if (dead.size) {
      const unlink = (n: XNode) => {
        n.kids = n.kids.filter((k) => !isNode(k) || !k.name.startsWith("a:hlink") || !dead.has(attr(k, "r:id") ?? ""));
        nodes(n).forEach(unlink);
      };
      unlink(root);
    }
    // What a copied slide's transition or controls refer to.
    if (!slide.src && pattern) for (const kid of nodes(root)) if (kid.name !== "p:cSld") await bring(kid, pattern, false);
    if (!slide.src) root.kids = root.kids.filter((k) => !isNode(k) || k.name !== "p:extLst");
    root.kids = [...nodes(root)].sort((a, b) => SLD.indexOf(a.name) - SLD.indexOf(b.name));

    let list = rels.filter((r) => !dead.has(r.id));
    if (slide.notes !== (slide.src ? (was?.notes ?? "") : "")) {
      const known = slide.src ? list.find((r) => relKind(r) === "notesSlide")?.target : undefined;
      if (known) await patchNotes(known, slide.notes);
      else if (slide.notes) list = [...list, { id: `rIdNotes${list.length}`, type: `${REL}notesSlide`, target: await newNotes(part, slide.notes), external: false }];
    }
    zip.set(part, (from?.head || HEAD) + writeXml(root));
    zip.set(relsOf(part), writeRels(list));
    if (!slide.src) addType(part, `${TYPE}slide+xml`);
    written.push({ slide, part });
  }

  function notesParas(text: string) {
    return text.split("\n").map((line) => make("a:p", {}, ...(line ? [make("a:r", {}, make("a:rPr", { lang: "en-US" }), make("a:t", {}, escapeXml(line)))] : [])));
  }
  async function patchNotes(part: string, text: string) {
    const { head, root } = parseXml((await zip.text(part)) ?? "");
    const body = named(find(root, "p:cSld", "p:spTree"), "p:sp").find((sp) => deep(sp, "p:ph").some((ph) => attr(ph, "type") === "body" || (attr(ph, "type") === undefined && attr(ph, "idx") !== undefined)));
    const txBody = find(body, "p:txBody");
    if (!txBody) return;
    txBody.kids = [...nodes(txBody).filter((k) => k.name !== "a:p"), ...notesParas(text)];
    zip.set(part, head + writeXml(root));
  }
  async function newNotes(slidePart: string, text: string): Promise<string> {
    const master = await notesMaster();
    const part = free("ppt/notesSlides/", "notesSlide", "xml");
    const root = fragment(`<p:notes ${NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/></p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`);
    deep(root, "p:txBody")[0].kids.push(...notesParas(text));
    zip.set(part, HEAD + writeXml(root));
    zip.set(relsOf(part), writeRels([{ id: "rId1", type: `${REL}notesMaster`, target: master, external: false }, { id: "rId2", type: `${REL}slide`, target: slidePart, external: false }]));
    addType(part, `${TYPE}notesSlide+xml`);
    return part;
  }
  async function notesMaster(): Promise<string> {
    const known = mainRels.find((r) => relKind(r) === "notesMaster")?.target;
    if (known) return known;
    const part = "ppt/notesMasters/notesMaster1.xml";
    const sized = find(presentation.root, "p:notesSz"),
      w = num(sized, "cx") || 6858000,
      h = num(sized, "cy") || 9144000;
    const slot = (id: number, type: string, idx: string, y: number, height: number, rest: string) =>
      `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${type}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="${type}" ${idx}/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="${Math.round(w * 0.1)}" y="${Math.round(h * y)}"/><a:ext cx="${Math.round(w * 0.8)}" cy="${Math.round(h * height)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>${rest}</p:sp>`;
    zip.set(
      part,
      `${HEAD}<p:notesMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${slot(2, "sldImg", 'idx="2"', 0.12, 0.34, "")}${slot(3, "body", 'sz="quarter" idx="3"', 0.48, 0.4, '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr lvl="0"/></a:p></p:txBody>')}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:notesStyle><a:lvl1pPr marL="0" algn="l"><a:defRPr sz="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr></p:notesStyle></p:notesMaster>`,
    );
    addType(part, `${TYPE}notesMaster+xml`);
    const slideMaster = mainRels.find((r) => relKind(r) === "slideMaster")?.target ?? "",
      theme = (await readRels(zip, slideMaster)).find((r) => relKind(r) === "theme")?.target;
    const rels: Rel[] = [];
    if (theme) {
      const copy = free("ppt/theme/", "theme", "xml");
      zip.link(theme, copy);
      addType(copy, "application/vnd.openxmlformats-officedocument.theme+xml");
      rels.push({ id: "rId1", type: `${REL}theme`, target: copy, external: false });
    }
    zip.set(relsOf(part), writeRels(rels));
    mainRels = [...mainRels, { id: "rIdNotesMaster", type: `${REL}notesMaster`, target: part, external: false }];
    put(presentation.root, make("p:notesMasterIdLst", {}, make("p:notesMasterId", { "r:id": "rIdNotesMaster" })), ["p:sldMasterIdLst", "p:notesMasterIdLst", "p:handoutMasterIdLst", "p:sldIdLst", "p:sldSz", "p:notesSz"]);
    return part;
  }

  // The list of slides, the sections and the custom shows.
  const listed = named(find(presentation.root, "p:sldIdLst"), "p:sldId");
  let nextId = Math.max(255, ...listed.map((s) => num(s, "id") ?? 0));
  const entries = written.map(({ part }) => {
    const rel = mainRels.find((r) => relKind(r) === "slide" && r.target === part),
      known = rel && listed.find((s) => attr(s, "r:id") === rel.id);
    if (known) return known;
    const id = `rIdSlide${++nextId}`;
    mainRels = [...mainRels, { id, type: `${REL}slide`, target: part, external: false }];
    return make("p:sldId", { id: nextId, "r:id": id });
  });
  put(presentation.root, make("p:sldIdLst", {}, ...entries), ["p:sldMasterIdLst", "p:notesMasterIdLst", "p:handoutMasterIdLst", "p:sldIdLst", "p:sldSz", "p:notesSz"]);
  mainRels = mainRels.filter((r) => relKind(r) !== "slide" || !goneParts.has(r.target));
  const ids = entries.map((e) => attr(e, "id")!);
  const sections = deep(presentation.root, "p14:sectionLst")[0];
  if (sections) {
    const lists = named(sections, "p14:section").map((s) => {
      let list = find(s, "p14:sldIdLst");
      if (!list) s.kids.unshift((list = make("p14:sldIdLst")));
      return list;
    });
    const home = new Map(lists.flatMap((list) => nodes(list).map((s) => [attr(s, "id")!, list] as const)));
    let at = lists[0];
    const filled = new Map<XNode, XNode[]>(lists.map((l) => [l, []]));
    for (const id of ids) {
      at = home.get(id) ?? at;
      filled.get(at)?.push(make("p14:sldId", { id }));
    }
    for (const [list, kids] of filled) list.kids = kids;
  }
  for (const list of deep(presentation.root, "p:sldLst")) list.kids = nodes(list).filter((s) => mainRels.some((r) => r.id === attr(s, "r:id")));
  zip.set(main, (presentation.head || HEAD) + writeXml(presentation.root));
  zip.set(relsOf(main), writeRels(mainRels));

  // A signature is no longer true for a changed file.
  const top = await readRels(zip, "");
  if (top.some((r) => /digital-signature/.test(r.type))) zip.set("_rels/.rels", writeRels(top.filter((r) => !/digital-signature/.test(r.type))));
  const after = await reachable();
  for (const part of before)
    if (!after.has(part)) {
      zip.delete(part);
      zip.delete(relsOf(part));
    }
  contents.kids = nodes(contents).filter((k) => k.name !== "Override" || zip.has(resolveTarget(attr(k, "PartName") ?? "", "")));
  zip.set("[Content_Types].xml", HEAD + writeXml(contents));
  return await zip.write();
}
export { Zip };
