"use client";
// What Radix's DropdownMenu did while a menu with modal={true} (its default)
// is open, and Base UI's Menu does only for context menus: everything
// outside the content leaves the accessibility tree (hideOthers from the
// aria-hidden package, the version Radix used), and focus moved outside
// comes back into the menu (FocusScope trapped). Used by
// modules/ui/ui/dropdown-menu.tsx.
//
// As in Radix, hideOthers runs once as the menu opens: the trigger is hidden
// too, a live region is not, and what opens later (a submenu, a dialog an
// item opened) is not. The trap lets the focus into those later layers – the
// portals that come after the menu's own in the document – the way a
// FocusScope mounted later paused Radix's.
import { hideOthers } from "aria-hidden";
import type { RefObject } from "react";
import { useLayoutSync } from "./effects";

export function useModalMenu(on: boolean, content: RefObject<HTMLElement | null>): void {
  useLayoutSync(() => {
    const el = content.current;
    if (!on || !el) return;
    const doc = el.ownerDocument;
    // The menu's portal (Base UI nests it in the portal of a dialog the menu
    // is in), what it holds and anything after it in the document.
    const layer = el.closest("[data-base-ui-portal]") ?? el;
    const inside = (node: EventTarget | null): node is Node =>
      node instanceof Node && (node === layer || !!(layer.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING));
    const active = doc.activeElement;
    let last = active instanceof HTMLElement && el.contains(active) ? active : null;
    const back = () => (last?.isConnected ? last : el).focus({ preventScroll: true });
    const onFocusIn = (event: FocusEvent) => {
      if (!inside(event.target)) return back();
      if (event.target instanceof HTMLElement) last = event.target;
    };
    const onFocusOut = (event: FocusEvent) => {
      const next = event.relatedTarget;
      // Radix: focus going nowhere (the window losing it) is let go.
      if (next === null || inside(next) || !inside(event.target)) return;
      // Base UI would close the menu for it (focus-out); Radix kept a modal one open.
      event.stopPropagation();
      back();
    };
    const restore = hideOthers(el);
    doc.addEventListener("focusin", onFocusIn, true);
    doc.addEventListener("focusout", onFocusOut, true);
    return () => {
      doc.removeEventListener("focusin", onFocusIn, true);
      doc.removeEventListener("focusout", onFocusOut, true);
      restore();
    };
  }, [on, content]);
}
