"use client";
// A hand-made menu (.ink-menu, role="menu") under the button before it, as in
// the notebook's bar and the PDF's versions: placed by menu-placement.ts, its
// keys and closing are components/menu-keys.ts. Mounted while it is open.
// `opener`: what opened it, where that can be something else than the button.
import { useCallback, useEffect, useRef, type ReactNode, type RefObject } from "react";
import type { MenuOrientation } from "@/lib/menu-keys";
import { menuItems, useMenuKeys } from "../menu-keys";
import { useMenuPlacement } from "./menu-placement";

export function InkMenu({ label, className = "", align, orientation, opener, close, children }: { label: string; className?: string; align?: "start" | "end"; orientation?: MenuOrientation; opener?: RefObject<HTMLElement | null>; close: () => void; children: ReactNode }) {
  const place = useMenuPlacement(align);
  const trigger = useRef<HTMLElement | null>(null);
  const keys = useMenuKeys<HTMLDivElement>({ open: true, close, trigger, orientation });
  const menu = keys.ref;
  const ref = useCallback(
    (el: HTMLDivElement | null) => {
      menu.current = el;
      trigger.current = opener?.current ?? el?.parentElement?.querySelector<HTMLElement>(":scope > button") ?? null;
      return place(el);
    },
    [menu, opener, place],
  );
  useEffect(() => {
    // Nothing to choose from yet: Escape still belongs to the menu.
    if (menu.current && !menuItems(menu.current).length) menu.current.focus({ preventScroll: true });
    const button = trigger.current;
    // An entry was chosen: the focus went with it.
    return () => {
      const active = document.activeElement;
      if (!active || active === document.body) button?.focus({ preventScroll: true });
    };
  }, [menu]);
  return (
    <div ref={ref} className={`ink-menu ${className}`.trim()} role="menu" aria-label={label} tabIndex={-1} onKeyDown={keys.onKeyDown}>
      {children}
    </div>
  );
}
