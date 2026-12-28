// Administration → Benutzer → "Konto erstellen" (#433, modules/admin/account-create.ts):
// only administrators, the checks of sign-up, a link to set the password
// (by e-mail or to hand over), once and for seven days, the workspace
// option and the activity log.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-account-create-"));
process.env.APP_URL = "https://flowplan.example.test";
delete process.env.SMTP_HOST;
delete process.env.OIDC_ISSUER;
delete process.env.FLOWPLAN_LOCAL_LOGIN;
const { id, one, all, run } = await import("../modules/platform/db");
function checkResult<S extends z.ZodType>(result: Awaited<ReturnType<typeof command>>, schema: S): asserts result is z.input<S> {
  schema.parse(result);
}

const { command } = await import("../modules/api/api");
const { identityFromToken } = await import("../modules/auth/auth");
const { HttpError } = await import("../modules/platform/http-error");
const mail = await import("../modules/notifications/mail");
const local = await import("../modules/auth/local-auth");
const create = await import("../modules/admin/account-create");
const { instanceSettings } = await import("../modules/instance/instance-settings");
const { enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected: content outside of a request in German, not in the default language.
enterContentLocale("de");

const sent: { to: string; subject: string; text: string }[] = [];
mail.setMailSender(async (m) => {
  sent.push(m);
  return undefined;
});
const withMail = () => {
  process.env.SMTP_HOST = "smtp.example.test";
  process.env.SMTP_FROM = "Flowplan <flowplan@example.test>";
};
const withoutMail = () => delete process.env.SMTP_HOST;
const tokenOf = (url: string) => new URL(url).searchParams.get("token")!;

async function account(name: string, admin = false) {
  const uid = id();
  const email = `${name.toLowerCase()}@example.test`;
  await run("INSERT INTO users(id,subject,name,email,email_verified) VALUES(?,?,?,?,1)", uid, `local:${uid}`, name, email);
  await run(
    "INSERT INTO local_accounts(user_id,email,password_hash,is_admin,email_verified,verify_required,created_at) VALUES(?,?,?,?,1,0,?)",
    uid,
    email,
    await local.hashPassword("a-long-password"),
    admin ? 1 : 0,
    Date.now(),
  );
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  const identity = (await identityFromToken(token))!;
  return { ...identity, isAdmin: admin };
}
const status = async <T>(fn: () => Promise<T>) => {
  try {
    await fn();
    return 200;
  } catch (error) {
    if (error instanceof HttpError) return error.status;
    throw error;
  }
};
const accountLink = z.object({ mailed: z.boolean(), url: z.string().optional() });
const createdAccount = accountLink.extend({ userId: z.string(), email: z.string(), workspaceId: z.string().optional() });
const createAccount = async (by: Identity, body: { name: string; email: string; role?: string; workspace?: string | null; confirmed?: unknown }) => {
  const result = await command(by, { action: "admin.createAccount", ...body });
  checkResult(result, createdAccount);
  return result;
};

const admin = await account("Admin", true);
const member = await account("Member");

test("sign-ups stay closed: creating an account does not depend on them", async () => {
  assert.equal((await instanceSettings()).allowSignup, false);
});

test("only administrators create accounts – never through an API token", async () => {
  const body = { name: "Nope", email: "nope@example.test" };
  assert.equal(await status(() => createAccount(member, body)), 403);
  assert.equal(await status(() => createAccount({ ...admin, apiScope: "write" }, body)), 403);
  assert.equal(await status(() => command(member, { action: "admin.accountLink", userId: admin.id })), 403);
  assert.equal(await one("SELECT 1 FROM users WHERE email='nope@example.test'"), undefined);
});

test("without e-mail the link comes back; it sets the password once, signs in and leaves the address unconfirmed", async () => {
  withoutMail();
  const created = await createAccount(admin, { name: "Grace Hopper", email: " Grace@Example.TEST ", role: "member" });
  assert.equal(created.email, "grace@example.test");
  assert.equal(created.mailed, false);
  assert.match(created.url!, /^https:\/\/flowplan\.example\.test\/welcome\?token=/);
  const row = (await one<{ password_hash: string; is_admin: number; email_verified: number; verify_required: number }>("SELECT * FROM local_accounts WHERE user_id=?", created.userId))!;
  assert.deepEqual([row.password_hash, row.is_admin, row.email_verified, row.verify_required], ["", 0, 0, 0]);
  // Listed as invited until the password is set.
  assert.equal((await local.localAccountInfo())[created.userId].invited, true);
  // No password: no sign-in with any.
  await assert.rejects(local.passwordLogin({ email: "grace@example.test", password: "" }, "", "en"));
  const token = tokenOf(created.url!);
  assert.deepEqual(await create.welcomeAccount(token), { name: "Grace Hopper", email: "grace@example.test" });
  // Too short: the link stays usable.
  await assert.rejects(create.acceptWelcome({ token, password: "short" }, "en"), /at least 10/);
  const accepted = await create.acceptWelcome({ token, password: "graces-own-password" }, "en");
  assert.equal(accepted.userId, created.userId);
  assert.deepEqual(accepted.groups, []);
  const login = await local.passwordLogin({ email: "grace@example.test", password: "graces-own-password" }, "", "en");
  assert.equal(login.userId, created.userId);
  // Once only.
  await assert.rejects(create.acceptWelcome({ token, password: "another-password" }, "en"), /expired or was used/);
  assert.equal(await create.welcomeAccount(token), null);
  // Handed over: the address is not proven.
  assert.equal((await one<{ email_verified: number }>("SELECT email_verified FROM local_accounts WHERE user_id=?", created.userId))!.email_verified, 0);
  assert.equal((await local.localAccountInfo())[created.userId].invited, false);
});

test("the route signs the person in right after the password (source guard)", () => {
  const route = readFileSync(join(import.meta.dirname, "../app/api/auth/[action]/handler.ts"), "utf8");
  const at = route.indexOf('if (action === "welcome") {');
  assert.ok(at > 0);
  assert.match(route.slice(at, at + 700), /acceptWelcome\(input, locale\)[\s\S]*refuseSsoOnly[\s\S]*afterPassword[\s\S]*signIn\(userId, groups/);
});

test("the link is valid for seven days; a new one replaces the previous one", async () => {
  withoutMail();
  const created = await createAccount(admin, { name: "Late", email: "late@example.test" });
  const first = tokenOf(created.url!);
  const again = await command(admin, { action: "admin.accountLink", userId: created.userId });
  checkResult(again, accountLink.required());
  assert.equal(again.mailed, false);
  const second = tokenOf(again.url);
  await assert.rejects(create.acceptWelcome({ token: first, password: "a-long-password" }, "en"), /expired or was used/);
  // Eight days later the new one has expired too.
  const later = Date.now() + 8 * 86_400_000;
  await assert.rejects(create.acceptWelcome({ token: second, password: "a-long-password" }, "en", later), /expired or was used/);
  assert.equal(await create.welcomeAccount(second, later), null);
  // Six days on it still works.
  await create.acceptWelcome({ token: second, password: "a-long-password" }, "en", Date.now() + 6 * 86_400_000);
  // Signed up now: no more account links, the reset link is for that.
  assert.equal(await status(() => command(admin, { action: "admin.accountLink", userId: created.userId })), 409);
});

test("an address that has an account is refused, in any case and any way of signing in", async () => {
  withoutMail();
  assert.equal(await status(() => createAccount(admin, { name: "Again", email: "MEMBER@example.test" })), 409);
  const sso = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", sso, `https://idp|${sso}`, "Sso", "sso.person@example.test");
  assert.equal(await status(() => createAccount(admin, { name: "Sso", email: "Sso.Person@example.test" })), 409);
  // The checks of sign-up.
  assert.equal(await status(() => createAccount(admin, { name: "", email: "x@example.test" })), 400);
  assert.equal(await status(() => createAccount(admin, { name: "X", email: "not-an-address" })), 400);
  assert.equal(await status(() => createAccount(admin, { name: "X", email: "x@example.test", role: "owner" })), 400);
});

test("with e-mail the link goes out, and opening it confirms the address", async () => {
  withMail();
  sent.length = 0;
  // An invitation waiting for the address follows once it is confirmed.
  const team = id();
  await run("INSERT INTO workspaces(id,name,created_by) VALUES(?,?,?)", team, "Team", admin.id);
  await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", team, admin.id, "owner");
  await run("INSERT INTO invites(id,workspace_id,email,role,created_by,guest,created_at,token) VALUES(?,?,?,?,?,0,?,?)", id(), team, "ada@example.test", "editor", admin.id, Date.now(), randomBytes(16).toString("hex"));
  const created = await createAccount(admin, { name: "Ada", email: "ada@example.test", role: "admin" });
  assert.equal(created.mailed, true);
  assert.equal(created.url, undefined);
  await mail.flushMailQueue();
  const message = sent.find((m) => m.to === "ada@example.test")!;
  assert.ok(message, "an e-mail went out");
  assert.match(message.subject, /account was created|Konto wurde erstellt/);
  assert.match(message.text, /7/);
  const link = message.text.match(/https:\/\/\S+/)![0];
  assert.match(link, /\/welcome\?token=/);
  const accepted = await create.acceptWelcome({ token: tokenOf(link), password: "adas-own-password" }, "en");
  // In the language Flowplan knows the administrator by, not the request's.
  const { withContentLocale } = await import("../modules/platform/content-locale");
  for (const [locale, name, subject] of [["de", "Cleo", /Konto wurde erstellt/], [null, "Dean", /account was created/]] as const) {
    await run("UPDATE users SET locale=? WHERE id=?", locale, admin.id);
    await withContentLocale("en", () => createAccount(admin, { name, email: `${name.toLowerCase()}@example.test` }));
    await mail.flushMailQueue();
    assert.match(sent.find((m) => m.to === `${name.toLowerCase()}@example.test`)!.subject, subject);
  }
  // Created as an administrator.
  assert.equal(accepted.groups.length, 1);
  assert.equal((await one<{ email_verified: number }>("SELECT email_verified FROM local_accounts WHERE user_id=?", created.userId))!.email_verified, 1);
  assert.equal((await one<{ email_verified: number }>("SELECT email_verified FROM users WHERE id=?", created.userId))!.email_verified, 1);
  assert.ok(await one("SELECT 1 FROM members WHERE workspace_id=? AND user_id=?", team, created.userId), "the invitation was taken");
  // Resending for an account waiting with e-mail sends a new one.
  const other = await createAccount(admin, { name: "Bob", email: "bob@example.test" });
  await mail.flushMailQueue();
  const firstLink = sent.find((m) => m.to === "bob@example.test")!.text.match(/https:\/\/\S+/)![0];
  sent.length = 0;
  const again = await command(admin, { action: "admin.accountLink", userId: other.userId });
  checkResult(again, accountLink);
  assert.deepEqual([again.mailed, again.url], [true, undefined]);
  await mail.flushMailQueue();
  assert.equal(sent.filter((m) => m.to === "bob@example.test").length, 1);
  // The first e-mail's link stopped working.
  await assert.rejects(create.acceptWelcome({ token: tokenOf(firstLink), password: "a-long-password" }, "en"), /expired or was used/);
  withoutMail();
});

test("the workspace option creates the person's own workspace with the starter pages", async () => {
  withoutMail();
  const created = await createAccount(admin, { name: "Lin", email: "lin@example.test", workspace: "Lins Arbeitsbereich" });
  assert.ok(created.workspaceId);
  const ws = (await one<{ name: string; created_by: string }>("SELECT name,created_by FROM workspaces WHERE id=?", created.workspaceId))!;
  assert.deepEqual(ws, { name: "Lins Arbeitsbereich", created_by: created.userId });
  assert.equal((await one<{ role: string }>("SELECT role FROM members WHERE workspace_id=? AND user_id=?", created.workspaceId, created.userId))!.role, "owner");
  assert.ok((await all("SELECT 1 FROM pages WHERE workspace_id=?", created.workspaceId)).length > 0, "starter pages");
  // Without the option: no workspace yet (the first sign-in gives one).
  const bare = await createAccount(admin, { name: "Bare", email: "bare@example.test", workspace: null });
  assert.equal(bare.workspaceId, undefined);
  assert.equal(await one("SELECT 1 FROM members WHERE user_id=?", bare.userId), undefined);
});

test("the activity log records the new account with its address", async () => {
  withoutMail();
  const created = await createAccount(admin, { name: "Logged", email: "logged@example.test" });
  const entries = await all<{ actor_id: string; resource_id: string; detail: string }>("SELECT actor_id,resource_id,detail FROM audit WHERE action='admin.createAccount' AND resource_id=?", created.userId);
  assert.deepEqual(entries, [{ actor_id: admin.id, resource_id: created.userId, detail: "logged@example.test" }]);
});

test("not offered while password sign-in is off (SSO only)", async () => {
  process.env.FLOWPLAN_LOCAL_LOGIN = "false";
  try {
    assert.equal(await status(() => createAccount(admin, { name: "Off", email: "off@example.test" })), 409);
    assert.equal(await one("SELECT 1 FROM users WHERE email='off@example.test'"), undefined);
  } finally {
    delete process.env.FLOWPLAN_LOCAL_LOGIN;
  }
});

test("a blocked account's link no longer works", async () => {
  withoutMail();
  const created = await createAccount(admin, { name: "Blocked", email: "blocked@example.test" });
  await run("UPDATE users SET disabled=1 WHERE id=?", created.userId);
  assert.equal(await create.welcomeAccount(tokenOf(created.url!)), null);
  await assert.rejects(create.acceptWelcome({ token: tokenOf(created.url!), password: "a-long-password" }, "en"), /expired or was used/);
});

// #1600: the administrator vouches for the address, at creation or later.
const verified = async (uid: string) => {
  const row = (await one<{ local: number; users: number }>("SELECT a.email_verified local,u.email_verified users FROM users u JOIN local_accounts a ON a.user_id=u.id WHERE u.id=?", uid))!;
  return [Number(row.local), Number(row.users)];
};
async function invited(email: string) {
  const team = id();
  await run("INSERT INTO workspaces(id,name,created_by) VALUES(?,?,?)", team, "Team", admin.id);
  await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", team, admin.id, "owner");
  await run("INSERT INTO invites(id,workspace_id,email,role,created_by,guest,created_at,token) VALUES(?,?,?,?,?,0,?,?)", id(), team, email, "editor", admin.id, Date.now(), randomBytes(16).toString("hex"));
  return async (uid: string) => !!(await one("SELECT 1 FROM members WHERE workspace_id=? AND user_id=?", team, uid));
}
const confirmations = async (uid: string) => await all<{ actor_id: string; detail: string }>("SELECT actor_id,detail FROM audit WHERE action='admin.confirmEmail' AND resource_id=?", uid);

test("created with a confirmed address: both columns, the waiting invitation and the activity log", async () => {
  withoutMail();
  const joined = await invited("vera@example.test");
  const created = await createAccount(admin, { name: "Vera", email: "Vera@example.test", confirmed: true });
  assert.deepEqual(await verified(created.userId), [1, 1]);
  assert.equal(await joined(created.userId), true);
  assert.deepEqual(await confirmations(created.userId), [{ actor_id: admin.id, detail: "vera@example.test" }]);
  // Only a boolean counts; not sent or false: unconfirmed.
  assert.equal(await status(() => createAccount(admin, { name: "X", email: "text@example.test", confirmed: "yes" })), 400);
  const not = await createAccount(admin, { name: "Nora", email: "nora@example.test", confirmed: false });
  assert.deepEqual(await verified(not.userId), [0, 0]);
  assert.deepEqual(await confirmations(not.userId), []);
});

test("marked as confirmed later: administrators only, invitations follow, logged once with the address", async () => {
  withoutMail();
  const joined = await invited("omar@example.test");
  const { userId } = await createAccount(admin, { name: "Omar", email: "omar@example.test" });
  assert.equal(await status(() => command(member, { action: "admin.confirmEmail", userId })), 403);
  assert.equal(await status(() => command({ ...admin, apiScope: "write" } as Identity, { action: "admin.confirmEmail", userId })), 403);
  assert.deepEqual(await verified(userId), [0, 0]);
  assert.equal(await joined(userId), false);
  await command(admin, { action: "admin.confirmEmail", userId });
  assert.deepEqual(await verified(userId), [1, 1]);
  assert.equal(await joined(userId), true);
  await command(admin, { action: "admin.confirmEmail", userId });
  assert.deepEqual(await confirmations(userId), [{ actor_id: admin.id, detail: "omar@example.test" }]);
});

test("the address of an SSO account is the provider's to confirm", async () => {
  const sso = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", sso, `https://idp|${sso}`, "Sso", "sso.only@example.test");
  assert.equal(await status(() => command(admin, { action: "admin.confirmEmail", userId: sso })), 400);
  assert.equal((await one<{ email_verified: number }>("SELECT email_verified FROM users WHERE id=?", sso))!.email_verified, 0);
});
