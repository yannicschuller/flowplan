// The groups of a person as the limits see them (modules/instance/group-keys.ts): their
// workspace groups in every workspace, and the directory groups by name –
// SCIM groups they are a member of, the groups of their LDAP account and of
// their latest live SSO session (the same names the SSO group mappings
// match, modules/auth/sso-mappings.ts) and the memberships of LDAP/SSO groups an
// administrator made by hand (directory_group_members, kept apart because
// LDAP syncs and SSO sign-ins replace their own lists – modules/auth/directory-groups.ts).
// Hand-made members of SCIM groups are rows of scim_group_members. Nothing
// here is memoized: a change applies to the next request. Used by the AI
// quotas and models (modules/ai/quota.ts, modules/ai/model-policy.ts) and the
// limits per group (modules/admin/user-limits.ts). Plain queries only: no imports that lead back to
// the AI or the workspaces.
import { z } from "zod";
import { and, asc, desc, eq, gt, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { orm } from "@/modules/platform/orm";
import { groupMembersTable } from "@/modules/platform/db-schema/group-members";
import { groupsTable } from "@/modules/platform/db-schema/groups";
import { ldapAccountsTable } from "@/modules/platform/db-schema/ldap-accounts";
import { scimGroupsTable } from "@/modules/platform/db-schema/scim-groups";
import { sessionsTable } from "@/modules/platform/db-schema/sessions";
import { ssoMappingsTable } from "@/modules/platform/db-schema/sso-mappings";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { directoryGroupMembersTable } from "./db-schema/directory-group-members";
import { scimGroupMembersTable } from "./db-schema/scim-group-members";
import { directoryKey, isDirectoryKey, directoryName, MAX_DIRECTORY_NAME, type GroupChoice } from "@/modules/instance/group-keys";

const storedGroupName = z.string().min(1).max(MAX_DIRECTORY_NAME);
const names = (json: string | null | undefined) => {
  try {
    const parsed = JSON.parse(json || "[]");
    return Array.isArray(parsed) ? parsed.filter((g): g is string => storedGroupName.safeParse(g).success) : [];
  } catch {
    return [];
  }
};

const gm = groupMembersTable,
  sg = scimGroupsTable,
  sm = scimGroupMembersTable,
  dm = directoryGroupMembersTable,
  la = ldapAccountsTable,
  se = sessionsTable;

export async function personGroupKeys(userId: string): Promise<string[]> {
  const keys = new Set((await orm.select({ group_id: gm.group_id }).from(gm).where(eq(gm.user_id, userId))).map((g) => g.group_id));
  for (const g of await orm.select({ name: sg.display_name }).from(sm).innerJoin(sg, eq(sg.id, sm.group_id)).where(eq(sm.user_id, userId))) keys.add(directoryKey(g.name));
  const [ldap] = await orm.select({ groups_json: la.groups_json }).from(la).where(eq(la.user_id, userId)).limit(1);
  for (const name of names(ldap?.groups_json)) keys.add(directoryKey(name));
  for (const g of await orm.select({ name: dm.name }).from(dm).where(eq(dm.user_id, userId))) keys.add(directoryKey(g.name));
  const [sso] = await orm
    .select({ groups_json: se.groups_json })
    .from(se)
    .where(and(eq(se.user_id, userId), eq(se.sso, 1), gt(se.expires, Date.now())))
    .orderBy(desc(se.created_at))
    .limit(1);
  for (const name of names(sso?.groups_json)) keys.add(directoryKey(name));
  return [...keys];
}

// Everyone's groups at once (the administration's overviews).
export async function allGroupKeys(): Promise<Map<string, string[]>> {
  const out = new Map<string, Set<string>>();
  const add = (userId: string, key: string) => {
    const set = out.get(userId);
    if (set) set.add(key);
    else out.set(userId, new Set([key]));
  };
  for (const m of await orm.select({ user_id: gm.user_id, group_id: gm.group_id }).from(gm)) add(m.user_id, m.group_id);
  for (const m of await orm.select({ user_id: sm.user_id, name: sg.display_name }).from(sm).innerJoin(sg, eq(sg.id, sm.group_id))) add(m.user_id, directoryKey(m.name));
  for (const l of await orm.select({ user_id: la.user_id, groups_json: la.groups_json }).from(la).where(ne(la.groups_json, "[]")))
    for (const name of names(l.groups_json)) add(l.user_id, directoryKey(name));
  for (const m of await orm.select({ user_id: dm.user_id, name: dm.name }).from(dm)) add(m.user_id, directoryKey(m.name));
  for (const s of await latestSsoSessions(Date.now())) {
    if (s.user_id === null) continue;
    for (const name of names(s.groups_json)) add(s.user_id, directoryKey(name));
  }
  return new Map([...out].map(([userId, set]) => [userId, [...set]]));
}

// Each person's latest live SSO sessions (several at the same created_at).
async function latestSsoSessions(now: number) {
  const x = alias(sessionsTable, "x");
  const latest = orm
    .select({ at: sql`max(${x.created_at})` })
    .from(x)
    .where(and(eq(x.user_id, se.user_id), eq(x.sso, 1), gt(x.expires, now)));
  return await orm
    .select({ user_id: se.user_id, groups_json: se.groups_json })
    .from(se)
    .where(and(eq(se.sso, 1), gt(se.expires, now), eq(se.created_at, sql`(${latest})`)));
}

// A key the administration may set a limit for: an existing workspace
// group, or a directory group by name (it may not exist yet – the
// directory can push it later).
export async function validGroupKey(key: string) {
  if (isDirectoryKey(key)) {
    const name = directoryName(key);
    return name.trim().length > 0 && name.length <= MAX_DIRECTORY_NAME && name === name.trim();
  }
  return !!(await orm.select({ one: sql`1` }).from(groupsTable).where(eq(groupsTable.id, key)).limit(1)).length;
}

// The groups to choose from: every workspace group, and the directory groups
// known so far (SCIM groups, LDAP groups of accounts, hand-made
// memberships, the names the SSO group mappings use) plus `extra` keys
// (targets of existing limits).
export async function groupChoices(extra: string[] = []): Promise<GroupChoice[]> {
  const g = groupsTable,
    w = workspacesTable;
  const workspace = await orm
    .select({ id: g.id, name: g.name, workspace: w.name, members: sql<number>`(${orm.select({ n: sql`count(*)` }).from(gm).where(eq(gm.group_id, g.id))})` })
    .from(g)
    .leftJoin(w, eq(w.id, g.workspace_id))
    .orderBy(asc(w.name), asc(g.name))
    .limit(2000);
  const directory = new Map<string, number>();
  for (const s of await orm
    .select({ name: sg.display_name, members: sql<number>`(${orm.select({ n: sql`count(*)` }).from(sm).where(eq(sm.group_id, sg.id))})` })
    .from(sg)
    .limit(2000))
    directory.set(s.name, Number(s.members));
  for (const l of await orm.select({ groups_json: la.groups_json }).from(la).where(ne(la.groups_json, "[]")).limit(5000))
    for (const name of names(l.groups_json)) directory.set(name, (directory.get(name) ?? 0) + 1);
  for (const m of await orm.select({ name: dm.name, members: sql<number>`count(*)` }).from(dm).groupBy(dm.name).limit(2000))
    directory.set(m.name, (directory.get(m.name) ?? 0) + Number(m.members));
  for (const m of await orm.selectDistinct({ sso_group: ssoMappingsTable.sso_group }).from(ssoMappingsTable).limit(2000)) if (!directory.has(m.sso_group)) directory.set(m.sso_group, 0);
  for (const key of extra) if (isDirectoryKey(key) && !directory.has(directoryName(key))) directory.set(directoryName(key), 0);
  return [
    ...workspace.map((g) => ({ id: g.id, name: g.name, workspace: g.workspace, directory: false, members: Number(g.members) })),
    ...[...directory]
      .filter(([name]) => name.length > 0 && name.length <= MAX_DIRECTORY_NAME)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, members]) => ({ id: directoryKey(name), name, workspace: null, directory: true, members })),
  ];
}
