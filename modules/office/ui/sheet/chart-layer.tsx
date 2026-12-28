"use client";
// The charts of the open sheet, over the grid: drawn at their cells, cut off
// at the headings and at frozen rows and columns, chosen, moved and resized
// with a pointer, a finger or the keys. Moving the selection of cells only
// asks where the grid is, nothing is drawn again (view.follow).
import { createElement, memo, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { PencilSimple, Trash } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { IconButton } from "@/modules/ui/ui/ui-kit";
import type { Book } from "./book";
import { MIN, placeAt, rectOf, type Rect, type Sizes } from "./charts";
import type { Chart } from "./op";
import { Cells, NOTHING, type ChartData } from "./chart-data";
import { drawChart, inkOn, isWords, type Node } from "./chart-draw";
import { chartName, foreignText } from "./chart-names";
import { OVER_CELLS } from "./overlay";
import { FROZEN, HEAD_X, HEAD_Y, POINT, type SheetView } from "./view";

// ---- What there is ----

const numbers = new WeakMap<Book, number>();
let next = 0;
// Another text whenever the workbook or the open sheet is another one; not
// when only a cell is chosen.
const versionOf = (view: SheetView) => {
  if (!numbers.has(view.book)) numbers.set(view.book, ++next);
  return `${numbers.get(view.book)}:${view.book.changes}:${view.sheet}`;
};
type Now = { charts: Chart[]; version: string };
export function useCharts(view: SheetView): Now {
  const version = useSyncExternalStore(
    view.subscribe,
    () => versionOf(view),
    () => versionOf(view),
  );
  // Another one with each version, whatever the charts are.
  return useMemo(() => ({ charts: view.book.info.charts?.[view.sheet] ?? [], version }), [view, version]);
}
export const useChosen = (view: SheetView) =>
  useSyncExternalStore(
    view.subscribe,
    () => view.chart,
    () => null,
  );

// The values of the charts, read again when something changed. Formulas whose
// format rounds them are read from a copy of the workbook, in a pause; until
// then the chart stays as it was.
function useData(view: SheetView, charts: Chart[], version: string): Map<string, ChartData> {
  const [data, setData] = useState<{ sheet: string; all: Map<string, ChartData> }>({ sheet: "", all: new Map() }),
    last = useRef(data);
  useLayoutSync(() => {
    const { sheet } = view;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = (exact: boolean) => {
      const cells = new Cells(view.book, exact);
      try {
        const old = last.current.sheet === sheet ? last.current.all : new Map<string, ChartData>(),
          all = new Map(
            charts.map((chart) => {
              const now = chart.spec.kind === "other" ? { ...NOTHING, title: cells.text(chart.spec.title) } : cells.chart(chart.spec),
                before = old.get(chart.id);
              return [chart.id, before && JSON.stringify(before) === JSON.stringify(now) ? before : now] as const;
            }),
          );
        if (!exact && cells.rounded) return false;
        last.current = { sheet, all };
        setData(last.current);
        return true;
      } finally {
        cells.free();
      }
    };
    if (!charts.length) return;
    const first = last.current.sheet !== sheet || charts.some((chart) => !last.current.all.has(chart.id));
    if (!read(first)) timer = setTimeout(() => read(true), 250);
    return () => clearTimeout(timer);
    // `version` stands for everything read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, version]);
  return data.sheet === view.sheet ? data.all : new Map();
}

// ---- Where they are ----

// The sums of the sizes of rows and columns up to each, as far as asked for.
function sums(size: (n: number) => number) {
  const to = [0, 0];
  return (n: number) => {
    for (let at = to.length; at <= n; at++) to[at] = to[at - 1] + size(at - 1);
    return to[n];
  };
}

const elements = (nodes: (Node | string)[]): ReactNode[] => nodes.map((one, key) => (isWords(one) ? one : createElement(one[0], { key, ...Object.fromEntries(Object.entries(one[1]).map(([name, value]) => [name.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase()), value])) }, ...(one[2].length ? elements(one[2]) : []))));
export const Picture = memo(function Picture({ chart, data, width, height, language, name, foreign }: { chart: Chart; data: ChartData; width: number; height: number; language: string; name: string; foreign: string }) {
  const { spec } = chart,
    ink = inkOn(spec.paper);
  const nodes = useMemo(() => drawChart(spec, data, { width, height, language, paper: spec.paper && spec.paper !== "none" ? spec.paper.slice(0, 7) : "var(--bg)", ink, point: POINT, foreign, hints: true }), [spec, data, width, height, language, ink, foreign]);
  return (
    <svg className="block h-full w-full" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={name} color={ink || undefined}>
      {elements(nodes)}
    </svg>
  );
});

type Pull = { id: string; how: string; x: number; y: number; from: Rect; rect: Rect; moved: boolean };
const WAYS = new Map([["arrowleft", [-1, 0]], ["arrowright", [1, 0]], ["arrowup", [0, -1]], ["arrowdown", [0, 1]]]);
// The parts of its frame that resize it: where each one is.
const HANDLES = [
  ["nw", "top-0 left-0 cursor-nwse-resize"],
  ["n", "top-0 left-1/2 cursor-ns-resize"],
  ["ne", "top-0 left-full cursor-nesw-resize"],
  ["e", "top-1/2 left-full cursor-ew-resize"],
  ["se", "top-full left-full cursor-nwse-resize"],
  ["s", "top-full left-1/2 cursor-ns-resize"],
  ["sw", "top-full left-0 cursor-nesw-resize"],
  ["w", "top-1/2 left-0 cursor-ew-resize"],
];
function pulled(from: Rect, how: string, dx: number, dy: number): Rect {
  if (how === "move") return { ...from, x: Math.max(0, from.x + dx), y: Math.max(0, from.y + dy) };
  let { x, y, w, h } = from;
  if (how.includes("e")) w = Math.max(MIN.w, w + dx);
  if (how.includes("s")) h = Math.max(MIN.h, h + dy);
  if (how.includes("w")) {
    const left = Math.max(0, Math.min(x + w - MIN.w, x + dx));
    [x, w] = [left, x + w - left];
  }
  if (how.includes("n")) {
    const top = Math.max(0, Math.min(y + h - MIN.h, y + dy));
    [y, h] = [top, y + h - top];
  }
  return { x, y, w, h };
}

export function Charts({ view, readOnly, editing, edit, leave }: { view: SheetView; readOnly: boolean; editing: boolean; edit: () => void; leave: () => void }) {
  // The compiler would keep what is read from the workbook: it is always the same object.
  "use no memo";
  const t = useT(),
    now = useCharts(view),
    { charts, version } = now,
    chosen = useChosen(view),
    data = useData(view, charts, version),
    layer = useRef<HTMLDivElement>(null);
  const [pull, setPull] = useState<Pull | null>(null),
    pulling = useRef<Pull | null>(null);
  const place = (pull: Pull | null) => {
    pulling.current = pull;
    setPull(pull);
  };
  const { rows, columns, frozen, sizes } = useMemo(() => {
    const i = view.index,
      m = view.live,
      sizes: Sizes = { row: (n) => m.getRowHeight(i, n), column: (n) => m.getColumnWidth(i, n) };
    return { version, rows: sums(sizes.row), columns: sums(sizes.column), sizes, frozen: { rows: m.getFrozenRowsCount(i), columns: m.getFrozenColumnsCount(i) } };
  }, [view, version]);
  const ice = { x: columns(frozen.columns + 1), y: rows(frozen.rows + 1) },
    gap = { x: frozen.columns ? FROZEN : 0, y: frozen.rows ? FROZEN : 0 };
  const placed = useMemo(() => charts.map((chart) => ({ chart, rect: rectOf(chart.at, sizes) })), [charts, sizes]),
    shown = placed.map((one) => (pull?.id === one.chart.id ? { ...one, rect: pull.rect } : one)).filter(({ rect }) => rect.w >= 1 && rect.h >= 1),
    far = { x: Math.max(0, ...shown.map(({ rect }) => rect.x + rect.w)), y: Math.max(0, ...shown.map(({ rect }) => rect.y + rect.h)) };

  // Each part of a sheet with frozen rows or columns shows its part of them.
  const panes = [
    { key: "main", left: ice.x + gap.x, top: ice.y + gap.y, wide: 0, tall: 0, x: true, y: true },
    ...(frozen.columns ? [{ key: "left", left: 0, top: ice.y + gap.y, wide: ice.x, tall: 0, x: false, y: true }] : []),
    ...(frozen.rows ? [{ key: "top", left: ice.x + gap.x, top: 0, wide: 0, tall: ice.y, x: true, y: false }] : []),
    ...(frozen.rows && frozen.columns ? [{ key: "corner", left: 0, top: 0, wide: ice.x, tall: ice.y, x: false, y: false }] : []),
  ];
  const inPane = (pane: (typeof panes)[number], rect: Rect) => (pane.x ? rect.x + rect.w > ice.x : rect.x < ice.x) && (pane.y ? rect.y + rect.h > ice.y : rect.y < ice.y);
  // How far the grid is scrolled: moves the charts along, unless they are
  // where they should be.
  const { x: right, y: bottom } = far;
  useLayoutSync(() => {
    const el = layer.current;
    if (!el) return;
    let last = "";
    const follow = () => {
      const { top_row, left_column } = view.live.getSelectedView(),
        [r, c] = [Math.max(frozen.rows + 1, top_row), Math.max(frozen.columns + 1, left_column)];
      const now = `${r}:${c}`;
      if (now === last) return;
      last = now;
      // Beyond the last chart nobody has to add up thousands of rows.
      const until = (sum: (n: number) => number, n: number, end: number) => {
        let at = 1;
        while (at < n && sum(at) <= end) at = Math.min(n, at + 64);
        return sum(at);
      };
      el.style.setProperty("--sheet-x", `${-until(columns, c, right)}px`);
      el.style.setProperty("--sheet-y", `${-until(rows, r, bottom)}px`);
    };
    follow();
    return view.follow(follow);
  }, [view, frozen, columns, rows, right, bottom]);

  // The one that is chosen has the focus, unless a panel or menu has it.
  useLayoutSync(() => {
    if (!chosen || !now.charts.some((chart) => chart.id === chosen)) return;
    const el = document.activeElement;
    if (el && el !== document.body && !el.closest(".office-sheet-grid")) return;
    layer.current?.querySelector<HTMLElement>(`[data-chart="${CSS.escape(chosen)}"][tabindex]`)?.focus({ preventScroll: true });
  }, [chosen, now]);

  const put = (chart: Chart, rect: Rect) => view.run([{ k: "chart", s: view.sheet, id: chart.id, at: placeAt(rect, sizes, !chart.at.to) }]);
  const remove = (chart: Chart) => {
    view.run([{ k: "chart", s: view.sheet, id: chart.id, gone: true }]);
    view.pick(null);
    leave();
  };
  // The grid lies beneath: what scrolls over a chart scrolls the grid.
  const scroll = (dx: number, dy: number) => layer.current?.closest(".office-sheet-body")?.querySelector(".office-sheet-grid .ic-worksheet-wrapper")?.scrollBy(dx, dy);
  useSubscription(() => {
    const el = layer.current;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey) return;
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 25 : 1;
      scroll((event.shiftKey ? event.deltaY : event.deltaX) * unit, (event.shiftKey ? 0 : event.deltaY) * unit);
    };
    el?.addEventListener("wheel", wheel, { passive: false });
    return () => el?.removeEventListener("wheel", wheel);
  }, []);
  const finger = useRef<{ x: number; y: number; far: boolean } | null>(null);

  const down = (event: PointerEvent<HTMLElement>, chart: Chart, rect: Rect) => {
    const { target } = event;
    if (event.button !== 0 || !event.isPrimary || (target instanceof Element && target.closest(".office-sheet-chart-tools"))) return;
    const how = (target instanceof HTMLElement && target.dataset.pull) || "move";
    event.currentTarget.setPointerCapture(event.pointerId);
    // A finger scrolls, unless the chart is chosen already.
    if (readOnly || (event.pointerType === "touch" && chosen !== chart.id)) {
      finger.current = { x: event.clientX, y: event.clientY, far: false };
      return;
    }
    if (chosen !== chart.id) view.pick(chart.id);
    event.currentTarget.focus({ preventScroll: true });
    pulling.current = { id: chart.id, how, x: event.clientX, y: event.clientY, from: rect, rect, moved: false };
  };
  const move = (event: PointerEvent<HTMLElement>) => {
    const from = finger.current;
    if (from) {
      const [dx, dy] = [event.clientX - from.x, event.clientY - from.y];
      if (!from.far && Math.hypot(dx, dy) < 6) return;
      scroll(-dx, -dy);
      finger.current = { x: event.clientX, y: event.clientY, far: true };
      return;
    }
    const now = pulling.current;
    if (!now) return;
    const [dx, dy] = [event.clientX - now.x, event.clientY - now.y];
    if (!now.moved && Math.hypot(dx, dy) < 4) return;
    place({ ...now, moved: true, rect: pulled(now.from, now.how, dx, dy) });
  };
  const up = (chart: Chart, event: PointerEvent<HTMLElement>) => {
    const touched = finger.current,
      now = pulling.current;
    finger.current = null;
    if (touched && !touched.far && !readOnly) {
      view.pick(chart.id);
      event.currentTarget.focus({ preventScroll: true });
    }
    place(null);
    if (now?.moved) put(chart, now.rect);
  };
  const keys = (event: KeyboardEvent<HTMLElement>, chart: Chart, rect: Rect) => {
    if (event.target !== event.currentTarget) return;
    const key = event.key.toLowerCase(),
      way = WAYS.get(key);
    const mine = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    if (key === "escape") {
      mine();
      if (pulling.current) return place(null);
      view.pick(null);
      leave();
    } else if (readOnly) return;
    else if (way && !event.ctrlKey && !event.metaKey) {
      mine();
      const step = event.altKey ? 1 : 10;
      put(chart, pulled(rect, event.shiftKey ? "se" : "move", way[0] * step, way[1] * step));
    } else if (key === "delete" || key === "backspace") {
      mine();
      remove(chart);
    } else if (key === "enter" || key === " ") {
      mine();
      edit();
    } else if ((event.ctrlKey || event.metaKey) && (key === "z" || key === "y")) {
      mine();
      if (key === "y" || event.shiftKey) view.redo();
      else view.undo();
    }
  };

  return (
    <div className={`z-1 ${OVER_CELLS}`} ref={layer}>
      {shown.length > 0 &&
        panes.map((pane) => (
          <div
            key={pane.key}
            className="absolute right-0 bottom-0 overflow-hidden"
            ref={(el) => {
              if (!el) return;
              el.style.left = `${HEAD_X + pane.left}px`;
              el.style.top = `${HEAD_Y + pane.top}px`;
              el.style.width = pane.wide ? `${pane.wide}px` : "";
              el.style.height = pane.tall ? `${pane.tall}px` : "";
            }}
          >
            <div className="absolute top-0 left-0 size-0 data-x:left-(--sheet-x) data-y:top-(--sheet-y)" data-x={pane.x || undefined} data-y={pane.y || undefined}>
              {shown.map(({ chart, rect }) => {
                if (!inPane(pane, rect)) return null;
                const of = data.get(chart.id) ?? NOTHING,
                  name = chartName(chart.spec, of, t),
                  on = chosen === chart.id,
                  // One of its parts is the chart, the others only its look.
                  main = panes.find((one) => inPane(one, rect)) === pane;
                const [w, h] = [Math.round(rect.w), Math.round(rect.h)];
                return (
                  <div
                    key={chart.id}
                    className={`pointer-events-auto absolute cursor-default touch-none text-foreground select-none focus-visible:outline-2 focus-visible:outline-primary focus-visible:ring-4 focus-visible:ring-blue-light data-on:z-1 data-on:cursor-move data-on:outline-2 data-on:outline-primary ${chart.spec.paper === "none" ? "" : "bg-background outline-1 outline-border"}`}
                    data-chart={chart.id}
                    data-on={on || undefined}
                    data-paper={chart.spec.paper === "none" ? "none" : undefined}
                    data-small={h < 110 || w < 150 || undefined}
                    role={main ? "group" : undefined}
                    aria-roledescription={main ? t("Diagramm", "chart") : undefined}
                    aria-label={main ? name : undefined}
                    aria-hidden={main ? undefined : true}
                    tabIndex={main ? 0 : undefined}
                    ref={(el) => {
                      if (!el) return;
                      el.style.left = `${rect.x}px`;
                      el.style.top = `${rect.y}px`;
                      el.style.width = `${rect.w}px`;
                      el.style.height = `${rect.h}px`;
                    }}
                    onFocus={(event) => event.target === event.currentTarget && !readOnly && chosen !== chart.id && event.currentTarget.matches(":focus-visible") && view.pick(chart.id)}
                    onPointerDown={(event) => down(event, chart, rect)}
                    onPointerMove={move}
                    onPointerUp={(event) => up(chart, event)}
                    onPointerCancel={() => {
                      finger.current = null;
                      place(null);
                    }}
                    onDoubleClick={() => !readOnly && edit()}
                    onKeyDown={(event) => keys(event, chart, rect)}
                  >
                    {data.has(chart.id) && <Picture chart={chart} data={of} width={w} height={h} language={view.language} name={name} foreign={foreignText(chart.spec, t)} />}
                    {on && !readOnly && (
                      <>
                        {HANDLES.map(([how, where]) => (
                          <i
                            key={how}
                            data-pull={how}
                            className={`absolute -m-1.25 size-2.5 rounded-(--radius-xs) border-2 border-primary bg-background after:absolute after:-inset-2 after:content-[''] pointer-coarse:after:-inset-4.75 ${where}`}
                            aria-hidden
                          />
                        ))}
                        {main && !editing && (
                          <div className="office-sheet-chart-tools absolute top-2 right-2 flex gap-0.5 rounded-(--radius-lg) border border-border bg-background p-0.5">
                            <IconButton size="sm" className="tasks-field-touch:size-11" icon={<PencilSimple />} label={t("Diagramm bearbeiten", "Edit chart")} onClick={edit} />
                            <IconButton size="sm" className="tasks-field-touch:size-11" icon={<Trash />} label={t("Diagramm löschen", "Delete chart")} onClick={() => remove(chart)} />
                          </div>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
    </div>
  );
}
