// SSO groups → workspace membership and workspace groups. Workspace owners
// (or instance administrators for any workspace) map a group name from the
// identity provider (the OIDC_GROUPS_CLAIM) to a role in the workspace
// and/or to one of its groups. At every SSO sign-in the mappings are applied:
// matching groups add the membership or group membership, and what a mapping
// granted goes again once the person no longer has the SSO group.
//
// What a mapping granted is recorded in sso_sources (target '' = workspace
// membership, otherwise the workspace group's id, plus the SSO group that
// granted it). SSO always wins: a membership or group membership a mapping
// matches is set to what the mapping says, even one added or changed by
// hand, and becomes SSO-managed from then on. Manual changes last until the
// next sign-in (or mapping change) of that person. Memberships no mapping
// matches and that never came from SSO stay untouched. The last owner of a
// workspace always stays.
//
// Directory groups count like SSO groups: groups provisioned over SCIM
// (modules/auth/scim.ts, by their display name) and the LDAP groups of an account
// (modules/auth/ldap-auth.ts) are added to the groups of every sign-in and of every
// re-application, so one set of mappings serves OIDC, SCIM and LDAP.
import { z } from "zod";
import { and, asc, desc, eq, gt, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { all, id, transaction, lockFor, lockMembership } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { groupMembersTable } from "@/modules/platform/db-schema/group-members";
import { groupsTable } from "@/modules/platform/db-schema/groups";
import { ldapAccountsTable } from "@/modules/platform/db-schema/ldap-accounts";
import { localAccountsTable } from "@/modules/platform/db-schema/local-accounts";
import { membersTable } from "@/modules/platform/db-schema/members";
import { scimGroupsTable } from "@/modules/platform/db-schema/scim-groups";
import { sessionsTable } from "@/modules/platform/db-schema/sessions";
import { ssoMappingsTable } from "@/modules/platform/db-schema/sso-mappings";
import { ssoSourcesTable } from "@/modules/platform/db-schema/sso-sources";
import { usersTable } from "@/modules/platform/db-schema/users";
import { workspaceGuestsTable } from "@/modules/platform/db-schema/workspace-guests";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { directoryGroupMembersTable } from "./db-schema/directory-group-members";
import { scimGroupMembersTable } from "./db-schema/scim-group-members";
import { HttpError } from "@/modules/platform/http-error";
import { removeFromWorkspace } from "@/modules/workspaces/workspace-lifecycle";
import { securityEvent } from "./security-events";
import type { Role } from "@/modules/shared/types";

const groupName = z.string();

export type SsoMapping = {
  id: string;
  workspace_id: string;
  sso_group: string;
  role: Role | null;
  group_id: string | null;
  created_at: number;
};
const rank = { viewer: 1, editor: 2, owner: 3 } satisfies Record<Role, number>;
const MAX_MAPPINGS = 100;

const ss = ssoSourcesTable,
  mb = membersTable,
  gm = groupMembersTable,
  mp = ssoMappingsTable,
  se = sessionsTable;
// The columns of SsoMapping (all of sso_mappings').
const MAPPING = { id: mp.id, workspace_id: mp.workspace_id, sso_group: mp.sso_group, role: sql<Role | null>`${mp.role}`, group_id: mp.group_id, created_at: mp.created_at };
const exists = async (query: { limit(n: number): Promise<unknown[]> }) => (await query.limit(1)).length > 0;

const isLocal = async (userId: string) => await exists(orm.select({ one: sql`1` }).from(localAccountsTable).where(eq(localAccountsTable.user_id, userId)));
const owners = async (workspaceId: string) =>
  Number((await orm.select({ n: sql<number>`count(*)` }).from(mb).where(and(eq(mb.workspace_id, workspaceId), eq(mb.role, "owner"))))[0]?.n || 0);

const groupIn = async (groupId: string, workspaceId: string) =>
  await exists(orm.select({ one: sql`1` }).from(groupsTable).where(and(eq(groupsTable.id, groupId), eq(groupsTable.workspace_id, workspaceId))));

// Records exactly these SSO groups as the source of one target.
async function setSources(workspaceId: string, userId: string, target: string, groups: string[]) {
  const keep = [...new Set(groups)];
  const of = and(eq(ss.workspace_id, workspaceId), eq(ss.user_id, userId), eq(ss.target, target));
  for (const s of await orm.select({ sso_group: ss.sso_group }).from(ss).where(of))
    if (!keep.includes(s.sso_group)) await orm.delete(ss).where(and(of, eq(ss.sso_group, s.sso_group)));
  for (const group of keep) await orm.insert(ss).values({ workspace_id: workspaceId, user_id: userId, target, sso_group: group }).onConflictDoNothing();
}

async function applyWorkspace(userId: string, workspaceId: string, matched: SsoMapping[]) {
  // The last-owner checks below hold only while nobody else changes members.
  await lockMembership(workspaceId);
  // Workspace membership with the highest mapped role.
  const roleMappings = matched.filter((m): m is SsoMapping & { role: Role } => !!m.role);
  const memberOf = and(eq(mb.workspace_id, workspaceId), eq(mb.user_id, userId));
  const [member] = await orm.select({ role: sql<Role>`${mb.role}` }).from(mb).where(memberOf).limit(1);
  const managed = await exists(orm.select({ one: sql`1` }).from(ss).where(and(eq(ss.workspace_id, workspaceId), eq(ss.user_id, userId), eq(ss.target, ""))));
  if (roleMappings.length) {
    let desired = roleMappings.map((m) => m.role).sort((a, b) => rank[b] - rank[a])[0];
    const wg = workspaceGuestsTable;
    const guest = await exists(orm.select({ one: sql`1` }).from(wg).where(and(eq(wg.workspace_id, workspaceId), eq(wg.user_id, userId))));
    if (guest && desired === "owner") desired = "editor";
    if (!member) {
      await orm.insert(mb).values({ workspace_id: workspaceId, user_id: userId, role: desired });
      await setSources(workspaceId, userId, "", roleMappings.map((m) => m.sso_group));
    } else {
      // Also a membership added or changed by hand: the mapping wins.
      const lastOwner = member.role === "owner" && (await owners(workspaceId)) <= 1;
      if (member.role !== desired && !lastOwner)
        await orm.update(mb).set({ role: desired }).where(memberOf);
      await setSources(workspaceId, userId, "", roleMappings.map((m) => m.sso_group));
    }
  } else if (managed) {
    if (member?.role === "owner" && (await owners(workspaceId)) <= 1) {
      // The last owner stays; the membership remains SSO-managed and goes
      // once another owner exists.
    } else {
      if (member) {
        const [next] = await orm
          .select({ user_id: mb.user_id })
          .from(mb)
          .where(and(eq(mb.workspace_id, workspaceId), eq(mb.role, "owner"), ne(mb.user_id, userId)))
          .orderBy(asc(mb.user_id))
          .limit(1);
        const heir = next?.user_id;
        await removeFromWorkspace(userId, workspaceId, heir);
      }
      await orm.delete(ss).where(and(eq(ss.workspace_id, workspaceId), eq(ss.user_id, userId)));
    }
  }
  // Workspace groups (permissions on spaces and pages), for members only.
  const isMember = await exists(orm.select({ one: sql`1` }).from(mb).where(memberOf));
  const wanted = new Map<string, string[]>();
  if (isMember)
    for (const m of matched)
      if (m.group_id && (await groupIn(m.group_id, workspaceId)))
        wanted.set(m.group_id, [...(wanted.get(m.group_id) || []), m.sso_group]);
  const sourced = new Set(
    (await orm
      .selectDistinct({ target: ss.target })
      .from(ss)
      .where(and(eq(ss.workspace_id, workspaceId), eq(ss.user_id, userId), ne(ss.target, "")))).map((s) => s.target),
  );
  for (const [groupId, ssoGroups] of wanted) {
    const has = await exists(orm.select({ one: sql`1` }).from(gm).where(and(eq(gm.group_id, groupId), eq(gm.user_id, userId))));
    if (!has) await orm.insert(gm).values({ group_id: groupId, user_id: userId });
    // Added by hand or not: from now on it comes from SSO.
    await setSources(workspaceId, userId, groupId, ssoGroups);
  }
  for (const groupId of sourced)
    if (!wanted.has(groupId)) {
      await orm.delete(ss).where(and(eq(ss.workspace_id, workspaceId), eq(ss.user_id, userId), eq(ss.target, groupId)));
      await orm.delete(gm).where(and(eq(gm.group_id, groupId), eq(gm.user_id, userId)));
    }
}

// The groups a directory gives this person: SCIM groups they are a member
// of (also by hand), the groups of their LDAP account and the LDAP/SSO
// groups an administrator gave them by hand (modules/auth/directory-groups.ts).
export async function directoryGroups(userId: string) {
  const sm = scimGroupMembersTable,
    sg = scimGroupsTable,
    dm = directoryGroupMembersTable;
  const groups = (await orm.select({ name: sg.display_name }).from(sm).innerJoin(sg, eq(sg.id, sm.group_id)).where(eq(sm.user_id, userId))).map((g) => g.name);
  const [ldap] = await orm.select({ groups_json: ldapAccountsTable.groups_json }).from(ldapAccountsTable).where(eq(ldapAccountsTable.user_id, userId)).limit(1);
  if (ldap) groups.push(...sessionGroups(ldap.groups_json));
  for (const g of await orm.select({ name: dm.name }).from(dm).where(eq(dm.user_id, userId))) groups.push(g.name);
  return groups;
}

// Applies the mappings for one person and their current SSO groups (inside
// a transaction of the caller), together with their directory groups.
// Accounts with e-mail and password are never touched. With a workspace,
// only that one.
export async function applySsoGroups(userId: string, ssoGroups: string[], workspaceId?: string) {
  if (await isLocal(userId)) return;
  const [user] = await orm.select({ demo_until: usersTable.demo_until, disabled: usersTable.disabled }).from(usersTable).where(eq(usersTable.id, userId)).limit(1);
  if (!user || user.demo_until) return;
  const groups = new Set([...ssoGroups, ...await directoryGroups(userId)]);
  const mappings: SsoMapping[] = await orm
    .select(MAPPING)
    .from(mp)
    .where(workspaceId ? eq(mp.workspace_id, workspaceId) : undefined);
  const workspaces = new Set(mappings.map((m) => m.workspace_id));
  for (const s of await orm.selectDistinct({ workspace_id: ss.workspace_id }).from(ss).where(eq(ss.user_id, userId)))
    if (!workspaceId || s.workspace_id === workspaceId) workspaces.add(s.workspace_id);
  // In a fixed order: each workspace's membership lock (applyWorkspace) is
  // taken the same way by parallel sign-ins.
  for (const ws of [...workspaces].sort())
    await applyWorkspace(
      userId,
      ws,
      mappings.filter((m) => m.workspace_id === ws && groups.has(m.sso_group)),
    );
}

// At SSO sign-in: its own transaction.
export async function syncSsoMemberships(userId: string, ssoGroups: string[]) {
  await transaction(async () => await applySsoGroups(userId, ssoGroups));
}

// A list of group names stored as JSON (sessions, LDAP accounts).
function sessionGroups(json: string) {
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((g): g is string => groupName.safeParse(g).success) : [];
  } catch {
    return [];
  }
}
// The SSO groups of a person's latest live SSO session (none without one).
export async function latestSsoGroups(userId: string) {
  const [s] = await orm
    .select({ groups_json: se.groups_json })
    .from(se)
    .where(and(eq(se.user_id, userId), eq(se.sso, 1), gt(se.expires, Date.now())))
    .orderBy(desc(se.created_at))
    .limit(1);
  return s ? sessionGroups(s.groups_json) : [];
}
// After the directory groups of one person changed (SCIM, LDAP sync): the
// mappings again, with the groups of their latest SSO session.
export async function reapplySsoUser(userId: string) {
  await applySsoGroups(userId, await latestSsoGroups(userId));
}

// After a mapping changed: applied right away to everyone signed in through
// SSO, with the groups of their latest session, and to everyone with
// directory groups. Others follow at sign-in.
export async function reapplySsoMappings(workspaceId: string) {
  const x = alias(se, "x");
  const latest = orm
    .select({ at: sql`max(${x.created_at})` })
    .from(x)
    .where(and(eq(x.user_id, se.user_id), eq(x.sso, 1), gt(x.expires, Date.now())));
  const sessions = await orm
    .select({ user_id: se.user_id, groups_json: se.groups_json })
    .from(se)
    .where(and(eq(se.sso, 1), gt(se.expires, Date.now()), eq(se.created_at, sql`(${latest})`)));
  const seen = new Set<string>();
  for (const s of sessions) {
    if (s.user_id === null || seen.has(s.user_id)) continue;
    seen.add(s.user_id);
    await applySsoGroups(s.user_id, sessionGroups(s.groups_json), workspaceId);
  }
  // Raw: SQLite takes no parenthesized UNION members (Drizzle's union()).
  for (const u of await all<{ user_id: string }>(
    "SELECT DISTINCT user_id FROM scim_group_members UNION SELECT user_id FROM ldap_accounts WHERE groups_json<>'[]' UNION SELECT user_id FROM directory_group_members",
  ))
    if (!seen.has(u.user_id)) {
      seen.add(u.user_id);
      await applySsoGroups(u.user_id, [], workspaceId);
    }
}

// Raw: whole rows (SELECT *) for the API.
export async function listSsoMappings(workspaceId?: string) {
  return workspaceId
    ? (await all<SsoMapping>("SELECT * FROM sso_mappings WHERE workspace_id=? ORDER BY sso_group,created_at", workspaceId))
    : (await all<SsoMapping>("SELECT * FROM sso_mappings ORDER BY workspace_id,sso_group,created_at"));
}

// Where memberships and group memberships of a workspace come from.
export async function ssoSources(workspaceId: string) {
  return await orm.select({ user_id: ss.user_id, target: ss.target, sso_group: ss.sso_group }).from(ss).where(eq(ss.workspace_id, workspaceId)).orderBy(asc(ss.sso_group));
}

const mappingInput = z
  .object({
    ssoGroup: z.string().trim().min(1).max(200),
    role: z.enum(["viewer", "editor", "owner"]).nullable().optional(),
    groupId: z.uuid().nullable().optional(),
  })
  .refine((m) => m.role || m.groupId, { message: "Rolle oder Gruppe erforderlich." });

// A mapping lets a whole group of the identity provider into a workspace,
// up to owner: a security event, which alerts the administrators
// (modules/auth/security-detect.ts, rule instance_policy_change).
const mappingEvent = (actorId: string, change: string, m: { sso_group: string; role: string | null; group_id: string | null }, workspaceId: string) =>
  securityEvent("admin.sso_mapping_changed", {
    actorId,
    detail: `${change} "${m.sso_group}" → ${[m.role && `role ${m.role}`, m.group_id && `group ${m.group_id}`].filter(Boolean).join(", ")} in workspace ${workspaceId}`,
  });

// Permission checks are the caller's (workspace owner or administrator).
export async function addSsoMapping(workspaceId: string, input: Parameters<typeof mappingInput.parse>[0], actorId: string) {
  const b = mappingInput.parse(input);
  if (!(await exists(orm.select({ one: sql`1` }).from(workspacesTable).where(eq(workspacesTable.id, workspaceId))))) throw new HttpError(404, "Arbeitsbereich nicht gefunden.");
  if (b.groupId && !(await groupIn(b.groupId, workspaceId)))
    throw new HttpError(400, "Gruppe fehlt.");
  await lockFor(`sso-mappings:${workspaceId}`);
  if (Number((await orm.select({ n: sql<number>`count(*)` }).from(mp).where(eq(mp.workspace_id, workspaceId)))[0]?.n) >= MAX_MAPPINGS)
    throw new HttpError(409, "Höchstens 100 SSO-Zuordnungen pro Arbeitsbereich.");
  if (
    await exists(
      orm
        .select({ one: sql`1` })
        .from(mp)
        .where(
          and(
            eq(mp.workspace_id, workspaceId),
            eq(mp.sso_group, b.ssoGroup),
            sql`coalesce(${mp.role}, '') = ${b.role || ""}`,
            sql`coalesce(${mp.group_id}, '') = ${b.groupId || ""}`,
          ),
        ),
    )
  )
    throw new HttpError(409, "Diese SSO-Zuordnung gibt es schon.");
  const mappingId = id();
  await orm.insert(mp).values({ id: mappingId, workspace_id: workspaceId, sso_group: b.ssoGroup, role: b.role || null, group_id: b.groupId || null, created_at: Date.now() });
  await reapplySsoMappings(workspaceId);
  mappingEvent(actorId, "added", { sso_group: b.ssoGroup, role: b.role || null, group_id: b.groupId || null }, workspaceId);
  return { id: mappingId };
}

const mappingKey = z.string().max(100);
export async function deleteSsoMapping(workspaceId: string, mappingId: Parameters<typeof mappingKey.parse>[0], actorId: string) {
  const key = mappingKey.parse(mappingId);
  const which = and(eq(mp.id, key), eq(mp.workspace_id, workspaceId));
  const [gone] = await orm.select(MAPPING).from(mp).where(which).limit(1);
  await orm.delete(mp).where(which);
  await reapplySsoMappings(workspaceId);
  if (gone) mappingEvent(actorId, "removed", gone, workspaceId);
}
