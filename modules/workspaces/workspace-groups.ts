// Workspace groups: rename, delete and where a group is used (#816,
// Settings → Gruppen & Rechte), and who has access to a space (the space
// dialog "Bereich verwalten" → "Wer hat Zugriff"). Owners of the group's
// workspace only – the same as group.create and grant.set.
//
// Where a workspace group is referenced – always by its id, never by its
// name:
// - grants (space and page/database shares) and row_grants (records),
// - SSO group mappings (sso_mappings.group_id) and what they granted
//   (sso_sources.target),
// - the instance's AI rules (ai_quota_rules / ai_model_rules with scope
//   "group") and the limits per group (group_limits),
// - the property rules of databases (databases.fields, `access.read/write`
//   `{ groups: [...] }`, modules/record-access/field-access.ts).
// Renaming therefore keeps everything working. Only the limits file
// (modules/admin-console/limits-file.ts) names a workspace group by its workspace's and its
// own name: an exported file has to use the new name afterwards (the import
// says "not_found" for the old one, it never applies it to another group) –
// the rename answers `limitsFile: true` so the page can say so.
//
// Deleting removes the group, its memberships and every row above that
// names it, in the command's transaction: what the group granted goes,
// people keep what they have otherwise (their own grants, other groups,
// the space's visibility). The property rules of databases are left as
// they are: a rule naming a group nobody is in lets nobody through but the
// database's owners – the same as the rule without the group – and the
// database's owner can change it any time.
//
// Directory groups (SCIM, LDAP, SSO – "dir:<name>", modules/instance/group-keys.ts) are
// no workspace groups: SCIM groups belong to their SCIM client (the billing
// service's plan groups, "Flowplan Plus"), which would create them again;
// LDAP and SSO groups to the directory. The commands refuse them with a
// message saying where they are managed.
import { z } from "zod";
import { and, asc, count as countRows, eq, like, ne, sql, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { all, audit, lockMembership, one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { aiModelRulesTable } from "@/modules/platform/db-schema/ai-model-rules";
import { aiQuotaRulesTable } from "@/modules/platform/db-schema/ai-quota-rules";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { grantsTable } from "@/modules/platform/db-schema/grants";
import { groupLimitsTable } from "@/modules/platform/db-schema/group-limits";
import { groupMembersTable } from "@/modules/platform/db-schema/group-members";
import { groupsTable } from "@/modules/platform/db-schema/groups";
import { membersTable } from "@/modules/platform/db-schema/members";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowGrantsTable } from "@/modules/platform/db-schema/row-grants";
import { scimGroupsTable } from "@/modules/platform/db-schema/scim-groups";
import { ssoMappingsTable } from "@/modules/platform/db-schema/sso-mappings";
import { ssoSourcesTable } from "@/modules/platform/db-schema/sso-sources";
import { usersTable } from "@/modules/platform/db-schema/users";
import { HttpError } from "@/modules/platform/http-error";
import { pageRole, requireMember, spaceRole } from "./permissions";
import { directoryName, isDirectoryKey } from "@/modules/instance/group-keys";
import type { Identity, Page, Role, Space } from "@/modules/shared/types";

type GroupRow = { id: string; workspace_id: string; name: string };

// Whether a row matching `where` exists.
const exists = async (table: PgTable, where: SQL | undefined) => (await orm.select({ one: sql`1` }).from(table).where(where).limit(1)).length > 0;
// The instance's rules and limits naming a group.
const aiQuotaOf = (gid: string) => exists(aiQuotaRulesTable, and(eq(aiQuotaRulesTable.scope, "group"), eq(aiQuotaRulesTable.target, gid)));
const aiModelOf = (gid: string) => exists(aiModelRulesTable, and(eq(aiModelRulesTable.scope, "group"), eq(aiModelRulesTable.target, gid)));
const limitsOf = (gid: string) => exists(groupLimitsTable, eq(groupLimitsTable.target, gid));

export const MAX_GROUP_NAME = 200;

// A group name: trimmed, 1–200 characters, no control characters.
const groupNameInput = z.string();
export function groupName(raw: string | undefined) {
  const name = groupNameInput.safeParse(raw).data?.trim();
  if (!name) throw new HttpError(400, "Gruppenname fehlt.");
  if (name.length > MAX_GROUP_NAME) throw new HttpError(400, "Der Gruppenname darf höchstens 200 Zeichen haben.");
  if (new RegExp(String.raw`[\u0000-\u001f\u007f]`).test(name)) throw new HttpError(400, "Der Gruppenname enthält Steuerzeichen.");
  return name;
}

// The SCIM group of that id or directory key, if there is one.
async function scimGroup(raw: string) {
  const g = scimGroupsTable;
  const where = isDirectoryKey(raw) ? sql`lower(${g.display_name}) = lower(${directoryName(raw)})` : eq(g.id, raw);
  return (await orm.select({ display_name: g.display_name }).from(g).where(where).limit(1))[0];
}

// The workspace group a command names, its workspace locked; owners only.
async function ownedGroup(user: Identity, raw: string | undefined): Promise<GroupRow> {
  const key = z.string().min(1).max(300).parse(raw);
  const scim = await scimGroup(key);
  // Directory groups belong to no workspace: only who owns one hears of them.
  if ((scim || isDirectoryKey(key)) && !user.isAdmin && !(await one("SELECT 1 FROM members WHERE user_id=? AND role='owner'", user.id)))
    throw new HttpError(404, "Gruppe nicht gefunden.");
  if (scim)
    throw new HttpError(409, `Die Gruppe „${scim.display_name}“ wird von SCIM verwaltet (zum Beispiel vom Abrechnungsdienst). Ändere oder lösche sie dort – sonst erstellt SCIM sie gleich wieder.`);
  if (isDirectoryKey(key))
    throw new HttpError(409, `Die Gruppe „${directoryName(key)}“ kommt aus dem Verzeichnis (LDAP oder SSO). Ändere sie dort.`);
  const gid = z.uuid().parse(key);
  const [g] = await orm.select({ id: groupsTable.id, workspace_id: groupsTable.workspace_id, name: groupsTable.name }).from(groupsTable).where(eq(groupsTable.id, gid)).limit(1);
  if (!g?.workspace_id) throw new HttpError(404, "Gruppe nicht gefunden.");
  await lockMembership(g.workspace_id);
  await requireMember(user, g.workspace_id, "owner");
  return { id: g.id, name: g.name, workspace_id: g.workspace_id };
}

export type GroupUsage = {
  group: { id: string; name: string; members: number };
  // Spaces and pages the group has a grant on; `name`/`title` null for one
  // the caller cannot see (#473: managing a workspace never shows other
  // members' private content).
  spaces: { id: string; name: string | null; role: "viewer" | "editor" }[];
  pages: { id: string; title: string | null; kind: string; role: "viewer" | "editor" }[];
  records: number;
  fields: number;
  sso: { id: string; ssoGroup: string; role: Role | null; scim: boolean }[];
  aiQuota: boolean;
  aiModel: boolean;
  limits: boolean;
};

async function usageOf(user: Identity, g: GroupRow): Promise<GroupUsage> {
  const spaces: GroupUsage["spaces"] = [];
  for (const r of await all<Space & { role: "viewer" | "editor" }>(
    "SELECT s.*,g.role FROM grants g JOIN spaces s ON s.id=g.resource_id WHERE g.group_id=? AND g.resource_kind='space' AND g.workspace_id=? ORDER BY s.name",
    g.id,
    g.workspace_id,
  ))
    spaces.push({ id: r.id, name: (await spaceRole(user, { ...r, deleted_at: null })) ? r.name : null, role: r.role });
  const pages: GroupUsage["pages"] = [];
  for (const r of await all<Page & { role: "viewer" | "editor" }>(
    "SELECT p.*,g.role FROM grants g JOIN pages p ON p.id=g.resource_id WHERE g.group_id=? AND g.resource_kind='page' AND g.workspace_id=? ORDER BY p.title",
    g.id,
    g.workspace_id,
  ))
    pages.push({ id: r.id, title: (await pageRole(user, r)) ? r.title : null, kind: r.kind, role: r.role });
  const count = async (query: PromiseLike<{ n: number }[]>) => Number((await query)[0]?.n || 0);
  const m = ssoMappingsTable;
  return {
    group: { id: g.id, name: g.name, members: await count(orm.select({ n: countRows() }).from(groupMembersTable).where(eq(groupMembersTable.group_id, g.id))) },
    spaces,
    pages,
    records: await count(orm.select({ n: countRows() }).from(rowGrantsTable).where(eq(rowGrantsTable.group_id, g.id))),
    fields: await count(
      orm
        .select({ n: countRows() })
        .from(databasesTable)
        .innerJoin(pagesTable, eq(pagesTable.id, databasesTable.page_id))
        .where(and(eq(pagesTable.workspace_id, g.workspace_id), like(databasesTable.fields, `%${JSON.stringify(g.id)}%`))),
    ),
    sso: (
      await orm
        .select({
          id: m.id,
          sso_group: m.sso_group,
          role: sql<Role | null>`${m.role}`,
          // Qualified: a bare column of a one-table select renders unqualified.
          scim: sql<number>`exists(select 1 from ${scimGroupsTable} where lower(${scimGroupsTable.display_name}) = lower(${m}.${sql.identifier("sso_group")}))`,
        })
        .from(m)
        .where(eq(m.group_id, g.id))
        .orderBy(asc(m.sso_group))
    ).map((r) => ({ id: r.id, ssoGroup: r.sso_group, role: r.role, scim: !!Number(r.scim) })),
    aiQuota: await aiQuotaOf(g.id),
    aiModel: await aiModelOf(g.id),
    limits: await limitsOf(g.id),
  };
}

// group.usage: where a group is used, before deleting it. Changes nothing.
export async function groupUsage(user: Identity, b: { groupId?: string }) {
  return await usageOf(user, await ownedGroup(user, b.groupId));
}

// group.rename: a new name; unique in the workspace (without case), so the
// pickers and the limits file can tell the groups apart.
export async function renameGroup(user: Identity, b: { groupId?: string; name?: string }) {
  const g = await ownedGroup(user, b.groupId);
  const name = groupName(b.name);
  if (name === g.name) return { ok: true as const, limitsFile: false };
  if (await exists(groupsTable, and(eq(groupsTable.workspace_id, g.workspace_id), sql`lower(${groupsTable.name}) = lower(${name})`, ne(groupsTable.id, g.id))))
    throw new HttpError(409, "Eine Gruppe mit diesem Namen gibt es in diesem Arbeitsbereich schon.");
  await orm.update(groupsTable).set({ name }).where(eq(groupsTable.id, g.id));
  await audit(user.id, "group.rename", g.id, JSON.stringify({ workspaceId: g.workspace_id, from: g.name, to: name }));
  const limitsFile = (await limitsOf(g.id)) || (await aiQuotaOf(g.id)) || (await aiModelOf(g.id));
  return { ok: true as const, limitsFile };
}

// group.delete: the group and everything it granted; answers what went.
export async function deleteGroup(user: Identity, b: { groupId?: string; confirmName?: string }) {
  const g = await ownedGroup(user, b.groupId);
  // The caller confirms the name they saw, so a renamed group is not
  // deleted by an old dialog.
  if (b.confirmName !== undefined && z.string().max(500).parse(b.confirmName) !== g.name)
    throw new HttpError(409, "Die Gruppe wurde inzwischen umbenannt. Bitte neu laden.");
  const usage = await usageOf(user, g);
  await orm.delete(grantsTable).where(eq(grantsTable.group_id, g.id));
  await orm.delete(rowGrantsTable).where(eq(rowGrantsTable.group_id, g.id));
  await orm.delete(ssoSourcesTable).where(and(eq(ssoSourcesTable.workspace_id, g.workspace_id), eq(ssoSourcesTable.target, g.id)));
  await orm.delete(ssoMappingsTable).where(eq(ssoMappingsTable.group_id, g.id));
  await orm.delete(aiQuotaRulesTable).where(and(eq(aiQuotaRulesTable.scope, "group"), eq(aiQuotaRulesTable.target, g.id)));
  await orm.delete(aiModelRulesTable).where(and(eq(aiModelRulesTable.scope, "group"), eq(aiModelRulesTable.target, g.id)));
  await orm.delete(groupLimitsTable).where(eq(groupLimitsTable.target, g.id));
  await orm.delete(groupMembersTable).where(eq(groupMembersTable.group_id, g.id));
  await orm.delete(groupsTable).where(eq(groupsTable.id, g.id));
  const removed = {
    members: usage.group.members,
    spaces: usage.spaces.length,
    pages: usage.pages.length,
    records: usage.records,
    sso: usage.sso.length,
    aiRules: Number(usage.aiQuota) + Number(usage.aiModel),
    limits: Number(usage.limits),
  };
  await audit(user.id, "group.delete", g.id, JSON.stringify({ workspaceId: g.workspace_id, name: g.name, removed }));
  return { ok: true as const, removed };
}

export type SpaceAccessInfo = {
  spaceId: string;
  visibility: "team" | "private";
  // Whether the caller may give rights (only someone who can see the space,
  // #473); removing stays open to every owner.
  canGrant: boolean;
  owner: { id: string; name: string } | null;
  groups: { id: string; name: string; members: number; role: "viewer" | "editor" | null }[];
  people: { id: string; name: string; email: string; role: "viewer" | "editor" }[];
  // Members who could be given rights of their own.
  members: { id: string; name: string; email: string }[];
};

// space.access: who has access to a space – the groups and people with a
// grant, the owner and the visibility. Workspace owners (as grant.set).
export async function spaceAccess(user: Identity, b: { spaceId?: string }): Promise<SpaceAccessInfo> {
  const s = await one<Space>("SELECT * FROM spaces WHERE id=?", z.uuid().parse(b.spaceId));
  if (!s) throw new HttpError(404, "Bereich nicht gefunden.");
  // A sub-space's own access (#818): also who manages it (as grant.set).
  // Loaded when needed (modules/workspaces/space-manage.ts).
  if (s.parent_id && (await (await import("./space-manage")).canManageSpace(user, s))) await requireMember(user, s.workspace_id, "editor");
  else await requireMember(user, s.workspace_id, "owner");
  const gr = grantsTable;
  const grants = await orm
    .select({ user_id: sql<string>`coalesce(${gr.user_id}, '')`, group_id: sql<string>`coalesce(${gr.group_id}, '')`, role: sql<"viewer" | "editor">`${gr.role}` })
    .from(gr)
    .where(and(eq(gr.resource_id, s.id), eq(gr.resource_kind, "space"), eq(gr.workspace_id, s.workspace_id)));
  const groups = await orm
    .select({
      id: groupsTable.id,
      name: groupsTable.name,
      // Qualified: a bare column of a one-table select renders unqualified.
      members: sql<number>`(select count(*) from ${groupMembersTable} where ${groupMembersTable.group_id} = ${groupsTable}.${sql.identifier("id")})`,
    })
    .from(groupsTable)
    .where(eq(groupsTable.workspace_id, s.workspace_id))
    .orderBy(sql`lower(${groupsTable.name})`);
  const members = await orm
    .select({ id: usersTable.id, name: usersTable.name, email: usersTable.email })
    .from(membersTable)
    .innerJoin(usersTable, eq(usersTable.id, membersTable.user_id))
    .where(eq(membersTable.workspace_id, s.workspace_id))
    .orderBy(sql`lower(${usersTable.name})`);
  const owner = members.find((m) => m.id === s.owner_id);
  const people = grants
    .filter((g) => g.user_id && !g.group_id)
    .flatMap((g) => {
      const m = members.find((x) => x.id === g.user_id);
      return m ? [{ ...m, role: g.role }] : [];
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    spaceId: s.id,
    visibility: s.visibility === "private" ? "private" : "team",
    canGrant: !!(await spaceRole(user, s)),
    owner: owner ? { id: owner.id, name: owner.name } : null,
    groups: groups.map((g) => ({ ...g, members: Number(g.members), role: grants.find((x) => x.group_id === g.id && !x.user_id)?.role ?? null })),
    people,
    members: members.filter((m) => m.id !== s.owner_id && !people.some((p) => p.id === m.id)),
  };
}
