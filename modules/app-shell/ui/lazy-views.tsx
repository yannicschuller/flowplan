"use client";
import { MeetingsLoading, MyTasksLoading, PageBodyLoading, PageLoading, SettingsScreenLoading } from "./page-skeleton";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { loadedCatalog } from "@/modules/templates/template-catalog-client";
import dynamic from "@/modules/ui/ui/lazy-view";
import { loadView } from "@/modules/ui/ui/view-fallback";
import { ListSkeleton } from "@/modules/ui/ui/skeleton";
import { DocumentLoading } from "@/modules/documents/ui/document-preview";
import { loadChatNav, loadSidebarCalendar, loadSidebarMail, loadSidebarTasks } from "./sidebar-tab-preload";
function Loading({ what }: { what: "whiteboard" }) {
  return <PageBodyLoading variant={what} />;
}
// Share each import between preloadOfflineViews and the lazy view so
// a page created offline can use the already cached chunk (#370).
export const loadEditor = () => import("@/modules/screens/ui/editor");
// The editor's code while the start page is idle
// (shell-data/use-preload-opening.ts): how long after the start page is
// shown, and the performance mark set when it begins.
export const EDITOR_IDLE_DELAY_MS = 2000;
export const EDITOR_IDLE_MARK = "flowplan:editor-idle-preload";
export const loadDatabaseView = () => import("@/modules/screens/ui/database-view");
export const loadWhiteboard = () => import("@/modules/whiteboards/ui/whiteboard");
export const loadNotebookView = () => import("@/modules/notebooks/ui/notebook-view");
// The theme's style element (modules/appearance/ui-theme-css.ts and the font
// list) in a chunk of its own: loaded only when a theme other than K-Note's
// is active.
export const UiThemeStyle = dynamic(() => import("@/modules/appearance/ui/ui-theme-style").then((m) => m.UiThemeStyle));
export const ReadOnlyDocument = dynamic(() => import("@/modules/documents/ui/read-only-document").then((m) => m.ReadOnlyDocument), { ssr: false })
export const VocabularyHost = dynamic(() => import("@/modules/vocabulary/ui/vocabulary-host").then((m) => m.VocabularyHost), { ssr: false });
// The template catalog loads on demand (modules/templates/template-catalog-client.ts):
// the gallery and the template flows await it; code that runs after a
// template was chosen reads it with catalogNow().
export const CATALOG_LOCALE = LOCALE_TAG === "de-DE" ? "de" : "en";
export const catalogNow = () => loadedCatalog(CATALOG_LOCALE) ?? {};
// While it loads, the document's stored text shows in its place
// (modules/documents/ui/document-preview.tsx), else the editor's shape.
export const DocumentEditor = dynamic(() => loadView(loadEditor), {
  ssr: false,
  loading: () => <DocumentLoading fallback={(editable) => <PageBodyLoading variant="document" editable={editable} />} />,
});
// Databases with their views, toolbar, tools and records: loaded with the
// first database (started together with the page's data, below, and on
// hover by the prefetch), not with every page.
export const DatabaseView = dynamic(() => loadView(loadDatabaseView), { ssr: false, loading: () => <PageBodyLoading variant="database" /> });
// The collection editor with its filter builder (#86): loaded when opened.
export const CollectionEditor = dynamic(() => loadView(() => import("@/modules/database-model/ui/collection-editor")), { ssr: false });
// "Arbeitsbereich erstellen" as a configurator: loads when opened.
export const WorkspaceWizard = dynamic(() => loadView(() => import("@/modules/settings/ui/workspace-wizard").then((m) => ({ default: m.WorkspaceWizard }))), { ssr: false });
// Only the online gallery needs saved templates. Built-in templates stay available offline.
export const SavedTemplates = dynamic(() => loadView(() => import("@/modules/templates/ui/saved-templates")), { ssr: false, loading: () => <ListSkeleton rows={3} /> });
// The import dialog of the Marketplace shows a Flowlet with it (dialogs/workspace-dialogs.tsx).
export const FlowletImport = dynamic(() => import("@/modules/flowlets/ui/flowlet-import").then((m) => m.FlowletImport));
// "Importieren" (the quick search, "Erste Schritte"): the import assistant
// and the Anki import it hands packages over to, loaded when opened.
export const PageExportDialog = dynamic(() => loadView(() => import("@/modules/import-export/ui/page-export").then((m) => ({ default: m.PageExportDialog }))), { ssr: false });

export const SpaceExportDialog = dynamic(() => loadView(() => import("@/modules/import-export/ui/space-export").then((m) => ({ default: m.SpaceExportDialog }))), { ssr: false });

export const MovePageDialog = dynamic(() => loadView(() => import("@/modules/documents/ui/move-page-dialog").then((m) => ({ default: m.MovePageDialog }))), { ssr: false });

export const ImportWizard = dynamic(() => loadView(() => import("@/modules/import-export/ui/import-wizard").then((m) => ({ default: m.ImportWizard }))), { ssr: false });
export const StudyAnkiImport = dynamic(() => loadView(() => import("@/modules/study/ui/anki-import").then((m) => ({ default: m.StudyAnkiImport }))), { ssr: false });
// The page's QR code (#448): loaded when opened.
export const ItemQrDialog = dynamic(() => loadView(() => import("@/modules/documents/ui/item-qr")), { ssr: false });
// Journals (modules/journal/ui/journal-view.tsx, journal-day-bar.tsx, modules/page-locks/ui/journal-lock-screen.tsx):
// the overview, the bar above a day and the PIN lock, loaded when a journal opens.
export const JournalView = dynamic(() => loadView(() => import("@/modules/journal/ui/journal-view").then((m) => ({ default: m.JournalView }))), { ssr: false, loading: () => <ListSkeleton rows={4} /> });
export const JournalDayBar = dynamic(() => import("@/modules/journal/ui/journal-day-bar").then((m) => m.JournalDayBar), { ssr: false });
export const JournalLockScreen = dynamic(() => import("@/modules/page-locks/ui/journal-lock-screen").then((m) => m.JournalLockScreen), { ssr: false });
// The notifications (#inbox): loaded when they are opened.
export const Inbox = dynamic(() => loadView(() => import("@/modules/notifications/ui/inbox").then((m) => ({ default: m.Inbox }))), { ssr: false, loading: () => <ListSkeleton rows={6} /> });
// The shortcut overlay and the command palette: loaded with their first
// opening (by shortcut too: they open as soon as their code is there).
export const KeyboardShortcuts = dynamic(() => import("./keyboard-shortcuts").then((m) => m.KeyboardShortcuts), { ssr: false });
export const CommandPalette = dynamic(() => import("./command-palette").then((m) => m.CommandPalette), { ssr: false });
// "Eingang sortieren" (#940): loaded when opened.
export const InboxSort = dynamic(() => loadView(() => import("@/modules/capture/ui/inbox-sort")), { ssr: false });
// "Erinnern …" of a page or record (#810), loaded when opened.
export const PageReminderDialog = dynamic(() => loadView(() => import("@/modules/notifications/ui/page-reminder")), { ssr: false });
// Folders (#1658): their view, and the question before a move changes who may open the files.
export const loadFolderView = () => import("@/modules/folders/ui/folder-view");
export const FolderView = dynamic(() => loadView(loadFolderView), { ssr: false, loading: () => <ListSkeleton rows={6} /> });
export const FolderTargetDialog = dynamic(() => loadView(() => import("@/modules/folders/ui/folder-target-dialog").then((m) => ({ default: m.FolderTargetDialog }))), { ssr: false });
export const FolderDrop = dynamic(() => import("@/modules/folders/ui/folder-target-dialog").then((m) => m.FolderDrop), { ssr: false });
export const DashboardView = dynamic(() => loadView(() => import("@/modules/home/ui/dashboard-view")), { ssr: false });
// The media library (#164): loaded when opened (#796: with its menus, not
// with every page).
export const MediaLibrary = dynamic(() => loadView(() => import("@/modules/files/ui/media-library").then((m) => ({ default: m.MediaLibrary }))), { ssr: false, loading: () => <ListSkeleton rows={4} /> });
// Its "Als Eintrag in Datenbank …" and "In Seite einfügen …" (#947): the dialog
// shows the pickers of documents and databases, which the library must not import.
export const MediaTargetDialog = dynamic(() => loadView(() => import("./media-target-dialog").then((m) => ({ default: m.MediaTargetDialog }))), { ssr: false });
// A space as a library (#329): loaded when a library opens.
export const LibraryView = dynamic(() => loadView(() => import("@/modules/documents/ui/library-view")), { ssr: false, loading: () => <ListSkeleton rows={4} /> });
// The workspace's library with all shelves and its search (#library).
export const LibraryHome = dynamic(() => loadView(() => import("@/modules/documents/ui/library-home")), { ssr: false, loading: () => <ListSkeleton rows={4} /> });
// A sub-space's overview page and "Unterbereich hinzufügen" (#818): loaded when opened.
export const SubspaceOverview = dynamic(() => loadView(() => import("@/modules/documents/ui/subspace-overview")), { ssr: false, loading: () => <ListSkeleton rows={4} /> });
export const SubspaceCreate = dynamic(() => import("@/modules/workspaces/ui/subspace-create"), { ssr: false });
// The split view's second frame and its divider (#279, #910) and a page in
// the middle (#859): loaded when one opens.
export const SplitPane = dynamic(() => loadView(() => import("./split-pane").then((m) => ({ default: m.SplitPane }))), {
  ssr: false,
  loading: () => (
    <section className="split-pane">
      <div className="split-pane-scroll">
        <PageLoading />
      </div>
    </section>
  ),
});
export const SplitDivider = dynamic(() => import("./split-pane").then((m) => m.SplitDivider), { ssr: false });
export const SplitUnsupported = dynamic(() => import("./split-pane").then((m) => m.SplitUnsupported), { ssr: false });
export const CenterPage = dynamic(() => loadView(() => import("./center-page")), { ssr: false });
// The menu of a sub-space's row in the sidebar (#909).
export const SubspaceMenu = dynamic(() => import("@/modules/workspaces/ui/subspace-menu"), { ssr: false });
// "Im Web veröffentlichen …" of a space (modules/publishing/space-publication.ts).
export const SpacePublishDialog = dynamic(() => import("@/modules/publishing/ui/space-publish-dialog"), { ssr: false });
export const BrowseScreen = dynamic(() => loadView(() => import("./browse/browse-screen")), { ssr: false, loading: () => <ListSkeleton rows={6} /> });
export const StudyScreen = dynamic(() => loadView(() => import("@/modules/study/ui/screen")), { ssr: false, loading: () => <ListSkeleton rows={4} /> });
// "Lernkarten mit KI erstellen" (modules/ai/flashcards.ts): loaded when opened.
export const StudyAiCards = dynamic(() => import("@/modules/study/ui/ai-cards"), { ssr: false });
// The content manager and the archive of a space (#806): loaded when opened.
export const ContentManager = dynamic(() => import("@/modules/documents/ui/content-manager"), { ssr: false });
export type ContentManagerOpen = { spaceId?: string; filter?: "stale" | "unowned" | "overdue" | "archived"; archiveOnly?: boolean };
// Spreadsheets as new databases from "Neue Seite" (#779): through the
// database view (the database opens next) and the Excel import's chunk –
// a lazy chunk of its own regrouped the shell's chunks (+2 KB everywhere).
export const SheetDatabaseUpload = dynamic(() => loadDatabaseView().then((m) => m.loadSheetDatabaseUpload()), { ssr: false });
// "Lernen: <Stapel>" of the command palette: a session started from there.
export const StudyFocus = dynamic(() => import("@/modules/study/ui/focus").then((m) => m.StudyFocus), { ssr: false });
// Notebooks bring the ink engine: loaded with the first notebook.
export const NotebookView = dynamic(() => loadView(loadNotebookView), { ssr: false, loading: () => <PageBodyLoading variant="canvas" /> });
// Workflows bring the canvas (xyflow): loaded with the first workflow page.
export const WorkflowView = dynamic(() => loadView(() => import("@/modules/workflows/ui/workflow-view")), { ssr: false, loading: () => <PageBodyLoading variant="canvas" /> });
// The introduction (with its import and admin steps) and the checklist
// "Erste Schritte": loaded only for the people who see them.
export const Onboarding = dynamic(() => import("@/modules/onboarding/ui/onboarding").then((m) => m.Onboarding), { ssr: false });
// A setup link (#839): only loaded when one is opened.
export const SetupLinkDialog = dynamic(() => import("@/modules/admin/ui/setup-link-dialog"), { ssr: false });
export const GettingStarted = dynamic(() => import("@/modules/onboarding/ui/getting-started"), { ssr: false });
// The desktop app's instance rail (desktop 1.5.0, modules/app-shell/ui/desktop-identity.tsx):
// loaded only inside an app that has it.
export const DesktopIdentity = dynamic(() => import("./desktop-identity").then((m) => m.DesktopIdentity), { ssr: false });
// Offline use offered once on a further device (#295, modules/offline/offline-offer.ts).
export const OfflineOfferPrompt = dynamic(() => import("@/modules/offline/ui/offline-offer"), { ssr: false });
export const Whiteboard = dynamic(() => loadView(loadWhiteboard), {
  ssr: false,
  loading: () => <Loading what="whiteboard" />,
});
// The settings with the instance's sections (#532; each section loads with
// its page, modules/settings/ui/registry.tsx): loaded when opened.
const SettingsLoading = () => <SettingsScreenLoading home={typeof location !== "undefined" && !/^#(settings|admin)\/[^/]/.test(location.hash)} />;
export const Settings = dynamic(() => loadView(() => import("@/modules/settings/ui/settings")), { ssr: false, loading: SettingsLoading });
// "Aufgaben in Datenbank verschieben …" (#420), loaded when it opens.
export const TasksToDatabase = dynamic(() => import("@/modules/tasks/ui/tasks-to-database"), { ssr: false });
// "In Datenbank verschieben …" and files dropped on a database whose Files
// property is not clear (#905), loaded when they open.
export const PageToRecord = dynamic(() => import("@/modules/databases/ui/page-to-record").then((m) => m.PageToRecord), { ssr: false });
export const PagesToRecords = dynamic(() => import("@/modules/databases/ui/page-to-record").then((m) => m.PagesToRecords), { ssr: false });
export const DroppedFilesToRecords = dynamic(() => import("@/modules/databases/ui/page-to-record").then((m) => m.DroppedFilesToRecords), { ssr: false });
// Opened by an action: the presentation (KaTeX and the read-only document
// renderer), the Ask panel, the AI summary, the space manager.
export const Presentation = dynamic(() => loadView(() => import("@/modules/documents/ui/presentation").then((m) => ({ default: m.Presentation }))), { ssr: false });
// "Show on a display" (#1479): the choice of the display, then its remote.
export const PresentHost = dynamic(() => loadView(() => import("@/modules/displays/ui/present-host").then((m) => ({ default: m.PresentHost })), { quiet: true }), { ssr: false });
export const AskPanel = dynamic(() => loadView(() => import("@/modules/ai/ui/ai-ask").then((m) => ({ default: m.AskPanel }))), { ssr: false });
// The cover dialog with its existing images (#396): loaded when opened.
export const CoverPicker = dynamic(() => loadView(() => import("@/modules/documents/ui/cover-picker").then((m) => ({ default: m.CoverPicker }))), { ssr: false });
export const AiSummaryPanel = dynamic(() => loadView(() => import("@/modules/ai/ui/ai-summary").then((m) => ({ default: m.AiSummaryPanel }))), { ssr: false });
export const SpaceManager = dynamic(() => loadView(() => import("@/modules/settings/ui/space-manager").then((m) => ({ default: m.SpaceManager }))), { ssr: false });
// Mounted with its first opening and kept (closing animation).
export const ShareDialog = dynamic(() => loadView(() => import("@/modules/publishing/ui/share-dialog").then((m) => ({ default: m.ShareDialog }))), { ssr: false });
// "Meine Aufgaben" brings the task status commands (Yjs): loaded when opened.
// The lock screen of a protected page (#950): loaded when one is opened locked.
export const ProtectedLockScreen = dynamic(() => import("@/modules/page-locks/ui/protected-lock"), { ssr: false });
// The chat (#951, modules/chat/ui/): the screen and the sidebar section,
// loaded only while chat is on for the workspace.
export const ChatView = dynamic(() => loadView(() => import("@/modules/chat/ui/chat-view")), { ssr: false, loading: () => <ListSkeleton rows={6} /> });
// The sidebar's tab panels show rows in their shape while their code loads
// (never an empty panel); their chunks are asked for ahead when a tab is
// hovered or pressed (modules/app-shell/ui/sidebar-tab-preload.ts).
const SidebarTabLoading = () => <ListSkeleton rows={5} />;
export const ChatNav = dynamic(loadChatNav, { ssr: false, loading: SidebarTabLoading });
// The sidebar's Calendar tab (#1082): loaded when the tab is first opened.
export const SidebarCalendar = dynamic(loadSidebarCalendar, { ssr: false, loading: SidebarTabLoading });
// The mail client (docs/specs/mail.md, part 3): everything of it in chunks
// loaded on demand – the sidebar's Mail tab and the screen #mail/… .
export const SidebarMail = dynamic(loadSidebarMail, { ssr: false, loading: SidebarTabLoading });
export const MailView = dynamic(() => loadView(() => import("@/modules/mail/ui/mail-view")), { ssr: false, loading: () => <ListSkeleton rows={6} /> });
// The Aufgaben tab (#1082): a compact My tasks, loaded when first shown.
export const SidebarTasks = dynamic(loadSidebarTasks, { ssr: false, loading: SidebarTabLoading });
export const ChatNewDialogs = dynamic(() => import("@/modules/chat/ui/chat-dialogs").then((m) => ({ default: m.NewChatDialogs })), { ssr: false });
// Scheduled meetings (#953, modules/scheduling/ui/): the screen (#meetings,
// #meeting/<id>) and the steps of "Meeting planen" (also from calendar views).
export const MeetingScreen = dynamic(() => loadView(() => import("@/modules/scheduling/ui/meeting-view")), { ssr: false, loading: () => <MeetingsLoading /> });
// "Alle Kalender" (#1738, modules/screens/ui/all-calendars.tsx): #calendars, from
// the sidebar's Calendar tab.
export const AllCalendars = dynamic(() => loadView(() => import("@/modules/screens/ui/all-calendars")), { ssr: false, loading: () => <ListSkeleton rows={6} /> });
// Office files in K-Note's own editors: #office/<file>.
export const OfficeScreen = dynamic(() => loadView(() => import("@/modules/office/ui/office-screen")), { ssr: false, loading: () => <ListSkeleton rows={6} /> });
export const MeetingWizard = dynamic(() => import("@/modules/scheduling/ui/meeting-wizard").then((m) => ({ default: m.MeetingWizard })), { ssr: false });
// "Kalender verbinden" (modules/calendar/ui/calendar-wizard.tsx): settings, the
// database's calendar sync, the command palette.
export const CalendarWizard = dynamic(() => import("@/modules/calendar/ui/calendar-wizard").then((m) => ({ default: m.CalendarWizard })), { ssr: false });
export const MyTasks = dynamic(() => loadView(() => import("@/modules/tasks/ui/my-tasks").then((m) => ({ default: m.MyTasks }))), { ssr: false, loading: () => <MyTasksLoading /> });

export const TrashView = dynamic(() => loadView(() => import("@/modules/documents/ui/trash-view")), { ssr: false, loading: () => <ListSkeleton rows={4} /> });
export const TagView = dynamic(() => loadView(() => import("@/modules/documents/ui/tag-view").then((m) => ({ default: m.TagView }))), { ssr: false, loading: () => <ListSkeleton rows={4} /> });
