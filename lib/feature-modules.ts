import type { PageKind, View } from "./types";
import type { HomeWidgetKind } from "./home-layout-schema";

// Features a person can switch off for a calmer interface (#378, Settings →
// Darstellung & Sprache → Funktionen). Off only takes away the ways to
// *make* something of that kind – the tile in "Neue Seite", the entries of
// the "/" menu and the formatting toolbar, the quick search's commands,
// sidebar places, home widgets, view types. What exists stays as it was:
// pages of a hidden kind (one's own or someone else's) still show in the
// tree, in search and behind links, and open and work as always. Nothing
// changes on the server's side (permissions, API) – comments aside (below).
//
//   users.modules  the hidden features as a JSON array, NULL: none of their
//                  own – the instance's default (modulesDefault,
//                  Administration → Instanz)
// Accounts from before #378 got "[]" once (lib/data-steps.ts), so nothing
// they knew disappears when an administrator changes the default; new
// accounts follow the default until they choose themselves. The default
// starts calm (CALM_START_HIDDEN below). "Allen
// bestehenden Konten zuweisen" sets every account back to NULL.
//
// A feature a later version adds is not in anyone's list: it shows.
export const FEATURE_MODULES = [
  "flashcards",
  "whiteboards",
  "notebooks",
  "journal",
  "dashboards",
  "workflows",
  "drawio",
  "ai",
  "views",
  "forms",
  "meetings",
  "comments",
  // Building blocks v2 (#836, lib/feature-blocks.ts).
  "pdf",
  "calendar",
  "timetracking",
  "publishing",
  "marketplace",
  // Communication (epic #956): chat in spaces and direct messages (#951),
  // calls on pages and whiteboards (#952).
  "chat",
  "calls",
  // Scheduled meetings with invitations, minutes pages, series and finding
  // a time (#953, lib/scheduling/) – "meetings" above is the meeting notes
  // block (#199) – and guest links into a meeting's call.
  "scheduling",
  "guestlinks",
  // Public booking pages (#1655, lib/appointments/): people without an
  // account book an appointment, which becomes a scheduled meeting.
  "appointments",
  // The mail client (docs/specs/mail.md): one's own mailboxes over
  // IMAP/SMTP, end-to-end encrypted in the browser. Its switch for the
  // instance is the setting mailClient (Administration → Mail, off by
  // default, INSTANCE_OPT_IN_MODULES); this block hides the Mail tab for a
  // person or a workspace, and off for the instance it is off like mailClient.
  "mail",
  // Folders (#1658, lib/folders.ts): pages that hold files.
  "folders",
] as const;
export type FeatureModule = (typeof FEATURE_MODULES)[number];

// Features that are off until someone switches them on (#951, #952): unlike the
// others ("a feature a later version adds … shows"), a workspace has them
// only once its owners switched them on (workspaces.modules_on, Settings →
// Arbeitsbereich → Funktionen; lib/workspace-modules.ts). Chat and calls
// change how a team works together, so nobody finds them unasked.
// Scheduled meetings and their guest links (#953) as well: guest links let
// people without an account into a call, so they stay off until the owners
// decide. Booking pages (#1655) are public, so they as well.
export const OPT_IN_MODULES: readonly FeatureModule[] = ["chat", "calls", "scheduling", "guestlinks", "appointments"];
// Features that are off on an instance until its administrators switch them
// on with their own setting: the mail client (instance setting mailClient,
// lib/mail-client-config.ts) – the relay connects to mail servers from the
// instance's network, so the operator decides. The catalogue marks them
// (`adminOptIn`, lib/feature-assistant/catalog.ts).
export const INSTANCE_OPT_IN_MODULES: readonly FeatureModule[] = ["mail"];

// The calm start: what a new account does not see until it switches it on
// (its answer in the introduction, Settings → Funktionen, the search). The
// value the instance's default (modulesDefault) starts with – written once by
// lib/data-steps.ts (CALM_START_STEP), so an administrator changes it like
// any default. In FEATURE_MODULES' order; a block another one needs is not
// here ("views": boards and calendars belong to databases).
export const CALM_START_HIDDEN: readonly FeatureModule[] = [
  "flashcards",
  "notebooks",
  "dashboards",
  "workflows",
  "drawio",
  "forms",
  "meetings",
  "pdf",
  "calendar",
  "timetracking",
  "marketplace",
];

const known = new Set<string>(FEATURE_MODULES);
export const isFeatureModule = (value: unknown): value is FeatureModule => typeof value === "string" && known.has(value);

// What the server accepts: lib/feature-modules-schema.ts.

// A stored or sent value read leniently: a JSON string or an array; unknown
// entries (a feature a later version dropped) are left out, the order is
// the list's above. Anything else is "nothing hidden".
export function hiddenModulesOf(value: unknown): FeatureModule[] {
  let list = value;
  if (typeof list === "string") {
    try {
      list = JSON.parse(list);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  const chosen = new Set(list.filter(isFeatureModule));
  return FEATURE_MODULES.filter((m) => chosen.has(m));
}
export const sameModules = (a: readonly FeatureModule[], b: readonly FeatureModule[]) => a.length === b.length && a.every((m, i) => m === b[i]);

// What the bootstrap carries: the hidden features that apply, whether they
// are the person's own choice and the instance's default (what "Standard"
// goes back to) – and the features an administrator switched off for the
// whole instance (#386, lib/instance-modules.ts), hidden whatever the choice.
// `workspaceOff` (#836, lib/workspace-modules.ts): what the owners switched
// off for the open workspace – nobody creates anything of it there (only
// when there is any); `workspaceOffBy`: who switched last, by name.
export type FeatureModulesBoot = { hidden: FeatureModule[]; own: boolean; standard: FeatureModule[]; off?: FeatureModule[]; workspaceOff?: FeatureModule[]; workspaceOffBy?: string | null };
// What is hidden in the end: the person's (or the default's) and the
// instance's, in the list's order.
export const effectiveHidden = (hidden: readonly FeatureModule[], off: readonly FeatureModule[] = []): FeatureModule[] =>
  off.length ? FEATURE_MODULES.filter((m) => hidden.includes(m) || off.includes(m)) : [...hidden];

// ---- Where a feature has its entry points ----

// The kinds of page in "Neue Seite" and the quick search's "Neu …".
export const PAGE_KIND_MODULE: Partial<Record<PageKind, FeatureModule>> = {
  whiteboard: "whiteboards",
  notebook: "notebooks",
  journal: "journal",
  dashboard: "dashboards",
  workflow: "workflows",
  folder: "folders",
};
// Entries of the "/" menu (components/editor.tsx, by id) – and with them
// their buttons in the formatting toolbar ("block:" + id).
export const SLASH_MODULE: Record<string, FeatureModule> = {
  ai: "ai",
  drawio: "drawio",
  whiteboard: "whiteboards",
  dashboard: "dashboards",
  "workflow-button": "workflows",
  cloze: "flashcards",
  meet: "meetings",
};
// View types of a database ("Ansicht hinzufügen"). Table and list always
// stay; "views" covers the other display types in one switch.
export const VIEW_MODULE: Partial<Record<View["type"], FeatureModule>> = {
  study: "flashcards",
  form: "forms",
  board: "views",
  calendar: "views",
  timeline: "views",
  gallery: "views",
  chart: "views",
  feed: "views",
  sprint: "views",
  checklist: "views",
  // Flowlets (#1318) belong to "Marketplace & Erweiterungen".
  flowlet: "marketplace",
};
// Widgets of the start page (the gallery, and placed widgets are skipped).
export const HOME_WIDGET_MODULE: Partial<Record<HomeWidgetKind, FeatureModule>> = {
  study: "flashcards",
  journal: "journal",
  // Flowlets (#1496) belong to "Marketplace & Erweiterungen".
  flowlet: "marketplace",
};
// The quick starts of the "Was hast du heute vor?" widget.
export const QUICK_ACTION_MODULE: Partial<Record<string, FeatureModule>> = {
  journal: "journal",
  whiteboard: "whiteboards",
};

// Comments (#794) are the one feature whose hiding takes away what exists
// as well: hidden – by the person or for the instance – no comment bar,
// panel, record section, margin or highlight shows, nor any way to comment
// (selection and block menus, toolbar, shortcut, whiteboard pins, "Lesen
// und kommentieren" for share links). The comments stay stored and show
// again once comments are on. Who hides them gets no notifications about
// comments (lib/comment-recipients.ts); off for the instance, the server
// takes no new ones (lib/instance-modules.ts).

// Property types of a database ("Eigenschaft hinzufügen"): the time
// property is time tracking's way in (#836).
export const FIELD_MODULE: Partial<Record<string, FeatureModule>> = {
  time: "timetracking",
};
// The blocks of #836 whose ways in are buttons and menus rather than one of
// the lists above, and the files where they ask moduleShown()
// (tests/feature-blocks.test.ts checks each file does).
export const OTHER_ENTRY_POINTS: Partial<Record<FeatureModule, string[]>> = {
  // "Anmerken" in the PDF viewer and the PDF side panel.
  pdf: ["components/pdf-annotations.tsx"],
  // "Kalender abonnieren" and "Mit Kalender verbinden" of calendar views.
  calendar: ["components/database-tools.tsx", "components/calendar-subscribe.tsx"],
  // "Zeiten auswerten" in the "…" menu of a database (the field type is FIELD_MODULE).
  timetracking: ["components/database-tools.tsx"],
  // "Veröffentlichen" and the public links of the share dialog.
  publishing: ["components/share-links.tsx", "components/share-dialog.tsx"],
  // Templates from the marketplace and the block extensions.
  marketplace: ["components/marketplace.tsx", "components/settings/user/extensions.tsx"],
  // "Anruf starten" and "Anruf läuft – beitreten" on a page (#952).
  calls: ["components/calls/call-button.tsx"],
  // "Meeting planen" in calendar views and the meetings screen (#953).
  scheduling: ["components/scheduling/schedule-button.tsx"],
  // "Gastlink erstellen" of a meeting (#953).
  guestlinks: ["components/scheduling/meeting-view.tsx"],
  // The section "Terminbuchung" of the settings (#1655).
  appointments: ["components/settings/user/appointments.tsx"],
  // The Mail tab of the sidebar and mail cards' "Mail öffnen".
  mail: ["components/workspace-app.tsx"],
};

// Whether an entry point belonging to `module` (none: always) shows.
export const moduleShownIn = (hidden: readonly FeatureModule[], module: FeatureModule | undefined) => !module || !hidden.includes(module);
