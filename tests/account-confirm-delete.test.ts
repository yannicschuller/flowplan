import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-accounts-"));
process.env.APP_URL = "https://flowplan.test";
const { one, all, run } = await import("../modules/platform/db");
const { register, passwordLogin, verifyEmail, resendVerification, AccountExists } = await import("../modules/auth/local-auth");
const { saveInstanceSettings, instanceSettings } = await import("../modules/instance/instance-settings");
function checkResult<S extends z.ZodType>(result: Awaited<ReturnType<typeof command>>, schema: S): asserts result is z.input<S> {
  schema.parse(result);
}

const { command } = await import("../modules/api/api");
const { deletionPlan, ownDeletionPlan, deleteOwnAccount } = await import("../modules/auth/account-deletion");

const mails = async () => await all<{ recipient: string; text: string }>("SELECT recipient,text FROM mail_queue ORDER BY seq");
const linkIn = (text: string) => /verify\?token=([A-Za-z0-9_-]+)/.exec(text)?.[1] || "";
const identity = (id: string, isAdmin = false) => ({ id, name: "x", email: "x", groups: [], isAdmin, disabled: 0, created_at: "" });

test("the first account and instances without e-mail start right away", async () => {
  delete process.env.SMTP_HOST;
  const first = await register({ name: "Admin", email: "admin@example.test", password: "a-long-password" }, "de");
  assert.equal(first.pending, false);
  await saveInstanceSettings({ ...(await instanceSettings()), allowSignup: true });
  const noMail = await register({ name: "Ohne Mail", email: "nomail@example.test", password: "a-long-password" }, "de");
  assert.equal(noMail.pending, false);
  assert.ok(await passwordLogin({ email: "nomail@example.test", password: "a-long-password" }, "1.1.1.1", "de"));
});

test("with e-mail set up, a new account confirms its address before signing in", async () => {
  process.env.SMTP_HOST = "smtp.example.test";
  const result = await register({ name: "Lena", email: "lena@example.test", password: "a-long-password" }, "de");
  assert.equal(result.pending, true);
  const sent = (await mails()).filter((m) => m.recipient === "lena@example.test");
  assert.equal(sent.length, 1);
  await assert.rejects(passwordLogin({ email: "lena@example.test", password: "a-long-password" }, "1.1.1.2", "de"), /bestätige zuerst/);
  // No second mail within five minutes, neither by signing in nor by asking again.
  await resendVerification({ email: "lena@example.test" }, "de");
  assert.equal((await mails()).filter((m) => m.recipient === "lena@example.test").length, 1);
  assert.equal(await verifyEmail("wrong-token"), null);
  assert.deepEqual(await verifyEmail(linkIn(sent[0].text), result.user.id), { userId: result.user.id });
  assert.ok(await passwordLogin({ email: "lena@example.test", password: "a-long-password" }, "1.1.1.2", "de"));
  // Signing up again with the address does not reveal the account: the
  // sign-up page answers as usual (AccountExists.noted), Lena gets a note.
  await assert.rejects(
    register({ name: "Fake", email: "lena@example.test", password: "another-long-password" }, "de"),
    (e) => e instanceof AccountExists && e.noted && e.email === "lena@example.test",
  );
  assert.equal((await mails()).filter((m) => m.recipient === "lena@example.test").length, 2);
  assert.match((await mails()).filter((m) => m.recipient === "lena@example.test")[1].text, /Es gibt schon eines/);
  // Without e-mail nobody stays locked out.
  const other = await register({ name: "Tom", email: "tom@example.test", password: "a-long-password" }, "de");
  assert.equal(other.pending, true);
  delete process.env.SMTP_HOST;
  assert.ok(await passwordLogin({ email: "tom@example.test", password: "a-long-password" }, "1.1.1.3", "de"));
  // Admins can confirm by hand.
  process.env.SMTP_HOST = "smtp.example.test";
  const admin = (await one<{ id: string }>("SELECT user_id id FROM local_accounts WHERE email='admin@example.test'"))!.id;
  await command(identity(admin, true), { action: "admin.confirmEmail", userId: other.user.id });
  assert.ok(await passwordLogin({ email: "tom@example.test", password: "a-long-password" }, "1.1.1.3", "de"));
  delete process.env.SMTP_HOST;
});

test("deleting an account: only after deactivating; own workspaces go, shared ones stay with a new owner", async () => {
  const admin = (await one<{ id: string }>("SELECT user_id id FROM local_accounts WHERE email='admin@example.test'"))!.id;
  const leaving = (await register({ name: "Weg", email: "weg@example.test", password: "a-long-password" }, "de")).user.id;
  const staying = (await register({ name: "Bleibt", email: "bleibt@example.test", password: "a-long-password" }, "de")).user.id;
  const own = createdResult(await command(identity(leaving), { action: "workspace.create", name: "Nur meins" })).id;
  const shared = createdResult(await command(identity(leaving), { action: "workspace.create", name: "Gemeinsam" })).id;
  await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,'editor')", shared, staying);
  // A workspace shared only with deactivated accounts is kept for them:
  // they may be enabled again and must find it.
  const paused = (await register({ name: "Pause", email: "pause@example.test", password: "a-long-password" }, "de")).user.id;
  const resting = createdResult(await command(identity(leaving), { action: "workspace.create", name: "Mit Pausierten" })).id;
  await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,'editor'),(?,?,'viewer')", resting, paused, resting, staying);
  await run("UPDATE users SET disabled=1 WHERE id IN (?,?)", paused, staying);
  const plan = await deletionPlan(leaving);
  assert.deepEqual(plan.removed.map((w) => w.name).sort(), ["Nur meins"]);
  assert.deepEqual(plan.handedOver, []);
  const byName = <T extends { name: string }>(list: T[]) => [...list].sort((a, b) => a.name.localeCompare(b.name));
  assert.deepEqual(byName(plan.kept), [
    { id: shared, name: "Gemeinsam", disabled: 1 },
    { id: resting, name: "Mit Pausierten", disabled: 2 },
  ]);
  // One active member suffices: then the workspace is handed over as usual.
  await run("UPDATE users SET disabled=0 WHERE id=?", staying);
  const active = await deletionPlan(leaving);
  assert.deepEqual(byName(active.handedOver), [
    { id: shared, name: "Gemeinsam", to: "Bleibt" },
    { id: resting, name: "Mit Pausierten", to: "Bleibt" },
  ]);
  assert.deepEqual(active.kept, []);
  await run("UPDATE users SET disabled=1 WHERE id=?", staying);
  await assert.rejects(async () => await command(identity(admin, true), { action: "admin.deleteUser", userId: leaving }), /zuerst deaktivieren/);
  await assert.rejects(async () => await command(identity(leaving), { action: "admin.deleteUser", userId: leaving }));
  await run("UPDATE users SET disabled=1 WHERE id=?", leaving);
  await command(identity(admin, true), { action: "admin.deleteUser", userId: leaving });
  assert.equal(await one("SELECT 1 FROM workspaces WHERE id=?", own), undefined);
  // Kept, with the longest-standing deactivated editor as owner.
  assert.ok(await one("SELECT 1 FROM workspaces WHERE id=?", resting));
  assert.equal((await one<{ role: string }>("SELECT role FROM members WHERE workspace_id=? AND user_id=?", resting, paused))?.role, "owner");
  assert.equal((await one<{ role: string }>("SELECT role FROM members WHERE workspace_id=? AND user_id=?", resting, staying))?.role, "viewer");
  assert.ok(await one("SELECT 1 FROM workspaces WHERE id=?", shared));
  assert.equal((await one<{ role: string }>("SELECT role FROM members WHERE workspace_id=? AND user_id=?", shared, staying))?.role, "owner");
  await run("UPDATE users SET disabled=0 WHERE id IN (?,?)", paused, staying);
  assert.equal(await one("SELECT 1 FROM local_accounts WHERE user_id=?", leaving), undefined);
  const rest = await one<{ name: string; email: string }>("SELECT name,email FROM users WHERE id=?", leaving);
  // Gone, or an empty shell where it is still named as author.
  assert.ok(!rest || (rest.name === "Gelöschtes Konto" && rest.email === ""));
  // Not oneself, and never the last admin.
  await assert.rejects(async () => await command(identity(admin, true), { action: "admin.deleteUser", userId: admin }), /eigene Konto/);
});

test("people delete their own account: plan first, confirmation, a chosen successor", async () => {
  const me = (await register({ name: "Selbst", email: "selbst@example.test", password: "a-long-password" }, "de")).user.id;
  const editor = (await register({ name: "Redakteur", email: "red@example.test", password: "a-long-password" }, "de")).user.id;
  const viewer = (await register({ name: "Leserin", email: "les@example.test", password: "a-long-password" }, "de")).user.id;
  const solo = createdResult(await command(identity(me), { action: "workspace.create", name: "Solo" })).id;
  const team = createdResult(await command(identity(me), { action: "workspace.create", name: "Team" })).id;
  await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,'editor'),(?,?,'viewer')", team, editor, team, viewer);
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES('self-session',?,'[]',?)", me, Date.now() + 60_000);
  const plan = await command(identity(me), { action: "account.deletePlan" });
  checkResult(plan, z.object({
    refusal: z.string().optional(),
    removed: z.array(z.object({ name: z.string() })),
    handedOver: z.array(z.object({ toId: z.string(), candidates: z.array(z.object({ id: z.string() })) })),
    confirm: z.object({ kind: z.string() }),
  }));
  assert.equal(plan.refusal, undefined);
  assert.deepEqual(plan.removed.map((w) => w.name), ["Solo"]);
  assert.equal(plan.handedOver.length, 1);
  assert.equal(plan.handedOver[0].toId, editor);
  assert.deepEqual(plan.handedOver[0].candidates.map((c) => c.id), [editor, viewer]);
  assert.equal(plan.confirm.kind, "password");
  // An account with a password is deleted only after the password check
  // (/api/auth/account-delete); the bare command is refused.
  await assert.rejects(async () => await command(identity(me), { action: "account.delete", confirm: "selbst@example.test", successors: { [team]: viewer } }), /Passwort/);
  // Wrong confirmation, a successor who is not a member, API tokens: refused.
  await assert.rejects(async () => await deleteOwnAccount(identity(me), { confirm: "jemand@example.test" }, true), /Bestätigung stimmt nicht/);
  await assert.rejects(
    async () => await deleteOwnAccount(identity(me), { confirm: "selbst@example.test", successors: { [team]: me } }, true),
    /neuen Eigentümer/,
  );
  await assert.rejects(async () => await deleteOwnAccount({ ...identity(me), apiScope: "write" }, { confirm: "selbst@example.test" }, true));
  assert.ok(await one("SELECT 1 FROM users WHERE id=? AND email='selbst@example.test'", me));
  await deleteOwnAccount(identity(me), { confirm: " Selbst@Example.test ", successors: { [team]: viewer } }, true);
  assert.equal(await one("SELECT 1 FROM workspaces WHERE id=?", solo), undefined);
  assert.equal((await one<{ role: string }>("SELECT role FROM members WHERE workspace_id=? AND user_id=?", team, viewer))?.role, "owner");
  assert.equal((await one<{ role: string }>("SELECT role FROM members WHERE workspace_id=? AND user_id=?", team, editor))?.role, "editor");
  assert.equal(await one("SELECT 1 FROM sessions WHERE user_id=?", me), undefined);
  assert.equal(await one("SELECT 1 FROM local_accounts WHERE user_id=?", me), undefined);
  assert.ok(await one<{ action: string }>("SELECT action FROM audit WHERE actor_id=? AND action='account.delete'", me));
});

test("own deletion is refused for the last admin, demos and workspaces nobody can take over", async () => {
  const admin = (await one<{ id: string }>("SELECT user_id id FROM local_accounts WHERE email='admin@example.test'"))!.id;
  const adminPlan = await ownDeletionPlan(identity(admin, true));
  assert.match(adminPlan.refusal || "", /letzte Admin-Konto/);
  await assert.rejects(async () => await deleteOwnAccount(identity(admin, true), { confirm: "admin@example.test" }, true), /letzte Admin-Konto/);
  assert.ok(await one("SELECT 1 FROM users WHERE id=?", admin));

  const demo = { ...identity(admin), demo: true };
  assert.match((await ownDeletionPlan(demo)).refusal || "", /Demo-Konten/);
  await assert.rejects(async () => await command(demo, { action: "account.delete", confirm: "x" }), /Demo/);

  const stuck = (await register({ name: "Fest", email: "fest@example.test", password: "a-long-password" }, "de")).user.id;
  const gone = (await register({ name: "Inaktiv", email: "inaktiv@example.test", password: "a-long-password" }, "de")).user.id;
  const shared = createdResult(await command(identity(stuck), { action: "workspace.create", name: "Mit Inaktiven" })).id;
  await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,'editor')", shared, gone);
  await run("UPDATE users SET disabled=1 WHERE id=?", gone);
  const plan = await ownDeletionPlan(identity(stuck));
  assert.deepEqual(plan.removed, []);
  assert.deepEqual(plan.kept.map((w) => w.name), ["Mit Inaktiven"]);
  assert.deepEqual(plan.blocked.map((w) => w.name), ["Mit Inaktiven"]);
  assert.match(plan.refusal || "", /„Mit Inaktiven“ hat außer dir nur deaktivierte Mitglieder/);
  await assert.rejects(async () => await deleteOwnAccount(identity(stuck), { confirm: "fest@example.test" }, true), /deaktivierte Mitglieder/);
  assert.ok(await one("SELECT 1 FROM workspaces WHERE id=?", shared));
});
