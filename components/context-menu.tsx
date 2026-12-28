"use client";
import { lazy, Suspense, useEffect, useRef, type ReactNode } from "react";
import { loadView } from "./view-fallback";
import { safeInsets } from "./safe-area";
import { useMedia } from "./use-media";
import { SHEET_MEDIA } from "@/lib/sheet-media";
import { phoneChunk } from "@/lib/phone-chunk";
import { useBackLayer } from "./use-back-layer";
import { onWindowResize } from "./window-resize";

// The phone's sheet loads when a menu first opens there: the Modal
// (components/ui.tsx) stays out of the pages that only import this file
// for its floating menu (the PDF viewer of the shared shell, #1354).
const loadSheet = phoneChunk(() => import("./context-menu-sheet"), SHEET_MEDIA);
const ContextMenuSheet = lazy(() => loadView(() => loadSheet().then((m) => ({ default: m.ContextMenuSheet })), { viewer: true }));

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
  if (sheet)
    return (
      <Suspense fallback={null}>
        <ContextMenuSheet title={props.label} items={props.items} onClose={props.onClose} />
      </Suspense>
    );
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
    const unwatch = onWindowResize({ close: shut });
    menu.current?.querySelector<HTMLElement>("[role^=menuitem]:not(:disabled)")?.focus();
    return () => {
      document.removeEventListener("mousedown", away, true);
      document.removeEventListener("keydown", key);
      window.removeEventListener("scroll", scrolled, true);
      unwatch();
    };
  }, []);
  useBackLayer(true, onClose);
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
