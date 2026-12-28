// The charts of a sheet in an xlsx: which drawing holds them, where they are
// anchored, and the parts, relations and content types they need. Pictures
// and shapes in the same drawing are not touched.
import type { Book } from "./book";
import { placeAt, rectOf, type Sizes } from "./charts";
import type { Chart, Corner, Place, Spec } from "./op";
import { chartsData, NOTHING } from "./chart-data";
import { CHART, chartXml, MAIN, patchChart, readChart, REL, themeColors, type Theme } from "./chart-xml";
import { attributes, bytesOf, child, children, escape, parse, pieces, read, relations, relationsPath, type Parts, type Tag } from "./package";

const DRAWING = "http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing";
// The format's unit per engine pixel, across and down (read.ts).
const ACROSS = 9525 / 1.1,
  DOWN = 9525 / 1.25;
const px = (emu: string | undefined, unit: number) => Math.round((Number(emu ?? 0) / unit) * 100) / 100 || 0;

const cornerOf = (tag: Tag | undefined): Corner => {
  const n = (name: string) => child(tag, name)?.text.trim();
  return [Number(n("row") ?? 0) + 1, Number(n("col") ?? 0) + 1, Math.max(0, px(n("rowOff"), DOWN)), Math.max(0, px(n("colOff"), ACROSS))];
};
function placeOf(anchor: Tag): Place {
  const ext = child(anchor, "ext")?.at,
    size: [number, number] = [px(ext?.cx, ACROSS), px(ext?.cy, DOWN)];
  if (anchor.name === "absoluteAnchor") {
    const pos = child(anchor, "pos")?.at;
    return { from: [1, 1, Math.max(0, px(pos?.y, DOWN)), Math.max(0, px(pos?.x, ACROSS))], size, fixed: true };
  }
  if (anchor.name === "oneCellAnchor") return { from: cornerOf(child(anchor, "from")), size };
  return { from: cornerOf(child(anchor, "from")), to: cornerOf(child(anchor, "to")), size };
}
// "" where an anchor holds something else.
function chartId(anchor: Tag): string {
  const holds = [anchor, ...children(child(anchor, "AlternateContent"), "Choice")];
  for (const one of holds) {
    const chart = child(child(child(child(one, "graphicFrame"), "graphic"), "graphicData"), "chart");
    if (chart) return chart.at["r:id"] ?? Object.entries(chart.at).find(([key]) => key.endsWith(":id"))?.[1] ?? "";
  }
  return "";
}
export const themeOf = (parts: Parts): Theme => {
  const office = [...relations(parts, "").values()].find((r) => r.type === "officeDocument")?.target ?? "xl/workbook.xml";
  return themeColors(read(parts, [...relations(parts, office).values()].find((r) => r.type === "theme")?.target ?? ""));
};

// ---- Reading ----

// `others`: there are pictures or shapes; `hidden`: charts nobody could take
// by themselves, e.g. in a group of shapes.
type Found = { charts: Chart[]; others: boolean; hidden: boolean };
export function readCharts(parts: Parts, path: string, theme: Theme): Found {
  const drawing = [...relations(parts, path).values()].find((way) => way.type === "drawing")?.target,
    out: Found = { charts: [], others: false, hidden: false };
  if (!drawing || !parts.has(drawing)) return out;
  const ways = relations(parts, drawing);
  let left = [...ways.values()].filter((way) => /^chart/i.test(way.type)).length;
  for (const anchor of parse(read(parts, drawing)).in) {
    if (!anchor.name.endsWith("Anchor")) continue;
    const way = ways.get(chartId(anchor));
    if (!way || way.external || !parts.has(way.target)) {
      out.others = true;
      continue;
    }
    left--;
    if (out.charts.some((chart) => chart.src === way.target)) continue;
    let spec: Spec;
    try {
      spec = readChart(read(parts, way.target), theme);
    } catch {
      spec = { kind: "other", what: "unknown", series: [] };
    }
    out.charts.push({ id: `f${out.charts.length + 1}`, at: placeOf(anchor), spec, src: way.target });
  }
  out.hidden = left > 0;
  return out;
}

// ---- Writing ----

type Way = Record<string, string>;
type Frame = { path: string; parts: { name: string; raw: string }[]; relations: string };
const xmlOfWays = (list: Way[]) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map((at) => `<Relationship ${Object.entries(at).map(([k, v]) => `${k}="${escape(v)}"`).join(" ")}/>`).join("")}</Relationships>`;
const waysOf = (xml: string): Way[] => children(parse(xml || "<a/>"), "Relationship").map((t) => t.at);
const relative = (from: string, to: string) => {
  const [a, b] = [from.split("/").slice(0, -1), to.split("/")];
  while (a.length && a[0] === b[0]) {
    a.shift();
    b.shift();
  }
  return [...a.map(() => ".."), ...b].join("/");
};
const free = (parts: Parts, folder: string, name: string) => {
  for (let n = 1; ; n++) if (!parts.has(`${folder}${name}${n}.xml`)) return `${folder}${name}${n}.xml`;
};
const emu = (n: number, unit: number) => Math.max(0, Math.round(n * unit));
const cornerXml = (tag: string, [r, c, y, x]: Corner) => `<xdr:${tag}><xdr:col>${c - 1}</xdr:col><xdr:colOff>${emu(x, ACROSS)}</xdr:colOff><xdr:row>${r - 1}</xdr:row><xdr:rowOff>${emu(y, DOWN)}</xdr:rowOff></xdr:${tag}>`;
const near = (a: Corner, b: Corner) => a.every((n, i) => Math.abs(n - b[i]) < (i < 2 ? 0.5 : 0.02));

// An anchor of a file at another place, of the kind it is.
function anchored(raw: string, at: Place, whole: Placed): string {
  const tag = parse(raw),
    was = placeOf(tag),
    size = Math.abs(was.size[0] - at.size[0]) > 0.02 || Math.abs(was.size[1] - at.size[1]) > 0.02;
  const prefix = /^<([\w.-]+:)?/.exec(raw)?.[1] ?? "",
    own = (xml: string) => xml.replaceAll("<xdr:", `<${prefix}`).replaceAll("</xdr:", `</${prefix}`);
  const swap = (name: string, next: string) => {
    const { root, parts } = pieces(raw);
    raw = `${root}${parts.map((p) => (p.name.slice(p.name.indexOf(":") + 1) === name ? own(next) : p.raw)).join("")}</${/^<([\w.:-]+)/.exec(root)![1]}>`;
  };
  const { rect } = whole;
  if (tag.name === "absoluteAnchor") {
    if (at.fixed && near(was.from, at.from) && !size) return raw;
    swap("pos", `<xdr:pos x="${emu(rect.x, ACROSS)}" y="${emu(rect.y, DOWN)}"/>`);
    swap("ext", `<xdr:ext cx="${emu(rect.w, ACROSS)}" cy="${emu(rect.h, DOWN)}"/>`);
    return raw;
  }
  if (!near(was.from, at.from)) swap("from", cornerXml("from", at.from));
  if (tag.name === "oneCellAnchor") {
    if (size) swap("ext", `<xdr:ext cx="${emu(at.size[0], ACROSS)}" cy="${emu(at.size[1], DOWN)}"/>`);
  } else if (!near(was.to!, whole.to)) swap("to", cornerXml("to", whole.to));
  return raw;
}
// Where a chart is, worked out before the sizes of the sheet are written.
export type Placed = { rect: ReturnType<typeof rectOf>; to: Corner };
export type Prepared = { data: ReturnType<typeof chartsData>; places: Map<Chart, Placed> };
export function prepareCharts(book: Book): Prepared {
  const all = Object.entries(book.info.charts ?? {}).filter(([s]) => book.index(s) >= 0),
    places = new Map<Chart, Placed>();
  for (const [s, charts] of all) {
    const i = book.index(s),
      sizes: Sizes = { row: (n) => book.model.getRowHeight(i, n), column: (n) => book.model.getColumnWidth(i, n) };
    for (const chart of charts) {
      const rect = rectOf(chart.at, sizes);
      places.set(chart, { rect, to: chart.at.to ?? placeAt(rect, sizes).to! });
    }
  }
  return { data: chartsData(book, all.flatMap(([, charts]) => charts.filter((chart) => chart.spec.kind !== "other"))), places };
}

const TYPE = "application/vnd.openxmlformats-officedocument.drawing";
// `types`: the content types of new parts.
export function writeCharts(book: Book, parts: Parts, frames: Record<string, Frame>, { data, places }: Prepared, types: Map<string, string>) {
  const { charts: all } = book.info;
  if (!all) return;
  const theme = themeOf(parts),
    text = (path: string) => read(parts, path),
    put = (path: string, xml: string) => {
      parts.set(path, bytesOf(xml));
    };
  const drawingOf = (frame: Frame) => {
    if (!frame.relations) return null;
    const way = [...relations(new Map([[relationsPath(frame.path), bytesOf(frame.relations)]]), frame.path)].find(([, one]) => one.type === "drawing");
    return way ? { id: way[0], path: way[1].target } : null;
  };
  // The file's charts as they are before any of them is written, for copies.
  const files = new Map<string, { anchor: string; type: string; xml: string; spaces: [string, string][] }>();
  const anchorsOf = (path: string) => {
    const ways = relations(parts, path),
      { head, root, parts: list } = pieces(text(path));
    return { head, root, list: list.map((p) => ({ raw: p.raw, id: chartId(parse(p.raw)) })).map((p) => ({ ...p, src: p.id ? (ways.get(p.id)?.target ?? "") : "" })) };
  };
  for (const frame of Object.values(frames)) {
    const drawing = drawingOf(frame);
    if (!drawing || !parts.has(drawing.path)) continue;
    const ways = waysOf(text(relationsPath(drawing.path)));
    const { root, list } = anchorsOf(drawing.path),
      // What the drawing calls the languages in it, for a copy elsewhere.
      spaces = Object.entries(attributes(root)).filter(([key]) => key.startsWith("xmlns"));
    for (const { raw, id, src } of list) if (src) files.set(src, { anchor: raw, type: ways.find((way) => way.Id === id)?.Type ?? "", xml: text(src), spaces });
  }
  const known = children(parse(text("[Content_Types].xml")), "Override");
  const typeOf = (path: string) => types.get(path) ?? known.find((one) => one.at.PartName === `/${path}`)?.at.ContentType;

  for (const { id: s } of book.sheets()) {
    const frame = frames[s];
    if (!frame) continue;
    const charts = all[s] ?? [];
    let drawing = drawingOf(frame);
    if (!drawing && !charts.length) continue;
    const old = drawing && parts.has(drawing.path) ? anchorsOf(drawing.path) : null;
    if (drawing && !old) continue;
    const root = old?.root ?? `<xdr:wsDr xmlns:xdr="${DRAWING}" xmlns:a="${MAIN}">`,
      path = drawing?.path ?? free(parts, "xl/drawings/", "drawing");
    let ways = waysOf(drawing ? text(relationsPath(path)) : ""),
      changed = !old;
    const list = (old?.list ?? []).flatMap(({ raw, id, src }) => {
      if (!src || !files.has(src)) return [raw];
      const chart = charts.find((one) => one.src === src);
      if (!chart) {
        // Sessions from before charts were read leave them where they are.
        if (!book.info.drawn) return [raw];
        changed = true;
        ways = ways.filter((way) => way.Id !== id);
        return [];
      }
      const next = anchored(raw, chart.at, places.get(chart)!);
      if (next !== raw) changed = true;
      const xml = files.get(src)!.xml,
        now = patchChart(xml, readChart(xml, theme), chart.spec, data.get(chart) ?? NOTHING);
      if (now !== xml) put(src, now);
      return [next];
    });
    const taken = new Set((old?.list ?? []).map((one) => one.src));
    let number = Math.max(1, ...list.map((raw) => Math.max(...[...raw.matchAll(/cNvPr\b[^>]*\sid="(\d+)"/g)].map((m) => +m[1]), 0)));
    for (const chart of charts) {
      if (chart.src !== undefined && taken.has(chart.src)) continue;
      const file = chart.src === undefined ? undefined : files.get(chart.src);
      if (chart.src !== undefined && !file) continue;
      const cxn = /\/chartEx\d*\.xml$/i.test(chart.src ?? ""),
        target = free(parts, "xl/charts/", cxn ? "chartEx" : "chart");
      changed = true;
      number++;
      let n = ways.length + 1;
      while (ways.some((way) => way.Id === `rId${n}`)) n++;
      const id = `rId${n}`;
      if (file) {
        put(target, patchChart(file.xml, readChart(file.xml, theme), chart.spec, data.get(chart) ?? NOTHING));
        types.set(target, typeOf(chart.src!) ?? `${TYPE}ml.chart+xml`);
        // Its styles and whatever else it points at come along.
        const own = waysOf(text(relationsPath(chart.src!)));
        const targets = relations(parts, chart.src!);
        if (own.length)
          put(
            relationsPath(target),
            xmlOfWays(
              own.map((way) => {
                const part = targets.get(way.Id);
                if (!part || part.external || !parts.has(part.target)) return way;
                const type = typeOf(part.target),
                  [, folder, name] = /^(.*\/)([^/]*?)\d*\.xml$/.exec(part.target) ?? [];
                if (!folder) return { ...way, Target: relative(target, part.target) };
                const copy = free(parts, folder, name);
                parts.set(copy, parts.get(part.target)!);
                if (type) types.set(copy, type);
                return { ...way, Target: relative(target, copy) };
              }),
            ),
          );
        const mine = anchored(file.anchor, chart.at, places.get(chart)!);
        const there = attributes(/^<[^>]*>/.exec(mine)![0]),
          spaces = file.spaces.flatMap(([key, value]) => (key in there ? [] : ` ${key}="${escape(value)}"`)).join("");
        list.push(
          mine
            .replace(/^(<[\w.:-]+)/, (_, tag) => `${tag}${spaces}`)
            .replace(new RegExp(`(\\sid|:id)="${attributes(/<[\w.-]*:?chart\b[^>]*>/.exec(mine)?.[0] ?? "")["r:id"]?.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") ?? "\u0000"}"`), (_, name) => `${name}="${id}"`)
            .replace(/(cNvPr\b[^>]*\sid=")\d+"/, (_, head) => `${head}${number}"`),
        );
        ways.push({ Id: id, Type: file.type, Target: relative(path, target) });
        continue;
      }
      if (chart.spec.kind === "other") continue;
      put(target, chartXml(chart.spec, data.get(chart) ?? NOTHING));
      types.set(target, `${TYPE}ml.chart+xml`);
      ways.push({ Id: id, Type: `${REL}/chart`, Target: relative(path, target) });
      list.push(
        `<xdr:twoCellAnchor xmlns:xdr="${DRAWING}" xmlns:a="${MAIN}">${cornerXml("from", chart.at.from)}${cornerXml("to", places.get(chart)!.to)}<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${number}" name="Chart ${number - 1}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="${CHART}"><c:chart xmlns:c="${CHART}" xmlns:r="${REL}" r:id="${id}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`,
      );
    }
    if (!changed) continue;
    const sheetWays = waysOf(frame.relations);
    if (!list.length) {
      frame.parts = frame.parts.filter((p) => p.name !== "drawing");
      frame.relations = xmlOfWays(sheetWays.filter((way) => way.Id !== drawing?.id));
      continue;
    }
    put(path, `${old?.head ?? '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'}${root}${list.join("")}</${/^<([\w.:-]+)/.exec(root)![1]}>`);
    if (ways.length) put(relationsPath(path), xmlOfWays(ways));
    else parts.delete(relationsPath(path));
    if (drawing) continue;
    drawing = { id: "fpDrawing", path };
    types.set(path, `${TYPE}+xml`);
    frame.relations = xmlOfWays([...sheetWays, { Id: drawing.id, Type: `${REL}/drawing`, Target: relative(frame.path, path) }]);
    frame.parts.push({ name: "drawing", raw: `<drawing xmlns:r="${REL}" r:id="${drawing.id}"/>` });
  }
}
