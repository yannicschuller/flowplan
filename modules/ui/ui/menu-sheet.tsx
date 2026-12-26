"use client";
// Menus as the one sheet on phones (#1354, mobile track): every dropdown
// and context menu (Radix DropdownMenu) renders through MenuContent (its
// submenus through MenuSubContent, which stay popovers). On wider screens
// they are Radix's Content as before; up to 600 px (SHEET_MEDIA, the dialogs' sheet, modules/ui/ui/ui.tsx) the same
// menu rises from the bottom edge as a sheet with the grab handle and the
// SheetHeader (title, close) of the building blocks, is swiped down to
// close (modules/ui/ui/sheet-drag.ts) and keeps clear of the home indicator
// and the keyboard (app/mobile-ux.css, .menu-sheet). Its items, roles and
// arrow keys stay Radix's.
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { forwardRef, lazy, Suspense, useCallback, useState, type ComponentProps, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { useMedia } from "./use-media";
import { useSubscription } from "./effects";
import { swallowLiftedFinger } from "./lifted-finger";
import { SHEET_MEDIA } from "@/modules/ui/sheet-media";
import { mediaStore } from "@/modules/ui/phone-media";
import { phoneChunk } from "@/modules/ui/phone-chunk";
import { cn } from "@/modules/ui/cn";
import type { MenuSheetChrome as LoadedChrome } from "./menu-sheet-chrome";

// The sheet's parts (title, grab handle, swiping) load
// once the screen is a phone's: desktop pages keep them out of their
// bundles (the document budget, scripts/quality).
type ChromeChunk = { MenuSheetChrome: (props: ComponentProps<typeof LoadedChrome>) => ReactNode };
const loadChrome = phoneChunk<ChromeChunk>(() => import("./menu-sheet-chrome"), SHEET_MEDIA, { MenuSheetChrome: () => null });
const MenuSheetChrome = lazy(() => loadChrome().then((m) => ({ default: m.MenuSheetChrome })));
// A failed load already falls back (phoneChunk); nothing waits for it here.
const prefetchChrome = () => {
  loadChrome().catch(reportError);
};

/** The class a menu presented as a sheet carries (app/mobile-ux.css). */
export const MENU_SHEET = "menu-sheet";
// The sheet spans the screen: these replace a menu's own width utilities, which
// outrank app/mobile-ux.css (layer legacy).
const SHEET_WIDTH = "w-full min-w-0 max-w-none";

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
  const setRef = useCallback(
    (node: HTMLDivElement | null) => {
      setElement(node);
      if (ref instanceof Function) ref(node);
      else if (ref) ref.current = node;
    },
    [ref],
  );
  // Fetched as soon as the screen is a phone's, before a menu opens.
  useSubscription(() => {
    const sheet = mediaStore(SHEET_MEDIA);
    const fetchOnPhone = () => {
      if (sheet.snapshot()) prefetchChrome();
    };
    fetchOnPhone();
    return sheet.subscribe(fetchOnPhone);
  }, []);
  // The finger of the long press that opened the sheet chooses nothing.
  useSubscription(() => (phone && element ? swallowLiftedFinger(element) : () => {}), [phone, element]);
  return (
    <Dropdown.Content
      {...props}
      {...(phone ? { side: "bottom" as const, align: "center" as const, avoidCollisions: false, sideOffset: 0 } : {})}
      ref={setRef}
      className={phone ? cn(className, MENU_SHEET, SHEET_WIDTH) : className}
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
  return <Dropdown.SubContent {...props} ref={ref} />;
});
