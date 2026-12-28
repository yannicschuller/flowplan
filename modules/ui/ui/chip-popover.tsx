"use client";
import { nodeOf } from "@/modules/ui/dom-target";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { cn } from "@/modules/ui/cn";
import {
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { CaretDown } from "@phosphor-icons/react";
import { escapeForLayer } from "./layer-host";
import { safeInsets } from "./safe-area";
import { visibleArea } from "./select";

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// A toolbar chip with a small panel anchored below it (filters, sorting,
// grouping …). The panel is a dialog: it takes the focus when it opens,
// Escape closes it and hands the focus back to the chip, a click elsewhere
// closes it as well. It stays inside the window. Children given as a
// function get `close`, for an action that opens a dialog: the panel goes
// first and the focus to the chip, so the dialog does not open under the
// panel and returns the focus to the chip (#346). A panel taller than the
// room below its chip scrolls inside (#694): its content is one scroll area
// (.chip-popover-body), with the room as --chip-popover-room; the lists of
// selects, rendered into the panel itself, are not cut off by it.
// In the sidebar, whose list scrolls and would cut the panel off at its
// edge, the panel goes above the whole window (the browser's top layer,
// .chip-popover-layer): it may reach over the page beside it (#1735).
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
  tooltip = false,
  iconOnly = false,
  id: panelId,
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
  // The chip's name as a tooltip of its own (app/globals.css .tip) instead of the browser's title.
  tooltip?: boolean;
  // Only the icon on a plain icon button (a view's settings), no text or caret.
  iconOnly?: boolean;
  // The panel's id (for a caller that points at it), else made up.
  id?: string;
}) {
  const [ownOpen, setOwnOpen] = useState(false);
  const open = controlledOpen ?? ownOpen;
  const setOpen = (next: boolean) => {
    setOwnOpen(next);
    onOpenChange?.(next);
  };
  const [chip, setChip] = useState<HTMLButtonElement | null>(null);
  const panel = useRef<HTMLDivElement>(null),
    wrap = useRef<HTMLDivElement>(null);
  const [shift, setShift] = useState(0);
  // In the top layer: where the panel is in the window.
  const [spot, setSpot] = useState<{ top: number; left: number } | null>(null);
  const autoId = useId();
  const id = panelId ?? autoId;
  // Opening: the focus moves into the panel.
  useLayoutSync(() => {
    if (!open) return;
    const el = panel.current;
    if (!el) return;
    // A condition just added (#1793): its value, the last control ("last") or
    // the one before the button that removes it.
    const row = el.querySelector("[data-focus-value]");
    const controls = row ? [...row.querySelectorAll<HTMLElement>(FOCUSABLE)] : [];
    const first = controls.at(row?.getAttribute("data-focus-value") === "last" ? -1 : -2) || el.querySelector<HTMLElement>(FOCUSABLE);
    // Opened from the table below: the chip may be scrolled out of view.
    if (row) wrap.current?.scrollIntoView({ block: "nearest" });
    (first || el).focus({ preventScroll: true });
  }, [open]);
  // A focused control that goes away (a reset button that is no longer
  // needed) leaves the focus on the page; it returns to the panel, so
  // Escape and Tab keep working.
  useSubscription(() => {
    if (!open) return () => {};
    const el = panel.current;
    if (!el) return () => {};
    const observer = new MutationObserver(() => {
      const active = document.activeElement;
      if (!active || active === document.body) el.focus({ preventScroll: true });
    });
    observer.observe(el, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [open]);
  // A click outside closes the panel (lists of a select inside it count as
  // inside: they are rendered into the dialog).
  useSubscription(() => {
    if (!open) return () => {};
    const away = (e: Event) => {
      const target = nodeOf(e.target);
      if (wrap.current?.contains(target)) return;
      // A dialog opened from the panel (a calendar's "Subscribe") is no
      // click away from it.
      const modal = target instanceof Element ? target.closest(".modal") : null;
      if (modal && !modal.contains(wrap.current)) return;
      setOwnOpen(false);
      onOpenChange?.(false);
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [open, onOpenChange]);
  // Stays within the window: shifted left when it would leave at the right,
  // and no taller than the room below the chip (set as a CSS variable, the
  // limit is in app/globals.css). Measured from the anchor and the panel's
  // layout width, which the opening animation (a scale) does not disturb.
  useLayoutSync(() => {
    if (!open) {
      setShift(0);
      setSpot(null);
      return;
    }
    const layer = !!wrap.current?.closest(".sidebar") && "showPopover" in HTMLElement.prototype;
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
  }, [open]);
  return (
    <div ref={wrap} className={`chip-popover-anchor ${cn("relative inline-flex", className)}`}>
      <button
        ref={setChip}
        type="button"
          className={iconOnly ? `icon-button${active || open ? " active" : ""}` : `toolbar-chip${active ? " active" : ""}${open ? " open" : ""}${tooltip ? " tip" : ""}`}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-controls={open || panelId ? id : undefined}
          aria-label={iconOnly ? name || label : name && name !== label ? name : undefined}
          title={tooltip ? undefined : iconOnly ? name || label : name}
          data-tip={tooltip ? name || label : undefined}
        onClick={() => setOpen(!open)}
      >
        {icon}
        {!iconOnly && <span className="toolbar-chip-text">{label}</span>}
        {!iconOnly && <CaretDown size={11} className="toolbar-chip-caret" aria-hidden="true" />}
      </button>
      {open && (
        <div
          ref={panel}
          id={id}
          role="dialog"
          aria-label={panelLabel}
          tabIndex={-1}
          className={`chip-popover${spot ? " chip-popover-layer" : ""} ${panelClassName}`}
          // data-layer: inside a dialog (the quick search), Escape closes the panel, not the dialog.
          data-layer=""
          // An open layer for back on phones and in the apps (modules/settings-kit/app-back.ts
          // LAYERS): back closes the panel first, as Escape does.
          data-state="open"
          style={spot ?? (shift ? { left: shift } : undefined)}
          onKeyDown={(e) => {
            // A select that only closed its own list keeps the panel open;
            // a dialog around it left the key to this panel.
            if (e.key !== "Escape" || (e.defaultPrevented && !escapeForLayer(e.nativeEvent))) return;
            e.preventDefault();
            e.stopPropagation();
            setOpen(false);
            chip?.focus();
          }}
        >
          <div className="chip-popover-body">
            {children instanceof Function
              ? children(() => {
                  setOpen(false);
                  chip?.focus({ preventScroll: true });
                })
              : children}
          </div>
        </div>
      )}
    </div>
  );
}
