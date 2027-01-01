"use client";
// The editor of a table cell that opens in the cell itself (#711) – every
// kind but the date, which opens in a popover (components/cell-popover.tsx).
// It takes the focus when it opens (unless the editor already took it, like
// the option picker or a link, or its field waits for a tap, like the option
// search on a touch screen), Escape closes it, and leaving it closes it –
// with a change the editor saved on its blur first, without one nothing is
// saved and the cell shows its value again instead of an editor stuck open.
import { createContext, useContext, useEffect, useRef, type MouseEvent, type ReactNode } from "react";
import { lostFor } from "./focus-after";
import { usingKeyboard } from "./input-modality";
import { escapeForLayer } from "./layer-host";
import { useBackLayer } from "./use-back-layer";

// What takes the focus first: a field to type into, else any control.
const TYPING = 'input:not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), [contenteditable="true"]';
const CONTROL = 'button:not([disabled]), input:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';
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
}: {
  children: ReactNode;
  // The edit ended (Escape, or the focus went elsewhere).
  onClose: () => void;
  onClickCapture?: (e: MouseEvent<HTMLSpanElement>) => void;
}) {
  const box = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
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
    const cell = el?.closest<HTMLElement>("td"),
      row = el?.closest<HTMLElement>("tr");
    return () => {
      clearTimeout(timer.current);
      // Ended with a key (Enter, Escape): the keyboard goes on at the cell's
      // pencil, or on its row. Tab took the focus along already.
      if (!usingKeyboard()) return;
      requestAnimationFrame(() => {
        const to = cell?.querySelector<HTMLElement>(".link-cell-edit") ?? row;
        if (to?.isConnected && lostFor(to)) to.focus({ preventScroll: true });
      });
    };
  }, []);
  const outside = (node: Node | null) => {
    if (!node || box.current?.contains(node)) return false;
    // The layer itself is in no row (another cell's editor is); what is in it
    // may be: the days of a calendar are a table of their own (#1694).
    const layer = node instanceof Element ? node.closest(OWN_LAYER) : null;
    return !layer || !!layer.closest("tr");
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
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
        if (e.defaultPrevented && !escapeForLayer(e.nativeEvent)) return;
        e.preventDefault();
        e.stopPropagation();
        latestClose.current();
      }}
      onBlur={(e) => {
        const to = e.relatedTarget as Node | null;
        if (to && !outside(to)) return;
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
