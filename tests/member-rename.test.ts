import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-member-rename-"));
const { run, id, one, all } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command } = await import("../modules/api/api");
const { ownerRenameRefusals, managedNames, parseDisplayName } = await import("../modules/auth/member-name");
const { updateLocalProfile } = await import("../modules/auth/local-auth");
const { notificationLine } = await import("../modules/notifications/notification-display");
const { enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected: content outside of a request in German, not in the default language.
enterContentLocale("de");

// Changing someone else's display name (#975, modules/auth/member-name.ts).

// An account with e-mail and password (local: true) or one from SSO.
async function account(name: string, { local = true, admin = false } = {}): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email,email_verified) VALUES(?,?,?,?,1)", uid, local ? `local:${uid}` : `https://idp.example.test|${uid}`, name, `${uid}@example.test`);
  if (local)
    await run(
      "INSERT INTO local_accounts(user_id,email,password_hash,is_admin,email_verified,verify_required,created_at) VALUES(?,?,'x',?,1,0,?)",
      uid,
      `${uid}@example.test`,
      admin ? 1 : 0,
      Date.now(),
    );
  return { id: uid, name, email: `${uid}@example.test`, groups: [], isAdmin: admin, disabled: 0, created_at: "" };
}
function checkName(result: Awaited<ReturnType<typeof command>>): asserts result is { name: string } {
  z.object({ name: z.string() }).parse(result);
}
const nameOf = async (uid: string) => (await one<{ name: string }>("SELECT name FROM users WHERE id=?", uid))!.name;
const refusal = async (p: Promise<unknown>, status: number, pattern: RegExp) =>
  await assert.rejects(p, (e: { status?: number; message: string }) => e.status === status && pattern.test(e.message));
const notes = async (uid: string) =>
  await all<{ body: string; kind: string; subtype: string; params: string; link: string; actor_id: string }>("SELECT body,kind,subtype,params,link,actor_id FROM notifications WHERE user_id=? AND subtype='name_changed'", uid);

const admin = await account("Ada Admin", { admin: true });
const owner = await account("Olga Owner");
const otherOwner = await account("Otto Other");
const wid = await createWorkspace(owner.id, "Team Olga");
const wid2 = await createWorkspace(owner.id, "Projekt Olga");
const foreign = await createWorkspace(otherOwner.id, "Team Otto");
const addMember = (workspace: string, user: Identity, role = "editor") => run("INSERT INTO members VALUES(?,?,?)", workspace, user.id, role);

test("an administrator changes a name: written, logged with both names, the person notified", async () => {
  const anna = await account("Anna");
  const result = await command(admin, { action: "admin.changeName", userId: anna.id, name: "  Anna Berger  " });
  checkName(result);
  assert.equal(result.name, "Anna Berger");
  assert.equal(await nameOf(anna.id), "Anna Berger");
  const log = await one<{ actor_id: string; action: string; resource_id: string; detail: string }>("SELECT actor_id,action,resource_id,detail FROM audit WHERE action='admin.changeName' AND resource_id=?", anna.id);
  assert.equal(log?.actor_id, admin.id);
  assert.equal(log?.detail, "Anna → Anna Berger");
  // Written once: not a second time by the generic command log.
  assert.equal((await all("SELECT 1 FROM audit WHERE resource_id=? AND action='admin.changeName'", anna.id)).length, 1);
  const [n] = await notes(anna.id);
  assert.equal(n.kind, "security");
  assert.equal(n.link, "#settings/account/profile");
  assert.equal(n.actor_id, admin.id);
  assert.match(n.body, /Ada Admin hat deinen Namen von „Anna“ zu „Anna Berger“ geändert/);
  assert.deepEqual(JSON.parse(n.params), { actor: "Ada Admin", old: "Anna", name: "Anna Berger" });
  // The inbox line in the reader's language.
  const en = (_de: string, english: string) => english;
  const line = notificationLine({ ...n, id: "n", page_id: null, read_at: null, created_at: "", severity: null, excerpt: null, row_id: null, thread_id: null }, en);
  assert.equal(line.title, "changed your name from “Anna” to “Anna Berger”");
  assert.equal(line.actor?.name, "Ada Admin");
  assert.equal(line.place, undefined);
  // The person changes it back in their own settings.
  await updateLocalProfile(anna.id, { name: "Anna" }, "de");
  assert.equal(await nameOf(anna.id), "Anna");
});

test("only administrators use admin.changeName", async () => {
  const bert = await account("Bert");
  await refusal(command(owner, { action: "admin.changeName", userId: bert.id, name: "Bert B." }), 403, /Administrator/);
  assert.equal(await nameOf(bert.id), "Bert");
});

test("names managed by SCIM, LDAP or SSO stay locked", async () => {
  const scim = await account("Sven Scim");
  await run("INSERT INTO scim_users(id,user_id,user_name,created_at,updated_at) VALUES(?,?,?,?,?)", id(), scim.id, `sven-${scim.id}`, Date.now(), Date.now());
  const ldap = await account("Lea Ldap", { local: false });
  await run("INSERT INTO ldap_accounts(user_id,dn,created_at) VALUES(?,?,?)", ldap.id, `uid=${ldap.id},dc=example`, Date.now());
  const sso = await account("Sam Sso", { local: false });
  await refusal(command(admin, { action: "admin.changeName", userId: scim.id, name: "X" }), 409, /SCIM/);
  await refusal(command(admin, { action: "admin.changeName", userId: ldap.id, name: "X" }), 409, /LDAP/);
  await refusal(command(admin, { action: "admin.changeName", userId: sso.id, name: "X" }), 409, /Anmeldeanbieter/);
  const managed = await managedNames();
  assert.equal(managed[scim.id], "scim");
  assert.equal(managed[ldap.id], "ldap");
  assert.equal(managed[sso.id], "sso");
  assert.equal(managed[owner.id], undefined);
  // The same for a workspace owner, and the members list says why.
  await addMember(wid, sso);
  await refusal(command(owner, { action: "member.changeName", workspaceId: wid, userId: sso.id, name: "X" }), 409, /Anmeldeanbieter/);
  assert.equal((await ownerRenameRefusals(owner.id, wid))[sso.id], "sso");
  assert.equal(await nameOf(sso.id), "Sam Sso");
  assert.equal((await notes(sso.id)).length, 0);
});

test("a workspace owner renames a member of only their own workspaces", async () => {
  const carl = await account("Carl");
  await addMember(wid, carl);
  // Also a member of the owner's second workspace: still only theirs.
  await addMember(wid2, carl, "viewer");
  assert.equal((await ownerRenameRefusals(owner.id, wid))[carl.id], undefined);
  const result = await command(owner, { action: "member.changeName", workspaceId: wid, userId: carl.id, name: "Carl Meier" });
  checkName(result);
  assert.equal(result.name, "Carl Meier");
  assert.equal(await nameOf(carl.id), "Carl Meier");
  const log = await one<{ actor_id: string; detail: string }>("SELECT actor_id,detail FROM audit WHERE action='member.changeName' AND resource_id=?", carl.id);
  assert.equal(log?.actor_id, owner.id);
  assert.equal(log?.detail, "Carl → Carl Meier");
  const [n] = await notes(carl.id);
  assert.match(n.body, /^Olga Owner hat deinen Namen von „Carl“ zu „Carl Meier“ geändert/);
});

test("a workspace owner may not rename a member of a foreign workspace", async () => {
  const dora = await account("Dora");
  await addMember(wid, dora);
  await addMember(foreign, dora);
  assert.equal((await ownerRenameRefusals(owner.id, wid))[dora.id], "other_workspace");
  await refusal(command(owner, { action: "member.changeName", workspaceId: wid, userId: dora.id, name: "Dora D." }), 403, /Arbeitsbereichen, die dir nicht gehören/);
  assert.equal(await nameOf(dora.id), "Dora");
  // An editor of that other workspace makes it no more theirs.
  await addMember(foreign, owner, "editor");
  await refusal(command(owner, { action: "member.changeName", workspaceId: wid, userId: dora.id, name: "Dora D." }), 403, /nicht gehören/);
  // Nor someone who is no member of the workspace, nor by a non-owner.
  const emil = await account("Emil");
  await addMember(foreign, emil);
  await refusal(command(owner, { action: "member.changeName", workspaceId: wid, userId: emil.id, name: "E" }), 404, /Mitglied/);
  const editor = await account("Edda Editor");
  await addMember(wid, editor);
  const fritz = await account("Fritz");
  await addMember(wid, fritz);
  await refusal(command(editor, { action: "member.changeName", workspaceId: wid, userId: fritz.id, name: "F" }), 403, /Keine Berechtigung/);
  assert.equal(await nameOf(fritz.id), "Fritz");
  // Owners change their own name in their settings.
  assert.equal((await ownerRenameRefusals(owner.id, wid))[owner.id], "self");
  await refusal(command(owner, { action: "member.changeName", workspaceId: wid, userId: owner.id, name: "O" }), 400, /eigenen Namen/);
});

test("the same rules as for one's own name", async () => {
  const gina = await account("Gina");
  await refusal(command(admin, { action: "admin.changeName", userId: gina.id, name: "   " }), 400, /Namen angeben/);
  await refusal(command(admin, { action: "admin.changeName", userId: gina.id, name: "x".repeat(81) }), 400, /80 Zeichen/);
  await refusal(command(admin, { action: "admin.changeName", userId: gina.id, name: "Gina\nAdmin" }), 400, /Steuerzeichen/);
  await refusal(command(admin, { action: "admin.changeName", userId: gina.id, name: "Gina\u0007" }), 400, /Steuerzeichen/);
  await refusal(command(admin, { action: "admin.changeName", userId: gina.id, name: "Gina" }), 400, /schon der Name/);
  await refusal(command(admin, { action: "admin.changeName", userId: id(), name: "Gina" }), 404, /nicht gefunden/);
  assert.equal(await nameOf(gina.id), "Gina");
  assert.equal((await notes(gina.id)).length, 0);
  // 80 characters and emoji with joiners are fine.
  assert.equal(parseDisplayName("x".repeat(80), "de").length, 80);
  assert.equal(parseDisplayName("Gina 👩‍💻", "en"), "Gina 👩‍💻");
  assert.throws(() => parseDisplayName("a\u2028b", "en"), /control characters/);
  // One's own name follows the same rules.
  await assert.rejects(updateLocalProfile(gina.id, { name: "Gina\tB" }, "de"), /Steuerzeichen/);
  await assert.rejects(updateLocalProfile(gina.id, { name: "" }, "en"), /Please enter a name/);
});
