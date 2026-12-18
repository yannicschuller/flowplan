"use client";
// A small panel anchored to a control of an open record's header or its
// property list (the layout settings, "Add a property"): not a dialog, the
// record stays visible. Escape closes only this panel; a click elsewhere
// closes it too.
import { Popover } from "@base-ui/react/popover";
import { useRef, type ReactNode } from "react";
import { useEscapeLayer } from "@/modules/ui/ui/escape-layers";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";

export function RecordPopover({
  open,
  onClose,
  anchor,
  label,
  className = "",
  align = "start",
  stayOpen = false,
  children,
}: {
  open: boolean;
  onClose: () => void;
  anchor: () => Element | null;
  label: string;
  className?: string;
  align?: "start" | "end";
  // A click elsewhere leaves it open (the layout settings stay while one
  // adds sections in the record); Escape or its own button close it.
  stayOpen?: boolean;
  children: ReactNode;
}) {
  // After Escape the focus returns to the control that opened the panel (a
  // pick keeps the focus where the caller put it, e.g. a new value).
  const escaped = useRef(false);
  useEscapeLayer(open, (event) => {
    event.preventDefault();
    escaped.current = true;
    onClose();
  });
  return (
    <Popover.Root
      open={open}
      onOpenChange={(next, details) => {
        if (details.reason === "escape-key" || (stayOpen && !next && (details.reason === "outside-press" || details.reason === "focus-out"))) return details.cancel();
        if (!next) onClose();
      }}
    >
      <Popover.Portal>
        <Popover.Positioner
          className="record-popover-positioner"
          anchor={anchor}
          side="bottom"
          align={align}
          sideOffset={6}
          collisionPadding={safeCollisionPadding()}
        >
          <Popover.Popup
            className={`dropdown record-popover ${className}`.trim()}
            aria-label={label}
            finalFocus={() => {
              if (!escaped.current) return false;
              escaped.current = false;
              const element = anchor();
              return element instanceof HTMLElement ? element : false;
            }}
            style={{ maxHeight: "var(--available-height)", transformOrigin: "var(--transform-origin)" }}
          >
            {children}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
