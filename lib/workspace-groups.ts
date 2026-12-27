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
//   `{ groups: [...] }`, lib/field-access.ts).
// Renaming therefore keeps everything working. Only the limits file
// (lib/limits-file.ts) names a workspace group by its workspace's and its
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
// Directory groups (SCIM, LDAP, SSO – "dir:<name>", lib/group-keys.ts) are
// no workspace groups: SCIM groups belong to their SCIM client (the billing
// service's plan groups, "Flowplan Plus"), which would create them again;
// LDAP and SSO groups to the directory. The commands refuse them with a
// message saying where they are managed.
import { z } from "zod";
import { all, audit, lockMembership, one, run } from "./db";
import { HttpError } from "./auth";
import { pageRole, requireMember, spaceRole } from "./permissions";
import { directoryName, isDirectoryKey } from "./group-keys";
import type { Identity, Page, Role, Space } from "./types";

type GroupRow = { id: string; workspace_id: string; name: string };

export const MAX_GROUP_NAME = 200;

// A group name: trimmed, 1–200 characters, no control characters.
export function groupName(raw: unknown) {
  if (typeof raw !== "string" || !raw.trim()) throw new HttpError(400, "Gruppenname fehlt.");
  const name = raw.trim();
  if (name.length > MAX_GROUP_NAME) throw new HttpError(400, "Der Gruppenname darf höchstens 200 Zeichen haben.");
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) throw new HttpError(400, "Der Gruppenname enthält Steuerzeichen.");
  return name;
}

// The SCIM group of that id or directory key, if there is one.
async function scimGroup(raw: string) {
  if (isDirectoryKey(raw)) return await one<{ display_name: string }>("SELECT display_name FROM scim_groups WHERE lower(display_name)=lower(?)", directoryName(raw));
  return await one<{ display_name: string }>("SELECT display_name FROM scim_groups WHERE id=?", raw);
}

// The workspace group a command names, its workspace locked; owners only.
async function ownedGroup(user: Identity, raw: unknown): Promise<GroupRow> {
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
  const g = await one<GroupRow>("SELECT id,workspace_id,name FROM groups WHERE id=?", gid);
  if (!g?.workspace_id) throw new HttpError(404, "Gruppe nicht gefunden.");
  await lockMembership(g.workspace_id);
  await requireMember(user, g.workspace_id, "owner");
  return g;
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
  const count = async (sql: string, ...args: string[]) => Number((await one<{ n: number }>(sql, ...args))?.n || 0);
  return {
    group: { id: g.id, name: g.name, members: await count("SELECT COUNT(*) n FROM group_members WHERE group_id=?", g.id) },
    spaces,
    pages,
    records: await count("SELECT COUNT(*) n FROM row_grants WHERE group_id=?", g.id),
    fields: await count("SELECT COUNT(*) n FROM databases d JOIN pages p ON p.id=d.page_id WHERE p.workspace_id=? AND d.fields LIKE ?", g.workspace_id, `%${JSON.stringify(g.id)}%`),
    sso: (
      await all<{ id: string; sso_group: string; role: Role | null; scim: number }>(
        "SELECT m.id,m.sso_group,m.role,EXISTS(SELECT 1 FROM scim_groups s WHERE lower(s.display_name)=lower(m.sso_group)) scim FROM sso_mappings m WHERE m.group_id=? ORDER BY m.sso_group",
        g.id,
      )
    ).map((m) => ({ id: m.id, ssoGroup: m.sso_group, role: m.role, scim: !!Number(m.scim) })),
    aiQuota: !!(await one("SELECT 1 FROM ai_quota_rules WHERE scope='group' AND target=?", g.id)),
    aiModel: !!(await one("SELECT 1 FROM ai_model_rules WHERE scope='group' AND target=?", g.id)),
    limits: !!(await one("SELECT 1 FROM group_limits WHERE target=?", g.id)),
  };
}

// group.usage: where a group is used, before deleting it. Changes nothing.
export async function groupUsage(user: Identity, b: Record<string, unknown>) {
  return await usageOf(user, await ownedGroup(user, b.groupId));
}

// group.rename: a new name; unique in the workspace (without case), so the
// pickers and the limits file can tell the groups apart.
export async function renameGroup(user: Identity, b: Record<string, unknown>) {
  const g = await ownedGroup(user, b.groupId);
  const name = groupName(b.name);
  if (name === g.name) return { ok: true as const, limitsFile: false };
  if (await one("SELECT 1 FROM groups WHERE workspace_id=? AND lower(name)=lower(?) AND id<>?", g.workspace_id, name, g.id))
    throw new HttpError(409, "Eine Gruppe mit diesem Namen gibt es in diesem Arbeitsbereich schon.");
  await run("UPDATE groups SET name=? WHERE id=?", name, g.id);
  await audit(user.id, "group.rename", g.id, JSON.stringify({ workspaceId: g.workspace_id, from: g.name, to: name }));
  const limitsFile =
    !!(await one("SELECT 1 FROM group_limits WHERE target=?", g.id)) ||
    !!(await one("SELECT 1 FROM ai_quota_rules WHERE scope='group' AND target=?", g.id)) ||
    !!(await one("SELECT 1 FROM ai_model_rules WHERE scope='group' AND target=?", g.id));
  return { ok: true as const, limitsFile };
}

// group.delete: the group and everything it granted; answers what went.
export async function deleteGroup(user: Identity, b: Record<string, unknown>) {
  const g = await ownedGroup(user, b.groupId);
  // The caller confirms the name they saw, so a renamed group is not
  // deleted by an old dialog.
  if (b.confirmName !== undefined && z.string().max(500).parse(b.confirmName) !== g.name)
    throw new HttpError(409, "Die Gruppe wurde inzwischen umbenannt. Bitte neu laden.");
  const usage = await usageOf(user, g);
  await run("DELETE FROM grants WHERE group_id=?", g.id);
  await run("DELETE FROM row_grants WHERE group_id=?", g.id);
  await run("DELETE FROM sso_sources WHERE workspace_id=? AND target=?", g.workspace_id, g.id);
  await run("DELETE FROM sso_mappings WHERE group_id=?", g.id);
  await run("DELETE FROM ai_quota_rules WHERE scope='group' AND target=?", g.id);
  await run("DELETE FROM ai_model_rules WHERE scope='group' AND target=?", g.id);
  await run("DELETE FROM group_limits WHERE target=?", g.id);
  await run("DELETE FROM group_members WHERE group_id=?", g.id);
  await run("DELETE FROM groups WHERE id=?", g.id);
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
export async function spaceAccess(user: Identity, b: Record<string, unknown>): Promise<SpaceAccessInfo> {
  const s = await one<Space>("SELECT * FROM spaces WHERE id=?", z.uuid().parse(b.spaceId));
  if (!s) throw new HttpError(404, "Bereich nicht gefunden.");
  // A sub-space's own access (#818): also who manages it (as grant.set).
  // Loaded when needed (lib/workspace-lifecycle.ts reaches this module).
  if (s.parent_id && (await (await import("./workspace-lifecycle")).canManageSpace(user, s))) await requireMember(user, s.workspace_id, "editor");
  else await requireMember(user, s.workspace_id, "owner");
  const grants = await all<{ user_id: string; group_id: string; role: "viewer" | "editor" }>(
    "SELECT COALESCE(user_id,'') user_id,COALESCE(group_id,'') group_id,role FROM grants WHERE resource_id=? AND resource_kind='space' AND workspace_id=?",
    s.id,
    s.workspace_id,
  );
  const groups = await all<{ id: string; name: string; members: number }>(
    "SELECT g.id,g.name,(SELECT COUNT(*) FROM group_members m WHERE m.group_id=g.id) members FROM groups g WHERE g.workspace_id=? ORDER BY lower(g.name)",
    s.workspace_id,
  );
  const members = await all<{ id: string; name: string; email: string }>(
    "SELECT u.id,u.name,u.email FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? ORDER BY lower(u.name)",
    s.workspace_id,
  );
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
