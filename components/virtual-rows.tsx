"use client";
// The rows of a long table, drawn only in and near the visible part (#1417):
// a table of 10,000 records keeps a few dozen rows in the page, whatever
// scrolls it (the page, a document with the table inline, a split view's
// frame, a dialog). Spacer rows above and below stand for the others, so
// the scrollbar covers every record and End or a dragged scrollbar reach
// the last one. Rows are measured once drawn; the others count with the
// average height. Kept drawn wherever they are: the focused row (a cell
// being edited, a handle lifted with the keyboard) and the rows the view
// names (`keep`: the open record, the edited cell's row). A window of a
// large database (components/row-window.ts) has fewer records loaded than
// it shows (`total`): `onNeed` asks for more as the window nears them.
// Printing draws every row (withAllRows(), components/print-page.ts).
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { flushSync } from "react-dom";
import { rowOffsets, rowRange, rowRuns } from "@/lib/virtual-rows";

// Tables with more rows than this draw only the visible ones.
export const VIRTUAL_MIN = 100;
// A row's height until one is measured, and the rows drawn before then.
const ESTIMATE = 37;
const FIRST = 40;

type Instance = { all: (on: boolean) => void; reveal: (key: string) => boolean; anchor: () => Element | null };
const instances = new Set<Instance>();
// Raised whenever a list draws other rows: boxes measured before are stale
// (the drag's rowBoxes() in components/database-view.tsx).
let drawn = 0;
export const virtualDrawn = () => drawn;

/** Runs `copy` with every row of the lists inside `root` drawn (printing copies the page). */
export function withAllRows<T>(root: Element, copy: () => T): T {
  const list = [...instances].filter((i) => {
    const anchor = i.anchor();
    return !!anchor && root.contains(anchor);
  });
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
  for (const i of instances) {
    const anchor = i.anchor();
    if (anchor && root.contains(anchor) && i.reveal(key)) return;
  }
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

type Window = { start: number; end: number; focus: string | null };

export function VirtualRows({
  keys,
  total = keys.length,
  render,
  colSpan,
  keep = [],
  onNeed,
  on = true,
}: {
  // The rows' keys (record ids), in order; only these can be drawn.
  keys: string[];
  // How many rows the list stands for (more than `keys` while a window loads).
  total?: number;
  render: (index: number) => ReactNode;
  colSpan: number;
  keep?: (string | null | undefined)[];
  onNeed?: (count: number) => void;
  // Off: every row, as before (short tables).
  on?: boolean;
}) {
  const top = useRef<HTMLTableRowElement>(null);
  const bottom = useRef<HTMLTableRowElement>(null);
  const heights = useRef(new Map<string, number>());
  const [measured, setMeasured] = useState(0);
  const [range, setRange] = useState<Window>(() => ({ start: 0, end: Math.min(total, FIRST), focus: null }));
  const [all, setAll] = useState(false);
  const count = Math.max(total, keys.length);
  const index = useMemo(() => new Map(keys.map((k, i) => [k, i])), [keys]);
  const offsets = useMemo(() => {
    let sum = 0,
      n = 0;
    for (const h of heights.current.values()) {
      sum += h;
      n++;
    }
    const average = n ? sum / n : ESTIMATE;
    return rowOffsets(count, (i) => (i < keys.length && heights.current.get(keys[i])) || average);
    // `measured` counts the heights' changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys, count, measured]);
  const live = useRef({ offsets, keys, index, count });
  live.current = { offsets, keys, index, count };
  const clip = useRef<HTMLElement[] | null>(null);
  const update = useRef(() => {});
  update.current = () => {
    const anchor = top.current;
    if (!anchor || !anchor.isConnected) return;
    clip.current ??= clippers(anchor);
    const band = visibleBand(clip.current);
    const listTop = anchor.getBoundingClientRect().top;
    const margin = Math.max(400, band.bottom - band.top);
    const next = rowRange(live.current.offsets, band.top - listTop - margin, band.bottom - listTop + margin);
    // The focused row of this list stays drawn (an open editor, a lifted handle).
    const focused = document.activeElement?.closest<HTMLElement>("[data-row-id]");
    const focus = focused && focused.parentElement === anchor.parentElement ? focused.dataset.rowId || null : null;
    setRange((now) => (now.start === next.start && now.end === next.end && now.focus === focus ? now : { ...next, focus }));
  };
  // Measured after every drawing: the rows' heights, then the window.
  useLayoutEffect(() => {
    if (!on || all) return;
    let changed = false;
    for (let el = top.current?.nextElementSibling; el && el !== bottom.current; el = el.nextElementSibling) {
      const key = (el as HTMLElement).dataset.rowId;
      if (!key) continue;
      const h = el.getBoundingClientRect().height;
      if (h > 0 && Math.abs((heights.current.get(key) ?? -1) - h) > 0.5) {
        heights.current.set(key, h);
        changed = true;
      }
    }
    if (changed) setMeasured((m) => m + 1);
    update.current();
  });
  useEffect(() => {
    drawn++;
  }, [range, all]);
  useEffect(() => {
    if (!on) return;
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
    const instance: Instance = {
      all: (value) => setAll(value),
      anchor: () => top.current,
      reveal: (key) => {
        const { index: at, offsets: tops } = live.current;
        const i = at.get(key);
        const anchor = top.current;
        if (i === undefined || !anchor) return false;
        if (anchor.parentElement?.querySelector(`:scope > [data-row-id="${CSS.escape(key)}"]`)) return true;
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
      window.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("resize", resized);
      document.removeEventListener("focusin", schedule);
      instances.delete(instance);
    };
  }, [on]);
  // A window of a large database: more records as the drawn rows near the loaded end.
  const end = range.end;
  useEffect(() => {
    if (on && onNeed && total > keys.length && end > keys.length - 20) onNeed(Math.min(total, end + 200));
  }, [on, onNeed, total, keys.length, end]);

  if (!on || all) return <>{keys.map((_, i) => render(i))}</>;
  const kept = [...keep, range.focus].flatMap((k) => (k && index.has(k) ? [index.get(k)!] : []));
  // Only loaded rows are drawn; the others are in the spacer below.
  const runs = rowRuns(range.start, Math.min(range.end, keys.length), kept, keys.length);
  const spacer = (height: number, key: string, ref?: Ref<HTMLTableRowElement>) => (
    <tr key={key} ref={ref} className="virtual-spacer" aria-hidden="true">
      <td colSpan={colSpan} style={{ height, padding: 0, border: 0 }} />
    </tr>
  );
  const out: ReactNode[] = [spacer(runs.length ? offsets[runs[0][0]] : 0, "virtual-top", top)];
  runs.forEach(([from, to], n) => {
    if (n > 0) out.push(spacer(offsets[from] - offsets[runs[n - 1][1]], `virtual-gap-${from}`));
    for (let i = from; i < to; i++) out.push(render(i));
  });
  const last = runs.length ? runs[runs.length - 1][1] : 0;
  out.push(spacer(offsets[count] - offsets[last], "virtual-bottom", bottom));
  return <>{out}</>;
}
