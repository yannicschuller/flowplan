"use client";
import { WorkspaceQueryScope } from "@/modules/ui/ui/query-boundary";
import { JournalDayBar } from "@/modules/journal/ui/journal-day-bar";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { foldAllSections } from "@/modules/ui/heading-folds";
import { settingsHash } from "@/modules/settings-kit/settings-sections";
import { goBack } from "@/modules/settings-kit/history-nav";
import { desktopApp, desktopPageLink, inDesktopApp, nativeApp, offerDesktopApp, openInWindow } from "@/modules/ui/native-app";
import { currentOS } from "@/modules/shared/device-os";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { useT } from "@/modules/i18n/ui/i18n";
import { OfflineStatus } from "@/modules/offline/ui/offline-status";
import { SaveStatusBadge } from "@/modules/documents/ui/save-status-badge";
import { CommentHub } from "@/modules/comments/ui/comment-hub";
import {
  OfflineConflicts,
} from "@/modules/offline/ui/offline-queue";
import { applyQueue } from "@/modules/offline/offline-queue";
import { isOfflinePageKind, offlineTemplate, pageChange } from "@/modules/offline/offline-create";
import { isPendingPage, sendPendingNow } from "@/modules/ui/offline-pending";
import { OfflineFailedUploads, OfflineMark, OfflinePageNotice } from "@/modules/offline/ui/offline-mark";
import { newIdempotencyKey } from "@/modules/platform/idempotency-key";
import {
  parsePageLocation,
  pageLocationHash,
} from "@/modules/ui/page-location";
import { SpaceIcon } from "@/modules/workspaces/ui/space-appearance";
import { SpaceExportDialog } from "@/modules/import-export/ui/space-export";
import { FindInPage } from "./find-in-page";
import { InstanceBanners } from "@/modules/admin/ui/instance-banners";
import { MaintenanceBanner } from "@/modules/admin/ui/maintenance-banner";
import { LimitsNotice } from "@/modules/admin/ui/limits-notice";
import { UnconfirmedDeletionNotice } from "@/modules/auth/ui/unconfirmed-deletion-notice";
import { AppPromo } from "@/modules/mobile/ui/app-promo";
import { OpenInApp } from "@/modules/mobile/ui/open-in-app";
import { KeyboardShortcuts } from "./keyboard-shortcuts";
import { PageEdgeDrop } from "./split-edge";
import { SPLIT_MIN, splitLimits } from "@/modules/app-shell/split-layout";
import { FrameDrop, MIN_FRAME_HEIGHT, MIN_FRAME_WIDTH, TabBar, boxVars, pageOfPlace } from "./frame-tabs";
import { placeOf, tabOf } from "@/modules/app-shell/frame-tabs";
import { SidebarResize } from "@/modules/ui/ui/sidebar-resize";
import { ActivityPing } from "@/modules/auth/ui/activity-ping";
import { OVERLAY_MAX, OVERLAY_MIN } from "@/modules/ui/edge-swipe";
import {
  isMacPlatform,
  setKeymapOverrides,
  shortcutHint,
  preferredCombo,
  type KeymapOverrides,
} from "@/modules/ui/keymap";
import { openPageReview } from "@/modules/documents/ui/page-review";
import { TagView } from "@/modules/documents/ui/tag-view";
import { CollectionView } from "@/modules/search/ui/collection-view";
import { BookNav, BookNext } from "@/modules/documents/ui/book-nav";
// Built on the device for pages made offline (#370): in the shell, since the
import { libraryHash } from "@/modules/document-model/library";
import { CollectionsNav } from "@/modules/search/ui/collections-nav";
import { TagOptionsContext } from "@/modules/document-model/ui/tag-options-context";
import { DatabaseLabelsContext } from "@/modules/database-model/ui/database-picker";
import { contextOf } from "@/modules/document-model/page-properties";
import { SidebarTabBar, StackedSectionMenu, sidebarPanelId, sidebarTabId } from "./sidebar-tabs";
import {
  type SidebarTab,
} from "@/modules/chat/sidebar-tabs";
import {
  Stack,
  CaretRight,
  ArrowUp,
  ArrowDown,
  CheckSquare,
  Plus,
  Bell,
  Star,
  Clock,
  UsersThree,
  Trash,
  BookOpen,
  PaintBrush,
  PencilSimple,
  GearSix,
  ListDashes,
  DotsThree,
  ListNumbers,
  AppWindow,
  Desktop,
  ShareNetwork,
  ChatCircle,
  X,
  ArrowRight,
  FileText,
  Table,
  Lock,
  Copy,
  DownloadSimple,
  SquaresFour,
  Flag,
  ArrowsInLineVertical,
  ArrowsOutLineVertical,
  ArrowsOutLineHorizontal,
  Image as ImageIcon,
  UserCheck,
  QrCode,
  Sparkle,
  MarkdownLogo,
  Presentation as PresentIcon,
  SquareSplitHorizontal,
  FunnelSimple,
  MagnifyingGlass,
  CalendarDot,
  ArrowsInSimple,
  ArrowsOutSimple,
  Crosshair,
  UploadSimple,
  Archive,
  BellRinging,
  Books,
  Broom,
  CloudCheck,
  ListChecks,
  LockKey,
} from "@phosphor-icons/react";
import { openPageAliases, AliasIcon } from "@/modules/documents/ui/page-aliases";
import { proposalPayload } from "@/modules/ai/ui/ai-database";
import { AiProvider } from "@/modules/ui/ui/ai-context";
import { CommandPalette } from "./command-palette";
import { PageIconPicker } from "@/modules/documents/ui/page-icon-picker";
import { VersionChanges } from "@/modules/documents/ui/version-changes";
import { LinkPreview } from "@/modules/documents/ui/link-preview";
import { Inbox } from "@/modules/notifications/ui/inbox";
import { TemplateDraftBar } from "@/modules/templates/ui/template-draft-bar";
import { MarketplaceReceiver } from "@/modules/editor-kit/ui/marketplace";
import { useCallback, useMemo } from "react";
import { Toaster } from "@/modules/ui/ui/toast";
import { dropSpace, moveSpaceBy } from "@/modules/workspaces/space-moves";
import { e2eBuild } from "@/modules/platform/e2e-build";
import { appCache, pageKey } from "@/modules/shared/swr-cache";
import { clearAccountData } from "@/modules/auth/ui/sign-out";
import { lastViewTypeOf } from "@/modules/ui/ui/skeleton";
import { RoutePendingPlaceholder } from "./route-pending";
import { PageMissing } from "@/modules/documents/ui/page-missing";
import { anyOf, byText, bySelector, jumpTo } from "@/modules/app-shell/jump";
import { Collapse, useLeaving } from "@/modules/ui/ui/motion";
import { PageCardDocument } from "@/modules/documents/ui/page-card-lazy";
import { PageCommentField } from "@/modules/comments/ui/page-comment-field";
import { ViewBoundary } from "@/modules/ui/ui/view-fallback";
// The hosts and their slots, for the feature files that show a host (loadHost).
import "@/modules/app-shell/ui/host-registration";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import * as PageMenu from "@/modules/documents/ui/page-menu";
import type { Bootstrap } from "@/modules/shared/types";
import { PageExportDialog } from "@/modules/import-export/ui/page-export";
import { queueNotebookImport } from "@/modules/notebooks/ui/pending-import";
import { importLimitOf } from "@/modules/import-export/import-limit";
import { MobileTabBar, guardChromeTouches } from "./mobile-tab-bar";
import { HideKeyboardButton } from "./hide-keyboard-button";
import {
  Modal,
  Avatar,
  api,
  PageSkeleton,
  deviceOffline,
  offlineNotice as offlineNoteText,
  showNotice,
} from "@/modules/ui/ui/ui";
import { MovePageDialog } from "@/modules/documents/ui/move-page-dialog";
import { MetaResolveDialog, moveIntro } from "@/modules/documents/ui/meta-scope";
import { JournalView, localDay } from "@/modules/journal/ui/journal-view";
import { JournalDayNav } from "@/modules/journal/ui/journal-nav";
import { childSpaces, rootSpaces, subspaceHash } from "@/modules/workspaces/subspace-tree";
import { DocumentList } from "./document-list";
import { hasListedChildren } from "@/modules/app-shell/document-list";
import HomeScreen from "@/modules/home/ui/home";
import {
  relativeTime,
} from "@/modules/ui/ui/format";
import TrashView from "@/modules/documents/ui/trash-view";
import { FocusBar } from "@/modules/documents/ui/focus-bar";
import { PageGraph } from "@/modules/documents/ui/page-graph";
import { QuickCapture } from "@/modules/capture/ui/quick-capture";
import { PrintDialogHost } from "@/modules/import-export/ui/print-dialog";
import type { PagesMoved } from "@/modules/databases/ui/page-to-record";
import {
  databaseChoicePayload,
  rememberDatabaseKind,
} from "@/modules/databases/ui/database-kind-picker";
import { CompactPageTitle, OfflinePending, PageCover, PageDiscovery, PageHeader, PageMetaBar, SubPages, pageContentClass } from "@/modules/documents/ui/page-chrome";
import { COMPACT_HEADER_CLASS, compactHeaderCommand, compactHeaderOn } from "@/modules/database-model/compact-header";
import { WhiteboardTitleCard } from "@/modules/whiteboards/ui/title-card";
import { htmlHasContent } from "@/modules/document-model/title-hint";
import { NewPageDialog } from "@/modules/documents/ui/new-page-dialog";
import { FilePageUploadDialog } from "@/modules/files/ui/file-page-uploads";
import { carriesFiles } from "@/modules/files/file-page-uploads";
import { takeDropped } from "@/modules/files/dropped-files";
import { FollowButton, ReadersButton, SinceVisitBanner } from "@/modules/documents/ui/page-activity";
import { JournalLockScreen } from "@/modules/journal/ui/journal-parts";
import { JournalCompleted } from "@/modules/journal/ui/journal-completed";
import { loadCatalog } from "@/modules/templates/template-catalog-client";
import { E2eeSetupDialog, E2eeUnlockDialog, EncryptedSpaceMembers } from "@/modules/auth/ui/e2ee";
import { EncryptedPage, EncryptedTitleInput } from "@/modules/screens/ui/encrypted-page";
import { encryptTitle, openSpace } from "@/modules/auth/ui/e2ee-store";
import { ENCRYPTED_TITLE } from "@/modules/auth/e2ee";
import { parseChatHash } from "@/modules/chat/chat-client";
import { meetingHash } from "@/modules/calls/meeting-rules";
import { SIDE_DOCK_ROOT } from "@/modules/ui/side-panel";
import { PROTECTABLE_KINDS } from "@/modules/page-locks/protected-kinds";
import { openPageReminder } from "@/modules/notifications/ui/page-reminder-open";
import { queueDrawioOpen } from "@/modules/drawio/editor-session";
import { PersonalFontStyle } from "@/modules/appearance/ui/personal-font-style";
import { TextSizeStyle } from "@/modules/appearance/ui/text-size-style";
import { WorkspaceThemeStyle } from "@/modules/appearance/ui/workspace-theme-style";
import { WorkspaceFavicon } from "@/modules/appearance/ui/workspace-favicon";
import { DocumentTitle } from "./document-title";
import { motionAttribute } from "@/modules/shared/motion-pref";
import { OpenAsMenu } from "@/modules/databases/ui/open-as-menu";
import { formatDateTime } from "@/modules/ui/clock";
import { showsFullWidth } from "@/modules/document-model/page-width-pref";
import { WhatsNew } from "@/modules/admin/ui/whats-new";
// Calls (#952): the header's button and the call screen's place; the call
// itself loads with the first call (modules/calls/ui/call-host.tsx).
import { CallButton } from "@/modules/calls/ui/call-button";
import { CallHost } from "@/modules/calls/ui/call-host";
// "Du bist in einem Anruf auf einem anderen Gerät" (#1126).
import { OtherDeviceCall } from "@/modules/calls/ui/other-device-call";
import {
  CATALOG_LOCALE,
  catalogNow,
  DocumentEditor,
  DatabaseView,
  CollectionEditor,
  WorkspaceWizard,
  ImportWizard,
  StudyAnkiImport,
  ItemQrDialog,
  InboxSort,
  PageReminderDialog,
  DashboardView,
  MediaLibrary,
  MediaTargetDialog,
  LibraryView,
  LibraryHome,
  SubspaceOverview,
  SubspaceCreate,
  SplitPane,
  SplitDivider,
  SplitUnsupported,
  CenterPage,
  StudyScreen,
  StudyAiCards,
  ContentManager,
  SheetDatabaseUpload,
  StudyFocus,
  NotebookView,
  WorkflowView,
  Onboarding,
  SetupLinkDialog,
  DesktopIdentity,
  OfflineOfferPrompt,
  Whiteboard,
  Settings,
  TasksToDatabase,
  PageToRecord,
  PagesToRecords,
  DroppedFilesToRecords,
  Presentation,
  AskPanel,
  CoverPicker,
  AiSummaryPanel,
  SpaceManager,
  ShareDialog,
  ProtectedLockScreen,
  ChatView,
  ChatNav,
  SidebarCalendar,
  SidebarTasks,
  ChatNewDialogs,
  MeetingScreen,
  MeetingWizard,
  CalendarWizard,
  MyTasks,
} from "./lazy-views";
import {
  runWorkspaceAction,
  refreshFailed,
} from "./background-tasks";
import { isOpenDatabase } from "./page-data";
import type { WorkspaceAppProps } from "./workspace-app-props";
import { useDocListPlace } from "./use-doc-list-place";
import { openQuickCapture } from "./open-quick-capture";
import { usePageSelection } from "./page-selection/use-page-selection";
import { SaveTemplateDialog } from "./templates/save-template-dialog";
import { TemplateGallery } from "./templates/template-gallery";
import { VersionHistoryDialog } from "./version-history-dialog";
import { NewSpaceDialog } from "./new-space-dialog";
import { PageContextMenu } from "./page-context-menu";
import { BulkMoveDialog } from "./page-selection/bulk-move-dialog";
import { PageSelectionBar } from "./page-selection/page-selection-bar";
import { MainNav } from "./sidebar/main-nav";
import { SidebarToolbar } from "./sidebar/sidebar-toolbar";
import { AccountMenu } from "./sidebar/account-menu";
import { BreadcrumbBar } from "./breadcrumb-bar";
import { useShellEnvironment } from "./use-shell-environment";
import { usePageData } from "./shell-data/use-page-data";
import { useShortcutState } from "./shortcuts/use-shortcut-state";
import { useNewPageDraft } from "./new-page/use-new-page-draft";
import { useTreeUi } from "./sidebar/use-tree-ui";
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
// No record parents in the bootstrap: one empty list, so lookups over it
// stay cached (modules/document-model/page-path.ts).
const NO_RECORD_PARENTS: NonNullable<Bootstrap["recordParents"]> = [];
// One tab's content in the sidebar (#1082): a tabpanel while there are
// tabs – hidden, not unmounted, when another tab shows (the page tree keeps
// its state) –, else its content as part of the one list.
function SidebarPanel({ tab, active, shown, children }: { tab: SidebarTab; active: boolean; shown: boolean; children: React.ReactNode }) {
  if (!active) return <>{children}</>;
  return (
    <div className={`sidebar-panel sidebar-panel-${tab}`} role="tabpanel" id={sidebarPanelId(tab)} aria-labelledby={sidebarTabId(tab)} hidden={!shown}>
      {children}
    </div>
  );
}


export default function WorkspaceApp(props: WorkspaceAppProps) {
  "use no memo";
  const { maintenance = null } = props;
  const shortcutState = useShortcutState();
  const { toggleReadingRef, shortcutRef, printOpenPageRef, printOpenPage, shortcuts, setShortcuts, favoriteOpenersRef } = shortcutState;
  const env = useShellEnvironment({ props });
  const { hydrated, t, saveStatus, setStatus, phone, touchPhone, sheetMenus, locale, clock } = env;
  // The browser specs' build only (modules/platform/e2e-build.ts): how often the
  // workspace rendered, so tests/browser/search.spec.ts can assert that the
  // quick search opens and filters without it (#610).
  const countWorkspaceRender = (node: HTMLDivElement | null) => {
    if (!node) return;
    (window as { __flowplanWorkspaceRenders?: number }).__flowplanWorkspaceRenders = ((window as { __flowplanWorkspaceRenders?: number }).__flowplanWorkspaceRenders ?? 0) + 1;
  };
  const core = usePageData({ env, props });
  const { setBoot, pageId, setPageId, screen, routeSettled, setData, missingPage, signedOut, busy, revalidating, online, refreshRef, offlineQueue, boot, data, splitReloads, currentId, currentWorkspace, screenRef, html, notify, notifyError, setHtml, readHtml, refresh, refreshInBackground, setPageRows, localOpen, dataRef, missingRef, bootRef, busyRef, undoRef, mutate, act, markTasksSeen, visitedPage, setVisitedPage, since, setSince } = core;
  const dialogs = useShellDialogs({ props });
  const { aiCards, setAiCards, studyDeck, setStudyDeck, ask, setAsk, capture, setCapture, customizeHome, toRecord, setToRecord, toRecords, setToRecords, tasksToDatabase, setTasksToDatabase, share, setShare, shareMounted, pageExport, setPageExport, pageQr, setPageQr, inboxSort, setInboxSort, setSourcePage, spaceExport, setSpaceExport, contentManager, setContentManager, onboarding, setOnboarding, onboardingStep, setOnboardingStep, setupCode, setSetupCode, firstIntro, setFirstIntro, find, setFind, spaceManager, setSpaceManager, history, setHistory, reminderFor, setReminderFor, comments, setComments, aiSummary, setAiSummary, focusMode, setFocusMode, iconPicker, setIconPicker, coverPicker, setCoverPicker, newWorkspace, setNewWorkspace, importWizard, setImportWizard, ankiImport, setAnkiImport, newSpace, setNewSpace, spaceName, setSpaceName, spaceIcon, setSpaceIcon, spaceColor, setSpaceColor, privateSpace, setPrivateSpace, encryptedSpace, setEncryptedSpace, encryptTitles, setEncryptTitles, e2eeDialog, setE2eeDialog, spaceKeys, setSpaceKeys, epoch, setEpoch, move, setMove, templateName, setTemplateName, templateTitle, setTemplateTitle, versionChanges, setVersionChanges } = dialogs;
  const treeUi = useTreeUi();
  const { revealJournalDays, setRevealJournalDays, treeFilter, setTreeFilter, filterOpen, setFilterOpen, pageMenu, setPageMenu, subspaceMenu, filterToggle, treeRoot, branchNote } = treeUi;
  const newPageDraft = useNewPageDraft({ props });
  const { create, setCreate, newTitle, setNewTitle, newKind, setNewKind, notebookPdf, setNotebookPdf, databaseChoice, setDatabaseChoice, aiCreate, setAiCreate, aiProposal, setAiProposal, parent, setParent, parentRow, setParentRow, spaceId, setSpaceId, templates, setTemplates, templatesFor, setTemplatesFor } = newPageDraft;
  const prefs = useShellPreferences({ core, env });
  const { theme, zone, featureShown, commentsShown, commentsShownRef, hiddenTools, placeShown, uiAi, motion, textSize, allPagesWide, profileSwitcher, summaryRoute, titleRoute, chooseTheme } = prefs;
  commentsShownRef.current = commentsShown;
  const preload = usePreloadOpening({ core });
  const { openingPage, openingKind } = preload;
  const frames = useShellFrames({ core, props });
  const { mobile, setMobile, desktopCollapsed, setDesktopCollapsed, chooseCollapsed, sidebarWidth, setSidebarWidth, askWidth, setAskWidth, askPinned, setAskPinned, docList, setDocList, docListWidth, setDocListWidth, overlayWidth, setOverlayWidth, askNarrowWindow, presenting, setPresenting, wide, pageDrag, setPageDrag, newTabSearch, tabs, keyHints, mac, splitRow, wideRef, presentingRef, mainRef, hint } = frames;
  wideRef.current = wide;
  presentingRef.current = !!presenting;
  const selection = useSelectionState();
  const { selectedPages, setSelectedPages, selecting, setSelecting, bulkDialog, setBulkDialog, bulkTarget, setBulkTarget, bulkAsRecords, setBulkAsRecords, bulkBusy, setBulkBusy, metaMove, setMetaMove, lastSelected } = selection;
  const treeHandle = useTreeHandle({ frames });
  const { treeHandleDropRef, endTreeHandleWithSidebar } = treeHandle;
  const newPageFlow = useNewPageFlow({ core, newPageDraft });
  const { privateTemplate, setPrivateTemplate, templateScope, setTemplateScope, templateSpaceRefs, setTemplateSpaceRefs, starterTemplate, setStarterTemplate, savedTemplate, setSavedTemplate, suggestedTitle, setSuggestedTitle, setGalleryCategory, savedTemplateCount, setSavedTemplateCount, shownCategory, templateFields, templateValues, setTemplateValues, createScope, templateRequest, newPageFromTemplate } = newPageFlow;
  const places = usePlaces();
  const { collectionId, collectionDraft, setCollectionDraft, libraryPlace, chatPlace, meetingId, planning, setPlanning, connectingCalendar, setConnectingCalendar, newChat, setNewChat, subspaceId, newSubspace, setNewSubspace, openPageRef } = places;
  const paletteHandle = usePaletteHandle();
  const { palette, openSearch } = paletteHandle;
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
  const { onPaletteOpened } = startChecklist;
  const journalDay = useJournalDay({ core, env, places });
  const { workspaceHasJournal, rollJournal, ensureDraftDay, localeRef, setOfflineDayHtml, flushOfflineDay, flushOfflineDayRef } = journalDay;
  localeRef.current = locale;
  flushOfflineDayRef.current = flushOfflineDay;
  const protectedPages = useProtectedPages({ core });
  const { lockProtectedNow } = protectedPages;
  const undo = useUndo({ core, places });
  const { runUndo } = undo;
  undoRef.current = runUndo;
  const titleFocus = useTitleFocus({ core, env });
  const { shownPage, focusTitleOf } = titleFocus;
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
  const navigation = useNavigation({ core, env, frames, pageOpening, places });
  const { tabsRef, openSplit, besideRoom, centerId, setCenterId, centerFocusBack, openPageAs, openPageByClick, openAsMenu, setOpenAsMenu, go, openLibraryHome, openCollection, newCollection, duplicateCollection, deleteCollection, reorderCollections, shownLook } = navigation;
  tabsRef.current = tabs;
  const sidebarTabState = useSidebarTabs({ core, env, frames, places, prefs, treeUi });
  const { chatShown, meetingsShown, sidebarTabLayout, calendarShown, tasksTabShown, tabsAvailable, sidebarTabs, chooseStacked, saveSidebarTabLayout, stackedMenu, setStackedMenu, drawerFilter, setDrawerFilter, tabsPossible, tabsActive, sidebarTab, tabsVisited, chooseSidebarTab } = sidebarTabState;
  const addressNav = useAddressNavigation({ core, dialogs, env, frames, navigation, newPageDraft, newPageFlow, pageOpening, paletteHandle, places, prefs, props, shortcutState, sidebarTabState });
  const { switching, leaveDeleted, reorderWorkspaces, switchWorkspace } = addressNav;
  const offlineSetup = useOfflineSetup({ core });
  const { offlineNotice, appOfflineNotice, offlineKeep, desktopOfflineAsk, setDesktopOfflineAsk, identityRail } = offlineSetup;
  useLiveSignals({ core, taskDay });
  const pageView = useOpenPageView({ core, env, frames, paletteHandle, prefs, shortcutState });
  const { kindOff, mayEdit, canRead, reading, toggleReading, openComments, startPresentation, splitShown, tabBars, openSplitSearch } = pageView;
  toggleReadingRef.current = toggleReading;
  const sidePanels = useSidePanels({ dialogs, frames, paletteHandle });
  const { askRef, openAsk, askMounted, showCommentsPanel, dock } = sidePanels;
  askRef.current = ask;
  const paneChrome = usePaneChrome({ core, frames, places });
  const { keyboardOpen, mainScroll } = paneChrome;
  const view = useWorkspaceView({ core, dialogs, env, pageView, places });
  const { titledPages, recordView, setRecordView, recordFull, e2eeState, browserTabTitle, librarySpace, hasLibrary, manageableSpaces, pageLibrary, boardFull, compactHead, activePages, databaseLabels, treeIndex, recordItems, editable, sourceOpen, blockRoom, canCreate, todayJournal, shareSpace, encryptedSpaces } = view;
  const spaceOrder = useSpaceOrder({ core, env, treeUi });
  const { canReorderSpaces, spaceDrop, setSpaceDrop, spaceMoveNote, reorderSpaces } = spaceOrder;
  const revealedRecords = useMemo(() => {
    const out = new Set<string>();
    if (screen !== "page" || !pageId) return out;
    const byId = new Map(boot.pages.map((p) => [p.id, p]));
    for (let at = byId.get(pageId), n = 0; at && n < 64; at = at.parent_id ? byId.get(at.parent_id) : undefined, n++)
      if (at.parent_row_id && at.parent_id) out.add(`${at.parent_id}:${at.parent_row_id}`);
    return out;
  }, [boot.pages, screen, pageId]);
  const treeFolds = useTreeFolds({ core, env, view, revealedRecords });
  const { folds, groupFolded, foldGroup, foldSpace } = treeFolds;
  const sidebarPlaces = useSidebarPlaces({ core, env, frames, navigation, places, prefs, sidebarTabState, view });
  const { chatCtx, meetingCtx, meetingDatabases, calendarTargets, inboxAction, openChatPlace } = sidebarPlaces;
  const treeBranchState = useTreeBranch({ core, env, preload, spaceOrder, treeFolds, treeUi, view });
  const { branchPage, branchRef, setTreeBranch, hasSubPages, foldAll } = treeBranchState;
  branchRef.current = branchPage ? branchPage.id : null;
  const addPageFlow = useAddPage({ core, dialogs, env, frames, newPageDraft, newPageFlow, pageOpening, titleFocus, treeBranchState, treeFolds, view });
  const { liveSpaces, currentSpaceId, newPageFromNavigation, addPage, filePagesCreated, filePages, setSheetDatabases, filesDrop, setFilesDrop, dropFilesOnDatabase, sheetDatabases, fileDrop, setFileDrop, fileUploadDialog, setFileUploadDialog, uploadFilePages, pickFilePages, createLibraryPage, subPageImpl, subPageCreator } = addPageFlow;
  subPageImpl.current = subPageCreator;
  const pageSelection = usePageSelection({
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
  const { clearSelection, pagesLabel, tooManyPages, bulkIntoDatabase, selectionMenuItems, bulkPages, bulkSearch, bulkTargets, submitBulkMove } = pageSelection;
  const treeDrag = useTreeDrag({ core, dialogs, env, pageSelection, selection, treeBranchState, treeFolds, treeHandle, treeUi, view });
  const { dropOnDatabase, dropTreeHandle, recordDropRef, dropRecord } = treeDrag;
  treeHandleDropRef.current = dropTreeHandle;
  recordDropRef.current = dropRecord;
  const journalOpeners = useJournalOpeners({ core, env, frames, journalDay, pageOpening, view });
  const { openJournalToday, todayFavoriteLabel, toggleTodayFavorite, favoriteOpeners, openJournalDate } = journalOpeners;
  favoriteOpenersRef.current = favoriteOpeners;
  const docListPlace = useDocListPlace({ boot, mobile, screen, pageId, activePages, docList, setDocList, setMobile, phone, t, tabs, openPage });
  const { docPlaceChosen, chooseDocPlace, setDocListScreen, docIndex, docPlace, toggleDocList, placeFromTree, docListShown, docPlaceInfo, openFromList, auxOpenFromList } = docListPlace;
  const spaceTree = useSpaceTree({ addPageFlow, core, dialogs, docListPlace, env, frames, journalOpeners, offlineSetup, pageOpening, pageSelection, places, selection, sidebarTabState, spaceOrder, treeBranchState, treeDrag, treeFolds, treeHandle, treeUi, view });
  const { filterMatches, treeStop, tree, subspaceRows, subspaceMenuView, spaceMatches, spaceCrumbs, openSubspace, treeBranchView } = spaceTree;
  const commands = useShellCommands({ addPageFlow, core, dialogs, docListPlace, env, frames, journalOpeners, navigation, newPageFlow, pageOpening, pageView, places, prefs, shortcutState, sidePanels, sidebarTabState, view });
  const { canAsk, paletteCommands, runPaletteCommand, openPaletteHit } = commands;
  const sidebarModel = useSidebarModel({ addPageFlow, addressNav, commands, core, dialogs, env, frames, journalOpeners, navigation, newPageFlow, pageOpening, paletteHandle, prefs, shortcutState, sidebarTabState, treeDrag, treeFolds, treeUi, view });
  const { settingsTools, extraTools, hideSidebarTool, customizeSidebarTools, signOut, accountItems, openNotification, openAddedWorkspace, unreadNotifications, gettingStarted, stackedPress, hasFavorites, favoritesSection, chipNav, mainNavShown, sidebarMore } = sidebarModel;
  // The panels below the page ("Verwandte Seiten", mentions, "Verlinkt
  // von") and its sub-pages: below the page, on a whiteboard in its title
  // card (#994).
  const pageFoot =
    screen === "page" && data ? (
      <>
        {/* While a record of this database is open its own panels show; the page's wait until it closes (no requests for what the dialog covers). */}
        {!recordView && !data.offlineNew && !(data.page.kind === "database" && typeof location !== "undefined" && parsePageLocation(location.hash)?.rowId) && (
          <PageDiscovery
            page={data.page}
            closed={!!data.locked || !!data.encrypted}
            editable={editable}
            backlinks={data.backlinks}
            onOpenMention={(id, rowId) => {
              // Where the title is mentioned flashes on arrival.
              jumpTo({ pageId: id, rowId }, byText(data.page.title));
              if (rowId) location.hash = pageLocationHash({ pageId: id, rowId });
              else runWorkspaceAction(openPage(id));
            }}
            onOpenBacklink={(p) => {
              // The block linking here flashes on arrival.
              jumpTo(
                { pageId: p.id, rowId: p.rowId },
                anyOf(
                  bySelector(`a[href*="page=${CSS.escape(data.page.id)}"]`),
                  bySelector(`[data-link-card*="page=${CSS.escape(data.page.id)}"]`),
                ),
              );
              if (p.rowId) location.hash = pageLocationHash({ pageId: p.id, rowId: p.rowId });
              else runWorkspaceAction(openPage(p.id));
            }}
            onLinked={refreshInBackground}
            onError={notifyError}
          />
        )}
        <SubPages
          page={data.page}
          pages={activePages}
          recordParents={boot.recordParents}
          onOpen={(id) => runWorkspaceAction(openPage(id))}
          onAdd={editable ? () => addPage("document", data.page.id, data.page.space_id) : undefined}
        />
      </>
    ) : null;
  const shortcutActions = useShortcuts({ core, dialogs, docListPlace, env, frames, journalOpeners, navigation, newPageDraft, pageView, paletteHandle, prefs, shortcutState, sidePanels, view });
  const { runShortcut, printOpenPageNow, describeStep, describeTab } = shortcutActions;
  shortcutRef.current = runShortcut;
  printOpenPageRef.current = printOpenPageNow;
  return (
    <WorkspaceQueryScope value={boot.workspace.id}>
    <AiProvider status={uiAi || null} workspaceId={boot.workspace.id}>
    <TagOptionsContext.Provider value={tagOptions}>
    <DatabaseLabelsContext.Provider value={databaseLabels}>
    {identityRail && <DesktopIdentity workspace={boot.workspace} accent={shownLook?.theme?.accent} />}
    <div
      ref={e2eBuild ? countWorkspaceRender : undefined}
      data-motion={motionAttribute(motion)}
      className={`app-shell ${mobile ? "nav-open" : ""} ${desktopCollapsed ? "desktop-collapsed" : ""}${focusMode && screen === "page" ? " focus-mode" : ""}${keyboardOpen ? " keyboard-open" : ""}${ask && canAsk && !(focusMode && screen === "page") ? (askNarrowWindow && !askPinned ? " ask-overlay" : " ask-open") : ""}${dock?.docked ? " side-dock-open" : ""}${docList && !phone && docPlace && !(focusMode && screen === "page") ? " doclist-open" : ""}`}
      style={
        sidebarWidth || askWidth || overlayWidth || dock || docListWidth
          ? ({
              ...(!!dock && { "--side-dock-width": `${dock.width}px` }),
              ...(!!docListWidth && { "--doclist-width": `${docListWidth}px` }),
              ...(!!sidebarWidth && { "--sidebar-width": `${sidebarWidth}px` }),
              ...(!!askWidth && { "--ask-width": `${askWidth}px` }),
              ...(!!overlayWidth && { "--overlay-width": `${overlayWidth}px` }),
            } as React.CSSProperties)
          : undefined
      }
      inert={switching || !!presenting}
      aria-busy={switching}
    >
      {!signedOut && <ActivityPing userId={boot.user.id} workspaceId={boot.workspace.id} />}
      {/* The workspace's look (#196), unless this person chose Flowplan's own or their own colours (#796). */}
      <WorkspaceThemeStyle look={shownLook} />
      <WorkspaceFavicon theme={shownLook?.theme} icon={boot.branding?.icons} />
      {/* The tab's title: what is open (#1083). */}
      <DocumentTitle title={browserTabTitle} />
      {/* This person's typeface (#512), over the look's interface font. */}
      <PersonalFontStyle font={boot.uiFont} />
      {/* This person's text size (#857) for pages, records and comments. */}
      <TextSizeStyle size={textSize} />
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
      <aside
        ref={endTreeHandleWithSidebar}
        className="sidebar"
        inert={!hydrated}
        tabIndex={mobile ? -1 : undefined}
        aria-label={mobile ? t("Navigation", "Navigation") : undefined}
        // The phone's compact drawer (#1082, app/mobile-ux.css): the filter
        // fields of the tabs stay folded until the magnifier opens them.
        data-drawer-compact={chipNav ? "" : undefined}
        data-filter-open={drawerFilter || filterOpen ? "" : undefined}
        onBlur={(e) => {
          const field = e.target;
          if (drawerFilter && field instanceof HTMLInputElement && field.closest(".tree-filter") && !field.value) setDrawerFilter(false);
        }}
      >
        <SidebarToolbar
          filterToggle={filterToggle}
          t={t}
          filterOpen={filterOpen}
          setTreeFilter={setTreeFilter}
          setFilterOpen={setFilterOpen}
          inboxAction={inboxAction}
          canCreate={canCreate}
          newPageFromNavigation={newPageFromNavigation}
          setMobile={setMobile}
          chooseCollapsed={chooseCollapsed}
        />
        {mainNavShown && (
          <MainNav
            chipNav={chipNav}
            t={t}
            openSearch={openSearch}
            searchHint={keyHints.visible ? shortcutHint("search", mac) : ""}
            canAsk={canAsk}
            openAsk={openAsk}
            screen={screen}
            tabs={tabs}
            go={go}
            meetingsShown={meetingsShown}
            hasLibrary={hasLibrary}
            libraryPlace={libraryPlace}
            openLibraryHome={openLibraryHome}
            inboxAction={inboxAction}
            unreadNotifications={unreadNotifications}
            placeShown={placeShown}
            boot={boot}
          />
        )}
        {tabsActive && (
          <SidebarTabBar
            tabs={sidebarTabs}
            current={sidebarTab}
            onChoose={chooseSidebarTab}
            workspaceId={boot.workspace.id}
            mac={isMacPlatform()}
            layout={sidebarTabLayout}
            available={tabsAvailable}
            onLayout={saveSidebarTabLayout}
            onStacked={() => chooseStacked(true)}
            meetings={meetingsShown}
            list={treeRoot}
            strip={chipNav}
            // The pages filter has the toolbar's funnel on every device;
            // the magnifier is the conversations filter's.
            after={
              chipNav && sidebarTab === "chat" ? (
                <button
                  type="button"
                  className="icon-button sidebar-filter-toggle"
                  aria-label={t("Unterhaltungen filtern", "Filter conversations")}
                  aria-expanded={drawerFilter}
                  onClick={() => {
                    setDrawerFilter(true);
                    requestAnimationFrame(() => treeRoot.current?.querySelector<HTMLInputElement>(`#${sidebarPanelId(sidebarTab)} .tree-filter input`)?.focus());
                  }}
                >
                  <MagnifyingGlass size={17} />
                </button>
              ) : undefined
            }
          />
        )}
        <div
          className="sidebar-scroll"
          ref={treeRoot}
          // The stacked sidebar: a section heading's menu offers the tabs
          // (right click, the context menu key, a long press on touch).
          {...(!tabsActive && tabsPossible && {
            onContextMenu: (e: React.MouseEvent) => {
              if (e.defaultPrevented || !(e.target instanceof Element)) return;
              const title = e.target.closest(".nav-section-title");
              if (!title) return;
              e.preventDefault();
              const r = title.getBoundingClientRect();
              setStackedMenu(!e.clientX && !e.clientY ? { x: r.left + 24, y: r.bottom } : { x: e.clientX, y: e.clientY });
            },
            ...stackedPress,
          })}
        >
          <SidebarPanel tab="pages" active={tabsActive} shown={sidebarTab === "pages"}>
          {filterOpen && (
            <div className="tree-filter position-sticky top-[0] z-4 flex items-center gap-fixed-7 p-[0_theme(--spacing-fixed-9)] text-muted-foreground [box-shadow:0_theme(--spacing-fixed-6)_theme(--spacing-fixed-8)_calc(-1*theme(--spacing-fixed-6))_var(--sidebar)]" id="sidebar-filter">
              <FunnelSimple size={14} aria-hidden="true" />
              <input
                type="search"
                autoFocus
                value={treeFilter}
                onChange={(e) => setTreeFilter(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
                  e.preventDefault();
                  e.stopPropagation();
                  setTreeFilter("");
                  setFilterOpen(false);
                  filterToggle.current?.focus();
                }}
                placeholder={t("Seiten filtern", "Filter pages")}
                aria-label={t("Seiten filtern", "Filter pages")}
              />
            </div>
          )}
          {filterMatches && !filterMatches.size && !branchPage && (
            <p className="sidebar-empty pl-fixed-25 tree-filter-empty block m-[theme(--spacing-fixed-4)_0_theme(--spacing-fixed-10)]">{t("Keine Seite heißt so.", "No page has that name.")}</p>
          )}
          {/* A focused branch (#318) is the tree alone, as while filtering. */}
          {!filterMatches && !branchPage && hasFavorites && !(tabsActive && sidebarTabs.includes("favorites")) && favoritesSection(false)}
          {!tabsActive && !filterMatches && !branchPage && chatShown && (
            <ChatNav
              workspaceId={boot.workspace.id}
              userId={boot.user.id}
              userName={boot.user.name}
              spaces={boot.spaces}
              current={screen === "chat" ? (chatPlace?.channelId ?? "") : null}
              folded={groupFolded("chat")}
              onFold={(fold) => foldGroup("chat", fold)}
              onOpen={openChatPlace}
              onNewChannel={canCreate ? () => setNewChat("channel") : null}
              onNewDirect={() => setNewChat("direct")}
            />
          )}
          {!filterMatches && !branchPage && (
            <CollectionsNav
              collections={boot.collections ?? []}
              current={screen === "collection" ? collectionId : null}
              onOpen={openCollection}
              onNew={() => newCollection()}
              onEdit={(c) => setCollectionDraft(c)}
              onDuplicate={(c) => runWorkspaceAction(duplicateCollection(c))}
              onDelete={(c) => runWorkspaceAction(deleteCollection(c))}
              onReorder={(order) => reorderCollections(order)}
              folded={groupFolded("collections")}
              onFold={(fold) => foldGroup("collections", fold)}
            />
          )}
          <PageSelectionBar
            safePadding={safeCollisionPadding()}
            selecting={selecting}
            selectedPages={selectedPages}
            t={t}
            clearSelection={clearSelection}
            tooManyPages={tooManyPages}
            bulkBusy={bulkBusy}
            setBulkTarget={setBulkTarget}
            setBulkAsRecords={setBulkAsRecords}
            setBulkDialog={setBulkDialog}
            bulkPages={bulkPages}
            selectionMenuItems={selectionMenuItems}
          />
          {branchPage && treeBranchView(branchPage)}
          {!branchPage && rootSpaces(boot.spaces)
            .filter((space) => spaceMatches(space.id))
            .map((space, spaceIndex, shownSpaces) => {
              // While filtering every space with a match stays open.
              // A library (#329) starts folded, with "Bibliothek öffnen" below its name.
              const library = !!space.library,
                folded = library ? !folds.has(`so:${space.id}`) : folds.has(`s:${space.id}`),
                spaceClosed = !filterMatches && folded,
                spaceOrder = rootSpaces(boot.spaces).map((s) => s.id),
                reorderable = canReorderSpaces && !filterMatches;
              return (
            <section
              className={`nav-section${spaceDrop?.id === space.id ? ` space-drop-${spaceDrop.placement}` : ""}${spaceClosed ? " space-collapsed" : ""}${fileDrop === `s:${space.id}` ? " space-file-drop" : ""}`}
              key={space.id}
              data-space-id={space.id}
              onDragOver={(e) => {
                // Files from the computer (#569): pages at the top level.
                if (carriesFiles(e.dataTransfer.types)) {
                  if (!canCreate) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "copy";
                  if (fileDrop !== `s:${space.id}`) setFileDrop(`s:${space.id}`);
                  return;
                }
                if (!reorderable || !e.dataTransfer.types.includes("application/x-flowplan-space")) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                const rect = e.currentTarget.getBoundingClientRect();
                const placement = e.clientY - rect.top < rect.height / 2 ? "before" : "after";
                if (spaceDrop?.id !== space.id || spaceDrop.placement !== placement) setSpaceDrop({ id: space.id, placement });
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                  setSpaceDrop((d) => (d?.id === space.id ? null : d));
                  setFileDrop((d) => (d === `s:${space.id}` ? null : d));
                }
              }}
              onDrop={(e) => {
                if (carriesFiles(e.dataTransfer.types)) {
                  e.preventDefault();
                  e.stopPropagation();
                  setFileDrop(null);
                  uploadFilePages(takeDropped(e.dataTransfer), space.id, null);
                  return;
                }
                const source = e.dataTransfer.getData("application/x-flowplan-space");
                if (!source) return;
                e.preventDefault();
                e.stopPropagation();
                const placement = spaceDrop?.id === space.id ? spaceDrop.placement : "before";
                setSpaceDrop(null);
                runWorkspaceAction(reorderSpaces(dropSpace(spaceOrder, source, space.id, placement), source));
              }}
            >
              <div
                className="nav-section-title"
                draggable={reorderable}
                onDragStart={(e) => {
                  if (!reorderable || (e.target as HTMLElement).closest(".nav-section-tools")) {
                    e.preventDefault();
                    return;
                  }
                  e.dataTransfer.setData("application/x-flowplan-space", space.id);
                  e.dataTransfer.effectAllowed = "move";
                }}
                onDragEnd={() => setSpaceDrop(null)}
              >
                <button
                  type="button"
                  className="space-toggle"
                  data-navigable={docList || undefined}
                  aria-expanded={!spaceClosed}
                  aria-controls={`space-tree-${space.id}`}
                  title={spaceClosed ? t(`${space.name} aufklappen`, `Expand ${space.name}`) : t(`${space.name} zuklappen`, `Collapse ${space.name}`)}
                  onClick={(e) => {
                    // With the document list (#1010) the space becomes its
                    // place: unfolded, and folded only by a second click
                    // (on phones its list shows; the caret folds).
                    if (docList && !(phone && (e.target as Element).closest(".space-caret"))) {
                      const chosen = docPlaceChosen?.kind === "space" && docPlaceChosen.id === space.id;
                      if (placeFromTree({ kind: "space", id: space.id })) return;
                      if (!chosen) {
                        if (spaceClosed) foldSpace(space.id, false);
                        return;
                      }
                    }
                    foldSpace(space.id, !folded);
                  }}
                >
                  <CaretRight size={10} className="space-caret" aria-hidden="true" />
                  <SpaceIcon icon={space.icon} color={space.icon_color} />
                  {(space as { encrypted?: number }).encrypted ? (
                    <LockKey size={12} weight="fill" className="e2ee-space-icon" aria-label={t("Verschlüsselter Bereich", "Encrypted space")} />
                  ) : space.visibility === "private" && (
                    <Lock size={12} aria-label={t("Privater Bereich", "Private space")} />
                  )}{" "}
                  <span className="space-name" title={space.name}>
                    {space.name}
                  </span>
                </button>
                {/* The tools wrap under a long name instead of squeezing it; Export
                    is in the … menu (#674), one icon fewer to wrap. */}
                <span className="nav-section-tools">
                  {(space as { encrypted?: number }).encrypted ? (
                    <button
                      className="icon-button"
                      title={t(`Mitglieder und Schlüssel von ${space.name}`, `Members and keys of ${space.name}`)}
                      aria-label={t(`Mitglieder und Schlüssel von ${space.name}`, `Members and keys of ${space.name}`)}
                      onClick={() => setSpaceKeys(space.id)}
                    >
                      <LockKey size={14} />
                    </button>
                  ) : null}
                  {canCreate && (
                    <button
                      className={`icon-button ${selecting ? "active" : ""}`}
                      title={t("Seiten auswählen", "Select pages")}
                      aria-pressed={selecting}
                      onClick={() =>
                        selecting ? clearSelection() : setSelecting(true)
                      }
                    >
                      <CheckSquare size={14} />
                    </button>
                  )}
                  {canCreate && (
                    <button
                      className="icon-button"
                      title={t(`Seite in ${space.name} hinzufügen`, `Add page in ${space.name}`)}
                      onClick={() => addPage("document", null, space.id)}
                    >
                      <Plus size={14} />
                    </button>
                  )}
                    <Dropdown.Root>
                      <Dropdown.Trigger
                        className="icon-button"
                        aria-label={t(`Bereich ${space.name} verwalten`, `Manage space ${space.name}`)}
                      >
                        <DotsThree size={16} />
                      </Dropdown.Trigger>
                      <Dropdown.Portal>
                        <Dropdown.Content collisionPadding={safeCollisionPadding()} className="dropdown" align="end">
                          {(boot.workspace.role === "owner" || (canCreate && space.owner_id === boot.user.id)) && (
                            <>
                              <Dropdown.Item className="dropdown-item" onSelect={() => setSpaceManager({ space })}>
                                <GearSix />
                                {t("Bereich bearbeiten …", "Edit space …")}
                              </Dropdown.Item>
                              <Dropdown.Separator className="dropdown-separator" />
                            </>
                          )}
                          {/* The space's archive for everyone, its upkeep for who manages it (#806). */}
                          <Dropdown.Item className="dropdown-item" onSelect={() => setContentManager({ spaceId: space.id, filter: "archived", archiveOnly: true })}>
                            <Archive />
                            {t("Archiv", "Archive")}
                          </Dropdown.Item>
                          {(boot.workspace.role === "owner" || (canCreate && space.owner_id === boot.user.id)) && (
                            <Dropdown.Item className="dropdown-item" onSelect={() => setContentManager({ spaceId: space.id })}>
                              <Broom />
                              {t("Inhaltspflege …", "Content upkeep …")}
                            </Dropdown.Item>
                          )}
                          <Dropdown.Separator className="dropdown-separator" />
                          {/* Folding every page of the space (#97). */}
                          <Dropdown.Item className="dropdown-item" onSelect={() => foldAll(space.id, true)}>
                            <ArrowsOutSimple />
                            {t("Alle aufklappen", "Expand all")}
                          </Dropdown.Item>
                          <Dropdown.Item className="dropdown-item" onSelect={() => foldAll(space.id, false)}>
                            <ArrowsInSimple />
                            {t("Alle zuklappen", "Collapse all")}
                          </Dropdown.Item>
                          {/* The space export lives here, not as a fourth icon in the
                              header, so the tools fit next to the name (#674).
                              Encrypted spaces cannot be exported (docs/e2ee-design.md). */}
                          {!(space as { encrypted?: number }).encrypted && (
                            <>
                              <Dropdown.Separator className="dropdown-separator" />
                              <Dropdown.Item className="dropdown-item" onSelect={() => setSpaceExport(space.id)}>
                                <DownloadSimple />
                                {t("Als Markdown exportieren …", "Export as Markdown…")}
                              </Dropdown.Item>
                            </>
                          )}
                          {/* Each file a page of its own (#569). */}
                          {canCreate && (
                            <>
                              <Dropdown.Separator className="dropdown-separator" />
                              <Dropdown.Item className="dropdown-item" onSelect={() => pickFilePages(space.id, null)}>
                                <UploadSimple />
                                {t("Datei hochladen …", "Upload file…")}
                              </Dropdown.Item>
                            </>
                          )}
                          {/* Its record contents and files on this device too (#417). */}
                          {offlineKeep.enabled && (
                            <>
                              <Dropdown.Separator className="dropdown-separator" />
                              {(space as { encrypted?: number }).encrypted ? (
                                <Dropdown.Item className="dropdown-item" disabled>
                                  <CloudCheck />
                                  {t("Offline behalten", "Keep offline")}
                                  <small className="dropdown-hint">{t("Verschlüsselte Bereiche bleiben nur online.", "Encrypted spaces stay online-only.")}</small>
                                </Dropdown.Item>
                              ) : (
                                <Dropdown.CheckboxItem
                                  className="dropdown-item"
                                  checked={offlineKeep.kept({ kind: "space", id: space.id })}
                                  onSelect={() => runWorkspaceAction(offlineKeep.toggle({ kind: "space", id: space.id }, !offlineKeep.kept({ kind: "space", id: space.id })))}
                                >
                                  <CloudCheck />
                                  {t("Offline behalten", "Keep offline")}{" "}{offlineKeep.kept({ kind: "space", id: space.id }) ? "✓" : ""}
                                </Dropdown.CheckboxItem>
                              )}
                            </>
                          )}
                          {reorderable && (
                            <>
                              <Dropdown.Separator className="dropdown-separator" />
                              <Dropdown.Item
                                className="dropdown-item"
                                disabled={spaceIndex === 0}
                                onSelect={() => runWorkspaceAction(reorderSpaces(moveSpaceBy(spaceOrder, space.id, -1), space.id))}
                              >
                                <ArrowUp />
                                {t("Nach oben", "Move up")}
                              </Dropdown.Item>
                              <Dropdown.Item
                                className="dropdown-item"
                                disabled={spaceIndex === shownSpaces.length - 1}
                                onSelect={() => runWorkspaceAction(reorderSpaces(moveSpaceBy(spaceOrder, space.id, 1), space.id))}
                              >
                                <ArrowDown />
                                {t("Nach unten", "Move down")}
                              </Dropdown.Item>
                            </>
                          )}
                        </Dropdown.Content>
                      </Dropdown.Portal>
                    </Dropdown.Root>
                </span>
              </div>
              {library && !filterMatches && (
                <a
                  className={`favorite-nav flex justify-start library-nav${screen === "library" && libraryPlace?.spaceId === space.id ? " selected" : ""}`}
                  href={`#${libraryHash(space.id)}`}
                  aria-current={screen === "library" && libraryPlace?.spaceId === space.id && !libraryPlace.bookId ? "page" : undefined}
                  onClick={() => setMobile(false)}
                >
                  <Books size={16} aria-hidden />
                  <span>{t("Bibliothek öffnen", "Open library")}</span>
                </a>
              )}
              {/* Folding keeps the tree mounted only while open. */}
              <Collapse open={!spaceClosed} className="space-tree">
                {!spaceClosed ? (
                  <div id={`space-tree-${space.id}`}>
                    <div role="tree" aria-label={t(`Seiten in ${space.name}`, `Pages in ${space.name}`)}>
                      {tree(null, space.id, 0, treeStop(space.id))}
                      {subspaceRows(space.id, 0, treeStop(space.id))}
                    </div>
                    {!activePages.some((p) => p.space_id === space.id) && !childSpaces(boot.spaces, space.id).length && (
                      <span className="sidebar-empty pl-fixed-25">{t("Noch keine Seiten", "No pages yet")}</span>
                    )}
                  </div>
                ) : null}
              </Collapse>
            </section>
              );
            })}
          {/* One live region for the sidebar: a moved space or a focused branch. */}
          <p className="sr-only" role="status" aria-live="polite">
            {branchNote || spaceMoveNote}
          </p>
          {canCreate && !branchPage && (
            <button className="add-space" onClick={() => setNewSpace(true)}>
              <Plus size={15} />
              {t("Bereich hinzufügen", "Add space")}
            </button>
          )}
          </SidebarPanel>
          {tabsActive && chatShown && tabsVisited.has("chat") && (
            <SidebarPanel tab="chat" active shown={sidebarTab === "chat"}>
              <ChatNav
                workspaceId={boot.workspace.id}
                userId={boot.user.id}
                userName={boot.user.name}
                spaces={boot.spaces}
                current={screen === "chat" ? (chatPlace?.channelId ?? "") : null}
                folded={false}
                onFold={() => {}}
                onOpen={openChatPlace}
                onNewChannel={canCreate ? () => setNewChat("channel") : null}
                onNewDirect={() => setNewChat("direct")}
                inTab
              />
            </SidebarPanel>
          )}
          {tabsActive && tabsVisited.has("favorites") && sidebarTabs.includes("favorites") && (
            <SidebarPanel tab="favorites" active shown={sidebarTab === "favorites"}>
              {hasFavorites ? (
                favoritesSection(true)
              ) : (
                <p className="sidebar-empty sidebar-tab-empty">
                  {t("Noch keine Favoriten. Markiere eine Seite mit dem Stern, damit sie hier steht.", "No favourites yet. Star a page to keep it here.")}
                </p>
              )}
            </SidebarPanel>
          )}
          {tabsActive && tasksTabShown && tabsVisited.has("tasks") && (
            <SidebarPanel tab="tasks" active shown={sidebarTab === "tasks"}>
              <SidebarTasks
                workspaceId={boot.workspace.id}
                onOpen={(pageId, rowId) => {
                  setMobile(false);
                  location.hash = rowId ? `page=${pageId}&row=${rowId}` : `page=${pageId}`;
                }}
                onAll={() => {
                  setMobile(false);
                  go("tasks");
                }}
                onError={notifyError}
                onChanged={async () => {
                  await refresh();
                }}
              />
            </SidebarPanel>
          )}
          {tabsActive && calendarShown && tabsVisited.has("calendar") && (
            <SidebarPanel tab="calendar" active shown={sidebarTab === "calendar"}>
              <SidebarCalendar
                workspaceId={boot.workspace.id}
                me={{ id: boot.user.id, name: boot.user.name }}
                meetings={meetingsShown}
                calls={featureShown("calls")}
                visible={sidebarTab === "calendar"}
                onNavigate={(hash) => {
                  setMobile(false);
                  location.hash = hash;
                }}
              />
            </SidebarPanel>
          )}
          {touchPhone && gettingStarted}
          {stackedMenu && (
            <StackedSectionMenu x={stackedMenu.x} y={stackedMenu.y} onTabs={() => chooseStacked(false)} onClose={() => setStackedMenu(null)} />
          )}
        </div>
        {!touchPhone && <div className="sidebar-bottom flex-none mx-fixed-10 max-h-[25%] overflow-auto">{gettingStarted}</div>}
        <AccountMenu
          safePadding={safeCollisionPadding()}
          boot={boot}
          phone={phone}
          sidebarMore={sidebarMore}
          settingsTools={settingsTools}
          hideSidebarTool={hideSidebarTool}
          customizeSidebarTools={customizeSidebarTools}
          extraTools={extraTools}
          t={t}
          switchWorkspace={switchWorkspace}
          reorderWorkspaces={reorderWorkspaces}
          setNewWorkspace={setNewWorkspace}
          profileSwitcher={profileSwitcher}
          hiddenTools={hiddenTools}
          go={go}
          accountItems={accountItems}
          signOut={signOut}
        />
        {/* Over the page (open drawer) the sidebar has a width of its own –
            on tablets; on phones it is as wide as the screen and has no
            edge to drag (#621, #622). */}
        {mobile && phone ? null : mobile ? (
          <SidebarResize
            key="overlay"
            width={overlayWidth}
            onWidth={setOverlayWidth}
            min={OVERLAY_MIN}
            max={OVERLAY_MAX}
            fallback={360}
            label={t("Breite der Seitenleiste über der Seite", "Width of the sidebar over the page")}
            hint={t("Ziehen zum Ändern, Doppeltippen setzt zurück", "Drag to resize, double-tap to reset")}
          />
        ) : (
          <SidebarResize
            key="docked"
            width={sidebarWidth}
            onWidth={setSidebarWidth}
            label={t("Breite der Seitenleiste", "Sidebar width")}
            hint={t("Ziehen zum Ändern, Doppelklick setzt zurück", "Drag to resize, double-click to reset")}
          />
        )}
      </aside>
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
        {offlineNotice}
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
        <header className="topbar relative" inert={!hydrated} ref={guardChromeTouches}>
          <BreadcrumbBar
            t={t}
            setMobile={setMobile}
            chooseCollapsed={chooseCollapsed}
            docList={docList}
            phone={phone}
            hint={hint}
            setDocListScreen={setDocListScreen}
            toggleDocList={toggleDocList}
            backHint={keyHints.visible ? preferredCombo("back", mac) : ""}
            forwardHint={keyHints.visible ? preferredCombo("forward", mac) : ""}
            describeStep={describeStep}
            boot={boot}
            screen={screen}
            data={data}
            spaceCrumbs={spaceCrumbs}
            titledPages={titledPages}
            recordView={recordView}
            subspaceId={subspaceId}
            librarySpace={librarySpace}
            libraryPlace={libraryPlace}
            collectionId={collectionId}
            missingPage={missingPage}
            pageId={pageId}
            busy={busy}
          />
          {/* Offline: a small icon instead of a banner over the page (#296). */}
          {!online && <OfflineStatus />}
          {screen === "page" && data?.offlineNew && localOpen ? (
            <span className="topbar-note items-center gap-fixed-7 text-muted-foreground [font-size:var(--text-xs)] journal-draft-note">
              <OfflineMark state={localOpen.state} />
              {localOpen.state === "failed"
                ? t("Nicht synchronisiert", "Not synced")
                : online && offlineQueue.syncing
                  ? t("Synchronisieren …", "Syncing …")
                  : t("Noch nicht synchronisiert", "Not yet synced")}
            </span>
          ) : screen === "page" && data?.draft ? (
            <span className="topbar-note items-center gap-fixed-7 text-muted-foreground [font-size:var(--text-xs)] journal-draft-note" role="status">
              <span className="subtle-dot size-fixed-5 [background:theme(--color-topbar-dot)] rounded-[50%]" />
              {data.draft.local
                ? t("Offline-Entwurf – wird angelegt, sobald die Verbindung zurück ist", "Offline draft – created once the connection is back")
                : t("Entwurf – wird beim ersten Schreiben angelegt", "Draft – created when you start writing")}
            </span>
          ) : screen === "page" && data ? (
            <div className="page-top-actions items-center shrink-0">
              {/* Saving and offline states cross-fade instead of switching hard.
                  On phones the cloud shows only when there is something to
                  report – changes on their way, an error – not while all is
                  saved (nor while a page that just opened checks in). Offline
                  the icon before it is the one indicator (#332). */}
              <SaveStatusBadge store={saveStatus} online={online} />
              <PresenceAvatars users={data.present.filter((u) => u.id !== boot.user.id).slice(0, 3)} />
              {!recordFull && !signedOut && <CallButton pageId={data.page.id} self={{ id: boot.user.id, name: boot.user.name }} />}
              {/* A record as a page (#231) has its own actions above it;
                  these belong to the database. */}
              {!recordFull && (<>
              {canRead && (
                <button
                  className={`icon-button read-mode-toggle topbar-phone-hidden${reading ? " active" : ""}`}
                  title={(reading ? t("Bearbeiten", "Edit") : t("Lesemodus", "Reading mode")) + hint("readMode")}
                  aria-label={reading ? t("Bearbeiten", "Edit") : t("Lesemodus", "Reading mode")}
                  aria-pressed={reading}
                  onClick={toggleReading}
                >
                  {reading ? <PencilSimple size={20} /> : <BookOpen size={20} />}
                </button>
              )}
              {data.encrypted ? (
                <button className="button compact share-button topbar-phone-hidden" onClick={() => setSpaceKeys(data.encrypted!.spaceId)}>
                  <LockKey size={15} />
                  {t("Mitglieder", "Members")}
                </button>
              ) : (
                <button
                  className="button compact share-button topbar-phone-hidden"
                  onClick={() => setShare(true)}
                >
                  <ShareNetwork size={15} />
                  {t("Teilen", "Share")}
                </button>
              )}
              {/* On phones only with open comments (and their count);
                  otherwise in the ⋯ menu. */}
              {!data.encrypted && commentsShown && (
                <button
                  title={t("Kommentare", "Comments")}
                  aria-label={openComments ? t(`Kommentare (${openComments})`, `Comments (${openComments})`) : t("Kommentare", "Comments")}
                  className={`icon-button comments-button${comments ? " active" : ""}${openComments ? " has-count" : comments ? "" : " topbar-phone-hidden"}`}
                  onClick={() => comments ? setComments(false) : showCommentsPanel()}
                >
                  <ChatCircle size={20} />
                  {openComments > 0 && <small className="comments-count">{openComments}</small>}
                </button>
              )}
              {data.encrypted && (
                <span className="e2ee-page-lock" role="img" title={t("Ende-zu-Ende-verschlüsselt", "End-to-end encrypted")} aria-label={t("Ende-zu-Ende-verschlüsselt", "End-to-end encrypted")}>
                  <LockKey size={18} weight="fill" aria-hidden="true" />
                </span>
              )}
              <ReadersButton readers={data.readers || []} />
              {data.following !== undefined && (
                <FollowButton
                  className="topbar-phone-hidden"
                  following={data.following}
                  followers={data.followers || 0}
                  onToggle={(follow) =>
                    act({ action: "page.follow", pageId: data.page.id, follow })
                  }
                />
              )}
              <button
                className={`icon-button topbar-phone-hidden ${boot.favorites.includes(data.page.id) ? "starred" : ""}`}
                title={t("Favorit", "Favourite")}
                onClick={() =>
                  act({
                    action: "favorite",
                    pageId: data.page.id,
                    value: !boot.favorites.includes(data.page.id),
                  })
                }
              >
                <Star
                  size={20}
                  weight={
                    boot.favorites.includes(data.page.id) ? "fill" : "regular"
                  }
                />
              </button>
              <PageMenu.Root label={t("Seitenaktionen", "Page actions")} sheet={sheetMenus} icon={<DotsThree size={24} />}>
                    {phone && (
                      <>
                        {/* Phones: what the top bar leaves out. Menu items
                            (a menu takes no Tab stops), their state as
                            aria-checked; follow and favourite keep the menu
                            open so the change shows. */}
                        <PageMenu.Group className="page-menu-quick">
                          {data.following !== undefined && (
                            <PageMenu.CheckboxItem
                              className="page-menu-quick-item follow"
                              checked={data.following}
                              onSelect={(e) => {
                                e.preventDefault();
                                runWorkspaceAction(act({ action: "page.follow", pageId: data.page.id, follow: !data.following }));
                              }}
                            >
                              <Bell size={22} weight={data.following ? "fill" : "regular"} />
                              <span>{t("Folgen", "Follow")}</span>
                            </PageMenu.CheckboxItem>
                          )}
                          <PageMenu.CheckboxItem
                            className="page-menu-quick-item favourite"
                            checked={boot.favorites.includes(data.page.id)}
                            onSelect={(e) => {
                              e.preventDefault();
                              runWorkspaceAction(act({ action: "favorite", pageId: data.page.id, value: !boot.favorites.includes(data.page.id) }));
                            }}
                          >
                            <Star size={22} weight={boot.favorites.includes(data.page.id) ? "fill" : "regular"} />
                            <span>{t("Favorit", "Favourite")}</span>
                          </PageMenu.CheckboxItem>
                          {data.encrypted ? (
                            <PageMenu.Item className="page-menu-quick-item" onSelect={() => setSpaceKeys(data.encrypted!.spaceId)}>
                              <LockKey size={22} />
                              <span>{t("Mitglieder", "Members")}</span>
                            </PageMenu.Item>
                          ) : (
                            <PageMenu.Item className="page-menu-quick-item" onSelect={() => setShare(true)}>
                              <ShareNetwork size={22} />
                              <span>{t("Teilen", "Share")}</span>
                            </PageMenu.Item>
                          )}
                        </PageMenu.Group>
                        {!data.encrypted && commentsShown && !openComments && !comments && (
                          <PageMenu.Item className="dropdown-item" onSelect={showCommentsPanel}>
                            <ChatCircle />
                            {t("Kommentare", "Comments")}
                          </PageMenu.Item>
                        )}
                        {canRead && (
                          <PageMenu.Item className="dropdown-item" onSelect={toggleReading}>
                            {reading ? <PencilSimple /> : <BookOpen />}
                            {reading ? t("Bearbeiten", "Edit") : t("Lesemodus", "Reading mode")}
                          </PageMenu.Item>
                        )}
                      </>
                    )}
                    {/* A journal and its days: the journal's "Heute" link as a
                        favourite of its own (#537). */}
                    {todayJournal && (
                      <PageMenu.Item className="dropdown-item" onSelect={() => runWorkspaceAction(toggleTodayFavorite(todayJournal.id))}>
                        <CalendarDot />
                        {boot.todayFavorites?.includes(todayJournal.id)
                          ? t("Heute aus Favoriten entfernen", "Remove today from favourites")
                          : t("Heute zu Favoriten", "Add today to favourites")}
                      </PageMenu.Item>
                    )}
                    {/* Grouped with labels (design review): appearance as a
                        submenu (a section of its own in the phone sheet), then
                        editing, sharing and export, the view, and managing. */}
                    <PageMenu.Sub label={t("Darstellung", "Appearance")} icon={<PaintBrush />}>
                      <PageMenu.Item
                        className="dropdown-item"
                        onSelect={() => {
                          setIconPicker(true);
                        }}
                      >
                        <Flag />
                        {t("Icon ändern", "Change icon")}
                      </PageMenu.Item>
                      {!data.encrypted && (
                        <PageMenu.Item
                          className="dropdown-item"
                          onSelect={() => setCoverPicker(true)}
                        >
                          <ImageIcon />
                          {t("Cover ändern", "Change cover")}
                        </PageMenu.Item>
                      )}
                      {/* With "Seiten in voller Breite anzeigen" on (#257) every
                          page is wide for this person: the page's own switch
                          shows as on and locked, and says why. It still
                          applies for everyone else. */}
                      <PageMenu.Item
                        className="dropdown-item"
                        disabled={allPagesWide}
                        title={
                          allPagesWide
                            ? t(
                                "Deine Einstellung „Seiten in voller Breite anzeigen“ zeigt alle Seiten in voller Breite (Einstellungen → Darstellung & Sprache).",
                                "Your setting “Show pages at full width” shows every page at full width (Settings → Appearance & language).",
                              )
                            : undefined
                        }
                        onSelect={() =>
                          act({
                            action: "page.update",
                            pageId,
                            patch: { full_width: !data.page.full_width },
                          })
                        }
                      >
                        <ArrowsOutLineHorizontal />
                        {t("Volle Breite", "Full width")}{" "}{showsFullWidth(data.page.full_width, allPagesWide) ? "✓" : ""}
                        {allPagesWide && <small className="dropdown-hint">{t("Deine Einstellung", "Your setting")}</small>}
                      </PageMenu.Item>
                      {/* "Kompakter Kopf" (#1078, modules/database-model/compact-header.ts):
                          stored with the database, for everyone. */}
                      {data.page.kind === "database" && mayEdit && !data.locked && !recordFull && (
                        <PageMenu.Item
                          className="dropdown-item"
                          onSelect={() => act(compactHeaderCommand(data.page.id, !compactHeaderOn(data.page, data.database?.settings)))}
                        >
                          <ArrowsInLineVertical />
                          {t("Kompakter Kopf", "Compact header")}{" "}{compactHeaderOn(data.page, data.database?.settings) ? "✓" : ""}
                        </PageMenu.Item>
                      )}
                      {data.page.kind === "document" && !data.encrypted && (
                        <PageMenu.Item
                          className="dropdown-item"
                          onSelect={() =>
                            act({
                              action: "page.update",
                              pageId,
                              patch: { caption_numbers: !data.page.caption_numbers },
                            })
                          }
                        >
                          <ListNumbers />
                          {t("Beschriftungen nummerieren", "Number captions")}{" "}{data.page.caption_numbers ? "✓" : ""}
                        </PageMenu.Item>
                      )}
                      <PageMenu.Item
                        className="dropdown-item"
                        onSelect={() =>
                          act({
                            action: "page.update",
                            pageId,
                            patch: {
                              font: data.page.font === "serif" ? "sans" : "serif",
                            },
                          })
                        }
                      >
                        <FileText />
                        {t("Schrift wechseln", "Change font")}
                      </PageMenu.Item>
                    </PageMenu.Sub>
                    <PageMenu.Section label={t("Bearbeiten", "Edit")}>
                      {!data.encrypted && (
                        <PageMenu.Item
                          className="dropdown-item"
                          onSelect={async () => {
                            const r = await act({
                              action: "page.duplicate",
                              pageId,
                            });
                            if (r?.id) runWorkspaceAction(openPage(String(r.id)));
                          }}
                        >
                          <Copy />
                          {t("Duplizieren", "Duplicate")}
                        </PageMenu.Item>
                      )}
                      <PageMenu.Item
                        className="dropdown-item"
                        onSelect={() => setMove(true)}
                      >
                        <ArrowRight />
                        {t("Verschieben", "Move")}
                      </PageMenu.Item>
                      {/* The sidebar's tree shows this branch (#318); on phones the drawer opens to show it. */}
                      {hasSubPages(data.page.id) && branchRef.current !== data.page.id && (
                        <PageMenu.Item
                          className="dropdown-item"
                          onSelect={() => {
                            setTreeBranch(data.page.id);
                            if (phone) setMobile(true);
                            else setDesktopCollapsed(false);
                          }}
                        >
                          <Crosshair />
                          {t("Im Seitenbaum fokussieren", "Focus in sidebar")}
                        </PageMenu.Item>
                      )}
                      {/* Its sub-pages in the document list (#1010), which stays on that place. */}
                      {hasListedChildren(docIndex, data.page.id) && (
                        <PageMenu.Item
                          className="dropdown-item"
                          onSelect={() => {
                            chooseDocPlace({ kind: "page", id: data.page.id });
                            setDocList(true);
                            if (phone) setDocListScreen(true);
                          }}
                        >
                          <ListDashes />
                          {t("Unterseiten in der Dokumentliste", "Sub-pages in the document list")}
                        </PageMenu.Item>
                      )}
                      {data.page.kind !== "database" && !data.page.journal_date && !data.encrypted && (
                        <PageMenu.Item
                          className="dropdown-item"
                          onSelect={() => setToRecord({ pageId: data.page.id })}
                        >
                          <Table />
                          {t("In Datenbank verschieben …", "Move into database …")}
                        </PageMenu.Item>
                      )}
                      {data.page.kind === "document" && editable && !data.locked && !data.encrypted && !data.draft && !data.offlineNew && (
                        <TasksMenuItem readHtml={readHtml} onSelect={() => setTasksToDatabase(true)} />
                      )}
                      {!data.encrypted && (
                        <PageMenu.Item
                          className="dropdown-item"
                          onSelect={() => setTemplateName(true)}
                        >
                          <SquaresFour />
                          {t("Als Vorlage speichern", "Save as template")}
                        </PageMenu.Item>
                      )}
                      {data.page.kind === "document" && !data.locked && !data.encrypted && (
                        <PageMenu.Item
                          className="dropdown-item"
                          onSelect={() => setSourcePage(sourceOpen ? null : data.page.id)}
                        >
                          <MarkdownLogo />
                          {sourceOpen
                            ? t("Markdown-Ansicht schließen", "Close Markdown view")
                            : editable
                              ? t("Als Markdown bearbeiten", "Edit as Markdown")
                              : t("Als Markdown anzeigen", "View as Markdown")}
                        </PageMenu.Item>
                      )}
                      {!data.encrypted && (
                        <PageMenu.Item className="dropdown-item" onSelect={() => openPageAliases(data.page.id)}>
                          <AliasIcon />
                          {t("Aliasse …", "Aliases …")}
                        </PageMenu.Item>
                      )}
                      <PageMenu.Item
                        className="dropdown-item"
                        onSelect={() =>
                          act({
                            action: "page.update",
                            pageId,
                            patch: { locked: !data.page.locked },
                          })
                        }
                      >
                        <Lock />
                        {data.page.locked ? t("Seite entsperren", "Unlock page") : t("Seite sperren", "Lock page")}
                      </PageMenu.Item>
                      {/* Protected pages (#950): marked by who may edit;
                          unmarking needs the space unlocked. */}
                      {editable && !data.locked && !data.encrypted && PROTECTABLE_KINDS.includes(data.page.kind) && (!data.protection || data.protection.rootId === data.page.id) && (
                        <PageMenu.Item
                          className="dropdown-item"
                          onSelect={() => runWorkspaceAction(act({ action: "protection.page", pageId: data.page.id, protected: !data.page.protected_at }))}
                        >
                          <LockKey />
                          {data.page.protected_at ? t("Schutz aufheben", "Remove protection") : t("Seite schützen", "Protect page")}
                        </PageMenu.Item>
                      )}
                      {data.protection && (
                        <PageMenu.Item className="dropdown-item" onSelect={() => runWorkspaceAction(lockProtectedNow())}>
                          <LockKey />
                          {t("Jetzt sperren", "Lock now")}
                        </PageMenu.Item>
                      )}
                    </PageMenu.Section>
                    <PageMenu.Section label={t("Teilen & Export", "Share & export")}>
                      {!data.encrypted && (
                        <PageMenu.Item
                          className="dropdown-item"
                          onSelect={() => setPageExport(true)}
                        >
                          <DownloadSimple />
                          {t("Exportieren", "Export")}
                        </PageMenu.Item>
                      )}
                      {!data.encrypted && (
                        <PageMenu.Item
                          className="dropdown-item"
                          onSelect={() => printOpenPage()}
                        >
                          <FileText />
                          {t("Drucken / PDF", "Print / PDF")}
                        </PageMenu.Item>
                      )}
                      <PageMenu.Item className="dropdown-item" onSelect={() => setPageQr(true)}>
                        <QrCode />
                        {t("QR-Code", "QR code")}
                      </PageMenu.Item>
                      {data.page.kind === "document" && !data.locked && !data.encrypted && (
                        <PageMenu.Item className="dropdown-item" onSelect={startPresentation}>
                          <PresentIcon />
                          {t("Präsentieren", "Present")}
                        </PageMenu.Item>
                      )}
                      {/* The desktop app: from a browser on a computer, the page
                          opens there (flowplan://open); inside the app, in a
                          window of its own. */}
                      {offerDesktopApp(currentOS(), inDesktopApp() || !!desktopApp(), nativeApp()) ? (
                        <PageMenu.Item className="dropdown-item" onSelect={() => { location.href = desktopPageLink(location.origin, data.page.id); }}>
                          <Desktop />
                          {t("In Desktop-App öffnen", "Open in desktop app")}
                        </PageMenu.Item>
                      ) : openInWindow() ? (
                        <PageMenu.Item
                          className="dropdown-item"
                          onSelect={() => openInWindow()?.(`${location.origin}${location.pathname}${pageLocationHash({ pageId: data.page.id })}`)}
                        >
                          <AppWindow />
                          {t("In neuem Fenster öffnen", "Open in new window")}
                        </PageMenu.Item>
                      ) : null}
                    </PageMenu.Section>
                    <PageMenu.Section label={t("Ansicht", "View")}>
                      {wide && (
                        <PageMenu.Item className="dropdown-item" onSelect={openSplitSearch}>
                          <SquareSplitHorizontal />
                          {splitShown ? t("Andere Seite daneben öffnen …", "Open another page beside it …") : t("Seite daneben öffnen …", "Open a page beside it …")}
                        </PageMenu.Item>
                      )}
                      {data.page.kind === "document" && !sourceOpen && (
                      <PageMenu.Item className="dropdown-item" onSelect={() => foldAllSections(true)}>
                        <ArrowsInLineVertical />
                        {t("Alle Abschnitte einklappen", "Collapse all sections")}
                      </PageMenu.Item>
                      )}
                      {data.page.kind === "document" && !sourceOpen && (
                      <PageMenu.Item className="dropdown-item" onSelect={() => foldAllSections(false)}>
                        <ArrowsOutLineVertical />
                        {t("Alle Abschnitte ausklappen", "Expand all sections")}
                      </PageMenu.Item>
                      )}
                      {data.page.kind === "document" && !data.locked && summaryRoute.availability !== "hidden" && (
                        <PageMenu.Item
                          className="dropdown-item"
                          disabled={summaryRoute.availability === "blocked"}
                          title={summaryRoute.availability === "blocked" ? t("KI hat keinen Zugriff auf diese Seite", "The AI has no access to this page") : undefined}
                          onSelect={() => {
                            setComments(false);
                            setAiSummary({ pageId: data.page.id, title: data.page.title, kind: "page", encrypted: !!data.encrypted });
                          }}
                        >
                          <Sparkle />
                          {t("Mit KI zusammenfassen", "Summarise with AI")}
                          {summaryRoute.availability === "blocked" && (
                            <small className="dropdown-hint">{t("KI hat keinen Zugriff auf diese Seite", "The AI has no access to this page")}</small>
                          )}
                        </PageMenu.Item>
                      )}
                      {data.page.kind === "document" && editable && !data.locked && !data.draft && !data.encrypted && titleRoute.availability !== "hidden" && (
                        <PageMenu.Item
                          className="dropdown-item"
                          disabled={titleRoute.availability === "blocked"}
                          onSelect={() => window.dispatchEvent(new CustomEvent("flowplan:suggest-title", { detail: data.page.id }))}
                        >
                          <Sparkle />
                          {t("Titel mit KI vorschlagen", "Suggest a title with AI")}
                          {titleRoute.availability === "blocked" && (
                            <small className="dropdown-hint">{t("KI hat keinen Zugriff auf diese Seite", "The AI has no access to this page")}</small>
                          )}
                        </PageMenu.Item>
                      )}
                    </PageMenu.Section>
                    <PageMenu.Section label={t("Verwaltung", "Manage")}>
                      <PageMenu.Item className="dropdown-item" onSelect={() => openPageReview(data.page.id)}>
                        <UserCheck />
                        {t("Besitzer und Prüfung …", "Owner and review …")}
                      </PageMenu.Item>
                      <PageMenu.Item className="dropdown-item" onSelect={() => openPageReminder({ pageId: data.page.id, rowId: null, title: data.page.title })}>
                        <BellRinging />
                        {t("Erinnern …", "Remind me …")}
                      </PageMenu.Item>
                      {!data.encrypted && (
                        <PageMenu.Item
                          className="dropdown-item"
                          onSelect={() => setHistory(true)}
                        >
                          <Clock />
                          {t("Versionsverlauf", "Version history")}
                        </PageMenu.Item>
                      )}
                      {data.page.kind === "document" && !data.encrypted && (
                        <PageMenu.Item
                          className="dropdown-item"
                          // The open editor shows or hides who wrote what.
                          onSelect={() =>
                            window.dispatchEvent(new CustomEvent("flowplan:authors", { detail: data.page.id }))
                          }
                        >
                          <UsersThree />
                          {t("Autoren anzeigen", "Show authors")}
                        </PageMenu.Item>
                      )}
                      {/* The page with every page below it – a database with its records – and their files on this device (#417). */}
                      {offlineKeep.enabled && !isPendingPage(data.page.id) &&
                        (data.encrypted ? (
                          <PageMenu.Item className="dropdown-item" disabled>
                            <CloudCheck />
                            {t("Offline behalten", "Keep offline")}
                            <small className="dropdown-hint">{t("Verschlüsselte Bereiche bleiben nur online.", "Encrypted spaces stay online-only.")}</small>
                          </PageMenu.Item>
                        ) : offlineKeep.kept({ kind: "space", id: data.page.space_id }) ? (
                          <PageMenu.CheckboxItem className="dropdown-item" checked disabled>
                            <CloudCheck />
                            {t("Offline behalten", "Keep offline")} ✓
                            <small className="dropdown-hint">{t("Der ganze Bereich wird offline behalten.", "The whole space is kept offline.")}</small>
                          </PageMenu.CheckboxItem>
                        ) : (
                          <PageMenu.CheckboxItem
                            className="dropdown-item"
                            checked={offlineKeep.kept({ kind: "page", id: data.page.id })}
                            onSelect={() => runWorkspaceAction(offlineKeep.toggle({ kind: "page", id: data.page.id }, !offlineKeep.kept({ kind: "page", id: data.page.id })))}
                          >
                            <CloudCheck />
                            {t("Offline behalten", "Keep offline")}{" "}{offlineKeep.kept({ kind: "page", id: data.page.id }) ? "✓" : ""}
                          </PageMenu.CheckboxItem>
                        ))}
                    </PageMenu.Section>
                    <PageMenu.Separator className="dropdown-separator" />
                    {/* Archive (#806): out of the tree and the search, the
                        page stays open with its banner. */}
                    <PageMenu.Item
                      className="dropdown-item"
                      onSelect={() => runWorkspaceAction(act({ action: data.page.archived_at ? "page.unarchive" : "page.archive", pageId: data.page.id }))}
                    >
                      <Archive />
                      {data.page.archived_at ? t("Aus dem Archiv holen", "Restore from archive") : t("Archivieren", "Archive")}
                    </PageMenu.Item>
                    <PageMenu.Item
                      className="dropdown-item danger"
                      onSelect={async () => {
                        // Gone at once; a refusal opens the page again.
                        const deleted = pageId;
                        const pending = act({ action: "page.delete", pageId: deleted });
                        leaveDeleted(deleted);
                        if (!(await pending) && deleted) runWorkspaceAction(openPage(deleted));
                      }}
                    >
                      <Trash />
                      {t("In den Papierkorb", "Move to trash")}
                    </PageMenu.Item>
              </PageMenu.Root>
              </>)}
            </div>
          ) : (
            <span className="topbar-note items-center gap-fixed-7 text-muted-foreground [font-size:var(--text-xs)]">
              <span className="subtle-dot size-fixed-5 [background:theme(--color-topbar-dot)] rounded-[50%]" />
              {t("Dein Raum für Ideen", "Your room for ideas")}
            </span>
          )}
        </header>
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
          {screen === "home" && !routeSettled && <RoutePendingPlaceholder inlineIcon={boot.pageIcon === "inline"} />}
          {screen === "home" && (
            <HomeScreen
              boot={boot}
              pages={activePages}
              clock={clock}
              canCreate={canCreate}
              customize={customizeHome}
              openPage={(id, target) => runWorkspaceAction(openPage(id, target))}
              addPage={(kind) => addPage(kind)}
              openCapture={() => openQuickCapture(setCapture)}
              go={go}
              mutate={mutate}
              notify={notify}
              notifyError={notifyError}
              onHome={(home) => setBoot((b) => ({ ...b, home }))}
              footnote={
                <div className="home-footnote">
                  <Stack size={16} />
                  <span>{t("Weniger suchen. Mehr bewegen.", "Search less. Get more done.")}</span>
                  {keyHints.visible && shortcutHint("search", mac) && (
                    <span className="kbd-hint">{t(`${shortcutHint("search", mac)} zum schnellen Finden`, `${shortcutHint("search", mac)} to find things fast`)}</span>
                  )}
                </div>
              }
            />
          )}
          {screen === "page" && (busy || !data) ? (
            busy ? (
              <div className="page-layout">
                <div className={openingPage ? pageContentClass(openingPage, {
                  fullWidth: showsFullWidth(openingPage.full_width, allPagesWide),
                  blockRoom: openingKind === "document" && !reading && !openingPage.locked,
                }) : "page-content"}>
                  <PageSkeleton
                    knownTitle={openingPage?.title}
                    inlineIcon={boot.pageIcon === "inline"}
                    cover={!!openingPage?.cover}
                    kind={openingKind === "database" ? "database" : "document"}
                    view={lastViewTypeOf(pageId)}
                  />
                </div>
              </div>
            ) : missingPage && missingPage.id === pageId ? (
              <PageMissing
                status={missingPage.status}
                onHome={() => go("home")}
                // The place before, if this tab has one; otherwise the start page.
                onBack={() => {
                  if (!goBack()) go("home");
                }}
              />
            ) : (
              <div className="loading-content p-fixed-50 text-muted-foreground [font-size:var(--text-md)]">{t("Seite nicht verfügbar.", "Page not available.")}</div>
            )
          ) : (
            screen === "page" &&
            data && (
              <div className={`page-layout ${comments && commentsShown && !recordFull ? "with-comments" : ""}${boardFull ? " board-full" : ""}`}>
                <article
                  data-revalidating={revalidating ? "true" : undefined}
                  className={pageContentClass(data.page, { fullWidth: showsFullWidth(data.page.full_width, allPagesWide), blockRoom, extra: `${recordFull ? "record-full-page" : ""} ${data.journalDay ? "journal-day-page" : ""} ${boardFull ? "board-full" : ""} ${compactHead ? COMPACT_HEADER_CLASS : ""}`.trim() })}
                >
                  {/* A record as a page of its own (#231): only the record. */}
                  {!recordFull && (<>
                  {/* A draft of a saved page template (#461): save it into the template or discard it. */}
                  {data.templateDraft && (
                    <TemplateDraftBar
                      key={data.page.id}
                      draft={data.templateDraft}
                      placeholders={
                        data.page.kind === "document"
                          ? contextOf(boot.taxonomy?.properties ?? [], data.page.space_id).map((p) => ({ id: p.id, name: p.name, type: p.type, options: p.options }))
                          : undefined
                      }
                      pageId={data.page.id}
                      workspaceId={boot.workspace.id}
                      onError={notifyError}
                      onDone={(outcome) => {
                        appCache().delete(pageKey(data.page.id));
                        currentId.current = null;
                        go("home");
                        setPageId(null);
                        setData(null);
                        notify(outcome === "saved" ? t("Vorlage gespeichert", "Template saved") : t("Entwurf verworfen", "Draft discarded"));
                        refreshInBackground();
                      }}
                    />
                  )}
                  {!boardFull && !compactHead && <PageCover page={data.page} images={data.images} onChange={editable ? () => setCoverPicker(true) : undefined} />}
                  {/* A page of a library (#329): its book and the next page to read. */}
                  {pageLibrary && <BookNav space={pageLibrary} pages={activePages} pageId={data.page.id} />}
                  {data.journalDay && !data.locked && (
                    // A day page: previous and next entry, today, a month picker (#49).
                    <JournalDayNav
                      date={data.journalDay.date}
                      today={localDay()}
                      days={(treeIndex.get(data.journalDay.journalId) || []).filter((p) => p.journal_date)}
                      onOpen={(id) => runWorkspaceAction(openPage(id))}
                      onToday={() => runWorkspaceAction(openJournalToday(data.journalDay!.journalId))}
                      onCreate={editable && canCreate ? (date) => runWorkspaceAction(openJournalDate(data.journalDay!.journalId, date)) : undefined}
                    />
                  )}
                  {/* "Seitensymbol" (#214, app/page-icon-inline.css): the large
                      icon above the title, or small on the title's first line.
                      A whiteboard has them in its title card (#994). */}
                  {!boardFull && (<>
                  {/* "Kompakter Kopf" (#1078): the title goes into the view
                      tabs' row (headTitle below); icon, cover and properties
                      stay hidden. */}
                  {!compactHead && <PageHeader
                    page={data.page}
                    readOnly={!editable || !!data.draft}
                    kindOff={kindOff}
                    onIcon={editable && !data.draft ? () => setIconPicker(true) : undefined}
                    onAddCover={editable && !data.encrypted && !data.draft && !data.offlineNew ? () => setCoverPicker(true) : undefined}
                    onTitle={(title) => runWorkspaceAction(act({ action: "page.update", pageId, patch: { title } }))}
                    aiTitle={
                      data.page.kind === "document" && !data.locked && !data.encrypted && titleRoute.availability === "ok"
                        ? { route: titleRoute, hasContent: htmlHasContent(data.html || "") }
                        : undefined
                    }
                    title={
                      data.encrypted?.encryptTitles ? (
                        <EncryptedTitleInput
                          page={data.page}
                          title={titledPages.find((p) => p.id === data.page.id)?.title ?? ""}
                          editable={editable}
                          onSave={(cipher) => act({ action: "e2ee.title", pageId: data.page.id, cipher })}
                          onError={(message) => notifyError(new Error(message))}
                        />
                      ) : undefined
                    }
                  />}
                  {data.offlineNew ? (
                    localOpen && (
                      <OfflinePageNotice
                        state={localOpen.state}
                        reason={localOpen.reason}
                        syncing={offlineQueue.syncing}
                        online={online}
                        kind={data.page.kind}
                        html={readHtml}
                        onRetry={() => offlineQueue.retry(data.page.id)}
                        onDiscard={() => {
                          offlineQueue.discard(data.page.id);
                          currentId.current = null;
                          go("home");
                          setPageId(null);
                        }}
                      />
                    )
                  ) : data.draft ? (
                    <p className="journal-draft-hint m-[0_0_theme(--spacing-fixed-14)] p-[theme(--spacing-fixed-9)_theme(--spacing-fixed-12)] text-secondary-text [font-size:var(--text-md)] [line-height:1.45]" role="note">
                      {data.draft.local
                        ? t(
                            "Du bist offline: Was du hier schreibst, bleibt auf diesem Gerät und kommt in die Seite des Tages, sobald die Verbindung zurück ist.",
                            "You're offline: what you write here stays on this device and goes into the day's page as soon as the connection is back.",
                          )
                        : t(
                            "Noch nicht gespeichert: Die Seite für heute wird angelegt, sobald du etwas schreibst, eine Aufgabe abhakst, einen Wert einträgst oder eine Datei hinzufügst.",
                            "Not saved yet: today's page is created as soon as you write something, tick a task, enter a value or add a file.",
                          )}
                    </p>
                  ) : (
                    <>
                      {/* Review, tags and properties (#70). */}
                      {!compactHead && <PageMetaBar page={data.page} taxonomy={boot.taxonomy} meta={data.properties} collapsedChoice={data.propertiesCollapsed} members={boot.members} editable={editable} act={act} spaces={boot.spaces} userId={boot.user.id} />}
                    </>
                  )}
                  </>)}
                  {since?.pageId === data.page.id && since.value && (
                    <SinceVisitBanner
                      since={since.value}
                      onDismiss={() =>
                        setSince({ pageId: data.page.id, value: null })
                      }
                    />
                  )}
                  </>)}
                  <OfflineFailedUploads
                    failed={offlineQueue.failed.filter((f) => f.change.kind === "upload" && f.change.pageId === data.page.id && !f.cause)}
                    onRetry={(fileId) => offlineQueue.retry(fileId)}
                    onDiscard={(fileId) => offlineQueue.discardFile(fileId)}
                  />
                  {/* A part that fails (offline, not in the copy) shows a
                      message instead of taking the app down (#47). */}
                  <ViewBoundary key={`view-${data.page.id}`}>
                  {/* The lock screens first: a locked page of any kind –
                      a database too – comes without its content (#950). */}
                  {data.locked?.protected ? (
                    <ProtectedLockScreen info={data.locked.protected} onUnlocked={refresh} />
                  ) : data.locked ? (
                    <JournalLockScreen
                      journalId={data.locked.journalId}
                      canReset={!!data.locked.canReset}
                      onUnlocked={refresh}
                    />
                  ) : isOpenDatabase(data) ? (
                    <>
                      {!recordFull && (
                        <OfflinePending
                          count={offlineQueue.queue.filter((c) => c.pageId === data.page.id && c.kind !== "page" && c.kind !== "upload").length}
                          syncing={offlineQueue.syncing}
                        />
                      )}
                      <DatabaseView
                        key={data.page.id}
                        routeNavigation
                        page={data.page}
                        userId={boot.user.id}
                        onRefresh={refresh}
                        data={{
                          ...data,
                          rows: applyQueue(
                            data.rows,
                            offlineQueue.queue,
                            data.page.id,
                            { fields: data.database.fields, creator: boot.user.id },
                          ),
                        }}
                        members={boot.members}
                        pages={activePages}
                        editable={editable}
                        ai={uiAi}
                        favoriteRows={boot.favoriteRows}
                        mutate={mutate}
                        onError={notifyError}
                        onRecordView={setRecordView}
                        onPageDrop={phone ? undefined : (source) => dropOnDatabase(source, data.page.id)}
                        onFilesDrop={phone ? undefined : (dropped) => dropFilesOnDatabase(dropped, data.page)}
                        onFilesPick={(files) => dropFilesOnDatabase(files.map((file) => ({ file })), data.page)}
                        onSortInbox={boot.captureInbox?.pageId === data.page.id ? () => setInboxSort(data.page.id) : undefined}
                        onRows={(update) => setPageRows(data.page.id, update)}
                        headTitle={
                          compactHead ? (
                            <CompactPageTitle
                              page={data.page}
                              readOnly={!editable}
                              kindOff={kindOff}
                              onTitle={(title) => runWorkspaceAction(act({ action: "page.update", pageId, patch: { title } }))}
                              title={
                                data.encrypted?.encryptTitles ? (
                                  <EncryptedTitleInput
                                    page={data.page}
                                    title={titledPages.find((p) => p.id === data.page.id)?.title ?? ""}
                                    editable={editable}
                                    onSave={(cipher) => act({ action: "e2ee.title", pageId: data.page.id, cipher })}
                                    onError={(message) => notifyError(new Error(message))}
                                  />
                                ) : undefined
                              }
                            />
                          ) : undefined
                        }
                      />
                    </>
                  ) : data.page.kind === "journal" && data.journal ? (
                    <JournalView
                      pageId={data.page.id}
                      workspaceId={data.page.workspace_id}
                      spaceId={data.page.space_id}
                      days={data.journal.days}
                      settings={data.journal.settings}
                      editable={editable}
                      onOpen={(id) => runWorkspaceAction(openPage(id))}
                      onCreateDay={canCreate ? (date) => runWorkspaceAction(openJournalDate(data.page.id, date)) : undefined}
                      onRoll={rollJournal}
                      onToday={() => runWorkspaceAction(openJournalToday(data.page.id))}
                      revealDays={revealJournalDays === data.page.id}
                      onRevealed={() => setRevealJournalDays(null)}
                      onChanged={refresh}
                      onError={notifyError}
                    />
                  ) : data.page.kind === "notebook" && data.notebook ? (
                    <NotebookView key={data.page.id} pageId={data.page.id} userId={boot.user.id} title={data.page.title} notebook={data.notebook} workspaceId={data.page.workspace_id} editable={editable && !data.page.locked} onError={(message) => notifyError(message)} />
                  ) : data.page.kind === "dashboard" && data.dashboard ? (
                    <DashboardView key={data.page.id} pageId={data.page.id} dashboard={data.dashboard} editable={editable} userId={boot.user.id} members={boot.members} pages={activePages} onRefresh={refresh} onError={notifyError} />
                  ) : data.page.kind === "workflow" && data.workflow ? (
                    <WorkflowView
                      key={`${data.page.id}-${data.workflow.draft?.generation || ""}`}
                      pageId={data.page.id}
                      workspaceId={data.page.workspace_id}
                      workflow={data.workflow}
                      editable={editable && !data.page.locked}
                      pages={activePages.map((p) => ({ id: p.id, title: p.title, kind: p.kind, icon: p.icon, space_id: p.space_id, parent_id: p.parent_id }))}
                      spaces={boot.spaces.map((s) => ({ id: s.id, name: s.name }))}
                      members={[boot.user, ...boot.members.filter((m) => m.id !== boot.user.id)].map((m) => ({ id: m.id, name: m.name }))}
                      me={{ id: boot.user.id, name: boot.user.name }}
                      onReload={refresh}
                      onError={notifyError}
                    />
                  ) : data.page.kind === "whiteboard" && data.whiteboard ? (
                    <Whiteboard
                      key={`${data.page.id}-${data.whiteboard.generation}`}
                      pageId={data.page.id}
                      state={data.whiteboard.state}
                      generation={data.whiteboard.generation}
                      editable={editable}
                      PageCardDocument={PageCardDocument}
                      pages={activePages.map((p) => ({
                        id: p.id,
                        title: p.title,
                        icon: p.icon,
                        kind: p.kind,
                        journal_date: p.journal_date,
                        aliases: p.aliases,
                      }))}
                      members={boot.members}
                      workspaceId={data.page.workspace_id}
                      onReload={refresh}
                      onError={notifyError}
                      onOpenPage={(id) => runWorkspaceAction(openPage(id))}
                      userId={boot.user.id}
                      userName={boot.user.name}
                      demo={!!boot.user.demo}
                    />
                  ) : (
                    <>
                    {data.journalDay && (
                      <JournalDayBar
                        key={data.page.id}
                        pageId={data.page.id}
                        ensure={data.draft ? () => ensureDraftDay(data) : undefined}
                        trackers={data.journalDay.trackers}
                        entry={data.journalDay.entry}
                        options={data.journalDay.options}
                        editable={editable}
                        onError={notifyError}
                      />
                    )}
                    {data.encrypted ? (
                      <EncryptedPage
                        key={data.page.id}
                        userId={boot.user.id}
                        page={data.page}
                        spaceId={data.encrypted.spaceId}
                        title={titledPages.find((p) => p.id === data.page.id)?.title ?? data.page.title}
                        editable={editable}
                        onStatus={setStatus}
                        onError={(message) => notifyError(new Error(message))}
                      />
                    ) : (
                    <DocumentEditor
                      key={`${data.page.id}-${data.generation}-${epoch}`}
                      draft={
                        openedLocal.current.has(data.page.id)
                          ? {
                              // Made offline (#370): created by the offline
                              // queue; until then the editor keeps the text
                              // here as for a server away.
                              ensure: async () => {
                                if (isPendingPage(data.page.id)) {
                                  sendPendingNow();
                                  throw new TypeError("Offline page not created yet");
                                }
                                return true;
                              },
                            }
                          : data.draft?.local
                          ? {
                              // The day opens in its place once created; until
                              // then the editor waits as for a server away.
                              ensure: async () => {
                                if (await flushOfflineDay(data.page.id)) return false;
                                throw new TypeError("Offline draft not created yet");
                              },
                              journal: true,
                            }
                          : data.draft
                            ? { ensure: () => ensureDraftDay(data), journal: true }
                            : undefined
                      }
                      generation={data.generation}
                      pageId={data.page.id}
                      userId={boot.user.id}
                      pages={activePages}
                      members={boot.members}
                      state={data.state}
                      captionNumbers={!!data.page.caption_numbers}
                      html={data.html}
                      editable={editable}
                      onStatus={setStatus}
                      onError={notifyError}
                      onHtml={data.draft?.local ? setOfflineDayHtml : setHtml}
                      transcription={!!boot.instance?.transcription}
                      source={sourceOpen}
                      sourceNotice={
                        data.page.locked
                          ? t("Die Seite ist gesperrt. Zum Bearbeiten zuerst entsperren.", "The page is locked. Unlock it first to edit.")
                          : reading
                            ? t("Im Lesemodus lässt sich der Text nur ansehen.", "In reading mode the text can only be viewed.")
                            : undefined
                      }
                      onSourceClose={() => setSourcePage(null)}
                      readOnlyHint={
                        reading
                          ? t("Im Lesemodus nicht änderbar", "Cannot be changed in reading mode")
                          : data.page.locked
                            ? t("Die Seite ist gesperrt – nicht änderbar", "The page is locked – cannot be changed")
                            : undefined
                      }
                    />
                    )}
                    {data.journalDay && data.journalDay.options?.completed !== false && (
                      <JournalCompleted key={`completed-${data.page.id}`} pageId={data.page.id} journalId={data.journalDay.journalId} />
                    )}
                    </>
                  )}
                  </ViewBoundary>
                  {/* A whiteboard's head floats over the board (#994). */}
                  {boardFull && (
                    <WhiteboardTitleCard
                      head={
                        <PageHeader
                          page={data.page}
                          readOnly={!editable}
                          kindOff={kindOff}
                          onIcon={editable ? () => setIconPicker(true) : undefined}
                          onTitle={(title) => runWorkspaceAction(act({ action: "page.update", pageId, patch: { title } }))}
                        />
                      }
                      more={<PageMetaBar page={data.page} taxonomy={boot.taxonomy} meta={data.properties} collapsedChoice={data.propertiesCollapsed} members={boot.members} editable={editable} act={act} spaces={boot.spaces} userId={boot.user.id} />}
                      links={pageFoot}
                    />
                  )}
                  {pageLibrary && !data.draft && !recordFull && <BookNext space={pageLibrary} pages={activePages} pageId={data.page.id} />}
                  {!data.draft && !recordFull && !boardFull && pageFoot}
                </article>
                {aiSummary?.pageId === data.page.id && !comments && (
                  <AiSummaryPanel target={aiSummary} onClose={() => setAiSummary(null)} />
                )}
                {comments && commentsShown && !recordFull && (
                  <aside className="comments-panel">
                    <header>
                      <h3>{t("Kommentare", "Comments")}</h3>
                      <button
                        className="icon-button"
                        aria-label={t("Kommentare schließen", "Close comments")}
                        onClick={() => setComments(false)}
                      >
                        <X />
                      </button>
                    </header>
                    <CommentHub
                      key={data.page.id}
                      pageId={data.page.id}
                      comments={data.comments}
                      textComments={data.page.kind === "document"}
                      canResolve={data.role !== "viewer"}
                      userId={boot.user.id}
                      act={act}
                      time={(value) => relativeTime(value, clock, locale)}
                    />
                    {/* Formatted, with attachments and page mentions (#450). */}
                    <PageCommentField pageId={data.page.id} act={act} placeholder={t("Schreibe einen Kommentar …", "Write a comment …")} />
                  </aside>
                )}
              </div>
            )
          )}
          {screen === "trash" && (
            <TrashView
              boot={boot}
              act={act}
              clock={clock}
              locale={locale}
              onOpenRecord={(pageId, rowId) => runWorkspaceAction(openPage(pageId, { pageId, rowId }))}
              onPurgeSpace={(space) => setSpaceManager({ space, purge: true })}
            />
          )}
          {screen === "study" && <StudyScreen workspaceId={boot.workspace.id} userId={boot.user.id} spaces={boot.spaces} onOpenPage={(id) => runWorkspaceAction(openPage(id))} />}
          {studyDeck && <StudyFocus key={studyDeck.pageId} pageId={studyDeck.pageId} title={studyDeck.title || t("Lernen", "Study")} onClose={() => setStudyDeck(null)} />}
          {aiCards && (
            <StudyAiCards open onClose={() => setAiCards(null)} workspaceId={boot.workspace.id} spaces={boot.spaces} start={aiCards} onOpenPage={(id) => runWorkspaceAction(openPage(id))} />
          )}
          {screen === "media" && (
            <MediaLibrary
              workspaceId={boot.workspace.id}
              act={act}
              onOpen={(id) => runWorkspaceAction(openPage(id))}
              onOpenTrash={() => go("trash")}
              onUpload={canCreate ? () => setFileUploadDialog(true) : undefined}
              renderTarget={(props) => <MediaTargetDialog {...props} spaces={boot.spaces} pages={activePages} />}
            />
          )}
          {screen === "subspace" &&
            (() => {
              const sub = subspaceId ? boot.spaces.find((sp) => sp.id === subspaceId && !sp.deleted_at) : undefined;
              if (!sub) return <div className="loading-content p-fixed-50 text-muted-foreground [font-size:var(--text-md)]">{t("Unterbereich nicht verfügbar.", "Sub-space not available.")}</div>;
              const manage = manageableSpaces.has(sub.id);
              return (
                <SubspaceOverview
                  key={sub.id}
                  space={sub}
                  spaces={boot.spaces}
                  pages={activePages}
                  taxonomy={boot.taxonomy}
                  members={boot.members}
                  clock={clock}
                  canEdit={canCreate}
                  canManage={manage}
                  onOpenPage={(id) => openPageByClick(id)}
                  onOpenSpace={openSubspace}
                  onNewPage={() => addPage("document", null, sub.id)}
                  onNewSubspace={() => setNewSubspace({ id: sub.id, name: sub.name })}
                  onSettings={() => setSpaceManager({ space: sub })}
                  act={act}
                />
              );
            })()}
          {screen === "library" && !libraryPlace && (
            <LibraryHome
              spaces={boot.spaces}
              pages={activePages}
              userId={boot.user.id}
              workspaceId={boot.workspace.id}
              visits={boot.recentVisits || []}
              clock={clock}
              manageable={manageableSpaces}
              workspaceOwner={boot.workspace.role === "owner"}
              onManageShelf={(space) => setSpaceManager({ space })}
            />
          )}
          {screen === "library" &&
            libraryPlace &&
            (librarySpace ? (
              <LibraryView
                space={librarySpace}
                pages={activePages}
                bookId={libraryPlace?.bookId ?? null}
                chapterId={libraryPlace?.chapterId ?? null}
                workspaceId={boot.workspace.id}
                visits={boot.recentVisits || []}
                clock={clock}
                canEdit={canCreate}
                onCreate={(parentId, title) => createLibraryPage(librarySpace.id, parentId, title)}
                onRename={(pageId, title) => act({ action: "page.update", pageId, patch: { title } })}
                userId={boot.user.id}
                manage={manageableSpaces.has(librarySpace.id)}
                workspaceOwner={boot.workspace.role === "owner"}
                onManageShelf={() => setSpaceManager({ space: librarySpace })}
                onShareBook={(id) =>
                  runWorkspaceAction(openPage(id, { pageId: id, edit: true }).then(() => setShare(true)))
                }
              />
            ) : (
              <div className="loading-content p-fixed-50 text-muted-foreground [font-size:var(--text-md)]">{t("Bibliothek nicht verfügbar.", "Library not available.")}</div>
            ))}
          {screen === "collection" && collectionId && (
            <CollectionView
              boot={boot}
              collectionId={collectionId}
              onOpen={(id) => runWorkspaceAction(openPage(id))}
              onEdit={(c) => setCollectionDraft(c)}
              onDuplicate={(c) => runWorkspaceAction(duplicateCollection(c))}
              onDelete={(c) => runWorkspaceAction(deleteCollection(c))}
            />
          )}
          {screen === "tags" && (
            <TagView
              boot={boot}
              pages={activePages}
              onOpen={(id) => runWorkspaceAction(openPage(id))}
              onError={notifyError}
              act={act}
            />
          )}
          {screen === "graph" && (
            <PageGraph
              workspaceId={boot.workspace.id}
              currentId={pageId}
              onOpen={(id, rowId) => (rowId ? (location.hash = pageLocationHash({ pageId: id, rowId })) : runWorkspaceAction(openPage(id)))}
              onError={notifyError}
            />
          )}
          {screen === "tasks" && (
            <MyTasks
              workspaceId={boot.workspace.id}
              workspaces={boot.workspaces}
              onOpen={(pageId, rowId) => {
                location.hash = rowId ? `page=${pageId}&row=${rowId}` : `page=${pageId}`;
              }}
              onError={notifyError}
              onChanged={refreshInBackground}
              onSeen={markTasksSeen}
            />
          )}
          {screen === "chat" && chatPlace && (chatShown || chatPlace.channelId) && <ChatView ctx={chatCtx} place={chatPlace} />}
          {screen === "meetings" && (meetingsShown || meetingId) && (
            <MeetingScreen
              ctx={meetingCtx}
              selected={meetingId}
              databases={meetingDatabases}
              navigate={(hash) => {
                location.hash = hash;
              }}
              openPage={(pageId) => {
                location.hash = pageLocationHash({ pageId });
              }}
            />
          )}
          {screen === "meetings" && !meetingsShown && !meetingId && (
            <div className="loading-content p-fixed-50 text-muted-foreground [font-size:var(--text-md)]">{t("Meetings sind in diesem Arbeitsbereich ausgeschaltet.", "Meetings are switched off in this workspace.")}</div>
          )}
          {screen === "chat" && chatPlace && !chatShown && !chatPlace.channelId && (
            <div className="loading-content p-fixed-50 text-muted-foreground [font-size:var(--text-md)]">{t("Der Chat ist in diesem Arbeitsbereich ausgeschaltet.", "Chat is switched off in this workspace.")}</div>
          )}
          {screen === "inbox" && (
            <div className="utility-content inbox-screen">
              <Inbox
                notifications={boot.notifications}
                more={!!boot.notificationsMore}
                unread={unreadNotifications}
                members={boot.members}
                workspaces={boot.workspaces}
                clock={clock}
                locale={locale}
                act={act}
                onOpen={openNotification}
                onWorkspace={(n, id, hash) => runWorkspaceAction(openAddedWorkspace(n, id, hash))}
              />
            </div>
          )}
          {screen === "settings" && (
            <Settings
              key={boot.workspace.id}
              onWorkspaceExit={(id) => {
                if (id) return switchWorkspace(id);
                window.location.assign("/");
              }}
              onRefresh={refresh}
              boot={boot}
              mutate={mutate}
              onError={notifyError}
              theme={theme}
              setTheme={chooseTheme}
              describePlace={describeStep}
            />
          )}
        </div>
          </div>
          {splitShown &&
            tabs.layout &&
            tabs.shown
              .filter((i) => i > 0)
              .map((i) => {
                const frame = tabs.layout!.frames[i];
                const box = tabs.boxes.get(i);
                if (!frame || !box) return null;
                const place = placeOf(tabOf(frame));
                const pageId = pageOfPlace(place);
                const panelId = `frame-panel-${i}`;
                let reload = splitReloads.current.get(i);
                if (!reload) splitReloads.current.set(i, (reload = { current: null }));
                const main = tabs.boxes.get(0);
                const bar = (
                  <TabBar
                    tabs={tabs}
                    frame={frame}
                    index={i}
                    frames={tabs.shown.length}
                    focused={tabs.focused === i}
                    wide={wide}
                    describe={describeTab}
                    panelId={panelId}
                  />
                );
                // The chat (#951) shows in the split view as well.
                const sideChat = !pageId ? parseChatHash(place) : null;
                const content = sideChat ? (
                  <section className="split-pane chat-pane" aria-label={t(`Geteilte Ansicht: ${describeTab(place).title}`, `Split view: ${describeTab(place).title}`)}>
                    {bar}
                    <div className="split-pane-scroll" id={panelId} role="tabpanel">
                      <ChatView key={place} ctx={{ ...chatCtx, navigate: (hash) => { tabs.openPlace(hash, "here", i); } }} place={sideChat} pane />
                    </div>
                  </section>
                ) : !pageId ? (
                  // A screen of the app (start page, inbox, settings …) shows
                  // in the main frame only.
                  <SplitUnsupported
                    tabBar={bar}
                    title={describeTab(place).title}
                    stacked={!!main && main.y + main.h <= box.y + 1e-6}
                    panelId={panelId}
                    onOpenMain={() => tabs.move(i, frame.active, 0, Number.MAX_SAFE_INTEGER)}
                  />
                ) : (
                  <SplitPane
                    key={`${frame.active}:${pageId}`}
                    pageId={pageId}
                    panelId={panelId}
                    tabBar={bar}
                    userId={boot.user.id}
                    userName={boot.user.name}
                    demo={!!boot.user.demo}
                    pages={activePages}
                    members={boot.members}
                    ai={uiAi}
                    transcription={!!boot.instance?.transcription}
                    onOpenMain={() => tabs.move(i, frame.active, 0, Number.MAX_SAFE_INTEGER)}
                    onOpenPage={(id) => tabs.openPlace(`page=${id}`, "here", i) || runWorkspaceAction(openPage(id))}
                    taxonomy={boot.taxonomy}
                    spaces={boot.spaces}
                    recordParents={boot.recordParents}
                    allPagesWide={allPagesWide}
                    onAddSubPage={(parentId, spaceId) => addPage("document", parentId, spaceId)}
                    onChanged={refreshInBackground}
                    reloadRef={reload}
                    workspaceId={boot.workspace.id}
                    cachePolicy={cachePolicy}
                    offlineQueue={offlineQueue}
                  />
                );
                // Keyed by the frame's active tab: the frame stays mounted
                // when the frames before it close (its index changes).
                return (
                  <div key={frame.active} className={`split-frame flex-col min-w-[0] min-h-[0]${box.h < 0.999 ? " split-short" : ""}`} data-split-frame={i} style={boxVars(box)}>
                    {content}
                  </div>
                );
              })}
          {/* The dividers between frames: pointer and arrow keys, a
              double-click gives the frames of that row or column the same size. */}
          {splitShown &&
            tabs.dividers.map((d) => {
              const row = d.direction === "row";
              const pairBox = () => {
                const room = splitRow.current?.getBoundingClientRect();
                return room ? { left: room.left + room.width * d.pair.x, top: room.top + room.height * d.pair.y, width: room.width * d.pair.w, height: room.height * d.pair.h } : null;
              };
              // Each frame keeps its minimum size (measured when used: the
              // room is not known before the first render).
              const limits = () => {
                const room = splitRow.current?.getBoundingClientRect();
                const size = room ? (row ? room.width * d.pair.w : room.height * d.pair.h) : 0;
                return size ? splitLimits(size, row ? MIN_FRAME_WIDTH : MIN_FRAME_HEIGHT) : undefined;
              };
              const line = row ? { x: d.position, y: d.pair.y, w: 0, h: d.pair.h } : { x: d.pair.x, y: d.position, w: d.pair.w, h: 0 };
              return (
                <SplitDivider
                  key={d.key}
                  value={Math.round(d.share * 100)}
                  onChange={(value) => tabs.resize(d.path, d.at, value / 100, (limits()?.min ?? SPLIT_MIN) / 100)}
                  onReset={() => tabs.equalize(d.path)}
                  container={pairBox}
                  direction={row ? "side" : "stacked"}
                  limits={limits}
                  className="split-tree-divider"
                  style={boxVars(line, -4)}
                />
              );
            })}
          {tabs.drag && wide && <FrameDrop tabs={tabs} />}
          {pageDrag && wide && (
            <PageEdgeDrop
              canStack={tabs.canStack}
              onDrop={(id, direction) => {
                setPageDrag(false);
                // At the window's edge (#993); with four frames, into the other frame as before.
                if (!tabs.openSplit(`page=${id}`, null, direction === "stacked" ? "bottom" : "right")) openSplit(id, 0);
              }}
            />
          )}
        </div>
      </main>
      {newChat && <ChatNewDialogs ctx={chatCtx} kind={newChat} onClose={() => setNewChat(null)} />}
      {planning && meetingsShown && (
        <MeetingWizard
          ctx={meetingCtx}
          calendar={planning.calendar ?? null}
          initialStart={planning.start}
          onClose={() => setPlanning(null)}
          onSaved={(id) => {
            setPlanning(null);
            location.hash = meetingHash(id);
          }}
        />
      )}
      {connectingCalendar && !boot.user.demo && (
        <CalendarWizard
          journals={calendarTargets.journals}
          databases={calendarTargets.databases}
          demo={!!boot.user.demo}
          initial={connectingCalendar}
          onClose={() => setConnectingCalendar(null)}
        />
      )}
      {/* The docked side panel's place (modules/settings-kit/ui/side-panel.tsx). */}
      <div id={SIDE_DOCK_ROOT} className="side-dock-root" />
      {!signedOut && <CallHost self={{ id: boot.user.id, name: boot.user.name, admin: !!boot.user.isAdmin }} />}
      <AppPromo paused={onboarding} />
      {/* Offline use on a device the introduction did not run on (#295):
          for people who went through the introduction (it asks there), once
          per device, not while it is open. */}
      {!onboarding && boot.gettingStarted && !desktopOfflineAsk && (
        <OfflineOfferPrompt userId={boot.user.id} workspaceId={boot.workspace.id} guest={!!boot.workspace.guest} demo={!!boot.user.demo} />
      )}
      {desktopOfflineAsk && (
        <OfflineOfferPrompt
          key={desktopOfflineAsk.id}
          userId={boot.user.id}
          workspaceId={boot.workspace.id}
          guest={!!boot.workspace.guest}
          demo={!!boot.user.demo}
          request
          onEnabled={async () => {
            await offlineKeep.toggle(desktopOfflineAsk, true);
          }}
          onClosed={() => setDesktopOfflineAsk(null)}
        />
      )}
      {/* #marketplace-import and "Vorlage aus Datei importieren" (modules/editor-kit/ui/marketplace.tsx). */}
      <MarketplaceReceiver
        config={boot.instance?.marketplace}
        boot={boot}
        onSwitchWorkspace={(id) => switchWorkspace(id)}
        onImported={async (result) => {
          await refresh().catch(refreshFailed);
          if (result.pageId) runWorkspaceAction(openPage(result.pageId));
        }}
      />
      {onboarding && (
        <Onboarding
          boot={boot}
          theme={theme}
          chooseTheme={chooseTheme}
          mutate={(b) => mutate({ workspaceId: boot.workspace.id, ...b })}
          refresh={refresh}
          initialStep={onboardingStep}
          firstRun={firstIntro}
          onOpenPage={(pageId) => runWorkspaceAction(openPage(pageId))}
          onOpenHash={(hash) => {
            location.hash = hash;
          }}
          onClose={() => {
            setOnboarding(false);
            setOnboardingStep(undefined);
            setFirstIntro(false);
          }}
        />
      )}
      {setupCode !== null && (
        <SetupLinkDialog
          code={setupCode}
          isAdmin={!!boot.user.isAdmin}
          demo={!!boot.user.demo}
          ai={boot.ai}
          mutate={(b) => mutate({ workspaceId: boot.workspace.id, ...b })}
          workspaceId={boot.workspace.id}
          onClose={() => setSetupCode(null)}
        />
      )}
      {/* "Drucken / PDF" with options and presets (#215). */}
      <PrintDialogHost
        settings={boot.print}
        workspace={boot.printPresets}
        workspaceId={boot.workspace.id}
        owner={boot.workspace.role === "owner" && !boot.workspace.guest}
        command={(body) => api("/api/command", body)}
      />
      {/* "Neu in Flowplan" (#223): once after an update, and on request. */}
      <WhatsNew
        notes={boot.updateNotes}
        paused={onboarding}
        onSeen={() => api("/api/command", { action: "profile.updateNotes", seen: true })}
      />
      <FindInPage open={find.open} focusKey={find.key} onClose={() => setFind((f) => ({ ...f, open: false }))} />
      <KeyboardShortcuts
        open={shortcuts}
        onClose={() => setShortcuts(false)}
        ai={!!uiAi?.features.write.ok}
        overrides={boot.shortcuts || {}}
        onSave={async (change) => {
          const result = await api<{ bindings: KeymapOverrides }>("/api/command", { action: "shortcuts.save", ...change });
          setBoot((b) => ({ ...b, shortcuts: result.bindings }));
          setKeymapOverrides(result.bindings);
        }}
      />
      {spaceExport && (
        <SpaceExportDialog spaces={boot.spaces} initial={spaceExport} onClose={() => setSpaceExport(null)} />
      )}
      {contentManager && (
        <ContentManager
          {...contentManager}
          workspaceId={boot.workspace.id}
          spaces={boot.spaces}
          members={boot.members}
          userId={boot.user.id}
          act={act}
          onOpen={(id) => {
            setContentManager(null);
            runWorkspaceAction(openPage(id));
          }}
          onClose={() => setContentManager(null)}
        />
      )}
      {newSubspace && (
        <SubspaceCreate
          parent={newSubspace}
          onClose={() => setNewSubspace(null)}
          onCreate={async (input) => {
            const r = (await act({ action: "space.create", workspaceId: boot.workspace.id, name: input.name, private: input.private, parentId: newSubspace.id })) as { id: string } | null;
            if (!r) return false;
            folds.change({ [`so:${r.id}`]: true });
            location.hash = subspaceHash(r.id);
            return true;
          }}
        />
      )}
      {spaceManager && (
        <SpaceManager
          space={spaceManager.space}
          purge={spaceManager.purge}
          remove={spaceManager.remove}
          counts={boot.pageCounts?.spaces[spaceManager.space.id] || (boot.pageCounts ? { pages: 0, days: 0 } : undefined)}
          manageAccess={boot.workspace.role === "owner"}
          parentName={spaceManager.space.parent_id ? boot.spaces.find((sp) => sp.id === spaceManager.space.parent_id)?.name : undefined}
          pages={activePages.filter((p) => p.space_id === spaceManager.space.id && !p.parent_id && !p.parent_row_id).map((p) => ({ id: p.id, title: p.title }))}
          onClose={() => setSpaceManager(null)}
          onDone={refresh}
        />
      )}
      <BulkMoveDialog
        bulkDialog={bulkDialog}
        setBulkDialog={setBulkDialog}
        t={t}
        bulkSearch={bulkSearch}
        submitBulkMove={submitBulkMove}
        bulkTarget={bulkTarget}
        bulkTargets={bulkTargets}
        setBulkTarget={setBulkTarget}
        activePages={activePages}
        boot={boot}
        bulkIntoDatabase={bulkIntoDatabase}
        bulkAsRecords={bulkAsRecords}
        setBulkAsRecords={setBulkAsRecords}
        selectedPages={selectedPages}
        bulkBusy={bulkBusy}
      />
      <Modal sheet
        open={bulkDialog === "delete"}
        onClose={() => setBulkDialog(null)}
        title={t("Seiten in den Papierkorb", "Move pages to trash")}
      >
        <p>
          {selectedPages.length} {t("Seiten samt Unterseiten in den Papierkorb verschieben? Freigaben und Veröffentlichungen werden beendet.", "Move the pages and their sub-pages to the trash? Shares and publications end.")}
        </p>
        <div className="modal-actions">
          <button className="button" onClick={() => setBulkDialog(null)}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button
            className="button danger"
            disabled={bulkBusy}
            onClick={() => runWorkspaceAction(bulkPages("delete"))}
          >
            {t("In den Papierkorb", "Move to trash")}
          </button>
        </div>
      </Modal>
      <CommandPalette
        handle={palette}
        workspaceId={boot.workspace.id}
        chatSearch={chatShown}
        onOpenChat={(hash, mode) => {
          if (mode !== "here" && tabs.on && tabs.openPlace(hash, mode)) return;
          location.hash = hash;
        }}
        pages={activePages}
        spaces={boot.spaces}
        recordParents={boot.recordParents ?? NO_RECORD_PARENTS}
        taxonomy={boot.taxonomy}
        recentVisits={boot.recentVisits}
        hasJournal={workspaceHasJournal}
        phone={phone}
        tabsEnabled={tabs.on}
        canAsk={canAsk}
        clock={clock}
        commands={paletteCommands}
        onCommand={runPaletteCommand}
        onOpen={openPaletteHit}
        onAsk={openAsk}
        onSaveCollection={(query, name) => {
          newCollection(query);
          setCollectionDraft((d) => d && { ...d, name });
        }}
        onOpened={onPaletteOpened}
      />
      {/* Mounted with the first opening and kept: a closed panel keeps its
          conversation (and a running answer) for the next time. */}
      {canAsk && (askMounted || !!ask) && (
        <AskPanel
          open={!!ask}
          hidden={focusMode && screen === "page"}
          request={ask}
          onClose={() => setAsk(null)}
          width={askWidth}
          onWidth={setAskWidth}
          pinned={askPinned}
          onPinned={setAskPinned}
          workspaceId={boot.workspace.id}
          ai={uiAi}
          spaces={boot.spaces}
          userName={boot.user.name}
          pages={boot.pages}
          recentVisits={boot.recentVisits}
          currentPage={
            screen === "page" && data
              ? {
                  id: data.page.id,
                  title: data.page.title || t("Ohne Titel", "Untitled"),
                  kind: data.page.kind,
                  // Suggested changes need edit rights (checked again on the server).
                  editable: mayEdit && data.page.kind === "document",
                  encrypted: !!data.encrypted,
                  // "Was ist diese Woche fällig?" needs a date to look at.
                  hasDate: data.page.kind === "database" && !!data.database?.fields.some((f) => f.type === "date"),
                }
              : null
          }
          onOpenSource={(pid, rowId) => {
            // The panel stays open beside the page (#59).
            runWorkspaceAction(openPage(pid, rowId ? { pageId: pid, rowId } : undefined));
          }}
        />
      )}
      <NewPageDialog
        open={create}
        onClose={() => setCreate(false)}
        boot={{ workspace: boot.workspace, spaces: boot.spaces, ai: uiAi }}
        title={newTitle}
        onTitle={setNewTitle}
        kind={newKind}
        onKind={(kind) => {
          setNewKind(kind);
          setStarterTemplate(null);
          setSavedTemplate(null);
          // The template's name goes with it, a name typed by hand stays.
          if (suggestedTitle !== null && newTitle === suggestedTitle) setNewTitle("");
          setSuggestedTitle(null);
        }}
        template={
          savedTemplate
            ? { name: savedTemplate.name }
            : starterTemplate
              ? { name: catalogNow()[starterTemplate]?.name ?? "" }
              : null
        }
        titleFromTemplate={suggestedTitle !== null && newTitle === suggestedTitle}
        onTemplateTitle={(name) => {
          if (newTitle.trim() && newTitle !== suggestedTitle) return;
          setNewTitle(name);
          setSuggestedTitle(name);
        }}
        templateValues={
          savedTemplate && templateFields?.length
            ? {
                fields: templateFields,
                values: templateValues,
                members: boot.members,
                onChange: (key, value) => setTemplateValues((values) => ({ ...values, [key]: value })),
              }
            : null
        }
        onTemplates={() => {
          const request = templateRequest.current;
          if (!request || !createScope) return;
          loadCatalog(CATALOG_LOCALE).then(() => {
            if (request.signal.aborted) return;
            setTemplatesFor({ spaceId: createScope.spaceId, parent: createScope.parent });
            setCreate(false);
            setTemplates(true);
          }).catch(notifyError);
        }}
        databaseChoice={databaseChoice}
        onDatabaseChoice={setDatabaseChoice}
        aiCreate={aiCreate}
        onAiCreate={setAiCreate}
        aiProposal={aiProposal}
        onAiProposal={setAiProposal}
        onNotebookPdf={setNotebookPdf}
        onUploadFiles={
          canCreate && !parentRow
            ? () => {
                setCreate(false);
                pickFilePages(spaceId, parent, newKind === "database" && !starterTemplate && !savedTemplate);
              }
            : undefined
        }
        spaceId={spaceId}
        onSpace={(id) => {
          setSpaceId(id);
          setParent(null);
          setParentRow(null);
        }}
        onOpenDuplicate={(id, rowId) => {
          setCreate(false);
          runWorkspaceAction(openPage(id, rowId ? { pageId: id, rowId } : undefined));
        }}
        onError={notifyError}
        onSubmit={async (e) => {
          e.preventDefault();
          // Offline – or below a page made offline that the server does not
          // have yet – the page is made on this device and created once the
          // connection is back (#370). Not offline: journals, dashboards,
          // workflows, saved templates, AI databases, PDF notebooks, pages
          // of encrypted spaces: they need the server, the note says so.
          const space = boot.spaces.find((s) => s.id === spaceId) as { encrypted?: number } | undefined;
          if (deviceOffline() || (parent && isPendingPage(parent))) {
            const catalog = catalogNow();
            const starter = starterTemplate ? catalog[starterTemplate] : undefined;
            const kind = starter?.kind ?? newKind;
            const local =
              isOfflinePageKind(kind) &&
              !savedTemplate &&
              !space?.encrypted &&
              !parentRow &&
              !(starterTemplate && !offlineTemplate(starterTemplate, starter)) &&
              !(kind === "notebook" && notebookPdf) &&
              !(kind === "database" && !starterTemplate && (aiCreate || databaseChoice.startsWith("template:")));
            if (!local) {
              showNotice(offlineNoteText());
              return;
            }
            const id = crypto.randomUUID();
            offlineQueue.addPage(
              pageChange({
                id,
                workspaceId: boot.workspace.id,
                spaceId,
                parentId: parent,
                kind,
                title: newTitle.trim() || starter?.name || t("Ohne Titel", "Untitled"),
                databaseKind: kind === "database" && !starterTemplate ? databaseChoice : undefined,
                starter: starterTemplate && starter ? { key: starterTemplate, template: starter } : undefined,
                newId: () => crypto.randomUUID(),
                key: newIdempotencyKey(),
                at: Date.now(),
              }),
            );
            if (kind === "database" && !starterTemplate) rememberDatabaseKind(databaseChoice);
            setNotebookPdf(null);
            setCreate(false);
            setAiCreate(false);
            setAiProposal(null);
            focusTitleOf.current = id;
            runWorkspaceAction(openPage(id));
            return;
          }
          // A failure shows inside this dialog, with "Retry" submitting again.
          const form = e.currentTarget;
          // Encrypted titles: the page starts with the placeholder, then
          // gets its title encrypted in the browser.
          const titleEncrypted = !!(boot.spaces.find((s) => s.id === spaceId) as { encrypt_titles?: number } | undefined)?.encrypt_titles;
          if (titleEncrypted && !e2eeState.unlocked) return setE2eeDialog("unlock");
          const result = await act({
            action: "page.create",
            workspaceId: boot.workspace.id,
            spaceId,
            parentId: parent,
            ...(!!parent && !!parentRow && { parentRowId: parentRow }),
            title: titleEncrypted ? ENCRYPTED_TITLE : newTitle.trim() || savedTemplate?.name || (starterTemplate && catalogNow()[starterTemplate]?.name) || t("Ohne Titel", "Untitled"),
            kind: newKind,
            // A workflow's schedule and "today" in the creator's time zone,
            // as the {{Heute}} of a page template (#653).
            ...((newKind === "workflow" || !!savedTemplate) && { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" }),
            ...(savedTemplate
              ? {
                  templateId: savedTemplate.id,
                  // Decided for the space the template was chosen for; in
                  // another one the server's default.
                  ...(!!savedTemplate.meta && savedTemplate.metaSpace === spaceId && { meta: savedTemplate.meta }),
                  // The values typed under "Eigenschaftswerte" (#653): over
                  // the template's, before its placeholders are filled.
                  ...(!!templateFields && Object.keys(templateValues).length > 0 && { properties: templateValues }),
                }
              : { starterTemplate }),
            ...(newKind === "database" && !starterTemplate && !savedTemplate &&
              (aiCreate && aiProposal
                ? { aiDatabase: proposalPayload(aiProposal) }
                : databaseChoicePayload(databaseChoice))),
          }, () => form.requestSubmit());
          if (result?.id && titleEncrypted && newTitle.trim())
            try {
              await openSpace(spaceId);
              await act({ action: "e2ee.title", pageId: String(result.id), cipher: await encryptTitle(spaceId, String(result.id), newTitle.trim()) });
            } catch (error) {
              notifyError(error);
            }
          if (result?.id) {
            if (newKind === "notebook" && notebookPdf && !savedTemplate) queueNotebookImport(String(result.id), notebookPdf);
            // "Diagramm-Seite": draw.io opens for the new page's diagram.
            if (starterTemplate && catalogNow()[starterTemplate]?.openDiagram)
              queueDrawioOpen(String(result.id));
            setNotebookPdf(null);
            if (newKind === "database" && !starterTemplate && !savedTemplate && !aiCreate) rememberDatabaseKind(databaseChoice);
            setCreate(false);
            setAiCreate(false);
            setAiProposal(null);
            focusTitleOf.current = String(result.id);
            runWorkspaceAction(openPage(String(result.id)));
          }
        }}
      />
      {toRecord && (
        <PageToRecord
          pageId={toRecord.pageId}
          databaseId={toRecord.databaseId}
          onClose={() => setToRecord(null)}
          onError={notifyError}
          onMoved={(db, rowId) => {
            setToRecord(null);
            notify(t("Als Eintrag in die Datenbank verschoben.", "Moved into the database as a record."));
            refreshInBackground();
            window.dispatchEvent(new Event("flowplan:pages-changed"));
            location.hash = pageLocationHash({ pageId: db, rowId });
          }}
        />
      )}
      {toRecords && (
        <PagesToRecords
          workspaceId={boot.workspace.id}
          pageIds={toRecords.pageIds}
          databaseId={toRecords.databaseId}
          titleOf={(id) => activePages.find((p) => p.id === id)?.title ?? ""}
          onClose={() => setToRecords(null)}
          onError={notifyError}
          onMoved={(moved: PagesMoved) => {
            setToRecords(null);
            clearSelection();
            const done = t(`${pagesLabel(moved.records.length)} als Einträge in die Datenbank verschoben.`, `${pagesLabel(moved.records.length)} moved into the database as records.`);
            const skipped = moved.skipped.length;
            notify(skipped ? `${done} ${t(`${pagesLabel(skipped)} übersprungen.`, `${pagesLabel(skipped)} skipped.`)}` : done);
            refreshInBackground();
            window.dispatchEvent(new Event("flowplan:pages-changed"));
            if (moved.records.length) location.hash = pageLocationHash({ pageId: moved.id });
          }}
        />
      )}
      {filesDrop && (
        <DroppedFilesToRecords
          count={filesDrop.files.length}
          database={filesDrop.title}
          options={filesDrop.options}
          onClose={() => setFilesDrop(null)}
          onConfirm={(choice) => {
            filePages.upload(filesDrop.files, { spaceId: filesDrop.spaceId, parentId: null, record: { databaseId: filesDrop.databaseId, ...choice } });
            setFilesDrop(null);
          }}
        />
      )}
      {tasksToDatabase && pageId && (
        <TasksToDatabase
          pageId={pageId}
          act={act}
          onClose={() => setTasksToDatabase(false)}
          onError={notifyError}
          onDone={() => setTasksToDatabase(false)}
        />
      )}
      {capture && (
        <QuickCapture
          workspaceId={boot.workspace.id}
          online={online}
          onClose={() => setCapture(false)}
          mutate={mutate}
          onError={notifyError}
          onSaved={(pid, _rowId, offline) => {
            setCapture(false);
            if (offline) notify(t("Gespeichert auf diesem Gerät – wird erfasst, sobald die Verbindung zurück ist.", "Saved on this device – captured once the connection is back."));
            else {
              notify(t("Erfasst.", "Captured."));
              if (pageId === pid) refreshInBackground();
            }
          }}
        />
      )}
      <OfflineConflicts
        conflicts={offlineQueue.conflicts}
        fields={(pid) =>
          data?.page.id === pid ? data.database?.fields || [] : []
        }
        row={(pid, id) => {
          if (data?.page.id !== pid) return undefined;
          if (!data.rows) throw new TypeError("Missing rows for an offline record conflict");
          return data.rows.find((r) => r.id === id);
        }}
        resolve={offlineQueue.resolve}
      />
      {(share || shareMounted) && (
      <ShareDialog
        open={share}
        onClose={() => setShare(false)}
        page={data?.page ?? null}
        role={data?.role ?? "viewer"}
        // Reading mode is only a view: it doesn't stop sharing (#524).
        editable={mayEdit}
        blockedBy={
          !data || mayEdit ? null : kindOff ? "module" : data.page.locked && ["editor", "owner"].includes(data.role) ? "locked" : "rights"
        }
        shareLinks={data?.shareLinks}
        publication={data?.publication}
        workspaceId={boot.workspace.id}
        me={boot.user}
        members={boot.members.filter((m) => m.id !== boot.user.id)}
        space={shareSpace}
        spaceMembers={shareSpace?.visibility === "team" && !boot.workspace.guest ? boot.members.filter((m) => !m.guest).length : null}
        onManageSpace={
          shareSpace && (boot.workspace.role === "owner" || (canCreate && shareSpace.owner_id === boot.user.id))
            ? () => {
                setShare(false);
                setSpaceManager({ space: shareSpace });
              }
            : undefined
        }
        act={act}
        onChanged={refreshInBackground}
        onError={notifyError}
      />
      )}
      <VersionHistoryDialog
        history={history}
        setHistory={setHistory}
        t={t}
        data={data}
        act={act}
        pageId={pageId}
        setVersionChanges={setVersionChanges}
        editable={editable}
        setEpoch={setEpoch}
        notify={notify}
        zone={zone ?? undefined}
      />
      <LinkPreview members={boot.members} />
      {versionChanges && data && (
        <VersionChanges
          pageId={data.page.id}
          editable={editable && data.page.kind === "document"}
          snapshotId={versionChanges.id}
          label={versionChanges.label}
          versions={data.snapshots.map((s) => ({
            id: s.id,
            label: formatDateTime(new Date(s.created_at + "Z"), LOCALE_TAG),
          }))}
          onClose={() => {
            setVersionChanges(null);
            setHistory(true);
          }}
        />
      )}
      <PageIconPicker open={iconPicker} page={data?.page} images={data?.images || []} onClose={() => setIconPicker(false)} act={act} />
      {coverPicker && data && (
        <CoverPicker
          key={data.page.id}
          page={data.page}
          images={data.images || []}
          removeImage={(fileId) => mutate({ action: "file.delete", fileIds: [fileId], unusedOnly: true })}
          onClose={() => setCoverPicker(false)}
          onSave={async (appearance, base) =>
            !!(await mutate({
              action: "page.update",
              pageId: data.page.id,
              coverBase: base,
              patch: {
                cover: appearance.cover,
                cover_position: appearance.coverPosition,
              },
            }))
          }
        />
      )}
      <E2eeSetupDialog open={e2eeDialog === "setup"} onClose={() => setE2eeDialog(null)} />
      <E2eeUnlockDialog open={e2eeDialog === "unlock"} onClose={() => setE2eeDialog(null)} />
      {collectionDraft && (
        <CollectionEditor
          boot={boot}
          draft={collectionDraft}
          act={act}
          onClose={() => setCollectionDraft(null)}
          onSaved={(id) => {
            setCollectionDraft(null);
            openCollection(id);
          }}
        />
      )}
      {spaceKeys && (
        <EncryptedSpaceMembers spaceId={spaceKeys} userId={boot.user.id} open onClose={() => setSpaceKeys(null)} onChanged={refreshInBackground} />
      )}
      {importWizard && (
        <ImportWizard
          workspace={{ id: boot.workspace.id, name: boot.workspace.name }}
          spaces={liveSpaces.filter((sp) => !(sp as { encrypted?: number }).encrypted && !(sp as { encrypt_titles?: number }).encrypt_titles)}
          pages={boot.pages}
          spaceId={currentSpaceId}
          canWrite={boot.workspace.role !== "viewer"}
          importLimit={importLimitOf(boot.myLimits)}
          slack={boot.workspace.role === "owner" && chatShown}
          mutate={(b) => mutate(b)}
          onRefresh={() => refresh()}
          onClose={() => setImportWizard(false)}
          onAnki={(file, spaceId) => {
            setImportWizard(false);
            setAnkiImport({ file, spaceId });
          }}
          onSlack={() => {
            setImportWizard(false);
            location.hash = settingsHash({ area: "settings", section: "data", anchor: "slack" });
          }}
        />
      )}
      {ankiImport && (
        <StudyAnkiImport
          open
          initialFile={ankiImport.file}
          spaceId={ankiImport.spaceId}
          workspaceId={boot.workspace.id}
          spaces={liveSpaces}
          onClose={() => {
            setAnkiImport(null);
            refreshInBackground();
          }}
        />
      )}
      {newWorkspace && (
        <WorkspaceWizard
          boot={boot}
          act={act}
          onCreated={(id) => switchWorkspace(id, { fromSidebar: true })}
          onClose={() => setNewWorkspace(false)}
        />
      )}
      <NewSpaceDialog
        newSpace={newSpace}
        setNewSpace={setNewSpace}
        t={t}
        encryptedSpace={encryptedSpace}
        boot={boot}
        setE2eeDialog={setE2eeDialog}
        e2eeState={e2eeState}
        spaceName={spaceName}
        spaceIcon={spaceIcon}
        spaceColor={spaceColor}
        encryptTitles={encryptTitles}
        setEncryptedSpace={setEncryptedSpace}
        refresh={refresh}
        notifyError={notifyError}
        act={act}
        privateSpace={privateSpace}
        setSpaceName={setSpaceName}
        setSpaceIcon={setSpaceIcon}
        setSpaceColor={setSpaceColor}
        setPrivateSpace={setPrivateSpace}
        setEncryptTitles={setEncryptTitles}
      />
      <TemplateGallery
        templates={templates}
        setTemplates={setTemplates}
        templatesFor={templatesFor}
        setTemplatesFor={setTemplatesFor}
        setCreate={setCreate}
        t={t}
        savedTemplateCount={savedTemplateCount}
        shownCategory={shownCategory}
        setGalleryCategory={setGalleryCategory}
        online={online}
        newPageFromTemplate={newPageFromTemplate}
        currentSpaceId={currentSpaceId}
        boot={boot}
        canCreate={canCreate}
        notifyError={notifyError}
        setSavedTemplateCount={setSavedTemplateCount}
        liveSpaces={liveSpaces}
        openPage={openPage}
        activePages={activePages}
      />
      <SaveTemplateDialog
        templateName={templateName}
        setTemplateName={setTemplateName}
        t={t}
        pageId={pageId}
        templateTitle={templateTitle}
        data={data}
        privateTemplate={privateTemplate}
        templateScope={templateScope}
        templateSpaceRefs={templateSpaceRefs}
        mutate={mutate}
        setTemplateSpaceRefs={setTemplateSpaceRefs}
        notifyError={notifyError}
        notify={notify}
        setTemplateTitle={setTemplateTitle}
        setPrivateTemplate={setPrivateTemplate}
        boot={boot}
        setTemplateScope={setTemplateScope}
      />
      {subspaceMenu && subspaceMenuView(subspaceMenu)}
      <PageContextMenu
        safePadding={safeCollisionPadding()}
        pageMenu={pageMenu}
        setPageMenu={setPageMenu}
        t={t}
        todayFavoriteLabel={todayFavoriteLabel}
        selectedPages={selectedPages}
        pagesLabel={pagesLabel}
        openJournalToday={openJournalToday}
        openPage={openPage}
        act={act}
        bulkBusy={bulkBusy}
        tooManyPages={tooManyPages}
        setBulkTarget={setBulkTarget}
        setBulkAsRecords={setBulkAsRecords}
        setBulkDialog={setBulkDialog}
        bulkPages={bulkPages}
        selectionMenuItems={selectionMenuItems}
        pageId={pageId}
        screen={screen}
        boot={boot}
        tabs={tabs}
        wide={wide}
        openSplit={openSplit}
        openPageAs={openPageAs}
        branchId={branchRef.current}
        setTreeBranch={setTreeBranch}
        hasSubPages={hasSubPages}
        notify={notify}
        notifyError={notifyError}
        toggleTodayFavorite={toggleTodayFavorite}
        setShare={setShare}
        canCreate={canCreate}
        addPage={addPage}
        setIconPicker={setIconPicker}
        setMove={setMove}
        setPageExport={setPageExport}
        leaveDeleted={leaveDeleted}
      />
      {metaMove && (
        <MetaResolveDialog
          open
          title={t("Tags und Eigenschaften mitnehmen", "Bring tags and properties along")}
          intro={moveIntro(t, metaMove.target)}
          items={metaMove.items}
          target={metaMove.target}
          confirm={t("Verschieben", "Move")}
          onClose={() => setMetaMove(null)}
          onConfirm={async (plan) => {
            const run = metaMove.run;
            setMetaMove(null);
            await run(plan);
          }}
        />
      )}
      <MovePageDialog
        open={move}
        onClose={() => setMove(false)}
        page={activePages.find((p) => p.id === pageId)}
        workspaces={boot.workspaces}
        currentWorkspace={boot.workspace.id}
        current={{ spaces: boot.spaces, pages: activePages }}
        onMove={async ({ spaceId: target, parentId, parentRowId, workspaceId, meta }) => {
          const moved = pageId;
          const r = await act({
            action: "page.move",
            workspaceId: boot.workspace.id,
            pageId: moved,
            parentId,
            ...(!!parentId && !!parentRowId && { parentRowId }),
            spaceId: target,
            // Tags and properties of the source space, as chosen (#136).
            ...(!!meta && { meta }),
          });
          if (!r) return false;
          // Follow the page into the other workspace. The move is done, so
          // the dialog closes now; switching and loading the page show their
          // own progress (and report their own errors) behind it.
          if (workspaceId !== boot.workspace.id && moved)
            runWorkspaceAction(switchWorkspace(workspaceId).then(() => openPage(moved)));
          return true;
        }}
      />
      {reminderFor && <PageReminderDialog target={reminderFor} onClose={() => setReminderFor(null)} />}
      {inboxSort && (
        <InboxSort
          pageId={inboxSort}
          onChanged={refresh}
          onClose={() => {
            setInboxSort(null);
            refreshInBackground();
          }}
        />
      )}
      {pageQr && data && (
        <ItemQrDialog pageId={data.page.id} title={data.page.title || t("Ohne Titel", "Untitled")} onClose={() => setPageQr(false)} />
      )}
      {pageExport && data && (
        <PageExportDialog
          page={data.page}
          onClose={() => setPageExport(false)}
          legacy={async () => {
            if (data.page.kind === "document") {
              const { exportDocumentHtml } = await import("@/modules/documents/document-html");
              const body = exportDocumentHtml(html.current, { captionNumbers: !!data.page.caption_numbers });
              return {
                name: `${data.page.title}.html`,
                text: `<!doctype html><html lang="de"><meta charset="utf-8"><title>${data.page.title.replace(/[<>&]/g, "")}</title><body>${body}</body></html>`,
                mime: "text/html",
                html: body,
              };
            }
            return {
              name: `${data.page.title}.json`,
              text: JSON.stringify({ database: data.database, rows: data.rows }, null, 2),
              mime: "application/json",
            };
          }}
        />
      )}
      {/* "Hide keyboard" for text fields outside the editors, dialogs included. */}
      <HideKeyboardButton />
      <MobileTabBar
        active={mobile ? null : screen === "home" ? "home" : screen === "inbox" ? "inbox" : null}
        unread={unreadNotifications}
        newTasks={screen === "tasks" ? 0 : boot.newTasks || 0}
        menuOpen={mobile}
        hidden={keyboardOpen || (focusMode && screen === "page")}
        onHome={() => go("home")}
        onSearch={(restoreFocus) => {
          setMobile(false);
          openSearch({ restoreFocus });
        }}
        onNew={canCreate ? newPageFromNavigation : undefined}
        onInbox={() => go("inbox")}
        onMenu={() => setMobile((open) => !open)}
      />
      <Toaster />
      {filePages.panel}
      {sheetDatabases && (
        <SheetDatabaseUpload
          {...sheetDatabases}
          onCreated={(page) => {
            filePagesCreated(page);
            runWorkspaceAction(openPage(page.id));
          }}
          onDone={() => setSheetDatabases(null)}
          onError={notifyError}
        />
      )}
      <FilePageUploadDialog
        open={fileUploadDialog}
        onClose={() => setFileUploadDialog(false)}
        spaces={liveSpaces.filter((sp) => !(sp as { encrypted?: number }).encrypted && !(sp as { encrypt_titles?: number }).encrypt_titles)}
        pages={activePages}
        spaceId={currentSpaceId}
        onPick={(sid, parentId) => {
          setFileUploadDialog(false);
          pickFilePages(sid, parentId);
        }}
      />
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
    {presenting && (
      <Presentation
        html={presenting.html}
        title={presenting.title}
        onClose={() => {
          setPresenting(null);
          // Back to the document the presentation came from.
          setTimeout(() => mainRef.current?.focus({ preventScroll: true }));
        }}
      />
    )}
    </DatabaseLabelsContext.Provider>
    </TagOptionsContext.Provider>
    </AiProvider>
    </WorkspaceQueryScope>
  );
}
// Who else has the page open: avatars pop in when someone arrives and
// shrink away when they leave.
function PresenceAvatars({ users }: { users: { id: string; name: string }[] }) {
  const idOf = useCallback((u: { id: string }) => u.id, []);
  const shown = useLeaving(users, idOf);
  return (
    <div className="presence">
      {shown.map(({ item: u, leaving }) => (
        <span key={u.id} className={`presence-item${leaving ? " leaving" : ""}`} aria-hidden={leaving || undefined}>
          <Avatar name={u.name} userId={u.id} small />
        </span>
      ))}
    </div>
  );
}

// The page menu's "Aufgaben in Datenbank verschieben …" (#420): only for a
// document with task items – read from its text when the menu opens.
function TasksMenuItem({ readHtml, onSelect }: { readHtml: () => string; onSelect: () => void }) {
  const t = useT();
  if (!readHtml().includes('data-type="taskItem"')) return null;
  return (
    <PageMenu.Item className="dropdown-item" onSelect={onSelect}>
      <ListChecks />
      {t("Aufgaben in Datenbank verschieben …", "Move tasks to a database …")}
    </PageMenu.Item>
  );
}
