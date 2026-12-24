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
// Accounts from before #378 got "[]" once (modules/api/data-steps.ts), so nothing
// they knew disappears when an administrator changes the default; new
// accounts follow the default until they choose themselves. "Allen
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
  // Building blocks v2 (#836, modules/feature-modules/feature-blocks.ts).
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
  // a time (#953, modules/scheduling/) – "meetings" above is the meeting notes
  // block (#199) – and guest links into a meeting's call.
  "scheduling",
  "guestlinks",
  // Public booking pages (#1655, modules/appointments/): people without an
  // account book an appointment, which becomes a scheduled meeting.
  "appointments",
  // The mail client (docs/specs/mail.md): one's own mailboxes over
  // IMAP/SMTP, end-to-end encrypted in the browser. Its switch for the
  // instance is the setting mailClient (Administration → Mail, off by
  // default, INSTANCE_OPT_IN_MODULES); this block hides the Mail tab for a
  // person or a workspace, and off for the instance it is off like mailClient.
  "mail",
  // Folders (#1658, modules/folders/folders.ts): pages that hold files.
  "folders",
] as const;

export type FeatureModule = (typeof FEATURE_MODULES)[number];

// What the bootstrap carries: the hidden features that apply, whether they
// are the person's own choice and the instance's default (what "Standard"
// goes back to) – and the features an administrator switched off for the
// whole instance (#386, modules/feature-modules/instance-modules.ts), hidden whatever the choice.
// `workspaceOff` (#836, modules/feature-modules/workspace-modules.ts): what the owners switched
// off for the open workspace – nobody creates anything of it there (only
// when there is any); `workspaceOffBy`: who switched last, by name.
export type FeatureModulesBoot = { hidden: FeatureModule[]; own: boolean; standard: FeatureModule[]; off?: FeatureModule[]; workspaceOff?: FeatureModule[]; workspaceOffBy?: string | null };
