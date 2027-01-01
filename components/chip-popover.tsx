"use client";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { CaretDown } from "@phosphor-icons/react";
import { usingKeyboard } from "./input-modality";
import { safeInsets } from "./safe-area";
import { visibleArea } from "./select";
import { Modal, SHEET_MEDIA } from "./ui";
import { useBackLayer } from "./use-back-layer";
import { useMedia } from "./use-media";

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// A condition just added (#1793): its value, the last control before the one
// that removes it.
const valueIn = (el: Element | null) => [...(el?.querySelector("[data-focus-value]")?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].slice(0, -1).pop();

// A toolbar chip with a small panel anchored below it (filters, sorting,
// grouping …). The panel is a dialog: it takes the focus when it opens,
// Escape closes it and hands the focus back to the chip, a click elsewhere
// or leaving it with Tab closes it as well. It stays inside the window.
// Children given as a function get `close`, for an action that opens a
// dialog: the panel goes first and the focus to the chip, so the dialog does
// not open under the panel and returns the focus to the chip (#346). A panel
// taller than the room below its chip scrolls inside (#694): its content is
// one scroll area
// (.chip-popover-body), with the room as --chip-popover-room; the lists of
// selects, rendered into the panel itself, are not cut off by it.
// In the sidebar, whose list scrolls and would cut the panel off at its
// edge, the panel goes above the whole window (the browser's top layer,
// .chip-popover-layer): it may reach over the page beside it (#1735).
// Phones: the panel is the sheet of every dialog, with its label as title.
export function ChipPopover({
  icon,
  label,
  name,
  active = false,
  panelLabel,
  children,
  className = "",
  panelClassName = "",
  open: controlledOpen,
  onOpenChange,
}: {
  icon: ReactNode;
  // The text on the chip and, when it differs, the accessible name
  // (`name` keeps the action's word in front of a summary).
  label: string;
  name?: string;
  active?: boolean;
  panelLabel: string;
  children: ReactNode | ((close: () => void) => ReactNode);
  className?: string;
  panelClassName?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [ownOpen, setOwnOpen] = useState(false);
  const open = controlledOpen ?? ownOpen;
  const setOpen = (next: boolean) => {
    setOwnOpen(next);
    onOpenChange?.(next);
  };
  const chip = useRef<HTMLButtonElement>(null),
    panel = useRef<HTMLDivElement>(null),
    wrap = useRef<HTMLDivElement>(null),
    sheetBody = useRef<HTMLDivElement>(null);
  // The sheet looks after its focus, its place and its closing itself.
  const sheet = useMedia(SHEET_MEDIA);
  const floating = open && !sheet;
  const [shift, setShift] = useState(0);
  // In the top layer: where the panel is in the window.
  const [spot, setSpot] = useState<{ top: number; left: number } | null>(null);
  const id = useId();
  // Opening: the focus moves into the panel.
  useEffect(() => {
    if (!floating) return;
    const el = panel.current;
    if (!el) return;
    // Opened from the table below: the chip may be scrolled out of view.
    if (el.querySelector("[data-focus-value]")) chip.current?.scrollIntoView({ block: "nearest" });
    (valueIn(el) || el.querySelector<HTMLElement>(FOCUSABLE) || el).focus({ preventScroll: true });
  }, [floating]);
  // A focused control that goes away (a reset button that is no longer
  // needed) leaves the focus on the page; it returns to the panel, so
  // Escape and Tab keep working.
  useEffect(() => {
    if (!floating) return;
    const el = panel.current;
    if (!el) return;
    const observer = new MutationObserver(() => {
      const active = document.activeElement;
      if (!active || active === document.body) el.focus({ preventScroll: true });
    });
    observer.observe(el, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [floating]);
  useBackLayer(floating, () => {
    setOwnOpen(false);
    onOpenChange?.(false);
  });
  // A click outside closes the panel (lists of a select inside it count as
  // inside: they are rendered into the dialog).
  useEffect(() => {
    if (!floating) return;
    const away = (e: Event) => {
      const target = e.target as Node;
      if (wrap.current?.contains(target)) return;
      setOwnOpen(false);
      onOpenChange?.(false);
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [floating, onOpenChange]);
  // Stays within the window: shifted left when it would leave at the right,
  // and no taller than the room below the chip (set as a CSS variable, the
  // limit is in app/globals.css). Measured from the anchor and the panel's
  // layout width, which the opening animation (a scale) does not disturb.
  useLayoutEffect(() => {
    if (!floating) {
      setShift(0);
      setSpot(null);
      return;
    }
    const layer = !!wrap.current?.closest(".sidebar") && typeof panel.current?.showPopover === "function";
    if (layer && panel.current && !panel.current.matches(":popover-open")) {
      panel.current.popover = "manual";
      panel.current.showPopover();
    }
    const place = () => {
      const el = panel.current,
        anchor = wrap.current;
      if (!el || !anchor) return;
      const box = anchor.getBoundingClientRect();
      const left = box.left;
      const width = el.offsetWidth;
      // Within the window and clear of the notch in landscape.
      const safe = safeInsets();
      // The panel starts 6 px below the chip and keeps 8 px from the edge.
      const below = Math.round(visibleArea().end - safe.bottom - box.bottom - 6 - 8);
      el.style.setProperty("--chip-popover-room", `${Math.max(0, below)}px`);
      const room = window.innerWidth - 8 - safe.right;
      let next = Math.min(0, room - (left + width));
      if (left + next < 8 + safe.left) next = 8 + safe.left - left;
      if (layer) {
        const at = { top: Math.round(box.bottom + 6), left: Math.round(left + next) };
        setSpot((current) => (current && current.top === at.top && current.left === at.left ? current : at));
        return;
      }
      setShift((current) => (Math.abs(current - next) > 1 ? next : current));
    };
    place();
    window.addEventListener("resize", place);
    // The page scrolled under it: the room below the chip changed.
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [floating]);
  return (
    <div ref={wrap} className={`chip-popover-anchor ${className}`}>
      <button
        ref={chip}
        type="button"
        className={`toolbar-chip${active ? " active" : ""}${open ? " open" : ""}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? id : undefined}
        aria-label={name && name !== label ? name : undefined}
        onClick={() => setOpen(!open)}
      >
        {icon}
        <span className="toolbar-chip-text">{label}</span>
        <CaretDown size={11} className="toolbar-chip-caret" aria-hidden="true" />
      </button>
      {sheet && (
        <Modal
          open={open}
          title={panelLabel}
          className="chip-sheet"
          onClose={() => setOpen(false)}
          onOpenAutoFocus={(e) => {
            const first = valueIn(sheetBody.current) || (usingKeyboard() && sheetBody.current?.querySelector<HTMLElement>(FOCUSABLE));
            if (!first) return;
            e.preventDefault();
            first.focus({ preventScroll: true });
          }}
        >
          <div ref={sheetBody} id={id}>
            {/* Closing gives the focus back to the chip. */}
            {typeof children === "function" ? children(() => setOpen(false)) : children}
          </div>
        </Modal>
      )}
      {floating && (
        <div
          ref={panel}
          id={id}
          role="dialog"
          aria-label={panelLabel}
          tabIndex={-1}
          className={`chip-popover${spot ? " chip-popover-layer" : ""} ${panelClassName}`}
          style={spot ?? (shift ? { left: shift } : undefined)}
          // Left with Tab, it closes like after a click elsewhere: what has the
          // focus now would lie under it. While capturing, as the calendar of a
          // date field keeps its keys to itself.
          onKeyDownCapture={(e) => {
            if (e.key !== "Tab") return;
            requestAnimationFrame(() => {
              const now = document.activeElement;
              if (wrap.current && now && now !== document.body && !wrap.current.contains(now)) setOpen(false);
            });
          }}
          onKeyDown={(e) => {
            // A select that only closed its own list keeps the panel open.
            if (e.key !== "Escape" || e.defaultPrevented) return;
            e.preventDefault();
            e.stopPropagation();
            setOpen(false);
            chip.current?.focus();
          }}
        >
          <div className="chip-popover-body">
            {typeof children === "function"
              ? children(() => {
                  setOpen(false);
                  chip.current?.focus({ preventScroll: true });
                })
              : children}
          </div>
        </div>
      )}
    </div>
  );
}
