"use client";
// Menus as the one sheet on phones (#1354, mobile track): every dropdown
// and context menu (Radix DropdownMenu) renders through MenuContent /
// MenuSubContent. On wider screens they are Radix's Content as before; up
// to 600 px (SHEET_MEDIA, the dialogs' sheet, components/ui.tsx) the same
// menu rises from the bottom edge as a sheet with the grab handle and the
// SheetHeader (title, close) of the building blocks, is swiped down to
// close (components/sheet-drag.ts) and keeps clear of the home indicator
// and the keyboard (app/mobile-ux.css, .menu-sheet). Its items, roles and
// arrow keys stay Radix's.
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { forwardRef, useCallback, useLayoutEffect, useState, type ComponentPropsWithoutRef, type ForwardedRef } from "react";
import { useT } from "./i18n";
import { useMedia } from "./use-media";
import { useSheetDrag } from "./sheet-drag";
import { SheetHeader } from "./ui-kit/panels";
import { SHEET_MEDIA } from "@/lib/sheet-media";
import { menuSheetTitle } from "@/lib/menu-sheet";

/** The class a menu presented as a sheet carries (app/mobile-ux.css). */
export const MENU_SHEET = "menu-sheet";

// Closes the open menu the way Escape does: Radix listens on the document
// and only its topmost layer (this menu) takes it; the focus returns to the
// menu's button.
export function dismissMenu(menu: Element | null) {
  if (!menu?.isConnected) return;
  menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
}

type Extra = {
  // The sheet's title on phones; by default the menu's aria-label or the
  // name of the button that opened it.
  sheetTitle?: string;
};

function useMenuSheet(ref: ForwardedRef<HTMLDivElement>, label: string | undefined, sheetTitle: string | undefined) {
  const t = useT();
  const phone = useMedia(SHEET_MEDIA);
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const setRef = useCallback(
    (node: HTMLDivElement | null) => {
      setElement(node);
      if (typeof ref === "function") ref(node);
      else if (ref) ref.current = node;
    },
    [ref],
  );
  const [title, setTitle] = useState(sheetTitle ?? label ?? "");
  useLayoutEffect(() => {
    if (!phone || !element) return;
    // The button that opened it names the menu (aria-controls is Radix's).
    const trigger = element.id ? document.querySelector(`[aria-controls="${CSS.escape(element.id)}"]`) : null;
    setTitle(menuSheetTitle({ sheetTitle, label, trigger: trigger?.getAttribute("aria-label") ?? trigger?.textContent ?? null }, t("Menü", "Menu")));
  }, [phone, element, sheetTitle, label, t]);
  const close = useCallback(() => dismissMenu(element), [element]);
  useSheetDrag(element, phone, { onDismiss: close, media: SHEET_MEDIA });
  return { phone, setRef, title, close };
}

type ContentProps = ComponentPropsWithoutRef<typeof Dropdown.Content> & Extra;

/** Radix's DropdownMenu.Content; a bottom sheet on phones. */
export const MenuContent = forwardRef<HTMLDivElement, ContentProps>(function MenuContent({ sheetTitle, className, children, ...props }, ref) {
  const { phone, setRef, title, close } = useMenuSheet(ref, props["aria-label"], sheetTitle);
  return (
    <Dropdown.Content
      {...props}
      {...(phone ? { side: "bottom" as const, align: "center" as const, avoidCollisions: false, sideOffset: 0 } : {})}
      ref={setRef}
      className={phone ? `${className ?? ""} ${MENU_SHEET}`.trim() : className}
    >
      {phone && <SheetHeader title={title} onClose={close} />}
      {children}
    </Dropdown.Content>
  );
});

type SubContentProps = ComponentPropsWithoutRef<typeof Dropdown.SubContent> & Extra;

/** Radix's DropdownMenu.SubContent; on phones a sheet over the menu's sheet. */
export const MenuSubContent = forwardRef<HTMLDivElement, SubContentProps>(function MenuSubContent({ sheetTitle, className, children, ...props }, ref) {
  const { phone, setRef, title, close } = useMenuSheet(ref, props["aria-label"], sheetTitle);
  return (
    <Dropdown.SubContent
      {...props}
      {...(phone ? { avoidCollisions: false, sideOffset: 0, alignOffset: 0 } : {})}
      ref={setRef}
      className={phone ? `${className ?? ""} ${MENU_SHEET}`.trim() : className}
    >
      {phone && <SheetHeader title={title} onClose={close} />}
      {children}
    </Dropdown.SubContent>
  );
});
