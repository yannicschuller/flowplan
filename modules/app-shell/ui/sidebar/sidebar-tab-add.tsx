"use client";
// Adding and naming the sidebar's tabs (modules/app-shell/ui/sidebar-tabs.tsx):
// the "+" after the last tab opens a small list – a blank tab of one's own
// and the built-in tabs no longer there (Meetings, Chat), with a search
// field from six choices on –,
// a tab's name is edited in place, and its icon comes from a small set
// (modules/shared/sidebar-layout.ts SIDEBAR_TAB_ICONS).
import { useEffectEvent, useRef, useState } from "react";
import { BookOpen, Briefcase, CalendarBlank, ChatsCircle, EnvelopeSimple, Flag, Folder, Heart, House, Lightning, Plus, Star, type Icon } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { nodeOf } from "@/modules/ui/dom-target";
import { useSubscription } from "@/modules/ui/ui/effects";
import type { SidebarTabIcon, SidebarTabPreset } from "@/modules/shared/sidebar-layout";

export const TAB_ICON_COMPONENTS = {
  house: House,
  calendar: CalendarBlank,
  chats: ChatsCircle,
  star: Star,
  folder: Folder,
  book: BookOpen,
  briefcase: Briefcase,
  lightning: Lightning,
  heart: Heart,
  flag: Flag,
} satisfies Record<SidebarTabIcon, Icon>;
export function useTabIconName() {
  const t = useT();
  const names = {
    house: t("Haus", "House"),
    calendar: t("Kalender", "Calendar"),
    chats: t("Sprechblasen", "Speech bubbles"),
    star: t("Stern", "Star"),
    folder: t("Ordner", "Folder"),
    book: t("Buch", "Book"),
    briefcase: t("Aktentasche", "Briefcase"),
    lightning: t("Blitz", "Lightning"),
    heart: t("Herz", "Heart"),
    flag: t("Flagge", "Flag"),
  } satisfies Record<SidebarTabIcon, string>;
  return (icon: SidebarTabIcon) => names[icon];
}

// The list without a search field takes the focus when it opens.
const focusList = (el: HTMLDivElement | null) => el?.focus();
// From this many choices on the list has a search field.
const SEARCH_FROM = 6;

// The "+" after the tabs and its list.
export function SidebarTabAdd({ presets, onAdd }: { presets: readonly SidebarTabPreset[]; onAdd: (choice: SidebarTabPreset | "blank") => void }) {
  const t = useT();
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState<{ left: number; top: number } | null>(null);
  const close = (refocus: boolean) => {
    setOpen(null);
    if (refocus) requestAnimationFrame(() => button.current?.focus());
  };
  return (
    <>
      <button
        ref={button}
        type="button"
        className="sidebar-tab-add"
        aria-label={t("Tab hinzufügen", "Add tab")}
        title={t("Tab hinzufügen", "Add tab")}
        aria-haspopup="dialog"
        aria-expanded={!!open}
        onClick={(e) => {
          if (open) return close(false);
          const box = e.currentTarget.getBoundingClientRect();
          setOpen({ left: Math.max(8, Math.min(box.right - 240, window.innerWidth - 248)), top: box.bottom + 4 });
        }}
      >
        <Plus size={15} aria-hidden="true" />
      </button>
      {open && (
        <TabAddList
          at={open}
          presets={presets}
          anchor={button}
          onClose={close}
          onPick={(choice) => {
            close(false);
            onAdd(choice);
          }}
        />
      )}
    </>
  );
}

function TabAddList({
  at,
  presets,
  anchor,
  onClose,
  onPick,
}: {
  at: { left: number; top: number };
  presets: readonly SidebarTabPreset[];
  anchor: React.RefObject<HTMLButtonElement | null>;
  onClose: (refocus: boolean) => void;
  onPick: (choice: SidebarTabPreset | "blank") => void;
}) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  // Pressed outside the list (not on the "+", which closes it itself).
  const pressed = useEffectEvent((e: Event) => {
    const target = nodeOf(e.target);
    if (!box.current?.contains(target) && !anchor.current?.contains(target)) onClose(false);
  });
  useSubscription(() => {
    const away = (e: Event) => pressed(e);
    document.addEventListener("mousedown", away, true);
    return () => document.removeEventListener("mousedown", away, true);
  }, []);
  const choices: { id: SidebarTabPreset | "blank"; label: string; Icon: Icon }[] = [
    { id: "blank", label: t("Leerer Tab", "Blank tab"), Icon: Plus },
    ...presets.map((preset) =>
      preset === "meetings"
        ? { id: preset, label: t("Meetings", "Meetings"), Icon: CalendarBlank }
        : preset === "mail"
          ? { id: preset, label: t("Mail", "Mail"), Icon: EnvelopeSimple }
          : { id: preset, label: t("Chat", "Chat"), Icon: ChatsCircle },
    ),
  ];
  const needle = query.trim().toLocaleLowerCase();
  const shown = choices.filter((choice) => !needle || choice.label.toLocaleLowerCase().includes(needle));
  const current = Math.min(active, Math.max(0, shown.length - 1));
  // A short list needs no search field: the list itself takes the keys.
  const searchable = choices.length >= SEARCH_FROM;
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose(true);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (shown.length) setActive((current + (e.key === "ArrowDown" ? 1 : shown.length - 1)) % shown.length);
    } else if (e.key === "Enter" || (!searchable && e.key === " ")) {
      e.preventDefault();
      if (shown.length) onPick(shown[current].id);
    }
  };
  const activeId = shown.length ? `sidebar-tab-add-${shown[current].id}` : undefined;
  return (
    <div ref={box} className="dropdown sidebar-tab-add-list" role="dialog" aria-label={t("Tab hinzufügen", "Add tab")} style={{ position: "fixed", left: at.left, top: at.top }}>
      {searchable && (
        <input
          // oxlint-disable-next-line jsx-a11y/no-autofocus -- the list opened from the "+" is for typing
          autoFocus
          className="sidebar-tab-add-search"
          type="search"
          value={query}
          placeholder={t("Vorlagen suchen …", "Search presets…")}
          aria-label={t("Vorlagen suchen", "Search presets")}
          aria-controls="sidebar-tab-add-options"
          aria-activedescendant={activeId}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={keys}
        />
      )}
      <div
        id="sidebar-tab-add-options"
        role="listbox"
        aria-label={t("Tabs", "Tabs")}
        {...(searchable
          ? {}
          : {
              // Focused when it opens (autoFocus works on fields only).
              ref: focusList,
              tabIndex: 0,
              "aria-activedescendant": activeId,
              onKeyDown: keys,
            })}
      >
        {shown.map((choice, index) => (
          <div
            key={choice.id}
            id={`sidebar-tab-add-${choice.id}`}
            role="option"
            aria-selected={index === current}
            className={`dropdown-item${index === current ? " active" : ""}`}
            onMouseEnter={() => setActive(index)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(choice.id)}
          >
            <choice.Icon size={16} aria-hidden="true" />
            <span>{choice.label}</span>
          </div>
        ))}
        {!shown.length && <div className="sidebar-tab-add-empty">{t("Nichts gefunden", "Nothing found")}</div>}
      </div>
    </div>
  );
}

// A tab's name edited in place: Enter or leaving the field saves, Escape
// keeps the old name; saved empty, a tab takes its default name again.
export function TabNameInput({ name, label, onSave, onCancel }: { name: string; label: string; onSave: (name: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState(name);
  const done = useRef(false);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    // Unchanged: nothing saved (a built-in tab keeps following the language).
    if (save && value.trim() !== name.trim()) onSave(value);
    else onCancel();
  };
  return (
    <input
      // oxlint-disable-next-line jsx-a11y/no-autofocus -- renaming starts in the field
      autoFocus
      className="sidebar-tab-rename"
      value={value}
      maxLength={60}
      aria-label={label}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") {
          e.preventDefault();
          finish(true);
        } else if (e.key === "Escape") {
          e.preventDefault();
          finish(false);
        }
      }}
    />
  );
}
