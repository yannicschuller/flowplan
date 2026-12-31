"use client";
// The editor of a table cell that opens in the cell itself (#711) – every
// kind but the date, which opens in a popover (components/cell-popover.tsx).
// It takes the focus when it opens (unless the editor already took it, like
// the option picker or a link, or its field waits for a tap, like the option
// search on a touch screen), Escape closes it, and leaving it closes it –
// with a change the editor saved on its blur first, without one nothing is
// saved and the cell shows its value again instead of an editor stuck open.
// Closed with the keyboard, the focus goes back to the cell (#2033): the view
// does it (components/database-view.tsx), and at once here after Enter, whose
// save may take a moment.
import { createContext, useContext, useEffect, useRef, type MouseEvent, type ReactNode } from "react";
import { usingKeyboard } from "./input-modality";
import { escapeForLayer } from "./layer-host";
import { useBackLayer } from "./use-back-layer";

// What takes the focus first: a field to type into, else any control that is
// a Tab stop (of a rating, the star that is set).
const TYPING = 'input:not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), [contenteditable="true"]';
const CONTROL = 'button:not([disabled]):not([tabindex="-1"]), input:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';
// Lists and menus an editor shows outside the cell (in <body> or the dialog).
const OWN_LAYER = ".fp-select-list, .option-picker-list, [data-layer]";

// Whether an editor is inside such a cell: Escape there drops what was typed
// (components/cell-input.tsx), as in the date's popover.
const InlineCell = createContext(false);
export const useInlineCell = () => useContext(InlineCell);

export function InlineCellEditor({
  children,
  onClose,
  onClickCapture,
  touch = false,
}: {
  children: ReactNode;
  // The edit ended (Escape, or the focus went elsewhere).
  onClose: () => void;
  onClickCapture?: (e: MouseEvent<HTMLSpanElement>) => void;
  // Opened with a finger: Enter may be a phone's keyboard, the cell gets no focus.
  touch?: boolean;
}) {
  const box = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Enter was the last key: leaving the field ends the edit.
  const entered = useRef(false);
  const latestClose = useRef(onClose);
  latestClose.current = onClose;
  // Back: the editor saves on its blur, then it closes.
  useBackLayer(true, () => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && box.current?.contains(active)) active.blur();
    latestClose.current();
  });
  useEffect(() => {
    const el = box.current;
    // A field marked data-no-autofocus (an option search on a touch screen,
    // #625: the keyboard would cover its list) waits for a tap.
    const field = el && !el.contains(document.activeElement) ? (el.querySelector<HTMLElement>(TYPING) ?? el.querySelector<HTMLElement>(CONTROL)) : null;
    if (field && !field.hasAttribute("data-no-autofocus")) field.focus({ preventScroll: true });
    return () => clearTimeout(timer.current);
  }, []);
  const outside = (node: Node | null) => {
    if (!node || box.current?.contains(node)) return false;
    // The layer itself is in no row (another cell's editor is); what is in it
    // may be: the days of a calendar are a table of their own (#1694). A
    // viewer around the whole table is a layer too, not one of the editor's.
    const layer = node instanceof Element ? node.closest(OWN_LAYER) : null;
    return !layer || layer.contains(box.current) || !!layer.closest("tr");
  };
  return (
    // data-layer: Escape closes the editor, not a dialog around the table
    // (components/layer-host.ts).
    <span
      ref={box}
      className="inline-cell"
      data-layer=""
      onClickCapture={onClickCapture}
      onClick={(e) => e.stopPropagation()}
      onKeyDownCapture={(e) => (entered.current = e.key === "Enter")}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
        if (e.defaultPrevented && !escapeForLayer(e.nativeEvent)) return;
        e.preventDefault();
        e.stopPropagation();
        const cell = box.current?.closest("td");
        latestClose.current();
        if (cell) requestAnimationFrame(() => document.activeElement === document.body && cell.focus({ preventScroll: true }));
      }}
      onBlur={(e) => {
        const to = e.relatedTarget as Node | null;
        if (to && !outside(to)) return;
        // Not when a pointer took the focus away (Enter in a multi-select keeps it open).
        const cell = entered.current && usingKeyboard() && !touch && !to ? box.current?.closest("td") : null;
        if (cell) queueMicrotask(() => document.activeElement === document.body && cell.focus({ preventScroll: true }));
        clearTimeout(timer.current);
        // After a moment: the focus may come back (a tap on the editor's
        // own list), and the editor saves on its blur first.
        timer.current = setTimeout(() => {
          const active = document.activeElement;
          if (!box.current || box.current.contains(active)) return;
          if (active && active !== document.body && !outside(active)) return;
          latestClose.current();
        }, 120);
      }}
    >
      <InlineCell.Provider value={true}>{children}</InlineCell.Provider>
    </span>
  );
}
