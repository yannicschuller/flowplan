// Groups that come with an invite link or an e-mail invitation (#861,
// modules/workspaces/invite-groups.ts, modules/workspaces/invite-links.ts, member.invite in modules/api/api.ts,
// acceptInvite in modules/auth/auth.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-invite-groups-"));
process.env.APP_URL = "https://flowplan.example.test";
delete process.env.FLOWPLAN_INVITE_LINKS;
const { all, one, run, id, SCHEMA_VERSION } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command } = await import("../modules/api/api");
const auth = await import("../modules/auth/local-auth");
const { acceptInviteToken } = await import("../modules/auth/auth");
const links = await import("../modules/workspaces/invite-links");
const { securityWritesSettled } = await import("../modules/auth/security-events");
const { englishMessage } = await import("../modules/i18n/i18n-errors");

const { user: admin } = await auth.register({ name: "Ada", email: "ada@example.test", password: "ein-langes-passwort" }, "de");
async function account(name: string, verified = true): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email,email_verified) VALUES(?,?,?,?,?)", uid, `local:${uid}`, name, `${name.toLowerCase()}@example.test`, verified ? 1 : 0);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner: Identity = { ...admin, groups: [], isAdmin: false };
const wid = await createWorkspace(owner.id, "Studio");
const otherWid = await createWorkspace(owner.id, "Anderswo");
const editor = await account("Edda");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
const as = (user: Identity, w = wid) => <Input extends { action: string }>(input: Input) => command(user, { workspaceId: w, ...input });
const group = async (name: string, w = wid) => createdResult(await as(owner, w)({ action: "group.create", name })).id;
const design = await group("Design"),
  support = await group("Support"),
  foreign = await group("Fremd", otherWid);
const inviteLink = z.object({ id: z.string(), url: z.string(), groupIds: z.array(z.string()) });
function assertInviteLink(value: Awaited<ReturnType<typeof command>>): asserts value is z.infer<typeof inviteLink> {
  inviteLink.parse(value);
}
const create = (input: { role?: string; expires?: string; maxUses?: number; groupIds?: string[] | string } = {}, user = owner) =>
  as(user)({ action: "inviteLink.create", role: "editor", expires: "7d", ...input });
const tokenOf = (url: string) => new URL(url).searchParams.get("join")!;
const groupsOf = async (uid: string) => (await all<{ group_id: string }>("SELECT group_id FROM group_members WHERE user_id=? ORDER BY group_id", uid)).map((g) => g.group_id);
const sorted = (...ids: string[]) => [...ids].sort();

test("schema 162: group_ids on invite_links and invites, also in the PostgreSQL schema", () => {
  assert.ok(SCHEMA_VERSION >= 162);
  const pg = readFileSync("modules/platform/db-driver/postgres-schema.json", "utf8");
  for (const table of ["invite_links", "invites"]) {
    const line = pg.split("\n").find((l) => l.includes(`"type":"table","name":"${table}"`))!;
    assert.match(line, /group_ids TEXT/, table);
  }
});

test("a link with groups: stored, answered and listed by name", async () => {
  const link = await create({ groupIds: [support, design, design] });
  assertInviteLink(link);
  assert.deepEqual(link.groupIds, [support, design], "duplicates once, in the chosen order");
  const listed = (await links.listInviteLinks(wid)).find((l) => l.id === link.id)!;
  assert.deepEqual(listed.groups, [{ id: support, name: "Support" }, { id: design, name: "Design" }]);
  // Without groups: none, stored as NULL.
  const plain = await create({ groupIds: [] });
  assertInviteLink(plain);
  assert.deepEqual(plain.groupIds, []);
  assert.equal((await one<{ group_ids: string | null }>("SELECT group_ids FROM invite_links WHERE id=?", plain.id))?.group_ids, null);
  assert.deepEqual((await links.listInviteLinks(wid)).find((l) => l.id === plain.id)!.groups, []);
});

test("choosing groups: owners only, groups of this workspace only, no directory groups", async () => {
  // Editors manage no groups (and create no links).
  await assert.rejects(create({ groupIds: [design] }, editor), /Berechtigung/);
  await assert.rejects(as(editor)({ action: "member.invite", email: "x@example.test", role: "viewer", groupIds: [design] }), /Berechtigung/);
  // Another workspace's group, an unknown id, a directory group, garbage.
  await assert.rejects(create({ groupIds: [foreign] }), /Gruppe nicht gefunden/);
  await assert.rejects(create({ groupIds: [id()] }), /Gruppe nicht gefunden/);
  await assert.rejects(create({ groupIds: ["dir:Vertrieb"] }), (e: Error) => /Verzeichnis/.test(e.message) && englishMessage(e.message) !== e.message);
  await assert.rejects(create({ groupIds: "Design" }));
  await assert.rejects(create({ groupIds: Array.from({ length: 21 }, () => id()) }));
  await assert.rejects(as(owner)({ action: "member.invite", email: "x@example.test", role: "viewer", groupIds: [foreign] }), /Gruppe nicht gefunden/);
  assert.equal(await one("SELECT 1 FROM invites WHERE email='x@example.test'"), undefined, "nothing stored after a refusal");
});

test("joining through the link adds the groups with the role; a deleted group is skipped", async () => {
  const temp = await group("Vorübergehend");
  const link = await create({ role: "viewer", groupIds: [design, temp] });
  assertInviteLink(link);
  const bo = await account("Bo");
  assert.deepEqual(await links.acceptInviteLink(bo, tokenOf(link.url)), { status: "joined", workspaceId: wid });
  assert.equal((await one<{ role: string }>("SELECT role FROM members WHERE workspace_id=? AND user_id=?", wid, bo.id))?.role, "viewer");
  assert.deepEqual(await groupsOf(bo.id), sorted(design, temp));
  // The group goes: the next joiner gets the others, the list leaves it out.
  await as(owner)({ action: "group.delete", groupId: temp });
  const cy = await account("Cy");
  assert.equal((await links.acceptInviteLink(cy, tokenOf(link.url))).status, "joined");
  assert.deepEqual(await groupsOf(cy.id), [design]);
  assert.deepEqual((await links.listInviteLinks(wid)).find((l) => l.id === link.id)!.groups, [{ id: design, name: "Design" }]);
  // Written like group.member, and named in the security event.
  const audited = await all<{ detail: string }>("SELECT detail FROM audit WHERE action='group.member' AND actor_id=?", cy.id);
  assert.equal(audited.length, 1);
  assert.deepEqual(JSON.parse(audited[0].detail), { groupId: design, workspaceId: wid, via: `invite_link:${link.id}` });
  await securityWritesSettled();
  const used = await all<{ detail: string }>("SELECT detail FROM security_events WHERE kind='invite_link.used' AND actor_id=?", cy.id);
  assert.match(used[0].detail, new RegExp(`groups ${design}$`));
});

test("a member already gets the groups without a use; revoked or expired links give none", async () => {
  const link = await create({ groupIds: [support], maxUses: 1 });
  assertInviteLink(link);
  assert.deepEqual(await links.acceptInviteLink(editor, tokenOf(link.url)), { status: "member", workspaceId: wid });
  assert.deepEqual(await groupsOf(editor.id), [support]);
  assert.equal((await one<{ role: string }>("SELECT role FROM members WHERE workspace_id=? AND user_id=?", wid, editor.id))?.role, "editor", "the role stays");
  assert.equal((await links.listInviteLinks(wid)).find((l) => l.id === link.id)!.uses, 0, "no use counted");
  // Used up by someone new: a member still gets the groups.
  assert.equal((await links.acceptInviteLink(await account("Dora"), tokenOf(link.url))).status, "joined");
  const eli = await account("Eli");
  await run("INSERT INTO members VALUES(?,?,?)", wid, eli.id, "viewer");
  assert.equal((await links.acceptInviteLink(eli, tokenOf(link.url))).status, "member");
  assert.deepEqual(await groupsOf(eli.id), [support]);
  // Expired and revoked: nothing.
  const fay = await account("Fay");
  await run("INSERT INTO members VALUES(?,?,?)", wid, fay.id, "viewer");
  const short = await create({ expires: "24h", groupIds: [design] });
  assertInviteLink(short);
  assert.equal((await links.acceptInviteLink(fay, tokenOf(short.url), "", Date.now() + 25 * 3_600_000)).status, "member");
  const revoked = await create({ groupIds: [design] });
  assertInviteLink(revoked);
  await as(owner)({ action: "inviteLink.revoke", linkId: revoked.id });
  assert.equal((await links.acceptInviteLink(fay, tokenOf(revoked.url))).status, "member");
  assert.deepEqual(await groupsOf(fay.id), []);
});

test("an owner never joins a group with private content they cannot see (#473)", async () => {
  const secret = createdResult(await as(editor)({ action: "space.create", name: "Geheim", private: true })).id;
  const inner = await group("Innen");
  await run("INSERT INTO grants(resource_id,user_id,group_id,role,resource_kind,workspace_id) VALUES(?,?,?,?,?,?)", secret, "", inner, "viewer", "space", wid);
  const link = await create({ groupIds: [inner, design] });
  assertInviteLink(link);
  assert.equal((await links.acceptInviteLink(owner, tokenOf(link.url))).status, "member");
  assert.deepEqual(await groupsOf(owner.id), [design]);
  // Someone else joining gets both – the owner chose so, as with group.member.
  const gil = await account("Gil");
  await links.acceptInviteLink(gil, tokenOf(link.url));
  assert.deepEqual(await groupsOf(gil.id), sorted(inner, design));
});

test("e-mail invitation: the groups come with taking it; inviting again replaces them", async () => {
  // An unknown address keeps the invitation with its groups.
  await as(owner)({ action: "member.invite", email: "hana@example.test", role: "editor", groupIds: [design] });
  await as(owner)({ action: "member.invite", email: "hana@example.test", role: "viewer", groupIds: [support, design] });
  const stored = (await one<{ group_ids: string; token: string; role: string }>("SELECT group_ids,token,role FROM invites WHERE workspace_id=? AND email='hana@example.test'", wid))!;
  assert.deepEqual(JSON.parse(stored.group_ids), [support, design]);
  assert.equal(stored.role, "viewer");
  // She opens the invitation's link with a new account.
  const hana = await account("Hana", false);
  await acceptInviteToken(hana, stored.token);
  assert.equal((await one<{ role: string }>("SELECT role FROM members WHERE workspace_id=? AND user_id=?", wid, hana.id))?.role, "viewer");
  assert.deepEqual(await groupsOf(hana.id), sorted(support, design));
  const audited = await all<{ detail: string }>("SELECT detail FROM audit WHERE action='group.member' AND actor_id=?", hana.id);
  assert.equal(audited.length, 2);
  assert.match(audited[0].detail, /"via":"invite:/);
  // A confirmed account is added at once, with the groups.
  const ivo = await account("Ivo");
  await as(owner)({ action: "member.invite", email: ivo.email, role: "editor", groupIds: [support] });
  assert.deepEqual(await groupsOf(ivo.id), [support]);
  // A member already invited again: the groups, the role stays.
  await as(owner)({ action: "member.invite", email: ivo.email, role: "viewer", groupIds: [design] });
  assert.deepEqual(await groupsOf(ivo.id), sorted(support, design));
  assert.equal((await one<{ role: string }>("SELECT role FROM members WHERE workspace_id=? AND user_id=?", wid, ivo.id))?.role, "editor");
  // A deleted group is skipped when the invitation is taken.
  const gone = await group("Weg");
  await as(owner)({ action: "member.invite", email: "jo@example.test", role: "viewer", groupIds: [gone, support] });
  await as(owner)({ action: "group.delete", groupId: gone });
  const token = (await one<{ token: string }>("SELECT token FROM invites WHERE email='jo@example.test'"))!.token;
  const jo = await account("Jo", false);
  await acceptInviteToken(jo, token);
  assert.deepEqual(await groupsOf(jo.id), [support]);
});
