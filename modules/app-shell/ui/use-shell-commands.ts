import { parsePageLocation } from "@/modules/ui/page-location";
import { feedbackEntries } from "./help-menu";
import { feedbackArea, type FeedbackContext } from "@/modules/app-shell/feedback";
import { clientDiagnostics, currentClientHints } from "@/modules/admin/diagnostics-text";
import { aiUsable } from "@/modules/ai/client";
import { lastViewTypeOf } from "@/modules/ui/ui/skeleton";
import { paletteActions } from "./palette-actions";
import type { AddPage } from "./new-page/use-add-page";
import type { PageDataState } from "./shell-data/use-page-data";
import type { ShellDialogs } from "./dialogs/use-shell-dialogs";
import type { DocListPlace } from "./use-doc-list-place";
import type { ShellEnvironment } from "./use-shell-environment";
import type { ShellFrames } from "./frames/use-shell-frames";
import type { JournalOpeners } from "./journal/use-journal-openers";
import type { Navigation } from "./navigation/use-navigation";
import type { NewPageFlow } from "./new-page/use-new-page-flow";
import type { PageOpening } from "./navigation/use-open-page";
import type { OpenPageView } from "./page-view/use-open-page-view";
import type { Places } from "./navigation/use-places";
import type { ShellPreferences } from "./preferences/use-shell-preferences";
import type { ShortcutState } from "./shortcuts/use-shortcut-state";
import type { SidePanels } from "./page-view/use-side-panels";
import type { SidebarTabsState } from "./sidebar/use-sidebar-tabs";
import type { WorkspaceView } from "./shell-data/use-workspace-view";
export function useShellCommands({ addPageFlow, core, dialogs, docListPlace, env, frames, journalOpeners, navigation, newPageFlow, pageOpening, pageView, places, prefs, shortcutState, sidePanels, sidebarTabState, view }: { addPageFlow: AddPage; core: PageDataState; dialogs: ShellDialogs; docListPlace: DocListPlace; env: ShellEnvironment; frames: ShellFrames; journalOpeners: JournalOpeners; navigation: Navigation; newPageFlow: NewPageFlow; pageOpening: PageOpening; pageView: OpenPageView; places: Places; prefs: ShellPreferences; shortcutState: ShortcutState; sidePanels: SidePanels; sidebarTabState: SidebarTabsState; view: WorkspaceView }) {
  "use no memo";
  const { addPage } = addPageFlow;
  const { act, boot, data, mutate, screen } = core;
  const { setAiCards, setCapture, setCustomizeHome, setFind, setFocusMode, setHistory, setImportWizard, setNewWorkspace, setOnboarding, setOnboardingStep, setPageExport, setPageQr, setShare, setSourcePage, setStudyDeck } = dialogs;
  const { toggleDocList } = docListPlace;
  const { t } = env;
  const { commandTab, docList, tabs, toPlace, toggleCollapsed, wide } = frames;
  const { journalsByUse, openJournalToday, toggleTodayFavorite } = journalOpeners;
  const { besideRoom, go, newCollection, openLibraryHome, openPageAs, openSplit } = navigation;
  const { openTemplates } = newPageFlow;
  const { openPage } = pageOpening;
  const { canRead, openSplitSearch, reading, presentDisplays, splitShown, startPresentation, toggleReading } = pageView;
  const { setPlanning } = places;
  const { commentsShown, dark, featureShown, placeShown, toggleTheme, uiAi } = prefs;
  const { printOpenPage, setShortcuts } = shortcutState;
  const { openAsk, showCommentsPanel } = sidePanels;
  const { chatShown, mailShown, meetingsShown } = sidebarTabState;
  const { hasLibrary, todayJournal } = view;
  // Commands for the quick search ("> …" or matching words): built only
  // while the palette is open and asks for them, not on every render of
  // the workspace (modules/app-shell/ui/command-palette.tsx, #610).
  const canAsk = aiUsable(uiAi, "ask");
  // "Feedback" (#846, modules/app-shell/feedback.ts): what the report says about where it
  // comes from – the version, browser and system, the kind of page; read
  // when the entries are built, never a title, an id or an address.
  const feedbackContext = (): FeedbackContext => {
    const client = clientDiagnostics(currentClientHints());
    const shown = screen === "page" ? data?.page : undefined;
    const record = typeof location === "undefined" ? false : !!parsePageLocation(location.hash.slice(1))?.rowId;
    return {
      version: boot.instance?.about?.version ?? "",
      channel: boot.instance?.about?.channel ?? "",
      commit: boot.instance?.about?.commit ?? "",
      browser: client.app ? [client.app, client.browser].filter(Boolean).join(", ") : [client.browser, client.device].filter(Boolean).join(", "),
      os: client.os,
      area: feedbackArea({ screen, pageKind: shown?.kind, viewType: shown?.kind === "database" ? lastViewTypeOf(shown.id) : undefined, record }),
    };
  };
  const feedback = () => feedbackEntries(boot.instance?.feedback, feedbackContext, t);
  const { paletteCommands, runPaletteCommand, openPaletteHit } = paletteActions({
    screen,
    data,
    t,
    addPage,
    newCollection,
    setCapture,
    journalsByUse,
    openJournalToday,
    boot,
    setFind,
    setOnboardingStep,
    setOnboarding,
    mutate,
    openTemplates,
    setImportWizard,
    go,
    setCustomizeHome,
    chatShown,
    mailShown,
    meetingsShown,
    setPlanning,
    hasLibrary,
    openLibraryHome,
    setStudyDeck,
    uiAi,
    featureShown,
    setAiCards,
    setNewWorkspace,
    setShortcuts,
    feedback,
    toPlace,
    dark,
    toggleTheme,
    toggleCollapsed,
    docList,
    toggleDocList,
    wide,
    splitShown,
    tabs,
    openSplitSearch,
    setFocusMode,
    canRead,
    reading,
    toggleReading,
    act,
    todayJournal,
    toggleTodayFavorite,
    commentsShown,
    showCommentsPanel,
    setPageExport,
    printOpenPage,
    setPageQr,
    startPresentation,
    presentDisplays,
    setSourcePage,
    setHistory,
    setShare,
    canAsk,
    openAsk,
    placeShown,
    commandTab,
    openSplit,
    besideRoom,
    openPageAs,
    openPage,
  });
  return { canAsk, feedback, paletteCommands, runPaletteCommand, openPaletteHit };
}
export type ShellCommands = ReturnType<typeof useShellCommands>;
