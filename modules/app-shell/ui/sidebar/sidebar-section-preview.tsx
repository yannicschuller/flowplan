"use client";
// The first few entries of a sidebar section and "View all" below them, which
// opens the whole list (the page browser, #browse): a section of a large
// workspace shows a handful of pages, not thousands.
import type { ReactNode } from "react";
import { ViewAllRow } from "./section-parts";

export type SidebarSectionPreviewProps<T> = {
  items: readonly T[];
  // undefined: every entry, without "View all".
  limit: number | undefined;
  // The section's full length when `items` holds only a part of it.
  total?: number;
  // Entries shown past the limit too, in their place (the open page).
  keep?: (item: T) => boolean;
  onViewAll: () => void;
  // `index`: the entry's place in `items`.
  renderItem: (item: T, index: number) => ReactNode;
  itemKey?: (item: T, index: number) => string;
};

export function SidebarSectionPreview<T>({ items, limit, total, keep, onViewAll, renderItem, itemKey }: SidebarSectionPreviewProps<T>) {
  const cut = limit === undefined ? Number.POSITIVE_INFINITY : Math.max(0, limit);
  const shown = items.flatMap((item, index) => (index < cut || keep?.(item) ? [{ item, index }] : []));
  const more = (total ?? items.length) > shown.length;
  return (
    <ul className="m-0 list-none p-0" data-section-preview>
      {shown.map(({ item, index }) => (
        <li key={itemKey ? itemKey(item, index) : index}>{renderItem(item, index)}</li>
      ))}
      {more && (
        <li>
          <ViewAllRow onClick={onViewAll} />
        </li>
      )}
    </ul>
  );
}

