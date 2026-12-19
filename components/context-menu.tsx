"use client";
import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { Check } from "@phosphor-icons/react";
import { safeInsets } from "./safe-area";
import { Modal, SHEET_MEDIA } from "./ui";
import { useMedia } from "./use-media";
import { nextMenuIndex } from "@/lib/menu-keys";

// `checked`: one of a choice (a colour), as a radio item. `hint`: a quieter
// text at the right (where a postpone option moves a task, #1031).
// `checkbox`: `checked` switches something on or off (a menuitemcheckbox);
// `keepOpen`: choosing it leaves the menu open (several boxes in a row).
export type ContextMenuItem =
  | { icon: ReactNode; label: string; run: () => void; danger?: boolean; disabled?: boolean; checked?: boolean; checkbox?: boolean; keepOpen?: boolean; hint?: string }
  | "separator";

type ContextMenuProps = { x: number; y: number; label: string; items: ContextMenuItem[]; onClose: () => void };

// A small menu at the pointer (right-click, a long press): on phones the
// one sheet of dialogs and menus (#1354) – the same items as rows, the
// menu's label as the sheet's title.
export function ContextMenu(props: ContextMenuProps) {
  const sheet = useMedia(SHEET_MEDIA);
  if (sheet) return <ContextMenuSheet title={props.label} items={props.items} onClose={props.onClose} />;
  return <FloatingContextMenu {...props} />;
}

// At the pointer: arrow keys move, Escape, scrolling or a click elsewhere
// close it.
function FloatingContextMenu({ x, y, label, items, onClose }: ContextMenuProps) {
  const menu = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const shut = () => close.current();
    // Scrolling closes the menu – not the layout settling right after opening.
    const opened = Date.now();
    const scrolled = () => Date.now() - opened > 300 && shut();
    const away = (e: Event) => !menu.current?.contains(e.target as Node) && shut();
    const key = (e: KeyboardEvent) => e.key === "Escape" && shut();
    document.addEventListener("mousedown", away, true);
    document.addEventListener("keydown", key);
    window.addEventListener("scroll", scrolled, true);
    window.addEventListener("resize", shut);
    menu.current?.querySelector<HTMLElement>("[role^=menuitem]:not(:disabled)")?.focus();
    return () => {
      document.removeEventListener("mousedown", away, true);
      document.removeEventListener("keydown", key);
      window.removeEventListener("scroll", scrolled, true);
      window.removeEventListener("resize", shut);
    };
  }, []);
  // Stays inside the window and out of its safe areas (notch, home indicator).
  const height = items.length * 36;
  const safe = safeInsets();
  const left = Math.max(8 + safe.left, Math.min(x, (typeof window === "undefined" ? 1200 : window.innerWidth) - 240 - safe.right));
  const top = Math.max(8 + safe.top, Math.min(y, (typeof window === "undefined" ? 800 : window.innerHeight) - height - 16 - safe.bottom));
  return (
    <div ref={menu} className="dropdown record-menu" role="menu" aria-label={label} style={{ position: "fixed", left, top }}>
      {items.map((item, index) =>
        item === "separator" ? (
          <div key={index} className="dropdown-separator" />
        ) : (
          <button
            key={index}
            type="button"
            role={item.checked === undefined ? "menuitem" : item.checkbox ? "menuitemcheckbox" : "menuitemradio"}
            aria-checked={item.checked}
            disabled={item.disabled}
            className={`dropdown-item${item.danger ? " danger" : ""}`}
            onClick={() => {
              if (!item.keepOpen) onClose();
              item.run();
            }}
            onKeyDown={(e) => {
              const all = [...(menu.current?.querySelectorAll<HTMLElement>("[role^=menuitem]:not(:disabled)") || [])];
              const i = all.indexOf(e.currentTarget);
              if (e.key === "ArrowDown") (e.preventDefault(), all[(i + 1) % all.length]?.focus());
              if (e.key === "ArrowUp") (e.preventDefault(), all[(i - 1 + all.length) % all.length]?.focus());
            }}
          >
            {item.icon}
            <span>{item.label}</span>
            {item.hint && <span className="dropdown-item-hint">{item.hint}</span>}
          </button>
        ),
      )}
    </div>
  );
}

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
