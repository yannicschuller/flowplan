"use client";
// Keyboard for a small hand-made menu (role="menu" with menuitem buttons)
// that hangs from a button, as in the page menu (components/page-menu.tsx):
// it takes the focus when it opens, Up/Down (and Left/Right for a menu laid
// out in rows) move between the entries, Home and End to the first and
// last, Escape closes it and gives the focus back to its button (#770), Tab
// closes it and goes on from there.
// Keys it handles don't reach the shortcuts around it (the whiteboard's).
import { useEffect, useRef, type KeyboardEvent, type RefObject } from "react";
import { columnsFromTops, nextGridIndex, nextMenuIndex, type MenuOrientation } from "@/lib/menu-keys";
import { useBackLayer } from "./use-back-layer";

const ITEMS = "[role^='menuitem']:not([aria-disabled='true']):not(:disabled)";

export function menuItems(menu: Element) {
  return [...menu.querySelectorAll<HTMLElement>(ITEMS)];
}

// The checked entry of a menu of choices, else the first.
export function focusMenu(menu: Element | null) {
  if (!menu) return;
  const items = menuItems(menu);
  (items.find((i) => i.getAttribute("aria-checked") === "true") ?? items[0])?.focus({ preventScroll: true });
}

// A grid of entries (colours, shapes, a table's size) in one of the library's
// menus, which knows only Up and Down from one entry to the next: Left and
// Right step, Up and Down go a row, and out of the grid to the entry above or
// below it. On the grid, before the entries hear the key:
// onKeyDownCapture={menuGridKeys}.
export function menuGridKeys(event: KeyboardEvent<HTMLElement>) {
  if (!event.key.startsWith("Arrow") || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  const grid = event.currentTarget;
  const items = menuItems(grid),
    at = items.indexOf(event.target as HTMLElement);
  if (at < 0) return;
  const next = nextGridIndex(event.key, at, items.length, columnsFromTops(items.map((item) => item.offsetTop)))!;
  event.preventDefault();
  let to: HTMLElement | undefined = items[next];
  if (next === at && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
    const all = menuItems(grid.closest("[role='menu']") ?? grid);
    to = event.key === "ArrowUp" ? all[all.indexOf(items[0]) - 1] : all[all.indexOf(items[items.length - 1]) + 1];
  }
  to?.focus();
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
  const live = useRef({ close, trigger });
  useEffect(() => {
    live.current = { close, trigger };
  });
  useEffect(() => {
    if (open && autoFocus) focusMenu(menu.current);
  }, [open, autoFocus]);
  // Closed by choosing an entry: the focus went with the entry, so it goes
  // back to the button (not where something else took it, such as the
  // board after a press on it).
  const wasOpen = useRef(open);
  useEffect(() => {
    if (wasOpen.current && !open) {
      const active = document.activeElement;
      if (!active || active === document.body) live.current.trigger.current?.focus({ preventScroll: true });
    }
    wasOpen.current = open;
  }, [open]);
  useEffect(() => {
    if (!open || !dismissOnOutside) return;
    // Capture: the whiteboard's bars stop pointerdown from bubbling.
    const away = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target || menu.current?.contains(target) || live.current.trigger.current?.contains(target)) return;
      live.current.close();
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [open, dismissOnOutside]);
  useBackLayer(open, close);
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      trigger.current?.focus({ preventScroll: true });
      return;
    }
    // From an entry only: a field inside the menu keeps its Tab.
    if (event.key === "Tab" && (event.target as Element).closest(ITEMS)) {
      event.stopPropagation();
      trigger.current?.focus({ preventScroll: true });
      close();
      return;
    }
    // Enter and Space press the focused entry (a button); the board around
    // must not take them as its own shortcuts.
    if (event.key === "Enter" || event.key === " ") {
      event.stopPropagation();
      return;
    }
    const items = menuItems(event.currentTarget);
    const next = nextMenuIndex(event.key, items.indexOf(document.activeElement as HTMLElement), items.length, orientation);
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    items[next].focus();
  };
  return { ref: menu, onKeyDown };
}
