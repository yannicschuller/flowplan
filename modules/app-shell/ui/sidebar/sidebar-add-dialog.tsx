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
import { useState } from "react";
import { CalendarCheck, ChatsCircle, ClockCounterClockwise, Database, FileText, FolderSimple, FunnelSimple, LockSimple, Star, Stack, Users, type Icon } from "@phosphor-icons/react";
import { Modal } from "@/modules/ui/ui/ui";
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

export function SidebarAddDialog({ shell, tab, list, rows, onClose }: { shell: ShellModel; tab: SidebarLayoutTab; list: SidebarRowList; rows?: ShortcutChoices; onClose: () => void }) {
  "use no memo";
  const { core, env, sidebarTabState, view } = shell;
  const { boot } = core;
  const { t } = env;
  const { calendarShown, chatShown, editLayout, layout, visibleTabs } = sidebarTabState;
  const [query, setQuery] = useState("");
  const [picking, setPicking] = useState(false);
  const [databases, setDatabases] = useState(false);
  const [target, setTarget] = useState("");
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
        group: t("Verknüpfungen", "Shortcuts"),
        label: row.label,
        icon: <Icon size={16} aria-hidden />,
        row: newActionShortcut(action),
      });
    }
    choices.push({
      key: "page",
      group: t("Verknüpfungen", "Shortcuts"),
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
  const groups = [...new Set(found.map((c) => c.group))];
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
  const pick = (value: string) => {
    const chosen = parseTargetValue(value);
    if (chosen && chosen.kind !== "space" && chosen.kind !== "record") add(newPageShortcut(chosen.id, boot.workspace.id));
  };
  const title = list === "shortcuts" ? (picking ? t("Seite als Verknüpfung", "Page as a shortcut") : t("Verknüpfung hinzufügen", "Add shortcut")) : databases ? t("Datenbankansicht", "Database view") : t("Abschnitt hinzufügen", "Add section");
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      className="sidebar-add-dialog"
      onEscapeKeyDown={searchHoldsEscape}
      actions={
        picking ? (
          <>
            <button type="button" className="button" onClick={() => setPicking(false)}>
              {t("Zurück", "Back")}
            </button>
            <button type="button" className="button primary" disabled={!target || parseTargetValue(target)?.kind === "space"} onClick={() => pick(target)}>
              {t("Hinzufügen", "Add")}
            </button>
          </>
        ) : databases ? (
          <button type="button" className="button" onClick={() => setDatabases(false)}>
            {t("Zurück", "Back")}
          </button>
        ) : undefined
      }
    >
      {picking ? (
        <MoveTargetPicker options={options} value={target} onChange={setTarget} onConfirm={pick} workspaceId={boot.workspace.id} label={t("Seite suchen", "Search pages")} />
      ) : (
        <>
          <input
            className="input sidebar-add-search"
            type="search"
            autoFocus
            value={query}
            placeholder={t("Suchen …", "Search…")}
            aria-label={t("Suchen", "Search")}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && found[0] && !databases) {
                e.preventDefault();
                choose(found[0]);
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
            {!databases && groups.map((group) => (
              <div key={group} role="group" aria-label={group}>
                <div className="collection-nav-heading text-muted-foreground text-sm font-semibold">{group}</div>
                {found
                  .filter((c) => c.group === group)
                  .map((c) => (
                    <button key={c.key} type="button" className="favorite-nav flex justify-start sidebar-add-choice" data-add-choice={c.key} onClick={() => choose(c)}>
                      {c.icon}
                      <span>{c.label}</span>
                    </button>
                  ))}
              </div>
            ))}
          </div>
        </>
      )}
    </Modal>
  );
}
