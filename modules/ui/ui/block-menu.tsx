"use client";
// The menu of a block (modules/documents/ui/document-block-controls.tsx): a click on
// the handle opens it next to the handle; on phones it is a bottom sheet.
// Entries can open a second level ("Move below …", "Turn into …"); Escape
// or the back button returns to the first one. Other menus use it too (the
// meeting block's settings, #229): placed below their button, with a value
// beside an entry, entries that stay open (switches) and levels with a form.
//
// The block menu of a handle opens right of it ("beside", as Notion's does),
// its flyouts further right; left only where there is no room. (Before, #253,
// it opened over the page margin, "before".)
//
// The block menu itself (#238) has a search field over all its entries
// (typing filters, ↵ runs the first hit) and, with a mouse, opens its
// levels as flyouts beside the entry instead of in place; on phones the
// levels stay in place. Entries can show their keyboard shortcut.
//
// The menu and its flyouts move with the document while it scrolls (#1187,
// modules/ui/scroll-follow.ts): the browser moves them with their block in the
// same frame.
import { nodeOf } from "@/modules/ui/dom-target";
import { useSubscription, useLayoutSync } from "./effects";
import { Fragment, useEffectEvent, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { CaretLeft, CaretRight, Check, MagnifyingGlass } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal } from "@/modules/ui/ui/ui";
import { safeInsets } from "@/modules/ui/ui/safe-area";
import { useKeyboardHints } from "@/modules/ui/keyboard-hints";
import { usePhone } from "@/modules/ui/ui/use-phone";
import { followScroll, scrollSnapshot, stopFollowing, type ScrollSnapshot } from "@/modules/ui/scroll-follow";

// Where the menu and its flyouts are: written by script as --float-x and
// --float-y (none yet: off screen).
const FLOAT = { position: "fixed", left: "var(--float-x, -9999px)", top: "var(--float-y, 0px)" } as const;

export type BlockMenuItem =
  | {
      icon: ReactNode;
      label: string;
      // Runs the action and closes the menu – or opens another level.
      run?: () => void;
      view?: string;
      danger?: boolean;
      disabled?: boolean;
      checked?: boolean;
      // Indents entries of a level (headings below their parent heading).
      indent?: number;
      // Shown at the end of the row, before the arrow of a level ("Deutsch ›").
      value?: string;
      // A switch: runs without closing the menu.
      stay?: boolean;
      // The keyboard shortcut of the same action ("Mod+D"), shown right-aligned.
      shortcut?: string;
      // Further words the search finds the entry by (e.g. its English name).
      keywords?: string;
      // The name for screen readers when the label alone is ambiguous
      // ("Rot" under "Hintergrund").
      ariaLabel?: string;
    }
  | "separator"
  // A small heading inside a level ("Textfarbe", "Hintergrund").
  | { heading: string };
export type BlockMenuView = { title: string; items: BlockMenuItem[]; note?: string; content?: ReactNode };
// Why the menu closes: the focus goes back to its button after Escape and
// after an entry, not after a click elsewhere.
export type BlockMenuClose = "escape" | "select" | "away";
type Entry = Exclude<BlockMenuItem, "separator" | { heading: string }>;
// Where the menu goes: its corner, and whether it opens to the left of its handle.
type MenuSpot = { left: number; top: number; leftward?: boolean };
const isEntry = (item: BlockMenuItem): item is Entry => item !== "separator" && !("heading" in item);

// Search: case and accents do not matter.
const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

const FOCUSABLE = "[role^=menuitem]:not(:disabled)";

export function BlockMenu({
  anchor,
  views,
  initial = "main",
  owner,
  onClose,
  placement = "beside",
  label,
  className = "",
  searchable = false,
  flyouts = false,
  heading,
  footer,
}: {
  // The handle (or button) the menu belongs to, in window coordinates.
  anchor: DOMRect;
  views: Record<string, BlockMenuView>;
  initial?: string;
  // A press on it (the handle) is no click elsewhere: it toggles the menu.
  owner?: HTMLElement | null;
  onClose: (reason?: BlockMenuClose) => void;
  // "below": under the button, its right edges aligned (above it when there
  // is no room below), following it when the page scrolls. "beside": right
  // of the anchor (left without room); "before": left of it (right without
  // room), its flyouts opening further left.
  placement?: "beside" | "before" | "below";
  // The menu's name on every level, when it differs from the titles.
  label?: string;
  className?: string;
  // A search field over the entries of every level (#238).
  searchable?: boolean;
  // Levels as flyouts beside their entry (not on phones).
  flyouts?: boolean;
  // A small heading over the entries of the first level (the kind of
  // block, #253); not on phones, where the sheet has its title.
  heading?: string;
  // A line under the entries of the first level (words and characters of the
  // block); not on phones.
  footer?: string;
}) {
  const t = useT();
  const phone = usePhone();
  const hints = useKeyboardHints();
  const [view, setView] = useState(initial);
  const [query, setQuery] = useState("");
  // The open flyouts, outermost first: the level and the entry it belongs to.
  const [open, setOpen] = useState<{ view: string; entry: DOMRect }[]>([]);
  const root = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const hoverTimer = useRef(0);
  const [place, setPlace] = useState<{ view: string; left: number; top: number; leftward?: boolean } | null>(null);
  const closeFromListener = useEffectEvent(onClose);
  const side = flyouts && !phone;
  const current = views[view] || views[initial];
  const back = view !== initial ? () => setView(initial) : null;

  // Desktop: beside the handle (or below the button), inside the window;
  // from there it moves with the document while it scrolls, in the same
  // frame (#1187, modules/ui/scroll-follow.ts). `anchor` is where the handle was
  // when the menu opened: it follows from the scroll offsets of then.
  const anchorScroll = useRef<{ anchor: DOMRect; scroll: ScrollSnapshot } | null>(null);
  useLayoutSync(() => {
    const el = menu.current;
    if (!phone && el) return () => stopFollowing(el);
  }, [phone]);
  useLayoutSync(() => {
    if (phone) return;
    const from = owner?.isConnected ? owner : root.current;
    if (anchorScroll.current?.anchor !== anchor) anchorScroll.current = { anchor, scroll: scrollSnapshot(from) };
    const position = () => {
      const el = menu.current;
      if (!el) return;
      const safe = safeInsets();
      const width = el.offsetWidth,
        height = el.offsetHeight;
      let at: MenuSpot;
      if (placement === "below") {
        const box = owner?.isConnected ? owner.getBoundingClientRect() : anchor;
        const left = Math.max(8 + safe.left, Math.min(box.right - width, window.innerWidth - width - 8 - safe.right));
        let top = box.bottom + 4;
        if (top + height > window.innerHeight - 8 - safe.bottom && box.top - height - 4 >= 8 + safe.top) top = box.top - height - 4;
        at = { left, top: Math.max(8 + safe.top, top) };
      } else {
        const right = anchor.right + 6,
          before = anchor.left - width - 6;
        const fitsRight = right + width <= window.innerWidth - 8 - safe.right,
          fitsLeft = before >= 8 + safe.left;
        const leftward = placement === "before" ? fitsLeft || !fitsRight : !fitsRight;
        const left = Math.max(8 + safe.left, leftward ? before : right);
        const top = Math.max(8 + safe.top, Math.min(anchor.top - 4, window.innerHeight - height - 8 - safe.bottom));
        at = { left, top, leftward };
      }
      el.style.setProperty("--float-x", `${at.left}px`);
      el.style.setProperty("--float-y", `${at.top}px`);
      // Below its button: measured now; beside the handle: from `anchor`.
      const scroll = placement === "below" && owner?.isConnected ? scrollSnapshot(owner) : anchorScroll.current?.scroll;
      followScroll(el, scroll);
      setPlace((last) => (last && last.view === view && last.left === at.left && last.top === at.top && last.leftward === at.leftward ? last : { view, ...at }));
    };
    position();
    // Below a button it changes sides as the page scrolls.
    if (placement !== "below") return;
    window.addEventListener("scroll", position, true);
    return () => window.removeEventListener("scroll", position, true);
  }, [phone, anchor, view, placement, owner]);

  const placedView = place?.view;
  // A new level takes the focus on its first entry.
  // (The sheet's portal is there one frame later.)
  useSubscription(() => {
    if (!phone && placedView !== view) return () => {};
    const frame = requestAnimationFrame(() => {
      const rootEl = phone ? document.querySelector(".block-menu-sheet") : menu.current;
      rootEl?.querySelector<HTMLElement>(FOCUSABLE)?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [view, phone, placedView]);

  useSubscription(() => {
    if (phone) return () => {};
    const away = (e: Event) =>
      !root.current?.contains(nodeOf(e.target)) && !owner?.contains(nodeOf(e.target)) && closeFromListener("away");
    const resize = () => closeFromListener("away");
    document.addEventListener("pointerdown", away, true);
    window.addEventListener("resize", resize);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      window.removeEventListener("resize", resize);
    };
  }, [phone, owner]);

  // The search: every entry that does something, on every level, with
  // the level's title as its context ("Umwandeln in … › Toggle").
  const found: { item: Entry; context: string }[] = [];
  if (searchable && query.trim()) {
    const words = fold(query.trim()).split(/\s+/);
    const seen = new Set<string>();
    const visit = (key: string, context: string) => {
      if (seen.has(key) || !views[key]) return;
      seen.add(key);
      for (const item of views[key].items) {
        if (!isEntry(item)) continue;
        if (item.view) {
          visit(item.view, (views[item.view]?.title || item.label).replace(/\s*…$/, ""));
          continue;
        }
        const haystack = fold(`${item.label} ${item.keywords || ""} ${context}`);
        if (words.every((word) => haystack.includes(word))) found.push({ item, context });
      }
    };
    visit(initial, "");
  }
  const searching = searchable && !!query.trim();

  function openFlyout(level: number, item: Entry, button: HTMLElement, focus: boolean) {
    if (!item.view) return;
    const entry = button.getBoundingClientRect();
    setOpen((stack) => [...stack.slice(0, level), { view: item.view!, entry }]);
    if (focus)
      requestAnimationFrame(() =>
        root.current?.querySelector<HTMLElement>(`[data-flyout-level="${level + 1}"] ${FOCUSABLE}`)?.focus({ preventScroll: true }),
      );
  }
  function choose(item: Entry, level: number, button: HTMLElement) {
    if (item.view) {
      if (side) openFlyout(level, item, button, false);
      else setView(item.view);
    } else if (item.stay) item.run?.();
    else {
      item.run?.();
      onClose("select");
    }
  }
  // Typing on an entry goes to the search field.
  function typeahead(e: ReactKeyboardEvent) {
    if (!searchable || phone || e.key.length !== 1 || e.metaKey || e.ctrlKey || e.altKey || !search.current) return false;
    search.current.focus();
    return false;
  }

  const shortcut = (item: Entry) => {
    const keys = item.shortcut ? hints.keys(item.shortcut) : "";
    return keys ? (
      <kbd className="block-menu-shortcut flex-none ms-auto p-[0] [border:0] [background:none] text-muted-foreground whitespace-nowrap" aria-hidden>
        {keys}
      </kbd>
    ) : null;
  };
  const row = (item: Entry, key: string, level: number, context?: string) => (
    <button
      key={key}
      type="button"
      role={item.checked === undefined ? "menuitem" : item.stay ? "menuitemcheckbox" : "menuitemradio"}
      aria-checked={item.checked}
      aria-label={item.ariaLabel}
      aria-haspopup={item.view ? "menu" : undefined}
      aria-expanded={item.view && side ? open[level]?.view === item.view : undefined}
      aria-keyshortcuts={item.shortcut ? item.shortcut.replace(/Mod/g, hints.mac ? "Meta" : "Control") : undefined}
      disabled={item.disabled}
      className={`dropdown-item block-menu-item${item.danger ? " danger" : ""}${item.view && side && open[level]?.view === item.view ? " open" : ""}`}
      style={item.indent ? { paddingInlineStart: 10 + item.indent * 14 } : undefined}
      onClick={(e) => choose(item, level, e.currentTarget)}
      onPointerEnter={(e) => {
        if (!side || e.pointerType === "touch") return;
        window.clearTimeout(hoverTimer.current);
        const button = e.currentTarget;
        // Pointing at another entry closes this level's flyout; at an entry
        // with a level opens it (a moment later, so passing over it does not).
        hoverTimer.current = window.setTimeout(() => {
          if (!button.isConnected) return;
          if (item.view && !item.disabled) openFlyout(level, item, button, false);
          else setOpen((stack) => stack.slice(0, level));
        }, 140);
      }}
      onKeyDown={(e) => {
        if ((e.key === "ArrowRight" || (side && (e.key === "Enter" || e.key === " "))) && item.view) {
          e.preventDefault();
          if (side) openFlyout(level, item, e.currentTarget, true);
          else setView(item.view);
        }
      }}
    >
      {item.icon}
      <span>
        {context && item.ariaLabel ? item.ariaLabel : item.label}
        {context && <small className="block-menu-context [font-size:var(--text-fixed-xs-plus)] text-muted-foreground"> · {context}</small>}
      </span>
      {item.value && <span className="block-menu-value">{item.value}</span>}
      {shortcut(item)}
      {item.checked && <Check size={14} className="block-menu-check" aria-hidden />}
      {item.view && <CaretRight size={13} className="block-menu-more" aria-hidden />}
    </button>
  );
  const items = (list: BlockMenuItem[], key: string, level: number) =>
    list.map((item, index) =>
      item === "separator" ? (
        <div key={`${key}-${index}`} className="dropdown-separator" role="separator" />
      ) : "heading" in item ? (
        <div key={`${key}-${index}`} className="block-menu-heading [font-size:var(--text-fixed-xs)] [font-weight:600] text-muted-foreground" role="presentation">
          {item.heading}
        </div>
      ) : (
        row(item, `${key}-${index}`, level)
      ),
    );
  const keys = (e: ReactKeyboardEvent<HTMLDivElement>, level: number, onBack: (() => void) | null) => {
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE)];
    const i = all.findIndex((item) => item === document.activeElement);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      all[(i + 1) % all.length]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (i <= 0 && level === 0 && searchable && !phone) search.current?.focus();
      else all[(i - 1 + all.length) % all.length]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      all[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      all[all.length - 1]?.focus();
    } else if ((e.key === "ArrowLeft" || e.key === "Escape") && onBack) {
      e.preventDefault();
      e.stopPropagation();
      onBack();
    } else if (e.key === "Escape" && !phone) {
      e.preventDefault();
      e.stopPropagation();
      onClose("escape");
    } else typeahead(e);
  };
  // Back from a flyout: to its entry in the level before.
  const closeFlyout = (level: number) => {
    setOpen((stack) => stack.slice(0, level - 1));
    const entry = root.current?.querySelector<HTMLElement>(`[data-flyout-level="${level - 1}"] .block-menu-item.open`);
    entry?.focus({ preventScroll: true });
  };

  const searchField = searchable ? (
    <div className="block-menu-search flex items-center gap-fixed-6 m-[theme(--spacing-fixed-2)_theme(--spacing-fixed-2)_theme(--spacing-fixed-6)] p-[0_theme(--spacing-fixed-8)] [background:var(--surface)] text-muted-foreground">
      <MagnifyingGlass size={14} aria-hidden />
      <input
        ref={search}
        type="search"
        value={query}
        placeholder={t("Aktionen suchen …", "Search actions …")}
        aria-label={t("Aktionen und Blocktypen suchen", "Search actions and block types")}
        // Not in the tab order of the sheet: the keyboard of a phone would cover it.
        enterKeyHint="go"
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen([]);
          if (back) setView(initial);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            const first = found.find(({ item }) => !item.disabled);
            if (first) {
              first.item.run?.();
              if (!first.item.stay) onClose("select");
            }
          } else if (e.key === "ArrowDown") {
            e.preventDefault();
            (phone ? document.querySelector(".block-menu-sheet") : menu.current)?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            if (query) setQuery("");
            else if (!phone) onClose("escape");
          }
        }}
      />
    </div>
  ) : null;
  const results = (
    <div className="block-menu-items display-grid" onKeyDown={(e) => keys(e, 0, null)}>
      {found.length ? (
        found.map(({ item, context }, index) => row(item, `found-${index}`, 0, context))
      ) : (
        <p className="block-menu-note m-[theme(--spacing-fixed-6)_theme(--spacing-fixed-10)_theme(--spacing-fixed-4)] [font-size:var(--text-fixed-xs)] text-muted-foreground" role="status">
          {t("Keine passende Aktion", "No matching action")}
        </p>
      )}
    </div>
  );
  const list = searching ? (
    results
  ) : (
    <div className="block-menu-items display-grid" onKeyDown={(e) => keys(e, 0, back)}>
      {items(current.items, view, 0)}
      {current.note && <p className="block-menu-note m-[theme(--spacing-fixed-6)_theme(--spacing-fixed-10)_theme(--spacing-fixed-4)] [font-size:var(--text-fixed-xs)] text-muted-foreground">{current.note}</p>}
    </div>
  );
  // A level with a form (a text field): Escape there goes back as well.
  const content =
    current.content && !searching ? (
      <div
        className="block-menu-content display-grid gap-fixed-6 p-[theme(--spacing-fixed-4)_theme(--spacing-fixed-6)_theme(--spacing-fixed-6)]"
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation();
          if (back) back();
          else if (!phone) onClose("escape");
        }}
      >
        {current.content}
      </div>
    ) : null;

  if (phone)
    return (
      <Modal
        open
        sheet
        title={current.title}
        className={`block-menu-sheet ${className}`}
        onClose={() => onClose("escape")}
        onCloseAutoFocus={(e) => e.preventDefault()}
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        {!back && searchField}
        {back && (
          <button type="button" className="block-menu-back flex items-center gap-fixed-6 w-full p-[theme(--spacing-fixed-6)_theme(--spacing-fixed-8)_theme(--spacing-fixed-8)] mb-fixed-4 [font-weight:600]" onClick={back}>
            <CaretLeft size={15} aria-hidden />
            <span>{t("Zurück", "Back")}</span>
          </button>
        )}
        {list}
        {content}
      </Modal>
    );
  const flyoutMenus: ReactNode[] = [];
  if (side && !searching) {
    for (const [index, flyout] of open.entries()) {
      const level = views[flyout.view];
      if (!level) continue;
      flyoutMenus.push(
        <Fragment key={`${index}-${flyout.view}`}>
          <Flyout entry={flyout.entry} leftward={!!place?.leftward} level={index + 1} title={level.title} className={className} onKeyDown={(e) => keys(e, index + 1, () => closeFlyout(index + 1))}>
            {items(level.items, flyout.view, index + 1)}
            {level.note && <p className="block-menu-note m-[theme(--spacing-fixed-6)_theme(--spacing-fixed-10)_theme(--spacing-fixed-4)] [font-size:var(--text-fixed-xs)] text-muted-foreground">{level.note}</p>}
          </Flyout>
        </Fragment>
      );
    }
  }
  return (
    <div ref={root} className="block-menu-root contents">
      <div
        ref={menu}
        data-layer=""
        data-flyout-level="0"
        className={`dropdown record-menu block-menu ${className}`}
        role="menu"
        aria-label={label || current.title}
        tabIndex={-1}
        // Placed by script (--float-x, --float-y, above); it moves with the
        // document while it scrolls (#1187, modules/ui/scroll-follow.ts).
        style={FLOAT}
      >
        {!back && searchField}
        {!back && heading && !searching && (
          <div className="block-menu-heading [font-size:var(--text-fixed-xs)] [font-weight:600] text-muted-foreground block-menu-kind" role="presentation">
            {heading}
          </div>
        )}
        {back && (
          <button type="button" className="block-menu-back flex items-center gap-fixed-6 w-full p-[theme(--spacing-fixed-6)_theme(--spacing-fixed-8)_theme(--spacing-fixed-8)] mb-fixed-4 [font-weight:600]" onClick={back}>
            <CaretLeft size={13} aria-hidden />
            <span>{current.title}</span>
          </button>
        )}
        {list}
        {content}
        {!back && !searching && footer && (
          <div className="block-menu-footer mt-fixed-4 border-t border-t-border px-2.5 pt-1.5 pb-1 text-fixed-xs text-muted-foreground" role="presentation">
            {footer}
          </div>
        )}
      </div>
      {flyoutMenus}
    </div>
  );
}

// A level beside its entry: right of it, or left where there is no room –
// left first when the menu opened left of its anchor (#253), and over the
// menu where there is no room left of it either.
function Flyout({
  entry,
  leftward,
  level,
  title,
  className,
  onKeyDown,
  children,
}: {
  entry: DOMRect;
  leftward: boolean;
  level: number;
  title: string;
  className: string;
  onKeyDown: (e: ReactKeyboardEvent<HTMLDivElement>) => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // Beside its entry as it is now (the menu may have moved with the
  // document since it opened); from there it moves along with the menu
  // (#1187, modules/ui/scroll-follow.ts).
  useLayoutSync(() => {
    const el = ref.current;
    const menu = el?.parentElement?.querySelector<HTMLElement>("[data-flyout-level='0']");
    if (!el) return;
    // A level opened below its entry (#253) scrolls in the room left there
    // (over .dropdown's own limit).
    el.style.removeProperty("max-height");
    const safe = safeInsets();
    const width = el.offsetWidth,
      height = el.offsetHeight;
    const right = entry.right + 4,
      before = entry.left - width - 4;
    const fitsRight = right + width <= window.innerWidth - 8 - safe.right,
      fitsLeft = before >= 8 + safe.left;
    const bottom = window.innerHeight - 8 - safe.bottom;
    const setPlace = (at: { left: number; top: number; maxHeight?: number }) => {
      if (at.maxHeight !== undefined) el.style.setProperty("max-height", `${at.maxHeight}px`);
      el.style.setProperty("--float-x", `${at.left}px`);
      el.style.setProperty("--float-y", `${at.top}px`);
      followScroll(el, menu ?? el.parentElement);
    };
    const beside = (left: number) =>
      setPlace({ left: Math.max(8 + safe.left, left), top: Math.max(8 + safe.top, Math.min(entry.top - 6, bottom - height)) });
    if (!leftward) return beside(fitsRight ? right : before);
    if (fitsLeft) return beside(before);
    // A menu left of its handle without room further left (#253): the
    // level opens over the menu, not over the block – below its entry,
    // which stays visible (scrolling when the window is short), or, with
    // too little room below, at the menu's right edge beside the start of
    // the entry.
    const below = entry.bottom + 2;
    if (bottom - below >= Math.min(height, 200))
      return setPlace({ left: Math.max(8 + safe.left, entry.left - 4), top: below, maxHeight: bottom - below });
    beside(entry.right + 4 - width);
  }, [entry, leftward]);
  useLayoutSync(() => {
    const el = ref.current;
    return () => stopFollowing(el);
  }, []);
  return (
    <div
      ref={ref}
      data-layer=""
      data-flyout-level={level}
      className={`dropdown record-menu block-menu block-menu-flyout ${className}`}
      role="menu"
      aria-label={title}
      tabIndex={-1}
      style={FLOAT}
    >
      <div className="block-menu-items display-grid" onKeyDown={onKeyDown}>
        {children}
      </div>
    </div>
  );
}
