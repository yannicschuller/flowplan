"use client";
// A panel that hangs under a button, right-aligned with it, with no backdrop:
// the share panel under "Teilen". At the foot of the window it stands above
// its button. It is a dialog without a focus trap: Escape
// and a press anywhere outside close it (not the button it hangs from – that
// one toggles it – and not menus, lists or dialogs opened from inside),
// and the focus returns to the button. It follows the button when the
// window changes and stays inside it. Lists of a select inside it render
// into it, as in a dialog (modules/ui/ui/layer-host.ts).
import { createPortal } from "react-dom";
import { useRef, useState, type ReactNode } from "react";
import { elementOf } from "@/modules/ui/dom-target";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { useEscapeLayer } from "@/modules/ui/ui/escape-layers";
import { safeInsets } from "@/modules/ui/ui/safe-area";

// What opens above the panel and is part of it for a press.
const LAYERS = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper], [data-layer]';

export function AnchoredPanel({
  open,
  onClose,
  anchor,
  label,
  className = "",
  children,
}: {
  open: boolean;
  onClose: () => void;
  anchor: HTMLElement;
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ side: "top" | "bottom"; offset: number; right: number; room: number } | null>(null);
  // Under the button (above it where only there is room) and as far right as
  // it, within the window.
  useLayoutSync(() => {
    if (!open) return;
    const measure = () => {
      const box = anchor.getBoundingClientRect();
      const safe = safeInsets();
      const top = Math.round(box.bottom + 6);
      const below = Math.round(window.innerHeight - top - 8 - safe.bottom),
        above = Math.round(box.top - 6 - 8 - safe.top);
      const up = below < 240 && above > below;
      const width = document.documentElement.clientWidth;
      const free = width - 8 - safe.left - (panel.current?.offsetWidth ?? 0);
      setPlace({
        side: up ? "bottom" : "top",
        offset: up ? Math.round(window.innerHeight - box.top + 6) : top,
        right: Math.max(8 + safe.right, Math.min(free, Math.round(width - box.right))),
        room: Math.max(240, up ? above : below),
      });
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [open, anchor]);
  // The focus goes into the panel once it is placed (a hidden element takes
  // no focus), and back to the button when it closes.
  const placed = place !== null;
  useLayoutSync(() => {
    if (!open || !placed) return;
    const el = panel.current;
    const first = el?.querySelector<HTMLElement>('input:not([disabled]), button:not([disabled]), [href], select:not([disabled]), [tabindex]:not([tabindex="-1"])');
    (first ?? el)?.focus({ preventScroll: true });
    return () => {
      requestAnimationFrame(() => {
        const active = document.activeElement;
        if (anchor.isConnected && (!active || active === document.body || el?.contains(active))) anchor.focus({ preventScroll: true });
      });
    };
  }, [open, placed, anchor]);
  useEscapeLayer(open, (event) => {
    event.preventDefault();
    onClose();
  });
  useSubscription(() => {
    if (!open) return () => {};
    const away = (event: Event) => {
      const target = elementOf(event.target);
      if (!target || panel.current?.contains(target) || anchor.contains(target)) return;
      const layer = target.closest(LAYERS);
      if (layer && layer !== panel.current) return;
      onClose();
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [open, anchor, onClose]);
  if (!open) return null;
  return createPortal(
    <div
      ref={panel}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      className={`anchored-panel ${className}`}
      data-side={place?.side}
      style={place ? { [place.side]: place.offset, right: place.right, maxHeight: place.room } : { visibility: "hidden" }}
    >
      {children}
    </div>,
    document.body,
  );
}
