"use client";
// The menu of one item in a list of files (#796, #1658): right click, a long
// press on touch screens or Shift+F10 / the context menu key. The caller
// spreads menuHandlers(item) on the item and shows a ContextMenu at `menu`.
import { useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type TouchEvent } from "react";
import { haptic } from "@/modules/ui/haptics";

export type ItemMenu<T> = { x: number; y: number; item: T; element: HTMLElement };

export function useItemMenu<T>() {
  const [menu, setMenu] = useState<ItemMenu<T> | null>(null);
  const press = useRef<{ x: number; y: number; timer: number; opened: boolean } | null>(null);
  const menuHandlers = (item: T) => ({
    onContextMenu: (e: MouseEvent<HTMLElement>) => {
      if (e.shiftKey || (e.target instanceof Element && e.target.closest("input"))) return;
      e.preventDefault();
      // A long press already opened it (Android sends contextmenu too).
      if (!press.current?.opened) setMenu({ x: e.clientX, y: e.clientY, item, element: e.currentTarget });
    },
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (e.key !== "ContextMenu" && !(e.shiftKey && e.key === "F10")) return;
      e.preventDefault();
      const box = (e.target instanceof Element ? e.target : e.currentTarget).getBoundingClientRect();
      setMenu({ x: box.left + 8, y: box.bottom, item, element: e.currentTarget });
    },
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (press.current) clearTimeout(press.current.timer);
      press.current = null;
      if (e.pointerType !== "touch" || (e.target instanceof Element && e.target.closest("input"))) return;
      const { clientX: x, clientY: y } = e,
        element = e.currentTarget;
      const held: { x: number; y: number; timer: number; opened: boolean } = (press.current = {
        x,
        y,
        opened: false,
        timer: window.setTimeout(() => {
          held.opened = true;
          haptic("light");
          setMenu({ x, y, item, element });
        }, 500),
      });
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const held = press.current;
      if (held && !held.opened && Math.hypot(e.clientX - held.x, e.clientY - held.y) > 10) {
        clearTimeout(held.timer);
        press.current = null;
      }
    },
    onPointerUp: () => {
      if (press.current && !press.current.opened) {
        clearTimeout(press.current.timer);
        press.current = null;
      }
    },
    onPointerCancel: () => {
      if (press.current) clearTimeout(press.current.timer);
      press.current = null;
    },
    // The tap that ends a long press does not also open the file (or, as
    // a mousedown, close the menu again).
    onTouchEnd: (e: TouchEvent<HTMLElement>) => {
      if (press.current?.opened && e.cancelable) e.preventDefault();
    },
    onClickCapture: (e: MouseEvent<HTMLElement>) => {
      // Not "Öffnen" in the menu, which clicks the file.
      if (press.current?.opened && e.isTrusted) {
        e.preventDefault();
        e.stopPropagation();
      }
      press.current = null;
    },
  });
  return { menu, setMenu, menuHandlers };
}
