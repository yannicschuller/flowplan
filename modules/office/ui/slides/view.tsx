"use client";
// A slide as it looks: in the editor, in the list of slides and presented.
import { Component, createContext, lazy, memo, Suspense, useContext, useMemo, useRef, type ReactNode } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { type Cell, type Deck, type El, type ImageEl, type Layout, type Level, type LineEl, type Para, type RunStyle, type FigureEl, type Slide, type TableEl, isEmptyText, stacked } from "./model";
import { bullets, levelOf } from "./text";
import { dashes, endPath, linePath, outline, textRoom } from "./shapes";

const Native = lazy(() => import("./native"));

// Sets styles through the element's style object: no style attributes in
// the markup, and what a former render set and this one does not goes away.
const styled = new WeakMap<Element, string[]>();
export type Styles = Record<string, string | number | undefined | false>;
// A bare number is pixels.
const isPixels = (value: string | number): value is number => typeof value === "number";
export function setStyles(el: HTMLElement | SVGElement, styles: Styles) {
  const names: string[] = [];
  for (const [name, value] of Object.entries(styles)) {
    if (value === undefined || value === false || value === "") continue;
    el.style.setProperty(name, isPixels(value) ? `${+value.toFixed(3)}px` : value);
    names.push(name);
  }
  for (const name of styled.get(el) ?? []) if (!names.includes(name)) el.style.removeProperty(name);
  styled.set(el, names);
}
export const css = (styles: Styles) => (el: HTMLElement | SVGElement | null) => {
  if (el) setStyles(el, styles);
};

// The pictures by the name the deck uses for them.
export const Pictures = createContext<(key: string) => string | undefined>(() => undefined);
// What a slide needs of its deck, and how it is shown: "edit" shows what an
// empty place is for.
export type Frame = { deck: Pick<Deck, "w" | "h">; pt: number; number: number; mode: "edit" | "view" };
export const FrameContext = createContext<Frame>({ deck: { w: 1920, h: 1080 }, pt: 2, number: 1, mode: "view" });
// The text that is being edited: its element puts the editor in its place.
export type EditSlot = { id: string; cell?: string; render: (props: TextProps) => ReactNode } | null;
export const EditContext = createContext<EditSlot>(null);

// Fonts this device may not have, with ones of the same widths first.
const LIKE = new Map([
  ["calibri", "Carlito"],
  ["calibri light", "Carlito"],
  ["cambria", "Caladea"],
  ["arial", '"Liberation Sans", Helvetica'],
  ["helvetica", '"Liberation Sans", Arial'],
  ["times new roman", '"Liberation Serif", Times'],
  ["courier new", '"Liberation Mono", Courier'],
  ["aptos", '"Segoe UI", Carlito'],
  ["aptos display", '"Segoe UI", Carlito'],
  ["georgia", "Gelasio"],
]);
const KIND: [RegExp, string][] = [[/mono|courier|consol|code/i, "monospace"], [/times|georgia|garamond|cambria|palatino|book|serif(?<!sans.?serif)|minion|baskerville|didot|bodoni/i, "serif"]];
export const fontStack = (name: string | undefined) => {
  if (!name) return "Arial, sans-serif";
  const generic = KIND.find(([pattern]) => pattern.test(name))?.[1] ?? "sans-serif",
    like = LIKE.get(name.toLowerCase());
  return `"${name.replace(/["\\]/g, "")}", ${like ? `${like}, ` : ""}${generic === "sans-serif" ? "Arial, " : ""}${generic}`;
};

// ---- Text ----
export type TextProps = { paras: Para[]; levels: Level[] | undefined; scale?: number; tighter?: number };
function lookStyles(style: RunStyle, pt: number) {
  const line = [style.u && "underline", style.x && "line-through"].filter(Boolean).join(" ");
  return {
    "font-family": style.f && fontStack(style.f),
    "font-size": style.s && `calc(${+(style.s * pt * (style.base ? 0.66 : 1)).toFixed(3)}px * var(--os-fit, 1))`,
    "font-weight": style.b === undefined ? undefined : style.b ? "700" : "400",
    "font-style": style.i === undefined ? undefined : style.i ? "italic" : "normal",
    "text-decoration-line": style.u === undefined && style.x === undefined ? undefined : line || "none",
    color: style.c,
    "background-color": style.hl,
    "vertical-align": style.base ? `${style.base / 100}em` : undefined,
    "letter-spacing": style.sp ? style.sp * pt : undefined,
    "text-transform": style.cap === "all" ? "uppercase" : undefined,
    "font-variant-caps": style.cap === "small" ? "small-caps" : undefined,
  } satisfies Styles;
}
// Paints paragraphs into an element: the same for showing and for editing,
// where every part carries what it is made of (text-editor.tsx reads it).
export function paint(root: HTMLElement, { paras, levels, scale, tighter }: TextProps, { pt, number }: Pick<Frame, "pt" | "number">, editing = false) {
  const signs = bullets(paras, levels);
  root.style.setProperty("--os-fit", String(scale ?? 1));
  root.replaceChildren(
    ...paras.map((para, i) => {
      const { runs, ...own } = para,
        level = levelOf(levels, para),
        style = { ...level, ...own };
      const first = { ...level, ...(runs.find((r) => r.t) ?? runs[0]) };
      const p = document.createElement("div");
      p.className = "os-p";
      const listed = !!signs[i];
      setStyles(p, {
        ...lookStyles({ f: first.f, s: first.s, b: level.b, i: level.i, c: level.c, cap: level.cap }, pt),
        "text-align": style.al === "ctr" ? "center" : style.al === "r" ? "right" : style.al === "just" ? "justify" : undefined,
        "padding-inline-start": style.ml || undefined,
        "text-indent": (listed ? style.ind : Math.max(style.ind ?? 0, -(style.ml ?? 0))) || undefined,
        "margin-top": i && style.sb ? `calc(${style.sb * pt}px * var(--os-fit, 1))` : undefined,
        "margin-bottom": style.sa ? style.sa * pt : undefined,
        "line-height": style.lh === undefined ? undefined : style.lh < 0 ? -style.lh * pt : String(+(style.lh * 1.2 * (1 - (tighter ?? 0))).toFixed(3)),
        "--os-sign": listed ? `${Math.max(0, -(style.ind ?? 0))}px` : undefined,
        "--os-sign-font": listed && style.bu === "char" ? 'Arial, "Liberation Sans", sans-serif' : undefined,
        "--os-sign-ink": listed ? (first.c ?? "currentColor") : undefined,
      });
      if (listed) p.dataset.sign = signs[i];
      if (editing) p.dataset.p = JSON.stringify(own);
      for (const run of runs.length ? runs : [{ t: "" }]) {
        const { t, ...look } = run,
          span = document.createElement("span");
        setStyles(span, lookStyles({ f: level.f, s: level.s, ...look, c: look.c ?? look.lc, u: look.u ?? (look.href ? true : level.u), x: look.x ?? level.x }, pt));
        if (editing) {
          span.dataset.r = JSON.stringify(look);
          if (run.fld !== undefined) {
            span.contentEditable = "false";
            span.dataset.t = t;
          }
        }
        span.textContent = run.fld === "slidenum" ? String(number) : t.replace(/\v/g, "\n");
        p.append(span);
      }
      // A line needs something to stand on.
      const text = p.textContent ?? "";
      if (!text || text.endsWith("\n")) p.lastElementChild!.append(document.createElement("br"));
      return p;
    }),
  );
}
function Text(props: TextProps) {
  const ref = useRef<HTMLDivElement>(null);
  const frame = useContext(FrameContext);
  const { paras, levels, scale, tighter } = props;
  useLayoutSync(() => {
    if (ref.current) paint(ref.current, { paras, levels, scale, tighter }, frame);
  }, [paras, levels, scale, tighter, frame]);
  return <div ref={ref} className="os-text" />;
}

// ---- Elements ----
const VERTICAL = new Map([["vert", "vertical-rl"], ["eaVert", "vertical-rl"], ["vert270", "sideways-lr"], ["mongolianVert", "vertical-lr"], ["wordArtVert", "vertical-rl"]]);
function Outline({ el }: { el: FigureEl }) {
  const picture = useContext(Pictures);
  const own = el.prst !== "custom" ? outline(el.prst, el.w, el.h, el.adj) : null,
    path = own ? null : el.path;
  if (el.fill === "none" && !el.line) return null;
  const d = own ?? path?.d ?? outline("rect", el.w, el.h)!;
  const flat = !/gradient\(|url\(/.test(el.fill);
  // Gradients and pictures are cut out of a box with the shape's outline.
  const fill = el.fill.replace(/url\((b:[^)]*)\)/, (_, key) => `url("${picture(key) ?? ""}")`);
  const hole = el.prst === "donut" || el.prst === "frame";
  // A tail that reaches out of the box has the colour next to it.
  const tail = !flat && /^(wedge|cloud)/.test(el.prst) ? (el.fill.match(/#[0-9a-f]{6}|rgba?\([^)]*\)/gi)?.at(-1) ?? "none") : "none";
  const box = path ? `0 0 ${path.w} ${path.h}` : `0 0 ${el.w || 1} ${el.h || 1}`;
  return (
    <>
      {tail !== "none" && (
        <svg className="os-outline" viewBox={box} preserveAspectRatio="none" aria-hidden>
          <path d={d} fill={tail} />
        </svg>
      )}
      {!flat && <div className="os-fill" ref={css({ background: fill, "background-size": "cover", "background-position": "center", "clip-path": own && el.prst !== "rect" ? `path(${hole ? "evenodd" : "nonzero"}, "${own}")` : undefined })} />}
      <svg className="os-outline" viewBox={box} preserveAspectRatio="none" ref={css({ filter: el.shadow && `drop-shadow(${el.shadow})` })} aria-hidden>
        <path d={d} fill={flat ? el.fill : "none"} fillRule={path?.rule ?? (hole ? "evenodd" : undefined)} stroke={el.line?.c ?? "none"} strokeWidth={el.line?.w} strokeDasharray={dashes(el.line?.d, el.line?.w ?? 1)} vectorEffect={path ? "non-scaling-stroke" : undefined} />
      </svg>
    </>
  );
}
export function usePlaceText() {
  const t = useT();
  return (el: FigureEl): string => {
    const type = el.ph?.type;
    if (type === "title" || type === "ctrTitle") return t("Titel hinzufügen", "Add a title");
    if (type === "subTitle") return t("Untertitel hinzufügen", "Add a subtitle");
    return t("Text hinzufügen", "Add text");
  };
}
function Figure({ el }: { el: FigureEl }) {
  const frame = useContext(FrameContext),
    slot = useContext(EditContext);
  const placeText = usePlaceText();
  const editing = slot?.id === el.id;
  const empty = isEmptyText(el.paras) && !editing;
  const room = textRoom(el.prst, el.w, el.h, el.adj),
    ins = el.ins ?? [14, 7, 14, 7];
  const waiting = empty && el.ph && frame.mode === "edit";
  return (
    <>
      <Outline el={el} />
      {(!empty || waiting) && (
        <div
          className="os-body"
          data-anchor={el.anchor ?? "t"}
          data-nowrap={el.nowrap || undefined}
          data-prompt={waiting || undefined}
          ref={css({ "padding-left": room[0] * el.w + ins[0], "padding-top": room[1] * el.h + ins[1], "padding-right": room[2] * el.w + ins[2], "padding-bottom": room[3] * el.h + ins[3], "writing-mode": el.vert && VERTICAL.get(el.vert) })}
        >
          {editing ? (
            slot.render({ paras: el.paras ?? [], levels: el.levels, scale: el.scale, tighter: el.lnred })
          ) : (
            <Text paras={waiting ? [{ runs: [{ t: placeText(el) }] }] : (el.paras ?? [])} levels={el.levels} scale={el.scale} tighter={el.lnred} />
          )}
        </div>
      )}
    </>
  );
}
function Picture({ el }: { el: ImageEl }) {
  const url = useContext(Pictures)(el.src2);
  const { l, r, t, b } = el.crop ?? { l: 0, r: 0, t: 0, b: 0 };
  const across = 1 - l - r || 1,
    down = 1 - t - b || 1;
  return (
    <div className="os-picture" ref={css({ "border-radius": el.radius || undefined, outline: el.line ? `${el.line.w}px solid ${el.line.c}` : undefined })}>
      {url && <img src={url} alt={el.alt ?? ""} draggable={false} ref={css({ left: `${(-l / across) * 100}%`, top: `${(-t / down) * 100}%`, width: `${100 / across}%`, height: `${100 / down}%` })} />}
      {el.video && (
        <svg className="os-play" viewBox="0 0 100 100" aria-hidden>
          <circle cx="50" cy="50" r="48" />
          <path d="M40 30L72 50L40 70Z" />
        </svg>
      )}
    </div>
  );
}
function LineView({ el }: { el: LineEl }) {
  const { d, ends } = linePath(el),
    line = el.line ?? { c: "transparent", w: 1 };
  return (
    <svg className="os-line" width={el.w || 1} height={el.h || 1} aria-hidden>
      {/* Wide enough to be hit. */}
      <path className="os-hit" d={d} strokeWidth={Math.max(24, line.w)} />
      <path d={d} fill="none" stroke={line.c} strokeWidth={line.w} strokeDasharray={dashes(line.d, line.w)} />
      {[el.head, el.tail].map((type, i) => {
        if (!type) return null;
        const end = endPath(type),
          { at, angle } = ends[i];
        return <path key={i} d={end.d} transform={`translate(${at[0]} ${at[1]}) rotate(${angle}) scale(${Math.max(2, line.w)})`} fill={end.open ? "none" : line.c} stroke={end.open ? line.c : "none"} strokeWidth={end.open ? 1 : 0} />;
      })}
    </svg>
  );
}
function Table({ el }: { el: TableEl }) {
  const slot = useContext(EditContext);
  const { look } = el;
  const looks = (cell: Cell, r: number) => {
    const head = el.hdr && r === 0;
    return { fill: cell.fill ?? (head ? look.head.fill : el.band && (r - (el.hdr ? 1 : 0)) % 2 === 0 ? look.alt : look.fill), c: head ? look.head.c : look.c, b: head ? look.b : undefined };
  };
  return (
    <table className="os-table">
      <colgroup>
        {el.cols.map((w, c) => (
          <col key={c} ref={css({ width: w })} />
        ))}
      </colgroup>
      <tbody>
        {el.rows.map((row, r) => (
          <tr key={r} ref={css({ height: row.h })}>
            {row.cells.map((cell, c) => {
              if (cell.cov) return null;
              const { fill, c: ink, b } = looks(cell, r),
                level: Level = { ...el.level, c: ink, b },
                at = `${r},${c}`,
                edges = (cell.bd ?? []).map((line) => (line === null ? "0 none" : line ? `${line.w}px solid ${line.c}` : undefined)),
                grid = look.grid === "none" ? undefined : `2px solid ${look.grid}`;
              const text = { paras: cell.paras, levels: [level] };
              return (
                <td key={c} data-cell={at} colSpan={cell.cs} rowSpan={cell.rs} data-anchor={cell.an ?? "t"} ref={css({ background: fill === "none" ? undefined : fill, "border-left": edges[0] ?? grid, "border-top": edges[1] ?? grid, "border-right": edges[2] ?? grid, "border-bottom": edges[3] ?? grid })}>
                  {slot?.id === el.id && slot.cell === at ? slot.render(text) : <Text {...text} />}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
function Other({ el }: { el: Extract<El, { kind: "other" }> }) {
  const t = useT();
  const mode = useContext(FrameContext).mode;
  if (el.what === "hidden" || mode !== "edit") return null;
  const name = { smartart: t("SmartArt", "SmartArt"), chart: t("Diagramm", "Chart"), object: t("Eingebettetes Objekt", "Embedded object") }[el.what];
  return (
    <div className="os-other">
      <span>{name}</span>
      <small>{t("Bleibt in der Datei, wird hier aber nicht dargestellt", "Stays in the file but is not shown here")}</small>
    </div>
  );
}

// A chart that cannot be drawn is named instead.
class Drawn extends Component<{ el: El; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? <Other el={{ ...this.props.el, kind: "other", what: "chart" }} /> : this.props.children;
  }
}

export const Element = memo(function Element({ el }: { el: El }) {
  if (el.kind === "other" && el.what === "hidden") return null;
  let inside: ReactNode;
  if (el.kind === "shape") inside = <Figure el={el} />;
  else if (el.kind === "image") inside = <Picture el={el} />;
  else if (el.kind === "line") inside = <LineView el={el} />;
  else if (el.kind === "table") inside = <Table el={el} />;
  else if (el.kind === "native")
    inside = (
      <Drawn el={el}>
        <Suspense fallback={null}>
          <Native el={el} />
        </Suspense>
      </Drawn>
    );
  else if (el.kind === "group")
    inside = (
      <div className="os-group" ref={css({ left: 0, top: 0, width: el.gw, height: el.gh, transform: `scale(${el.gw ? el.w / el.gw : 1}, ${el.gh ? el.h / el.gh : 1}) translate(${-el.gx}px, ${-el.gy}px)` })}>
        {stacked(el.kids).map((kid) => (
          <Element key={kid.id} el={kid} />
        ))}
      </div>
    );
  else inside = <Other el={el} />;
  const mirrored = el.kind === "image" ? `${el.fh ? " scaleX(-1)" : ""}${el.fv ? " scaleY(-1)" : ""}` : "";
  return (
    <div className="os-el" data-el={el.id} data-kind={el.kind} data-flip={el.kind === "shape" ? `${el.fh ? "h" : ""}${el.fv ? "v" : ""}` || undefined : undefined} ref={css({ left: el.x, top: el.y, width: el.w, height: el.h, transform: el.rot || mirrored ? `rotate(${el.rot ?? 0}deg)${mirrored}` : undefined })}>
      {inside}
    </div>
  );
});

export function backgroundOf(slide: Slide, layout: Layout | undefined, picture: (key: string) => string | undefined): Styles {
  const value = slide.bg ?? layout?.bg ?? "#ffffff";
  const key = /^url\((b:.*)\)$/.exec(value)?.[1];
  return key ? { "background-image": `url("${picture(key) ?? ""}")`, "background-size": "100% 100%" } : { background: value };
}
// The slide in its own pixels; whoever shows it scales it.
export const SlideView = memo(function SlideView({ slide, layout, frame }: { slide: Slide; layout: Layout | undefined; frame: Frame }) {
  const picture = useContext(Pictures);
  return (
    <FrameContext.Provider value={frame}>
      <div className="os-slide" ref={css({ width: frame.deck.w, height: frame.deck.h, ...backgroundOf(slide, layout, picture) })}>
        {!slide.plain && layout && (
          <div className="os-back">
            {layout.back.map((el) => (
              <Element key={el.id} el={el} />
            ))}
          </div>
        )}
        {stacked(slide.els).map((el) => (
          <Element key={el.id} el={el} />
        ))}
      </div>
    </FrameContext.Provider>
  );
});
// Scaled to a width.
export const Miniature = memo(function Miniature({ slide, layout, frame, number = 1, width }: { slide: Slide; layout: Layout | undefined; frame: Omit<Frame, "number">; number?: number; width: number }) {
  const scale = width / frame.deck.w;
  const own = useMemo(() => ({ ...frame, number }), [frame, number]);
  return (
    <span className="relative block overflow-hidden rounded-(--radius-xs) ring-1 ring-border" aria-hidden inert ref={css({ width, height: frame.deck.h * scale })}>
      <span className="absolute top-0 left-0 block origin-top-left" ref={css({ transform: `scale(${scale})` })}>
        <SlideView slide={slide} layout={layout} frame={own} />
      </span>
    </span>
  );
});
