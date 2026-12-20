"use client";
// Editing the rows of a sidebar tab (modules/shared/sidebar-layout.ts, P2).
// The row's menu (right click, the context menu key, Shift+F10) works at any
// time and ends with "Customize sidebar"; the rest only in that edit mode
// (sidebar-customize.ts): the shortcuts and the sections are each a list
// whose rows show their tools while the pointer is over them or the focus in them – ⠿ at the
// left to drag the row within its list, and at the right the settings
// (the row's menu) and × (remove it from the sidebar). By touch a long
// press on a row shows them. The row's menu – also by right click, the
// context menu key or Shift+F10 – has Show N (sections that list
// entries), Sort (favourites), Move up / down and Move to tab; Alt+↑/↓
// moves a focused row.
// "+ Add shortcut" and "+ Add section" end the lists, also when empty.
// The chosen Sort and Show entries carry the menus' check at the right
// (app/option-colors.css).
// Every change is a named operation of the layout's queue
// (use-sidebar-tabs.ts `editLayout`).
import { useRef, useState, type ReactNode } from "react";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";
import { ArrowDown, ArrowRight, ArrowUp, ArrowsDownUp, Check, CaretRight, DotsSixVertical, ListNumbers, Plus, Rows, SlidersHorizontal, X } from "@phosphor-icons/react";
import { elementOf } from "@/modules/ui/dom-target";
import { usePointerDrag } from "@/modules/ui/ui/pointer-drag";
import { LONG_PRESS_MS, pastThreshold, TOUCH_SLOP } from "@/modules/ui/pointer-drag";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import {
  LIMITED_SECTIONS,
  sectionDefaultLimit,
  SECTION_LIMITS,
  SIDEBAR_LAYOUT_MAX,
  SORTED_SECTIONS,
  sectionSortOf,
  setSortOp,
  addTabOp,
  isStoredSidebarTab,
  moveRowOp,
  moveRowToTabOp,
  newCustomTab,
  removeRowOp,
  setLimitOp,
  shownLimit,
  type SidebarLayoutTab,
  type SidebarRow,
  type SidebarRowList,
} from "@/modules/shared/sidebar-layout";
import { useSidebarTabName } from "../sidebar-tabs";
import { openSidebarCustomize, useSidebarCustomizing } from "./sidebar-customize";
import type { ShellModel } from "../shell-model";

// What the tools and the menu need to know of a row.
export type EditableRow = {
  id: string;
  kind: string;
  label: string;
  limit?: number;
  sort?: string;
};

type Spot = { id: string; top: number; height: number };
type MenuAt = {
  id: string;
  x: number;
  y: number;
  focusBack: HTMLElement | null;
};

// The rows of a list are its direct children with data-row-id.
function rowElementOf(list: HTMLElement | null, target: EventTarget | null): HTMLElement | null {
  const row = elementOf(target)?.closest<HTMLElement>("[data-row-id]");
  return row && list && row.parentElement === list ? row : null;
}
// A section's tools sit at its heading; a shortcut's over the whole row.
function spotOf(list: HTMLElement | null, row: HTMLElement): Spot {
  // Measured against the list the tools are placed in (offsetTop would add
  // the row's and its heading's offsets, both from the same list).
  const target = row.querySelector<HTMLElement>(".nav-section-title") ?? row;
  const box = target.getBoundingClientRect();
  return { id: row.dataset.rowId ?? "", top: box.top - (list?.getBoundingClientRect().top ?? 0) + (list?.scrollTop ?? 0), height: box.height };
}
// A heading's own tools (a space's "+", "Neue Sammlung" …) move aside for
// the row's. Reached straight by the pointer, or focused by the press that
// clicks them, they bring no row tools: else they would jump from under the
// pointer between press and release and leave the row's × in their place.
const onOwnTools = (target: EventTarget | null) => !!elementOf(target)?.closest(".nav-section-tools");
// Where a section takes keys and the right click: its heading (its entries
// have menus and keys of their own).
const inHeading = (list: SidebarRowList, target: EventTarget | null) => list === "shortcuts" || !!elementOf(target)?.closest(".nav-section-title");

export function useRowEditing({
  shell,
  tab,
  list,
  rows,
  shown,
}: {
  shell: ShellModel;
  tab: SidebarLayoutTab;
  list: SidebarRowList;
  rows: readonly EditableRow[];
  shown: (row: SidebarRow) => boolean;
}) {
  "use no memo";
  const { editLayout, layout } = shell.sidebarTabState;
  // The Home put in when none of the layout's tabs shows is read-only: its
  // rows' ids are the default's, which a hidden tab may hold too.
  const editable = isStoredSidebarTab(layout, tab);
  const customizing = useSidebarCustomizing();
  const listRef = useRef<HTMLElement | null>(null);
  const [spot, setSpot] = useState<Spot | null>(null);
  const [menu, setMenu] = useState<MenuAt | null>(null);
  const [drop, setDrop] = useState<{ id: string; after: boolean } | null>(null);
  const dropRef = useRef<{ id: string; after: boolean } | null>(null);
  const drag = usePointerDrag();
  const press = useRef<{ timer: number; x: number; y: number } | null>(null);
  const pressed = useRef(false);
  // While a row is dragged its tools stay put: the pointer over another
  // row would else bring that row's tools under it.
  const dragging = useRef(false);
  const move = (id: string, step: -1 | 1) => editLayout(moveRowOp(tab.id, id, step, shown));
  const openMenu = (row: HTMLElement, at?: { x: number; y: number }) => {
    const id = row.dataset.rowId;
    if (!id) return;
    const r = (row.querySelector<HTMLElement>(".nav-section-title") ?? row).getBoundingClientRect();
    setSpot(spotOf(listRef.current, row));
    setMenu({
      id,
      x: at?.x ?? r.right - 8,
      y: at?.y ?? r.bottom,
      focusBack: row.querySelector<HTMLElement>("button, a, [tabindex]") ?? row,
    });
  };
  // A heading's "…" button (section-parts.tsx): the row's menu under it.
  const openFor = (id: string, button: HTMLElement) => {
    const row = listRef.current?.querySelector<HTMLElement>(`:scope > [data-row-id="${CSS.escape(id)}"]`);
    const r = button.getBoundingClientRect();
    if (row) openMenu(row, { x: r.left, y: r.bottom });
  };
  const listProps = {
    ref: (element: HTMLElement | null) => {
      listRef.current = element;
    },
    "data-row-list": list,
    onPointerOver: (e: React.PointerEvent) => {
      if (e.pointerType === "touch" || menu || dragging.current) return;
      if (onOwnTools(e.target)) return;
      const row = rowElementOf(listRef.current, e.target);
      if (row && row.dataset.rowId !== spot?.id) setSpot(spotOf(listRef.current, row));
    },
    onPointerLeave: (e: React.PointerEvent) => {
      if (e.pointerType !== "touch" && !menu && !dragging.current) setSpot(null);
    },
    onFocus: (e: React.FocusEvent) => {
      if (onOwnTools(e.target)) return;
      const row = rowElementOf(listRef.current, e.target);
      if (row && inHeading(list, e.target) && row.dataset.rowId !== spot?.id) setSpot(spotOf(listRef.current, row));
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      const row = rowElementOf(listRef.current, e.target);
      if (!row?.dataset.rowId || !inHeading(list, e.target) || elementOf(e.target)?.closest("[data-row-tools]")) return;
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        e.preventDefault();
        move(row.dataset.rowId, e.key === "ArrowUp" ? -1 : 1);
      } else if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
        e.preventDefault();
        openMenu(row);
      }
    },
    onContextMenu: (e: React.MouseEvent) => {
      if (e.defaultPrevented || !inHeading(list, e.target)) return;
      const row = rowElementOf(listRef.current, e.target);
      if (!row) return;
      e.preventDefault();
      openMenu(row, !e.clientX && !e.clientY ? undefined : { x: e.clientX, y: e.clientY });
    },
    // By touch: a long press on a row (a section's heading) shows its tools;
    // the tap that ends it opens nothing.
    onPointerDown: (e: React.PointerEvent) => {
      if (e.pointerType !== "touch" || !inHeading(list, e.target)) return;
      const row = rowElementOf(listRef.current, e.target);
      if (!row || elementOf(e.target)?.closest("[data-row-tools]")) return;
      if (press.current) clearTimeout(press.current.timer);
      press.current = {
        x: e.clientX,
        y: e.clientY,
        timer: window.setTimeout(() => {
          press.current = null;
          pressed.current = true;
          setSpot(spotOf(listRef.current, row));
        }, LONG_PRESS_MS * 2),
      };
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (press.current && pastThreshold(e.clientX - press.current.x, e.clientY - press.current.y, TOUCH_SLOP)) {
        clearTimeout(press.current.timer);
        press.current = null;
      }
    },
    onPointerUp: () => {
      if (press.current) clearTimeout(press.current.timer);
      press.current = null;
    },
    onClickCapture: (e: React.MouseEvent) => {
      if (!pressed.current) return;
      pressed.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
  };
  const index = (id: string) => rows.findIndex((row) => row.id === id);
  const startDrag = (id: string) => (e: React.PointerEvent) => {
    const source = listRef.current?.querySelector<HTMLElement>(`:scope > [data-row-id="${CSS.escape(id)}"]`) ?? null;
    drag(e, {
      preview: source,
      source,
      onStart: () => {
        dragging.current = true;
      },
      onMove: (point) => {
        const over = rowElementOf(listRef.current, point.target);
        const target = over?.dataset.rowId;
        const next = target && target !== id ? { id: target, after: index(target) > index(id) } : null;
        dropRef.current = next;
        setDrop(next);
      },
      onDrop: () => {
        dragging.current = false;
        const target = dropRef.current;
        dropRef.current = null;
        setDrop(null);
        if (target) editLayout(moveRowOp(tab.id, id, { to: target.id }, shown));
      },
      onCancel: () => {
        dragging.current = false;
        dropRef.current = null;
        setDrop(null);
      },
    });
  };
  const current = spot ? rows.find((row) => row.id === spot.id) : undefined;
  const tools = current && spot && (
    <RowTools
      shell={shell}
      row={current}
      top={spot.top}
      height={spot.height}
      onDrag={startDrag(current.id)}
      onMenu={(button) => {
        const row = listRef.current?.querySelector<HTMLElement>(`:scope > [data-row-id="${CSS.escape(current.id)}"]`);
        const r = button.getBoundingClientRect();
        if (row) openMenu(row, { x: r.left, y: r.bottom });
      }}
      onRemove={() => {
        setSpot(null);
        editLayout(removeRowOp(tab.id, current.id));
      }}
    />
  );
  const menuRow = menu ? rows.find((row) => row.id === menu.id) : undefined;
  const layoutRows: SidebarRow[] = list === "shortcuts" ? tab.shortcuts : tab.sections;
  const shownIds = layoutRows.filter((row) => row.id === menu?.id || shown(row)).map((row) => row.id);
  const rowMenu = menu && menuRow && (
    <RowMenu
      shell={shell}
      tab={tab}
      list={list}
      row={menuRow}
      x={menu.x}
      y={menu.y}
      first={shownIds.indexOf(menuRow.id) === 0}
      last={shownIds.indexOf(menuRow.id) === shownIds.length - 1}
      onMove={(step) => move(menuRow.id, step)}
      onClose={() => {
        const back = menu.focusBack;
        setMenu(null);
        setSpot(null);
        requestAnimationFrame(() => {
          if (back?.isConnected && (document.activeElement === document.body || !document.activeElement)) back.focus();
        });
      }}
    />
  );
  // Marks for the row under the pointer and the drop place.
  const rowProps = (id: string) => ({
    "data-row-id": id,
    "data-row-active": spot?.id === id ? "" : undefined,
    "data-row-drop": drop?.id === id ? (drop.after ? "after" : "before") : undefined,
  });
  if (!editable)
    return { editable, customizing: false, listProps: { ref: listProps.ref, "data-row-list": list }, rowProps: (id: string) => ({ "data-row-id": id }), tools: null, rowMenu: null, openFor };
  // Outside "Customize sidebar": only the menu, no tools under the pointer.
  if (!customizing)
    return {
      editable,
      customizing,
      listProps: { ref: listProps.ref, "data-row-list": list, onKeyDown: listProps.onKeyDown, onContextMenu: listProps.onContextMenu },
      rowProps: (id: string) => ({ "data-row-id": id }),
      tools: null,
      rowMenu,
      openFor,
    };
  return { editable, customizing, listProps, rowProps, tools, rowMenu, openFor };
}

function RowTools({
  shell,
  row,
  top,
  height,
  onDrag,
  onMenu,
  onRemove,
}: {
  shell: ShellModel;
  row: EditableRow;
  top: number;
  height: number;
  onDrag: (e: React.PointerEvent) => void;
  onMenu: (button: HTMLElement) => void;
  onRemove: () => void;
}) {
  const { t } = shell.env;
  return (
    <div className="sidebar-row-tools" style={{ top, height }} data-row-tools="">
      <button
        type="button"
        className="sidebar-row-handle"
        aria-label={t(`${row.label} ziehen, um es zu verschieben`, `Drag ${row.label} to move it`)}
        title={t("Ziehen zum Verschieben", "Drag to move")}
        tabIndex={-1}
        onPointerDown={onDrag}
      >
        <DotsSixVertical size={14} weight="bold" aria-hidden />
      </button>
      <span className="sidebar-row-actions">
        <button
          type="button"
          className="icon-button"
          aria-label={t(`Einstellungen für ${row.label}`, `Settings for ${row.label}`)}
          title={t("Einstellungen", "Settings")}
          onClick={(e) => onMenu(e.currentTarget)}
        >
          <SlidersHorizontal size={14} aria-hidden />
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label={t(`${row.label} aus der Seitenleiste entfernen`, `Remove ${row.label} from the sidebar`)}
          title={t("Aus der Seitenleiste entfernen", "Remove from sidebar")}
          onClick={onRemove}
        >
          <X size={14} aria-hidden />
        </button>
      </span>
    </div>
  );
}

// "All" of a section: no limit – a section with a default of its own (the
// chat's direct messages, recent pages, upcoming meetings, a database
// view's rows: sectionDefaultLimit) stores the cap.
const allOf = (kind: string) => (sectionDefaultLimit(kind) === undefined ? undefined : SIDEBAR_LAYOUT_MAX.limit);
// What Show N stands at.
const limitLabel = (row: EditableRow, all: string) => {
  const limit = shownLimit(row.limit, sectionDefaultLimit(row.kind));
  return limit === undefined ? all : String(limit);
};

function RowMenu({
  shell,
  tab,
  list,
  row,
  x,
  y,
  first,
  last,
  onMove,
  onClose,
}: {
  shell: ShellModel;
  tab: SidebarLayoutTab;
  list: SidebarRowList;
  row: EditableRow;
  x: number;
  y: number;
  first: boolean;
  last: boolean;
  onMove: (step: -1 | 1) => void;
  onClose: () => void;
}) {
  "use no memo";
  const { t } = shell.env;
  const { chooseStacked, editLayout, layout, tabsActive, tabsPossible, visibleTabs } = shell.sidebarTabState;
  const tabName = useSidebarTabName();
  const customizing = useSidebarCustomizing();
  const moveToNewTab = (name: string) => {
    const created = newCustomTab(name);
    editLayout(addTabOp(created));
    editLayout(moveRowToTabOp(tab.id, row.id, created.id));
  };
  const limited = list === "sections" && LIMITED_SECTIONS.includes(row.kind);
  const sortable = list === "sections" && SORTED_SECTIONS.includes(row.kind);
  const sort = sectionSortOf(row);
  const sorts = [
    { value: undefined, label: t("Manuell", "Manual") },
    { value: "edited" as const, label: t("Zuletzt bearbeitet", "Last edited") },
  ];
  const all = allOf(row.kind);
  const current = limitLabel(row, t("Alle", "All"));
  return (
    <Dropdown.Root open modal={false} onOpenChange={(open) => !open && onClose()}>
      <Dropdown.Trigger asChild>
        <span className="context-anchor position-fixed size-fixed-0 pointer-events-none" style={{ left: x, top: y }} aria-hidden="true" />
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <MenuContent className="dropdown sidebar-row-menu" aria-label={t(`${row.label}: Menü`, `${row.label}: menu`)} collisionPadding={safeCollisionPadding()}>
          {sortable && (
            <Dropdown.Sub>
              <Dropdown.SubTrigger className="dropdown-item page-menu-sub-trigger">
                <ArrowsDownUp />
                {t("Sortieren", "Sort")}
                <span className="dropdown-hint sidebar-row-menu-value">{sorts.find((s) => s.value === sort)?.label}</span>
                <CaretRight className="page-menu-sub-caret" aria-hidden="true" />
              </Dropdown.SubTrigger>
              <Dropdown.Portal>
                <Dropdown.SubContent className="dropdown page-menu-sub sidebar-row-menu" sideOffset={4} alignOffset={-4} collisionPadding={safeCollisionPadding()}>
                  {sorts.map((s) => (
                    <Dropdown.Item key={s.label} className="dropdown-item" aria-checked={s.value === sort} role="menuitemradio" onSelect={() => editLayout(setSortOp(tab.id, row.id, s.value))}>
                      {s.label}
                    </Dropdown.Item>
                  ))}
                </Dropdown.SubContent>
              </Dropdown.Portal>
            </Dropdown.Sub>
          )}
          {sortable && !limited && <Dropdown.Separator className="dropdown-separator" />}
          {limited && (
            <>
              <Dropdown.Sub>
                <Dropdown.SubTrigger className="dropdown-item page-menu-sub-trigger">
                  <ListNumbers />
                  {t("Anzeigen", "Show")}
                  <span className="dropdown-hint sidebar-row-menu-value">{current}</span>
                  <CaretRight className="page-menu-sub-caret" aria-hidden="true" />
                </Dropdown.SubTrigger>
                <Dropdown.Portal>
                  <Dropdown.SubContent className="dropdown page-menu-sub sidebar-row-menu" sideOffset={4} alignOffset={-4} collisionPadding={safeCollisionPadding()}>
                    {[...SECTION_LIMITS, all ?? 0].map((n) => {
                      const value = n === 0 ? undefined : n;
                      const chosen = value === (row.limit ?? sectionDefaultLimit(row.kind));
                      return (
                        <Dropdown.Item key={n} className="dropdown-item" aria-checked={chosen} role="menuitemradio" onSelect={() => editLayout(setLimitOp(tab.id, row.id, value))}>
                          {value === undefined || value === all ? t("Alle", "All") : String(value)}
                        </Dropdown.Item>
                      );
                    })}
                  </Dropdown.SubContent>
                </Dropdown.Portal>
              </Dropdown.Sub>
              <Dropdown.Separator className="dropdown-separator" />
            </>
          )}
          <Dropdown.Item className="dropdown-item" disabled={first} onSelect={() => onMove(-1)}>
            <ArrowUp />
            {t("Nach oben", "Move up")}
          </Dropdown.Item>
          <Dropdown.Item className="dropdown-item" disabled={last} onSelect={() => onMove(1)}>
            <ArrowDown />
            {t("Nach unten", "Move down")}
          </Dropdown.Item>
          <Dropdown.Sub>
            <Dropdown.SubTrigger className="dropdown-item page-menu-sub-trigger">
              <ArrowRight />
              {t("In Tab verschieben", "Move to tab")}
              <CaretRight className="page-menu-sub-caret" aria-hidden="true" />
            </Dropdown.SubTrigger>
            <Dropdown.Portal>
              <Dropdown.SubContent className="dropdown page-menu-sub sidebar-row-menu" sideOffset={4} alignOffset={-4} collisionPadding={safeCollisionPadding()}>
                {visibleTabs.map((other) => (
                  <Dropdown.Item key={other.id} className="dropdown-item" disabled={other.id === tab.id} onSelect={() => editLayout(moveRowToTabOp(tab.id, row.id, other.id))}>
                    {tabName(other)}
                    {other.id === tab.id && <Check className="sidebar-row-menu-value" aria-hidden />}
                  </Dropdown.Item>
                ))}
                {/* A blank tab made here, the row moved into it. */}
                <Dropdown.Item className="dropdown-item" disabled={layout.tabs.length >= SIDEBAR_LAYOUT_MAX.tabs} onSelect={() => moveToNewTab(t("Neuer Tab", "New tab"))}>
                  <Plus />
                  {t("Neuer Tab", "New tab")}
                </Dropdown.Item>
              </Dropdown.SubContent>
            </Dropdown.Portal>
          </Dropdown.Sub>
          {!tabsActive && tabsPossible && (
            <Dropdown.Item className="dropdown-item" onSelect={() => chooseStacked(false)}>
              <Rows />
              {t("Als Tabs anzeigen", "Show as tabs")}
            </Dropdown.Item>
          )}
          <Dropdown.Item className="dropdown-item" onSelect={() => editLayout(removeRowOp(tab.id, row.id))}>
            <X />
            {list === "sections" ? t("Abschnitt entfernen", "Remove section") : t("Verknüpfung entfernen", "Remove shortcut")}
          </Dropdown.Item>
          {!customizing && (
            <>
              <Dropdown.Separator className="dropdown-separator" />
              <Dropdown.Item className="dropdown-item" onSelect={openSidebarCustomize}>
                <SlidersHorizontal />
                {t("Seitenleiste anpassen", "Customize sidebar")}
              </Dropdown.Item>
            </>
          )}
        </MenuContent>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}

// "+ Add shortcut" / "+ Add section" at the end of a list.
export function AddRowButton({ label, onClick, children }: { label: string; onClick: (e: React.MouseEvent<HTMLButtonElement>) => void; children?: ReactNode }) {
  return (
    <button type="button" className="favorite-nav flex justify-start sidebar-add-row" onClick={onClick}>
      {children}
      <span>{label}</span>
    </button>
  );
}
