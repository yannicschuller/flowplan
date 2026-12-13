// The workspace as a library and its hidden places (#564,
// modules/workspaces/workspace-navigation.ts) on the server: read for the bootstrap, the
// library (modules/documents/library-server.ts) and MCP; changed by the workspace's
// owners with workspace.update (`library`, `hidden`); in the workspace's
// export and taken over on import into a workspace that has none yet.
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { membersTable } from "@/modules/platform/db-schema/members";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { requireMember } from "./permissions";
import { memoized } from "@/modules/platform/read-memo";
import { treeChanged } from "@/modules/workspaces/workspace-live";
import { isDefaultNavigation, navigationOf, WORKSPACE_PLACES, type WorkspaceNavigation } from "./workspace-navigation";
import type { Identity } from "@/modules/shared/types";

// What workspace.update accepts: each field optional, places known and
// each once.
export const navigationInputSchema = z.object({
  library: z.boolean().optional(),
  hidden: z
    .array(z.enum(WORKSPACE_PLACES))
    .max(WORKSPACE_PLACES.length)
    .refine((list) => new Set(list).size === list.length, "A place may be listed only once.")
    .optional(),
});

// The stored value of workspaces.navigation.
const storedNavigation = async (workspaceId: string) =>
  (await orm.select({ navigation: workspacesTable.navigation }).from(workspacesTable).where(eq(workspacesTable.id, workspaceId)).limit(1))[0]?.navigation;

export async function workspaceNavigation(workspaceId: string): Promise<WorkspaceNavigation> {
  return await memoized(`workspace-navigation:${workspaceId}`, async () =>
    navigationOf(await storedNavigation(workspaceId)),
  );
}

async function store(workspaceId: string, nav: WorkspaceNavigation) {
  await orm.update(workspacesTable).set({ navigation: isDefaultNavigation(nav) ? null : JSON.stringify(nav) }).where(eq(workspacesTable.id, workspaceId));
  // Every open tab of the workspace asks for its sidebar again.
  treeChanged(workspaceId);
}

// Owners only. Fields left out keep their value.
export async function saveWorkspaceNavigation(user: Identity, workspaceId: string, input: { library?: unknown; hidden?: unknown }) {
  await requireMember(user, workspaceId, "owner");
  const parsed = navigationInputSchema.parse(input);
  const current = navigationOf(await storedNavigation(workspaceId));
  const next = navigationOf({ library: parsed.library ?? current.library, hidden: parsed.hidden ?? current.hidden });
  await store(workspaceId, next);
  return next;
}

// The export's part: only when something is set.
export async function exportNavigation(workspaceId: string) {
  const nav = await workspaceNavigation(workspaceId);
  return isDefaultNavigation(nav) ? {} : { navigation: nav };
}
// The import's part: an owner importing into a workspace that has none
// yet takes it over; an unreadable value counts as left out.
export async function importNavigation(user: Identity, workspaceId: string, input: Parameters<typeof navigationInputSchema.safeParse>[0]) {
  if (input === undefined || input === null) return { dropped: 0 };
  if ((await orm.select({ role: membersTable.role }).from(membersTable).where(and(eq(membersTable.workspace_id, workspaceId), eq(membersTable.user_id, user.id))).limit(1))[0]?.role !== "owner") return { dropped: 0 };
  const parsed = navigationInputSchema.safeParse(input);
  if (!parsed.success) return { dropped: 1 };
  if (await storedNavigation(workspaceId)) return { dropped: 0 };
  await store(workspaceId, navigationOf(parsed.data));
  return { dropped: 0 };
}
