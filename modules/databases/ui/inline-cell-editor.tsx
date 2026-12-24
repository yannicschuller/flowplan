"use client";
// The editor of a table cell that opens in the cell itself (#711) – every
// kind but the date, which opens in a popover (modules/databases/ui/cell-popover.tsx).
// It takes the focus when it opens (unless the editor already took it, like
// the option picker or a link, or its field waits for a tap, like the option
// search on a touch screen), Escape closes it, and leaving it closes it –
// with a change the editor saved on its blur first, without one nothing is
// saved and the cell shows its value again instead of an editor stuck open.
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { useSubscription } from "@/modules/ui/ui/effects";
import { createContext, useContext, useRef, type MouseEvent, type ReactNode } from "react";
import { escapeForLayer } from "@/modules/ui/ui/layer-host";

// What takes the focus first: a field to type into, else any control.
const TYPING = 'input:not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), [contenteditable="true"]';
const CONTROL = 'button:not([disabled]), input:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';
// Lists and menus an editor shows outside the cell (in <body> or the dialog).
const OWN_LAYER = ".fp-select-list, .option-picker-list, [data-layer]";

// Whether an editor is inside such a cell: Escape there drops what was typed
// (modules/databases/ui/cell-input.tsx), as in the date's popover.
const InlineCell = createContext(false);
export const useInlineCell = () => useContext(InlineCell);

export function InlineCellEditor({
  children,
  onClose,
  onClickCapture,
  selectText,
}: {
  children: ReactNode;
  // A new row's title opens with its text selected: typing replaces it.
  selectText?: boolean;
  // The edit ended (Escape, or the focus went elsewhere).
  onClose: () => void;
  onClickCapture?: (e: MouseEvent<HTMLSpanElement>) => void;
}) {
  const box = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const latestCloseRef = useLiveRef(onClose);
  useSubscription(() => {
    const el = box.current;
    // A field marked data-no-autofocus (an option search on a touch screen,
    // #625: the keyboard would cover its list) waits for a tap.
    const field = el && !el.contains(document.activeElement) ? (el.querySelector<HTMLElement>(TYPING) ?? el.querySelector<HTMLElement>(CONTROL)) : null;
    if (field && !field.hasAttribute("data-no-autofocus")) {
      field.focus({ preventScroll: true });
    }
    const typing = el?.contains(document.activeElement) ? document.activeElement : null;
    if (selectText && typing instanceof HTMLInputElement) typing.select();
    return () => clearTimeout(timer.current);
  }, [selectText]);
  const outside = (node: Node | null) => {
    if (!node || box.current?.contains(node)) return false;
    // The layer itself is in no row (another cell's editor is); what is in it
    // may be: the days of a calendar are a table of their own (#1694).
    const layer = node instanceof Element ? node.closest(OWN_LAYER) : null;
    return !layer || !!layer.closest("tr");
  };
  return (
    // data-layer: Escape closes the editor, not a dialog around the table
    // (modules/ui/ui/layer-host.ts).
    <span
      ref={box}
      className="inline-cell"
      data-layer=""
      onClickCapture={onClickCapture}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
        if (e.defaultPrevented && !escapeForLayer(e.nativeEvent)) return;
        e.preventDefault();
        e.stopPropagation();
        const cell = box.current?.closest<HTMLElement>("td[data-keyboard-cell]");
        onClose();
        if (cell) requestAnimationFrame(() => cell.isConnected && cell.focus({ preventScroll: true }));
      }}
      onBlur={(e) => {
        const to = e.relatedTarget;
        if (to && !outside(to)) return;
        clearTimeout(timer.current);
        // After a moment: the focus may come back (a tap on the editor's
        // own list), and the editor saves on its blur first.
        timer.current = setTimeout(() => {
          const active = document.activeElement;
          if (!box.current || box.current.contains(active)) return;
          if (active && active !== document.body && !outside(active)) return;
          latestCloseRef.current?.();
        }, 120);
      }}
    >
      <InlineCell.Provider value={true}>{children}</InlineCell.Provider>
    </span>
  );
}
