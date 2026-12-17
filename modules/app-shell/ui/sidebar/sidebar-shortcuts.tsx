// The shortcut rows at the top of a sidebar tab (modules/shared/sidebar-layout.ts):
// the places of the workspace – Home, Meetings, Inbox, My tasks, Library,
// New page … – each an icon and its name, shown only while that place is
// there for the person (the same gates the navigation had). On the phone's
// compact drawer they are chips, without the places the bottom bar has.
import type { ReactNode } from "react";
import { MagnifyingGlass, Sparkle, House, CalendarCheck, Books, Bell, CheckSquare, NotePencil, Notebook, Cards, Graph, type Icon } from "@phosphor-icons/react";
import { LIBRARY_HOME } from "@/modules/document-model/library";
import { openModeOf } from "@/modules/settings-kit/open-place";
import { dueTasksLabel } from "@/modules/tasks/task-badge-label";
import { isShortcutAction, type ShortcutAction, type SidebarLayoutTab } from "@/modules/shared/sidebar-layout";
import type { ShellModel } from "../shell-model";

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
  const { addPageFlow, commands, core, env, frames, journalOpeners, navigation, paletteHandle, places, prefs, sidePanels, sidebarModel, sidebarPlaces, sidebarTabState, view } = shell;
  const { boot, screen } = core;
  const { t } = env;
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
  return {
    home: { label: t("Startseite", "Home"), icon: House, shown: true, inBar: true, selected: screen === "home", ...opening("home", () => go("home")) },
    search: { label: t("Suchen", "Search"), icon: MagnifyingGlass, shown: true, inBar: true, run: () => paletteHandle.openSearch() },
    ask: { label: t("KI fragen", "Ask AI"), icon: Sparkle, shown: commands.canAsk, run: () => sidePanels.openAsk("") },
    newPage: { label: t("Neue Seite", "New page"), icon: NotePencil, shown: canCreate, inBar: true, run: () => addPageFlow.newPageFromNavigation() },
    // Scheduled meetings (#953): only while switched on.
    meetings: { label: t("Meetings", "Meetings"), icon: CalendarCheck, shown: meetingsShown, selected: screen === "meetings", run: () => go("meetings") },
    // The library (#329): only with a space shown as a library.
    library: { label: t("Bibliothek", "Library"), icon: Books, shown: hasLibrary, selected: libraryHome, ...opening(LIBRARY_HOME, openLibraryHome) },
    inbox: {
      label: t("Posteingang", "Inbox"),
      icon: Bell,
      shown: true,
      inBar: true,
      selected: screen === "inbox",
      place: "inbox",
      run: inboxAction.onClick,
      aux: (e) => {
        inboxAction.onAuxClick(e);
      },
      badges: unreadNotifications > 0 && <span className="notification-count rounded-control">{unreadNotifications}</span>,
    },
    // Hidden by the workspace (#564) – while open, it stays.
    tasks: {
      label: t("Meine Aufgaben", "My tasks"),
      icon: CheckSquare,
      shown: placeShown("tasks") || screen === "tasks",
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
    journal: { label: t("Journal: Heute", "Journal: Today"), icon: Notebook, shown: placeShown("journal"), run: () => journalOpeners.openLastJournalToday() },
    study: {
      label: t("Lernen", "Study"),
      icon: Cards,
      shown: (featureShown("flashcards") && placeShown("study")) || screen === "study",
      selected: screen === "study",
      run: () => go("study"),
    },
    graph: { label: t("Graph", "Graph"), icon: Graph, shown: placeShown("graph") || screen === "graph", selected: screen === "graph", run: () => go("graph") },
  } satisfies Record<ShortcutAction, ShortcutRow>;
}

// A tab's shortcut rows. Unknown actions and page shortcuts (later
// versions) are kept in the layout and not shown here.
// `divider`: sections follow – a thin line sets them apart.
export function SidebarShortcuts({ shell, tab, divider }: { shell: ShellModel; tab: SidebarLayoutTab; divider: boolean }) {
  "use no memo";
  const { t } = shell.env;
  const { chipNav } = shell.sidebarModel;
  const rows = useShortcutRows(shell);
  const shown = tab.shortcuts.flatMap((shortcut) => {
    const action = shortcut.kind === "action" && isShortcutAction(shortcut.action) ? shortcut.action : null;
    const row: ShortcutRow | null = action ? rows[action] : null;
    return row && row.shown && !(chipNav && row.inBar) ? [{ id: shortcut.id, action, row }] : [];
  });
  if (!shown.length) return null;
  return (
    <>
    <nav className={`main-nav sidebar-shortcuts${chipNav ? " drawer-chips" : ""}`} aria-label={t("Verknüpfungen", "Shortcuts")} data-sidebar-shortcuts="">
      {shown.map(({ id, action, row }) => {
        const RowIcon = row.icon;
        return (
          <button
            key={id}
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
    </nav>
    {divider && <div className="sidebar-divider" role="separator" />}
    </>
  );
}
