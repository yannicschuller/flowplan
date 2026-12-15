import type { useT } from "@/modules/i18n/ui/i18n";
import type { PaletteOpenOptions } from "../command-palette";
import type { useKeyboardHints } from "@/modules/ui/keyboard-hints";
import type { Screen } from "../screen";
import type { useFrameTabs } from "../frame-tabs";
import { parseLibraryHash, LIBRARY_HOME } from "@/modules/document-model/library";
import type { WorkspacePlace } from "@/modules/workspaces/workspace-navigation";
import type { Bootstrap } from "@/modules/shared/types";
import { MagnifyingGlass, Sparkle, House, CalendarCheck, Books, Bell, CheckSquare } from "@phosphor-icons/react";
import { shortcutHint } from "@/modules/ui/keymap";
import { openModeOf } from "@/modules/settings-kit/open-place";
import { dueTasksLabel } from "@/modules/tasks/task-badge-label";
export function MainNav({
  chipNav,
  t,
  openSearch,
  keyHints,
  mac,
  canAsk,
  openAsk,
  screen,
  tabs,
  go,
  meetingsShown,
  hasLibrary,
  libraryPlace,
  openLibraryHome,
  inboxAction,
  unreadNotifications,
  placeShown,
  boot,
}: {
  chipNav: boolean;
  t: ReturnType<typeof useT>;
  openSearch: (options?: PaletteOpenOptions) => void;
  keyHints: ReturnType<typeof useKeyboardHints>;
  mac: boolean;
  canAsk: boolean;
  openAsk: (question: string) => void;
  screen: Screen;
  tabs: ReturnType<typeof useFrameTabs>;
  go: (s: Screen, keepNav?: boolean) => void;
  meetingsShown: boolean;
  hasLibrary: boolean;
  libraryPlace: ReturnType<typeof parseLibraryHash>;
  openLibraryHome: () => void;
  inboxAction: { "data-open-place": string; onClick: (e: React.MouseEvent) => void; onAuxClick: (e: React.MouseEvent) => boolean };
  unreadNotifications: number;
  placeShown: (place: WorkspacePlace | undefined) => boolean;
  boot: Bootstrap;
}) {
  return (
    <>
    <nav className={`main-nav${chipNav ? " drawer-chips" : ""}`} aria-label={t("Navigation", "Navigation")}>
      {!chipNav && (
        <button onClick={() => openSearch()}>
          <MagnifyingGlass size={19} />
          <span className="main-nav-label overflow-hidden text-ellipsis whitespace-nowrap">{t("Suchen", "Search")}</span>
          {keyHints.visible && shortcutHint("search", mac) && <span className="keycap">{shortcutHint("search", mac)}</span>}
        </button>
      )}
      {canAsk && (
        <button onClick={() => openAsk("")}>
          <Sparkle size={19} />
          <span className="main-nav-label overflow-hidden text-ellipsis whitespace-nowrap">{t("KI fragen", "Ask AI")}</span>
        </button>
      )}
      {!chipNav && (
        <button
          className={screen === "home" ? "nav-tab selected" : "nav-tab"} aria-current={screen === "home" ? "page" : undefined}
          data-open-place=""
          onClick={(e) => !(tabs.on && openModeOf(e) !== "here" && tabs.openPlace("home", openModeOf(e))) && go("home")}
          onAuxClick={(e) => e.button === 1 && tabs.on && tabs.openPlace("home", openModeOf(e))}
        >
          <House size={19} weight={screen === "home" ? "fill" : "regular"} />
          <span className="main-nav-label overflow-hidden text-ellipsis whitespace-nowrap">{t("Startseite", "Home")}</span>
        </button>
      )}
      {/* Scheduled meetings (#953): only while switched on. */}
      {meetingsShown && (
        <button className={screen === "meetings" ? "nav-tab selected" : "nav-tab"} aria-current={screen === "meetings" ? "page" : undefined} onClick={() => go("meetings")}>
          <CalendarCheck size={19} />
          <span className="main-nav-label overflow-hidden text-ellipsis whitespace-nowrap">{t("Meetings", "Meetings")}</span>
        </button>
      )}
      {/* The library (#329): only with a space shown as a library. */}
      {hasLibrary && (
        <button
          className={screen === "library" && !libraryPlace ? "selected" : ""}
          data-open-place=""
          aria-current={screen === "library" && !libraryPlace ? "page" : undefined}
          onClick={(e) => !(tabs.on && openModeOf(e) !== "here" && tabs.openPlace(LIBRARY_HOME, openModeOf(e))) && openLibraryHome()}
          onAuxClick={(e) => e.button === 1 && tabs.on && tabs.openPlace(LIBRARY_HOME, openModeOf(e))}
        >
          <Books size={19} />
          <span className="main-nav-label overflow-hidden text-ellipsis whitespace-nowrap">{t("Bibliothek", "Library")}</span>
        </button>
      )}
      {!chipNav && (
        <button
          className={screen === "inbox" ? "selected" : ""}
          aria-current={screen === "inbox" ? "page" : undefined}
          {...inboxAction}
        >
          <Bell size={19} />
          <span className="main-nav-label overflow-hidden text-ellipsis whitespace-nowrap">{t("Posteingang", "Inbox")}</span>
          {unreadNotifications > 0 && (
            <span className="notification-count rounded-control">
                {unreadNotifications}
            </span>
          )}
        </button>
      )}
      {/* Hidden by the workspace (#564) – while open, it stays. */}
      {(placeShown("tasks") || screen === "tasks") && (
      <button
        className={screen === "tasks" ? "selected" : ""}
        aria-current={screen === "tasks" ? "page" : undefined}
        data-open-place=""
        onClick={(e) => !(tabs.on && openModeOf(e) !== "here" && tabs.openPlace("tasks", openModeOf(e))) && go("tasks")}
        onAuxClick={(e) => e.button === 1 && tabs.on && tabs.openPlace("tasks", openModeOf(e))}
      >
        <CheckSquare size={19} />
        <span className="main-nav-label overflow-hidden text-ellipsis whitespace-nowrap">{t("Meine Aufgaben", "My tasks")}</span>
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
      </button>
      )}
    </nav>
    </>
  );
}
