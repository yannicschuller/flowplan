// Groups that come with an invitation (#861): an owner picks workspace
// groups for an invite link (modules/workspaces/invite-links.ts) or an e-mail invitation
// (member.invite in modules/api/api.ts, acceptInvite in modules/auth/auth.ts); whoever joins
// through it becomes a member of those groups as well as getting the role.
//
// - Choosing groups is managing group membership: owners only, the same as
//   group.member – and inviting is owners only anyway. Only groups of the
//   invitation's workspace; directory groups (SCIM, LDAP, SSO – "dir:<name>",
//   modules/instance/group-keys.ts) are no rows of `groups` and are refused.
// - Stored as JSON ids (invite_links.group_ids, invites.group_ids, schema
//   162). A group deleted meanwhile is skipped when the invitation is used
//   and left out of the lists.
// - Added in the join's transaction, under the workspace's membership lock
//   the caller holds. Joining as a member already adds the groups too. An
//   owner never joins a group through an invitation where it would open
//   private content they cannot see (#473, the rule of group.member).
// - Each membership added is written to the activity log like group.member.
import { z } from "zod";
import { and, asc, eq, sql } from "drizzle-orm";
import { audit, one } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { groupMembersTable } from "@/modules/platform/db-schema/group-members";
import { groupsTable } from "@/modules/platform/db-schema/groups";
import { membersTable } from "@/modules/platform/db-schema/members";
import { HttpError } from "@/modules/platform/http-error";
import { isDirectoryKey } from "@/modules/instance/group-keys";
import { canJoinGroup } from "./permissions";
import type { Identity } from "@/modules/shared/types";

// More would not fit a link's line in the list; nobody needs it.
export const MAX_INVITE_GROUPS = 20;

export const inviteGroupIdsInput = z.array(z.string().min(1).max(300)).max(MAX_INVITE_GROUPS).nullable().optional();

// The groups an owner chose, checked against the workspace: the JSON to
// store, or null for none.
export async function chosenInviteGroups(workspaceId: string, raw: Parameters<typeof inviteGroupIdsInput.parse>[0]): Promise<string | null> {
  const ids = [...new Set(inviteGroupIdsInput.parse(raw) ?? [])];
  if (!ids.length) return null;
  if (ids.some(isDirectoryKey))
    throw new HttpError(400, "Gruppen aus dem Verzeichnis (SSO, SCIM, LDAP) können nicht mit einer Einladung vergeben werden.");
  const known = new Set((await orm.select({ id: groupsTable.id }).from(groupsTable).where(eq(groupsTable.workspace_id, workspaceId))).map((g) => g.id));
  if (ids.some((gid) => !known.has(gid))) throw new HttpError(404, "Gruppe nicht gefunden.");
  return JSON.stringify(ids);
}

const groupId = z.string();
export function storedInviteGroups(json: string | null | undefined): string[] {
  if (!json) return [];
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((g): g is string => groupId.safeParse(g).success) : [];
  } catch {
    return [];
  }
}

// The names of the stored groups that still exist, in the stored order –
// for the lists of links and invitations. `groups`: the workspace's groups.
export function inviteGroupNames(json: string | null | undefined, groups: Map<string, string>) {
  return storedInviteGroups(json).flatMap((gid) => (groups.has(gid) ? [{ id: gid, name: groups.get(gid)! }] : []));
}
export async function workspaceGroupMap(workspaceId: string) {
  return new Map((await orm.select({ id: groupsTable.id, name: groupsTable.name }).from(groupsTable).where(eq(groupsTable.workspace_id, workspaceId)).orderBy(asc(groupsTable.name))).map((g) => [g.id, g.name]));
}

// Adds `userId` to the stored groups of an invitation in `workspaceId`;
// called inside the join's transaction, under the membership lock. Returns
// the ids of the groups the person was added to.
export async function addInviteGroups(userId: string, workspaceId: string, json: string | null | undefined, via: string): Promise<string[]> {
  const ids = storedInviteGroups(json);
  if (!ids.length) return [];
  const [member] = await orm.select({ role: membersTable.role }).from(membersTable).where(and(eq(membersTable.workspace_id, workspaceId), eq(membersTable.user_id, userId))).limit(1);
  if (!member) return [];
  let identity: Identity | null = null;
  if (member.role === "owner") {
    const account = await one<Identity>("SELECT * FROM users WHERE id=?", userId);
    identity = account ? { ...account, groups: [], isAdmin: false } : null;
  }
  const added: string[] = [];
  for (const gid of ids) {
    if (!(await orm.select({ one: sql`1` }).from(groupsTable).where(and(eq(groupsTable.id, gid), eq(groupsTable.workspace_id, workspaceId))).limit(1)).length) continue;
    if (member.role === "owner" && (!identity || !(await canJoinGroup(identity, gid, workspaceId)))) continue;
    if (!(await changes(orm.insert(groupMembersTable).values({ group_id: gid, user_id: userId }).onConflictDoNothing()))) continue;
    await audit(userId, "group.member", userId, JSON.stringify({ groupId: gid, workspaceId, via }));
    added.push(gid);
  }
  return added;
}
