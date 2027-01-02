import type { CommentNode } from "./comment-content";
import type { Locale } from "./i18n";
export type Role = "owner" | "editor" | "viewer";
export type PageKind = "document" | "database" | "whiteboard" | "journal" | "dashboard" | "notebook" | "workflow" | "folder";
export type User = {
  id: string;
  name: string;
  email: string;
  disabled: number;
  // Why it is disabled (lib/dormant-accounts.ts): 'inactive' (dormant, its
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
  // lib/user-activity.ts).
  last_open_at?: number | null;
  last_active_at?: number | null;
  // Administration only: deleted for inactivity on this day unless used
  // before (lib/inactive-accounts.ts).
  deletion_due_at?: number | null;
  // Administration only: "Neuigkeiten nach Updates" of the person, null
  // for the instance's default (#223, lib/user-update-notes.ts).
  update_notes?: string | null;
  // Administration only: the settings level of the person, null for the
  // instance's default (#294, lib/user-settings-level.ts).
  settings_level?: string | null;
  // Administration only: the person's switched-off features as JSON, null
  // for the instance's default (#378, lib/user-feature-modules.ts).
  modules?: string | null;
};
export type Identity = User & {
  groups: string[];
  isAdmin: boolean;
  demo?: boolean;
  // Set when the request came with a personal API token.
  apiScope?: "read" | "write" | "clipper";
  // Which one (its id, never the token): an upload link ends with it
  // (#1751, lib/mcp-upload-links.ts).
  apiTokenId?: string;
  // The request came from an app that connected by signing in (#1862,
  // lib/oauth.ts) – at /api/mcp only; apiScope and apiTokenId are its own.
  connectedApp?: true;
  // The token carries the "KI und Transkription" permission (#199,
  // lib/api-tokens.ts); whether it counts also depends on the
  // administration (lib/ai/token-access.ts).
  apiAi?: boolean;
  // The token carries the "Marketplace-Prüfung" permission: it may run the
  // import check of marketplace packages (lib/marketplace-check.ts), never
  // a real import.
  apiMarketplaceCheck?: boolean;
  // Signed in, but the instance requires a second factor this account has
  // not set up yet: only setting it up is possible (lib/two-factor-policy.ts).
  twoFactorSetup?: boolean;
  // A workflow runs as this person (lib/workflows/runner.ts): the AI uses
  // the default model of their rules, not their personal choice (#538).
  workflowRun?: boolean;
  // This request confirmed the account once more (lib/step-up.ts); set
  // only by the server after confirmStep, never from the request body.
  stepUp?: boolean;
  // Set only for a browser or app session (lib/auth.ts identityFromToken):
  // a key derived from the session, under which the spaces it unlocked are
  // kept (protected pages, lib/protected-pages.ts). API tokens, workflows
  // and background work have none, so protected pages stay closed to them.
  unlockKey?: string;
};
export type Workspace = {
  id: string;
  name: string;
  icon: string;
  role: Role;
  // 1 when the person only sees pages shared with them.
  guest?: number;
};
export type Space = {
  icon_color?: string;
  id: string;
  workspace_id: string;
  name: string;
  icon: string;
  visibility: "team" | "private";
  owner_id: string;
  deleted_at?: string | null;
  version?: number;
  // 1: shown as a library of books (#329, lib/library.ts).
  library?: number;
  // In the bootstrap while the workspace shows every space as a library
  // (#564, lib/workspace-navigation.ts): `library` is then 1 and this the
  // space's own choice (what its settings show and save).
  own_library?: number;
  // Sub-spaces (#818, lib/subspaces.ts): the space this one sits in (null:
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
  // properties } (lib/subspace-tree.ts cardFieldsOf); null: the default.
  card_fields?: string | null;
  // "Seiten in diesem Bereich öffnen zum" (#938, schema 164, lib/page-mode.ts):
  // 'read' or 'edit' for everyone; null: as in each person's settings.
  page_mode?: string | null;
};
export type Page = {
  id: string;
  workspace_id: string;
  space_id: string;
  parent_id: string | null;
  // A record of the parent database the page sits under (#231, lib/db.ts schema 104).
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
  // Folders: full width for the folders below as well (lib/folder-width.ts).
  full_width_below?: number;
  // Captions of images, tables and code blocks numbered (lib/block-captions.ts).
  caption_numbers?: number;
  icon_size?: "" | "small" | "medium" | "large";
  font: string;
  // Day pages of a journal: the day they belong to (YYYY-MM-DD).
  journal_date?: string | null;
  // 1 for the content of a synced block (not listed in the page tree).
  synced?: number;
  // Only in the browser: made offline and not yet on the server, or
  // refused by it (#370, lib/offline-create.ts).
  offline?: "pending" | "failed";
  // Who looks after the page and when it is due for a review (YYYY-MM-DD),
  // repeating every N days (lib/page-review.ts).
  owner_id?: string | null;
  review_at?: string | null;
  review_every_days?: number | null;
  // The day the owner confirmed the last review ("Geprüft bis …", schema
  // 148, lib/page-verification.ts) and who did.
  verified_at?: string | null;
  verified_by?: string | null;
  // Archived (#806, schema 148, lib/page-archive.ts): out of the tree and
  // the default search, still readable and linkable. A page and its
  // sub-pages archived together share the time.
  archived_at?: string | null;
  archived_by?: string | null;
  // Other names of the page as a JSON array (lib/aliases.ts).
  aliases?: string | null;
  // Marked "Geschützt" (#950, schema 168, lib/protected-pages.ts): when;
  // NULL when not.
  protected_at?: string | null;
  // When the page was created (schema 82; null for older pages).
  created_at?: string | null;
  // A draft of the saved page template with this id (#461, schema 130):
  // only its creator reads it (lib/template-drafts.ts).
  template_draft?: string | null;
};
export type FieldType =
  | "text"
  | "number"
  | "date"
  | "select"
  | "multiselect"
  | "checkbox"
  | "url"
  | "email"
  | "phone"
  | "checklist"
  | "person"
  | "relation"
  | "rollup"
  | "formula"
  | "created_at"
  | "updated_at"
  | "created_by"
  | "updated_by"
  | "files"
  | "id"
  | "progress"
  | "time"
  | "sprint"
  // Other names of the record (at most one per database): found by @
  // mentions, search and unlinked mentions like the title (lib/aliases.ts).
  | "aliases"
  // The state of a record's SLA (#1264, lib/sla.ts): filled by the server,
  // never typed – "ok", "risk", "missed", "paused" or "met".
  | "sla"
  // CRM (#1440, lib/record-contact.ts): filled by the server, never typed –
  // the newest contact with the record (a call, meeting, attached
  // mail or past appointment) and the earliest open task or coming
  // appointment linked to it, each a date value.
  | "last_contact"
  | "next_step"
  // A button in every record (#2087, lib/record-button.ts): pressing it runs
  // the automations that have it as their trigger. Never has a value.
  | "button";
export type Field = {
  id: string;
  name: string;
  type: FieldType;
  // What it is for (#2136), shown when pointing at its name.
  description?: string;
  options?: string[];
  // Colour per option (#242, lib/option-colors.ts); options without one
  // keep the look they had before.
  optionColors?: Record<string, import("./option-colors").OptionColor>;
  // Named sections of the options (#2144, lib/option-sections.ts); `options`
  // stays the list of all of them, in the order shown. Unset: none.
  optionSections?: import("./option-sections").OptionSection[];
  formula?: string;
  relationPage?: string;
  // "relation": "Filter beim Auswählen" (#1709, lib/relation-default-filter.ts)
  // – the conditions its picker opens with, on properties of the linked
  // database.
  pickerFilter?: import("./relation-default-filter").PickerFilter;
  // "relation": "Reihenfolge" (#2137, lib/relation-sort.ts) – how its picker
  // and its cells show the linked database's records.
  pickerSort?: import("./relation-sort").PickerSort;
  // "relation": "Bei den Unterseiten zeigen" (#2013, lib/linked-sub-pages.ts)
  // – its records also show below the sub-pages of the record.
  showWithSubPages?: boolean;
  relationField?: string;
  rollupField?: string;
  aggregate?: import("./rollups").RollupAggregate;
  rollupDisplay?: "number" | "bar" | "ring" | "rating";
  rollupMax?: number;
  format?: string;
  timeFormat?: "24" | "12";
  // "date": without a time of day ("Mit Uhrzeit" off, #327). Values that
  // already have a time keep it; no new time can be added (lib/date-values.ts
  // newTimeRefused). Unset: dates may have a time.
  noTime?: boolean;
  // "person": "Mehrere Personen" (#535, lib/person-values.ts) – the value
  // is a list of member ids. Unset: one person, stored as one id.
  multiPerson?: boolean;
  decimals?: number;
  // "number" (and formulas with a number result): an own unit like "kg"
  // shown after the value (#522, lib/field-format.ts fieldUnit); ignored for
  // currencies and percent.
  unit?: string;
  // "id": the ticket prefix, e.g. WEB for WEB-123.
  prefix?: string;
  // "relation" to the own database holding the parent record (subtasks).
  parent?: boolean;
  // "progress": share of done subtasks below a record. The done rule is
  // copied from the database settings by the server.
  parentField?: string;
  doneField?: string;
  doneValues?: string[];
  // "time": a number property with the estimate in hours.
  estimateField?: string;
  // AI property (text, select, multiselect or number): a prompt over other
  // properties ({Name}); `auto` recomputes when they change, as `autoBy`
  // (set by the server: the person who switched it on). lib/ai/database.ts
  ai?: { prompt: string; auto?: boolean; autoBy?: string };
  // Who reads and who changes this property (lib/field-access.ts); unset
  // means everyone with access reads and editors write.
  access?: import("./field-access").FieldAccess;
  // "multiselect": the workspace's tags are the options (issue #79,
  // lib/tag-fields.ts); cells keep the tag names, `options` mirrors them.
  tagOptions?: boolean;
  // "Standardwert" (#411, lib/field-defaults.ts): a fixed value, "Heute"/
  // "Jetzt" (dates) or "Ersteller" (people) for new records without a value.
  defaultValue?: import("./field-defaults").FieldDefault;
  // "Pflichtfeld" (#443, lib/field-required.ts): new records get a value
  // where one can be found, and the value cannot be cleared.
  required?: boolean;
  // "Nur wenn …" (#1953): required only in the records that match these
  // conditions on other properties. Unset: in every record.
  requiredWhen?: FilterGroup;
  // "url" and formulas with the format "Link": "Als Symbol" (#1079,
  // lib/cell-links.ts showsLinkIcon) – a small icon by the file type instead
  // of the address. Unset: the address as a link.
  linkDisplay?: import("./cell-links").LinkDisplay;
  // "In Suche einbeziehen" off (#1170): the view's search (all columns) and
  // the workspace search leave the property out; it can still be chosen
  // as the one column to search. Unset: searched.
  searchable?: boolean;
  // "button": what the button says (lib/record-button.ts). Unset: the
  // property's name.
  buttonLabel?: string;
};
export type Row = {
  id: string;
  page_id: string;
  cells: Record<string, unknown>;
  position: number;
  created_at: string;
  updated_at: string;
  created_by: string;
  updated_by: string;
  version: number;
  // Running number in its database (ticket numbers).
  number?: number | null;
  content?: string;
  icon?: string;
  cover?: string;
  recurrence?: string;
  // Repeating record: rule for the successor once it is done (JSON, lib/recurrence.ts).
  repeat?: string;
  access?: import("./row-access-modes").RowAccessMode;
  // The viewer's role on this record (from the record permissions).
  role?: Role;
  grants?: { user_id: string; group_id: string; role: "viewer" | "editor" }[];
  preview?: import("./document-preview").DocumentPreview;
  // SLA tracking (#1264, lib/sla-server.ts slaInfo): the record's status –
  // the target that counts and its working time left – for the traffic
  // light, which counts it down.
  sla?: import("./sla").SlaStatus;
};
export type Filter = {
  field: string;
  op: (typeof import("./database-filters").filterOperators)[number];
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
  // What the view is for (#2136), shown when pointing at its tab.
  description?: string;
  // The record template "New" uses in this view (#2004,
  // lib/view-template.ts); one that is gone counts as none.
  template?: string;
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
  // A Flowlet's block (#1318, lib/flowlet-surfaces.ts).
  flowlet?: import("./flowlet-surfaces").FlowletPlacement;
  // The Flowlet also stands in every record, with only that record (#2092).
  flowletInRecords?: boolean;
  study?: import("./study-schema").StudyViewConfig;
  // "Checkliste" (#1050, lib/checklist-view.ts).
  checklist?: import("./checklist-schema").ChecklistConfig;
  gallery?: import("./database-gallery").GalleryConfig;
  feed?: import("./database-feed").FeedConfig;
  timeline?: import("./database-timeline").TimelineConfig;
  calendar?: import("./database-calendar").CalendarConfig;
  chart?: import("./database-chart").ChartConfig;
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
  calculations?: Record<string, import("./database-summary").CalculationChoice>;
  // How this view opens its records; unset means the database default
  // (recordLayout.open).
  recordOpen?: import("./record-layout").RecordOpenMode;
  // Where "Seitenleiste" opens: beside the view (it narrows) or over it (#392).
  sidePanel?: import("./side-panel").SidePanelPlace;
  // Table: cells wrap to show their whole content (#638); unset is one line.
  wrapCells?: boolean;
  // Table: the columns that differ from wrapCells (#2136, lib/wrap-columns.ts).
  wrapFields?: Record<string, boolean>;
  // Table: every other row lightly shaded ("Zeilen abwechselnd hinterlegen");
  // unset is off.
  zebra?: boolean;
  // Table: "Tabellenstil" (#1347); unset is "classic" (framed, shaded
  // header and group rows), "minimal" only rows with a light divider.
  tableStyle?: "classic" | "minimal";
  // Table: the frozen columns, kept at the left (#1172, lib/frozen-columns.ts);
  // unset freezes the first visible column, [] none.
  frozenFields?: string[];
  // Table: pages of this many records instead of loading while scrolling
  // (#1173, lib/table-pages.ts); unset is scrolling.
  pageSize?: 20 | 50 | 100 | 200;
  // Table: a mark in the title cell of records with content (#1096,
  // "Inhaltshinweis anzeigen"); unset is on, false turns it off.
  contentMark?: boolean;
  // Board: columns tinted with their option's colour (#1014); unset is on,
  // false turns it off ("Spalten einfärben").
  tintColumns?: boolean;
  // Table on phones (#992, lib/database-phone.ts): the properties its cards
  // show ("Auf dem Handy zeigen", at most four); unset: chosen automatically.
  phoneFields?: string[];
  // Table, list, board, gallery: the time property started and stopped
  // with ▶️/⏹️ on each record (#963); unset: no button.
  timerField?: string;
  // Calendar and timeline: properties in the title and description of the
  // events in external calendars (#844, lib/calendar-event-text.ts).
  eventText?: import("./calendar-event-text").EventTextConfig;
};
export type Database = {
  page_id: string;
  fields: Field[];
  views: View[];
  version: number;
  recordLayout?: import("./record-layout").RecordLayout;
  settings?: import("./database-settings-schema").DatabaseSettings;
};
export type Comment = {
  id: string;
  page_id: string;
  row_id: string | null;
  author_id: string;
  name: string;
  body: string;
  // The formatted comment (#450, lib/comment-content.ts): attachments, page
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
  // lib/comment-lock.ts): a record comment that can't be edited or deleted
  // any more; `removable` for the workspace's owners; `removed`: who
  // removed it and when (text, content and reactions are gone).
  locked?: boolean;
  removable?: boolean;
  removed?: { by: string; at: string };
  // Replies to requesters by e-mail (#1093, lib/requester-mail.ts):
  // absent for an internal note; "external_reply" a reply that went out by
  // e-mail, "external_answer" a requester's answer that came in (no
  // author; `external.from` its sender – null once cleared – and
  // `external.original` the whole mail when quoted history was stripped).
  kind?: "external_reply" | "external_answer";
  external?: { from: string | null; original?: string };
  // Imported through the API (#1263, lib/record-import.ts): the original
  // author's name, shown as "Name (importiert)"; `name` is the member who
  // imported it.
  importedAuthor?: string;
  // Notes of a ticket import (#1285, lib/record-import.ts): `internal` only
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
  // The workspace's look (#196, lib/workspace-theme.ts): accent, background
  // tint, typefaces and the uploaded faces it uses; plainLook: this person
  // chose Flowplan's own look instead. lookChoice (#796): whose look this
  // person sees (shownLook in lib/workspace-theme.ts); personalLook: their
  // own accent and tint (kept while another choice is active).
  look?: import("./workspace-theme").WorkspaceLook;
  // The theme that applies (docs/specs/themes.md, lib/ui-themes-server.ts
  // bootTheme): its file (null: Flowplan's own look), where the choice
  // comes from, both choices, the page background for the apps.
  uiTheme?: import("./ui-themes-server").BootTheme;
  // The workspace's own logo and icon (#1127, lib/branding.ts); null: none.
  branding?: import("./branding").WorkspaceBrand | null;
  plainLook?: boolean;
  lookChoice?: import("./workspace-theme").LookChoice;
  personalLook?: import("./workspace-theme").PersonalLook | null;
  // "Schriftart" (#512, lib/personal-font.ts): this person's typeface
  // for the interface and text, null: the default.
  uiFont?: import("./personal-font").PersonalFont;
  // "Textgröße" (#857, lib/text-size-pref.ts): the size of the text of
  // pages, records and comments for this person.
  textSize?: import("./text-size-pref").TextSize;
  // "Symbole unten in der Seitenleiste" (#589, lib/sidebar-tools-pref.ts):
  // the symbols this person hid from the sidebar's bottom row.
  hiddenSidebarTools?: import("./sidebar-tools-pref").SidebarToolId[];
  // The workspace's automatic link rules (#202, lib/auto-link.ts).
  linkRules?: import("./auto-link").AutoLinkRule[];
  // "Menü bei Textauswahl" (#200, lib/text-menu-pref.ts).
  textMenu?: import("./text-menu-pref").TextMenuPref;
  // Print options (#215, lib/print-options.ts): the person's last choice
  // and own presets; the workspace's presets.
  print?: import("./print-options").UserPrintSettings;
  printPresets?: import("./print-options").WorkspacePrintPresets;
  // "Seitensymbol" (#214, lib/page-icon-pref.ts).
  pageIcon?: import("./page-icon-pref").PageIconPref;
  // "Symbol bei externen Links" (#217, lib/external-link-icon-pref.ts).
  externalLinkIcon?: boolean;
  // Vocabularies (#1799, lib/vocabulary.ts): there is one to read, and the
  // person's "Vokabular markieren".
  vocabulary?: boolean;
  vocabularyMarks?: boolean;
  // The panels below pages and records (#1015, lib/discovery-panels.ts).
  discoveryPanels?: import("./discovery-panels").DiscoveryPanelsBoot;
  // "Verwandte Seiten" / "Verlinkt von" folded below pages (#1201, lib/discovery-folds.ts).
  discoveryFolds?: import("./discovery-folds").DiscoveryFolds;
  // How these lists show their entries (#2011, lib/discovery-lists.ts).
  discoveryLists?: import("./discovery-lists").DiscoveryLists;
  // "`>` erzeugt" (#230, lib/quote-shortcut-pref.ts).
  quoteShortcut?: import("./quote-shortcut-pref").QuoteShortcutPref;
  // "Google-Einbettungen immer laden" (#1095, lib/google-embeds-pref.ts).
  googleEmbedsAuto?: boolean;
  // "Nextcloud-Einbettungen immer laden" (#1274, lib/nextcloud-embeds-pref.ts).
  nextcloudEmbedsAuto?: boolean;
  // "Formatierungsleiste" (#235, lib/toolbar-pref.ts).
  formattingToolbar?: import("./toolbar-pref").FormattingToolbarPref;
  // "Formatierungsleiste anpassen" (#292, lib/toolbar-layout.ts).
  toolbarLayout?: import("./toolbar-layout").ToolbarLayout;
  // What applies without a layout of one's own: the instance's default or
  // the built-in one; and whether the person has their own.
  toolbarLayoutDefault?: import("./toolbar-layout").ToolbarLayout;
  toolbarLayoutCustom?: boolean;
  // The settings level (#294, lib/settings-level.ts).
  settingsLevel?: import("./settings-level").SettingsLevelBoot;
  // The person connected an app by signing in (#1862, lib/oauth.ts).
  connectedApps?: boolean;
  // The features the person switched off (#378, lib/feature-modules.ts).
  modules?: import("./feature-modules").FeatureModulesBoot;
  // "Animationen" (#260, lib/motion-pref.ts).
  motion?: import("./motion-pref").MotionPref;
  // "Ecken" (#1374, lib/corners-pref.ts).
  corners?: import("./corners-pref").Corners;
  // "App installieren" in the sidebar: how often it was closed (#1374, lib/install-hint.ts).
  installHint?: number;
  // "Seiten in voller Breite anzeigen" (#257, lib/page-width-pref.ts).
  fullWidthPages?: boolean;
  // "Textkommentare: am Rand / unter dem Dokument" (#387, lib/comment-margin-pref.ts).
  commentMargin?: boolean;
  // "Unterseiten-Liste" (#1283, lib/page-layout-prefs.ts).
  subpageList?: import("./page-layout-prefs").SubpageListPref;
  // "Seitenkommentare: rechts / über dem Text" (#1282, lib/page-layout-prefs.ts).
  pageComments?: import("./page-layout-prefs").PageCommentsPlace;
  // "Erledigte Aufgaben durchstreichen" (#458, lib/done-strike-pref.ts).
  strikeDoneTasks?: boolean;
  // "Whiteboard-Fläche" (#399, lib/whiteboard-canvas-pref.ts).
  whiteboardCanvas?: import("./whiteboard-canvas-pref").WhiteboardCanvasPref;
  // "Seiten öffnen" (#859, lib/page-open-pref.ts).
  pageOpen?: import("./page-open-pref").PageOpenPref;
  // "Seitenleiste mit Tabs" (#1082, lib/sidebar-tabs-pref.ts).
  sidebarTabs?: boolean;
  // Which sidebar tabs show, in which order (#1082, lib/sidebar-tabs.ts).
  sidebarTabLayout?: import("./sidebar-tabs").SidebarTabLayout;
  // "Seiten öffnen zum" (#938, lib/page-mode.ts).
  pageMode?: import("./page-mode").PageMode;
  // "Ton bei neuen Benachrichtigungen" (#401, lib/notification-sound.ts).
  notificationSound?: import("./notification-sound").NotificationSound;
  // "Ton beim Abhaken von Aufgaben" (#960, lib/task-done-sound.ts).
  taskDoneSound?: boolean;
  // "Uhrzeit" (#986, lib/clock-pref.ts).
  clock?: import("./clock-pref").ClockPref;
  // "Kalenderwochen" in the small calendars (#1904, lib/week-numbers-pref.ts).
  weekNumbers?: boolean;
  // The clock the person's devices last reported (#1276, lib/user-clock.ts).
  deviceHours24?: boolean | null;
  // … and their time zone (#1994).
  deviceZone?: string | null;
  // The due groups folded in My tasks (#961, lib/my-tasks-folded.ts).
  myTasksFolded?: import("./my-tasks-folded").FoldableGroup[];
  // The postpone options of My tasks (#1031, lib/postpone-options.ts).
  postponeOptions?: import("./postpone-options").PostponeOption[];
  // "Beim Öffnen auf dem Handy" (lib/start-screen.ts).
  startScreen?: import("./start-screen").StartScreen;
  // "Neuigkeiten nach Updates" (#223, lib/user-update-notes.ts).
  updateNotes?: import("./update-notes-pref").UpdateNotesBoot;
  // The workspace as a library and the sidebar's places it hides (#564,
  // lib/workspace-navigation.ts); missing from older servers: neither.
  navigation?: import("./workspace-navigation").WorkspaceNavigation;
  spaces: Space[];
  trashedSpaces?: Space[];
  // Days in the trash before deletion for good (0 = never; lib/trash.ts).
  trashDays?: number;
  managedSpaces?: Space[];
  // The ids of the spaces the person may write in (#909); missing from
  // older servers: the workspace role decides.
  writableSpaces?: string[];
  // The space the person's new pages start in (#1889, lib/default-space.ts);
  // null: none chosen.
  defaultSpace?: string | null;
  pages: Page[];
  // Pages and journal days counted separately ("120 Seiten · 340
  // Journaltage"), in the workspace and per space; days behind a journal
  // PIN not entered yet are not counted.
  pageCounts?: PageCounts;
  // The person's capture inbox in this workspace and how many records it
  // holds still to sort (#940, lib/inbox-sort.ts); null without one.
  captureInbox?: { pageId: string; unsorted: number } | null;
  // Journals whose days show differently in the page tree (lib/journal-nav.ts).
  journalSidebar?: Record<string, import("./journal-nav").SidebarMode>;
  // Journals whose new days get another title than the long one, and the
  // custom patterns of journals (#560, #571, lib/journal-title.ts).
  journalDayTitle?: Record<string, import("./journal-title").DayTitleFormat>;
  journalDayTitleCustom?: Record<string, string>;
  favorites: string[];
  // Journals whose "Heute" link is a favourite (#537, lib/today-favorites.ts).
  todayFavorites?: string[];
  favoriteRows?: { pageId: string; rowId: string; title: string; icon?: string }[];
  // Records that readable pages sit under (#231, lib/record-pages.ts).
  recordParents?: { pageId: string; rowId: string; title: string; icon: string }[];
  // The person's tab sets of this workspace (#1961, lib/tab-sets.ts).
  tabSets?: import("./tab-sets").TabSet[];
  collections?: import("./collections").CollectionInfo[];
  // Tags and property definitions of pages, the tags of the pages shown
  // (lib/page-properties-server.ts workspaceTaxonomy).
  taxonomy?: import("./page-properties").WorkspaceTaxonomy;
  recentVisits?: { pageId: string; seenAt: number }[];
  // Open tasks given to the person that are due today or overdue, of them
  // overdue, on `taskDay` – the person's day (#1112, lib/person-day.ts).
  dueTasks?: number;
  overdueTasks?: number;
  taskDay?: string;
  // Open tasks given to the person by others since they last opened My tasks (#208).
  newTasks?: number;
  notificationPrefs?: import("./notification-kinds").NotificationPrefs;
  // Administrators: from which severity incidents of the instance arrive.
  incidentThreshold?: import("./notification-kinds").IncidentThreshold;
  weeklyDigest?: import("./weekly-digest").WeeklyDigestPrefs;
  // Own keyboard shortcuts, only those that differ from the defaults.
  shortcuts?: import("./keymap").KeymapOverrides;
  // "Kürzel aus einer Taste" (lib/keymap.ts singleKeyOff); false: off.
  singleKeys?: boolean;
  // Folded and unfolded in the sidebar (#97, lib/sidebar-folds.ts); null: nothing yet.
  sidebar?: { keys: string[]; updatedAt: number } | null;
  // The start page: layout, where it comes from, what "Reset" leads to.
  home?: import("./home-layout").HomeState;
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
    // Calls this person starts run over the media server (lib/calls/route.ts);
    // `mediaServerConfigured`: the instance has one (LiveKit).
    mediaServer?: boolean;
    mediaServerConfigured?: boolean;
    // The largest file an import takes, in MB (lib/importers/upload.ts,
    // #855); `importMbFixed`: set for the instance by FLOWPLAN_IMPORT_MAX_MB.
    importMb?: number;
    importMbFixed?: boolean;
    // Administrators are not limited: no sources.
    admin?: boolean;
    // Where each comes from (lib/user-limits.ts) and the names of the groups.
    sources?: Partial<Record<import("./user-limits").UserLimitField, import("./user-limits").LimitSource>>;
    groupNames?: Record<string, string>;
    // The instance's "Link für mehr Speicher oder KI" (null: none).
    moreUrl?: string | null;
    usedBytes: number;
    ownedWorkspaces: number;
    // The person's files per workspace they belong to, largest first; empty
    // unless files lie in more than one.
    byWorkspace?: { id: string; name: string; bytes: number }[];
    // This month's transcription minutes (lib/transcription-quota.ts); null: no service.
    transcription?: import("./transcription-quota").TranscriptionQuotaView | null;
  } | null;
  // The language chosen in the profile (null = from the browser).
  language?: Locale | null;
  // Marked for deletion while the address is unconfirmed (#436).
  pendingDeletion?: { due: number } | null;
  // New account: show the introduction (components/onboarding.tsx).
  onboarding?: boolean;
  // The checklist "Erste Schritte" (lib/getting-started.ts); null: none.
  gettingStarted?: import("./getting-started-items").ChecklistView | null;
  // The person's "Beispielbereich" here (lib/sample-space.ts); null: none.
  sampleSpace?: { spaceId: string; name: string; pages: number; trashed: boolean; createdAt: number } | null;
  instance?: {
    name: string;
    announcement: string;
    // Banners to click away once (lib/instance-banners.ts).
    banners?: import("./instance-banners").Banner[];
    allowWorkspaceCreation: boolean;
    // Voice notes can be turned into text (WHISPER_URL is set).
    transcription?: boolean;
    // The draw.io editor (DRAWIO_URL, else the shipped copy, #454); null
    // when the address is unusable.
    drawio?: import("./drawio").DrawioConfig | null;
    mail?: boolean;
    // The mail client (docs/specs/mail.md, lib/mail-client-config.ts);
    // missing: off for the instance or not for this account – no Mail tab.
    mailClient?: import("./mail-client-config").MailClientBoot | null;
    // Invitation links switched on (lib/invite-links.ts).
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
    office?: import("./office-edit").OfficeOffer;
    // Folders open as a network drive over WebDAV (#1663).
    webdav?: boolean;
    // Legal notice and privacy policy of the operator (IMPRINT_URL, PRIVACY_URL).
    legal?: { imprint?: string; privacy?: string };
    // The Flowplan Marketplace (lib/marketplace-config.ts); null: switched off.
    marketplace?: import("./marketplace-config").MarketplaceClientConfig | null;
    // Settings → Über Flowplan (lib/about.ts); `update` only for administrators.
    about?: import("./about").AboutInfo & { diagnostics?: import("./diagnostics-text").BackendDiagnostics; update?: import("./update-check").UpdateStatus | null };
    // Where the Feedback entries lead (#846, lib/feedback-target.ts).
    feedback?: import("./feedback").FeedbackView;
  };
  members: (User & { role: Role; guest?: number })[];
  // AI features, provider and pages closed to the AI (lib/ai/features.ts).
  ai?: import("./ai/features").AiStatus;
  notifications: {
    row_id: string | null;
    thread_id: string | null;
    id: string;
    body: string;
    // The formatted message (#330, lib/notify-text.ts) when it has
    // formatting; `body` is its plain text.
    markup?: string | null;
    page_id: string | null;
    // Where it leads beyond pages (lib/page-location.ts isNotificationLink).
    link?: string | null;
    kind?: string | null;
    read_at: string | null;
    created_at: string;
    // What it is besides its text (lib/notification-fields.ts): who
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
