// The shortcut rows at the top of a sidebar tab (modules/shared/sidebar-layout.ts):
// the places of the workspace – Home, Meetings, Inbox, My tasks, Library,
// New page … – each an icon and its name, shown only while that place is
// there for the person (shortcut-availability.ts). On the phone's
// compact drawer they are chips, without the places the bottom bar has.
import { useState, type ReactNode } from "react";
import { MagnifyingGlass, Sparkle, House, CalendarCheck, Books, Bell, CheckSquare, NotePencil, Notebook, Cards, Graph, Plus, SquaresFour, GearSix, type Icon } from "@phosphor-icons/react";
import { PageIcon } from "@/modules/ui/ui/ui";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import { LIBRARY_HOME } from "@/modules/document-model/library";
import { openModeOf } from "@/modules/settings-kit/open-place";
import { dueTasksLabel } from "@/modules/tasks/task-badge-label";
import { isShortcutAction, type ShortcutAction, type SidebarLayoutTab, type SidebarRow, type SidebarShortcut } from "@/modules/shared/sidebar-layout";
import type { ShellModel } from "../shell-model";
import { shortcutAvailability } from "./shortcut-availability";
import { runWorkspaceAction } from "../background-tasks";
import { AddRowButton, useRowEditing, type EditableRow } from "./sidebar-rows";
import { anchorOf, SidebarAddDialog, type AddAnchor } from "./sidebar-add-dialog";

type ShortcutRow = {
  label: string;
  icon: Icon;
  // There for the person now.
  shown: boolean;
  // Left out of the phone's chips (the bottom bar has it).
  inBar?: boolean;
  selected?: boolean;
  // A place that also opens in a new tab or frame (middle click, ⌘/Ctrl).
  place?: string;
  run: (e: React.MouseEvent) => void;
  aux?: (e: React.MouseEvent) => void;
  badges?: ReactNode;
};

// What each action is, opens, and when it shows.
export function useShortcutRows(shell: ShellModel) {
  "use no memo";
  const { addPageFlow, commands, core, env, frames, journalOpeners, navigation, newPageFlow, paletteHandle, places, prefs, sidePanels, sidebarModel, sidebarPlaces, sidebarTabState, view } = shell;
  const { boot, screen } = core;
  const { phone, t } = env;
  const { tabs } = frames;
  const { go, openLibraryHome } = navigation;
  const { libraryPlace } = places;
  const { featureShown, placeShown } = prefs;
  const { meetingsShown } = sidebarTabState;
  const { inboxAction } = sidebarPlaces;
  const { unreadNotifications } = sidebarModel;
  const { canCreate, hasLibrary } = view;
  // A place that opens here, or – asked for with the middle button or a
  // modifier – in a tab of its own.
  const opening = (place: string, here: () => void) => ({
    place,
    run: (e: React.MouseEvent) => {
      if (!(tabs.on && openModeOf(e) !== "here" && tabs.openPlace(place, openModeOf(e)))) here();
    },
    aux: (e: React.MouseEvent) => {
      if (e.button === 1 && tabs.on) tabs.openPlace(place, openModeOf(e));
    },
  });
  const libraryHome = screen === "library" && !libraryPlace;
  const shown = shortcutAvailability({ screen, canAsk: commands.canAsk, canCreate, meetings: meetingsShown, library: hasLibrary, flashcards: featureShown("flashcards"), placeShown });
  return {
    home: { label: t("Startseite", "Home"), icon: House, shown: shown.home, inBar: true, selected: screen === "home", ...opening("home", () => go("home")) },
    search: { label: t("Suchen", "Search"), icon: MagnifyingGlass, shown: shown.search, inBar: true, run: () => paletteHandle.openSearch() },
    ask: { label: t("KI fragen", "Ask AI"), icon: Sparkle, shown: shown.ask, run: () => sidePanels.openAsk("") },
    newPage: { label: t("Neue Seite", "New page"), icon: NotePencil, shown: shown.newPage, inBar: true, run: (e) => addPageFlow.newPageFromNavigation(e.shiftKey) },
    meetings: { label: t("Meetings", "Meetings"), icon: CalendarCheck, shown: shown.meetings, selected: screen === "meetings", run: () => go("meetings") },
    library: { label: t("Bibliothek", "Library"), icon: Books, shown: shown.library, selected: libraryHome, ...opening(LIBRARY_HOME, openLibraryHome) },
    inbox: {
      label: t("Posteingang", "Inbox"),
      icon: Bell,
      // On a larger screen the inbox is the bell in the sidebar's head
      // (a panel beside the sidebar); the phone keeps its row.
      shown: shown.inbox && phone,
      inBar: true,
      selected: screen === "inbox",
      run: inboxAction.onClick,
      badges: unreadNotifications > 0 && <span className="notification-count rounded-control">{unreadNotifications}</span>,
    },
    tasks: {
      label: t("Meine Aufgaben", "My tasks"),
      icon: CheckSquare,
      shown: shown.tasks,
      selected: screen === "tasks",
      ...opening("tasks", () => go("tasks")),
      badges: (
        <>
          {/* Given to me by others since I last opened My tasks (#208). */}
          {!!boot.newTasks && screen !== "tasks" && (
            <span
              className="notification-count rounded-control new-tasks"
              title={boot.newTasks === 1 ? t("1 neue Aufgabe für dich", "1 new task for you") : t(`${boot.newTasks} neue Aufgaben für dich`, `${boot.newTasks} new tasks for you`)}
              aria-label={boot.newTasks === 1 ? t("1 neue Aufgabe für dich", "1 new task for you") : t(`${boot.newTasks} neue Aufgaben für dich`, `${boot.newTasks} new tasks for you`)}
            >
              {boot.newTasks > 99 ? "99+" : boot.newTasks}
            </span>
          )}
          {/* Due today or overdue on the person's day; red while anything
              is overdue, the tooltip names both parts (#1112). */}
          {!!boot.dueTasks && (
            <span
              className={`notification-count rounded-control due-tasks${boot.overdueTasks ? " overdue" : ""}`}
              title={dueTasksLabel(boot.dueTasks, boot.overdueTasks || 0, t)}
              aria-label={dueTasksLabel(boot.dueTasks, boot.overdueTasks || 0, t)}
            >
              {boot.dueTasks > 99 ? "99+" : boot.dueTasks}
            </span>
          )}
        </>
      ),
    },
    journal: { label: t("Journal: Heute", "Journal: Today"), icon: Notebook, shown: shown.journal, run: () => journalOpeners.openLastJournalToday() },
    study: {
      label: t("Lernen", "Study"),
      icon: Cards,
      shown: shown.study,
      selected: screen === "study",
      run: () => go("study"),
    },
    graph: { label: t("Graph", "Graph"), icon: Graph, shown: shown.graph, selected: screen === "graph", run: () => go("graph") },
    templates: { label: t("Vorlagen", "Templates"), icon: SquaresFour, shown: shown.templates, run: () => newPageFlow.openTemplates() },
    settings: { label: t("Einstellungen", "Settings"), icon: GearSix, shown: shown.settings, selected: screen === "settings", run: () => go("settings") },
  } satisfies Record<ShortcutAction, ShortcutRow>;
}

// A tab's shortcut rows: the places (action shortcuts) and pages. Unknown
// actions and kinds (later versions) are kept in the layout and not shown;
// so is a page of another workspace or one the person cannot read (it is
// not among the readable pages loaded here). Each row can be edited
// (sidebar-rows.tsx); "+ Add shortcut" ends the list.
// `divider`: sections follow – a gap sets them apart, a line while the
// sidebar is customized.
export function SidebarShortcuts({ shell, tab, divider }: { shell: ShellModel; tab: SidebarLayoutTab; divider: boolean }) {
  "use no memo";
  const { core, frames, pageOpening, view } = shell;
  const { boot, pageId, screen } = core;
  const { tabs, setMobile } = frames;
  const { openPage } = pageOpening;
  const { t } = shell.env;
  const { chipNav } = shell.sidebarModel;
  const rows = useShortcutRows(shell);
  const [adding, setAdding] = useState<AddAnchor | null>(null);
  const pageOf = (shortcut: SidebarShortcut) => (shortcut.kind === "page" && shortcut.workspaceId === boot.workspace.id ? view.activePages.find((p) => p.id === shortcut.pageId) : undefined);
  const actionOf = (shortcut: SidebarShortcut) => (shortcut.kind === "action" && isShortcutAction(shortcut.action) ? shortcut.action : null);
  const shownRow = (shortcut: SidebarRow) => {
    const action = actionOf(shortcut);
    const row: ShortcutRow | null = action ? rows[action] : null;
    if (row) return row.shown && !(chipNav && row.inBar);
    return !!pageOf(shortcut);
  };
  const shown = tab.shortcuts.filter(shownRow);
  // The Home tab's own button opens the home page; without a tab row
  // (stacked, or Home the only tab) a Home row stands in for it.
  const homeRow = tab.kind === "home" && !shell.sidebarTabState.tabRowShown && rows.home.shown && !chipNav && !tab.shortcuts.some((shortcut) => actionOf(shortcut) === "home");
  const editable: EditableRow[] = shown.map((shortcut) => {
    const action = actionOf(shortcut);
    return { id: shortcut.id, kind: shortcut.kind, label: action ? rows[action].label : (pageOf(shortcut)?.title ?? "") };
  });
  const { editable: editableTab, customizing, listProps, rowProps, tools, rowMenu } = useRowEditing({ shell, tab, list: "shortcuts", rows: editable, shown: shownRow });
  return (
    <>
    {(shown.length > 0 || homeRow) && (
    <nav {...listProps} className={`main-nav sidebar-shortcuts${chipNav ? " drawer-chips" : ""}`} aria-label={t("Verknüpfungen", "Shortcuts")} data-sidebar-shortcuts="">
      {homeRow && (
        <button
          type="button"
          className={rows.home.selected ? "nav-tab selected" : "nav-tab"}
          aria-current={rows.home.selected ? "page" : undefined}
          data-shortcut="home"
          data-open-place=""
          onClick={rows.home.run}
          onAuxClick={rows.home.aux}
        >
          <House size={19} weight={rows.home.selected ? "fill" : "regular"} />
          <span className="main-nav-label overflow-hidden text-ellipsis whitespace-nowrap">{rows.home.label}</span>
        </button>
      )}
      {shown.map((shortcut) => {
        const page = pageOf(shortcut);
        if (page)
          return (
            <button
              key={shortcut.id}
              {...rowProps(shortcut.id)}
              type="button"
              className={pageId === page.id && screen === "page" ? "nav-tab selected" : "nav-tab"}
              aria-current={pageId === page.id && screen === "page" ? "page" : undefined}
              data-shortcut="page"
              data-prefetch-page={page.id}
              data-open-place=""
              onClick={(e) => {
                if (tabs.on && tabs.openPlace(`page=${page.id}`, openModeOf(e))) return;
                setMobile(false);
                runWorkspaceAction(openPage(page.id));
              }}
              onAuxClick={(e) => {
                if (e.button !== 1 || !tabs.on) return;
                e.preventDefault();
                tabs.openPlace(`page=${page.id}`, openModeOf(e));
              }}
            >
              <PageIcon name={shownPageIcon(page.icon, page.kind)} size={19} />
              <span className="main-nav-label overflow-hidden text-ellipsis whitespace-nowrap">{page.title || t("Ohne Titel", "Untitled")}</span>
            </button>
          );
        const action = actionOf(shortcut);
        const row: ShortcutRow | null = action ? rows[action] : null;
        if (!row) return null;
        const RowIcon = row.icon;
        return (
          <button
            key={shortcut.id}
            {...rowProps(shortcut.id)}
            type="button"
            className={row.selected ? "nav-tab selected" : "nav-tab"}
            aria-current={row.selected ? "page" : undefined}
            data-shortcut={action}
            data-open-place={row.place === undefined ? undefined : ""}
            onClick={row.run}
            onAuxClick={row.aux}
          >
            <RowIcon size={19} weight={row.selected && action === "home" ? "fill" : "regular"} />
            <span className="main-nav-label overflow-hidden text-ellipsis whitespace-nowrap">{row.label}</span>
            {row.badges}
          </button>
        );
      })}
      {tools}
    </nav>
    )}
    {rowMenu}
    {editableTab && customizing && (
    <AddRowButton label={t("Verknüpfung hinzufügen", "Add shortcut")} onClick={(e) => setAdding(anchorOf(e.currentTarget))}>
      <Plus size={15} aria-hidden />
    </AddRowButton>
    )}
    {adding && <SidebarAddDialog shell={shell} tab={tab} list="shortcuts" rows={rows} anchor={adding} onClose={() => setAdding(null)} />}
    {divider && <div className={customizing ? "sidebar-divider sidebar-divider-line" : "sidebar-divider"} aria-hidden="true" />}
    </>
  );
}
