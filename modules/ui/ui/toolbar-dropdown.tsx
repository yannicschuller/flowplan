"use client";
import { useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactElement, type ReactNode } from "react";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { wasTap } from "@/modules/ui/touch-press";

// A menu of the toolbar that a finger opens with a tap only (#784). Radix
// opens its menus on pointerdown – for a mouse what a menu should do, for a
// finger it meant that a swipe through the toolbar that scrolls on a phone,
// started on the colour, alignment or text style button, opened that menu
// instead of scrolling. A touch or pen press now leaves the menu closed
// (its pointerdown default prevented, which Radix respects), and the click
// that follows a tap opens it – unless the finger moved or the bar scrolled
// under it (modules/ui/touch-press.ts `wasTap`); a swipe that scrolls gets no
// click at all. A mouse (pointerdown) and the keys (Enter, Space, ↓) open it
// as before; `onOpen` runs however it opens.
export function ToolbarDropdown({ trigger, onOpen, children }: { trigger: ReactElement; onOpen?: () => void; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const press = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const change = (next: boolean) => {
    if (next) onOpen?.();
    setOpen(next);
  };
  return (
    <Dropdown.Root open={open} onOpenChange={change}>
      <Dropdown.Trigger
        asChild
        onPointerDown={(event: ReactPointerEvent<HTMLElement>) => {
          press.current = null;
          if (event.pointerType === "mouse" || event.button !== 0) return;
          event.preventDefault();
          const box = event.currentTarget.getBoundingClientRect();
          press.current = { x: event.clientX, y: event.clientY, left: box.left, top: box.top };
        }}
        onPointerCancel={() => {
          press.current = null;
        }}
        onClick={(event: ReactMouseEvent<HTMLElement>) => {
          const p = press.current;
          press.current = null;
          // A mouse or the keys: Radix has opened it already.
          if (!p || open) return;
          const box = event.currentTarget.getBoundingClientRect();
          if (wasTap({ dx: event.clientX - p.x, dy: event.clientY - p.y }, { dx: box.left - p.left, dy: box.top - p.top })) change(true);
        }}
      >
        {trigger}
      </Dropdown.Trigger>
      {children}
    </Dropdown.Root>
  );
}
