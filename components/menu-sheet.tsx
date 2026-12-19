"use client";
// Menus as the one sheet on phones (#1354, mobile track): every dropdown
// and context menu (Radix DropdownMenu) renders through MenuContent (its
// submenus through MenuSubContent, which stay popovers). On wider screens
// they are Radix's Content as before; up to 600 px (SHEET_MEDIA, the dialogs' sheet, components/ui.tsx) the same
// menu rises from the bottom edge as a sheet with the grab handle and the
// SheetHeader (title, close) of the building blocks, is swiped down to
// close (components/sheet-drag.ts) and keeps clear of the home indicator
// and the keyboard (app/mobile-ux.css, .menu-sheet). Its items, roles and
// arrow keys stay Radix's.
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { forwardRef, useCallback, useEffect, useLayoutEffect, useState, type ComponentPropsWithoutRef, type ForwardedRef } from "react";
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
  // A menu opened by a long press appears under the finger that is still
  // down (the page tree, a card, a row): when it lifts, the browser's
  // mouse events of that touch (mousedown, click, contextmenu) land on the
  // sheet – its scrim or an item – instead of the row, whose own handlers
  // used to swallow them: the focus left the menu and it closed, or the
  // item under the finger was chosen. They are swallowed here until a new
  // finger or pointer comes down; a real tap still works.
  useEffect(() => {
    if (!phone || !element) return;
    const scrim = element.parentElement;
    if (!scrim) return;
    let fresh = false;
    const down = () => {
      fresh = true;
    };
    const swallow = (event: Event) => {
      // detail 0: a click by keyboard (Enter on the close button), no lift.
      if (fresh || !event.isTrusted || (event as MouseEvent).detail === 0) return;
      if (!(event.target instanceof Node) || !scrim.contains(event.target)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const kinds = ["mousedown", "mouseup", "click", "contextmenu"] as const;
    window.addEventListener("pointerdown", down, true);
    for (const kind of kinds) window.addEventListener(kind, swallow, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      for (const kind of kinds) window.removeEventListener(kind, swallow, true);
    };
  }, [phone, element]);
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

/** Radix's DropdownMenu.SubContent. A submenu stays Radix's popover beside
 *  its entry on phones too, over the menu's sheet: a second sheet on top
 *  broke Radix's pointer grace between the entry and its submenu. */
export const MenuSubContent = forwardRef<HTMLDivElement, SubContentProps>(function MenuSubContent({ sheetTitle: _title, ...props }, ref) {
  void _title;
  return <Dropdown.SubContent {...props} ref={ref} />;
});
