"use client";
// The phone's parts of a menu shown as a sheet (modules/ui/ui/menu-sheet.tsx,
// #1354): the SheetHeader with the title and close button, and swiping down to
// close. Loaded lazily.
import { useCallback, useMemo } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { useSheetDrag } from "./sheet-drag";
import { SheetHeader } from "./ui-kit/panels";
import { SHEET_MEDIA } from "@/modules/ui/sheet-media";
import { menuSheetTitle } from "@/modules/ui/menu-sheet";

// Closes the open menu the way Escape does: Radix listens on the document
// and only its topmost layer (this menu) takes it; the focus returns to the
// menu's button.
function dismissMenu(menu: Element | null) {
  if (!menu?.isConnected) return;
  menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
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
  const title = useMemo(() => {
    if (!element) return sheetTitle ?? label ?? "";
    // The button that opened it names the menu (aria-controls is Radix's).
    const trigger = element.id ? document.querySelector(`[aria-controls="${CSS.escape(element.id)}"]`) : null;
    return menuSheetTitle({ sheetTitle, label, trigger: trigger ? (trigger.getAttribute("aria-label") ?? triggerText(trigger)) : null }, t("Menü", "Menu"));
  }, [element, sheetTitle, label, t]);
  const close = useCallback(() => dismissMenu(element), [element]);
  useSheetDrag(element, true, { onDismiss: close, media: SHEET_MEDIA });
  return <SheetHeader title={title} onClose={close} />;
}
