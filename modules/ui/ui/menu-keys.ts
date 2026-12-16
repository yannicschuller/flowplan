"use client";
// Keyboard for a small hand-made menu (role="menu" with menuitem buttons)
// that hangs from a button, as in the page menu (modules/documents/ui/page-menu.tsx):
// it takes the focus when it opens, Up/Down (and Left/Right for a menu laid
// out in rows) move between the entries, Home and End to the first and
// last, Escape closes it and gives the focus back to its button (#770).
// Keys it handles don't reach the shortcuts around it (the whiteboard's).
import { nodeOf } from "@/modules/ui/dom-target";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { useEffectEvent, useRef, type KeyboardEvent, type RefObject } from "react";
import { nextMenuIndex, type MenuOrientation } from "@/modules/ui/menu-keys";

const ITEMS = "[role^='menuitem']:not([aria-disabled='true']):not(:disabled)";

function menuItems(menu: Element) {
  return [...menu.querySelectorAll<HTMLElement>(ITEMS)];
}

// The checked entry of a menu of choices, else the first.
export function focusMenu(menu: Element | null) {
  if (!menu) return;
  const items = menuItems(menu);
  (items.find((i) => i.getAttribute("aria-checked") === "true") ?? items[0])?.focus({ preventScroll: true });
}

export function useMenuKeys<T extends HTMLElement = HTMLElement>({
  open,
  close,
  trigger,
  orientation = "vertical",
  autoFocus = true,
  dismissOnOutside = true,
}: {
  open: boolean;
  close: () => void;
  trigger: RefObject<HTMLElement | null>;
  orientation?: MenuOrientation;
  // Whether opening moves the focus into the menu (a menu that also opens by
  // a shortcut, such as the whiteboard's shapes, does so only from its
  // button: see focusMenu).
  autoFocus?: boolean;
  // A press outside the menu and its button closes it.
  dismissOnOutside?: boolean;
}) {
  const menu = useRef<T | null>(null);
  const closeIfAway = useEffectEvent((target: Node) => {
    if (menu.current?.contains(target) || trigger.current?.contains(target)) return;
    close();
  });
  useLayoutSync(() => {
    if (open && autoFocus) focusMenu(menu.current);
  }, [open, autoFocus]);
  // Closed by choosing an entry: the focus went with the entry, so it goes
  // back to the button (not where something else took it, such as the
  // board after a press on it).
  const wasOpen = useRef(open);
  useLayoutSync(() => {
    if (wasOpen.current && !open) {
      const active = document.activeElement;
      if (!active || active === document.body) trigger.current?.focus({ preventScroll: true });
    }
    wasOpen.current = open;
  }, [open, trigger]);
  useSubscription(() => {
    if (!open || !dismissOnOutside) return () => {};
    // Capture: the whiteboard's bars stop pointerdown from bubbling.
    const away = (event: PointerEvent) => {
      const target = nodeOf(event.target);
      if (target) closeIfAway(target);
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [open, dismissOnOutside]);
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      trigger.current?.focus({ preventScroll: true });
      return;
    }
    // Enter and Space press the focused entry (a button); the board around
    // must not take them as its own shortcuts.
    if (event.key === "Enter" || event.key === " ") {
      event.stopPropagation();
      return;
    }
    const items = menuItems(event.currentTarget);
    const next = nextMenuIndex(event.key, items.findIndex((item) => item === document.activeElement), items.length, orientation);
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    items[next].focus();
  };
  return { ref: menu, onKeyDown };
}
