"use client";
import { elementOf, nodeOf } from "@/modules/ui/dom-target";
import { useT } from "@/modules/i18n/ui/i18n";
import { useEffectEvent, useId, useMemo, useRef, useState, type ComponentType } from "react";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { createPortal } from "react-dom";
import { CaretLeft, CaretRight, ClockCounterClockwise } from "@phosphor-icons/react";
import type { SlashCommand, SlashGroup, SlashSection } from "@/modules/editor-kit/slash-commands";
import { placeAtCaret, type Placement } from "@/modules/ui/caret-popover";
import { onKeyboardMove as subscribeKeyboard, popoverArea, remeasureKeyboard } from "@/modules/ui/ui/keyboard-area";
import { useListOwner } from "@/modules/ui/ui/use-list-owner";
import { followShift, sameSnapshot, scrollSnapshot, useFollowScroll, type ScrollSnapshot } from "@/modules/ui/scroll-follow";
import { Modal } from "@/modules/ui/ui/ui";

export type SlashItem = SlashCommand & {
  id: string;
  icon: ComponentType<{ size?: number }>;
  // Shown greyed out with its description as the reason (e.g. the AI may
  // not read this page); choosing it does nothing.
  disabled?: boolean;
  children?: SlashItem[];
  run: () => void;
};

type T = (de: string, en: string) => string;
export const slashGroupLabels = (t: T) => ({
  recent: t("Zuletzt verwendet", "Recently used"),
  ai: t("KI", "AI"),
  basic: t("Basisblöcke", "Basic blocks"),
  media: t("Medien", "Media"),
  database: t("Datenbank", "Database"),
  advanced: t("Erweiterte Blöcke", "Advanced blocks"),
  layout: t("Layout", "Layout"),
  inline: t("Im Text", "Inline"),
  extensions: t("Erweiterungen", "Extensions"),
  filtered: t("Gefilterte Ergebnisse", "Filtered results"),
}) satisfies Record<SlashGroup, string>;

// The block menu next to the caret: sections of blocks that follow typing
// after "/", arrow keys move across the sections, Enter chooses. From the
// toolbar button it brings its own search field. An entry with a second
// level (the callout kinds) opens that level in place.
type SlashMenuProps = {
  container?: HTMLElement | null;
  // The editor that keeps the focus while the menu shows without its own
  // search field: it names the highlighted entry.
  owner?: Element | null;
  // An element in the text around the "/" (the editor): the menu moves with
  // the containers that scroll it, in the same frame (#1189).
  scrollAnchor?: Element | null;
  sections: SlashSection<SlashItem>[];
  active: number;
  anchor: { left: number; top: number; bottom: number };
  // Where the "/" is now: the page can scroll under an open menu (iOS
  // bringing the line above the keyboard), the menu then follows it.
  measureAnchor?: () => { left: number; top: number; bottom: number } | null;
  search?: string;
  // Whether the search field takes the focus when the menu opens: not when
  // the toolbar's "+" was tapped with a finger (#298) – a tap on the field
  // brings the keyboard then.
  focusSearch?: boolean;
  // The entry whose second level is shown.
  parent?: SlashItem | null;
  // From the toolbar's "+" on a phone: a sheet from the bottom instead of a
  // panel at the caret.
  sheet?: boolean;
  onBack?: () => void;
  onSearch?: (value: string) => void;
  onKey?: (event: React.KeyboardEvent) => void;
  onPick: (index: number) => void;
  onHover: (index: number) => void;
  onClose: () => void;
};

export function SlashMenu(props: SlashMenuProps) {
  return props.sheet ? <SlashSheet {...props} /> : <SlashPopover {...props} />;
}

function SlashSheet(props: SlashMenuProps) {
  const t = useT();
  const id = useId();
  return (
    <Modal open sheet title={t("Block hinzufügen", "Add block")} onClose={props.onClose}>
      {/* A swipe on it near the left edge is not the sidebar's swipe. The
          sheet scrolls, the search stays in sight. */}
      <div className="slash-menu flex flex-col" data-no-edge-swipe="">
        <SlashMenuBody {...props} inSheet id={id} />
      </div>
    </Modal>
  );
}

function SlashPopover({
  sections,
  active,
  anchor: givenAnchor,
  measureAnchor,
  search,
  focusSearch = true,
  parent,
  onBack,
  onSearch,
  onKey,
  onPick,
  onHover,
  onClose,
  container,
  owner,
  scrollAnchor,
}: SlashMenuProps) {
  const t = useT();
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState(() => ({ width: window.innerWidth }));
  // What the placement below depends on: the screen, the host and what the
  // menu lists (its height).
  const layout = useMemo(() => ({
    viewport,
    host: container || document.body,
    sections,
    search,
    parent,
  }), [viewport, container, sections, search, parent]);
  // The chosen entry stays visible while moving with the arrow keys.
  useLayoutSync(() => {
    box.current
      ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);
  const closeOutside = useEffectEvent(onClose);
  useSubscription(() => {
    const outside = (event: PointerEvent) => {
      if (!box.current?.contains(nodeOf(event.target))) closeOutside();
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, []);
  // Placed inside the part of the screen the person sees (modules/ui/caret-popover.ts):
  // with the keyboard open that is the visual viewport above the docked
  // toolbar, below the status bar – placed against innerHeight, the menu lay
  // behind the keyboard or up under the status bar on iPhones, where it could
  // not be scrolled (the touches went to what covered it or past it).
  // Inside a dialog the menu lives in the dialog (its focus trap and
  // outside-click handling). Dialogs are no containing block for fixed
  // children (app/globals.css, .modal), so window coordinates hold there too;
  // should anything still shift the menu, it is measured and moved back.
  const [place, setPlace] = useState<(Placement & { left: number; scroll: ScrollSnapshot }) | null>(null);
  // The keyboard coming up or iOS moving the visible area re-places it. iOS
  // reports the keyboard's size late – on a new, empty page the "/" can open
  // the menu while the keyboard is still coming up, and the final size often
  // arrives without a resize event: the shell's keyboard measurements (which
  // follow up for about a second) and a few timed checks re-place it too.
  // While a finger is on the menu it stays where it is (#298): opened with
  // the toolbar's "+", the menu's own search field has the focus, and iOS
  // moves the visible area along a swipe – re-placing the menu under the
  // finger then ended the swipe before the list scrolled. The move waits
  // for the finger to lift. A swipe on the list also puts the keyboard
  // away, as lists in iOS apps do, which leaves the list more room.
  const touching = useRef(false);
  const deferred = useRef(false);
  useSubscription(() => {
    const el = box.current;
    if (!el) return () => {};
    let startY: number | null = null;
    const down = (event: TouchEvent) => {
      touching.current = true;
      startY = event.touches.length === 1 ? event.touches[0].clientY : null;
    };
    const move = (event: TouchEvent) => {
      if (startY === null || event.touches.length !== 1 || Math.abs(event.touches[0].clientY - startY) < 8) return;
      startY = null;
      const field = el.querySelector("input");
      if (field && document.activeElement === field && elementOf(event.target)?.closest(".slash-menu-list")) field.blur();
    };
    const up = (event: TouchEvent) => {
      if (event.touches.length) return;
      touching.current = false;
      if (deferred.current) {
        deferred.current = false;
        setViewport({ width: window.innerWidth });
      }
    };
    el.addEventListener("touchstart", down, { passive: true });
    el.addEventListener("touchmove", move, { passive: true });
    el.addEventListener("touchend", up, { passive: true });
    el.addEventListener("touchcancel", up, { passive: true });
    return () => {
      el.removeEventListener("touchstart", down);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", up);
      el.removeEventListener("touchcancel", up);
    };
  }, []);
  useSubscription(() => {
    const vv = window.visualViewport;
    const again = () => {
      if (touching.current) deferred.current = true;
      else setViewport({ width: window.innerWidth });
    };
    vv?.addEventListener("resize", again);
    vv?.addEventListener("scroll", again);
    // The page or the pane scrolling under the menu (the caret brought into
    // view above the keyboard) moves the "/" – the menu goes with it.
    const scrolled = (event: Event) => {
      if (!(event.target instanceof Node && box.current?.contains(event.target))) again();
    };
    window.addEventListener("scroll", scrolled, true);
    const stop = subscribeKeyboard(again);
    remeasureKeyboard();
    const timers = [80, 200, 400, 700, 1100].map((ms) => setTimeout(again, ms));
    return () => {
      vv?.removeEventListener("resize", again);
      vv?.removeEventListener("scroll", again);
      window.removeEventListener("scroll", scrolled, true);
      stop();
      for (const t of timers) clearTimeout(t);
    };
  }, []);
  useLayoutSync(() => {
    const el = box.current;
    if (!el || el.parentElement !== layout.host || touching.current) return;
    const list = el.querySelector<HTMLElement>(".slash-menu-list");
    // What the menu takes in full: its frame plus the whole list.
    const full = el.offsetHeight - (list?.clientHeight ?? 0) + (list?.scrollHeight ?? 0);
    const anchor = measureAnchor?.() ?? givenAnchor;
    const left = Math.max(8, Math.min(anchor.left, layout.viewport.width - 332));
    const next = placeAtCaret(anchor, full, popoverArea(el), { max: 392 });
    const scroll = scrollSnapshot(scrollAnchor);
    if (!place || place.left !== left || place.top !== next.top || place.maxHeight !== next.maxHeight || place.below !== next.below || !sameSnapshot(place.scroll, scroll))
      setPlace({ ...next, left, scroll });
  }, [layout, place, measureAnchor, givenAnchor, scrollAnchor]);
  // From where it was placed, the menu moves with the text while the page
  // scrolls; the scroll listener above places it again (and keeps it inside
  // the visible area once the "/" leaves it).
  useFollowScroll(box, place?.scroll);
  // Where it really landed, once it follows from this place: a containing
  // block (or a web view resolving fixed positions against another frame)
  // would move it off the caret.
  useLayoutSync(() => {
    const el = box.current;
    if (!el || !place || touching.current) return;
    const shift = Math.round(el.getBoundingClientRect().top - followShift(el).y - place.top);
    // (The opening animation moves it a few pixels itself.)
    if (Math.abs(shift) > 12) el.style.top = `${place.top - shift}px`;
  }, [place]);
  const left = place?.left ?? Math.max(8, Math.min(givenAnchor.left, viewport.width - 332));
  const style: React.CSSProperties = {
    left,
    maxWidth: `calc(100% - ${left + 8}px)`,
    top: place?.top ?? givenAnchor.bottom + 6,
    // Measured and placed before the first paint (the layout effects
    // above); not hidden meanwhile – its search field takes the focus.
    maxHeight: place?.maxHeight ?? 392,
  };
  const label = t("Block hinzufügen", "Add block");
  return createPortal(
    <div
      ref={box}
      className="slash-menu position-fixed z-400 flex w-81 max-h-98 flex-col touch-pan-y overflow-hidden rounded-[0.75rem] bg-background shadow-menu-pop origin-top-left animate-menu-in"
      style={style}
      // A swipe on it near the left edge is not the sidebar's swipe.
      data-no-edge-swipe=""
      // With its own search field the menu is a small dialog; next to the
      // caret it is just the list, the editor keeps the focus.
      role={search !== undefined ? "dialog" : undefined}
      aria-label={search !== undefined ? label : undefined}
      // Clicks keep the caret in the text.
      onMouseDown={(event) => {
        if (!elementOf(event.target)?.closest("input"))
          event.preventDefault();
      }}
    >
      <SlashMenuBody {...{ sections, active, search, focusSearch, parent, owner, onBack, onSearch, onKey, onPick, onHover, id }} />
      {/* Notion-style footer: a way out that shows the key. */}
      <div className="flex shrink-0 items-center justify-between border-t border-t-border px-3.5 py-1.5 text-sm text-muted-foreground">
        <button type="button" className="rounded-control text-left hover:text-foreground focus-visible:text-foreground" onClick={onClose}>
          {t("Menü schließen", "Close menu")}
        </button>
        <span aria-hidden>esc</span>
      </div>
    </div>,
    layout.host,
  );
}

// The search field, the way back from a second level and the list.
function SlashMenuBody({
  sections,
  active,
  search,
  focusSearch,
  parent,
  owner,
  onBack,
  onSearch,
  onKey,
  onPick,
  onHover,
  inSheet = false,
  id,
}: Pick<SlashMenuProps, "sections" | "active" | "search" | "focusSearch" | "parent" | "owner" | "onBack" | "onSearch" | "onKey" | "onPick" | "onHover"> & { inSheet?: boolean; id: string }) {
  const t = useT();
  const label = t("Block hinzufügen", "Add block");
  const listbox = useRef<HTMLDivElement>(null);
  const groupLabel = slashGroupLabels(t);
  const starts: number[] = [];
  let count = 0;
  for (const section of sections) {
    starts.push(count);
    count += section.items.length;
  }
  const activeId = count ? `${id}-option-${active}` : undefined;
  useListOwner(search === undefined ? owner : null, listbox, activeId);
  return (
    <>
      {search !== undefined && (
        <input
          autoFocus={focusSearch}
          className={`mx-2 mt-2 mb-0 rounded-control border border-border px-2.5 py-1.75 text-md ${inSheet ? "position-sticky top-(--modal-heading-bottom) z-1 bg-background" : "bg-surface"}`}
          role="combobox"
          aria-label={t("Block suchen", "Search block")}
          aria-controls={`${id}-list`}
          aria-expanded="true"
          aria-autocomplete="list"
          aria-activedescendant={activeId}
          placeholder={t("Block suchen …", "Search block …")}
          value={search}
          onChange={(event) => onSearch?.(event.target.value)}
          onKeyDown={onKey}
        />
      )}
      {parent && (
        <div className="display-grid grid-cols-[auto_1.5rem_1fr] items-center gap-x-2 border-b border-b-border bg-surface px-2.5 pt-2 pb-1.5">
          <button type="button" className="display-grid size-6 place-items-center rounded-control text-secondary-text hover:bg-hover hover:text-foreground focus-visible:bg-hover focus-visible:text-foreground" onClick={onBack} aria-label={t("Zurück zu allen Blöcken", "Back to all blocks")}>
            <CaretLeft size={14} aria-hidden />
          </button>
          <span className="display-grid place-items-center text-secondary-text">
            <parent.icon size={16} />
          </span>
          <strong className="text-md font-semibold">{parent.name}</strong>
          <small className="col-start-3 text-xs-plus text-muted-foreground">{t("Art wählen", "Choose a kind")}</small>
        </div>
      )}
      <div
        ref={listbox}
        id={`${id}-list`}
        className={`slash-menu-list block min-h-0 flex-1 gap-px pt-1 pb-1.5 ${inSheet ? "overflow-visible px-0" : "overflow-y-auto overscroll-contain px-1.5"}`}
        role="listbox"
        aria-label={parent ? parent.name : label}
      >
        {count ? (
          sections.map((section, sectionIndex) => {
            const headingId = `${id}-group-${section.group}`;
            return (
              <div key={section.group} role="group" aria-labelledby={parent ? undefined : headingId} className="[&+&]:mt-0.5 [&+&]:border-t [&+&]:border-t-border [&+&]:pt-0.5">
                {!parent && (
                  <div id={headingId} className="slash-menu-heading flex items-center gap-1.25 px-2 pt-2 pb-1 text-xs-plus font-medium text-muted-foreground" role="presentation">
                    {section.group === "recent" && <ClockCounterClockwise size={12} aria-hidden />}
                    {groupLabel[section.group]}
                  </div>
                )}
                {section.items.map((item, itemIndex) => {
                  const current = starts[sectionIndex] + itemIndex;
                  return (
                    <button
                      key={`${section.group}:${item.id}`}
                      type="button"
                      className="group display-grid min-h-8.25 w-full grid-cols-[1rem_1fr_auto] items-center gap-2.5 rounded-control px-2 py-1 text-left data-[active=true]:[background:var(--hover)] aria-disabled:cursor-not-allowed aria-disabled:opacity-(--disabled-opacity)"
                      role="option"
                      id={`${id}-option-${current}`}
                      data-index={current}
                      data-active={current === active}
                      aria-selected={current === active}
                      aria-disabled={item.disabled || undefined}
                      title={item.description}
                      onMouseMove={() => current !== active && onHover(current)}
                      onClick={() => onPick(current)}
                    >
                      <span className="display-grid place-items-center text-secondary-text group-data-[active=true]:text-foreground">
                        <item.icon size={16} />
                      </span>
                      <span className="min-w-0 truncate text-md font-normal">
                        {item.name}
                        {/* Filtered: the section it comes from, grey after its name. */}
                        {section.group === "filtered" && item.group && <span className="text-sm text-muted-foreground"> · {groupLabel[item.group]}</span>}
                        {/* The description stays for screen readers (and is the reason of a disabled entry). */}
                        <small className={item.disabled ? "ml-2 text-sm text-muted-foreground" : "sr-only"}> {item.description}</small>
                      </span>
                      {item.children ? (
                        <CaretRight size={14} className="text-muted-foreground" role="img" aria-label={t("öffnet weitere Arten", "opens more kinds")} />
                      ) : (
                        item.shortcut && <span className="text-sm text-muted-foreground" aria-hidden>{item.shortcut}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })
        ) : (
          // Notion's: only the footer stays; screen readers still hear it.
          <p className="sr-only" role="status">{t("Keine Ergebnisse", "No results")}</p>
        )}
      </div>
    </>
  );
}
