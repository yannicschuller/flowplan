// The person's switched-off features (#378, modules/instance/feature-modules.ts), kept in
// users.modules as a JSON array (NULL: none of their own – the instance's
// default, modulesDefault in modules/instance/instance-settings.ts). Only the interface
// reads it: nothing here limits what the person may open or do.
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { changes, orm } from "@/modules/platform/orm";
import { usersTable } from "@/modules/platform/db-schema/users";
import { FEATURE_MODULES, hiddenModulesOf, type FeatureModule, type FeatureModulesBoot } from "@/modules/instance/feature-modules";
import { applyListDelta } from "@/modules/shared/list-delta";
import { hiddenModulesSchema } from "@/modules/instance/feature-modules-schema";
import { instanceSettings } from "@/modules/instance/instance-settings";
import { withDependents } from "./feature-blocks";
import { storedWorkspaceModules } from "./workspace-modules";
import type { Identity } from "@/modules/shared/types";

// The person's own list as stored (null: none; undefined: no such account).
const storedModules = async (userId: string) =>
  (await orm.select({ modules: usersTable.modules }).from(usersTable).where(eq(usersTable.id, userId)).limit(1))[0]?.modules;

export async function instanceModules(): Promise<FeatureModule[]> {
  return hiddenModulesOf((await instanceSettings()).modulesDefault);
}
// The instance's default and the features switched off for the instance
// (#386, modules/feature-modules/instance-modules.ts), in one read.
async function instanceState() {
  const settings = await instanceSettings();
  return { standard: hiddenModulesOf(settings.modulesDefault), off: withDependents(settings.modulesOff) };
}
// The features that apply: the own choice, without one the instance's
// default; `off` (switched off for the instance) is hidden on top of either.
export function modulesState(stored: string | null | undefined, standard: FeatureModule[], off: FeatureModule[] = []): FeatureModulesBoot {
  // `off` only when there is any (most instances switch nothing off).
  const extra = off.length ? { off } : {};
  return stored === null || stored === undefined ? { hidden: standard, own: false, standard, ...extra } : { hidden: hiddenModulesOf(stored), own: true, standard, ...extra };
}
// With a workspace (the bootstrap's): what its owners switched off there
// (#836, modules/feature-modules/workspace-modules.ts) and who did, only when there is any.
export async function userFeatureModules(userId: string, workspaceId?: string): Promise<FeatureModulesBoot> {
  const stored = await storedModules(userId);
  const { standard, off } = await instanceState();
  const state = modulesState(stored, standard, off);
  if (!workspaceId) return state;
  const workspace = await storedWorkspaceModules(workspaceId);
  return workspace.off.length ? { ...state, workspaceOff: withDependents(workspace.off), workspaceOffBy: workspace.by } : state;
}

// Whether a feature is hidden for this person: their own choice, without one
// the instance's default, or switched off for the instance. Comment
// notifications and AI feature suggestions check this on the server.
export async function hidesModule(userId: string, module: FeatureModule): Promise<boolean> {
  const { hidden, off } = await userFeatureModules(userId);
  return !!off?.includes(module) || hidden.includes(module);
}

// profile.modules: the features the person hides, null for the instance's
// default (no choice of their own) – or, from newer clients (#945), only
// what changed: `hide` and `show`, merged into the list as it is stored
// now (without a choice of their own: the instance's default). A tab that
// sent its whole list wrote back what it had loaded, undoing a change made
// meanwhile in another tab or app.
export const modulesInputSchema = hiddenModulesSchema.nullable();
const moduleIds = z.array(z.enum(FEATURE_MODULES)).max(FEATURE_MODULES.length);
export const modulesDeltaSchema = z.object({ hide: moduleIds.optional(), show: moduleIds.optional() });
export async function setUserFeatureModules(user: Identity, input: { hidden?: unknown; hide?: unknown; show?: unknown }) {
  const { standard, off } = await instanceState();
  let stored: string | null;
  if (input.hide !== undefined || input.show !== undefined) {
    const delta = modulesDeltaSchema.parse({ hide: input.hide, show: input.show });
    // The row locked (PostgreSQL): two merges at once do not both start
    // from the same list.
    const now = (await orm.select({ modules: usersTable.modules }).from(usersTable).where(eq(usersTable.id, user.id)).for("update"))[0]?.modules;
    const { hidden: base } = modulesState(now, standard);
    stored = JSON.stringify(hiddenModulesOf(applyListDelta(base, delta)));
  } else {
    const hidden = modulesInputSchema.parse(input.hidden);
    stored = hidden === null ? null : JSON.stringify(hiddenModulesOf(hidden));
  }
  await orm.update(usersTable).set({ modules: stored }).where(eq(usersTable.id, user.id));
  return { modules: modulesState(stored, standard, off) };
}

// admin.modules: an administrator puts a person back on the instance's
// default (their own choice goes). Choosing features for someone else is
// left to the person.
export const adminModulesSchema = z.object({ userId: z.uuid() });
export async function adminResetFeatureModules(input: Parameters<typeof adminModulesSchema.parse>[0]) {
  const b = adminModulesSchema.parse(input);
  if (!(await changes(orm.update(usersTable).set({ modules: null }).where(and(eq(usersTable.id, b.userId), isNull(usersTable.demo_until)))))) throw new HttpError(404, "Benutzer nicht gefunden.");
  const { standard, off } = await instanceState();
  return { modules: modulesState(null, standard, off) };
}

// admin.modulesApplyAll: every account follows the instance's default from
// now on – also after later changes of it; own choices go.
export async function applyModulesToAll() {
  const changed = await changes(orm.update(usersTable).set({ modules: null }).where(and(isNotNull(usersTable.modules), isNull(usersTable.demo_until))));
  return { changed: Number(changed) || 0, standard: await instanceModules() };
}
