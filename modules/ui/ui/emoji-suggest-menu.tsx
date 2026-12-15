"use client";
// The row of emoji suggestions next to the caret (#388, opened by
// modules/ui/ui/emoji-suggest.tsx): up to ten emojis in one row, the first one
// chosen, its name below. ←/→ move, Enter or Tab insert, a click or tap
// inserts; on phones the row scrolls sideways. Loaded with the emoji data
// the first time a ":" trigger shows.
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { useCallback, useEffectEvent, useId, useRef, useState, useMemo } from "react";
import { useAbortableTask } from "./use-abortable-task";
import { createPortal } from "react-dom";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { loadEmojiEntries, type EmojiEntry } from "@/modules/ui/emoji-data";
import { exactEmoji, rankEmojis, readEmojiRecents, readEmojiTone, rememberEmoji } from "@/modules/ui/emoji-rank";
import type { EmojiTrigger } from "@/modules/ui/emoji-trigger";
import { placeAtCaret } from "@/modules/ui/caret-popover";
import { followScroll, stopFollowing } from "@/modules/ui/scroll-follow";
import { popoverArea } from "@/modules/ui/ui/keyboard-area";
import type { EmojiSuggestController } from "@/modules/ui/ui/emoji-suggest-controller";
import { useListOwner } from "@/modules/ui/ui/use-list-owner";

export default function EmojiSuggestMenu({
  controller,
  trigger,
  container,
}: {
  controller: EmojiSuggestController;
  trigger: EmojiTrigger;
  container: HTMLElement | null;
}) {
  const t = useT();
  const locale = useLocale();
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const listbox = useRef<HTMLDivElement>(null);
  // Read once per opening: the recently used emojis and the picker's tone.
  const [recents, setRecents] = useState(readEmojiRecents);
  const [tone] = useState(readEmojiTone);
  const [entries, setEntries] = useState<EmojiEntry[] | null>(null);
  const loadEntries = useCallback(() => loadEmojiEntries(locale), [locale]);
  const [controllerRound, setControllerRound] = useState({ controller, round: 0 });
  if (controllerRound.controller !== controller) setControllerRound({ controller, round: controllerRound.round + 1 });
  const loaded = (list: EmojiEntry[]) => {
    setEntries(list);
    // Keep shortcode completion available after the row closes.
    controller.setShortcodes(
      (query) => exactEmoji(list, query, tone),
      (emoji) => {
        const entry = list.find((e) => e.emoji === emoji);
        if (entry) setRecents(rememberEmoji(entry));
      },
    );
  };
  useAbortableTask(loadEntries, { reload: controllerRound.round, onSuccess: loaded, onError: () => loaded([]) });
  const items = useMemo(() => entries ? rankEmojis(entries, trigger.query, { recents, tone }) : [], [entries, trigger.query, recents, tone]);
  const [active, setActive] = useState(0);
  const [activeQuery, setActiveQuery] = useState(trigger.query);
  if (activeQuery !== trigger.query) {
    setActiveQuery(trigger.query);
    setActive(0);
  }
  const count = items.length;
  const chosen = Math.min(active, Math.max(0, count - 1));
  const selected = items[chosen];
  const nameOf = (entry: EmojiEntry) => (locale === "de" ? entry.label : entry.labelEn);
  // The editor keeps the focus and names the chosen emoji.
  useListOwner(selected ? controller.view?.dom : null, listbox, `${id}-${chosen}`);
  // What the editor's keys reach (the extension takes ←/→, Enter, Tab and
  // Escape only while the row shows emojis).
  useLayoutSync(() => {
    if (!box.current || !selected) return;
    return controller.registerRow({
      count,
      move: (step) => setActive((i) => (Math.min(i, count - 1) + step + count) % count),
      pick: () => controller.insert(selected.emoji),
    });
  }, [controller, count, selected]);
  // The chosen emoji stays visible while moving with the arrow keys.
  useLayoutSync(() => {
    box.current?.querySelector<HTMLElement>(`[data-index="${chosen}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [chosen]);
  // Next to the colon, inside the part of the screen the person sees (as
  // the "/" menu, modules/ui/caret-popover.ts); placed through the element's style
  // object, no style attribute (strict CSP).
  const placeMenu = useEffectEvent((range = trigger) => {
    const el = box.current,
      view = controller.view;
    if (!el || el.parentElement !== (container || document.body) || !view || view.isDestroyed) return;
    if (!selected) return;
    let caret: { left: number; top: number; bottom: number };
    try {
      caret = view.coordsAtPos(Math.min(range.from, view.state.doc.content.size));
    } catch {
      return;
    }
    const place = placeAtCaret(caret, el.offsetHeight, popoverArea(el), { max: 120 });
    el.style.left = `${Math.max(8, Math.min(caret.left, window.innerWidth - el.offsetWidth - 8))}px`;
    el.style.top = `${place.top}px`;
    // From there it moves with the text while the page scrolls (#1189).
    followScroll(el, view.dom);
  });
  useSubscription(() => {
    const again = () => placeMenu();
    const vv = window.visualViewport;
    vv?.addEventListener("resize", again);
    vv?.addEventListener("scroll", again);
    const scrolled = (event: Event) => {
      if (!(event.target instanceof Node && box.current?.contains(event.target))) again();
    };
    window.addEventListener("scroll", scrolled, true);
    return () => {
      vv?.removeEventListener("resize", again);
      vv?.removeEventListener("scroll", again);
      window.removeEventListener("scroll", scrolled, true);
    };
  }, []);
  useLayoutSync(() => {
    if (selected && box.current?.parentElement === (container || document.body)) placeMenu(trigger);
  }, [selected, container, trigger]);
  const shown = !!selected;
  useLayoutSync(() => {
    const el = box.current;
    if (!shown) return;
    return () => stopFollowing(el);
  }, [shown]);
  if (!selected) return null;
  return createPortal(
    <div
      ref={box}
      className="emoji-suggest"
      data-no-edge-swipe=""
      // Clicks and taps keep the caret (and the keyboard) in the text.
      onMouseDown={(event) => event.preventDefault()}
    >
      <div
        className="emoji-suggest-list gap-fixed-2 p-[theme(--spacing-fixed-6)_theme(--spacing-fixed-6)_theme(--spacing-fixed-2)] overflow-x-auto overscroll-x-contain scrollbar-none"
        role="listbox"
        aria-orientation="horizontal"
        ref={listbox}
        id={`${id}-list`}
        aria-label={t("Emoji-Vorschläge", "Emoji suggestions")}
      >
        {items.map((entry, index) => (
          <button
            key={entry.hexcode}
            type="button"
            role="option"
            id={`${id}-${index}`}
            data-index={index}
            aria-selected={index === chosen}
            aria-label={`${entry.emoji} ${nameOf(entry)}`}
            title={entry.shortcodes[0] ? `${nameOf(entry)} :${entry.shortcodes[0]}:` : nameOf(entry)}
            onMouseMove={() => index !== chosen && setActive(index)}
            onClick={() => controller.insert(entry.emoji)}
          >
            {entry.emoji}
          </button>
        ))}
      </div>
      <p className="emoji-suggest-name flex gap-fixed-8 items-baseline m-[0] p-[theme(--spacing-fixed-2)_theme(--spacing-fixed-10)_theme(--spacing-fixed-7)] [font-size:var(--text-sm)] text-muted-foreground whitespace-nowrap overflow-hidden text-ellipsis" aria-live="polite">
        <span>{nameOf(selected)}</span>
        {selected.shortcodes[0] && <code>:{selected.shortcodes[0]}:</code>}
      </p>
    </div>,
    container || document.body,
  );
}
