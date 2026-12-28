"use client";
declare global {
  interface Window { __flowplanWorkspaceRenders?: number }
}

import { WorkspaceQueryScope } from "@/modules/ui/ui/query-boundary";
import { InstanceBanners } from "@/modules/admin/ui/instance-banners";
import { MaintenanceBanner } from "@/modules/admin/ui/maintenance-banner";
import { LimitsNotice } from "@/modules/admin/ui/limits-notice";
import { UnconfirmedDeletionNotice } from "@/modules/auth/ui/unconfirmed-deletion-notice";
import { OpenInApp } from "@/modules/mobile/ui/open-in-app";
import { TabBar, boxVars } from "./frame-tabs";
import { ActivityPing } from "@/modules/auth/ui/activity-ping";
import { TagOptionsContext } from "@/modules/document-model/ui/tag-options-context";
import { DatabaseLabelsContext } from "@/modules/database-model/ui/database-picker";
import { contextOf } from "@/modules/document-model/page-properties";
import { AiProvider } from "@/modules/ui/ui/ai-context";
import { navDrawerShown, showNavDrawer, subscribeNavDrawer } from "../nav-drawer";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useCallback, useMemo, useRef } from "react";
import { useSettingsDialogOpen } from "@/modules/settings-kit/ui/settings-frame";
import { StepDescribeProvider } from "@/modules/settings-kit/ui/history-buttons";
import { e2eBuild } from "@/modules/platform/e2e-build";
import { clearAccountData } from "@/modules/auth/ui/sign-out";
// The hosts and their slots, for the feature files that show a host (loadHost).
import "@/modules/app-shell/ui/host-registration";
import { DocumentList } from "./document-list";
import { FocusBar } from "@/modules/documents/ui/focus-bar";
import { PersonalFontStyle } from "@/modules/appearance/ui/personal-font-style";
import { TextSizeStyle } from "@/modules/appearance/ui/text-size-style";
import { WorkspaceThemeStyle } from "@/modules/appearance/ui/workspace-theme-style";
import { WorkspaceFavicon } from "@/modules/appearance/ui/workspace-favicon";
import { DocumentTitle } from "./document-title";
import { motionAttribute } from "@/modules/shared/motion-pref";
import { cornersAttribute } from "@/modules/shared/corners-pref";
import { OpenAsMenu } from "@/modules/databases/ui/open-as-menu";
// "Du bist in einem Anruf auf einem anderen Gerät" (#1126).
import { OtherDeviceCall } from "@/modules/calls/ui/other-device-call";
import {
  CenterPage,
  DesktopIdentity,
  PresentHost,
  Presentation,
  UiThemeStyle,
} from "./lazy-views";
import { FlowletEditorHost } from "@/modules/flowlets/ui/flowlet-editor-host";
import { showOnDisplay } from "@/modules/ui/ui/show-on-display";
import type { WorkspaceAppProps } from "./workspace-app-props";
import { useDocListPlace } from "./use-doc-list-place";
import { usePageSelection } from "./page-selection/use-page-selection";
import { useShellEnvironment } from "./use-shell-environment";
import { usePageData } from "./shell-data/use-page-data";
import { useShortcutState } from "./shortcuts/use-shortcut-state";
import { useNewPageDraft } from "./new-page/use-new-page-draft";
import { useTreeUi } from "./sidebar/use-tree-ui";
import { InboxPanel } from "./inbox-panel";
import { useShellDialogs } from "./dialogs/use-shell-dialogs";
import { useShellPreferences } from "./preferences/use-shell-preferences";
import { useShellFrames } from "./frames/use-shell-frames";
import { useSelectionState } from "./page-selection/use-selection-state";
import { useTreeHandle } from "./sidebar/use-tree-handle";
import { usePlaces } from "./navigation/use-places";
import { usePaletteHandle } from "./use-palette-handle";
import { useNewPageFlow } from "./new-page/use-new-page-flow";
import { useWorkspaceServices } from "./shell-data/use-workspace-services";
import { useAppChrome } from "./frames/use-app-chrome";
import { useDialogEvents } from "./dialogs/use-dialog-events";
import { useGettingStarted } from "./preferences/use-getting-started";
import { useJournalDay } from "./journal/use-journal-day";
import { useProtectedPages } from "./shell-data/use-protected-pages";
import { useUndo } from "./shell-data/use-undo";
import { useTaskDay } from "./shell-data/use-task-day";
import { useTitleFocus } from "./new-page/use-title-focus";
import { useSidebarTabs } from "./sidebar/use-sidebar-tabs";
import { useOpenPage } from "./navigation/use-open-page";
import { useNavigation } from "./navigation/use-navigation";
import { useAddressNavigation } from "./navigation/use-address-navigation";
import { useOfflineSetup } from "./shell-data/use-offline-setup";
import { useLiveSignals } from "./shell-data/use-live-signals";
import { useOpenPageView } from "./page-view/use-open-page-view";
import { useSidePanels } from "./page-view/use-side-panels";
import { usePaneChrome } from "./frames/use-pane-chrome";
import { useWorkspaceView } from "./shell-data/use-workspace-view";
import { useSpaceOrder } from "./sidebar/use-space-order";
import { useTreeFolds } from "./sidebar/use-tree-folds";
import { useSidebarPlaces } from "./sidebar/use-sidebar-places";
import { useJournalOpeners } from "./journal/use-journal-openers";
import { usePreloadOpening } from "./shell-data/use-preload-opening";
import { useTreeBranch } from "./sidebar/use-tree-branch";
import { useAddPage } from "./new-page/use-add-page";
import { useTreeDrag } from "./sidebar/use-tree-drag";
import { useSpaceTree } from "./sidebar/use-space-tree";
import { useShellCommands } from "./use-shell-commands";
import { useSidebarModel } from "./sidebar/use-sidebar-model";
import { useShortcuts } from "./shortcuts/use-shortcuts";
import type { RenderReads, ShellModel } from "./shell-model";
import { ShellTopBar } from "./top-bar/shell-top-bar";
import { ShellSidebar } from "./sidebar/shell-sidebar";
import { PageDialogs } from "./dialogs/page-dialogs";
import { NewPageDialogs } from "./new-page/new-page-dialogs";
import { WorkspaceDialogs } from "./dialogs/workspace-dialogs";
import { SplitFrames } from "./frames/split-frames";
import { ShellScreens } from "./page-view/shell-screens";


export default function WorkspaceApp(props: WorkspaceAppProps) {
  "use no memo";
  const { maintenance = null } = props;
  const shortcutState = useShortcutState();
  const { toggleReadingRef, shortcutRef, printOpenPageRef, favoriteOpenersRef } = shortcutState;
  const env = useShellEnvironment({ props });
  const { t, phone, locale, clock } = env;
  // The browser specs' build only (modules/platform/e2e-build.ts): how often the
  // workspace rendered, so tests/browser/search.spec.ts can assert that the
  // quick search opens and filters without it (#610).
  const shellRef = useRef<HTMLDivElement>(null);
  useLayoutSync(() => {
    const shell = shellRef.current;
    const apply = () => {
      if (!shell) return;
      if (navDrawerShown()) shell.dataset.nav = "open";
      else delete shell.dataset.nav;
    };
    apply();
    const unsubscribe = subscribeNavDrawer(apply);
    return () => {
      unsubscribe();
      showNavDrawer(false);
    };
  }, []);
  const countWorkspaceRender = (node: HTMLDivElement | null) => {
    shellRef.current = node;
    if (!node) return;
    window.__flowplanWorkspaceRenders = (window.__flowplanWorkspaceRenders ?? 0) + 1;
  };
  const core = usePageData({ env, props });
  const { setBoot, pageId, screen, missingPage, signedOut, busy, refreshRef, offlineQueue, boot, data, currentWorkspace, screenRef, notify, notifyError, readHtml, refresh, refreshInBackground, dataRef, missingRef, bootRef, busyRef, undoRef, act, visitedPage, setVisitedPage } = core;
  const dialogs = useShellDialogs({ props });
  const { ask, setToRecords, onboarding, focusMode, setFocusMode } = dialogs;
  const treeUi = useTreeUi();
  const newPageDraft = useNewPageDraft({ props });
  const prefs = useShellPreferences({ core, env });
  const { commentsShown, commentsShownRef, uiAi, motion, corners, textSize, allPagesWide } = prefs;
  commentsShownRef.current = commentsShown;
  const preload = usePreloadOpening({ core });
  const frames = useShellFrames({ core, props });
  const { mobile, setMobile, desktopCollapsed, sidebarWidth, askWidth, askPinned, docList, setDocList, docListWidth, setDocListWidth, overlayWidth, askNarrowWindow, presenting, setPresenting, wide, newTabSearch, tabs, splitRow, wideRef, presentingRef, mainRef } = frames;
  wideRef.current = wide;
  presentingRef.current = !!presenting;
  const selection = useSelectionState();
  const { selectedPages, setSelectedPages, setSelecting, bulkDialog, setBulkDialog, bulkTarget, setBulkTarget, bulkAsRecords, bulkBusy, setBulkBusy, setMetaMove, lastSelected } = selection;
  const treeHandle = useTreeHandle({ frames });
  const { treeHandleDropRef } = treeHandle;
  const newPageFlow = useNewPageFlow({ core, newPageDraft });
  const places = usePlaces();
  const { openPageRef } = places;
  const paletteHandle = usePaletteHandle();
  const { openSearch } = paletteHandle;
  // A new tab (#444): the quick search; the page picked opens in a new tab
  // of that frame. Nothing is opened before, so Esc leaves the tabs alone.
  newTabSearch.current = (frame: number) => openSearch({ split: false, tab: frame });
  // Navigation sets currentId and screenRef before a transition draws its
  // target. During hydration React can retry the old Home render while the
  // page request is in flight. Copying that render into the refs would
  // discard the answer even though the address still names the same page.
  currentWorkspace.current = boot.workspace.id;
  const services = useWorkspaceServices({ core, env, props });
  const { cachePolicy } = services;
  // The tags for multi-selects with the workspace's tags as options (#79):
  // those of the open database's context – the workspace's and its space's
  // (#136).
  const openPageSpace = data?.page.space_id;
  const tagOptions = useMemo(() => ({ tags: contextOf(boot.taxonomy?.tags ?? [], openPageSpace), createTags: !!boot.taxonomy?.createTags }), [boot.taxonomy, openPageSpace]);
  refreshRef.current = refresh;
  dataRef.current = data;
  missingRef.current = missingPage;
  bootRef.current = boot;
  busyRef.current = busy;
  useAppChrome({ env, frames, shortcutState });
  useDialogEvents({ core, dialogs, prefs, shortcutState });
  const startChecklist = useGettingStarted({ core });
  const journalDay = useJournalDay({ core, env, places });
  const { localeRef, flushOfflineDay, flushOfflineDayRef } = journalDay;
  localeRef.current = locale;
  flushOfflineDayRef.current = flushOfflineDay;
  const protectedPages = useProtectedPages({ core });
  const undo = useUndo({ core, places });
  const { runUndo } = undo;
  undoRef.current = runUndo;
  const titleFocus = useTitleFocus({ core });
  const { shownPage } = titleFocus;
  const taskDay = useTaskDay({ core });
  if (visitedPage !== shownPage) {
    setVisitedPage(shownPage);
    if (shownPage && screenRef.current === "page")
      setBoot((b) => ({
        ...b,
        recentVisits: [
          { pageId: shownPage, seenAt: Date.now() },
          ...(b.recentVisits || []).filter((v) => v.pageId !== shownPage),
        ].slice(0, 8),
      }));
  }
  const pageOpening = useOpenPage({ core, dialogs, env, frames, journalDay, newPageDraft, places });
  const { openedLocal, openPage } = pageOpening;
  openPageRef.current = openPage;
  const navigation = useNavigation({ core, dialogs, env, frames, pageOpening, places });
  const { tabsRef, besideRoom, centerId, setCenterId, centerFocusBack, openPageAs, openAsMenu, setOpenAsMenu, shownLook } = navigation;
  tabsRef.current = tabs;
  const sidebarTabState = useSidebarTabs({ core, env, frames, places, prefs, treeUi });
  const addressNav = useAddressNavigation({ core, dialogs, env, frames, navigation, newPageDraft, newPageFlow, pageOpening, paletteHandle, places, prefs, props, shortcutState, sidebarTabState });
  const { switching } = addressNav;
  const offlineSetup = useOfflineSetup({ core });
  const { offlineCopy, appOfflineNotice, identityRail } = offlineSetup;
  useLiveSignals({ core, taskDay });
  const pageView = useOpenPageView({ core, env, frames, paletteHandle, prefs, shortcutState });
  const { presentDisplays, toggleReading, splitShown, tabBars } = pageView;
  toggleReadingRef.current = toggleReading;
  const sidePanels = useSidePanels({ dialogs, frames, paletteHandle, prefs });
  const { askRef, dock } = sidePanels;
  askRef.current = ask;
  const paneChrome = usePaneChrome({ core, frames, places });
  const { keyboardOpen, mainScroll } = paneChrome;
  const view = useWorkspaceView({ core, dialogs, env, pageView, places });
  const { browserTabTitle, activePages, databaseLabels, treeIndex, recordItems, canCreate, encryptedSpaces } = view;
  const spaceOrder = useSpaceOrder({ core, env, treeUi });
  const revealedRecords = useMemo(() => {
    const out = new Set<string>();
    if (screen !== "page" || !pageId) return out;
    const byId = new Map(boot.pages.map((p) => [p.id, p]));
    for (let at = byId.get(pageId), n = 0; at && n < 64; at = at.parent_id ? byId.get(at.parent_id) : undefined, n++)
      if (at.parent_row_id && at.parent_id) out.add(`${at.parent_id}:${at.parent_row_id}`);
    return out;
  }, [boot.pages, screen, pageId]);
  const treeFolds = useTreeFolds({ core, env, view, revealedRecords });
  const sidebarPlaces = useSidebarPlaces({ core, dialogs, env, frames, navigation, places, prefs, sidebarTabState, view });
  const treeBranchState = useTreeBranch({ core, env, preload, spaceOrder, treeFolds, treeUi, view });
  const { branchPage, branchRef } = treeBranchState;
  branchRef.current = branchPage ? branchPage.id : null;
  const addPageFlow = useAddPage({ core, dialogs, env, frames, newPageDraft, newPageFlow, pageOpening, titleFocus, treeBranchState, treeFolds, view });
  const { addPage, subPageImpl, subPageCreator } = addPageFlow;
  subPageImpl.current = subPageCreator;
  const pageSelection = usePageSelection({
    screen,
    pageId,
    treeRoot: treeUi.treeRoot,
    treeIndex,
    setSelectedPages,
    lastSelected,
    boot,
    setSelecting,
    t,
    selectedPages,
    bulkTarget,
    activePages,
    canCreate,
    bulkBusy,
    notify,
    notifyError,
    setMetaMove,
    bulkDialog,
    recordItems,
    setBulkTarget,
    bulkAsRecords,
    setBulkDialog,
    setToRecords,
    setBulkBusy,
    act,
  });
  const treeDrag = useTreeDrag({ core, dialogs, env, pageSelection, selection, treeBranchState, treeFolds, treeHandle, treeUi, view });
  const { dropTreeHandle, recordDropRef, dropRecord } = treeDrag;
  treeHandleDropRef.current = dropTreeHandle;
  recordDropRef.current = dropRecord;
  const journalOpeners = useJournalOpeners({ core, env, frames, journalDay, pageOpening, view });
  const { favoriteOpeners } = journalOpeners;
  favoriteOpenersRef.current = favoriteOpeners;
  const docListPlace = useDocListPlace({ boot, mobile, screen, pageId, activePages, docList, setDocList, setMobile, phone, t, tabs, openPage });
  const { setDocListScreen, docIndex, docPlace, toggleDocList, docListShown, docPlaceInfo, openFromList, auxOpenFromList } = docListPlace;
  const spaceTree = useSpaceTree({ addPageFlow, core, dialogs, env, frames, journalOpeners, offlineSetup, pageOpening, pageSelection, places, prefs, selection, sidebarTabState, spaceOrder, treeBranchState, treeDrag, treeFolds, treeHandle, treeUi, view });
  const commands = useShellCommands({ addPageFlow, core, dialogs, docListPlace, env, frames, journalOpeners, navigation, newPageFlow, pageOpening, pageView, places, prefs, shortcutState, sidePanels, sidebarTabState, view });
  const { canAsk } = commands;
  const sidebarModel = useSidebarModel({ addPageFlow, addressNav, commands, core, dialogs, env, frames, journalOpeners, navigation, newPageFlow, pageOpening, paletteHandle, prefs, shortcutState, treeDrag, treeFolds, treeUi, view });
  const shortcutActions = useShortcuts({ core, dialogs, docListPlace, env, frames, journalOpeners, navigation, newPageDraft, pageView, paletteHandle, places, prefs, shortcutState, sidePanels, view });
  const { runShortcut, printOpenPageNow, describeTab, describeStep } = shortcutActions;
  // describeStep, stable for the records' "Zurück zu …" (#1200).
  const describeStepRef = useRef(describeStep);
  describeStepRef.current = describeStep;
  const describePlace = useCallback((hash: string) => describeStepRef.current(hash), []);
  shortcutRef.current = runShortcut;
  printOpenPageRef.current = printOpenPageNow;
  const settingsDialog = useSettingsDialogOpen(screen === "settings");
  const atRender: RenderReads = { openedLocally: !!data && openedLocal.current.has(data.page.id), branchId: branchRef.current };
  const shell: ShellModel = { atRender, props, env, core, shortcutState, newPageDraft, treeUi, dialogs, prefs, frames, selection, treeHandle, places, paletteHandle, newPageFlow, services, startChecklist, journalDay, protectedPages, undo, taskDay, titleFocus, sidebarTabState, pageOpening, navigation, addressNav, offlineSetup, pageView, sidePanels, paneChrome, view, spaceOrder, treeFolds, sidebarPlaces, journalOpeners, preload, treeBranchState, addPageFlow, pageSelection, docListPlace, treeDrag, spaceTree, commands, sidebarModel, shortcutActions };
  return (
    <WorkspaceQueryScope value={boot.workspace.id}>
    <AiProvider status={uiAi || null} workspaceId={boot.workspace.id}>
    <TagOptionsContext.Provider value={tagOptions}>
    <DatabaseLabelsContext.Provider value={databaseLabels}>
    <StepDescribeProvider value={describePlace}>
    {identityRail && <DesktopIdentity workspace={boot.workspace} accent={boot.uiTheme?.theme ? boot.uiTheme.theme.tokens.colors.light.accent : shownLook?.theme?.accent} />}
    <div
      ref={e2eBuild ? countWorkspaceRender : shellRef}
      data-motion={motionAttribute(motion)}
      data-corners={cornersAttribute(corners)}
      className={`app-shell ${mobile ? "nav-open" : ""} ${desktopCollapsed ? "desktop-collapsed" : ""}${focusMode && screen === "page" ? " focus-mode" : ""}${keyboardOpen ? " keyboard-open" : ""}${ask && canAsk && !(focusMode && screen === "page") ? (askNarrowWindow && !askPinned ? " ask-overlay" : " ask-open") : ""}${dock?.docked ? " side-dock-open" : ""}${docList && !phone && docPlace && !(focusMode && screen === "page") ? " doclist-open" : ""}`}
      style={
        sidebarWidth || askWidth || overlayWidth || dock || docListWidth
          ? ({
              ...(!!dock && { "--side-dock-width": `${dock.width}px` }),
              ...(!!docListWidth && { "--doclist-width": `${docListWidth}px` }),
              ...(!!sidebarWidth && { "--sidebar-width": `${sidebarWidth}px` }),
              ...(!!askWidth && { "--ask-width": `${askWidth}px` }),
              ...(!!overlayWidth && { "--overlay-width": `${overlayWidth}px` }),
            } )
          : undefined
      }
      inert={switching || !!presenting || settingsDialog}
      aria-busy={switching}
    >
      {!signedOut && <ActivityPing userId={boot.user.id} workspaceId={boot.workspace.id} />}
      {/* The workspace's look (#196), unless this person chose Flowplan's own or their own colours (#796). */}
      {/* A theme (docs/specs/themes.md) brings its own colours and typefaces instead. */}
      <WorkspaceThemeStyle look={boot.uiTheme?.theme ? null : shownLook} />
      {boot.uiTheme?.theme && <UiThemeStyle theme={boot.uiTheme.theme} fonts={boot.uiTheme.fonts} />}
      <WorkspaceFavicon theme={boot.uiTheme?.theme ? { accent: boot.uiTheme.theme.tokens.colors.light.accent } : shownLook?.theme} icon={boot.branding?.icons} />
      {/* The tab's title: what is open (#1083). */}
      <DocumentTitle title={browserTabTitle} />
      {/* This person's typeface (#512), over the look's interface font. */}
      <PersonalFontStyle font={boot.uiFont} />
      {/* This person's text size (#857) for pages, records, comments and the interface. */}
      <TextSizeStyle size={textSize} type={boot.uiTheme?.theme?.tokens.type} />
      {focusMode && screen === "page" && data && (
        <FocusBar
          pageId={data.page.id}
          html={readHtml}
          onClose={() => setFocusMode(false)}
        />
      )}
      {/* The first Tab stop jumps over the sidebar; no hash change, so the
          router stays out of it. */}
      <a
        className="skip-link position-fixed top-fixed-8 left-fixed-8 z-60 p-[theme(--spacing-fixed-8)_theme(--spacing-fixed-14)] [font-weight:600] [text-decoration:none]"
        href="#main-content"
        onClick={(e) => {
          e.preventDefault();
          mainRef.current?.focus();
        }}
      >
        {t("Zum Inhalt", "Skip to content")}
      </a>
      <button
        className="mobile-scrim"
        aria-label={t("Navigation schließen", "Close navigation")}
        onClick={() => setMobile(false)}
      />
      <ShellSidebar shell={shell} />
      {docListShown && docPlace && (
        <DocumentList
          place={docPlace}
          placeTitle={docPlaceInfo.title}
          placeIcon={docPlaceInfo.icon}
          index={docIndex}
          encryptedSpaces={encryptedSpaces}
          currentId={screen === "page" ? pageId : null}
          clock={clock}
          screen={phone}
          width={docListWidth}
          onWidth={setDocListWidth}
          onOpen={openFromList}
          onAuxOpen={auxOpenFromList}
          onOpenPlace={docPlace.kind === "page" ? (e) => openFromList(e, docPlace.id) : undefined}
          onBack={
            phone
              ? () => {
                  setDocListScreen(false);
                  setMobile(true);
                }
              : undefined
          }
          onClose={toggleDocList}
        />
      )}
      <main className="main" id="main-content" tabIndex={-1} ref={mainRef} inert={mobile || (phone && docListShown)}>
        <InboxPanel shell={shell} />
        {boot.user.demo && (
          <div className="demo-banner flex-wrap items-center gap-[theme(--spacing-fixed-10)_theme(--spacing-fixed-14)] [background:var(--blue-light)] [border-bottom:theme(--spacing-fixed-1)_solid_color-mix(in_srgb,_var(--blue)_25%,_var(--border))] [font-size:var(--text-md)]" role="note">
            <span>
              <strong>{t("Demo", "Demo")}</strong> {t("– probier alles aus. Dein Arbeitsbereich wird gelöscht, sobald du die Demo beendest oder 45 Minuten nichts tust.", "– try everything. Your workspace is deleted as soon as you end the demo or do nothing for 45 minutes.")}
            </span>
            <a className="button primary" href="/api/auth/login?register=1">
              {t("Registrieren", "Sign up")}
            </a>
            <button
              type="button"
              className="button"
              onClick={async () => {
                try {
                  await clearAccountData();
                  await fetch("/api/auth/trial-end", { method: "POST" });
                  location.assign("/");
                } catch (error) {
                  notifyError(error);
                }
              }}
            >
              {t("Demo beenden", "End demo")}
            </button>
          </div>
        )}
        {boot.instance?.announcement && (
          <div className="instance-announcement [background:var(--blue-light)] text-foreground [font-size:var(--text-md)] [border-bottom:theme(--spacing-fixed-1)_solid_var(--border)]" role="note">
            {boot.instance.announcement}
          </div>
        )}
        <MaintenanceBanner initial={maintenance} />
        {!signedOut && <OtherDeviceCall workspaceId={boot.workspace.id} self={{ id: boot.user.id, name: boot.user.name }} />}
        <InstanceBanners initial={boot.instance?.banners || []} />
        {/* "In der App öffnen" where the person uses the app (#972). */}
        <OpenInApp paused={onboarding} />
        {/* Storage or the AI quota at 80 % / 100 % (Speicher & KI). */}
        <LimitsNotice boot={boot} />
        {/* Marked for deletion, address unconfirmed (#436). */}
        {boot.pendingDeletion && <UnconfirmedDeletionNotice due={boot.pendingDeletion.due} />}
        {offlineCopy.note}
        {appOfflineNotice}
        {signedOut && (
          <div className="offline-banner [font-size:var(--text-md)] signed-out-banner" role="alert">
            {t("Du wurdest abgemeldet – melde dich erneut an, um deine Änderungen zu behalten.", "You were signed out – sign in again to keep your changes.")}{" "}
            {/* The same address again: "/" shows the sign-in page and returns here. */}
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                location.reload();
              }}
            >
              {t("Anmelden", "Sign in")}
            </a>
          </div>
        )}
        <ShellTopBar shell={shell} />
        {/* Split view (#993): the main frame and up to three more, each
            placed by the split tree (tabs.boxes) – as siblings, so a frame
            stays mounted while the tree around it changes. */}
        <div className={`split-row${splitShown ? " split-active split-tree" : ""}`} ref={splitRow}>
          <div
            className={`split-primary${splitShown && (tabs.boxes.get(0)?.h ?? 1) < 0.999 ? " split-short" : ""}`}
            data-split-frame="0"
            style={splitShown && tabs.boxes.get(0) ? boxVars(tabs.boxes.get(0)!) : undefined}
          >
        {tabBars && tabs.layout && (
          <TabBar
            tabs={tabs}
            frame={tabs.layout.frames[0]}
            index={0}
            frames={splitShown ? tabs.shown.length : 1}
            focused={tabs.focused === 0}
            wide={wide}
            describe={describeTab}
            panelId="frame-panel-0"
          />
        )}
        <div
          className="main-scroll"
          ref={mainScroll}
          id="frame-panel-0"
          role={tabBars ? "tabpanel" : undefined}
          aria-labelledby={tabBars && tabs.layout ? `tab-${tabs.layout.frames[0].active}` : undefined}
        >
          <ShellScreens shell={shell} settingsDialog={settingsDialog} />
        </div>
          </div>
          <SplitFrames shell={shell} />
        </div>
      </main>
      <WorkspaceDialogs shell={shell} />
      <NewPageDialogs shell={shell} />
      <PageDialogs shell={shell} />
    </div>
    {centerId && activePages.some((p) => p.id === centerId) && (
      <CenterPage
        key={centerId}
        pageId={centerId}
        title={activePages.find((p) => p.id === centerId)?.title || ""}
        onClose={() => setCenterId(null)}
        onCloseAutoFocus={centerFocusBack}
        onOpenFull={() => openPageAs(centerId, "full")}
        onOpenBeside={besideRoom ? () => openPageAs(centerId, "side") : undefined}
        userId={boot.user.id}
        userName={boot.user.name}
        demo={!!boot.user.demo}
        pages={activePages}
        members={boot.members}
        ai={uiAi}
        transcription={!!boot.instance?.transcription}
        onOpenPage={(id) => setCenterId(id)}
        taxonomy={boot.taxonomy}
        spaces={boot.spaces}
        recordParents={boot.recordParents}
        allPagesWide={allPagesWide}
        onAddSubPage={(parentId, spaceId) => {
          setCenterId(null);
          addPage("document", parentId, spaceId);
        }}
        onChanged={refreshInBackground}
        workspaceId={boot.workspace.id}
        cachePolicy={cachePolicy}
        offlineQueue={offlineQueue}
      />
    )}
    {openAsMenu && (
      <OpenAsMenu
        x={openAsMenu.x}
        y={openAsMenu.y}
        title={openAsMenu.title}
        beside={besideRoom}
        onOpen={(mode) => {
          // The focus goes back to the entry when the window closes.
          if (openAsMenu.origin.isConnected) openAsMenu.origin.focus({ preventScroll: true });
          openPageAs(openAsMenu.id, mode);
        }}
        onClose={() => setOpenAsMenu(null)}
      />
    )}
    {presentDisplays && <PresentHost available />}
    {presenting && (
      <Presentation
        html={presenting.html}
        title={presenting.title}
        // The full screen ends: the display shows the page instead.
        onShow={
          presentDisplays && !data?.encrypted
            ? (index) => {
                const shown = dataRef.current?.page.id;
                setPresenting(null);
                if (shown) showOnDisplay({ pageId: shown, index });
              }
            : undefined
        }
        onClose={() => {
          setPresenting(null);
          // Back to the document the presentation came from.
          setTimeout(() => mainRef.current?.focus({ preventScroll: true }));
        }}
      />
    )}
    </StepDescribeProvider>
    </DatabaseLabelsContext.Provider>
    </TagOptionsContext.Provider>
    <FlowletEditorHost />
    </AiProvider>
    </WorkspaceQueryScope>
  );
}

