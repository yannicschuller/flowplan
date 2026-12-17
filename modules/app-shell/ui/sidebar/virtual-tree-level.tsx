// A level of the sidebar's tree with many pages (a Notion import puts tens
// of thousands at the top level): only the rows near the visible part of the
// sidebar are rendered, on the server too. Smaller levels render as before
// (use-space-tree.tsx, `tree`), so their fold animations stay unchanged.
//
// Each item is a whole branch (its row and, unfolded, its sub-pages) and is
// measured; the rest of the level is empty space of the estimated height.
// The items in `keep` (the Tab stop, the focused row, the open page, a page
// being dragged) stay rendered wherever they are: the tree keeps its Tab stop
// and a drag its source.
import { defaultRangeExtractor, useVirtualizer, type Range, type Virtualizer } from "@tanstack/react-virtual";
import { useCallback, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { useLayoutSync } from "@/modules/ui/ui/effects";

/** From this many pages on, a level of the tree is virtualized. */
export const VIRTUAL_LEVEL_MIN = 200;
// A row's height without sub-pages (.page-nav), and the server's guess of the
// list's height: about 40 rows on the first paint, then the real window.
const ROW_HEIGHT = 30;
const SERVER_RECT = { width: 280, height: 1200 };

/** The indexes to render: the window and the kept items, in order. */
export function rowsToRender(range: Range, kept: readonly number[]): number[] {
  const shown = defaultRangeExtractor(range);
  if (!kept.length) return shown;
  const all = new Set(shown);
  for (const index of kept) if (index >= 0 && index < range.count) all.add(index);
  return all.size === shown.length ? shown : [...all].sort((a, b) => a - b);
}

// Each rendered level's virtualizer, for the tree's keys (`virtualStep`).
const levels = new WeakMap<Element, Virtualizer<HTMLElement, Element>>();

// The item of a virtualized level that holds `el` (the innermost level).
function itemOf(el: Element): { item: HTMLElement; level: HTMLElement; index: number; count: number } | null {
  const item = el.closest<HTMLElement>("[data-virtual-level] > [data-index]");
  const level = item?.parentElement;
  if (!item || !level) return null;
  return { item, level, index: Number(item.dataset.index), count: Number(level.dataset.count) };
}

// Focuses the first or last tree item of the level's item `index`, once it
// is rendered: scrolled to first when it is outside the window.
function focusItem(level: HTMLElement, index: number, edge: "first" | "last") {
  levels.get(level)?.scrollToIndex(index, { align: "auto" });
  let frames = 0;
  const tryFocus = () => {
    const rows = level.querySelectorAll<HTMLElement>(`:scope > [data-index="${index}"] [role="treeitem"]`);
    const row = edge === "first" ? rows[0] : rows[rows.length - 1];
    if (row) row.focus();
    else if (++frames < 10) requestAnimationFrame(tryFocus);
  };
  requestAnimationFrame(tryFocus);
}

/**
 * The tree's arrow keys and Home/End in the DOM's order of rendered rows
 * (use-space-tree.tsx, `treeNavKey`) skip the rows of a large level that
 * are not rendered: `target` would be a kept row far away, or a row past the
 * level. Returns true when it moved the focus itself, to the row that comes
 * next in the level.
 */
export function virtualStep(row: HTMLElement, target: HTMLElement | undefined, key: "ArrowDown" | "ArrowUp" | "Home" | "End"): boolean {
  if (key === "Home" || key === "End") {
    const at = target && itemOf(target);
    const want = key === "Home" ? 0 : (at?.count ?? 0) - 1;
    if (!at || at.index === want) return false;
    focusItem(at.level, want, key === "Home" ? "first" : "last");
    return true;
  }
  // Into a level from a row outside it: its first row down, its last up.
  const into = target && itemOf(target);
  if (into && !into.level.contains(row)) {
    const want = key === "ArrowDown" ? 0 : into.count - 1;
    if (into.index === want) return false;
    focusItem(into.level, want, key === "ArrowDown" ? "first" : "last");
    return true;
  }
  const at = itemOf(row);
  if (!at || (target && at.item.contains(target))) return false;
  const want = at.index + (key === "ArrowDown" ? 1 : -1);
  if (want < 0 || want >= at.count) return false;
  if (target?.closest(`[data-virtual-level] > [data-index="${want}"]`)?.parentElement === at.level) return false;
  focusItem(at.level, want, key === "ArrowDown" ? "first" : "last");
  return true;
}

export function VirtualTreeLevel<T extends { id: string }>({
  items,
  keep,
  scroller,
  render,
}: {
  items: readonly T[];
  keep: readonly (string | null | undefined)[];
  scroller: RefObject<HTMLElement | null>;
  render: (item: T, at: { index: number; count: number }) => ReactNode;
}) {
  "use no memo";
  const level = useRef<HTMLDivElement>(null);
  // Where the level starts in the sidebar's scrolled content.
  const [margin, setMargin] = useState(0);
  const measureMargin = useCallback(() => {
    const el = level.current,
      root = scroller.current;
    // A hidden tab panel has no place: keep the last one.
    if (!el || !root || !el.offsetParent) return;
    const next = Math.round(el.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop);
    setMargin((current) => (current === next ? current : next));
  }, [scroller]);
  const indexOf = useMemo(() => new Map(items.map((item, index) => [item.id, index])), [items]);
  const kept = keep.flatMap((id) => (id && indexOf.has(id) ? [indexOf.get(id)!] : []));
  const keptKey = kept.join(",");
  // Changes only when the kept rows do, not with each new `keep` array.
  const rangeExtractor = useCallback((range: Range) => rowsToRender(range, keptKey ? keptKey.split(",").map(Number) : []), [keptKey]);
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_HEIGHT,
    getItemKey: (index) => items[index]?.id ?? index,
    // A row in a hidden tab panel measures 0: it keeps its estimate, or the
    // whole level would fit into the window and render at once.
    measureElement: (el) => el.getBoundingClientRect().height || ROW_HEIGHT,
    initialRect: SERVER_RECT,
    overscan: 12,
    scrollMargin: margin,
    rangeExtractor,
  });
  useLayoutSync(() => {
    const el = level.current;
    if (!el) return;
    levels.set(el, virtualizer);
    return () => {
      levels.delete(el);
    };
  }, [virtualizer]);
  useLayoutSync(() => {
    measureMargin();
    const root = scroller.current;
    if (!root) return;
    // Content above the level (a section folding, a tab panel showing)
    // moves it without a render of the level: its panel changes size.
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measureMargin);
    for (const child of root.children) resize?.observe(child);
    root.addEventListener("scroll", measureMargin, { passive: true });
    return () => {
      resize?.disconnect();
      root.removeEventListener("scroll", measureMargin);
    };
  }, [scroller, measureMargin]);
  const count = items.length;
  return (
    <div ref={level} data-virtual-level="" data-count={count} style={{ position: "relative", height: virtualizer.getTotalSize() }}>
      {virtualizer.getVirtualItems().map((row) => {
        const item = items[row.index];
        if (!item) return null;
        return (
          <div
            key={row.key}
            data-index={row.index}
            ref={virtualizer.measureElement}
            style={{ position: "absolute", insetInlineStart: 0, top: 0, width: "100%", transform: `translateY(${row.start - margin}px)` }}
          >
            {render(item, { index: row.index, count })}
          </div>
        );
      })}
    </div>
  );
}
