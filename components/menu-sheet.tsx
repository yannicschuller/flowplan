"use client";
// Menus as the one sheet on phones (#1354, mobile track): every dropdown
// and context menu (Radix DropdownMenu) renders through MenuContent (its
// submenus through MenuSubContent, which stay popovers). On wider screens
// they are Radix's Content as before; up to 600 px (SHEET_MEDIA, the dialogs' sheet, components/ui.tsx) the same
// menu rises from the bottom edge as a sheet with the grab handle and the
// SheetHeader (title, close) of the building blocks, is swiped down to
// close (components/sheet-drag.ts) and keeps clear of the home indicator
// and the keyboard (app/mobile-ux.css, .menu-sheet). Its items and arrow
// keys stay Radix's. The sheet is a dialog with the menu in it: a title and
// a close button are no entries of a menu (screen readers count those).
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { createContext, forwardRef, lazy, Suspense, useCallback, useContext, useEffect, useRef, useState, type ComponentPropsWithoutRef, type ReactNode, type RefObject } from "react";
import { loadView } from "./load-view";
import { useMedia } from "./use-media";
import { SHEET_MEDIA } from "@/lib/sheet-media";
import { phoneChunk } from "@/lib/phone-chunk";
import { wholeMenu } from "@/lib/menu-sheet";

// The sheet's parts (title, grab handle, swiping, the lifted finger) load
// once the screen is a phone's: desktop pages keep them out of their
// bundles (the document budget, scripts/quality).
const loadChrome = phoneChunk(() => import("./menu-sheet-chrome"), SHEET_MEDIA);
const MenuSheetChrome = lazy(() => loadView(() => loadChrome().then((m) => ({ default: m.MenuSheetChrome })), { quiet: true }));

// A menu opens as its button is pressed, and Radix takes any release over an
// entry as choosing it (press, drag, release). When what the button sits in
// moves in that moment – a dialog that grows while its content loads – the
// menu comes to lie under the resting pointer, and the release of a plain
// click ran whatever entry was there ("Drucken / PDF" in a record's "⋯"). The
// same with a phone's sheet, which rises under the mouse of a right click.
// Such a release counts only after the pointer was moved to the entry, and a
// finger's click after it (the browser looks for its target anew) never.
let press: { x: number; y: number; inMenu: boolean } | null = null;
if (typeof window !== "undefined")
  window.addEventListener("pointerdown", (e) => (press = { x: e.clientX, y: e.clientY, inMenu: e.target instanceof Element && !!e.target.closest("[data-radix-menu-content]") }), true);
const openingPress = (e: MouseEvent) => !!press && !press.inMenu && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 8;

/** The class a menu presented as a sheet carries (app/mobile-ux.css). */
export const MENU_SHEET = "menu-sheet";

type Extra = {
  // The sheet's title on phones; by default the menu's aria-label or the
  // name of the button that opened it.
  sheetTitle?: string;
  // What stands above the entries and is none, e.g. a search field: with it
  // the popup is a dialog with the menu in it on wider screens too.
  head?: ReactNode;
};

type ContentProps = ComponentPropsWithoutRef<typeof Dropdown.Content> & Extra;

/** Radix's DropdownMenu.Content; a bottom sheet on phones. */
export const MenuContent = forwardRef<HTMLDivElement, ContentProps>(function MenuContent({ sheetTitle, head, className, children, ...props }, ref) {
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
  // Fetched as soon as the screen is a phone's, before a menu opens.
  useEffect(() => {
    if (phone) loadChrome().catch(() => {});
  }, [phone]);
  // The menu inside the sheet has the sheet's name (Radix: its button's).
  const nameItems = useCallback((node: HTMLDivElement | null) => {
    const name = node?.parentElement?.getAttribute("aria-labelledby");
    if (name) node!.setAttribute("aria-labelledby", name);
  }, []);
  return (
    <Dropdown.Content
      {...props}
      {...(phone ? { role: "dialog", "aria-orientation": undefined, side: "bottom" as const, align: "center" as const, avoidCollisions: false, sideOffset: 0 } : head ? { role: "dialog", "aria-orientation": undefined } : {})}
      ref={setRef}
      onPointerUpCapture={(e) => {
        props.onPointerUpCapture?.(e);
        if (openingPress(e.nativeEvent)) e.stopPropagation();
      }}
      onClickCapture={(e) => {
        props.onClickCapture?.(e);
        // detail 0: from the keyboard, or Radix's own after a release.
        if (!e.detail || !openingPress(e.nativeEvent)) return;
        e.preventDefault();
        e.stopPropagation();
      }}
      className={phone ? `${className ?? ""} ${MENU_SHEET}`.trim() : className}
    >
      {phone && (
        <Suspense fallback={null}>
          <MenuSheetChrome element={element} label={props["aria-label"]} sheetTitle={sheetTitle} />
        </Suspense>
      )}
      {head}
      {phone || head ? (
        <div ref={nameItems} role="menu" aria-orientation="vertical" aria-label={props["aria-label"]} className="menu-sheet-items">
          {children}
        </div>
      ) : (
        children
      )}
    </Dropdown.Content>
  );
});

// Pointing at a submenu's entry opens it a moment later (a timer of Radix's),
// and a click at once; but the timer runs on, and one Escape within that moment
// closed the submenu only for it to open again by itself. So what opens it has
// to come after it was last closed: pointing at its entry, a click or a key.
const AskedFor = createContext<RefObject<boolean> | null>(null);

/** Radix's DropdownMenu.Sub, with a MenuSubTrigger and a MenuSubContent. */
export function MenuSub({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const asked = useRef(false);
  return (
    <AskedFor.Provider value={asked}>
      <Dropdown.Sub
        open={open}
        onOpenChange={(next) => {
          if (next && !asked.current) return;
          asked.current = false;
          setOpen(next);
        }}
      >
        {children}
      </Dropdown.Sub>
    </AskedFor.Provider>
  );
}

/** Radix's DropdownMenu.SubTrigger: the entry that opens a MenuSub. */
export function MenuSubTrigger({ onPointerMove, onClick, onKeyDown, ...props }: ComponentPropsWithoutRef<typeof Dropdown.SubTrigger>) {
  const asked = useContext(AskedFor);
  const ask = () => {
    if (asked) asked.current = true;
  };
  return (
    <Dropdown.SubTrigger
      {...props}
      onPointerMove={(event) => {
        ask();
        onPointerMove?.(event);
      }}
      onClick={(event) => {
        ask();
        onClick?.(event);
      }}
      onKeyDown={(event) => {
        // Escape has closed it by now, with the focus still on the entry.
        if (event.key !== "Escape") ask();
        onKeyDown?.(event);
      }}
    />
  );
}

type SubContentProps = ComponentPropsWithoutRef<typeof Dropdown.SubContent> & Extra;

/** Radix's DropdownMenu.SubContent. A submenu stays Radix's popover beside
 *  its entry on phones too, over the menu's sheet: a second sheet on top
 *  broke Radix's pointer grace between the entry and its submenu.
 *  Escape closes it alone and goes back to its entry, as in our own menus;
 *  Radix would close the whole menu. */
export function MenuSubContent({ sheetTitle: _title, head: _head, onEscapeKeyDown, ...props }: SubContentProps) {
  void _title;
  void _head;
  const level = useRef<HTMLDivElement>(null);
  return (
    <Dropdown.SubContent
      {...props}
      ref={level}
      onEscapeKeyDown={(event) => {
        onEscapeKeyDown?.(event);
        if (event.defaultPrevented || wholeMenu.has(event)) return;
        event.preventDefault();
        // What Left does, Radix's own way of closing one level.
        level.current?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", code: "ArrowLeft", bubbles: true, cancelable: true }));
      }}
    />
  );
}
