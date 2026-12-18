"use client";
import { nodeOf } from "@/modules/ui/dom-target";
import { useSubscription } from "./effects";
import { useEffectEvent, useRef, type ReactNode } from "react";
import { safeInsets } from "./safe-area";

// `checked`: one of a choice (a colour), as a radio item. `hint`: a quieter
// text at the right (where a postpone option moves a task, #1031).
// `checkbox`: `checked` switches something on or off (a menuitemcheckbox);
// `keepOpen`: choosing it leaves the menu open (several boxes in a row).
export type ContextMenuItem =
  | { icon: ReactNode; label: string; run: () => void; danger?: boolean; disabled?: boolean; checked?: boolean; checkbox?: boolean; keepOpen?: boolean; hint?: string }
  | "separator";

// A small menu at the pointer (right-click): arrow keys move, Escape,
// scrolling or a click elsewhere close it.
export function ContextMenu({ x, y, label, items, onClose, className = "" }: { x: number; y: number; label: string; items: ContextMenuItem[]; onClose: () => void; className?: string }) {
  const menu = useRef<HTMLDivElement>(null);
  const closeFromListener = useEffectEvent(onClose);
  useSubscription(() => {
    const shut = () => closeFromListener();
    // Scrolling closes the menu – not the layout settling right after opening.
    const opened = Date.now();
    const scrolled = () => Date.now() - opened > 300 && shut();
    const away = (e: Event) => !menu.current?.contains(nodeOf(e.target)) && shut();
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
    <div ref={menu} className={`dropdown record-menu${className ? ` ${className}` : ""}`} role="menu" aria-label={label} style={{ position: "fixed", left, top }}>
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
              if (e.key === "ArrowDown") {
                e.preventDefault();
                all[(i + 1) % all.length]?.focus();
              }
              if (e.key === "ArrowUp") {
                e.preventDefault();
                all[(i - 1 + all.length) % all.length]?.focus();
              }
            }}
          >
            {item.icon}
            <span>{item.label}</span>
            {item.hint && <span className="dropdown-item-hint ml-auto pl-fixed-16 text-muted-foreground [font-size:var(--text-xs)] [font-variant-numeric:tabular-nums] whitespace-nowrap">{item.hint}</span>}
          </button>
        ),
      )}
    </div>
  );
}
