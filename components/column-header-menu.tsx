"use client";
// The menu of a table column's header (#796): right click, a long press on
// touch screens or Shift+F10 / the context menu key on the header. Loaded
// only when first opened (or a resize handle is double-clicked), so the
// database page stays as small as it was. Which entries it has decides
// lib/column-fit.ts headerMenuOptions; the actions are the view's own
// (components/database-view.tsx).
import { ArrowElbowDownLeft, ArrowLineRight, ArrowsOutLineHorizontal, EyeSlash, Funnel, PencilSimple, PushPin, PushPinSlash, SortAscending, SortDescending, Table } from "@phosphor-icons/react";
import { ContextMenu, type ContextMenuItem } from "./context-menu";
import { useT } from "./i18n";
import { fitColumnWidth, headerMenuOptions } from "@/lib/column-fit";

export default function ColumnHeaderMenu({
  x,
  y,
  name,
  sortable,
  fieldChanges,
  viewEditable,
  canHide,
  frozen,
  onEdit,
  onSort,
  onFilter,
  onHide,
  onFit,
  onFreeze,
  wraps,
  onWrap,
  onClose,
}: {
  x: number;
  y: number;
  name: string;
  // Off for a button (#2087): nothing to sort or filter by.
  sortable: boolean;
  fieldChanges: boolean;
  viewEditable: boolean;
  canHide: boolean;
  // Frozen at the left (#1172).
  frozen: boolean;
  onEdit: () => void;
  onSort: (direction: "asc" | "desc") => void;
  onFilter: () => void;
  onHide: () => void;
  onFit: (all: boolean) => void;
  onFreeze: () => void;
  // The column shows its whole content (#638, #2136).
  wraps: boolean;
  onWrap: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const can = headerMenuOptions({ fieldChanges, viewEditable, canHide });
  const items: ContextMenuItem[] = [];
  if (can.edit) items.push({ icon: <PencilSimple />, label: t("Eigenschaft bearbeiten", "Edit property"), run: onEdit });
  if (can.sort && sortable) {
    if (items.length) items.push("separator");
    items.push(
      { icon: <SortAscending />, label: t("Aufsteigend sortieren", "Sort ascending"), run: () => onSort("asc") },
      { icon: <SortDescending />, label: t("Absteigend sortieren", "Sort descending"), run: () => onSort("desc") },
    );
  }
  // Opens the filters with a condition on this column (#1793).
  if (can.filter && sortable) items.push({ icon: <Funnel />, label: t("Filter hinzufügen", "Add filter"), run: onFilter });
  if (can.freeze || can.hide) items.push("separator");
  // Several columns can be frozen; they stay at the left, in order (#1172).
  if (can.freeze)
    items.push(
      frozen
        ? { icon: <PushPinSlash />, label: t("Fixierung lösen", "Unfreeze column"), run: onFreeze }
        : { icon: <PushPin />, label: t("Spalte fixieren", "Freeze column"), run: onFreeze },
    );
  if (can.hide) items.push({ icon: <EyeSlash />, label: t("Spalte ausblenden", "Hide column"), run: onHide });
  if (can.fit)
    items.push(
      "separator",
      wraps
        ? { icon: <ArrowLineRight />, label: t("Nicht umbrechen", "Do not wrap"), run: onWrap }
        : { icon: <ArrowElbowDownLeft />, label: t("Zellen umbrechen", "Wrap cells"), run: onWrap },
      { icon: <ArrowsOutLineHorizontal />, label: t("Breite an Inhalt anpassen", "Fit width to content"), run: () => onFit(false) },
      { icon: <Table />, label: t("Alle Spalten anpassen", "Fit all columns"), run: () => onFit(true) },
    );
  if (!items.length) return null;
  return <ContextMenu x={x} y={y} label={t(`Spalte „${name}“`, `Column “${name}”`)} items={items} onClose={onClose} />;
}

// The width a column's content needs: its header and the cells of the rows
// now in the page (each table of a grouped view), one line each – wrapped
// cells (view.wrapCells) are measured unwrapped while the class is on.
export function measureColumn(root: HTMLElement, fieldId: string, title: boolean): number | null {
  const heads = [...root.querySelectorAll<HTMLTableCellElement>(`table th[data-field-id="${CSS.escape(fieldId)}"]`)];
  if (!heads.length) return null;
  let widest = 0;
  for (const th of heads) {
    const table = th.closest("table"),
      row = th.parentElement as HTMLTableRowElement | null;
    if (!table || !row) continue;
    table.classList.add("column-fitting");
    try {
      widest = Math.max(widest, extent(th));
      for (const body of table.tBodies)
        for (const tr of body.rows) if (tr.cells.length === row.cells.length) widest = Math.max(widest, extent(tr.cells[th.cellIndex]));
    } finally {
      table.classList.remove("column-fitting");
    }
  }
  return fitColumnWidth(widest, title);
}

// From the cell's left edge to the right end of its text and icons (the
// title's "open" mark aside: it sits at the far right and only on hover).
function extent(cell: HTMLElement) {
  const left = cell.getBoundingClientRect().left;
  let right = left;
  const range = document.createRange();
  const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (!node.nodeValue?.trim()) continue;
      range.selectNodeContents(node);
      right = Math.max(right, range.getBoundingClientRect().right);
    } else if ((node as Element).matches("svg:not(.row-open-mark), img, input")) {
      right = Math.max(right, (node as Element).getBoundingClientRect().right);
    }
  }
  return right - left;
}
