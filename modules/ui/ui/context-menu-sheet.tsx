"use client";
// A context menu on a phone (#1013, #1354): its items as rows of the one
// bottom sheet of dialogs and menus (the Modal's sheet, modules/ui/ui/ui.tsx).
// Loaded by modules/ui/ui/context-menu.tsx when a menu first opens on a phone.
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { Check } from "@phosphor-icons/react";
import { Modal } from "./ui";
import type { ContextMenuItem } from "./context-menu-item";
import { nextMenuIndex } from "@/modules/ui/menu-keys";

// Up and Down move between the rows, as in the floating menu.
function moveFocus(event: ReactKeyboardEvent<HTMLDivElement>) {
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[role^='menuitem']:not([aria-disabled='true'])")];
  const next = nextMenuIndex(event.key, items.findIndex((item) => item === document.activeElement), items.length);
  if (next === null) return;
  event.preventDefault();
  items[next].focus();
}

/**
 * The items of a context menu as the rows of a menu sheet (#1013, #1354):
 * the same plain 44 px rows as every menu on a phone (modules/ui/ui/menu-
 * sheet.tsx) – icon and label, a line between groups, deleting in the
 * danger colour. An item that closes the menu runs after the sheet
 * closed: what it opens (a rename sheet, the question before deleting)
 * comes after it.
 */
export function ContextMenuSheet({ title, items, onClose }: { title: string; items: ContextMenuItem[]; onClose: () => void }) {
  // No separator at either end or twice in a row.
  const rows = items.filter((item, i) => item !== "separator" || (i > 0 && i < items.length - 1 && items[i - 1] !== "separator"));
  return (
    <Modal open title={title} onClose={onClose} className="context-menu-sheet">
      <div className="menu-sheet-list" role="menu" aria-label={title} onKeyDown={moveFocus}>
        {rows.map((item, i) =>
          item === "separator" ? (
            <div key={i} className="dropdown-separator" role="separator" />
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
              {item.hint && <span className="dropdown-item-hint ml-auto pl-fixed-12 text-muted-foreground [font-size:var(--text-xs)] [font-variant-numeric:tabular-nums] whitespace-nowrap">{item.hint}</span>}
              {item.checked && <Check size={16} weight="bold" className="menu-sheet-check" aria-hidden />}
            </button>
          ),
        )}
      </div>
    </Modal>
  );
}
