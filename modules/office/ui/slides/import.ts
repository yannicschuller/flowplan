// Opens a pptx for the editor. The library (Slidewise) reads the package:
// places, pictures, free shapes, tables, charts. Which text looks how comes
// from here, because it needs the levels of layout and master: a run only
// carries what it sets itself, so saving changes only that.
//
// The library sees a prepared copy of the package, never the one that is
// saved: placeholders without a type get the one the standard gives them
// (otherwise the content of a "Title and Content" slide is missing), the
// alternative of an extension stands in for it, SmartArt is replaced by the
// drawing PowerPoint keeps beside it, and one more slide per layout shows
// what new slides of that layout look like.
import type { Deck as LibraryDeck, SlideElement } from "@textcortex/slidewise";
import { type XNode, attr, copyNode, deep, find, fragment, isNode, isOn, make, named, nodes, num, parseXml, setAttr, textOf, writeXml } from "./xml";
import { Zip, type Rel, relsOf, resolveTarget } from "./zip";
import { readTransition } from "./transition";
import { ALIGNS } from "./model";
import type { Cell, Deck, El, Layout, Level, Line, Para, ParaStyle, Run, RunStyle, FigureEl, Slide, TableLook } from "./model";

// ---- Relationships ----
const RELS = "http://schemas.openxmlformats.org/package/2006/relationships";
export async function readRels(zip: Zip, part: string): Promise<Rel[]> {
  const text = await zip.text(relsOf(part));
  if (!text) return [];
  return named(parseXml(text).root, "Relationship").map((r) => ({ id: attr(r, "Id") ?? "", type: attr(r, "Type") ?? "", target: attr(r, "TargetMode") === "External" ? (attr(r, "Target") ?? "") : resolveTarget(attr(r, "Target") ?? "", part), external: attr(r, "TargetMode") === "External" }));
}
export const writeRels = (rels: Rel[]) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${writeXml(make("Relationships", { xmlns: RELS }, ...rels.map((r) => make("Relationship", { Id: r.id, Type: r.type, Target: r.external ? r.target : `/${r.target}`, TargetMode: r.external ? "External" : undefined }))))}`;
export const relKind = (rel: Rel) => rel.type.slice(rel.type.lastIndexOf("/") + 1);
const one = (rels: Rel[], kind: string) => rels.find((r) => relKind(r) === kind && !r.external)?.target;

// ---- Colours ----
export type Theme = { colours: Record<string, string>; map: Record<string, string>; major: string; minor: string; lines: number[]; fills?: XNode[]; grounds?: XNode[] };
const PRESET = new Map(Object.entries({ black: "000000", white: "ffffff", red: "ff0000", green: "008000", blue: "0000ff", yellow: "ffff00", orange: "ffa500", gray: "808080", grey: "808080", lightGray: "d3d3d3", darkGray: "a9a9a9", cyan: "00ffff", magenta: "ff00ff", purple: "800080", navy: "000080", teal: "008080", maroon: "800000", silver: "c0c0c0", lime: "00ff00" }));
const clamp = (n: number) => Math.min(1, Math.max(0, n));
function toHsl(r: number, g: number, b: number) {
  const max = Math.max(r, g, b),
    min = Math.min(r, g, b),
    l = (max + min) / 2,
    d = max - min;
  if (!d) return [0, 0, l];
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, d / (l > 0.5 ? 2 - max - min : max + min), l];
}
function fromHsl(h: number, s: number, l: number) {
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s,
    p = 2 * l - q;
  return [h + 1 / 3, h, h - 1 / 3].map((t) => {
    t = (t + 1) % 1;
    return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p;
  });
}
const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const gamma = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const COLOURS = ["a:srgbClr", "a:schemeClr", "a:sysClr", "a:prstClr", "a:scrgbClr", "a:hslClr"];
// The colour in a node (a:solidFill, a:fontRef, a:gs …).
export function colourIn(node: XNode | undefined, theme: Theme, own?: string): string | undefined {
  const c = nodes(node).find((k) => COLOURS.includes(k.name));
  if (!c) return undefined;
  const value = attr(c, "val") ?? "";
  let hex: string | undefined;
  if (c.name === "a:srgbClr") hex = value;
  else if (c.name === "a:sysClr") hex = attr(c, "lastClr") ?? (value === "window" ? "ffffff" : "000000");
  else if (c.name === "a:prstClr") hex = PRESET.get(value) ?? PRESET.get(value.replace(/^(dk|lt|med)/, "")) ?? "808080";
  else if (c.name === "a:schemeClr") hex = value === "phClr" ? own?.replace("#", "") : theme.colours[theme.map[value] ?? value];
  let rgb = hex ? [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) : undefined;
  if (c.name === "a:scrgbClr") rgb = ["r", "g", "b"].map((k) => gamma(clamp((num(c, k) ?? 0) / 100000)));
  if (c.name === "a:hslClr") rgb = fromHsl((num(c, "hue") ?? 0) / 21600000, (num(c, "sat") ?? 0) / 100000, (num(c, "lum") ?? 0) / 100000);
  if (!rgb || rgb.some(Number.isNaN)) return undefined;
  let alpha = 1;
  for (const change of nodes(c)) {
    const v = (num(change, "val") ?? 100000) / 100000;
    if (change.name === "a:alpha") alpha = v;
    else if (change.name === "a:tint") rgb = rgb.map((x) => gamma(clamp(linear(x) * v + 1 - v)));
    else if (change.name === "a:shade") rgb = rgb.map((x) => gamma(clamp(linear(x) * v)));
    else if (/^a:(lum|sat)(Mod|Off)$/.test(change.name)) {
      const hsl = toHsl(rgb[0], rgb[1], rgb[2]),
        at = change.name.startsWith("a:lum") ? 2 : 1;
      hsl[at] = clamp(change.name.endsWith("Mod") ? hsl[at] * v : hsl[at] + v);
      rgb = fromHsl(hsl[0], hsl[1], hsl[2]);
    }
  }
  const bytes = rgb.map((x) => Math.round(clamp(x) * 255));
  return alpha >= 1 ? `#${bytes.map((b) => b.toString(16).padStart(2, "0")).join("")}` : `rgba(${bytes.join(", ")}, ${+alpha.toFixed(3)})`;
}
// A fill as CSS; undefined when the node says nothing about it. Pictures are
// "picture", their data comes from the library.
export function fillIn(node: XNode | undefined, theme: Theme, own?: string): string | undefined {
  if (find(node, "a:noFill")) return "none";
  const solid = find(node, "a:solidFill");
  if (solid) return colourIn(solid, theme, own);
  if (find(node, "a:blipFill")) return "picture";
  const grad = find(node, "a:gradFill");
  if (grad) {
    const stops = named(find(grad, "a:gsLst"), "a:gs")
      .map((g) => ({ at: (num(g, "pos") ?? 0) / 1000, c: colourIn(g, theme, own) }))
      .filter((g) => g.c)
      .sort((a, b) => a.at - b.at);
    if (!stops.length) return undefined;
    const list = stops.map((g) => `${g.c} ${+g.at.toFixed(2)}%`).join(", ");
    return find(grad, "a:path") ? `radial-gradient(circle, ${list})` : `linear-gradient(${+(90 + (num(find(grad, "a:lin"), "ang") ?? 0) / 60000).toFixed(2)}deg, ${list})`;
  }
  const pattern = find(node, "a:pattFill");
  return pattern && colourIn(find(pattern, "a:fgClr"), theme, own);
}

// The theme's fill a shape's style names, in the shape's colour.
function styleFill(ref: XNode | undefined, theme: Theme): string | undefined {
  const idx = num(ref, "idx") ?? 0,
    own = idx ? colourIn(ref, theme) : undefined,
    from = theme.fills?.[idx - 1];
  const fill = from && fillIn(make("x", {}, from), theme, own);
  return fill && fill !== "picture" ? fill : own;
}

// ---- Text ----
type Env = { theme: Theme; emu: number };
const setOnly = <T extends object>(style: T): T => {
  for (const [key, value] of Object.entries(style)) if (value === undefined) Reflect.deleteProperty(style, key);
  return style;
};
export function runStyle(rPr: XNode | undefined, { theme }: Env): RunStyle {
  if (!rPr) return {};
  const face = attr(find(rPr, "a:latin"), "typeface"),
    flag = (name: string) => (attr(rPr, name) === undefined ? undefined : isOn(attr(rPr, name)));
  const size = num(rPr, "sz"),
    under = attr(rPr, "u"),
    strike = attr(rPr, "strike"),
    cap = attr(rPr, "cap"),
    raised = num(rPr, "baseline"),
    spacing = num(rPr, "spc");
  const fill = find(rPr, "a:solidFill") ? colourIn(find(rPr, "a:solidFill"), theme) : find(rPr, "a:gradFill") ? colourIn(find(rPr, "a:gradFill", "a:gsLst", "a:gs"), theme) : undefined;
  return setOnly({
    f: face?.startsWith("+") ? (face.startsWith("+mj") ? theme.major : theme.minor) : face || undefined,
    s: size && size / 100,
    b: flag("b"),
    i: flag("i"),
    u: under === undefined ? undefined : under !== "none",
    x: strike === undefined ? undefined : strike !== "noStrike",
    c: fill,
    hl: colourIn(find(rPr, "a:highlight"), theme),
    base: raised === undefined ? undefined : raised / 1000,
    cap: cap === "all" || cap === "small" ? cap : undefined,
    sp: spacing === undefined ? undefined : spacing / 100,
  });
}
const alignOf = (value: string | undefined) => ALIGNS.find((al) => al === value);
export function paraStyle(pPr: XNode | undefined, { emu }: Env, size = 18): ParaStyle {
  if (!pPr) return {};
  const space = (name: string) => {
    const node = find(pPr, name),
      points = num(find(node, "a:spcPts"), "val"),
      share = num(find(node, "a:spcPct"), "val");
    return points !== undefined ? points / 100 : share !== undefined ? +((share / 100000) * size * 1.2).toFixed(2) : undefined;
  };
  const line = find(pPr, "a:lnSpc"),
    share = num(find(line, "a:spcPct"), "val"),
    fixed = num(find(line, "a:spcPts"), "val");
  const char = find(pPr, "a:buChar"),
    auto = find(pPr, "a:buAutoNum");
  const px = (name: string) => (num(pPr, name) === undefined ? undefined : +(num(pPr, name)! / emu).toFixed(2));
  return setOnly<ParaStyle>({
    al: alignOf(attr(pPr, "algn")),
    ml: px("marL"),
    ind: px("indent"),
    sb: space("a:spcBef"),
    sa: space("a:spcAft"),
    // Fixed heights in points stand as negative numbers.
    lh: share !== undefined ? share / 100000 : fixed !== undefined ? -fixed / 100 : undefined,
    bu: find(pPr, "a:buNone") ? "none" : char ? "char" : auto ? "num" : undefined,
    ch: char && bulletGlyph(attr(char, "char") ?? "•", attr(find(pPr, "a:buFont"), "typeface")),
    nt: auto && (attr(auto, "type") ?? "arabicPeriod"),
  });
}
// Bullets of symbol fonts nobody has here, as signs every font has.
const SYMBOLS = new Map(Object.entries({ "§": "▪", "ü": "✓", "Ø": "➢", "q": "❑", "v": "❖", "l": "●", "n": "■", "u": "◆", "à": "→", "·": "•", "o": "○", "\uf0a7": "▪", "\uf0fc": "✓", "\uf0d8": "➢", "\uf0b7": "•", "\uf076": "❖" }));
const bulletGlyph = (char: string, font: string | undefined) => (/wingdings|webdings|symbol/i.test(font ?? "") || /[\uf000-\uf0ff]/.test(char) ? (SYMBOLS.get(char) ?? "•") : char);

const LEVELS = 5;
function levelsOf(chain: (XNode | undefined)[], env: Env, first: Level): Level[] {
  return Array.from({ length: LEVELS }, (_, n) => {
    const level: Level = { s: 18, c: "#000000", f: env.theme.minor, al: "l", bu: "none", ...first };
    for (const styles of [...chain].reverse())
      for (const pPr of [find(styles, "a:defPPr"), find(styles, `a:lvl${n + 1}pPr`)]) {
        if (!pPr) continue;
        Object.assign(level, runStyle(find(pPr, "a:defRPr"), env));
        Object.assign(level, paraStyle(pPr, env, level.s));
      }
    return level;
  });
}
export function parasOf(txBody: XNode | undefined, env: Env): Para[] {
  return named(txBody, "a:p").map((p) => {
    const pPr = find(p, "a:pPr"),
      end = find(p, "a:endParaRPr");
    const runs: Run[] = [];
    for (const kid of nodes(p)) {
      if (kid.name === "a:br") {
        if (runs.length) runs[runs.length - 1].t += "\v";
        else runs.push(setOnly<Run>({ t: "\v", raw: find(kid, "a:rPr") && writeXml(find(kid, "a:rPr")!) }));
      } else if (kid.name === "a:r" || kid.name === "a:fld") {
        const rPr = find(kid, "a:rPr");
        const link = find(rPr, "a:hlinkClick");
        runs.push(
          setOnly<Run>({
            t: textOf(find(kid, "a:t")),
            ...runStyle(rPr, env),
            raw: rPr && writeXml(rPr),
            fld: kid.name === "a:fld" ? (attr(kid, "type") ?? "") : undefined,
            href: link && (attr(link, "r:id") || undefined),
            lc: link && attr(link, "r:id") && env.theme.colours.hlink ? `#${env.theme.colours.hlink.toLowerCase()}` : undefined,
          }),
        );
      }
    }
    return setOnly<Para>({ runs, lvl: num(pPr, "lvl") || undefined, ...paraStyle(pPr, env), raw: pPr && writeXml(pPr), end: end && writeXml(end) });
  });
}

// ---- Placeholders ----
type Place = { type: string; idx?: string; node: XNode };
const placeOf = (sp: XNode): Omit<Place, "node"> | undefined => {
  const ph = nodes(sp).flatMap((n) => (n.name.startsWith("p:nv") ? [find(n, "p:nvPr", "p:ph")] : [])).find(Boolean);
  if (!ph) return undefined;
  const place: Omit<Place, "node"> = { type: attr(ph, "type") ?? "body" },
    idx = attr(ph, "idx");
  if (idx !== undefined) place.idx = idx;
  return place;
};
const family = (type: string) => (type === "ctrTitle" ? "title" : /^(subTitle|obj|body|pic|tbl|chart|dgm|clipArt|media)$/.test(type) ? "body" : type);
const placesIn = (root: XNode | undefined): Place[] => named(find(root, "p:cSld", "p:spTree"), "p:sp").flatMap((node) => {
  const place = placeOf(node);
  return place ? [{ ...place, node }] : [];
});
const matching = (places: Place[], ph: { type: string; idx?: string }) =>
  places.find((p) => p.idx !== undefined && p.idx === ph.idx && family(p.type) === family(ph.type)) ?? places.find((p) => p.type === ph.type && ph.type !== "body") ?? places.find((p) => family(p.type) === family(ph.type) && (family(ph.type) !== "body" || ph.idx === undefined || p.idx === undefined));

type LayoutParts = { part: string; root: XNode; places: Place[]; master: XNode | undefined; masterPart?: string; masterPlaces: Place[]; theme: Theme };

// ---- What the library sees ----
// `at`: the place among the children in the file; `raw`: the node its
// contents are read from; `node`: what the library gets instead.
type Shown = { at: number; raw: XNode; node: XNode | null; kids?: Shown[]; fixed?: boolean; what?: "smartart" | "chart" | "object" };
const DRAWN = new Set(["p:sp", "p:pic", "p:cxnSp", "p:graphicFrame", "p:grpSp", "mc:AlternateContent", "p:contentPart"]);
const hiddenNode = (node: XNode) => nodes(node).some((n) => n.name.startsWith("p:nv") && isOn(attr(find(n, "p:cNvPr"), "hidden")));
const typed = (node: XNode) => {
  for (const ph of deep(node, "p:ph")) if (attr(ph, "type") === undefined) setAttr(ph, "type", "body");
  return node;
};
async function shown(node: XNode, at: number, drawing: (relId: string) => Promise<XNode | null>): Promise<Shown> {
  const none: Shown = { at, raw: node, node: null };
  if (node.name === "mc:AlternateContent") {
    const branches = [find(node, "mc:Fallback"), find(node, "mc:Choice")].map((b) => nodes(b).find((k) => DRAWN.has(k.name)));
    const inner = branches.find(Boolean);
    return inner ? { ...(await shown(inner, at, drawing)), at } : none;
  }
  if (hiddenNode(node) || node.name === "p:contentPart") return none;
  if (node.name === "p:cxnSp") return find(node, "p:spPr", "a:xfrm") ? { at, raw: node, node } : none;
  if (node.name === "p:grpSp") {
    const kids: Shown[] = [];
    for (const [i, kid] of nodes(node).entries()) if (DRAWN.has(kid.name)) kids.push(await shown(kid, i, drawing));
    const seen = kids.filter((k) => k.node);
    if (!seen.length) return none;
    return { at, raw: node, node: { ...node, kids: [...node.kids.filter((k) => !isNode(k) || !DRAWN.has(k.name)), ...seen.map((k) => k.node!)] }, kids: seen };
  }
  if (node.name === "p:graphicFrame") {
    const data = find(node, "a:graphic", "a:graphicData"),
      diagram = find(data, "dgm:relIds");
    if (diagram) {
      const tree = await drawing(attr(diagram, "r:dm") ?? "").catch((error) => {
        // Without the drawing its place is named instead.
        console.error("The drawing of a diagram could not be read", error);
        return null;
      });
      const frame = find(node, "p:xfrm");
      if (tree && frame && named(tree, "p:sp").length) {
        const off = find(frame, "a:off"),
          ext = find(frame, "a:ext");
        const group = make("p:grpSp", {}, copyNode(find(node, "p:nvGraphicFramePr")!), make("p:grpSpPr", {}, make("a:xfrm", {}, off!, ext!, make("a:chOff", { x: 0, y: 0 }), make("a:chExt", { cx: attr(ext, "cx"), cy: attr(ext, "cy") }))), ...named(tree, "p:sp"));
        return { ...(await shown(group, at, drawing)), at, fixed: true, what: "smartart" };
      }
      return { at, raw: node, node, what: "smartart" };
    }
    // An embedded object shows the picture that is kept for it.
    const picture = find(data, "a:tbl") ? undefined : deep(data, "p:pic")[0];
    if (picture) return { at, raw: picture, node: picture, what: "object" };
    return { at, raw: node, node, what: /chart/.test(attr(data, "uri") ?? "") ? "chart" : "object" };
  }
  return { at, raw: node, node: typed(copyNode(node)) };
}

// ---- Built-in table styles the file only names ----
const MEDIUM = new Map(Object.entries({ "5C22544A-7EE6-4342-B048-85BDC9FD1C3A": "accent1", "21E4AEA4-8DFA-4A89-87EB-49C32662AFE0": "accent2", "F5AB1C69-6EDB-4FF4-983F-18BD219EF322": "accent3", "00A15C55-8517-42AA-B614-E9B94910E393": "accent4", "7DF18680-E054-41AD-8BC1-D1AEF772440D": "accent5", "93296810-A885-4BE3-A3E7-6D5BEEA58F35": "accent6", "073A0DAA-6AF3-43AB-8588-CEC1D06C72B9": "dk1" }));
// Whether the plain ones have a grid.
const PLAIN = new Map([["5940675A-B579-460E-94D1-54222C63F5DA", true], ["2D5ABB26-0587-4C30-8999-92F81FD0307C", false]]);
export const MEDIUM_STYLE = "{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}";
function lookOf(id: string, theme: Theme): TableLook {
  const text = `#${theme.colours[theme.map.tx1 ?? "dk1"]}`,
    paper = `#${theme.colours[theme.map.bg1 ?? "lt1"]}`;
  if (PLAIN.has(id)) return { head: { fill: "none", c: text }, fill: "none", alt: "none", c: text, grid: PLAIN.get(id) ? text : "none", b: false };
  const accent = MEDIUM.get(id) ?? "accent1";
  const tint = (val: number) => colourIn(make("x", {}, make("a:schemeClr", { val: accent }, make("a:tint", { val }))), theme)!;
  return { head: { fill: `#${theme.colours[accent]}`, c: paper }, fill: tint(20000), alt: tint(40000), c: text, grid: paper, b: true };
}

// ---- Opening ----
export type Opened = {
  deck: Deck;
  zip: Zip;
  // Pictures of the file by the name the deck uses for them, as data URLs.
  media: Map<string, string>;
  // Fonts the file brings along.
  fonts: { family: string; src: string; weight?: number; italic?: boolean }[];
  emu: number;
  // The colours and fonts each slide part is read with.
  themes: Map<string, Theme>;
  losses: Set<"signature">;
};
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

export async function openPptx(data: ArrayBuffer | Uint8Array): Promise<Opened> {
  const zip = Zip.read(data);
  const xml = async (part: string | undefined) => {
    const text = part && (await zip.text(part));
    return text ? parseXml(text).root : undefined;
  };
  const main = one(await readRels(zip, ""), "officeDocument") ?? "ppt/presentation.xml";
  const presentation = await xml(main);
  if (!presentation) throw new Error("PPTX");
  const rels = await readRels(zip, main);
  const size = find(presentation, "p:sldSz"),
    cx = num(size, "cx") || 12192000,
    cy = num(size, "cy") || 6858000;
  // As the library fits a slide into 1920 × 1080.
  const scale = Math.min(1920 / (cx / 9525), 1080 / (cy / 9525)),
    emu = 9525 / scale;
  const w = Math.round((cx / 9525) * scale),
    h = Math.round((cy / 9525) * scale),
    left = Math.round((1920 - (cx / 9525) * scale) / 2),
    top = Math.round((1080 - (cy / 9525) * scale) / 2);

  // Masters, themes and layouts.
  const themes = new Map<string, Theme>();
  const themeOf = async (masterPart: string | undefined, master: XNode | undefined): Promise<Theme> => {
    const known = masterPart && themes.get(masterPart);
    if (known) return known;
    const root = masterPart ? await xml(one(await readRels(zip, masterPart), "theme")) : undefined;
    const parts = find(root, "a:themeElements");
    const bare: Theme = { colours: { dk1: "000000", lt1: "ffffff", dk2: "44546a", lt2: "e7e6e6", accent1: "4472c4", accent2: "ed7d31", accent3: "a5a5a5", accent4: "ffc000", accent5: "5b9bd5", accent6: "70ad47", hlink: "0563c1", folHlink: "954f72" }, map: { bg1: "lt1", tx1: "dk1", bg2: "lt2", tx2: "dk2" }, major: "Calibri", minor: "Calibri", lines: [6350, 12700, 19050] };
    for (const c of nodes(find(parts, "a:clrScheme"))) {
      const hex = colourIn(c, bare);
      if (hex) bare.colours[c.name.slice(2)] = hex.slice(1);
    }
    const font = (kind: string) => attr(find(parts, "a:fontScheme", kind, "a:latin"), "typeface") || undefined;
    bare.major = font("a:majorFont") ?? bare.major;
    bare.minor = font("a:minorFont") ?? bare.minor;
    const lines = named(find(parts, "a:fmtScheme", "a:lnStyleLst"), "a:ln").map((l) => num(l, "w") ?? 9525);
    if (lines.length) bare.lines = lines;
    bare.fills = nodes(find(parts, "a:fmtScheme", "a:fillStyleLst"));
    bare.grounds = nodes(find(parts, "a:fmtScheme", "a:bgFillStyleLst"));
    for (const [k, v] of find(master, "p:clrMap")?.attrs ?? []) bare.map[k] = v;
    if (masterPart) themes.set(masterPart, bare);
    return bare;
  };
  const layouts = new Map<string, LayoutParts>();
  const layoutParts = async (part: string): Promise<LayoutParts | null> => {
    const known = layouts.get(part);
    if (known) return known;
    const root = await xml(part);
    if (!root) return null;
    const masterPart = one(await readRels(zip, part), "slideMaster"),
      master = await xml(masterPart);
    const made = { part, root, places: placesIn(root), master, masterPart, masterPlaces: placesIn(master), theme: await themeOf(masterPart, master) };
    layouts.set(part, made);
    return made;
  };
  const slideParts = named(find(presentation, "p:sldIdLst"), "p:sldId").flatMap((s) => {
    const part = rels.find((r) => r.id === attr(s, "r:id"))?.target;
    return part && zip.has(part) ? [{ id: `s${attr(s, "id")}`, part }] : [];
  });
  // Layouts in the masters' order, those in use in any case.
  for (const m of named(find(presentation, "p:sldMasterIdLst"), "p:sldMasterId")) {
    const part = rels.find((r) => r.id === attr(m, "r:id"))?.target,
      master = await xml(part);
    if (!part || !master) continue;
    const own = await readRels(zip, part);
    for (const l of named(find(master, "p:sldLayoutIdLst"), "p:sldLayoutId")) {
      const target = own.find((r) => r.id === attr(l, "r:id"))?.target;
      if (target && layouts.size < 60) await layoutParts(target);
    }
  }

  // The copy for the library: every slide with the children it can read, and
  // after them one slide per layout.
  const copy = zip.copy();
  const pages: { id: string; part: string; layout: string; children: Shown[]; root: XNode; rels: Rel[]; made?: boolean }[] = [];
  const drawingsOf = (slideRels: Rel[]) => async (dataId: string) => {
    const dataPart = slideRels.find((r) => r.id === dataId)?.target,
      wanted = attr(deep(await xml(dataPart), "dsp:dataModelExt")[0], "relId");
    const part = slideRels.find((r) => r.id === wanted && relKind(r) === "diagramDrawing")?.target;
    const text = part && (await zip.text(part));
    if (!text) return null;
    return find(parseXml(text.replace(/(<\/?)dsp:/g, "$1p:").replace(/\br:(embed|link)="[^"]*"/g, 'r:$1="none"')).root, "p:spTree") ?? null;
  };
  for (const { id, part } of slideParts) {
    const root = await xml(part),
      own = await readRels(zip, part);
    if (!root) continue;
    const layout = one(own, "slideLayout") ?? "";
    if (layout) await layoutParts(layout);
    const tree = find(root, "p:cSld", "p:spTree");
    const children: Shown[] = [];
    for (const [i, node] of nodes(tree).entries()) if (DRAWN.has(node.name)) children.push(await shown(node, i, drawingsOf(own)));
    pages.push({ id, part, layout, children, root, rels: own });
  }
  for (const [n, l] of [...layouts.values()].entries()) {
    // What master and layout draw themselves, then the layout's empty places.
    const merged: Rel[] = [{ id: "layout", type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout", target: l.part, external: false }];
    const children: Shown[] = [];
    const add = async (part: string | undefined, root: XNode | undefined, prefix: string) => {
      if (!part || !root) return;
      const own = await readRels(zip, part);
      merged.push(...own.map((r) => ({ ...r, id: prefix + r.id })));
      const text = writeXml(find(root, "p:cSld", "p:spTree") ?? make("p:spTree")).replace(/\br:(embed|id|link|pict|dm|lo|qs|cs)="([^"]+)"/g, `r:$1="${prefix}$2"`);
      for (const node of nodes(parseXml(text).root)) if (DRAWN.has(node.name) && !placeOf(node)) children.push(await shown(node, children.length, drawingsOf(merged)));
    };
    if (attr(l.root, "showMasterSp") !== "0") await add(l.masterPart, l.master, "m");
    await add(l.part, l.root, "l");
    const id = `l${n}`;
    for (const place of l.places) {
      if (/^(dt|ftr|sldNum|hdr)$/.test(place.type)) continue;
      const node = make("p:sp", {}, make("p:nvSpPr", {}, make("p:cNvPr", { id: 1000 + children.length, name: attr(find(place.node, "p:nvSpPr", "p:cNvPr"), "name") }), make("p:cNvSpPr"), make("p:nvPr", {}, make("p:ph", { type: place.type, idx: place.idx }))), make("p:spPr"), make("p:txBody", {}, make("a:bodyPr"), make("a:p")));
      children.push({ at: children.length, raw: node, node });
    }
    const root = fragment(`<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" showMasterSp="0"><p:cSld><p:spTree><p:nvGrpSpPr/><p:grpSpPr/></p:spTree></p:cSld></p:sld>`);
    pages.push({ id, part: `ppt/slides/flowplan-${n}.xml`, layout: l.part, children, root, rels: merged, made: true });
    const typedLayout = typed(copyNode(l.root));
    copy.set(l.part, HEAD + writeXml(typedLayout));
  }
  for (const page of pages) {
    const root = copyNode(page.root);
    const tree = find(root, "p:cSld", "p:spTree");
    if (tree) tree.kids = [...tree.kids.filter((k) => isNode(k) && !DRAWN.has(k.name) && k.name !== "p:extLst"), ...page.children.flatMap((c) => (c.node ? [c.node] : []))];
    root.kids = root.kids.filter((k) => !isNode(k) || k.name !== "p:timing");
    copy.set(page.part, HEAD + writeXml(root));
    copy.set(relsOf(page.part), writeRels(page.rels.filter((r) => relKind(r) !== "notesSlide")));
  }
  const list = copyNode(presentation);
  const ids = find(list, "p:sldIdLst");
  const listed = make("p:sldIdLst", {}, ...pages.map((_, i) => make("p:sldId", { id: 256 + i, "r:id": `page${i}` })));
  if (ids) ids.kids = listed.kids;
  else list.kids.splice(1, 0, listed);
  copy.set("ppt/presentation.xml", HEAD + writeXml(list));
  copy.set("ppt/_rels/presentation.xml.rels", writeRels([...rels.filter((r) => relKind(r) !== "slide"), ...pages.map((p, i) => ({ id: `page${i}`, type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide", target: p.part, external: false }))]));

  const { parsePptx } = await import("@textcortex/slidewise");
  const read: LibraryDeck = await parsePptx(await (await copy.write(false)).arrayBuffer());
  if (read.slides.length < pages.length && !(pages.length === 0)) throw new Error("PPTX");

  // ---- From the library's elements to the deck ----
  const media = new Map<string, string>();
  const styles = (await zip.text("ppt/tableStyles.xml")) ?? "";
  const picture = (id: string, value: string | undefined) => {
    const url = value && /^url\((["']?)(.*)\1\)$/s.exec(value.trim())?.[2];
    const source = url || (value?.startsWith("data:") ? value : "");
    if (!source) return "none";
    media.set(`b:${id}`, source);
    return url ? `url(b:${id})` : `b:${id}`;
  };
  const defaults = find(presentation, "p:defaultTextStyle");

  const convert = (item: Shown, el: SlideElement, id: string, src: string, l: LayoutParts | null, theme: Theme): El => {
    const env: Env = { theme, emu };
    const raw = item.raw;
    const nv = nodes(raw).find((n) => n.name.startsWith("p:nv")),
      name = attr(find(nv, "p:cNvPr"), "name");
    const flipped = find(raw, "p:spPr", "a:xfrm");
    const base = setOnly({ id, src, z: 0, x: el.x - left, y: el.y - top, w: Math.abs(el.w), h: Math.abs(el.h), rot: el.rotation || undefined, fh: isOn(attr(flipped, "flipH")) || undefined, fv: isOn(attr(flipped, "flipV")) || undefined, name });
    const lineOf = (spPr: XNode | undefined, inherited?: XNode): Line => {
      const ln = find(spPr, "a:ln") ?? find(inherited, "a:ln"),
        ref = find(raw, "p:style", "a:lnRef"),
        at = num(ref, "idx") ?? 0;
      if (find(ln, "a:noFill")) return null;
      const c = colourIn(find(ln, "a:solidFill"), theme) ?? (find(ln, "a:gradFill") ? colourIn(find(ln, "a:gradFill", "a:gsLst", "a:gs"), theme) : undefined) ?? (at ? colourIn(ref, theme) : undefined);
      if (!c) return null;
      const width = num(ln, "w") ?? (at ? (theme.lines[at - 1] ?? 9525) : 9525);
      const dash = attr(find(ln, "a:prstDash"), "val");
      return setOnly({ c, w: +Math.max(0.5, width / emu).toFixed(2), d: dash && dash !== "solid" ? dash : undefined });
    };
    if (item.what !== "object" && raw.name === "p:grpSp" && el.type === "group" && item.kids && el.children.length === item.kids.length) {
      const kids = item.kids.map((k, i) => ({ ...convert(k, el.children[i], `${id}.${k.at}`, `${src}.${k.at}`, l, theme), z: i + 1 }));
      return setOnly<El>({ ...base, kind: "group", kids, gx: base.x, gy: base.y, gw: base.w, gh: base.h, fixed: item.fixed });
    }
    if (el.type === "line") {
      const ln = find(raw, "p:spPr", "a:ln");
      const end = (tag: string) => {
        const type = attr(find(ln, tag), "type");
        return type && type !== "none" ? type : undefined;
      };
      return setOnly<El>({ ...base, kind: "line", prst: attr(find(raw, "p:spPr", "a:prstGeom"), "prst") ?? "line", line: lineOf(find(raw, "p:spPr")) ?? { c: el.stroke, w: el.strokeWidth }, head: end("a:headEnd"), tail: end("a:tailEnd"), w: base.w <= 1 ? 0 : base.w, h: base.h <= 1 ? 0 : base.h });
    }
    if (el.type === "image") {
      const own = nodes(find(nv, "p:nvPr"));
      return setOnly<El>({ ...base, kind: "image", src2: picture(id, el.src), crop: el.crop, radius: el.radius, alt: attr(find(nv, "p:cNvPr"), "descr") || undefined, line: raw.name === "p:pic" ? (lineOf(find(raw, "p:spPr")) ?? undefined) : undefined, video: own.some((n) => n.name === "a:videoFile" || n.name === "a:audioFile") || undefined });
    }
    if (el.type === "table") return tableOf(raw, el, base, env);
    if (el.type === "chart") return { ...base, kind: "native", native: { ...el, id: "chart", x: 0, y: 0, z: 1, rotation: 0, ooxmlXml: undefined } };
    if (raw.name !== "p:sp" || (el.type !== "shape" && el.type !== "text")) return el.type === "unknown" && raw.name === "p:sp" ? { ...base, kind: "other", what: "hidden" } : { ...base, kind: "other", what: item.what ?? "object" };

    // A shape: its fill, line and text, from itself, its place in the layout
    // and master, and its style.
    const ph = placeOf(raw),
      inLayout = ph && l ? matching(l.places, ph)?.node : undefined,
      inMaster = ph && l ? matching(l.masterPlaces, { type: family(ph.type) })?.node : undefined;
    const spPr = find(raw, "p:spPr"),
      style = find(raw, "p:style"),
      fillRef = find(style, "a:fillRef");
    let fill = fillIn(spPr, theme) ?? fillIn(find(inLayout, "p:spPr"), theme) ?? fillIn(find(inMaster, "p:spPr"), theme) ?? styleFill(fillRef, theme) ?? "none";
    const libraryFill = el.type === "shape" ? el.fill : (el.backingPath?.fill ?? el.background);
    if (fill === "picture") fill = picture(id, libraryFill);
    else if (find(spPr, "a:grpFill") && libraryFill) fill = libraryFill.startsWith("url(") ? picture(id, libraryFill) : /^(transparent|rgba\(0,0,0,0\))$/.test(libraryFill) ? "none" : libraryFill;
    const geometry = find(spPr, "a:prstGeom") ?? find(inLayout, "p:spPr", "a:prstGeom");
    const path = el.type === "shape" ? el.path : el.backingPath;
    const prst = attr(geometry, "prst") ?? (find(spPr, "a:custGeom") || (path && !geometry) ? "custom" : "rect");
    const adjusted = named(find(geometry, "a:avLst"), "a:gd").flatMap((g): [string, number][] => {
      const m = /^val (-?\d+)$/.exec(attr(g, "fmla") ?? "");
      return m ? [[attr(g, "name") ?? "", +m[1]]] : [];
    });
    const figure: FigureEl = setOnly<FigureEl>({
      ...base,
      kind: "shape",
      prst,
      adj: adjusted.length ? Object.fromEntries(adjusted) : undefined,
      path: path && setOnly({ d: path.d, w: path.viewW, h: path.viewH, rule: path.fillRule === "evenodd" ? ("evenodd" as const) : undefined }),
      fill,
      line: lineOf(spPr, find(inLayout, "p:spPr")),
      box: isOn(attr(find(nv, "p:cNvSpPr"), "txBox")) || undefined,
      ph,
    });
    const cast = find(spPr, "a:effectLst", "a:outerShdw");
    if (cast) {
      const angle = ((num(cast, "dir") ?? 0) / 60000) * (Math.PI / 180),
        far = (num(cast, "dist") ?? 0) / emu;
      figure.shadow = `${(Math.cos(angle) * far).toFixed(1)}px ${(Math.sin(angle) * far).toFixed(1)}px ${((num(cast, "blurRad") ?? 0) / emu).toFixed(1)}px ${colourIn(cast, theme) ?? "rgba(0, 0, 0, 0.4)"}`;
    }
    const txBody = find(raw, "p:txBody"),
      bodies = [txBody, find(inLayout, "p:txBody"), find(inMaster, "p:txBody")],
      masterStyles = find(l?.master, "p:txStyles");
    const part = ph ? family(ph.type) : "";
    const fontRef = find(style, "a:fontRef"),
      refColour = colourIn(fontRef, theme);
    const text = `#${theme.colours[theme.map.tx1 ?? "dk1"] ?? "000000"}`;
    figure.levels = levelsOf(
      [find(txBody, "a:lstStyle"), refColour ? make("x", {}, ...[1, 2, 3, 4, 5].map((n) => make(`a:lvl${n}pPr`, {}, make("a:defRPr", {}, make("a:solidFill", {}, make("a:srgbClr", { val: refColour.slice(1, 7) })))))) : undefined, find(bodies[1], "a:lstStyle"), find(bodies[2], "a:lstStyle"), part === "title" ? find(masterStyles, "p:titleStyle") : part === "body" ? find(masterStyles, "p:bodyStyle") : defaults, ...(part === "title" || part === "body" ? [] : [find(masterStyles, "p:otherStyle")])],
      env,
      { c: text },
    );
    figure.paras = parasOf(txBody, env);
    if (!figure.paras.length) figure.paras = [{ runs: [] }];
    const setting = (read: (bodyPr: XNode) => string | undefined) => bodies.map((b) => find(b, "a:bodyPr")).reduce<string | undefined>((found, b) => found ?? (b && read(b)), undefined);
    const inset = (key: string, otherwise: number) => +(Number(setting((b) => attr(b, key)) ?? otherwise) / emu).toFixed(1);
    figure.ins = [inset("lIns", 91440), inset("tIns", 45720), inset("rIns", 91440), inset("bIns", 45720)];
    const anchor = setting((b) => attr(b, "anchor"));
    figure.anchor = anchor === "ctr" || anchor === "b" ? anchor : "t";
    if (setting((b) => attr(b, "wrap")) === "none") figure.nowrap = true;
    const turned = setting((b) => attr(b, "vert"));
    if (turned && turned !== "horz") figure.vert = turned;
    const fitted = find(txBody, "a:bodyPr", "a:normAutofit");
    if (num(fitted, "fontScale")) figure.scale = num(fitted, "fontScale")! / 100000;
    if (num(fitted, "lnSpcReduction")) figure.lnred = num(fitted, "lnSpcReduction")! / 100000;
    return figure;
  };

  const tableOf = (raw: XNode, el: Extract<SlideElement, { type: "table" }>, base: Omit<El, "kind">, env: Env): El => {
    const tbl = find(raw, "a:graphic", "a:graphicData", "a:tbl"),
      props = find(tbl, "a:tblPr"),
      id = textOf(find(props, "a:tableStyleId")).replace(/[{}]/g, "").toUpperCase();
    const look = lookOf(id, env.theme);
    // The file brings the style along: as the library reads it.
    if (id && styles.toUpperCase().includes(`STYLEID="{${id}}"`)) Object.assign(look, { fill: el.rowFill, alt: el.rowAltFill ?? el.rowFill, head: { fill: el.headerFill, c: el.headerTextColor ?? look.head.c } });
    const cellOf = (tc: XNode, at: string): Cell => {
      const pr = find(tc, "a:tcPr"),
        anchor = attr(pr, "anchor");
      const sides = ["a:lnL", "a:lnT", "a:lnR", "a:lnB"].map((side): Line | undefined => {
        const ln = find(pr, side);
        if (!ln) return undefined;
        const c = find(ln, "a:noFill") ? undefined : colourIn(find(ln, "a:solidFill"), env.theme);
        return c ? { c, w: +Math.max(0.5, (num(ln, "w") ?? 12700) / emu).toFixed(2) } : null;
      });
      const paras = parasOf(find(tc, "a:txBody"), env);
      return setOnly<Cell>({ paras: paras.length ? paras : [{ runs: [] }], fill: fillIn(pr, env.theme), bd: sides.some((s) => s !== undefined) ? sides.map((s) => s ?? (s === null ? null : undefined)) : undefined, an: anchor === "ctr" || anchor === "b" ? anchor : undefined, cs: num(tc, "gridSpan"), rs: num(tc, "rowSpan"), cov: isOn(attr(tc, "hMerge")) || isOn(attr(tc, "vMerge")) || undefined, src: at });
    };
    return {
      ...base,
      kind: "table",
      cols: named(find(tbl, "a:tblGrid"), "a:gridCol").map((c) => +((num(c, "w") ?? 0) / emu).toFixed(1)),
      rows: named(tbl, "a:tr").map((tr, r) => ({ h: +((num(tr, "h") ?? 0) / emu).toFixed(1), cells: named(tr, "a:tc").map((tc, c) => cellOf(tc, `${r},${c}`)) })),
      hdr: isOn(attr(props, "firstRow")),
      band: isOn(attr(props, "bandRow")),
      look,
      level: { s: 18, f: env.theme.minor, al: "l", bu: "none" },
    };
  };

  const used = new Map<string, Theme>();
  const elements = (page: (typeof pages)[number], from: LibraryDeck["slides"][number]): El[] => {
    const l = layouts.get(page.layout) ?? null;
    const over = find(page.root, "p:clrMapOvr", "a:overrideClrMapping");
    const base = l?.theme ?? { colours: {}, map: {}, major: "Calibri", minor: "Calibri", lines: [9525] };
    const theme = over ? { ...base, map: { ...base.map, ...Object.fromEntries(over.attrs) } } : base;
    used.set(page.part, theme);
    const seen = page.children.filter((c) => c.node);
    // Before the slide's own elements stand those of layout and master.
    const own = seen.length ? from.elements.slice(-seen.length) : [];
    return page.children.map((item, z): El => {
      const id = `${page.id}.${item.at}`,
        src = `${page.part}#${item.at}`,
        el = item.node ? own[seen.indexOf(item)] : undefined;
      return el ? { ...convert(item, el, id, src, l, theme), z: z + 1 } : { id, src, z: z + 1, x: 0, y: 0, w: 0, h: 0, kind: "other", what: "hidden" };
    });
  };
  // From the slide, its layout or its master, whoever has one first.
  const background = (page: (typeof pages)[number], value: string) => {
    const l = layouts.get(page.layout),
      theme = used.get(page.part)!;
    const bg = [page.root, l?.root, l?.master].map((r) => find(r, "p:cSld", "p:bg")).find(Boolean),
      ref = find(bg, "p:bgRef"),
      style = ref && theme.grounds?.[(num(ref, "idx") ?? 0) - 1001];
    const own = ref ? (style && fillIn(make("x", {}, style), theme, colourIn(ref, theme))) || colourIn(ref, theme) : fillIn(find(bg, "p:bgPr"), theme);
    if (own && own !== "picture" && own !== "none") return own;
    return value.startsWith("url(") ? picture(`${page.id}.bg`, value) : value;
  };
  const slides: Slide[] = [],
    made: Layout[] = [];
  for (const [i, page] of pages.entries()) {
    const from = read.slides[i],
      els = elements(page, from);
    if (page.made) {
      const l = layouts.get(page.layout)!;
      const places = els.filter((e): e is FigureEl => e.kind === "shape" && !!e.ph).map((e) => {
        const { src: _src, ...place } = e;
        return { ...place, paras: [{ runs: [] }] };
      });
      const { colours, map, major, minor } = used.get(page.part)!;
      const theme = { colours: ["bg1", "tx1", "bg2", "tx2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6"].map((k) => `#${(colours[map[k] ?? k] ?? "808080").toLowerCase()}`), font: minor, heading: major, table: lookOf(MEDIUM_STYLE.slice(1, -1), used.get(page.part)!) };
      made.push({ id: l.part, name: attr(find(l.root, "p:cSld"), "name") ?? "", type: attr(l.root, "type") ?? "", theme, bg: background(page, from.background), back: els.filter((e) => !(e.kind === "shape" && e.ph) && !(e.kind === "other" && e.what === "hidden")), places });
      continue;
    }
    const notesPart = one(page.rels, "notesSlide");
    const notes = notesPart ? placesIn(await xml(notesPart)).find((p) => p.type === "body") : undefined;
    slides.push(
      setOnly<Slide>({
        id: page.id,
        src: page.part,
        layout: page.layout,
        bg: find(page.root, "p:cSld", "p:bg") ? background(page, from.background) : undefined,
        plain: attr(page.root, "showMasterSp") === "0" || undefined,
        hidden: attr(page.root, "show") === "0" || undefined,
        tr: readTransition(page.root),
        notes: named(find(notes?.node, "p:txBody"), "a:p").map((p) => nodes(p).map((k) => (k.name === "a:br" ? "\n" : textOf(find(k, "a:t")))).join("")).join("\n"),
        els,
      }),
    );
  }
  const fonts = (read.webFonts ?? []).map((f) => ({ family: f.family, src: f.src, weight: f.weight, italic: f.italic }));
  const losses = new Set<"signature">();
  if (zip.names.some((n) => n.startsWith("_xmlsignatures/"))) losses.add("signature");
  if (!slides.length) slides.push({ id: "s0", layout: made[0]?.id ?? "", notes: "", els: (made[0]?.places ?? []).map((p, i) => ({ ...p, id: `s0.${i}`, z: i + 1, paras: [{ runs: [] }] })) });
  return { deck: { w, h, title: textOf(find(await xml("docProps/core.xml"), "dc:title")), slides, layouts: made }, zip, media, fonts, emu, themes: used, losses };
}
