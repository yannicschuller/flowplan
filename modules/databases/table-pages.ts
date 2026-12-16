import type { View } from "@/modules/shared/types";

// "Seiten" (#1173): a table view shows its records in pages of 20, 50, 100
// or 200 instead of loading more while scrolling (view.pageSize; unset is
// scrolling). Pages count from 0 here and from 1 on screen. A large
// database (#383) loads exactly the page from the server
// (modules/databases/ui/row-window.ts); a small one slices what it has.

export const PAGE_SIZES = [20, 50, 100, 200] as const;
export type PageSize = (typeof PAGE_SIZES)[number];

/** The view's page size, or null when it loads while scrolling. */
export function pageSizeOf(view: Pick<View, "type" | "pageSize">): PageSize | null {
  if (view.type !== "table") return null;
  return PAGE_SIZES.find((size) => size === view.pageSize) ?? null;
}

/** How many pages `total` records take (at least one, also when empty). */
export function pageCount(total: number, size: number): number {
  return Math.max(1, Math.ceil(Math.max(0, total) / size));
}

/** The page, kept inside the pages there are. */
export function clampPage(page: number, total: number, size: number): number {
  return Math.min(Math.max(0, Math.floor(page) || 0), pageCount(total, size) - 1);
}

export type PageRange = { from: number; to: number };
/** The records a page shows, counted from 1 ("51–100"); 0–0 when there are none. */
export function pageRange(page: number, total: number, size: number): PageRange {
  if (total <= 0) return { from: 0, to: 0 };
  const start = clampPage(page, total, size) * size;
  return { from: start + 1, to: Math.min(total, start + size) };
}
