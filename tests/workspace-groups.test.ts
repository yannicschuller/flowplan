// Rename and delete workspace groups, where a group is used, and who has
// access to a space (#816, modules/workspaces/workspace-groups.ts).
import { z } from "zod";
import { createdResult } from "./helpers/created-result";
import { test } from "node:test";
import assert from "node:assert/strict";
import { rejectionStatus } from "./helpers/rejection";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, Space } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-workspace-groups-"));
const { id, run, one, all } = await import("../modules/platform/db");
const { command } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { spaceRole } = await import("../modules/workspaces/permissions");
const { effectiveUserLimits } = await import("../modules/admin/user-limits");
const { personGroupKeys } = await import("../modules/auth/person-groups");
const { syncSsoMemberships } = await import("../modules/auth/sso-mappings");
const { exportLimitsFile } = await import("../modules/admin-console/limits-file");

async function user(name: string, isAdmin = false): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, `https://idp|${uid}`, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin, disabled: 0, created_at: "" };
}
const act = command;
const groupUsage = z.object({
  group: z.object({ id: z.string(), name: z.string(), members: z.number() }),
  spaces: z.array(z.object({ id: z.string(), name: z.string().nullable(), role: z.string() })),
  pages: z.array(z.object({ id: z.string(), title: z.string().nullable(), role: z.string() })),
  sso: z.array(z.object({ ssoGroup: z.string(), scim: z.boolean() })),
  aiQuota: z.boolean(), aiModel: z.boolean(), limits: z.boolean(),
});
const deletion = z.object({
  ok: z.boolean(),
  removed: z.object({
    members: z.number(), spaces: z.number(), pages: z.number(), records: z.number(),
    sso: z.number(), aiRules: z.number(), limits: z.number(),
  }),
});
const access = z.object({
  visibility: z.string(), canGrant: z.boolean(),
  owner: z.object({ id: z.string() }).nullable(),
  groups: z.array(z.object({ id: z.string(), role: z.string().nullable(), members: z.number() })),
  people: z.array(z.object({ id: z.string(), role: z.string() })),
  members: z.array(z.object({ id: z.string() })),
});

function assertRawReply<T, S extends z.ZodObject>(reply: T, schema: S): asserts reply is T & z.input<S> {
  schema.parse(reply);
}

const status = async (fn: () => ReturnType<typeof command>) => {
  try {
    await fn();
    return 200;
  } catch (e) {
    return rejectionStatus(e) ?? 500;
  }
};
const space = async (sid: string) => (await one<Space>("SELECT * FROM spaces WHERE id=?", sid))!;

// Olga owns the workspace and administers the instance (SSO mappings, AI
// rules); Ed is an editor, Vera a viewer in group "Team" and in "Other".
const olga = await user("olga", true),
  ed = await user("ed"),
  vera = await user("vera");
const wid = await createWorkspace(olga.id, "Firma");
await run("INSERT INTO members VALUES(?,?,?)", wid, ed.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, vera.id, "viewer");
const privateSpace = String(createdResult(await act(olga, { action: "space.create", workspaceId: wid, name: "Projekt", private: true })).id);
const otherSpace = String(createdResult(await act(olga, { action: "space.create", workspaceId: wid, name: "Zweiter", private: true })).id);
const page = String(createdResult(await act(olga, { action: "page.create", workspaceId: wid, spaceId: otherSpace, title: "Geteilt" })).id);

async function newGroup(name: string, members: Identity[] = []) {
  const gid = String(createdResult(await act(olga, { action: "group.create", workspaceId: wid, name })).id);
  for (const m of members) await act(olga, { action: "group.member", workspaceId: wid, groupId: gid, userId: m.id, enabled: true });
  return gid;
}

test("only owners rename and delete groups; names are checked", async () => {
  const gid = await newGroup("Marketing");
  assert.equal(await status(() => act(ed, { action: "group.rename", groupId: gid, name: "X" })), 403);
  assert.equal(await status(() => act(ed, { action: "group.delete", groupId: gid })), 403);
  assert.equal(await status(() => act(ed, { action: "group.usage", groupId: gid })), 403);
  assert.equal(await status(() => act(olga, { action: "group.rename", groupId: gid, name: "   " })), 400);
  assert.equal(await status(() => act(olga, { action: "group.rename", groupId: gid, name: "x".repeat(201) })), 400);
  assert.equal(await status(() => act(olga, { action: "group.rename", groupId: gid, name: "a\u0007b" })), 400);
  assert.equal(await status(() => act(olga, { action: "group.rename", groupId: id(), name: "Neu" })), 404);
  await newGroup("Vertrieb");
  // Unique in the workspace, without case.
  assert.equal(await status(() => act(olga, { action: "group.rename", groupId: gid, name: "vertrieb" })), 409);
  assert.deepEqual(await act(olga, { action: "group.rename", groupId: gid, name: "  Kommunikation " }), { ok: true, limitsFile: false });
  assert.equal((await one<{ name: string }>("SELECT name FROM groups WHERE id=?", gid))!.name, "Kommunikation");
  const audit = await one<{ detail: string }>("SELECT detail FROM audit WHERE action='group.rename' AND resource_id=?", gid);
  assert.deepEqual(JSON.parse(audit!.detail), { workspaceId: wid, from: "Marketing", to: "Kommunikation" });
  // An old dialog with the former name deletes nothing.
  assert.equal(await status(() => act(olga, { action: "group.delete", groupId: gid, confirmName: "Marketing" })), 409);
  assert.ok(await one("SELECT 1 FROM groups WHERE id=?", gid));
});

test("renaming keeps every reference working: they use the group's id", async () => {
  const gid = await newGroup("Plus", [vera]);
  await act(olga, { action: "grant.set", resourceId: privateSpace, groupId: gid, role: "editor" });
  await run("INSERT INTO group_limits(target,limits,updated_at) VALUES(?,?,?)", gid, JSON.stringify({ storageMb: 4321 }), Date.now());
  await run("INSERT INTO ai_quota_rules(scope,target,exempt,limits,updated_at) VALUES('group',?,1,'{}',?)", gid, Date.now());
  await act(olga, { action: "sso.mapping.add", workspaceId: wid, ssoGroup: "plus-idp", groupId: gid });
  const renamed = await act(olga, { action: "group.rename", groupId: gid, name: "Plus Team" });
  // The limits file names a workspace group by its name.
  assert.deepEqual(renamed, { ok: true, limitsFile: true });
  assert.equal(await spaceRole(vera, await space(privateSpace)), "viewer");
  assert.equal((await effectiveUserLimits(vera.id)).storageMb, 4321);
  assert.ok((await personGroupKeys(vera.id)).includes(gid));
  // The SSO mapping still adds people to the renamed group.
  const sam = await user("sam");
  await run("INSERT INTO members VALUES(?,?,?)", wid, sam.id, "viewer");
  await syncSsoMemberships(sam.id, ["plus-idp"]);
  assert.ok(await one("SELECT 1 FROM group_members WHERE group_id=? AND user_id=?", gid, sam.id));
  // An export names the group by its new name.
  const file = JSON.stringify(await exportLimitsFile(olga));
  assert.match(file, /"group":"Plus Team"/);
});

test("group.usage lists where a group is used, without names of what the caller cannot see", async () => {
  const gid = await newGroup("Nutzung", [vera]);
  await act(olga, { action: "grant.set", resourceId: privateSpace, groupId: gid, role: "viewer" });
  await act(olga, { action: "grant.set", resourceId: page, groupId: gid, role: "editor" });
  await act(olga, { action: "sso.mapping.add", workspaceId: wid, ssoGroup: "Flowplan Plus", groupId: gid });
  await act(olga, { action: "sso.mapping.add", workspaceId: wid, ssoGroup: "Ohne SCIM", groupId: gid });
  await run("INSERT INTO scim_groups(id,display_name,external_id,version,created_at,updated_at) VALUES(?,?,NULL,1,?,?)", id(), "Flowplan Plus", Date.now(), Date.now());
  await run("INSERT INTO ai_model_rules(scope,target,model,kind,updated_at) VALUES('group',?,'haiku','',?)", gid, Date.now());
  const usage = await act(olga, { action: "group.usage", groupId: gid });
  assertRawReply(usage, groupUsage);
  assert.deepEqual(usage.group, { id: gid, name: "Nutzung", members: 1 });
  assert.deepEqual(usage.spaces, [{ id: privateSpace, name: "Projekt", role: "viewer" }]);
  assert.deepEqual(usage.pages.map((p) => [p.id, p.title, p.role]), [[page, "Geteilt", "editor"]]);
  assert.deepEqual(usage.sso.map((s) => [s.ssoGroup, s.scim]), [["Flowplan Plus", true], ["Ohne SCIM", false]]);
  assert.equal(usage.aiModel, true);
  assert.equal(usage.aiQuota, false);
  assert.equal(usage.limits, false);
  // Another owner who cannot see the private space gets no name for it.
  const otto = await user("otto");
  await run("INSERT INTO members VALUES(?,?,?)", wid, otto.id, "owner");
  const seen = await act(otto, { action: "group.usage", groupId: gid });
  assertRawReply(seen, groupUsage);
  assert.equal(seen.spaces[0].name, null);
  assert.equal(seen.pages[0].title, null);
  await run("DELETE FROM members WHERE workspace_id=? AND user_id=?", wid, otto.id);
});

test("deleting removes what the group granted and its references; other access stays", async () => {
  const gid = await newGroup("Weg", [vera, ed]),
    keep = await newGroup("Bleibt", [ed]);
  const privateSpace = String(createdResult(await act(olga, { action: "space.create", workspaceId: wid, name: "Nur Weg", private: true })).id);
  await act(olga, { action: "grant.set", resourceId: privateSpace, groupId: gid, role: "editor" });
  await act(olga, { action: "grant.set", resourceId: privateSpace, groupId: keep, role: "viewer" });
  await act(olga, { action: "grant.set", resourceId: page, groupId: gid, role: "viewer" });
  const database = String(createdResult(await act(olga, { action: "page.create", workspaceId: wid, spaceId: otherSpace, title: "DB", kind: "database" })).id);
  const row = id();
  await run("INSERT INTO rows(id,page_id,cells,position) VALUES(?,?,'{}',0)", row, database);
  await run("INSERT INTO row_grants(row_id,user_id,group_id,role) VALUES(?,?,?,?)", row, "", gid, "viewer");
  await run("INSERT INTO group_limits(target,limits,updated_at) VALUES(?,?,?)", gid, JSON.stringify({ storageMb: 999 }), Date.now());
  await run("INSERT INTO ai_quota_rules(scope,target,exempt,limits,updated_at) VALUES('group',?,1,'{}',?)", gid, Date.now());
  await run("INSERT INTO ai_model_rules(scope,target,model,kind,updated_at) VALUES('group',?,'haiku','',?)", gid, Date.now());
  await act(olga, { action: "sso.mapping.add", workspaceId: wid, ssoGroup: "weg-idp", groupId: gid });
  await run("INSERT INTO sso_sources(workspace_id,user_id,target,sso_group) VALUES(?,?,?,?)", wid, vera.id, gid, "weg-idp");
  assert.equal(await spaceRole(vera, await space(privateSpace)), "viewer");
  const result = await act(olga, { action: "group.delete", groupId: gid, confirmName: "Weg" });
  assertRawReply(result, deletion);
  assert.equal(result.ok, true);
  assert.equal(result.removed.members, 2);
  assert.equal(result.removed.spaces, 1);
  assert.equal(result.removed.pages, 1);
  assert.equal(result.removed.records, 1);
  assert.equal(result.removed.sso, 1);
  assert.equal(result.removed.aiRules, 2);
  assert.equal(result.removed.limits, 1);
  for (const [sql, ...args] of [
    ["SELECT 1 FROM groups WHERE id=?", gid],
    ["SELECT 1 FROM group_members WHERE group_id=?", gid],
    ["SELECT 1 FROM grants WHERE group_id=?", gid],
    ["SELECT 1 FROM row_grants WHERE group_id=?", gid],
    ["SELECT 1 FROM sso_mappings WHERE group_id=?", gid],
    ["SELECT 1 FROM sso_sources WHERE target=?", gid],
    ["SELECT 1 FROM ai_quota_rules WHERE target=?", gid],
    ["SELECT 1 FROM ai_model_rules WHERE target=?", gid],
    ["SELECT 1 FROM group_limits WHERE target=?", gid],
  ] satisfies [string, string][])
    assert.equal(await one(sql, ...args), undefined, sql);
  // Vera had the space only through the group; Ed keeps it through "Bleibt".
  assert.equal(await spaceRole(vera, await space(privateSpace)), null);
  assert.equal(await spaceRole(ed, await space(privateSpace)), "viewer");
  assert.ok(await one("SELECT 1 FROM grants WHERE group_id=?", keep));
  assert.ok(!(await personGroupKeys(vera.id)).includes(gid));
  const audit = await one<{ detail: string }>("SELECT detail FROM audit WHERE action='group.delete' AND resource_id=?", gid);
  assert.equal(JSON.parse(audit!.detail).name, "Weg");
  // A later SSO sign-in with the old IdP group adds nothing.
  await syncSsoMemberships(vera.id, ["weg-idp"]);
  assert.equal(await one("SELECT 1 FROM group_members WHERE group_id=?", gid), undefined);
});

test("a property rule naming a deleted group lets nobody through but owners", async () => {
  const { ruleAllows } = await import("../modules/record-access/field-access");
  const gid = await newGroup("Feld", [vera]);
  const rule = { groups: [gid] };
  await act(olga, { action: "group.delete", groupId: gid });
  const groups = new Set((await all<{ group_id: string }>("SELECT group_id FROM group_members WHERE user_id=?", vera.id)).map((g) => g.group_id));
  assert.equal(ruleAllows(rule, { role: "editor", groups }), false);
  assert.equal(ruleAllows(rule, { role: "owner", groups: new Set() }), true);
});

test("SCIM, LDAP and SSO groups are refused: they are managed elsewhere", async () => {
  const scimId = id();
  await run("INSERT INTO scim_groups(id,display_name,external_id,version,created_at,updated_at) VALUES(?,?,NULL,1,?,?)", scimId, "Flowplan Pro", Date.now(), Date.now());
  for (const groupId of [scimId, "dir:Flowplan Pro", "dir:flowplan pro"])
    for (const action of ["group.rename", "group.delete", "group.usage"])
      await assert.rejects(act(olga, { action, groupId, name: "X" }), (e: Error & { status?: number }) => e.status === 409 && /wird von SCIM verwaltet/.test(e.message));
  await assert.rejects(act(olga, { action: "group.delete", groupId: "dir:ldap-team" }), /Verzeichnis/);
  // Who owns no workspace hears nothing of them.
  for (const groupId of [scimId, "dir:Flowplan Pro", "dir:ldap-team"])
    assert.equal(await status(() => act(ed, { action: "group.usage", groupId })), 404);
  assert.ok(await one("SELECT 1 FROM scim_groups WHERE id=?", scimId));
});

test("space.access lists groups and people; only who sees the space may grant", async () => {
  const gid = await newGroup("Zugriff", [vera]);
  const empty = await newGroup("Zugriff leer");
  await act(olga, { action: "grant.set", resourceId: privateSpace, groupId: gid, role: "editor" });
  await act(olga, { action: "grant.set", resourceId: privateSpace, userId: ed.id, role: "viewer" });
  assert.equal(await status(() => act(ed, { action: "space.access", spaceId: privateSpace })), 403);
  const info = await act(olga, { action: "space.access", spaceId: privateSpace });
  assertRawReply(info, access);
  assert.equal(info.visibility, "private");
  // Each group's own member count (a correlated count, per group).
  assert.equal(info.groups.find((g) => g.id === gid)?.members, 1);
  assert.equal(info.groups.find((g) => g.id === empty)?.members, 0);
  assert.equal(info.canGrant, true);
  assert.equal(info.owner?.id, olga.id);
  assert.equal(info.groups.find((g) => g.id === gid)?.role, "editor");
  assert.deepEqual(info.people.map((p) => [p.id, p.role]), [[ed.id, "viewer"]]);
  assert.ok(!info.members.some((m) => m.id === ed.id || m.id === olga.id));
  assert.ok(info.members.some((m) => m.id === vera.id));
  // A co-owner who cannot see the private space may remove, never grant.
  const otto = await user("otto2");
  await run("INSERT INTO members VALUES(?,?,?)", wid, otto.id, "owner");
  const restricted = await act(otto, { action: "space.access", spaceId: privateSpace });
  assertRawReply(restricted, access.pick({ canGrant: true }));
  assert.equal(restricted.canGrant, false);
  assert.equal(await status(() => act(otto, { action: "grant.set", resourceId: privateSpace, groupId: gid, role: "viewer" })), 403);
  await act(otto, { action: "grant.set", resourceId: privateSpace, userId: ed.id, role: "remove" });
  assert.equal(await one("SELECT 1 FROM grants WHERE resource_id=? AND user_id=?", privateSpace, ed.id), undefined);
});
