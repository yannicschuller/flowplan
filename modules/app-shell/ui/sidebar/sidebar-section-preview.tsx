"use client";
// The first few entries of a sidebar section and "View all" below them, which
// opens the whole list (the page browser, #browse): a section of a large
// workspace shows a handful of pages, not thousands.
import type { ReactNode } from "react";
import { CaretRight } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";

export type SidebarSectionPreviewProps<T> = {
  items: readonly T[];
  limit: number;
  // The section's full length when `items` holds only a part of it.
  total?: number;
  onViewAll: () => void;
  renderItem: (item: T, index: number) => ReactNode;
  itemKey?: (item: T, index: number) => string;
};

export function SidebarSectionPreview<T>({ items, limit, total, onViewAll, renderItem, itemKey }: SidebarSectionPreviewProps<T>) {
  const t = useT();
  const shown = items.slice(0, Math.max(0, limit));
  const more = (total ?? items.length) > shown.length;
  return (
    <ul className="m-0 list-none p-0" data-section-preview>
      {shown.map((item, index) => (
        <li key={itemKey ? itemKey(item, index) : index}>{renderItem(item, index)}</li>
      ))}
      {more && (
        <li>
          <button
            type="button"
            className="flex w-full items-center gap-1.5 rounded-control border-0 bg-transparent px-2 py-1 text-start text-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            onClick={onViewAll}
          >
            <CaretRight aria-hidden className="size-3.5 shrink-0" />
            {t("Alle anzeigen", "View all")}
          </button>
        </li>
      )}
    </ul>
  );
}
