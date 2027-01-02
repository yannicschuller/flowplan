"use client";
// The phone's parts of a menu shown as a sheet (components/menu-sheet.tsx,
// #1354): the SheetHeader with the title and close button, swiping down to
// close, and the lifted finger of a long press. Loaded lazily.
import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { useT } from "./i18n";
import { useSheetDrag } from "./sheet-drag";
import { SheetHeader } from "./ui-kit/panels";
import { SHEET_MEDIA } from "@/lib/sheet-media";
import { menuSheetTitle, wholeMenu } from "@/lib/menu-sheet";

// Closes the open menu the way Escape does: Radix listens on the document
// and only its topmost layer (this menu) takes it; the focus returns to the
// menu's button.
function dismissMenu(menu: Element | null) {
  if (!menu?.isConnected) return;
  const event = new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true });
  wholeMenu.add(event);
  menu.dispatchEvent(event);
}

// The words of a button without a label of its own, apart from each other
// ("My workspace 1 member", not "MMy workspace1 member"): decoration, small
// print and shortcuts do not name it.
function triggerText(trigger: Element) {
  const words: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === 3) words.push(node.nodeValue ?? "");
    else if (node instanceof Element && !node.matches("[aria-hidden=true], svg, small, kbd")) node.childNodes.forEach(walk);
  };
  walk(trigger);
  return words.join(" ");
}

export function MenuSheetChrome({ element, label, sheetTitle }: { element: HTMLDivElement | null; label: string | undefined; sheetTitle: string | undefined }) {
  const t = useT();
  const [title, setTitle] = useState(sheetTitle ?? label ?? "");
  useLayoutEffect(() => {
    if (!element) return;
    // The button that opened it names the menu (aria-controls is Radix's).
    const trigger = element.id ? document.querySelector(`[aria-controls="${CSS.escape(element.id)}"]`) : null;
    setTitle(menuSheetTitle({ sheetTitle, label, trigger: trigger ? (trigger.getAttribute("aria-label") ?? triggerText(trigger)) : null }, t("Menü", "Menu")));
  }, [element, sheetTitle, label, t]);
  // A menu opened by a long press appears under the finger that is still
  // down (the page tree, a card, a row): when it lifts, the browser's
  // mouse events of that touch (mousedown, click, contextmenu) land on the
  // sheet – its scrim or an item – instead of the row, whose own handlers
  // used to swallow them: the focus left the menu and it closed, or the
  // item under the finger was chosen. They are swallowed here until a new
  // finger or pointer comes down; a real tap still works.
  useEffect(() => {
    if (!element) return;
    const scrim = element.parentElement;
    if (!scrim) return;
    // Only the mouse events right after the lift of the finger that was
    // down when the menu opened; anything after a new touch goes through.
    let fresh = false;
    let liftAt = Number.NEGATIVE_INFINITY;
    const down = () => {
      fresh = true;
    };
    const lift = (event: Event) => {
      if (!fresh) liftAt = event.timeStamp;
    };
    const swallow = (event: Event) => {
      // detail 0: a click by keyboard (Enter on the close button), no lift.
      if (fresh || !event.isTrusted || (event as MouseEvent).detail === 0) return;
      if (event.timeStamp - liftAt > 800) return;
      if (!(event.target instanceof Node) || !scrim.contains(event.target)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const kinds = ["mousedown", "mouseup", "click", "contextmenu"] as const;
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("touchstart", down, true);
    window.addEventListener("touchend", lift, true);
    for (const kind of kinds) window.addEventListener(kind, swallow, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("touchstart", down, true);
      window.removeEventListener("touchend", lift, true);
      for (const kind of kinds) window.removeEventListener(kind, swallow, true);
    };
  }, [element]);
  const close = useCallback(() => dismissMenu(element), [element]);
  useSheetDrag(element, true, { onDismiss: close, media: SHEET_MEDIA });
  return <SheetHeader title={title} onClose={close} />;
}
