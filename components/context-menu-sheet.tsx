"use client";
// A context menu on a phone (#1013, #1354): its items as rows of the one
// bottom sheet of dialogs and menus (the Modal's sheet, components/ui.tsx).
// Loaded by components/context-menu.tsx when a menu first opens on a phone.
import { useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { CaretLeft, CaretRight, Check } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { Modal } from "./ui";
import { useBackLayer } from "./use-back-layer";
import { markFocus, returnFocus } from "./dialog-focus";
import { MenuShortcut, type ContextMenuItem, type ContextMenuLevel } from "./context-menu";
import { nextMenuIndex } from "@/lib/menu-keys";

// Up and Down move between the rows, as in the floating menu.
function moveFocus(event: ReactKeyboardEvent<HTMLDivElement>) {
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[role^='menuitem']:not([aria-disabled='true'])")];
  const next = nextMenuIndex(event.key, items.indexOf(document.activeElement as HTMLElement), items.length);
  if (next === null) return;
  event.preventDefault();
  items[next].focus();
}

/**
 * The items of a context menu as the rows of a menu sheet (#1013, #1354):
 * the same plain 44 px rows as every menu on a phone (components/menu-
 * sheet.tsx) – icon and label, a line between groups, deleting in the
 * danger colour. An item that closes the menu runs after the sheet
 * closed: what it opens (a rename sheet, the question before deleting)
 * comes after it. A second level ("Mehr …") takes the sheet's place, with a
 * way back at its top, as in the page's menu (components/page-menu.tsx).
 */
export function ContextMenuSheet({ title, description, items, className = "", onClose, onlyOpener }: { title: string; description?: string; items: ContextMenuItem[]; className?: string; onClose: () => void; onlyOpener?: boolean }) {
  const t = useT();
  const [open, setOpen] = useState<string | null>(null);
  const level = items.find((item): item is ContextMenuLevel => item !== "separator" && !!item.items && item.label === open);
  const list = useRef<HTMLDivElement>(null);
  const [opener] = useState(() => (onlyOpener ? markFocus().slice(-1) : null));
  // Back leaves the level first.
  useBackLayer(!!level, () => setOpen(null));
  // The pressed entry is gone: the focus goes to the way back, and after it
  // to the entry of the level again.
  const was = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (was.current === open) return;
    const to = open ?? was.current;
    was.current = open;
    [...(list.current?.querySelectorAll<HTMLElement>("[data-level]") ?? [])].find((el) => el.dataset.level === to)?.focus();
  }, [open]);
  const shown = level?.items ?? items;
  // No separator at either end or twice in a row.
  const rows = shown.filter((item, i) => item !== "separator" || (i > 0 && i < shown.length - 1 && shown[i - 1] !== "separator"));
  return (
    <Modal
      open
      title={level?.label ?? title}
      onClose={onClose}
      // So does Escape.
      onEscapeKeyDown={(event) => {
        if (!level) return;
        event.preventDefault();
        setOpen(null);
      }}
      className={`context-menu-sheet ${className}`.trim()}
      onCloseAutoFocus={(event) => {
        if (!opener) return;
        event.preventDefault();
        returnFocus(opener, event.target as Element | null);
      }}
    >
      {description && !level && <p className="context-menu-description">{description}</p>}
      <div ref={list} className="menu-sheet-list" role="menu" aria-label={level?.label ?? title} onKeyDown={moveFocus}>
        {level && (
          <>
            <button type="button" role="menuitem" className="dropdown-item" data-level={level.label} onClick={() => setOpen(null)}>
              <CaretLeft />
              <span>{t("Zurück", "Back")}</span>
            </button>
            <div className="dropdown-separator" role="separator" />
          </>
        )}
        {rows.map((item, i) =>
          item === "separator" ? (
            <div key={i} className="dropdown-separator" role="separator" />
          ) : item.items ? (
            <button key={`${item.label}-${i}`} type="button" role="menuitem" className="dropdown-item" aria-disabled={item.disabled || undefined} data-level={item.label} onClick={() => !item.disabled && setOpen(item.label)}>
              {item.icon}
              <span>{item.label.endsWith("…") ? item.label : `${item.label} …`}</span>
              <CaretRight className="page-menu-sub-caret" aria-hidden="true" />
            </button>
          ) : (
            <button
              key={`${item.label}-${i}`}
              type="button"
              role={item.checked === undefined ? "menuitem" : item.checkbox ? "menuitemcheckbox" : "menuitemradio"}
              aria-checked={item.checked}
              className={`dropdown-item${item.danger ? " danger" : ""}`}
              aria-disabled={item.disabled || undefined}
              onClick={() => {
                if (item.disabled) return;
                if (item.keepOpen) return item.run();
                onClose();
                setTimeout(item.run, 0);
              }}
            >
              {item.icon}
              <span>{item.label}</span>
              {item.hint && <span className="dropdown-item-hint">{item.hint}</span>}
              {item.shortcut && <MenuShortcut combo={item.shortcut} />}
              {item.checked && <Check size={16} weight="bold" className="menu-sheet-check" aria-hidden />}
            </button>
          ),
        )}
      </div>
    </Modal>
  );
}
