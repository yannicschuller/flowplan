// Features switched off for the whole instance (#386, Administration →
// Instanz → "Funktionen dieser Instanz", instance setting modulesOff). Unlike
// the per-person switches of #378 (modules/instance/feature-modules.ts), off here is off
// on the server:
//
//   - hidden for everyone, whatever their own choice (the bootstrap's
//     modules.off; effective = instance on AND not hidden by the person);
//   - nothing new of it and no use of it: the commands, routes and MCP tools
//     of the feature answer 403 with "… auf dieser Instanz ausgeschaltet";
//   - no background work for it: the workflow queue and schedules, the AI
//     worker, study and meeting reminders skip their rounds and keep what is
//     queued (nothing is dropped, nothing piles up from new events);
//   - what exists stays untouched: pages of the kind stay in the tree, the
//     search, the trash, exports and backups and open read-only with a
//     notice; deleting, restoring and exporting keep working;
//   - public links of it answer "not available" (forms: the public form is
//     closed).
// Switching it on again restores everything as it was: nothing was changed.
//
// Read on every use (modules/instance/instance-settings.ts reads the database each
// time), so in cluster mode every instance follows at once and background
// jobs check it on each run.
import { HttpError } from "@/modules/platform/http-error";
import { FIELD_MODULE, PAGE_KIND_MODULE, VIEW_MODULE, type FeatureModule } from "@/modules/instance/feature-modules";
import { instanceSettings } from "@/modules/instance/instance-settings";
import { withDependents } from "./feature-blocks";
import type { Field, PageKind, View } from "@/modules/shared/types";

// The refusal per feature (English in modules/i18n/i18n-errors.ts).
export const MODULE_OFF_TEXT = {
  flashcards: "Lernkarten sind auf dieser Instanz ausgeschaltet.",
  whiteboards: "Whiteboards sind auf dieser Instanz ausgeschaltet.",
  notebooks: "Notizbücher sind auf dieser Instanz ausgeschaltet.",
  journal: "Das Journal ist auf dieser Instanz ausgeschaltet.",
  dashboards: "Dashboards sind auf dieser Instanz ausgeschaltet.",
  workflows: "Workflows sind auf dieser Instanz ausgeschaltet.",
  drawio: "draw.io ist auf dieser Instanz ausgeschaltet.",
  ai: "KI ist auf dieser Instanz ausgeschaltet.",
  views: "Diese Ansichtsart ist auf dieser Instanz ausgeschaltet.",
  forms: "Formulare sind auf dieser Instanz ausgeschaltet.",
  meetings: "Besprechungen sind auf dieser Instanz ausgeschaltet.",
  comments: "Kommentare sind auf dieser Instanz ausgeschaltet.",
  // Building blocks v2 (#836).
  pdf: "PDF-Anmerkungen sind auf dieser Instanz ausgeschaltet.",
  calendar: "Der Kalender-Abgleich ist auf dieser Instanz ausgeschaltet.",
  timetracking: "Die Zeiterfassung ist auf dieser Instanz ausgeschaltet.",
  publishing: "Veröffentlichen und öffentliche Links sind auf dieser Instanz ausgeschaltet.",
  marketplace: "Marketplace und Block-Erweiterungen sind auf dieser Instanz ausgeschaltet.",
  chat: "Der Chat ist auf dieser Instanz ausgeschaltet.",
  scheduling: "Meetings sind auf dieser Instanz ausgeschaltet.",
  guestlinks: "Gastlinks sind auf dieser Instanz ausgeschaltet.",
  appointments: "Die Terminbuchung ist auf dieser Instanz ausgeschaltet.",
  calls: "Anrufe sind auf dieser Instanz ausgeschaltet.",
  mail: "Der Mail-Client ist auf dieser Instanz ausgeschaltet.",
  folders: "Ordner sind auf dieser Instanz ausgeschaltet.",
} satisfies Record<FeatureModule, string>;
export const moduleOffError = (module: FeatureModule) => new HttpError(403, MODULE_OFF_TEXT[module]);

// What is off for the instance: the stored list with every block that needs
// one of them (#836, modules/feature-modules/feature-blocks.ts) – "Weitere Ansichten" off
// takes "Kalender-Abgleich" along.
export async function modulesOff(): Promise<FeatureModule[]> {
  return withDependents((await instanceSettings()).modulesOff);
}
export async function moduleOff(module: FeatureModule | undefined): Promise<boolean> {
  return !!module && (await modulesOff()).includes(module);
}
export async function requireModule(module: FeatureModule | undefined) {
  if (module && (await moduleOff(module))) throw moduleOffError(module);
}
const pageModules: Partial<Record<string, FeatureModule>> = PAGE_KIND_MODULE;
const viewModules: Partial<Record<string, FeatureModule>> = VIEW_MODULE;
export const kindModule = (kind: PageKind | string | null | undefined) => (kind ? pageModules[kind] : undefined);
// The feature a page belongs to: its kind's, a journal's day its journal's.
export const pageModule = (page: { kind: PageKind | string; journal_date?: string | null }) => (page.journal_date ? "journal" : kindModule(page.kind));
export const viewModule = (type: View["type"] | string | null | undefined) => (type ? viewModules[type] : undefined);

// The commands of POST /api/command that belong to a feature. Deleting,
// restoring, moving and exporting pages are general commands and stay.
const COMMAND_PREFIXES: [string, FeatureModule][] = [
  ["study.", "flashcards"],
  ["notebook.", "notebooks"],
  ["journal.", "journal"],
  ["workflow.", "workflows"],
  // Time tracking (#836): starting, stopping, adding and deleting entries.
  ["time.", "timetracking"],
  // Chat (#951, modules/chat/chat.ts): every command; what exists stays readable
  // through GET /api/chat/….
  ["chat.", "chat"],
  // Scheduled meetings (#953, modules/scheduling/): every command; guest links
  // have their own switch, checked where they are made.
  ["scheduling.", "scheduling"],
  // Booking pages (#1655, modules/appointments/manage.ts).
  ["appointments.", "appointments"],
];
const COMMANDS = {
  "whiteboard.sync": "whiteboards",
  "whiteboard.toRecords": "whiteboards",
  "dashboard.save": "dashboards",
  "dashboard.flowlet": "marketplace",
  "database.flowlet": "marketplace",
  "form.update": "forms",
  "form.submit": "forms",
  "survey.save": "forms",
  "meeting.note": "meetings",
  // Comments (#794): nothing new, no change of what exists – writing,
  // answering, editing, reacting, colouring and resolving. Deleting a
  // comment or message and a passage's new anchor after a block moved
  // (thread.reanchor) stay, as deleting a page of a switched-off kind does.
  "comment.create": "comments",
  "comment.edit": "comments",
  "comment.react": "comments",
  "comment.resolve": "comments",
  "thread.create": "comments",
  "thread.reply": "comments",
  "thread.edit": "comments",
  "thread.react": "comments",
  "thread.color": "comments",
  "thread.resolve": "comments",
  // Building blocks v2 (#836): no new calendar link or sync, no changed
  // block extension – revoking and disconnecting stay.
  "calendar.feed": "calendar",
  "calendar.caldav": "calendar",
  "calendarSync.map": "calendar",
  "plugin.update": "marketplace",
  // Flowlets (#1318): no new version or approval while it is off.
  "flowlet.activate": "marketplace",
  "flowlet.approve": "marketplace",
} satisfies Record<string, FeatureModule>;
export function moduleForCommand(commands: Partial<Record<string, FeatureModule>>, action: string) {
  return commands[action];
}
export function commandModule(action: string): FeatureModule | undefined {
  return moduleForCommand(COMMANDS, action) ?? COMMAND_PREFIXES.find(([prefix]) => action.startsWith(prefix))?.[1];
}
export async function refuseOffCommand(action: string) {
  await requireModule(commandModule(action));
}
// Properties a database may not gain while their block is off (#836): the
// time property (time tracking). Existing ones stay as stored.
export function addedOffFields(off: readonly FeatureModule[], before: readonly Pick<Field, "id" | "type">[], after: readonly Pick<Field, "id" | "type">[]): FeatureModule | undefined {
  for (const field of after) {
    const module = FIELD_MODULE[field.type];
    if (!module || !off.includes(module)) continue;
    if (before.find((f) => f.id === field.id)?.type !== field.type) return module;
  }
  return undefined;
}

// The MCP tools of a feature (modules/mcp/mcp.ts, modules/workflows/mcp-tools.ts);
// tools that use the AI (tool.ai) count as "ai" there.
export function toolModule(name: string): FeatureModule | undefined {
  if (name === "study_decks" || name.endsWith("_flashcard_parameters")) return "flashcards";
  if (/(^|_)scheduled_meetings?(_|$)/.test(name)) return "scheduling";
  if (/(^|_)(appointment_types?|bookings?)(_|$)/.test(name)) return "appointments";
  if (name.endsWith("_meeting_note")) return "meetings";
  if (/(^|_)workflows?(_|$)/.test(name)) return "workflows";
  if (/(^|_)chat(_|$)/.test(name)) return "chat";
  if (/(^|_)flowlet(_|$)/.test(name)) return "marketplace";
  return undefined;
}

// Views a database may not gain while their kind is off: a new view of that
// type, or an existing one switched to it. Views that exist stay as stored.
export function addedOffViews(off: readonly FeatureModule[], before: readonly Pick<View, "id" | "type">[], after: readonly Pick<View, "id" | "type">[]): FeatureModule | undefined {
  for (const view of after) {
    const module = viewModule(view.type);
    if (!module || !off.includes(module)) continue;
    if (before.find((v) => v.id === view.id)?.type !== view.type) return module;
  }
  return undefined;
}

// The audit entry of a change (admin.modulesOff): "off: a, b; on: c".
export function modulesOffChange(before: readonly FeatureModule[], after: readonly FeatureModule[]): string {
  const off = after.filter((m) => !before.includes(m));
  const on = before.filter((m) => !after.includes(m));
  return [off.length ? `off: ${off.join(", ")}` : "", on.length ? `on: ${on.join(", ")}` : ""].filter(Boolean).join("; ");
}
