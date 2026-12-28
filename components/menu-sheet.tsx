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
import { forwardRef, lazy, Suspense, useCallback, useEffect, useRef, useState, type ComponentPropsWithoutRef, type PointerEvent } from "react";
import { useMedia } from "./use-media";
import { SHEET_MEDIA } from "@/lib/sheet-media";
import { phoneChunk } from "@/lib/phone-chunk";

// The sheet's parts (title, grab handle, swiping, the lifted finger) load
// once the screen is a phone's: desktop pages keep them out of their
// bundles (the document budget, scripts/quality).
const loadChrome = phoneChunk(() => import("./menu-sheet-chrome"), SHEET_MEDIA, { MenuSheetChrome: (() => null) as never });
const MenuSheetChrome = lazy(() => loadChrome().then((m) => ({ default: m.MenuSheetChrome })));

// A menu opens as its button is pressed, and Radix takes any release over an
// entry as choosing it (press, drag, release). When what the button sits in
// moves in that moment – a dialog that grows while its content loads – the
// menu comes to lie under the resting pointer, and the release of a plain
// click ran whatever entry was there ("Drucken / PDF" in a record's "⋯").
// Such a release counts only after the pointer was moved to the entry.
let press: { x: number; y: number; inMenu: boolean } | null = null;
if (typeof window !== "undefined")
  window.addEventListener("pointerdown", (e) => (press = { x: e.clientX, y: e.clientY, inMenu: e.target instanceof Element && !!e.target.closest("[role=menu]") }), true);
const openingPress = (e: PointerEvent) => !!press && !press.inMenu && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 8;

/** The class a menu presented as a sheet carries (app/mobile-ux.css). */
export const MENU_SHEET = "menu-sheet";

type Extra = {
  // The sheet's title on phones; by default the menu's aria-label or the
  // name of the button that opened it.
  sheetTitle?: string;
};

type ContentProps = ComponentPropsWithoutRef<typeof Dropdown.Content> & Extra;

/** Radix's DropdownMenu.Content; a bottom sheet on phones. */
export const MenuContent = forwardRef<HTMLDivElement, ContentProps>(function MenuContent({ sheetTitle, className, children, ...props }, ref) {
  const phone = useMedia(SHEET_MEDIA);
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  // The sheet rises under the mouse that opened it, still pressed (a right
  // click in a narrow window). Radix takes the button let go over an entry
  // for its choice: here only after a press inside or a move to the entry.
  const chosen = useRef<{ x: number; y: number } | boolean>(false);
  const setRef = useCallback(
    (node: HTMLDivElement | null) => {
      setElement(node);
      chosen.current = false;
      if (typeof ref === "function") ref(node);
      else if (ref) ref.current = node;
    },
    [ref],
  );
  // Fetched as soon as the screen is a phone's, before a menu opens.
  useEffect(() => {
    if (phone) void loadChrome();
  }, [phone]);
  const release = {
    onPointerDownCapture: () => (chosen.current = true),
    onPointerMoveCapture: (e: PointerEvent) => {
      const from = chosen.current;
      if (!from) chosen.current = { x: e.clientX, y: e.clientY };
      else if (from !== true && Math.hypot(e.clientX - from.x, e.clientY - from.y) > 8) chosen.current = true;
    },
    onPointerUpCapture: (e: PointerEvent) => {
      if (chosen.current !== true) e.stopPropagation();
      chosen.current = true;
    },
  };
  return (
    <Dropdown.Content
      {...props}
      {...(phone ? { side: "bottom" as const, align: "center" as const, avoidCollisions: false, sideOffset: 0, ...release } : {})}
      ref={setRef}
      onPointerUpCapture={(e) => {
        props.onPointerUpCapture?.(e);
        if (openingPress(e.nativeEvent)) e.stopPropagation();
      }}
      className={phone ? `${className ?? ""} ${MENU_SHEET}`.trim() : className}
    >
      {phone && (
        <Suspense fallback={null}>
          <MenuSheetChrome element={element} label={props["aria-label"]} sheetTitle={sheetTitle} />
        </Suspense>
      )}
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
