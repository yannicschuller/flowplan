import type { Role, Field } from "@/modules/shared/record-types";
export type { Role, FieldType, Field, Row } from "@/modules/shared/record-types";
import type { CommentNode } from "@/modules/shared/comment-content-types";
import type { Locale } from "@/modules/i18n/i18n";
export type PageKind = "document" | "database" | "whiteboard" | "journal" | "dashboard" | "notebook" | "workflow" | "folder";
export type User = {
  id: string;
  name: string;
  email: string;
  disabled: number;
  // Why it is disabled (modules/auth/dormant-accounts.ts): 'inactive' (dormant, its
  // owner can wake it up), 'admin' or NULL (locked).
  disabled_reason?: string | null;
  created_at: string;
  // Version of the stored profile picture, null without one.
  avatar?: string | null;
  // Public demo accounts: end at the latest (ms), null for real accounts.
  demo_until?: number | null;
  // Last sign-in through the identity provider (ms).
  last_login_at?: number | null;
  // Administration only: when the app was last open and last used (ms,
  // modules/admin/user-activity.ts).
  last_open_at?: number | null;
  last_active_at?: number | null;
  // Administration only: deleted for inactivity on this day unless used
  // before (modules/auth/inactive-accounts.ts).
  deletion_due_at?: number | null;
  // Administration only: "Neuigkeiten nach Updates" of the person, null
  // for the instance's default (#223, modules/admin/user-update-notes.ts).
  update_notes?: string | null;
  // Administration only: the settings level of the person, null for the
  // instance's default (#294, modules/settings/user-settings-level.ts).
  settings_level?: string | null;
  // Administration only: the person's switched-off features as JSON, null
  // for the instance's default (#378, modules/feature-modules/user-feature-modules.ts).
  modules?: string | null;
};
export type Identity = User & {
  groups: string[];
  isAdmin: boolean;
  demo?: boolean;
  // Set when the request came with a personal API token.
  apiScope?: "read" | "write" | "clipper";
  // Which one (its id, never the token): an upload link ends with it
  // (#1751, modules/mcp/mcp-upload-links.ts).
  apiTokenId?: string;
  // The token carries the "KI und Transkription" permission (#199,
  // modules/auth/api-tokens.ts); whether it counts also depends on the
  // administration (modules/ai/token-access.ts).
  apiAi?: boolean;
  // The token carries the "Marketplace-Prüfung" permission: it may run the
  // import check of marketplace packages (modules/marketplace/marketplace-check.ts), never
  // a real import.
  apiMarketplaceCheck?: boolean;
  // Signed in, but the instance requires a second factor this account has
  // not set up yet: only setting it up is possible (modules/auth/two-factor-policy.ts).
  twoFactorSetup?: boolean;
  // A workflow runs as this person (modules/workflows/runner.ts): the AI uses
  // the default model of their rules, not their personal choice (#538).
  workflowRun?: boolean;
  // This request confirmed the account once more (modules/auth/step-up.ts); set
  // only by the server after confirmStep, never from the request body.
  stepUp?: boolean;
  // Set only for a browser or app session (modules/auth/auth.ts identityFromToken):
  // a key derived from the session, under which the spaces it unlocked are
  // kept (protected pages, modules/page-locks/protected-pages.ts). API tokens, workflows
  // and background work have none, so protected pages stay closed to them.
  unlockKey?: string;
};
// Workspace membership exposes only this subset of an account.
export type MemberProfile = Pick<User, "id" | "name" | "email" | "disabled" | "avatar">;
export type Workspace = {
  id: string;
  name: string;
  icon: string;
  role: Role;
  // 1 when the person only sees pages shared with them.
  guest?: number;
};
export type Space = {
  encrypted?: number;
  encrypt_titles?: number;
  icon_color?: string;
  id: string;
  workspace_id: string;
  name: string;
  icon: string;
  visibility: "team" | "private";
  owner_id: string;
  deleted_at?: string | null;
  version?: number;
  // 1: shown as a library of books (#329, modules/document-model/library.ts).
  library?: number;
  // In the bootstrap while the workspace shows every space as a library
  // (#564, modules/workspaces/workspace-navigation.ts): `library` is then 1 and this the
  // space's own choice (what its settings show and save).
  own_library?: number;
  // Sub-spaces (#818, modules/workspaces/subspaces.ts): the space this one sits in (null:
  // a top-level space). For a sub-space `visibility` "team" inherits the
  // parent's access, "private" has its own.
  parent_id?: string | null;
  // The overview page of a sub-space: its description, how it shows
  // ("wiki", "cards", "list", "page"), the page shown for "page" and the
  // pinned pages (JSON ids).
  description?: string;
  overview?: string;
  overview_page?: string | null;
  pinned?: string;
  // What the overview's cards show (#858, schema 161): JSON { tags, date,
  // properties } (modules/workspaces/subspace-tree.ts cardFieldsOf); null: the default.
  card_fields?: string | null;
  // "Seiten in diesem Bereich öffnen zum" (#938, schema 164, modules/shared/page-mode.ts):
  // 'read' or 'edit' for everyone; null: as in each person's settings.
  page_mode?: string | null;
};
export type Page = {
  id: string;
  workspace_id: string;
  space_id: string;
  parent_id: string | null;
  // A record of the parent database the page sits under (#231, modules/platform/db.ts schema 104).
  parent_row_id?: string | null;
  title: string;
  icon: string;
  cover: string;
  cover_position?: number;
  kind: PageKind;
  position: number;
  deleted_at: string | null;
  created_by: string;
  updated_at: string;
  locked: number;
  public_token: string | null;
  full_width: number;
  // Captions of images, tables and code blocks numbered (modules/document-model/block-captions.ts).
  caption_numbers?: number;
  icon_size?: "" | "small" | "medium" | "large";
  font: string;
  // Day pages of a journal: the day they belong to (YYYY-MM-DD).
  journal_date?: string | null;
  // 1 for the content of a synced block (not listed in the page tree).
  synced?: number;
  // Only in the browser: made offline and not yet on the server, or
  // refused by it (#370, modules/offline/offline-create.ts).
  offline?: "pending" | "failed";
  // Who looks after the page and when it is due for a review (YYYY-MM-DD),
  // repeating every N days (modules/documents/page-review.ts).
  owner_id?: string | null;
  review_at?: string | null;
  review_every_days?: number | null;
  // The day the owner confirmed the last review ("Geprüft bis …", schema
  // 148, modules/documents/page-verification.ts) and who did.
  verified_at?: string | null;
  verified_by?: string | null;
  // Archived (#806, schema 148, modules/document-model/page-archive.ts): out of the tree and
  // the default search, still readable and linkable. A page and its
  // sub-pages archived together share the time.
  archived_at?: string | null;
  archived_by?: string | null;
  // Other names of the page as a JSON array (modules/shared/aliases.ts).
  aliases?: string | null;
  // Marked "Geschützt" (#950, schema 168, modules/page-locks/protected-pages.ts): when;
  // NULL when not.
  protected_at?: string | null;
  // When the page was created (schema 82; null for older pages).
  created_at?: string | null;
  // A draft of the saved page template with this id (#461, schema 130):
  // only its creator reads it (modules/templates/template-drafts.ts).
  template_draft?: string | null;
};
export type Filter = {
  field: string;
  op: (typeof import("@/modules/shared/filter-schema").filterOperators)[number];
  value: string;
  timeZone?: string;
  days?: number;
  // Several values (any_of, none_of, all_of) and the upper bound of between.
  values?: string[];
  to?: string;
};
export type FilterGroup = {
  kind: "group";
  join: "and" | "or";
  rules: FilterNode[];
};
export type FilterNode = (Filter & { kind: "condition" }) | FilterGroup;
export type View = {
  default?: boolean;
  id: string;
  name: string;
  type:
    | "table"
    | "board"
    | "calendar"
    | "gallery"
    | "list"
    | "timeline"
    | "form"
    | "chart"
    | "feed"
    | "sprint"
    | "study"
    | "checklist"
    | "flowlet";
  // A Flowlet's block (#1318, modules/shared/flowlet-surfaces.ts).
  flowlet?: import("@/modules/shared/flowlet-surfaces").FlowletPlacement;
  study?: import("@/modules/shared/study-schema").StudyViewConfig;
  // "Checkliste" (#1050, modules/database-model/checklist-view.ts).
  checklist?: import("@/modules/shared/checklist-schema").ChecklistConfig;
  gallery?: import("@/modules/shared/database-gallery").GalleryConfig;
  feed?: import("@/modules/shared/feed-schema").FeedConfig;
  timeline?: import("@/modules/shared/timeline-schema").TimelineConfig;
  calendar?: import("@/modules/shared/calendar-schema").CalendarConfig;
  chart?: import("@/modules/shared/chart-schema").ChartConfig;
  filters: Filter[];
  filterGroup?: FilterGroup;
  // `by` (#1105): a select or multi-select sorts by its options' order
  // ("options", the default when unset) or by the options' names ("name").
  sorts: { field: string; direction: "asc" | "desc"; by?: "options" | "name" }[];
  groupBy?: string;
  subGroupBy?: string;
  // Table: records below their parent record, as a tree (subtasks).
  tree?: boolean;
  // Board: work-in-progress limits per column (group key); `lock` refuses
  // further records instead of only marking the column.
  wip?: Record<string, { max: number; lock?: boolean }>;
  // Further grouping levels below the subgroups (levels 3 to 5).
  groupLevels?: string[];
  groupSettings?: {
    hideEmpty: boolean;
    sort: "manual" | "asc" | "desc";
    collapsed: string[];
    order?: string[];
    // Groups switched off in the view's group list (the eye).
    hidden?: string[];
    // No record count next to each group's name.
    hideCounts?: boolean;
  };
  dateField?: string;
  endDateField?: string;
  hiddenFields?: string[];
  fieldOrder?: string[];
  rowOrder?: string[];
  // Board only: card order per column (group key → row ids).
  groupRowOrder?: Record<string, string[]>;
  columnWidths?: Record<string, number>;
  // List: the width of the title part of the rows (#932); unset: automatic.
  listTitleWidth?: number;
  calculations?: Record<string, import("@/modules/shared/column-calculations").CalculationChoice>;
  // How this view opens its records; unset means the database default
  // (recordLayout.open).
  recordOpen?: import("@/modules/shared/record-layout-schema").RecordOpenMode;
  // Where "Seitenleiste" opens: beside the view (it narrows) or over it (#392).
  sidePanel?: import("@/modules/shared/workspace-navigation-types").SidePanelPlace;
  // Table: cells wrap to show their whole content (#638); unset is one line.
  wrapCells?: boolean;
  // Table: every other row lightly shaded ("Zeilen abwechselnd hinterlegen");
  // unset is off.
  zebra?: boolean;
  // Table: "Tabellenstil" (#1347); unset is "classic" (framed, shaded
  // header and group rows), "minimal" only rows with a light divider.
  tableStyle?: "classic" | "minimal";
  // Table: the frozen columns, kept at the left (#1172, modules/databases/frozen-columns.ts);
  // unset freezes the first visible column, [] none.
  frozenFields?: string[];
  // Table: pages of this many records instead of loading while scrolling
  // (#1173, modules/databases/table-pages.ts); unset is scrolling.
  pageSize?: 20 | 50 | 100 | 200;
  // Table: a mark in the title cell of records with content (#1096,
  // "Inhaltshinweis anzeigen"); unset is on, false turns it off.
  contentMark?: boolean;
  // Board: columns tinted with their option's colour (#1014); unset is on,
  // false turns it off ("Spalten einfärben").
  tintColumns?: boolean;
  // Table on phones (#992, modules/database-model/database-phone.ts): the properties its cards
  // show ("Auf dem Handy zeigen", at most four); unset: chosen automatically.
  phoneFields?: string[];
  // Table, list, board, gallery: the time property started and stopped
  // with ▶️/⏹️ on each record (#963); unset: no button.
  timerField?: string;
  // Calendar and timeline: properties in the title and description of the
  // events in external calendars (#844, modules/database-model/calendar-event-text.ts).
  eventText?: import("@/modules/shared/event-text-schema").EventTextConfig;
};
export type Database = {
  page_id: string;
  fields: Field[];
  views: View[];
  version: number;
  recordLayout?: import("@/modules/shared/record-layout-schema").RecordLayout;
  settings?: import("@/modules/shared/database-settings-schema").DatabaseSettings;
};
export type Comment = {
  id: string;
  page_id: string;
  row_id: string | null;
  author_id: string;
  name: string;
  body: string;
  // The formatted comment (#450, modules/document-model/comment-content.ts): attachments, page
  // mentions and link previews; null for plain comments and guests'.
  content?: CommentNode | null;
  resolved: number;
  created_at: string;
  reactions?: Reaction[];
  // Edits by the author (#450, comment.edit / comment.delete): the version
  // an edit or deletion names, and when it was last edited (null: never).
  version?: number;
  edited_at?: string | null;
  // "Kommentare nach dem Absenden nicht mehr änderbar" (#1090,
  // modules/databases/comment-lock.ts): a record comment that can't be edited or deleted
  // any more; `removable` for the workspace's owners; `removed`: who
  // removed it and when (text, content and reactions are gone).
  locked?: boolean;
  removable?: boolean;
  removed?: { by: string; at: string };
  // Replies to requesters by e-mail (#1093, modules/capture/requester-mail.ts):
  // absent for an internal note; "external_reply" a reply that went out by
  // e-mail, "external_answer" a requester's answer that came in (no
  // author; `external.from` its sender – null once cleared – and
  // `external.original` the whole mail when quoted history was stripped).
  kind?: "external_reply" | "external_answer";
  external?: { from: string | null; original?: string };
  // Imported through the API (#1263, modules/databases/record-import.ts): the original
  // author's name, shown as "Name (importiert)"; `name` is the member who
  // imported it.
  importedAuthor?: string;
  // Notes of a ticket import (#1285, modules/databases/record-import.ts): `internal` only
  // for the team (marked "Intern", never shown to guests), `system` a
  // system line of the other tool (shown like the record's activity).
  internal?: boolean;
  system?: boolean;
};
export type Reaction = { emoji: string; count: number; mine: boolean; names: string[] };
export type PageCounts = {
  pages: number;
  days: number;
  spaces: Record<string, { pages: number; days: number }>;
};
export type PersonalFont = string | null;
// What the browser needs of the mail client (bootstrap `instance.mailClient`,
// filled by modules/mail/mail-client-config.ts): here so the bootstrap names
// it without an upward edge.
export type MailClientBoot = {
  // Where the relay listens (same origin, ws:// or wss://).
  relay: string;
  // "KI für Mail" allowed by the administrators.
  ai: boolean;
  // Mailboxes may be shared (new shares; existing ones work either way).
  share: boolean;
  // Serial mail to a database view is allowed (modules/mail/serial-mail.ts).
  serial: boolean;
  // Public OAuth client ids for sign-in with PKCE in the browser; null: not offered.
  // (Microsoft only: Gmail signs in with an app password.)
  oauth: { microsoft: string | null };
  // The relay's limits, to explain a refusal.
  connections: number;
  dailyMb: number;
};

export type Bootstrap = {
  user: Identity;
  localAccount?: boolean;
  // The local account still has a password; an SSO identity is connected (#101).
  hasPassword?: boolean;
  ssoLinked?: boolean;
  // Signs in with the LDAP password (two-factor settings apply).
  ldapAccount?: boolean;
  workspaces: Workspace[];
  workspace: Workspace;
  // The workspace's look (#196, modules/appearance/workspace-theme.ts): accent, background
  // tint, typefaces and the uploaded faces it uses; plainLook: this person
  // chose Flowplan's own look instead. lookChoice (#796): whose look this
  // person sees (shownLook in modules/appearance/workspace-theme.ts); personalLook: their
  // own accent and tint (kept while another choice is active).
  look?: import("@/modules/shared/workspace-look").WorkspaceLook;
  // The theme that applies (docs/specs/themes.md, modules/appearance/ui-themes-server.ts
  // bootTheme): its file (null: Flowplan's own look), where the choice
  // comes from, both choices, the page background for the apps.
  uiTheme?: import("@/modules/shared/boot-theme").BootTheme;
  // The workspace's own logo and icon (#1127, modules/publishing/branding.ts); null: none.
  branding?: import("@/modules/shared/brand-types").WorkspaceBrand | null;
  plainLook?: boolean;
  lookChoice?: import("@/modules/shared/workspace-look").LookChoice;
  personalLook?: import("@/modules/shared/workspace-look").PersonalLook | null;
  // "Schriftart" (#512, modules/appearance/personal-font.ts): this person's typeface
  // for the interface and text, null: the default.
  uiFont?: PersonalFont;
  // "Textgröße" (#857, modules/shared/text-size-pref.ts): the size of the text of
  // pages, records and comments for this person.
  textSize?: import("./text-size-pref").TextSize;
  // "Symbole unten in der Seitenleiste" (#589, modules/shared/sidebar-tools-pref.ts):
  // the symbols this person hid from the sidebar's bottom row.
  hiddenSidebarTools?: import("./sidebar-tools-pref").SidebarToolId[];
  // The workspace's automatic link rules (#202, modules/editor-kit/auto-link.ts).
  linkRules?: AutoLinkRule[];
  // "Menü bei Textauswahl" (#200, modules/shared/text-menu-pref.ts).
  textMenu?: import("./text-menu-pref").TextMenuPref;
  // Print options (#215, modules/shared/print-options.ts): the person's last choice
  // and own presets; the workspace's presets.
  print?: import("./print-options").UserPrintSettings;
  printPresets?: import("./print-options").WorkspacePrintPresets;
  // "Seitensymbol" (#214, modules/shared/page-icon-pref.ts).
  pageIcon?: import("./page-icon-pref").PageIconPref;
  // "Symbol bei externen Links" (#217, modules/document-model/external-link-icon-pref.ts).
  externalLinkIcon?: boolean;
  // Vocabularies (#1799, modules/document-model/vocabulary.ts): there is one to read, and the
  // person's "Vokabular markieren".
  vocabulary?: boolean;
  vocabularyMarks?: boolean;
  // The panels below pages and records (#1015, modules/shared/discovery-panels.ts).
  discoveryPanels?: import("./discovery-panels").DiscoveryPanelsBoot;
  // "Verwandte Seiten" / "Verlinkt von" folded below pages (#1201, modules/shared/discovery-folds.ts).
  discoveryFolds?: import("./discovery-folds").DiscoveryFolds;
  // "`>` erzeugt" (#230, modules/shared/quote-shortcut-pref.ts).
  quoteShortcut?: import("./quote-shortcut-pref").QuoteShortcutPref;
  // "Google-Einbettungen immer laden" (#1095, modules/shared/google-embeds-pref.ts).
  googleEmbedsAuto?: boolean;
  // "Nextcloud-Einbettungen immer laden" (#1274, modules/nextcloud/nextcloud-embeds-pref.ts).
  nextcloudEmbedsAuto?: boolean;
  // "Formatierungsleiste" (#235, modules/shared/toolbar-pref.ts).
  formattingToolbar?: import("./toolbar-pref").FormattingToolbarPref;
  // "Formatierungsleiste anpassen" (#292, modules/shared/toolbar-layout.ts).
  toolbarLayout?: import("@/modules/shared/toolbar-layout").ToolbarLayout;
  // What applies without a layout of one's own: the instance's default or
  // the built-in one; and whether the person has their own.
  toolbarLayoutDefault?: import("@/modules/shared/toolbar-layout").ToolbarLayout;
  toolbarLayoutCustom?: boolean;
  // The settings level (#294, modules/settings-kit/settings-level.ts).
  settingsLevel?: import("@/modules/shared/settings-level-types").SettingsLevelBoot;
  // The features the person switched off (#378, modules/instance/feature-modules.ts).
  modules?: import("@/modules/shared/feature-modules-types").FeatureModulesBoot;
  // "Animationen" (#260, modules/shared/motion-pref.ts).
  motion?: import("./motion-pref").MotionPref;
  // "Ecken" (#1374, modules/shared/corners-pref.ts).
  corners?: import("./corners-pref").Corners;
  // "App installieren" in the sidebar: how often it was closed (#1374, modules/shared/install-hint.ts).
  installHint?: number;
  // "Seiten in voller Breite anzeigen" (#257, modules/document-model/page-width-pref.ts).
  fullWidthPages?: boolean;
  // "Textkommentare: am Rand / unter dem Dokument" (#387, modules/comments/comment-margin-pref.ts).
  commentMargin?: boolean;
  // "Unterseiten-Liste" (#1283, modules/shared/page-layout-prefs.ts).
  subpageList?: import("./page-layout-prefs").SubpageListPref;
  // "Seitenkommentare: rechts / über dem Text" (#1282, modules/shared/page-layout-prefs.ts).
  pageComments?: import("./page-layout-prefs").PageCommentsPlace;
  // "Erledigte Aufgaben durchstreichen" (#458, modules/ui/done-strike-pref.ts).
  strikeDoneTasks?: boolean;
  // "Whiteboard-Fläche" (#399, modules/shared/whiteboard-canvas-pref.ts).
  whiteboardCanvas?: import("./whiteboard-canvas-pref").WhiteboardCanvasPref;
  // "Seiten öffnen" (#859, modules/database-model/page-open-pref.ts).
  pageOpen?: import("@/modules/shared/page-open-pref-types").PageOpenPref;
  // "Seitenleiste mit Tabs" (#1082, modules/shared/sidebar-tabs-pref.ts).
  sidebarTabs?: boolean;
  // Which sidebar tabs show, in which order (#1082, modules/chat/sidebar-tabs.ts).
  sidebarTabLayout?: import("@/modules/shared/sidebar-tab-types").SidebarTabLayout;
  // The person's sidebar: tabs, shortcuts and sections (modules/shared/sidebar-layout.ts).
  sidebarLayout?: import("@/modules/shared/sidebar-layout").SidebarLayout;
  // "Seiten öffnen zum" (#938, modules/shared/page-mode.ts).
  pageMode?: import("./page-mode").PageMode;
  // "Ton bei neuen Benachrichtigungen" (#401, modules/shared/notification-sound.ts).
  notificationSound?: import("./notification-sound").NotificationSound;
  // "Ton beim Abhaken von Aufgaben" (#960, modules/notifications/task-done-sound.ts).
  taskDoneSound?: boolean;
  // "Uhrzeit" (#986, modules/shared/clock-pref.ts).
  clock?: import("./clock-pref").ClockPref;
  // The clock the person's devices last reported (#1276, modules/notifications/user-clock.ts).
  deviceHours24?: boolean | null;
  // The due groups folded in My tasks (#961, modules/shared/my-tasks-folded.ts).
  myTasksFolded?: import("./my-tasks-folded").FoldableGroup[];
  // The postpone options of My tasks (#1031, modules/shared/postpone-options.ts).
  postponeOptions?: import("@/modules/shared/postpone-options").PostponeOption[];
  // "Beim Öffnen auf dem Handy" (modules/shared/start-screen.ts).
  startScreen?: import("./start-screen").StartScreen;
  // "Neuigkeiten nach Updates" (#223, modules/admin/user-update-notes.ts).
  updateNotes?: import("./update-notes-pref").UpdateNotesBoot;
  // The workspace as a library and the sidebar's places it hides (#564,
  // modules/workspaces/workspace-navigation.ts); missing from older servers: neither.
  navigation?: import("@/modules/shared/workspace-navigation-types").WorkspaceNavigation;
  spaces: Space[];
  trashedSpaces?: Space[];
  // Days in the trash before deletion for good (0 = never; modules/documents/trash.ts).
  trashDays?: number;
  managedSpaces?: Space[];
  // The ids of the spaces the person may write in (#909); missing from
  // older servers: the workspace role decides.
  writableSpaces?: string[];
  pages: Page[];
  // Pages and journal days counted separately ("120 Seiten · 340
  // Journaltage"), in the workspace and per space; days behind a journal
  // PIN not entered yet are not counted.
  pageCounts?: PageCounts;
  // The person's capture inbox in this workspace and how many records it
  // holds still to sort (#940, modules/capture/inbox-sort.ts); null without one.
  captureInbox?: { pageId: string; unsorted: number } | null;
  // Journals whose days show differently in the page tree (modules/shared/journal-nav.ts).
  journalSidebar?: Record<string, import("./journal-nav").SidebarMode>;
  // Journals whose new days get another title than the long one, and the
  // custom patterns of journals (#560, #571, modules/journal/journal-title.ts).
  journalDayTitle?: Record<string, import("@/modules/shared/day-title-formats").DayTitleFormat>;
  journalDayTitleCustom?: Record<string, string>;
  favorites: string[];
  // Journals whose "Heute" link is a favourite (#537, modules/journal/today-favorites.ts).
  todayFavorites?: string[];
  favoriteRows?: { pageId: string; rowId: string; title: string; icon?: string }[];
  // Records that readable pages sit under (#231, modules/databases/record-pages.ts).
  recordParents?: { pageId: string; rowId: string; title: string; icon: string }[];
  collections?: import("@/modules/shared/collections-types").CollectionInfo[];
  // Tags and property definitions of pages, the tags of the pages shown
  // (modules/documents/page-properties-server.ts workspaceTaxonomy).
  taxonomy?: import("@/modules/shared/page-properties").WorkspaceTaxonomy;
  recentVisits?: { pageId: string; seenAt: number }[];
  // Open tasks given to the person that are due today or overdue, of them
  // overdue, on `taskDay` – the person's day (#1112, modules/shared/person-day.ts).
  dueTasks?: number;
  overdueTasks?: number;
  taskDay?: string;
  // Open tasks given to the person by others since they last opened My tasks (#208).
  newTasks?: number;
  notificationPrefs?: import("@/modules/shared/notification-kinds-types").NotificationPrefs;
  // Administrators: from which severity incidents of the instance arrive.
  incidentThreshold?: import("@/modules/shared/notification-kinds-types").IncidentThreshold;
  weeklyDigest?: import("@/modules/shared/notification-kinds-types").WeeklyDigestPrefs;
  // Own keyboard shortcuts, only those that differ from the defaults.
  shortcuts?: import("@/modules/shared/shortcut-actions").KeymapOverrides;
  // Folded and unfolded in the sidebar (#97, modules/ui/sidebar-folds.ts); null: nothing yet.
  sidebar?: { keys: string[]; updatedAt: number } | null;
  // The start page: layout, where it comes from, what "Reset" leads to.
  home?: import("@/modules/shared/home-layout-types").HomeState;
  myLimits?: {
    // 0 = unlimited (storage, workspaces).
    storageMb: number;
    workspaces: number;
    uploadMb: number;
    // Transcription (#817): minutes per month (0 = unlimited), the longest
    // recording in minutes, live transcription.
    transcriptionMinutes?: number;
    recordingMaxMinutes?: number;
    liveTranscription?: boolean;
    // Calls this person starts run over the media server (modules/calls/route.ts);
    // `mediaServerConfigured`: the instance has one (LiveKit).
    mediaServer?: boolean;
    mediaServerConfigured?: boolean;
    // The largest file an import takes, in MB (modules/import-export/importers/upload.ts,
    // #855); `importMbFixed`: set for the instance by FLOWPLAN_IMPORT_MAX_MB.
    importMb?: number;
    importMbFixed?: boolean;
    // Administrators are not limited: no sources.
    admin?: boolean;
    // Where each comes from (modules/admin/user-limits.ts) and the names of the groups.
    sources?: Partial<Record<import("@/modules/shared/user-limit-types").UserLimitField, import("@/modules/shared/user-limit-types").LimitSource>>;
    groupNames?: Record<string, string>;
    // The instance's "Link für mehr Speicher oder KI" (null: none).
    moreUrl?: string | null;
    usedBytes: number;
    ownedWorkspaces: number;
    // The person's files per workspace they belong to, largest first; empty
    // unless files lie in more than one.
    byWorkspace?: { id: string; name: string; bytes: number }[];
    // This month's transcription minutes (modules/transcription/transcription-quota.ts); null: no service.
    transcription?: import("./transcription").TranscriptionQuotaView | null;
  } | null;
  // The language chosen in the profile (null = from the browser).
  language?: Locale | null;
  // Marked for deletion while the address is unconfirmed (#436).
  pendingDeletion?: { due: number } | null;
  // New account: show the introduction (modules/onboarding/ui/onboarding.tsx).
  onboarding?: boolean;
  // The checklist "Erste Schritte" (modules/onboarding/getting-started.ts); null: none.
  gettingStarted?: import("@/modules/shared/getting-started-items-types").ChecklistView | null;
  // The person's "Beispielbereich" here (modules/workspaces/sample-space.ts); null: none.
  sampleSpace?: { spaceId: string; name: string; pages: number; trashed: boolean; createdAt: number } | null;
  instance?: {
    name: string;
    displayTimeZone?: string | null;
    announcement: string;
    // Banners to click away once (modules/admin/instance-banners.ts).
    banners?: import("@/modules/shared/banner-types").Banner[];
    allowWorkspaceCreation: boolean;
    // Voice notes can be turned into text (WHISPER_URL is set).
    transcription?: boolean;
    // The draw.io editor (DRAWIO_URL, else the shipped copy, #454); null
    // when the address is unusable.
    drawio?: import("@/modules/shared/drawio-types").DrawioConfig | null;
    mail?: boolean;
    // The mail client (docs/specs/mail.md, modules/mail/mail-client-config.ts);
    // missing: off for the instance or not for this account – no Mail tab.
    mailClient?: MailClientBoot | null;
    // Invitation links switched on (modules/workspaces/invite-links.ts).
    inviteLinks?: boolean;
    // Google embeds allowed by the administrators (#1095).
    googleEmbeds?: boolean;
    // This workspace has a display opened for presenting (#1479).
    presentDisplays?: boolean;
    // Displays of one's own under Offline & devices (#1516): may pair, or has one.
    ownDisplays?: boolean;
    // Nextcloud servers whose share links become embeds (#1274); [] = off.
    nextcloudServers?: string[];
    // Which office files the instance's office server opens (#1664).
    office?: import("@/modules/shared/office-formats").OfficeOffer;
    // Folders open as a network drive over WebDAV (#1663).
    webdav?: boolean;
    // Legal notice and privacy policy of the operator (IMPRINT_URL, PRIVACY_URL).
    legal?: { imprint?: string; privacy?: string };
    // The Flowplan Marketplace (modules/marketplace/marketplace-config.ts); null: switched off.
    marketplace?: import("@/modules/shared/marketplace-client-config").MarketplaceClientConfig | null;
    // Settings → Über Flowplan (modules/instance/about.ts); `update` only for administrators.
    about?: import("@/modules/shared/about-types").AboutInfo & { diagnostics?: import("@/modules/shared/about-types").BackendDiagnostics; update?: import("@/modules/shared/about-types").UpdateStatus | null };
    // Where the Feedback entries lead (#846, modules/admin-console/feedback-target.ts).
    feedback?: import("@/modules/shared/feedback-types").FeedbackView;
  };
  members: (MemberProfile & { role: Role; guest?: number })[];
  // AI features, provider and pages closed to the AI (modules/shared/features.ts).
  ai?: import("@/modules/shared/features").AiStatus;
  notifications: {
    row_id: string | null;
    thread_id: string | null;
    id: string;
    body: string;
    // The formatted message (#330, modules/notifications/notify-text.ts) when it has
    // formatting; `body` is its plain text.
    markup?: string | null;
    page_id: string | null;
    // Where it leads beyond pages (modules/ui/page-location.ts isNotificationLink).
    link?: string | null;
    kind?: string | null;
    read_at: string | null;
    created_at: string;
    // What it is besides its text (modules/platform/notification-fields.ts): who
    // caused it, its type, an incident's severity, the values of its line
    // (JSON) and a comment's first words. Null for older rows: `body` shows.
    actor_id?: string | null;
    subtype?: string | null;
    severity?: string | null;
    params?: string | null;
    excerpt?: string | null;
  }[];
  // More notifications than the first page (GET /api/notifications/inbox).
  notificationsMore?: boolean;
  // Unread notifications in all, also beyond the first page (the badges).
  notificationsUnread?: number;
};

// An automatic link rule of a workspace (#202, modules/editor-kit/auto-link.ts):
// text matching `pattern` becomes a link to `template`.
export type AutoLinkRule = {
  id: string;
  // Optional label shown in the settings.
  name: string;
  pattern: string;
  template: string;
  enabled: boolean;
};
