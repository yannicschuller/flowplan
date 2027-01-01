"use client";
// A small panel anchored at a button of the meeting block (#229: attendees
// at "+", the calendar event at the calendar icon). It floats above the
// content instead of pushing it down, stays inside the window (above the
// button when there is no room below) and follows the button when the page
// scrolls. Escape closes it and returns the focus to the button; a click
// elsewhere closes it as well. On phones it is a bottom sheet. Also the
// editor of a record's property (components/record-property-value.tsx,
// #519) and who has read a page (components/page-activity.tsx).
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Modal, SHEET_MEDIA } from "./ui";
import { useMedia } from "./use-media";
import { safeInsets } from "./safe-area";
import { escapeForLayer, layerHost } from "./layer-host";
import { sameSnapshot, scrollSnapshot, useFollowScroll, type ScrollSnapshot } from "@/lib/scroll-follow";
import { useBackLayer } from "./use-back-layer";

export function AnchoredPopover({
  anchor,
  label,
  onClose,
  children,
  className = "",
  align = "start",
  focusBack,
}: {
  anchor: HTMLElement | null;
  // Where the focus returns on Escape (default: the anchor).
  focusBack?: HTMLElement | null;
  label: string;
  onClose: (reason: "escape" | "away") => void;
  children: ReactNode;
  className?: string;
  // Which edge of the anchor it keeps to.
  align?: "start" | "end";
}) {
  const phone = useMedia(SHEET_MEDIA);
  const panel = useRef<HTMLDivElement>(null);
  // Below the anchor from the first render on (fields inside that measure
  // where they are, a select's list, see the right place); adjusted once the
  // panel's size is known.
  // `scroll`: the containers around the anchor when it was measured; the
  // panel moves with them from there in the same frame (#1189).
  const [place, setPlace] = useState<{ left: number; top: number; scroll: ScrollSnapshot } | null>(() => {
    if (!anchor?.isConnected) return null;
    const box = anchor.getBoundingClientRect();
    return { left: Math.max(8, box.left), top: box.bottom + 4, scroll: scrollSnapshot(anchor) };
  });
  useFollowScroll(panel, phone ? null : place?.scroll);
  const close = useRef(onClose);
  close.current = onClose;
  // (On phones a sheet of its own.)
  useBackLayer(!phone, () => close.current("escape"));

  useLayoutEffect(() => {
    if (phone) return;
    const position = () => {
      const el = panel.current;
      if (!el || !anchor?.isConnected) return;
      const box = anchor.getBoundingClientRect();
      const safe = safeInsets();
      const width = el.offsetWidth,
        height = el.offsetHeight;
      const left = Math.max(8 + safe.left, Math.min(align === "end" ? box.right - width : box.left, window.innerWidth - width - 8 - safe.right));
      let top = box.bottom + 4;
      if (top + height > window.innerHeight - 8 - safe.bottom && box.top - height - 4 >= 8 + safe.top) top = box.top - height - 4;
      const scroll = scrollSnapshot(anchor);
      setPlace((current) =>
        current && Math.abs(current.left - left) < 1 && Math.abs(current.top - top) < 1 && sameSnapshot(current.scroll, scroll) ? current : { left, top, scroll },
      );
    };
    position();
    // The content changes its height (a search narrows the list).
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(position);
    if (panel.current) observer?.observe(panel.current);
    window.addEventListener("scroll", position, true);
    window.addEventListener("resize", position);
    return () => {
      observer?.disconnect();
      window.removeEventListener("scroll", position, true);
      window.removeEventListener("resize", position);
    };
  }, [phone, anchor, align]);

  useEffect(() => {
    if (phone) return;
    const away = (e: Event) => {
      const target = e.target as Node;
      if (panel.current?.contains(target) || anchor?.contains(target)) return;
      // The list of a select or search inside the panel goes to the
      // dialog or the window, outside the panel.
      // So does a date picker or a suggestion list opened from it, beside it
      // while it moves with the page (components/layer-host.ts).
      if (target instanceof Element && target.closest(".fp-select-list, [data-radix-popper-content-wrapper], .date-picker-popover, [role=listbox]")) return;
      close.current("away");
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [phone, anchor]);

  const escape = () => {
    close.current("escape");
    (focusBack ?? anchor)?.focus({ preventScroll: true });
  };
  if (phone)
    return (
      <Modal open sheet title={label} className={`meeting-popover-sheet ${className}`} onClose={escape} onCloseAutoFocus={(e) => e.preventDefault()}>
        {children}
      </Modal>
    );
  return createPortal(
    <div
      ref={panel}
      data-layer=""
      role="dialog"
      aria-label={label}
      className={`dropdown meeting-popover ${className}`}
      style={{ position: "fixed", left: place?.left ?? -9999, top: place?.top ?? 0 }}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || (e.defaultPrevented && !escapeForLayer(e.nativeEvent))) return;
        e.preventDefault();
        e.stopPropagation();
        escape();
      }}
    >
      {children}
    </div>,
    // In a record's dialog it stays in the dialog (#232).
    layerHost(anchor),
  );
}
