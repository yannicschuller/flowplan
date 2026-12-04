// Groups that come with an invitation (#861): an owner picks workspace
// groups for an invite link (lib/invite-links.ts) or an e-mail invitation
// (member.invite in lib/api.ts, acceptInvite in lib/auth.ts); whoever joins
// through it becomes a member of those groups as well as getting the role.
//
// - Choosing groups is managing group membership: owners only, the same as
//   group.member – and inviting is owners only anyway. Only groups of the
//   invitation's workspace; directory groups (SCIM, LDAP, SSO – "dir:<name>",
//   lib/group-keys.ts) are no rows of `groups` and are refused.
// - Stored as JSON ids (invite_links.group_ids, invites.group_ids, schema
//   162). A group deleted meanwhile is skipped when the invitation is used
//   and left out of the lists.
// - Added in the join's transaction, under the workspace's membership lock
//   the caller holds. Joining as a member already adds the groups too. An
//   owner never joins a group through an invitation where it would open
//   private content they cannot see (#473, the rule of group.member).
// - Each membership added is written to the activity log like group.member.
import { z } from "zod";
import { all, audit, one, run } from "./db";
import { HttpError } from "./auth";
import { isDirectoryKey } from "./group-keys";
import { canJoinGroup } from "./permissions";
import type { Identity } from "./types";

// More would not fit a link's line in the list; nobody needs it.
export const MAX_INVITE_GROUPS = 20;

export const inviteGroupIdsInput = z.array(z.string().min(1).max(300)).max(MAX_INVITE_GROUPS).nullable().optional();

// The groups an owner chose, checked against the workspace: the JSON to
// store, or null for none.
export async function chosenInviteGroups(workspaceId: string, raw: unknown): Promise<string | null> {
  const ids = [...new Set(inviteGroupIdsInput.parse(raw) ?? [])];
  if (!ids.length) return null;
  if (ids.some(isDirectoryKey))
    throw new HttpError(400, "Gruppen aus dem Verzeichnis (SSO, SCIM, LDAP) können nicht mit einer Einladung vergeben werden.");
  const known = new Set((await all<{ id: string }>("SELECT id FROM groups WHERE workspace_id=?", workspaceId)).map((g) => g.id));
  if (ids.some((gid) => !known.has(gid))) throw new HttpError(404, "Gruppe nicht gefunden.");
  return JSON.stringify(ids);
}

export function storedInviteGroups(json: string | null | undefined): string[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((g): g is string => typeof g === "string") : [];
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
  return new Map((await all<{ id: string; name: string }>("SELECT id,name FROM groups WHERE workspace_id=? ORDER BY name", workspaceId)).map((g) => [g.id, g.name]));
}

// Adds `userId` to the stored groups of an invitation in `workspaceId`;
// called inside the join's transaction, under the membership lock. Returns
// the ids of the groups the person was added to.
export async function addInviteGroups(userId: string, workspaceId: string, json: string | null | undefined, via: string): Promise<string[]> {
  const ids = storedInviteGroups(json);
  if (!ids.length) return [];
  const member = await one<{ role: string }>("SELECT role FROM members WHERE workspace_id=? AND user_id=?", workspaceId, userId);
  if (!member) return [];
  let identity: Identity | null = null;
  if (member.role === "owner") {
    const account = await one<Identity>("SELECT * FROM users WHERE id=?", userId);
    identity = account ? ({ ...account, groups: [], isAdmin: false } as Identity) : null;
  }
  const added: string[] = [];
  for (const gid of ids) {
    if (!(await one("SELECT 1 FROM groups WHERE id=? AND workspace_id=?", gid, workspaceId))) continue;
    if (member.role === "owner" && (!identity || !(await canJoinGroup(identity, gid, workspaceId)))) continue;
    if (!(await run("INSERT INTO group_members(group_id,user_id) VALUES(?,?) ON CONFLICT DO NOTHING", gid, userId)).changes) continue;
    await audit(userId, "group.member", userId, JSON.stringify({ groupId: gid, workspaceId, via }));
    added.push(gid);
  }
  return added;
}
