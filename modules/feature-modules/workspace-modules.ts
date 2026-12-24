// Building blocks switched off for one workspace (#836, Settings →
// Arbeitsbereich → Funktionen): the middle of the three levels of
// modules/feature-modules/feature-levels.ts. Workspace owners decide; off here means
//
//   - nobody creates anything of it inside this workspace: the ways in are
//     hidden for every member (the bootstrap's modules.workspaceOff joins
//     the effective list), and the server refuses creating it with a clear
//     403 ("… in diesem Arbeitsbereich ausgeschaltet") – commands, routes,
//     API tokens and MCP alike (requireModuleIn below);
//   - what exists stays readable and editable: pages of the kind open and
//     change as before, existing views, forms, public links and time
//     entries keep working. Comments are the exception they are everywhere
//     (#794): off, the comment bar, panel and margin are hidden, the
//     comments stay stored and come back when switched on;
//   - no level below can bring it back: a person's own switch shows
//     "In diesem Arbeitsbereich ausgeschaltet", greyed.
// The instance's switch (modules/feature-modules/instance-modules.ts) stays above it: off there
// is off here, whatever the workspace chose.
//
//   workspaces.modules_off     JSON array of the switched-off blocks,
//                              NULL: none (schema 158)
//   workspaces.modules_on      JSON array of the blocks of OPT_IN_MODULES
//                              (chat, #951; calls, #952) switched on –
//                              those are off until then; NULL: none
//                              (schema 169)
//   workspaces.modules_off_by  who changed it last (a name for members to
//                              ask; account merge: moves to the target)
// Every change is in the activity log (workspace.modules: "off: …; on: …").
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { eq } from "drizzle-orm";
import { audit } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { usersTable } from "@/modules/platform/db-schema/users";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { FEATURE_MODULES, OPT_IN_MODULES, hiddenModulesOf, type FeatureModule } from "@/modules/instance/feature-modules";
import { applyListDelta } from "@/modules/shared/list-delta";
import { hiddenModulesSchema } from "@/modules/instance/feature-modules-schema";
import { withDependents } from "./feature-blocks";
import { moduleForCommand, modulesOff, modulesOffChange, moduleOffError } from "./instance-modules";
import { requireMember } from "@/modules/workspaces/permissions";
import type { Identity } from "@/modules/shared/types";

// The refusal per block (English in modules/i18n/i18n-errors.ts).
export const WORKSPACE_OFF_TEXT = {
  flashcards: "Lernkarten sind in diesem Arbeitsbereich ausgeschaltet.",
  whiteboards: "Whiteboards sind in diesem Arbeitsbereich ausgeschaltet.",
  notebooks: "Notizbücher sind in diesem Arbeitsbereich ausgeschaltet.",
  journal: "Das Journal ist in diesem Arbeitsbereich ausgeschaltet.",
  dashboards: "Dashboards sind in diesem Arbeitsbereich ausgeschaltet.",
  workflows: "Workflows sind in diesem Arbeitsbereich ausgeschaltet.",
  drawio: "draw.io ist in diesem Arbeitsbereich ausgeschaltet.",
  ai: "KI ist in diesem Arbeitsbereich ausgeschaltet.",
  views: "Diese Ansichtsart ist in diesem Arbeitsbereich ausgeschaltet.",
  forms: "Formulare sind in diesem Arbeitsbereich ausgeschaltet.",
  meetings: "Besprechungen sind in diesem Arbeitsbereich ausgeschaltet.",
  comments: "Kommentare sind in diesem Arbeitsbereich ausgeschaltet.",
  pdf: "PDF-Anmerkungen sind in diesem Arbeitsbereich ausgeschaltet.",
  calendar: "Der Kalender-Abgleich ist in diesem Arbeitsbereich ausgeschaltet.",
  timetracking: "Die Zeiterfassung ist in diesem Arbeitsbereich ausgeschaltet.",
  publishing: "Veröffentlichen und öffentliche Links sind in diesem Arbeitsbereich ausgeschaltet.",
  marketplace: "Marketplace und Block-Erweiterungen sind in diesem Arbeitsbereich ausgeschaltet.",
  chat: "Der Chat ist in diesem Arbeitsbereich ausgeschaltet.",
  calls: "Anrufe sind in diesem Arbeitsbereich ausgeschaltet.",
  scheduling: "Meetings sind in diesem Arbeitsbereich ausgeschaltet.",
  guestlinks: "Gastlinks sind in diesem Arbeitsbereich ausgeschaltet.",
  appointments: "Die Terminbuchung ist in diesem Arbeitsbereich ausgeschaltet.",
  mail: "Der Mail-Client ist in diesem Arbeitsbereich ausgeschaltet.",
  folders: "Ordner sind in diesem Arbeitsbereich ausgeschaltet.",
} satisfies Record<FeatureModule, string>;
export const workspaceModuleOffError = (module: FeatureModule) => new HttpError(403, WORKSPACE_OFF_TEXT[module]);

// The workspace's own list as stored (read leniently: unknown ids of a
// later version are left out), without what it takes along.
// The features of OPT_IN_MODULES (#951 chat, #952 calls) count as off until the owners
// switched them on (workspaces.modules_on): the list says them off then.
export async function storedWorkspaceModules(workspaceId: string): Promise<{ off: FeatureModule[]; by: string | null }> {
  const [row] = await orm
    .select({ modules_off: workspacesTable.modules_off, modules_on: workspacesTable.modules_on, name: usersTable.name })
    .from(workspacesTable)
    .leftJoin(usersTable, eq(usersTable.id, workspacesTable.modules_off_by))
    .where(eq(workspacesTable.id, workspaceId))
    .limit(1);
  if (!row) return { off: [], by: null };
  const on = hiddenModulesOf(row.modules_on);
  const off = new Set([...hiddenModulesOf(row.modules_off), ...OPT_IN_MODULES.filter((m) => !on.includes(m))]);
  return { off: FEATURE_MODULES.filter((m) => off.has(m)), by: row.name ?? null };
}
// What is stored for a list of switched-off features: the features that
// are on unless switched off (modules_off) and those switched on of the
// ones that are off unless switched on (modules_on).
export function storedLists(next: readonly FeatureModule[]) {
  const off = next.filter((m) => !OPT_IN_MODULES.includes(m));
  const on = OPT_IN_MODULES.filter((m) => !next.includes(m));
  return { off: off.length ? JSON.stringify(off) : null, on: on.length ? JSON.stringify(on) : null };
}
// What is off in this workspace in the end: its list with every block that
// needs one of them (modules/feature-modules/feature-blocks.ts).
export async function workspaceModulesOff(workspaceId: string | null | undefined): Promise<FeatureModule[]> {
  if (!workspaceId) return [];
  return withDependents((await storedWorkspaceModules(workspaceId)).off);
}

// Where a block is off for creating something in a workspace: "instance",
// "workspace" or null (on). Without a workspace only the instance counts.
export async function moduleOffWhere(module: FeatureModule | undefined, workspaceId: string | null | undefined): Promise<"instance" | "workspace" | null> {
  if (!module) return null;
  if ((await modulesOff()).includes(module)) return "instance";
  if ((await workspaceModulesOff(workspaceId)).includes(module)) return "workspace";
  return null;
}
export async function moduleOffIn(module: FeatureModule | undefined, workspaceId: string | null | undefined): Promise<boolean> {
  return (await moduleOffWhere(module, workspaceId)) !== null;
}
// Creating something of `module` in the workspace: refused when it is off
// for the instance (its message) or for the workspace (this one's).
export async function requireModuleIn(module: FeatureModule | undefined, workspaceId: string | null | undefined) {
  const where = await moduleOffWhere(module, workspaceId);
  if (where === "instance") throw moduleOffError(module!);
  if (where === "workspace") throw workspaceModuleOffError(module!);
}
// The same for a page: its workspace.
export async function requireModuleForPage(module: FeatureModule | undefined, pageId: string) {
  if (!module) return;
  await requireModuleIn(module, await pageWorkspace(pageId));
}

// The commands of POST /api/command that create something of a block –
// refused in a workspace that switched it off (besides those the instance
// refuses, modules/feature-modules/instance-modules.ts commandModule). New pages of a kind,
// new views and properties, public links and AI are checked where they
// are made (modules/api/api.ts page.create, database.update; modules/publishing/public-sharing.ts;
// modules/ai/resolve.ts); answering, editing and deleting what exists stay.
const CREATE_COMMANDS = {
  "comment.create": "comments",
  "thread.create": "comments",
  "thread.reply": "comments",
  "meeting.note": "meetings",
  "calendar.feed": "calendar",
  "calendar.caldav": "calendar",
  "calendarSync.map": "calendar",
} satisfies Record<string, FeatureModule>;
export const createCommandModule = (action: string): FeatureModule | undefined => moduleForCommand(CREATE_COMMANDS, action);
// The workspace of a page (null: none, or no such page).
const pageWorkspace = async (pageId: string) =>
  (await orm.select({ workspace_id: pagesTable.workspace_id }).from(pagesTable).where(eq(pagesTable.id, pageId)).limit(1))[0]?.workspace_id ?? null;
// The workspace a command acts in: its workspaceId, else its page's.
type CommandLocation = { workspaceId?: unknown; pageId?: unknown };
const locationId = z.string();
async function commandWorkspace(b: CommandLocation): Promise<string | null> {
  const workspace = locationId.safeParse(b.workspaceId);
  if (workspace.success) return workspace.data;
  const page = locationId.safeParse(b.pageId);
  if (!page.success) return null;
  return await pageWorkspace(page.data);
}
export async function refuseWorkspaceOffCommand(action: string, b: CommandLocation) {
  const module = createCommandModule(action);
  if (module) await requireModuleIn(module, await commandWorkspace(b));
}

// workspace.modules: the owners' list. Off takes along what needs it (so
// the stored list says what is off); every change in the activity log.
// `off`: the whole list (older clients); `turnOff` / `turnOn`: only what
// changed (#945), merged into the list as it is stored now – one owner's
// tab no longer writes back a list another owner or tab changed meanwhile.
const moduleIds = z.array(z.enum(FEATURE_MODULES)).max(FEATURE_MODULES.length);
export const workspaceModulesInput = z
  .object({ workspaceId: z.uuid(), off: hiddenModulesSchema.optional(), turnOff: moduleIds.optional(), turnOn: moduleIds.optional() })
  .refine((b) => (b.off === undefined) !== (b.turnOff === undefined && b.turnOn === undefined), "Either off or turnOff/turnOn.");
export async function setWorkspaceModules(user: Identity, input: Parameters<typeof workspaceModulesInput.parse>[0]) {
  const b = workspaceModulesInput.parse(input);
  await requireMember(user, b.workspaceId, "owner");
  // The workspace's row locked (PostgreSQL): two merges at once do not
  // both start from the same list.
  if (!b.off) await orm.select({ id: workspacesTable.id }).from(workspacesTable).where(eq(workspacesTable.id, b.workspaceId)).for("update");
  const before = await workspaceModulesOff(b.workspaceId);
  // The whole list (`off`) of a client that may not know the features that
  // are off until switched on (chat, #951): those it does not name keep
  // their state – only turnOn switches one on.
  const keptOff = b.off ? before.filter((m) => OPT_IN_MODULES.includes(m)) : [];
  const next = withDependents(b.off ? [...b.off, ...keptOff] : applyListDelta(before, { hide: b.turnOff, show: b.turnOn }));
  const stored = storedLists(next);
  await orm
    .update(workspacesTable)
    .set({ modules_off: stored.off, modules_on: stored.on, modules_off_by: user.id })
    .where(eq(workspacesTable.id, b.workspaceId));
  const change = modulesOffChange(before, next);
  // Besides the command's own entry: what changed (like admin.modulesOff).
  if (change) await audit(user.id, "workspace.modulesOff", b.workspaceId, change);
  return { workspaceOff: next, workspaceOffBy: user.name };
}
