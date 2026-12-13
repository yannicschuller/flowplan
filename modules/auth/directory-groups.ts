// Directory groups by hand (#451, Administration → Benutzer → a person, and
// "Mitglieder" of a directory group under Grenzen pro Gruppe / KI →
// Kontingente): administrators add people to directory groups ("dir:<name>",
// modules/instance/group-keys.ts) and remove them without the SCIM API, LDAP or the
// identity provider. Administrators only (the commands call requireAdmin;
// API tokens never administer, modules/api/api.ts), every change audited.
//
// Where a hand-made membership is stored – the rule:
// - A SCIM group of that name exists (the name compared without case, as
//   SCIM's displayName is unique): a row of scim_group_members with
//   added_by/added_at (schema 123). It is an ordinary member: SCIM clients
//   such as flowplan-billing see it in GET /Groups when the person is a SCIM
//   user (an account the client never provisioned has no SCIM resource to
//   list), and billing's reconciliation only reports a member without a
//   grant, it never removes one. A client's PUT/PATCH can remove the members
//   it sees, as for any member; the ones it cannot see stay (modules/auth/scim.ts
//   setMembers), and so does a hand-made membership when the client
//   deletes the SCIM user. The group's version (its ETag) moves.
// - Else, the name is a group of LDAP accounts or of SSO sign-ins: a row of
//   directory_group_members. LDAP syncs and SSO sign-ins replace their own
//   lists every time, so the hand-made membership is kept apart and merged
//   in by modules/auth/person-groups.ts (and modules/auth/sso-mappings.ts directoryGroups) –
//   it survives every sync and sign-in.
// - Else (a new name): a SCIM group is created, so SCIM clients see the
//   same group, with the person as its hand-made member.
//
// Removing: only what was made here or by SCIM – the person's row of the
// SCIM group (hand-made or from the client; a client may add it again) and
// the hand-made row. A membership that comes from LDAP or the SSO sign-in
// cannot be removed by hand – the next sync or sign-in would bring it
// back – so it is shown read-only ("kommt aus LDAP/SSO – dort ändern") and
// the command refuses it.
//
// Afterwards the SSO group mappings are applied again for the person (as
// after a SCIM change). Limits, AI quotas and models read the groups per
// request (modules/auth/person-groups.ts, no memo), so they apply at once.
import { z } from "zod";
import { and, desc, eq, gt, isNull, ne, notLike, sql } from "drizzle-orm";
import { audit, id, lockFor, transaction } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { groupLimitsTable } from "@/modules/platform/db-schema/group-limits";
import { ldapAccountsTable } from "@/modules/platform/db-schema/ldap-accounts";
import { scimGroupsTable } from "@/modules/platform/db-schema/scim-groups";
import { sessionsTable } from "@/modules/platform/db-schema/sessions";
import { usersTable } from "@/modules/platform/db-schema/users";
import { directoryGroupMembersTable } from "./db-schema/directory-group-members";
import { scimGroupMembersTable } from "./db-schema/scim-group-members";
import { HttpError } from "@/modules/platform/http-error";
import { reapplySsoUser } from "./sso-mappings";
import { allGroupKeys, groupChoices } from "./person-groups";
import { directoryKey, directoryName, isDirectoryKey, MAX_DIRECTORY_NAME } from "@/modules/instance/group-keys";

export type DirectorySource = "scim" | "ldap" | "sso";
// One directory group of a person: where the membership comes from
// (sources), whether an administrator made it (byHand), whether it can be
// removed here (a SCIM or hand-made row) and whether it would remain
// through LDAP/SSO afterwards (fixed).
export type DirectoryMembership = {
  name: string;
  sources: DirectorySource[];
  byHand: boolean;
  removable: boolean;
  fixed: ("ldap" | "sso")[];
};
export type DirectoryMember = DirectoryMembership & { userId: string; userName: string; email: string };
export type DirectoryGroupInfo = { name: string; scim: boolean; members: DirectoryMember[] };

// The rules of a SCIM displayName (modules/auth/scim.ts groupInput): text without
// leading or trailing spaces, at most 200 characters; no control
// characters here (a name typed by hand).
const manualName = z.string().trim();
export function directoryGroupName(raw: Parameters<typeof manualName.safeParse>[0]): string {
  const name = manualName.safeParse(raw).data;
  if (!name) throw new HttpError(400, "Gruppenname fehlt.");
  if (name.length > MAX_DIRECTORY_NAME) throw new HttpError(400, "Der Gruppenname darf höchstens 200 Zeichen haben.");
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) throw new HttpError(400, "Der Gruppenname enthält Steuerzeichen.");
  return name;
}

const storedGroupName = z.string().min(1).max(MAX_DIRECTORY_NAME);
const groupList = (json: string | null | undefined) => {
  try {
    const parsed = JSON.parse(json || "[]");
    return Array.isArray(parsed) ? parsed.filter((g): g is string => storedGroupName.safeParse(g).success) : [];
  } catch {
    return [];
  }
};
const sg = scimGroupsTable,
  sm = scimGroupMembersTable,
  dm = directoryGroupMembersTable,
  la = ldapAccountsTable,
  se = sessionsTable;
const exists = async (query: { limit(n: number): Promise<unknown[]> }) => (await query.limit(1)).length > 0;
const ldapGroups = async (userId: string) =>
  groupList((await orm.select({ groups_json: la.groups_json }).from(la).where(eq(la.user_id, userId)).limit(1))[0]?.groups_json);
// As modules/auth/person-groups.ts: the groups of the latest live SSO session.
const ssoGroups = async (userId: string) =>
  groupList(
    (
      await orm
        .select({ groups_json: se.groups_json })
        .from(se)
        .where(and(eq(se.user_id, userId), eq(se.sso, 1), gt(se.expires, Date.now())))
        .orderBy(desc(se.created_at))
        .limit(1)
    )[0]?.groups_json,
  );

// The directory groups of one person, by name (A–Z).
export async function personDirectoryGroups(userId: string): Promise<DirectoryMembership[]> {
  const out = new Map<string, DirectoryMembership>();
  const entry = (name: string) => {
    let m = out.get(name);
    if (!m) out.set(name, (m = { name, sources: [], byHand: false, removable: false, fixed: [] }));
    return m;
  };
  for (const g of await orm.select({ name: sg.display_name, added_by: sm.added_by }).from(sm).innerJoin(sg, eq(sg.id, sm.group_id)).where(eq(sm.user_id, userId))) {
    const m = entry(g.name);
    if (!m.sources.includes("scim")) m.sources.push("scim");
    if (g.added_by !== null && g.added_by !== undefined) m.byHand = true;
    m.removable = true;
  }
  for (const g of await orm.select({ name: dm.name }).from(dm).where(eq(dm.user_id, userId))) {
    const m = entry(g.name);
    m.byHand = true;
    m.removable = true;
  }
  for (const name of await ldapGroups(userId)) {
    const m = entry(name);
    if (!m.sources.includes("ldap")) m.sources.push("ldap");
    if (!m.fixed.includes("ldap")) m.fixed.push("ldap");
  }
  for (const name of await ssoGroups(userId)) {
    const m = entry(name);
    if (!m.sources.includes("sso")) m.sources.push("sso");
    if (!m.fixed.includes("sso")) m.fixed.push("sso");
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// Every directory group name known (SCIM, LDAP, live SSO sessions, hand-made
// memberships, the names of the SSO group mappings and of limits) – for the
// search of "Zu Gruppe hinzufügen" – and of those the ones with members or a
// SCIM group (`existing`; any other name becomes a new SCIM group).
export async function directoryGroupNames(): Promise<{ names: string[]; existing: string[] }> {
  const names = new Set<string>(),
    existing = new Set<string>();
  const targets = (await orm.select({ target: groupLimitsTable.target }).from(groupLimitsTable)).map((r) => r.target);
  for (const g of await groupChoices(targets)) if (g.directory) names.add(g.name);
  for (const g of await orm.select({ name: sg.display_name }).from(sg)) existing.add(g.name);
  for (const keys of (await allGroupKeys()).values()) for (const key of keys) if (isDirectoryKey(key)) existing.add(directoryName(key));
  for (const n of existing) names.add(n);
  const list = (set: Set<string>) => [...set].filter((n) => n.length > 0 && n.length <= MAX_DIRECTORY_NAME).sort((a, b) => a.localeCompare(b));
  return { names: list(names), existing: list(existing) };
}

// The members of one directory group with where each membership comes from.
export async function directoryGroupMembers(rawName: Parameters<typeof directoryGroupName>[0]): Promise<DirectoryGroupInfo> {
  const name = directoryGroupName(rawName);
  const scim = await scimGroup(name);
  const key = directoryKey(name);
  const ids = new Set<string>();
  for (const [userId, keys] of await allGroupKeys()) if (keys.includes(key)) ids.add(userId);
  // A SCIM group's own name may differ in case from the one asked for.
  if (scim) for (const m of await orm.select({ user_id: sm.user_id }).from(sm).where(eq(sm.group_id, scim.id))) ids.add(m.user_id);
  const members: DirectoryMember[] = [];
  for (const userId of ids) {
    const [user] = await orm.select({ name: usersTable.name, email: usersTable.email }).from(usersTable).where(eq(usersTable.id, userId)).limit(1);
    if (!user) continue;
    const own = (await personDirectoryGroups(userId)).find((g) => g.name === name || (scim && g.name === scim.display_name));
    if (own) members.push({ ...own, name: scim?.display_name ?? name, userId, userName: user.name, email: user.email || "" });
  }
  members.sort((a, b) => a.userName.localeCompare(b.userName) || a.email.localeCompare(b.email));
  return { name: scim?.display_name ?? name, scim: !!scim, members };
}

const scimGroup = async (name: string): Promise<{ id: string; display_name: string } | undefined> =>
  (await orm.select({ id: sg.id, display_name: sg.display_name }).from(sg).where(sql`lower(${sg.display_name}) = lower(${name})`).limit(1))[0];
// A name some LDAP account or live SSO session carries.
async function fromLdapOrSso(name: string) {
  for (const l of await orm.select({ groups_json: la.groups_json }).from(la).where(ne(la.groups_json, "[]"))) if (groupList(l.groups_json).includes(name)) return true;
  for (const s of await orm.select({ groups_json: se.groups_json }).from(se).where(and(eq(se.sso, 1), gt(se.expires, Date.now()), ne(se.groups_json, "[]"))))
    if (groupList(s.groups_json).includes(name)) return true;
  // Already given by hand to someone else: the same kind of group.
  return await exists(orm.select({ one: sql`1` }).from(dm).where(eq(dm.name, name)));
}
const personId = z.string();
async function person(raw: Parameters<typeof personId.safeParse>[0]) {
  const userId = personId.safeParse(raw).data;
  if (userId === undefined) throw new HttpError(400, "Person fehlt.");
  const u = usersTable;
  const [user] = await orm
    .select({ id: u.id, name: u.name })
    .from(u)
    .where(and(eq(u.id, userId), isNull(u.demo_until), notLike(u.subject, "deleted:%")))
    .limit(1);
  if (!user) throw new HttpError(404, "Diese Person gibt es nicht.");
  return user;
}
const bumpScimGroup = async (groupId: string) =>
  await orm
    .update(sg)
    .set({ version: sql`${sg.version} + 1`, updated_at: Date.now() })
    .where(eq(sg.id, groupId));

export type AddResult = { name: string; stored: "scim" | "manual"; created: boolean; already: boolean };

// "Zu Gruppe hinzufügen": the person into the directory group `name` (see
// the rule above for where it is stored).
export async function addToDirectoryGroup(actorId: string, userId: Parameters<typeof person>[0], rawName: Parameters<typeof directoryGroupName>[0]): Promise<AddResult> {
  const name = directoryGroupName(rawName);
  return await transaction(async () => {
    const user = await person(userId);
    await lockFor(`directory-group:${name.toLowerCase()}`);
    const now = Date.now();
    let scim = await scimGroup(name);
    let result: AddResult;
    if (scim || !(await fromLdapOrSso(name))) {
      let created = false;
      if (!scim) {
        const groupId = id();
        await orm.insert(sg).values({ id: groupId, display_name: name, external_id: null, version: 1, created_at: now, updated_at: now });
        await audit(actorId, "admin.directoryGroup.create", groupId, name);
        scim = { id: groupId, display_name: name };
        created = true;
      }
      const already = await exists(orm.select({ one: sql`1` }).from(sm).where(and(eq(sm.group_id, scim.id), eq(sm.user_id, user.id))));
      if (!already) {
        await orm.insert(sm).values({ group_id: scim.id, user_id: user.id, added_by: actorId, added_at: now });
        if (!created) await bumpScimGroup(scim.id);
      }
      result = { name: scim.display_name, stored: "scim", created, already };
    } else {
      const already = await exists(orm.select({ one: sql`1` }).from(dm).where(and(eq(dm.name, name), eq(dm.user_id, user.id))));
      if (!already) await orm.insert(dm).values({ name, user_id: user.id, added_by: actorId, added_at: now });
      result = { name, stored: "manual", created: false, already };
    }
    if (!result.already) {
      await audit(actorId, "admin.directoryGroup.add", user.id, JSON.stringify({ group: result.name, stored: result.stored }));
      await reapplySsoUser(user.id);
    }
    return result;
  });
}

export type RemoveResult = { name: string; removed: ("scim" | "manual")[]; remains: ("ldap" | "sso")[] };

// "Entfernen": the person's SCIM and hand-made memberships of `name`;
// refused when the membership comes from LDAP/SSO only.
export async function removeFromDirectoryGroup(actorId: string, userId: Parameters<typeof person>[0], rawName: Parameters<typeof directoryGroupName>[0]): Promise<RemoveResult> {
  const name = directoryGroupName(rawName);
  return await transaction(async () => {
    const user = await person(userId);
    await lockFor(`directory-group:${name.toLowerCase()}`);
    const removed: RemoveResult["removed"] = [];
    const scim = await scimGroup(name);
    const scimRow = scim && and(eq(sm.group_id, scim.id), eq(sm.user_id, user.id));
    if (scim && (await exists(orm.select({ one: sql`1` }).from(sm).where(scimRow)))) {
      await orm.delete(sm).where(scimRow);
      await bumpScimGroup(scim.id);
      removed.push("scim");
    }
    const manualRow = and(eq(dm.name, name), eq(dm.user_id, user.id));
    if (await exists(orm.select({ one: sql`1` }).from(dm).where(manualRow))) {
      await orm.delete(dm).where(manualRow);
      removed.push("manual");
    }
    const remains: RemoveResult["remains"] = [];
    if ((await ldapGroups(user.id)).includes(name)) remains.push("ldap");
    if ((await ssoGroups(user.id)).includes(name)) remains.push("sso");
    if (!removed.length) {
      if (remains.length) throw new HttpError(409, `Die Mitgliedschaft kommt aus ${remains.map((r) => r.toUpperCase()).join("/")} – dort ändern.`);
      throw new HttpError(404, "Diese Person ist nicht in der Gruppe.");
    }
    await audit(actorId, "admin.directoryGroup.remove", user.id, JSON.stringify({ group: scim?.display_name ?? name, removed }));
    await reapplySsoUser(user.id);
    return { name: scim?.display_name ?? name, removed, remains };
  });
}
