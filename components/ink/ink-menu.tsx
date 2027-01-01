"use client";
// A hand-made menu (.ink-menu, role="menu") under the button before it, as in
// the notebook's bar and the PDF's versions: placed by menu-placement.ts, its
// keys and closing are components/menu-keys.ts. Mounted while it is open. On
// phones a bottom sheet (ink-sheet.tsx).
// `opener`: what opened it, where that can be something else than the button.
import { useCallback, useEffect, useRef, type ReactNode, type RefObject } from "react";
import type { MenuOrientation } from "@/lib/menu-keys";
import { menuItems, useMenuKeys } from "../menu-keys";
import { SHEET_MEDIA } from "@/lib/sheet-media";
import { useMedia } from "../use-media";
import { InkSheet } from "./ink-sheet";
import { useMenuPlacement } from "./menu-placement";

type Props = { label: string; className?: string; align?: "start" | "end"; orientation?: MenuOrientation; opener?: RefObject<HTMLElement | null>; close: () => void; children: ReactNode };

export function InkMenu({ align, opener, ...menu }: Props) {
  return useMedia(SHEET_MEDIA) ? <InkSheet menu {...menu} /> : <FloatingMenu align={align} opener={opener} {...menu} />;
}

function FloatingMenu({ label, className = "", align, orientation, opener, close, children }: Props) {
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
