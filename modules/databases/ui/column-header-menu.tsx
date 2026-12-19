"use client";
// The menu of a table column's header (#796): right click, a long press on
// touch screens or Shift+F10 / the context menu key on the header. Loaded
// only when first opened (or a resize handle is double-clicked), so the
// database page stays as small as it was. Which entries it has decides
// modules/databases/column-fit.ts headerMenuOptions; the actions are the view's own
// (modules/screens/ui/database-view.tsx).
import { useSubscription } from "@/modules/ui/ui/effects";
import {
  ArrowsClockwise, ArrowsOutLineHorizontal, ArrowLineLeft, ArrowLineRight, Copy, EyeSlash, Funnel, PencilSimple, PushPin, PushPinSlash, Rows, SortAscending,
  SortDescending, Sigma, Table, Trash,
} from "@phosphor-icons/react";
import { ContextMenu, type ContextMenuItem } from "@/modules/ui/ui/context-menu";
import { useT } from "@/modules/i18n/ui/i18n";
import { fieldTypeIcon } from "@/modules/databases/ui/field-type-icon";
import { fitColumnWidth, headerMenuOptions } from "@/modules/databases/column-fit";

// A choice among several in a submenu: a type or a calculation.
export type HeaderMenuChoice = { id: string; label: string; disabled?: boolean };

export default function ColumnHeaderMenu({
  x,
  y,
  name,
  fieldChanges,
  viewEditable,
  canHide,
  frozen,
  type,
  types,
  sorted,
  grouped,
  groupable,
  calculation,
  calculations,
  canDelete,
  canDuplicate,
  canInsertLeft,
  onEdit,
  onChangeType,
  onFilter,
  onSort,
  onGroup,
  onCalculate,
  onHide,
  onFit,
  onFreeze,
  onInsert,
  onDuplicate,
  onDelete,
  onClose,
}: {
  x: number;
  y: number;
  name: string;
  fieldChanges: boolean;
  viewEditable: boolean;
  canHide: boolean;
  // Frozen at the left (#1172).
  frozen: boolean;
  // The property's type, the types it can become, how the view sorts,
  // groups and calculates by it.
  type: string;
  types: HeaderMenuChoice[];
  sorted?: "asc" | "desc";
  grouped: boolean;
  groupable: boolean;
  calculation: string;
  calculations: HeaderMenuChoice[];
  canDelete: boolean;
  canDuplicate: boolean;
  // Not left of the title: it stays the first column.
  canInsertLeft: boolean;
  onEdit: () => void;
  onChangeType: (type: string) => void;
  onFilter: () => void;
  onSort: (direction: "asc" | "desc" | null) => void;
  onGroup: () => void;
  onCalculate: (choice: string) => void;
  onHide: () => void;
  onFit: (all: boolean) => void;
  onFreeze: () => void;
  onInsert: (side: "left" | "right") => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const t = useT();
  // Back to the header (or wherever the focus was) when the menu closes
  // without moving it, e.g. with Escape.
  useSubscription(() => {
    const before = document.activeElement;
    return () => {
      requestAnimationFrame(() => {
        if (before?.isConnected && (before instanceof HTMLElement || (globalThis.SVGElement && before instanceof SVGElement)) && (!document.activeElement || document.activeElement === document.body)) before.focus({ preventScroll: true });
      });
    };
  }, []);
  const can = headerMenuOptions({ fieldChanges, viewEditable, canHide });
  const items: ContextMenuItem[] = [];
  const group = (list: ContextMenuItem[]) => {
    if (!list.length) return;
    if (items.length) items.push("separator");
    items.push(...list);
  };
  const first: ContextMenuItem[] = [];
  if (can.edit) {
    first.push({ icon: <PencilSimple />, label: t("Eigenschaft bearbeiten", "Edit property"), run: onEdit });
    if (types.length)
      first.push({
        icon: <ArrowsClockwise />,
        label: t("Typ ändern", "Change type"),
        run: () => {},
        submenu: types.map((choice) => {
          const Icon = fieldTypeIcon(choice.id);
          return { icon: <Icon />, label: choice.label, checked: choice.id === type, disabled: choice.disabled, run: () => choice.id !== type && onChangeType(choice.id) };
        }),
      });
  }
  group(first);
  const view: ContextMenuItem[] = [];
  if (can.sort) {
    view.push(
      { icon: <Funnel />, label: t("Filtern", "Filter"), run: onFilter },
      {
        icon: <SortAscending />,
        label: t("Sortieren", "Sort"),
        run: () => {},
        submenu: [
          { icon: <SortAscending />, label: t("Aufsteigend", "Ascending"), checked: sorted === "asc", run: () => onSort("asc") },
          { icon: <SortDescending />, label: t("Absteigend", "Descending"), checked: sorted === "desc", run: () => onSort("desc") },
          ...(sorted ? [{ icon: <Trash />, label: t("Sortierung entfernen", "Remove sort"), run: () => onSort(null) }] : []),
        ],
      },
    );
    if (groupable) view.push({ icon: <Rows />, label: grouped ? t("Gruppierung aufheben", "Ungroup") : t("Gruppieren", "Group||action"), run: onGroup });
    if (calculations.length)
      view.push({
        icon: <Sigma />,
        label: t("Berechnen", "Calculate"),
        run: () => {},
        submenu: calculations.map((choice) => ({ icon: <span />, label: choice.label, checked: choice.id === calculation, run: () => onCalculate(choice.id) })),
      });
  }
  // Several columns can be frozen; they stay at the left, in order (#1172).
  if (can.freeze)
    view.push(
      frozen
        ? { icon: <PushPinSlash />, label: t("Fixierung lösen", "Unfreeze column"), run: onFreeze }
        : { icon: <PushPin />, label: t("Spalte fixieren", "Freeze column"), run: onFreeze },
    );
  if (can.hide) view.push({ icon: <EyeSlash />, label: t("Spalte ausblenden", "Hide column"), run: onHide });
  if (can.fit)
    view.push(
      { icon: <ArrowsOutLineHorizontal />, label: t("Breite an Inhalt anpassen", "Fit width to content"), run: () => onFit(false) },
      { icon: <Table />, label: t("Alle Spalten anpassen", "Fit all columns"), run: () => onFit(true) },
    );
  group(view);
  const edit: ContextMenuItem[] = [];
  if (fieldChanges) {
    if (canInsertLeft) edit.push({ icon: <ArrowLineLeft />, label: t("Links einfügen", "Insert left"), run: () => onInsert("left") });
    edit.push({ icon: <ArrowLineRight />, label: t("Rechts einfügen", "Insert right"), run: () => onInsert("right") });
    if (canDuplicate) edit.push({ icon: <Copy />, label: t("Eigenschaft duplizieren", "Duplicate property"), run: onDuplicate });
    if (canDelete) edit.push({ icon: <Trash />, label: t("Eigenschaft löschen", "Delete property"), danger: true, run: onDelete });
  }
  group(edit);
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
      row = th.closest("tr");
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
      if (!node.nodeValue?.trim() || node.parentElement?.closest(".row-open-mark")) continue;
      range.selectNodeContents(node);
      right = Math.max(right, range.getBoundingClientRect().right);
    } else if (node instanceof Element && node.matches("svg:not(.row-open-mark), img, input")) {
      right = Math.max(right, node.getBoundingClientRect().right);
    }
  }
  return right - left;
}
