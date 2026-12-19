"use client";
// A context menu on a phone (#1013, #1354): its items as rows of the one
// bottom sheet of dialogs and menus (the Modal's sheet, components/ui.tsx).
// Loaded by components/context-menu.tsx when a menu first opens on a phone.
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { Check } from "@phosphor-icons/react";
import { Modal } from "./ui";
import type { ContextMenuItem } from "./context-menu";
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
 * The items of a context menu as rows of a bottom sheet (the Modal's sheet,
 * components/ui.tsx), its separators as groups (#1013, #1354). An item that
 * closes the menu runs after the sheet closed: what it opens (a rename
 * sheet, the question before deleting) comes after it.
 */
export function ContextMenuSheet({ title, items, onClose }: { title: string; items: ContextMenuItem[]; onClose: () => void }) {
  const groups: Exclude<ContextMenuItem, "separator">[][] = [[]];
  for (const item of items) {
    if (item === "separator") groups.push([]);
    else groups[groups.length - 1].push(item);
  }
  return (
    <Modal open title={title} onClose={onClose} className="phone-action-sheet phone-view-menu context-menu-sheet">
      <div role="menu" aria-label={title} onKeyDown={moveFocus}>
        {groups
          .filter((g) => g.length)
          .map((g, index) => (
            <div key={index} className="phone-rows" role="group">
              {g.map((item, i) => (
                <button
                  key={`${item.label}-${i}`}
                  type="button"
                  role={item.checked === undefined ? "menuitem" : item.checkbox ? "menuitemcheckbox" : "menuitemradio"}
                  aria-checked={item.checked}
                  className={`phone-row phone-row-button${item.danger ? " danger" : ""}`}
                  aria-disabled={item.disabled || undefined}
                  onClick={() => {
                    if (item.disabled) return;
                    if (item.keepOpen) return item.run();
                    onClose();
                    setTimeout(item.run, 0);
                  }}
                >
                  <span className="phone-row-label">
                    {item.icon}
                    <span>{item.label}</span>
                  </span>
                  {item.hint && <span className="phone-row-hint">{item.hint}</span>}
                  {item.checked && <Check size={16} weight="bold" className="phone-row-check" aria-hidden />}
                </button>
              ))}
            </div>
          ))}
      </div>
    </Modal>
  );
}
