"use client";
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { CaretRight, DotsThreeOutline } from "@phosphor-icons/react";
import { loadView } from "./load-view";
import { safeInsets } from "./safe-area";
import { useMedia } from "./use-media";
import { SHEET_MEDIA } from "@/lib/sheet-media";
import { phoneChunk } from "@/lib/phone-chunk";
import { useBackLayer } from "./use-back-layer";
import { onWindowResize } from "./window-resize";
import { markFocus, returnFocus } from "./dialog-focus";
import { menuItems } from "./menu-keys";
import { nextMenuIndex } from "@/lib/menu-keys";
import { useKeyboardHints } from "@/lib/keyboard-hints";

// The phone's sheet loads when a menu first opens there: the Modal
// (components/ui.tsx) stays out of the pages that only import this file
// for its floating menu (the PDF viewer of the shared shell, #1354).
const loadSheet = phoneChunk(() => import("./context-menu-sheet"), SHEET_MEDIA);
const ContextMenuSheet = lazy(() => loadView(() => loadSheet().then((m) => ({ default: m.ContextMenuSheet })), { viewer: true }));

// `checked`: one of a choice (a colour), as a radio item. `hint`: a quieter
// text at the right (where a postpone option moves a task, #1031); `shortcut`:
// its key there ("E", "Mod+D"), where there is a keyboard.
// `checkbox`: `checked` switches something on or off (a menuitemcheckbox);
// `keepOpen`: choosing it leaves the menu open (several boxes in a row).
// `items` instead of `run`: a second level ("Mehr"), beside its entry at the
// pointer and a level of its own in the phone's sheet. One level deep.
export type ContextMenuAction = { icon: ReactNode; label: string; run: () => void; danger?: boolean; disabled?: boolean; checked?: boolean; checkbox?: boolean; keepOpen?: boolean; hint?: string; shortcut?: string; items?: undefined };
export type ContextMenuLevel = { icon: ReactNode; label: string; items: ContextMenuItem[]; disabled?: boolean };
export type ContextMenuItem = ContextMenuAction | ContextMenuLevel | "separator";

// The rarer entries under "Mehr", as in the page's menu; a single one stands
// for itself.
export const moreItems = (t: (de: string, en: string) => string, items: ContextMenuItem[]): ContextMenuItem[] =>
  items.length > 1 ? [{ icon: <DotsThreeOutline />, label: t("Mehr", "More"), items }] : items;

export function MenuShortcut({ combo }: { combo: string }) {
  const keys = useKeyboardHints().keys(combo);
  return keys ? <kbd className="block-menu-shortcut" aria-hidden>{keys}</kbd> : null;
}

// `onlyOpener`: the focus goes back only to what opened the menu. When the
// chosen entry took that away, the caller finds the place itself; an older
// one would look to it as if someone had gone there.
// `above`: the top of the button that opened it below itself (`y`). Without
// room there the menu stands above the button instead of over it.
// `button`: that button, where pressing it again closes the menu: the press
// is not one beside the menu, which would close it before the click opens it
// again.
type ContextMenuProps = { x: number; y: number; above?: number; button?: HTMLElement; label: string; items: ContextMenuItem[]; onClose: () => void; onlyOpener?: boolean };

// A small menu at the pointer (right-click, a long press): on phones the
// one sheet of dialogs and menus (#1354) – the same items as rows, the
// menu's label as the sheet's title.
export function ContextMenu(props: ContextMenuProps) {
  const sheet = useMedia(SHEET_MEDIA);
  if (sheet)
    return (
      <Suspense fallback={null}>
        <ContextMenuSheet title={props.label} items={props.items} onClose={props.onClose} onlyOpener={props.onlyOpener} />
      </Suspense>
    );
  return <FloatingContextMenu {...props} />;
}

// At the pointer: arrow keys, Home and End move; Escape, Tab, scrolling or a
// click elsewhere close it. The focus goes back to where it was, unless the
// chosen entry or the caller moved it. A second level opens on pointing at
// its entry, a click, Right or Enter; Left and Escape close it alone, also
// while the pointer opened it and the focus is still on its entry.
function FloatingContextMenu({ x, y, above, button, label, items, onClose, onlyOpener }: ContextMenuProps) {
  const root = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const back = useRef(onClose);
  const [level, setLevel] = useState<{ index: number; entry: HTMLElement; focus: boolean } | null>(null);
  const keyHints = useKeyboardHints();
  const hover = useRef(0);
  useEffect(() => {
    const shut = () => close.current();
    // Scrolling closes the menu – not the layout settling right after opening.
    const opened = Date.now();
    const scrolled = (e: Event) => Date.now() - opened > 300 && !root.current?.contains(e.target as Node) && shut();
    const away = (e: Event) => !root.current?.contains(e.target as Node) && !button?.contains(e.target as Node) && shut();
    // With the focus elsewhere. Not the Escape the menu took itself (React
    // listens on the document as well, so stopping it there is not enough).
    const key = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && back.current();
    document.addEventListener("mousedown", away, true);
    document.addEventListener("keydown", key);
    window.addEventListener("scroll", scrolled, true);
    const unwatch = onWindowResize({ close: shut });
    const el = menu.current;
    // Opened with nothing focused (a right click on something that takes no
    // focus): nowhere to go back to.
    const opener = document.activeElement === document.body ? [] : markFocus(el);
    if (el) menuItems(el)[0]?.focus();
    return () => {
      window.clearTimeout(hover.current);
      returnFocus(onlyOpener ? opener.slice(-1) : opener, el);
      document.removeEventListener("mousedown", away, true);
      document.removeEventListener("keydown", key);
      window.removeEventListener("scroll", scrolled, true);
      unwatch();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- set up once while the menu stands: again would move the focus back
  }, []);
  useBackLayer(true, onClose);
  const closeLevel = () => {
    level?.entry.focus({ preventScroll: true });
    setLevel(null);
  };
  back.current = level ? closeLevel : onClose;
  useBackLayer(level !== null, closeLevel);
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    // Closed before the browser moves on: Tab goes on from where the menu
    // was opened.
    if (e.key === "Tab") return onClose();
    // The keys lead now, not where the pointer happens to rest.
    window.clearTimeout(hover.current);
    const inLevel = e.currentTarget !== menu.current;
    // Here and not only on the document: a dialog around the menu marks its
    // Escape as taken (keepDialogForLayer).
    if (e.key === "Escape" || (inLevel && e.key === "ArrowLeft")) {
      e.preventDefault();
      e.stopPropagation();
      return back.current();
    }
    const items = menuItems(e.currentTarget);
    const next = nextMenuIndex(e.key, items.indexOf(document.activeElement as HTMLElement), items.length);
    if (next === null) return;
    e.preventDefault();
    if (!inLevel) setLevel(null);
    items[next].focus();
  };
  // Stays inside the window and out of its safe areas (notch, home indicator).
  const height = items.length * 36;
  const safe = safeInsets();
  const left = Math.max(8 + safe.left, Math.min(x, (typeof window === "undefined" ? 1200 : window.innerWidth) - 240 - safe.right));
  const top = Math.max(8 + safe.top, Math.min(y, (typeof window === "undefined" ? 800 : window.innerHeight) - height - 16 - safe.bottom));
  const at = above !== undefined && top < y && above - height > 8 + safe.top ? { left, bottom: window.innerHeight - above } : { left, top };
  // Rows taller than reckoned (44 px for a finger): up, until the last one,
  // which deletes, is inside the window. One that stands above its button and
  // would reach out at the top goes below it, as far as there is room.
  useLayoutEffect(() => {
    const el = menu.current!,
      insets = safeInsets(),
      first = 8 + insets.top,
      last = window.innerHeight - 8 - insets.bottom - el.offsetHeight;
    const over = !!el.style.bottom && el.style.bottom !== "auto" && el.offsetTop < first;
    if (!over && !(el.style.top && el.offsetTop > last)) return;
    el.style.bottom = "auto";
    el.style.top = `${Math.max(first, over ? Math.min(y, last) : last)}px`;
  });
  const rows = (list: ContextMenuItem[], first: boolean) =>
    list.map((item, index) =>
      item === "separator" ? (
        <div key={index} className="dropdown-separator" />
      ) : item.items ? (
        <button
          key={index}
          type="button"
          role="menuitem"
          aria-haspopup="menu"
          aria-expanded={level?.index === index}
          data-state={level?.index === index ? "open" : "closed"}
          disabled={item.disabled}
          className="dropdown-item page-menu-sub-trigger"
          // By Enter or Space (no pointer: detail 0) the focus goes along.
          onClick={(e) => setLevel({ index, entry: e.currentTarget, focus: e.detail === 0 })}
          onKeyDown={(e) => {
            if (e.key !== "ArrowRight") return;
            e.preventDefault();
            setLevel({ index, entry: e.currentTarget, focus: true });
          }}
          onPointerEnter={(e) => pointAt(e.pointerType, { index, entry: e.currentTarget, focus: false })}
        >
          {item.icon}
          <span>{item.label}</span>
          <CaretRight className="page-menu-sub-caret" aria-hidden="true" />
        </button>
      ) : (
        <button
          key={index}
          type="button"
          role={item.checked === undefined ? "menuitem" : item.checkbox ? "menuitemcheckbox" : "menuitemradio"}
          aria-checked={item.checked}
          aria-keyshortcuts={item.shortcut && keyHints.aria(item.shortcut)}
          disabled={item.disabled}
          className={`dropdown-item${item.danger ? " danger" : ""}`}
          onPointerEnter={first ? (e) => pointAt(e.pointerType, null) : undefined}
          onClick={() => {
            if (!item.keepOpen) onClose();
            item.run();
          }}
        >
          {item.icon}
          <span>{item.label}</span>
          {item.hint && <span className="dropdown-item-hint">{item.hint}</span>}
          {item.shortcut && <MenuShortcut combo={item.shortcut} />}
        </button>
      ),
    );
  // A moment later, so that passing over an entry changes nothing.
  const pointAt = (pointer: string, to: typeof level) => {
    if (pointer === "touch") return;
    window.clearTimeout(hover.current);
    hover.current = window.setTimeout(() => {
      // Not away with the focus in it: that stays in the menu.
      const active = document.activeElement;
      if (!to && root.current?.contains(active) && !menu.current?.contains(active)) menu.current?.querySelector<HTMLElement>("[aria-expanded='true']")?.focus({ preventScroll: true });
      setLevel((now) => (now && to && now.index === to.index ? now : to));
    }, 140);
  };
  const open = level ? items[level.index] : undefined;
  return (
    <div ref={root} style={{ display: "contents" }}>
      <div ref={menu} className="dropdown record-menu" role="menu" aria-label={label} data-layer="" style={{ position: "fixed", ...at }} onKeyDown={onKeyDown}>
        {rows(items, true)}
      </div>
      {level && open && open !== "separator" && open.items && (
        <SecondLevel key={level.index} entry={level.entry} focus={level.focus} label={open.label} onKeyDown={onKeyDown} onPointerEnter={() => window.clearTimeout(hover.current)}>
          {rows(open.items, false)}
        </SecondLevel>
      )}
    </div>
  );
}

// Right of its entry, left of it without room there.
function SecondLevel({ entry, focus, label, onKeyDown, onPointerEnter, children }: { entry: HTMLElement; focus: boolean; label: string; onKeyDown: (e: ReactKeyboardEvent<HTMLDivElement>) => void; onPointerEnter: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!,
      box = entry.getBoundingClientRect(),
      safe = safeInsets();
    const right = box.right + 6,
      width = el.offsetWidth;
    const left = right + width <= window.innerWidth - 8 - safe.right ? right : box.left - width - 6;
    el.style.left = `${Math.max(8 + safe.left, left)}px`;
    el.style.top = `${Math.max(8 + safe.top, Math.min(box.top - 6, window.innerHeight - el.offsetHeight - 8 - safe.bottom))}px`;
  }, [entry]);
  useEffect(() => {
    if (focus && ref.current) menuItems(ref.current)[0]?.focus({ preventScroll: true });
  }, [focus]);
  return (
    <div ref={ref} className="dropdown record-menu" role="menu" aria-label={label} data-layer="" style={{ position: "fixed" }} onKeyDown={onKeyDown} onPointerEnter={onPointerEnter}>
      {children}
    </div>
  );
}
