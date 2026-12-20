"use client";
import { nodeOf } from "@/modules/ui/dom-target";
import { useSubscription } from "./effects";
import { CaretRight } from "@phosphor-icons/react";
import { lazy, Suspense, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { safeInsets } from "./safe-area";
import { useMedia } from "./use-media";
import { SHEET_MEDIA } from "@/modules/ui/sheet-media";
import { phoneChunk } from "@/modules/ui/phone-chunk";

// The phone's sheet loads when a menu first opens there: the Modal
// (modules/ui/ui/ui.tsx) stays out of the pages that only import this file
// for its floating menu (the PDF viewer of the shared shell, #1354).
type SheetChunk = { ContextMenuSheet: (props: { title: string; items: ContextMenuItem[]; onClose: () => void }) => ReactNode };
const loadSheet = phoneChunk<SheetChunk>(() => import("./context-menu-sheet"), SHEET_MEDIA, { ContextMenuSheet: () => null });
const ContextMenuSheet = lazy(() => loadSheet().then((m) => ({ default: m.ContextMenuSheet })));

// `checked`: one of a choice (a colour), as a radio item. `hint`: a quieter
// text at the right (where a postpone option moves a task, #1031).
// `submenu`: a list that opens to the right on pointing at the item, a click
// or the right arrow key (`run` does nothing then).
// `checkbox`: `checked` switches something on or off (a menuitemcheckbox);
// `keepOpen`: choosing it leaves the menu open (several boxes in a row).
// `shortcut`: the keys that do the same elsewhere, shown at the right like a
// hint but kept out of the item's name (`keys`: aria-keyshortcuts).
export type ContextMenuItem =
  | { icon: ReactNode; label: string; run: () => void; danger?: boolean; disabled?: boolean; checked?: boolean; checkbox?: boolean; keepOpen?: boolean; hint?: string; shortcut?: { label: string; keys: string }; submenu?: ContextMenuItem[] }
  | "separator";

type ContextMenuProps = { x: number; y: number; label: string; items: ContextMenuItem[]; onClose: () => void; className?: string };

// A small menu at the pointer (right-click, a long press): on phones the
// one sheet of dialogs and menus (#1354) – the same items as rows, the
// menu's label as the sheet's title. A submenu opens in the sheet's place:
// its items as the rows, its item's label as the title.
export function ContextMenu(props: ContextMenuProps) {
  const sheet = useMedia(SHEET_MEDIA);
  const [sheetSub, setSheetSub] = useState<number | null>(null);
  if (sheet) {
    const opened = sheetSub === null ? undefined : props.items[sheetSub];
    const subItems = opened && opened !== "separator" ? opened.submenu : undefined;
    const rows = subItems ?? props.items.map((item, index) => (item !== "separator" && item.submenu ? { ...item, keepOpen: true, run: () => setSheetSub(index) } : item));
    return (
      <Suspense fallback={null}>
        <ContextMenuSheet title={opened && opened !== "separator" && subItems ? opened.label : props.label} items={rows} onClose={props.onClose} />
      </Suspense>
    );
  }
  return <FloatingContextMenu {...props} />;
}

// At the pointer: arrow keys move, Escape, scrolling or a click elsewhere
// close it.
function FloatingContextMenu({ x, y, label, items, onClose, className = "" }: ContextMenuProps) {
  const menu = useRef<HTMLDivElement>(null),
    submenuBox = useRef<HTMLDivElement>(null);
  const closeFromListener = useEffectEvent(onClose);
  useSubscription(() => {
    const shut = () => closeFromListener();
    // Scrolling closes the menu – not the layout settling right after opening,
    // nor a scroll of the menu's own list (a long one on a phone).
    const opened = Date.now();
    const inside = (e: Event) => !!menu.current?.contains(nodeOf(e.target)) || !!submenuBox.current?.contains(nodeOf(e.target));
    const scrolled = (e: Event) => Date.now() - opened > 300 && !inside(e) && shut();
    const away = (e: Event) => !inside(e) && shut();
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
  // The submenu open at the moment: the item's index and the box it opens beside.
  const [sub, setSub] = useState<{ index: number; box: DOMRect } | null>(null);
  // Stays inside the window and out of its safe areas (notch, home indicator).
  const height = items.length * 36;
  const safe = safeInsets();
  const left = Math.max(8 + safe.left, Math.min(x, (typeof window === "undefined" ? 1200 : window.innerWidth) - 240 - safe.right));
  const top = Math.max(8 + safe.top, Math.min(y, (typeof window === "undefined" ? 800 : window.innerHeight) - height - 16 - safe.bottom));
  const openItem = sub ? items[sub.index] : undefined;
  const subItems = openItem && openItem !== "separator" ? openItem.submenu : undefined;
  const subHeight = (subItems?.length || 0) * 34 + 12;
  const wide = typeof window === "undefined" ? 1200 : window.innerWidth;
  const high = typeof window === "undefined" ? 800 : window.innerHeight;
  const subLeft = sub ? (sub.box.right + 200 > wide - 8 ? Math.max(8, sub.box.left - 204) : sub.box.right - 2) : 0;
  const subTop = sub ? Math.max(8 + safe.top, Math.min(sub.box.top - 5, high - subHeight - 16 - safe.bottom)) : 0;
  const itemList = (list: ContextMenuItem[], nested: boolean) =>
    list.map((item, index) =>
      item === "separator" ? (
        <div key={index} className="dropdown-separator" />
      ) : (
        <button
          key={index}
          type="button"
          role={item.checked === undefined ? "menuitem" : item.checkbox ? "menuitemcheckbox" : "menuitemradio"}
          aria-checked={item.checked}
          aria-haspopup={item.submenu ? "menu" : undefined}
          aria-expanded={item.submenu ? !nested && sub?.index === index : undefined}
          aria-keyshortcuts={item.shortcut?.keys}
          disabled={item.disabled}
          className={`dropdown-item${item.danger ? " danger" : ""}${item.submenu && !nested && sub?.index === index ? " open" : ""}`}
          onMouseEnter={(e) => {
            if (nested) return;
            const box = e.currentTarget.getBoundingClientRect();
            // Hovering opens a submenu only where it fits beside the menu: on
            // a phone it would cover the entries the pointer is going to.
            const fits = box.right + 200 <= wide - 8 || box.left - 204 >= 8;
            if (item.submenu && !item.disabled) {
              if (fits) setSub({ index, box });
            } else setSub(null);
          }}
          onClick={(e) => {
            if (item.submenu) {
              if (!nested) setSub({ index, box: e.currentTarget.getBoundingClientRect() });
              return;
            }
            if (!item.keepOpen) onClose();
            item.run();
          }}
          onKeyDown={(e) => {
            const all = [...(e.currentTarget.parentElement?.querySelectorAll<HTMLElement>(":scope > [role^=menuitem]:not(:disabled)") || [])];
            const i = all.indexOf(e.currentTarget);
            if (e.key === "ArrowDown") {
              e.preventDefault();
              all[(i + 1) % all.length]?.focus();
            }
            if (e.key === "ArrowUp") {
              e.preventDefault();
              all[(i - 1 + all.length) % all.length]?.focus();
            }
            if (e.key === "ArrowRight" && item.submenu && !nested) {
              e.preventDefault();
              e.stopPropagation();
              setSub({ index, box: e.currentTarget.getBoundingClientRect() });
              const opener = e.currentTarget;
              requestAnimationFrame(() => submenuBox.current?.querySelector<HTMLElement>("[role^=menuitem]:not(:disabled)")?.focus() ?? opener.focus());
            }
            if ((e.key === "ArrowLeft" || e.key === "Escape") && nested) {
              e.preventDefault();
              e.stopPropagation();
              const at = sub?.index;
              setSub(null);
              if (at !== undefined) requestAnimationFrame(() => menu.current?.querySelectorAll<HTMLElement>(":scope > *")[at]?.focus());
            }
          }}
        >
          {item.icon}
          <span>{item.label}</span>
          {item.hint && <span className="dropdown-item-hint ml-auto pl-fixed-12 text-muted-foreground [font-size:var(--text-xs)] [font-variant-numeric:tabular-nums] whitespace-nowrap">{item.hint}</span>}
          {item.shortcut && <kbd className="dropdown-item-hint ml-auto pl-fixed-12 text-muted-foreground [font-family:inherit] [font-size:var(--text-xs)] whitespace-nowrap" aria-hidden="true">{item.shortcut.label}</kbd>}
          {item.submenu && <CaretRight size={12} className="ml-auto text-muted-foreground" aria-hidden />}
        </button>
      ),
    );
  return (
    <>
      <div ref={menu} className={`dropdown record-menu${className ? ` ${className}` : ""}`} role="menu" aria-label={label} style={{ position: "fixed", left, top, maxHeight: high - top - 8 - safe.bottom, overflowY: "auto" }}>
        {itemList(items, false)}
      </div>
      {/* Beside the menu, not inside it: its opening animation would make it
          the box a fixed position is measured from. */}
      {subItems && sub && (
        <div ref={submenuBox} className="dropdown record-menu context-submenu" role="menu" aria-label={openItem && openItem !== "separator" ? openItem.label : label} style={{ position: "fixed", left: subLeft, top: subTop, maxHeight: high - 16, overflowY: "auto" }}>
          {itemList(subItems, true)}
        </div>
      )}
    </>
  );
}
