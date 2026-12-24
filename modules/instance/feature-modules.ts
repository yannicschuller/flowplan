import { isOneOf } from "@/modules/shared/is-one-of";
import type { hiddenModulesSchema } from "./feature-modules-schema";
import { FEATURE_MODULES, type FeatureModule } from "@/modules/shared/feature-modules-types";
export { FEATURE_MODULES, type FeatureModule, type FeatureModulesBoot } from "@/modules/shared/feature-modules-types";
import type { PageKind, View } from "@/modules/shared/types";
import type { HomeWidgetKind } from "@/modules/shared/home-widget-kinds";

// Features that are off until someone switches them on (#951, #952): unlike the
// others ("a feature a later version adds … shows"), a workspace has them
// only once its owners switched them on (workspaces.modules_on, Settings →
// Arbeitsbereich → Funktionen; modules/feature-modules/workspace-modules.ts). Chat and calls
// change how a team works together, so nobody finds them unasked.
// Scheduled meetings and their guest links (#953) as well: guest links let
// people without an account into a call, so they stay off until the owners
// decide. Booking pages (#1655) are public, so they as well.
export const OPT_IN_MODULES: readonly FeatureModule[] = ["chat", "calls", "scheduling", "guestlinks", "appointments"];
// Features that are off on an instance until its administrators switch them
// on with their own setting: the mail client (instance setting mailClient,
// modules/mail/mail-client-config.ts) – the relay connects to mail servers from the
// instance's network, so the operator decides. The catalogue marks them
// (`adminOptIn`, modules/feature-modules/feature-assistant/catalog.ts).
export const INSTANCE_OPT_IN_MODULES: readonly FeatureModule[] = ["mail"];

// The calm start: what a new account does not see until it switches it on
// (its answer in the introduction, Settings → Funktionen, the search). The
// value the instance's default (modulesDefault) starts with – written once by
// modules/api/data-steps.ts (CALM_START_STEP), so an administrator changes it like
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

export const isFeatureModule = <V>(value: V): value is V & FeatureModule => isOneOf(FEATURE_MODULES, value);

// What the server accepts: modules/instance/feature-modules-schema.ts.

// A stored or sent value read leniently: a JSON string or an array; unknown
// entries (a feature a later version dropped) are left out, the order is
// the list's above. Anything else is "nothing hidden".
export function hiddenModulesOf(value: Parameters<typeof hiddenModulesSchema.safeParse>[0]): FeatureModule[] {
  let list = value;
  if (!Array.isArray(list)) {
    if (Object(list) === list) return [];
    try {
      list = JSON.parse(String(list));
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  const chosen = new Set(list.filter(isFeatureModule));
  return FEATURE_MODULES.filter((m) => chosen.has(m));
}
export const sameModules = (a: readonly FeatureModule[], b: readonly FeatureModule[]) => a.length === b.length && a.every((m, i) => m === b[i]);

// What is hidden in the end: the person's (or the default's) and the
// instance's, in the list's order.
export const effectiveHidden = (hidden: readonly FeatureModule[], off: readonly FeatureModule[] = []): FeatureModule[] =>
  off.length ? FEATURE_MODULES.filter((m) => hidden.includes(m) || off.includes(m)) : [...hidden];

// ---- Where a feature has its entry points ----

type FeatureEntryPoints = {
  pages: Partial<Record<PageKind, FeatureModule>>;
  commands: Record<string, FeatureModule>;
  views: Partial<Record<View["type"], FeatureModule>>;
  widgets: Partial<Record<HomeWidgetKind, FeatureModule>>;
  actions: Partial<Record<string, FeatureModule>>;
  fields: Partial<Record<string, FeatureModule>>;
  files: Partial<Record<FeatureModule, string[]>>;
};

// The kinds of page in "Neue Seite" and the quick search's "Neu …".
export const PAGE_KIND_MODULE: FeatureEntryPoints["pages"] = {
  whiteboard: "whiteboards",
  notebook: "notebooks",
  journal: "journal",
  dashboard: "dashboards",
  workflow: "workflows",
  folder: "folders",
};
// Entries of the "/" menu (modules/screens/ui/editor.tsx, by id) – and with them
// their buttons in the formatting toolbar ("block:" + id).
export const SLASH_MODULE: FeatureEntryPoints["commands"] = {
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
export const VIEW_MODULE: FeatureEntryPoints["views"] = {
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
export const HOME_WIDGET_MODULE: FeatureEntryPoints["widgets"] = {
  study: "flashcards",
  journal: "journal",
  // Flowlets (#1496) belong to "Marketplace & Erweiterungen".
  flowlet: "marketplace",
};
// The quick starts of the "Was hast du heute vor?" widget.
export const QUICK_ACTION_MODULE: FeatureEntryPoints["actions"] = {
  journal: "journal",
  whiteboard: "whiteboards",
};

// Comments (#794) are the one feature whose hiding takes away what exists
// as well: hidden – by the person or for the instance – no comment bar,
// panel, record section, margin or highlight shows, nor any way to comment
// (selection and block menus, toolbar, shortcut, whiteboard pins, "Lesen
// und kommentieren" for share links). The comments stay stored and show
// again once comments are on. Who hides them gets no notifications about
// comments (modules/document-model/comment-recipients.ts); off for the instance, the server
// takes no new ones (modules/feature-modules/instance-modules.ts).

// Property types of a database ("Eigenschaft hinzufügen"): the time
// property is time tracking's way in (#836).
export const FIELD_MODULE: FeatureEntryPoints["fields"] = {
  time: "timetracking",
};
// The blocks of #836 whose ways in are buttons and menus rather than one of
// the lists above, and the files where they ask moduleShown()
// (tests/feature-blocks.test.ts checks each file does).
export const OTHER_ENTRY_POINTS: FeatureEntryPoints["files"] = {
  // "Anmerken" in the PDF viewer and the PDF side panel.
  pdf: ["modules/pdf/ui/pdf-annotations.tsx"],
  // "Kalender abonnieren" and "Mit Kalender verbinden" of calendar views.
  calendar: ["modules/screens/ui/database-tools.tsx", "modules/calendar/ui/calendar-subscribe.tsx"],
  // "Zeiten auswerten" in the "…" menu of a database (the field type is FIELD_MODULE).
  timetracking: ["modules/screens/ui/database-tools.tsx"],
  // "Veröffentlichen" and the public links of the share dialog.
  publishing: ["modules/publishing/ui/share-links.tsx", "modules/publishing/ui/share-dialog.tsx"],
  // Templates from the marketplace and the block extensions.
  marketplace: ["modules/editor-kit/ui/marketplace.tsx", "modules/settings/ui/user/extensions.tsx"],
  // "Anruf starten" and "Anruf läuft – beitreten" on a page (#952).
  calls: ["modules/calls/ui/call-button.tsx"],
  // "Meeting planen" in calendar views and the meetings screen (#953).
  scheduling: ["modules/scheduling/ui/schedule-button.tsx"],
  // "Gastlink erstellen" of a meeting (#953).
  guestlinks: ["modules/scheduling/ui/meeting-view.tsx"],
  // The section "Terminbuchung" of the settings (#1655).
  appointments: ["modules/settings/ui/user/appointments.tsx"],
  // The Mail tab of the sidebar and mail cards' "Mail öffnen".
  mail: ["modules/app-shell/ui/sidebar/use-sidebar-tabs.ts"],
};

// Whether an entry point belonging to `module` (none: always) shows.
export const moduleShownIn = (hidden: readonly FeatureModule[], module: FeatureModule | undefined) => !module || !hidden.includes(module);
