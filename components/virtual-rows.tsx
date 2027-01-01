"use client";
// The rows of a long table or the lines of a long timeline
// (components/database-timeline.tsx), drawn only in and near the visible part (#1417):
// a table of 10,000 records keeps a few dozen rows in the page, whatever
// scrolls it (the page, a document with the table inline, a split view's
// frame, a dialog). Spacer rows above and below stand for the others, so
// the scrollbar covers every record and End or a dragged scrollbar reach
// the last one. Rows are measured once drawn; the others count with the
// average height. Kept drawn wherever they are: the focused row (a cell
// being edited, a handle lifted with the keyboard) and the rows the view
// names (`keep`: the open record, the edited cell's row) or holds
// (holdRow(): the row being dragged). A window of a
// large database (components/row-window.ts) has fewer records loaded than
// it shows (`total`): `onNeed` asks for more as the window nears them.
// Printing draws the rows that are not drawn too (withAllRows(),
// components/print-page.ts).
//
// Rows above the visible part that turn out taller or shorter than expected
// must not move what one reads: the list scrolls by the difference itself
// (`pin`). Safari has no scroll anchoring, and Chromium's misses some of
// these changes; it rests while the list draws, or both would scroll. For
// the same reason the average height of the rows not
// measured yet is taken once, from the first ones, and then stays.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { flushSync } from "react-dom";
import { rowOffsets, rowRange, rowRuns } from "@/lib/virtual-rows";

// Tables and timelines with at least this many records draw only the visible
// ones; shorter tables keep drawing their rows in steps (MoreRows,
// components/database-view.tsx), shorter timelines all their lines.
export const VIRTUAL_MIN = 1000;
// A row's height until one is measured, and the rows drawn before then.
const ESTIMATE = 45;
const FIRST = 40;
/** How many rows of a table are printed at most; the copy says how many are missing. */
export const PRINT_ROWS_MAX = 1000;
// Drawing and measuring settle after one or two rounds; should they ever
// not, the next frame goes on instead of React giving up on the page.
const ROUNDS = 10;

type Instance = {
  /** Draws the rows to print, whatever is visible (false: no longer). */
  all: (on: boolean) => void;
  reveal: (key: string) => boolean;
  anchor: () => Element | null;
  keys: () => string[];
  /** The keys that are records (a timeline has lines of groups as well). */
  records: () => string[];
  /** Whether this list draws the row element. */
  has: (row: Element) => boolean;
  /** The element of a row, drawn if it is not. */
  element: (index: number) => HTMLElement | null;
  update: () => void;
};
const instances = new Set<Instance>();
// The lists inside `root`, in the order of the page.
function listsIn(root: Element) {
  return [...instances]
    .filter((i) => {
      const anchor = i.anchor();
      return !!anchor && root.contains(anchor);
    })
    .sort((a, b) => (a.anchor()!.compareDocumentPosition(b.anchor()!) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
}
// The row being dragged: gone from the page, a finger's touch would end with it.
let held: string | null = null;
/** Keeps a row drawn wherever the list scrolls (null: no longer). */
export function holdRow(key: string | null) {
  if (held === key) return;
  held = key;
  for (const i of instances) i.update();
}
// Raised whenever a list draws other rows: boxes measured before are stale
// (the drag's rowBoxes() in components/database-view.tsx).
let drawn = 0;
export const virtualDrawn = () => drawn;

/** Runs `copy` with the rows of the lists inside `root` drawn (printing copies the page). */
export function withAllRows<T>(root: Element, copy: () => T): T {
  const list = listsIn(root);
  if (!list.length) return copy();
  flushSync(() => list.forEach((i) => i.all(true)));
  try {
    return copy();
  } finally {
    list.forEach((i) => i.all(false));
  }
}

/** Draws the row with this key (scrolled to it) when a list inside `root` has it but does not draw it. */
export function revealRow(root: Element | null | undefined, key: string) {
  if (!root) return;
  for (const i of listsIn(root)) if (i.reveal(key)) return;
}

/** The records of the lists inside `root` in the order of the page, drawn or not (null: no such list). */
export function virtualKeys(root: Element | null | undefined): string[] | null {
  const lists = root ? listsIn(root) : [];
  return lists.length ? lists.flatMap((i) => i.records()) : null;
}

/**
 * The row after (1) or before (-1) `row` in the lists inside `root`, drawn
 * if it is not: null at either end, undefined when no list draws `row`.
 */
export function rowBeside(root: Element | null | undefined, row: HTMLElement, step: 1 | -1): HTMLElement | null | undefined {
  const lists = root ? listsIn(root) : [];
  let at = lists.findIndex((i) => i.has(row));
  if (at < 0) return undefined;
  let index = lists[at].keys().indexOf(row.dataset.rowId || "") + step;
  while (index < 0 || index >= lists[at].keys().length) {
    at += step;
    if (!lists[at]) return null;
    index = step > 0 ? 0 : lists[at].keys().length - 1;
  }
  return lists[at].element(index);
}

/** The first or last row of the lists inside `root`, drawn if it is not (undefined: no such list). */
export function endRow(root: Element | null | undefined, last: boolean): HTMLElement | null | undefined {
  const list = (root ? listsIn(root) : []).filter((i) => i.keys().length).at(last ? -1 : 0);
  return list?.element(last ? list.keys().length - 1 : 0);
}

const CLIPS = /^(auto|scroll|overlay|hidden|clip)$/;
// The ancestors that may clip the list vertically.
function clippers(from: Element) {
  const list: HTMLElement[] = [];
  for (let el = from.parentElement; el && el !== document.body && el !== document.documentElement; el = el.parentElement)
    if (CLIPS.test(getComputedStyle(el).overflowY)) list.push(el);
  return list;
}
// The part of the screen the list can be seen in (top and bottom, client coordinates).
function visibleBand(list: HTMLElement[]) {
  let top = 0,
    bottom = window.innerHeight;
  for (const el of list) {
    // A sideways scroller that is as tall as its content clips nothing.
    if (el.scrollHeight <= el.clientHeight + 1) continue;
    const box = el.getBoundingClientRect();
    top = Math.max(top, box.top);
    bottom = Math.min(bottom, box.bottom);
  }
  return { top, bottom: Math.max(top, bottom) };
}
// The nearest ancestor that scrolls vertically (null: the window).
function scroller(list: HTMLElement[]) {
  return list.find((el) => el.scrollHeight > el.clientHeight + 1 && /^(auto|scroll|overlay)$/.test(getComputedStyle(el).overflowY)) || null;
}

// The browser's own scroll anchoring rests for this frame (note()).
const resting = new Set<HTMLElement>();
function restAnchoring(el: HTMLElement) {
  if (resting.has(el)) return;
  resting.add(el);
  const was = el.style.getPropertyValue("overflow-anchor");
  el.style.setProperty("overflow-anchor", "none");
  // The frame after the one that shows the change.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      resting.delete(el);
      if (was) el.style.setProperty("overflow-anchor", was);
      else el.style.removeProperty("overflow-anchor");
    }),
  );
}

// `held`: the keys drawn beside the window (the focused row, a held one),
// one per line.
type Window = { start: number; end: number; held: string };

/** What a list draws, and where its rows are, the others too (`onDraw`). */
export type DrawnList = {
  // The rows near the visible part, [start, end).
  start: number;
  end: number;
  index: ReadonlyMap<string, number>;
  // Row i reaches from offsets[i] to offsets[i + 1] below `top`.
  offsets: Float64Array;
  top: Element;
};

export function VirtualRows({
  keys,
  total = keys.length,
  render,
  colSpan,
  keep = [],
  onNeed,
  first = FIRST,
  notPrinted,
  estimate = ESTIMATE,
  printed = PRINT_ROWS_MAX,
  records = keys,
  onDraw,
}: {
  // The rows' keys (record ids), in order; only these can be drawn.
  keys: string[];
  // How many rows the list stands for (more than `keys` while a window loads).
  total?: number;
  render: (index: number) => ReactNode;
  // The columns of a table, whose rows are marked with `data-row-id`.
  // Without: the lines of a timeline, each a <div data-line-id>.
  colSpan?: number;
  keep?: (string | null | undefined)[];
  onNeed?: (count: number) => void;
  // How many rows to draw before anything is measured (fewer for a group
  // further down).
  first?: number;
  // The line after the last printed row when there are more than are printed.
  notPrinted?: (count: number) => ReactNode;
  // A row's height until one is measured.
  estimate?: number;
  // How many rows are printed at most.
  printed?: number;
  // The keys that are records, when some are not.
  records?: string[];
  // Told after other rows are drawn or the rows' places changed, before the
  // page is painted.
  onDraw?: (list: DrawnList) => void;
}) {
  // The attribute with a row's key.
  const mark = colSpan === undefined ? "lineId" : "rowId";
  const top = useRef<HTMLElement>(null);
  const bottom = useRef<HTMLElement>(null);
  const heights = useRef(new Map<string, number>());
  const [measured, setMeasured] = useState(0);
  const [range, setRange] = useState<Window>(() => ({ start: 0, end: Math.min(total, first), held: "" }));
  const [all, setAll] = useState(0);
  const average = useRef(0);
  const made = useRef<{ render: unknown; rows: Map<number, ReactNode> }>({ render: null, rows: new Map() });
  const count = Math.max(total, keys.length);
  const index = useMemo(() => new Map(keys.map((k, i) => [k, i])), [keys]);
  const offsets = useMemo(() => {
    const other = average.current || estimate;
    return rowOffsets(count, (i) => (i < keys.length && heights.current.get(keys[i])) || other);
    // `measured` counts the heights' changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys, count, measured]);
  const live = useRef({ offsets, keys, index, count, records, printed, onDraw });
  live.current = { offsets, keys, index, count, records, printed, onDraw };
  const clip = useRef<HTMLElement[] | null>(null);
  // The first row in view and where it is, noted before the list draws other rows or other heights.
  const pin = useRef<{ row: Element; top: number; scroll: number } | null>(null);
  const drawnRows = () => {
    const list: HTMLElement[] = [];
    for (let el = top.current?.nextElementSibling; el && el !== bottom.current; el = el.nextElementSibling)
      if ((el as HTMLElement).dataset[mark]) list.push(el as HTMLElement);
    return list;
  };
  const scrollTop = () => (clip.current && scroller(clip.current)?.scrollTop) ?? window.scrollY;
  const note = () => {
    if (!clip.current) return;
    const band = visibleBand(clip.current);
    const row = drawnRows().find((el) => el.getBoundingClientRect().bottom > band.top);
    const at = row?.getBoundingClientRect().top;
    pin.current = row && at! < band.bottom ? { row, top: at!, scroll: scrollTop() } : null;
    if (pin.current) restAnchoring(scroller(clip.current) ?? document.documentElement);
  };
  const settle = () => {
    const was = pin.current;
    pin.current = null;
    if (!was || !was.row.isConnected || !clip.current) return;
    const by = was.row.getBoundingClientRect().top - (was.top - (scrollTop() - was.scroll));
    if (Math.abs(by) < 1) return;
    const own = scroller(clip.current);
    if (own) own.scrollTop += by;
    else window.scrollBy(0, by);
  };
  // A row about to take the focus (rowBeside()).
  const wanted = useRef<string | null>(null);
  const update = useRef(() => {});
  update.current = () => {
    const anchor = top.current;
    if (!anchor || !anchor.isConnected) return;
    clip.current ??= clippers(anchor);
    const band = visibleBand(clip.current);
    const listTop = anchor.getBoundingClientRect().top;
    const margin = Math.max(400, band.bottom - band.top);
    const next = rowRange(live.current.offsets, band.top - listTop - margin, band.bottom - listTop + margin);
    // The focused row of this list stays drawn (an open editor, a lifted
    // handle), a dragged one too.
    const focused = document.activeElement?.closest<HTMLElement>(mark === "rowId" ? "[data-row-id]" : "[data-line-id]");
    const beside = [focused && focused.parentElement === anchor.parentElement ? focused.dataset[mark] : null, held, wanted.current];
    const now = beside.filter((k) => k && live.current.index.has(k)).join("\n");
    if (range.start === next.start && range.end === next.end && range.held === now) return;
    note();
    setRange({ ...next, held: now });
  };
  const spacers = useRef<IntersectionObserver | null>(null);
  // Measured after every drawing: the rows' heights, then the window.
  const rounds = useRef(0);
  useLayoutEffect(() => {
    if (all) return;
    settle();
    if (!rounds.current++) requestAnimationFrame(() => (rounds.current = 0));
    if (rounds.current > ROUNDS) return void requestAnimationFrame(() => update.current());
    let changed = false;
    for (const el of drawnRows()) {
      const key = el.dataset[mark]!;
      // A line of a timeline on its way in or out (useOutline()) is not as high as it will be.
      if (el.dataset.folding !== undefined) continue;
      // A drag renders the view on its way: only rows not measured yet.
      if (held && heights.current.has(key)) continue;
      const h = el.getBoundingClientRect().height,
        known = heights.current.get(key);
      if (h > 0 && Math.abs((known ?? -1) - h) > 0.5) {
        heights.current.set(key, h);
        // As high as it was taken to be: nothing moves, nothing to draw again.
        changed ||= known !== undefined || Math.abs((average.current || estimate) - h) > 0.01;
      }
    }
    if (!average.current && heights.current.size) {
      let sum = 0;
      for (const h of heights.current.values()) sum += h;
      average.current = sum / heights.current.size;
    }
    for (let el: Element | null = top.current; el; el = el === bottom.current ? null : el.nextElementSibling)
      if (el.classList.contains("virtual-spacer")) spacers.current?.observe(el);
    if (changed) {
      note();
      // The window follows once the new heights count.
      setMeasured((m) => m + 1);
    } else update.current();
  });
  useLayoutEffect(() => {
    if (top.current) live.current.onDraw?.({ start: all ? 0 : range.start, end: all ? count : range.end, index, offsets, top: top.current });
  }, [range, all, count, index, offsets]);
  useEffect(() => {
    drawn++;
  }, [range, all, measured]);
  useEffect(() => {
    let frame = 0;
    const schedule = () => {
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          update.current();
        });
    };
    const resized = () => {
      clip.current = null;
      schedule();
    };
    window.addEventListener("scroll", schedule, { capture: true, passive: true });
    window.addEventListener("resize", resized);
    document.addEventListener("focusin", schedule);
    // A gap that comes into view without scrolling: something above the
    // table folded, a pane grew, a hidden tab shown.
    const gaps = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && schedule());
    spacers.current = gaps;
    if (top.current) gaps?.observe(top.current);
    if (bottom.current) gaps?.observe(bottom.current);
    const drawnRow = (key: string) => {
      for (let el = top.current?.nextElementSibling; el && el !== bottom.current; el = el.nextElementSibling)
        if ((el as HTMLElement).dataset[mark] === key) return el as HTMLElement;
      return null;
    };
    const instance: Instance = {
      all: (on) => setAll(on ? live.current.printed : 0),
      anchor: () => top.current,
      keys: () => live.current.keys,
      records: () => live.current.records,
      update: schedule,
      has: (row) => !!row.parentElement && row.parentElement === top.current?.parentElement && drawnRow((row as HTMLElement).dataset[mark] || "") === row,
      element: (i) => {
        const key = live.current.keys[i];
        const there = drawnRow(key);
        if (there) return there;
        wanted.current = key;
        flushSync(() => update.current());
        wanted.current = null;
        return drawnRow(key);
      },
      reveal: (key) => {
        const { index: at, offsets: tops } = live.current;
        const i = at.get(key);
        const anchor = top.current;
        if (i === undefined || !anchor) return false;
        if (drawnRow(key)) return true;
        clip.current ??= clippers(anchor);
        const band = visibleBand(clip.current);
        const by = anchor.getBoundingClientRect().top + tops[i] - (band.top + (band.bottom - band.top) / 3);
        const own = scroller(clip.current);
        if (own) own.scrollTop += by;
        else window.scrollBy(0, by);
        flushSync(() => update.current());
        return true;
      },
    };
    instances.add(instance);
    return () => {
      cancelAnimationFrame(frame);
      gaps?.disconnect();
      spacers.current = null;
      window.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("resize", resized);
      document.removeEventListener("focusin", schedule);
      instances.delete(instance);
    };
  }, [mark]);
  // A window of a large database: more records as the drawn rows near the loaded end.
  const end = range.end;
  useEffect(() => {
    if (onNeed && total > keys.length && end > keys.length - 20) onNeed(Math.min(total, end + 200));
  }, [onNeed, total, keys.length, end]);

  const spacer = (height: number, key: string, ref?: Ref<HTMLElement>, loading = false) =>
    colSpan === undefined ? (
      <div key={key} ref={ref as Ref<HTMLDivElement>} className="virtual-spacer" aria-hidden="true" style={{ height }} />
    ) : (
      <tr key={key} ref={ref as Ref<HTMLTableRowElement>} className={`virtual-spacer${loading ? " virtual-spacer-loading" : ""}`} aria-hidden="true">
        <td colSpan={colSpan} style={{ height, padding: 0, border: 0 }} />
      </tr>
    );
  if (all)
    return (
      <>
        {spacer(0, "virtual-top", top)}
        {keys.slice(0, all).map((_, i) => render(i))}
        {count > Math.min(all, keys.length) && notPrinted?.(count - Math.min(all, keys.length))}
        {spacer(0, "virtual-bottom", bottom)}
      </>
    );
  const kept = [...keep, ...range.held.split("\n")].flatMap((k) => (k && index.has(k) ? [index.get(k)!] : []));
  // While the list scrolls, only the rows coming in are drawn: the others
  // are as they were as long as the view has not rendered anew.
  const before = made.current.render === render ? made.current.rows : null,
    now = new Map<number, ReactNode>();
  made.current = { render, rows: now };
  const rowAt = (i: number) => {
    const row = before?.get(i) ?? render(i);
    now.set(i, row);
    return row;
  };
  // Only loaded rows are drawn; the others are in the spacer below.
  const runs = rowRuns(range.start, Math.min(range.end, keys.length), kept, keys.length);
  const out: ReactNode[] = [spacer(runs.length ? offsets[runs[0][0]] : 0, "virtual-top", top)];
  runs.forEach(([from, to], n) => {
    if (n > 0) out.push(spacer(offsets[from] - offsets[runs[n - 1][1]], `virtual-gap-${from}`));
    for (let i = from; i < to; i++) out.push(rowAt(i));
  });
  const last = runs.length ? runs[runs.length - 1][1] : 0;
  out.push(spacer(offsets[count] - offsets[last], "virtual-bottom", bottom, total > keys.length && last === keys.length));
  return <>{out}</>;
}
