"use client";
// "+ Add shortcut" and "+ Add section" of a sidebar tab (P2): a searchable
// list of what can be added there. Shortcuts: the places that are there for
// the person and not yet in this tab, and "Page…" – the page picker of
// moving a page (modules/database-model/ui/move-target-picker.tsx) –
// stored with its page and workspace. Sections, grouped like Notion's:
// Pages (favourites, collections, recent pages, all spaces, the private and
// the shared ones, a database view: database-view-picker.tsx), Meetings
// (upcoming meetings and events), Chat, one space by name; each is offered
// again only once it was removed (a space, a database's view: once each).
// An anchored popover under the clicked row (a sheet on the phone); "Page…"
// and "Database view…" swap its list for a second step with a way back.
import { useEffectEvent, useRef, useState } from "react";
import { ArrowLeft, CalendarCheck, CaretRight, ChatsCircle, ClockCounterClockwise, Database, FileText, FolderSimple, FunnelSimple, LockSimple, Star, Stack, Users, type Icon } from "@phosphor-icons/react";
import { Modal } from "@/modules/ui/ui/ui";
import { nodeOf } from "@/modules/ui/dom-target";
import { useSubscription } from "@/modules/ui/ui/effects";
import { isPhoneLayout } from "@/modules/ui/phone-media";
import { MoveTargetPicker, searchHoldsEscape } from "@/modules/database-model/ui/move-target-picker";
import { moveTargets, parseTargetValue } from "@/modules/database-model/move-targets";
import { rootSpaces } from "@/modules/workspaces/subspace-tree";
import { SHORTCUT_ACTIONS, addRowOp, moveRowToTabOp, sectionKindAvailable, sidebarRowTwin, type SidebarLayoutOp, type ShortcutAction, newActionShortcut, newPageShortcut, newSection, type SidebarLayoutTab, type SidebarRow, type SidebarRowList } from "@/modules/shared/sidebar-layout";
import type { ShellModel } from "../shell-model";
import { DatabaseViewPicker } from "./database-view-picker";

type Choice = {
  key: string;
  group: string;
  label: string;
  icon: React.ReactNode;
  row?: SidebarRow;
  // A section kept in a tab that does not show here (Meetings without the
  // calendar): brought over as it is, with its id and settings.
  op?: SidebarLayoutOp;
  page?: true;
  database?: true;
};

// The places a shortcut can open, as the shortcut rows draw them
// (sidebar-shortcuts.tsx `useShortcutRows`); only for "+ Add shortcut".
export type ShortcutChoices = Record<ShortcutAction, { label: string; icon: Icon; shown: boolean }>;

// Where the popover opens: the clicked row's box, and the row itself, which
// takes the focus back on Escape (Safari does not focus a clicked button).
export type AddAnchor = { left: number; top: number; bottom: number; width: number; opener: HTMLElement };
export const anchorOf = (element: HTMLElement): AddAnchor => {
  const box = element.getBoundingClientRect();
  return { left: box.left, top: box.top, bottom: box.bottom, width: box.width, opener: element };
};

// The popover has no focus trap (the phone's Modal has): once the search field
// of the first step is gone, the picker's field takes the focus.
const focusField = (el: HTMLInputElement | null) => el?.focus();

export function SidebarAddDialog({ shell, tab, list, rows, anchor, onClose }: { shell: ShellModel; tab: SidebarLayoutTab; list: SidebarRowList; rows?: ShortcutChoices; anchor: AddAnchor; onClose: () => void }) {
  "use no memo";
  const { core, env, sidebarTabState, view } = shell;
  const { boot } = core;
  const { t } = env;
  const { calendarShown, chatShown, editLayout, layout, visibleTabs } = sidebarTabState;
  const [query, setQuery] = useState("");
  const [picking, setPicking] = useState(false);
  const [databases, setDatabases] = useState(false);
  const back = () => {
    setPicking(false);
    setDatabases(false);
    setQuery("");
  };
  const box = useRef<HTMLDivElement>(null);
  const phone = isPhoneLayout();
  // Pressed outside the popover (a phone's sheet has its own overlay).
  const pressed = useEffectEvent((e: Event) => {
    if (!phone && !box.current?.contains(nodeOf(e.target))) onClose();
  });
  // Escape closes only the popover (not the sidebar's edit mode), wherever
  // the focus is; in a page search with text it first empties the field.
  const escaped = useEffectEvent((e: KeyboardEvent) => {
    if (phone || e.key !== "Escape") return;
    if (e.target instanceof HTMLInputElement && e.target.closest(".move-target-picker") && e.target.value) return;
    e.preventDefault();
    e.stopPropagation();
    if (picking || databases) back();
    else {
      onClose();
      // Else the focus is lost with the popover's search field.
      if (anchor.opener.isConnected) anchor.opener.focus();
    }
  });
  useSubscription(() => {
    const away = (e: Event) => pressed(e);
    const key = (e: KeyboardEvent) => escaped(e);
    document.addEventListener("mousedown", away, true);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("mousedown", away, true);
      document.removeEventListener("keydown", key, true);
    };
  }, []);
  const add = (row: SidebarRow) => {
    editLayout(addRowOp(tab.id, list, row));
    onClose();
  };
  const choices: Choice[] = [];
  if (list === "shortcuts" && rows) {
    const here = new Set(tab.shortcuts.map((row) => row.action));
    for (const action of SHORTCUT_ACTIONS) {
      const row = rows[action];
      if (!row.shown || here.has(action)) continue;
      const Icon = row.icon;
      choices.push({
        key: action,
        group: action === "newPage" || action === "templates" ? t("Erstellen", "Create") : t("Gehe zu", "Go to"),
        label: row.label,
        icon: <Icon size={16} aria-hidden />,
        row: newActionShortcut(action),
      });
    }
    choices.push({
      key: "page",
      group: t("Gehe zu", "Go to"),
      label: t("Seite …", "Page…"),
      icon: <FileText size={16} aria-hidden />,
      page: true,
    });
  } else {
    const pages = t("Seiten", "Pages");
    // Offered unless already in a tab that shows; one kept in a hidden tab
    // is moved here instead of added twice.
    const offer = (c: Omit<Choice, "row" | "op">, row: SidebarRow) => {
      const twin = sidebarRowTwin(layout, tab.id, "sections", row);
      if (!twin) choices.push({ ...c, row });
      else if (!visibleTabs.some((shown) => shown.id === twin.tab.id)) choices.push({ ...c, op: moveRowToTabOp(twin.tab.id, twin.row.id, tab.id) });
    };
    const available = { calendar: calendarShown, chat: chatShown };
    offer({ key: "favorites", group: pages, label: t("Favoriten", "Favourites"), icon: <Star size={16} aria-hidden /> }, newSection("favorites"));
    offer({ key: "recents", group: pages, label: t("Zuletzt geöffnet", "Recents"), icon: <ClockCounterClockwise size={16} aria-hidden /> }, newSection("recents"));
    offer({ key: "collections", group: pages, label: t("Sammlungen", "Collections"), icon: <FunnelSimple size={16} aria-hidden /> }, newSection("collections"));
    offer({ key: "spaces", group: pages, label: t("Alle Bereiche", "All spaces"), icon: <Stack size={16} aria-hidden /> }, newSection("spaces"));
    offer({ key: "private", group: pages, label: t("Privat", "Private"), icon: <LockSimple size={16} aria-hidden /> }, newSection("private"));
    offer({ key: "shared", group: pages, label: t("Geteilt", "Shared"), icon: <Users size={16} aria-hidden /> }, newSection("shared"));
    choices.push({ key: "databaseView", group: pages, label: t("Datenbankansicht …", "Database view…"), icon: <Database size={16} aria-hidden />, database: true });
    if (sectionKindAvailable("upcoming", available))
      offer({ key: "upcoming", group: t("Meetings", "Meetings"), label: t("Demnächst", "Upcoming"), icon: <CalendarCheck size={16} aria-hidden /> }, newSection("upcoming"));
    if (sectionKindAvailable("chat", available)) offer({ key: "chat", group: t("Chat", "Chat"), label: t("Chat", "Chat"), icon: <ChatsCircle size={16} aria-hidden /> }, newSection("chat"));
    for (const space of rootSpaces(boot.spaces))
      offer({ key: `space:${space.id}`, group: t("Bereich", "Space"), label: space.name, icon: <FolderSimple size={16} aria-hidden /> }, newSection("space", space.id));
  }
  const words = query.trim().toLocaleLowerCase();
  const found = words ? choices.filter((c) => `${c.label} ${c.group}`.toLocaleLowerCase().includes(words)) : choices;
  // "Create" first, as Notion lists it; the others in their order.
  const create = t("Erstellen", "Create");
  const groups = [...new Set(found.map((c) => c.group))].sort((a, b) => Number(b === create) - Number(a === create));
  // Enter takes the first one listed.
  const first = groups.flatMap((group) => found.filter((c) => c.group === group))[0];
  const choose = (c: Choice) => {
    if (c.page) setPicking(true);
    else if (c.database) {
      setDatabases(true);
      setQuery("");
    }
    else if (c.op) {
      editLayout(c.op);
      onClose();
    } else if (c.row) add(c.row);
  };
  // The page shortcut: pages of this workspace the person may read, not yet in this tab.
  const taken = new Set(tab.shortcuts.flatMap((row) => (row.kind === "page" && row.pageId ? [row.pageId] : [])));
  const options = picking
    ? moveTargets({ spaces: boot.spaces, pages: view.activePages.filter((p) => !taken.has(p.id)), untitled: t("Ohne Titel", "Untitled") }).map((o) => (o.kind === "space" ? { ...o, disabled: true } : o))
    : [];
  // A page is chosen with a click, Enter or a tap; it is added at once.
  const pick = (value: string) => {
    const chosen = parseTargetValue(value);
    if (chosen && chosen.kind !== "space" && chosen.kind !== "record") add(newPageShortcut(chosen.id, boot.workspace.id));
  };
  const placeholder = list === "shortcuts" ? t("Verknüpfungen suchen …", "Search shortcuts…") : t("Abschnitte suchen …", "Search sections…");
  const title = list === "shortcuts" ? t("Verknüpfung hinzufügen", "Add shortcut") : t("Abschnitt hinzufügen", "Add section");
  const body = picking ? (
    <>
      <button type="button" className="dropdown-item sidebar-add-back" onClick={back}>
        <ArrowLeft size={16} aria-hidden />
        <span>{t("Seite als Verknüpfung", "Page as a shortcut")}</span>
      </button>
      <MoveTargetPicker options={options} value="" onChange={pick} onConfirm={pick} workspaceId={boot.workspace.id} label={t("Seite suchen", "Search pages")} inputRef={focusField} />
    </>
  ) : (
    <>
      {databases && (
        <button type="button" className="dropdown-item sidebar-add-back" onClick={back}>
          <ArrowLeft size={16} aria-hidden />
          <span>{t("Datenbankansicht", "Database view")}</span>
        </button>
      )}
      <input
        className="sidebar-tab-add-search sidebar-add-search"
        type="search"
        // oxlint-disable-next-line jsx-a11y/no-autofocus -- the popover opened from the row is for typing
        autoFocus
        value={query}
        placeholder={databases ? t("Datenbanken suchen …", "Search databases…") : placeholder}
        aria-label={databases ? t("Datenbanken suchen", "Search databases") : placeholder}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && first && !databases) {
            e.preventDefault();
            choose(first);
          }
        }}
      />
      <div className="sidebar-add-list">
        {databases && (
          <DatabaseViewPicker
            shell={shell}
            tab={tab}
            query={query}
            onChoose={(op) => {
              editLayout(op);
              onClose();
            }}
          />
        )}
        {!databases && !found.length && <p className="sidebar-empty">{t("Nichts mehr hinzuzufügen.", "Nothing left to add.")}</p>}
        {!databases &&
          groups.map((group) => (
            <div key={group} role="group" aria-label={group}>
              <div className="sidebar-add-group">{group}</div>
              {found
                .filter((c) => c.group === group)
                .map((c) => (
                  <button key={c.key} type="button" className="dropdown-item sidebar-add-choice" data-add-choice={c.key} onClick={() => choose(c)}>
                    {c.icon}
                    <span>{c.label}</span>
                    {(c.page || c.database) && <CaretRight className="page-menu-sub-caret" aria-hidden="true" />}
                  </button>
                ))}
            </div>
          ))}
      </div>
    </>
  );
  // On a phone a sheet, as before; else a popover at the row.
  if (phone)
    return (
      <Modal open onClose={onClose} title={picking ? t("Seite als Verknüpfung", "Page as a shortcut") : databases ? t("Datenbankansicht", "Database view") : title} className="sidebar-add-dialog" onEscapeKeyDown={searchHoldsEscape}>
        {body}
      </Modal>
    );
  // Below the row; above it when less than a list's height is left below.
  const below = window.innerHeight - anchor.bottom - 8;
  const above = anchor.top - 8;
  const up = below < 220 && above > below;
  const left = Math.max(8, Math.min(anchor.left, window.innerWidth - 268));
  return (
    <div
      ref={box}
      className="dropdown sidebar-add-popover"
      role="dialog"
      aria-label={title}
      style={up ? { left, bottom: window.innerHeight - anchor.top + 4, maxHeight: Math.min(420, above) } : { left, top: anchor.bottom + 4, maxHeight: Math.min(420, below) }}
    >
      {body}
    </div>
  );
}
