// Dormant accounts (modules/auth/dormant-accounts.ts): the inactivity check marks
// them 'inactive', administrators 'admin'; a sign-in with the right
// credentials sends a one-time reactivation link instead of a session,
// SSO wakes them up at once, without e-mail the administrators can be
// asked, and the e-mails before a deletion carry a "Konto behalten" link.
// A locked account never opens by any of these.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-dormant-"));
process.env.APP_URL = "https://flowplan.example.test";
delete process.env.SMTP_HOST;
delete process.env.OIDC_ISSUER;
delete process.env.FLOWPLAN_LOCAL_LOGIN;
delete process.env.LDAP_URL;
const { id, one, all, run } = await import("../modules/platform/db");
const { HttpError } = await import("../modules/platform/http-error");
const local = await import("../modules/auth/local-auth");
const dormant = await import("../modules/auth/dormant-accounts");
const { disableInactiveAccounts, deleteInactiveAccounts } = await import("../modules/auth/inactive-accounts");
const { setUserDisabled } = await import("../modules/auth/account-deletion");
const { saveInstanceSettings } = await import("../modules/instance/instance-settings");
const { knownAccount } = await import("../modules/auth/oidc-link");
const { completeSignIn, pendingToken } = await import("../modules/auth/two-factor");
const { runDataSteps, DISABLED_REASON_STEP } = await import("../modules/api/data-steps");
const { enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected: content outside of a request in German, not in the default language.
enterContentLocale("de");

const DAY = 86400_000;
const PASSWORD = "a-long-password";
const withMail = () => {
  process.env.SMTP_HOST = "smtp.example.test";
  process.env.SMTP_FROM = "Flowplan <flowplan@example.test>";
};
const withoutMail = () => delete process.env.SMTP_HOST;
const mails = async () => await all<{ recipient: string; subject: string; text: string }>("SELECT recipient,subject,text FROM mail_queue ORDER BY seq");
const linkIn = (text: string) => text.match(/https:\/\/\S+/)![0];
const tokenOf = (url: string) => new URL(url).searchParams.get("token")!;
const state = async (userId: string) => (await one<{ disabled: number; disabled_reason: string | null }>("SELECT disabled,disabled_reason FROM users WHERE id=?", userId))!;
const sessions = async (userId: string) => Number((await one<{ n: number }>("SELECT COUNT(*) n FROM sessions WHERE user_id=?", userId))!.n);

// An account with e-mail and password, last signed in `away` days ago.
async function account(name: string, away = 0, admin = false) {
  const uid = id();
  const email = `${name.toLowerCase()}@example.test`;
  await run(
    "INSERT INTO users(id,subject,name,email,email_verified,created_at,last_login_at,locale) VALUES(?,?,?,?,1,'2025-01-01 00:00:00',?,'de')",
    uid,
    `local:${uid}`,
    name,
    email,
    Date.now() - away * DAY,
  );
  await run(
    "INSERT INTO local_accounts(user_id,email,password_hash,is_admin,email_verified,verify_required,created_at) VALUES(?,?,?,?,1,0,?)",
    uid,
    email,
    await local.hashPassword(PASSWORD),
    admin ? 1 : 0,
    Date.now(),
  );
  return { uid, email };
}
const refusal = async <T>(fn: () => Promise<T>) => {
  try {
    await fn();
  } catch (error) {
    if (error instanceof HttpError) return { status: error.status, message: error.message };
    throw error;
  }
  return null;
};

const admin = await account("Admin", 0, true);

test("accounts disabled before the reason existed count as locked", async () => {
  const old = await account("Olga");
  await run("UPDATE users SET disabled=1,disabled_reason=NULL WHERE id=?", old.uid);
  await run("DELETE FROM data_migrations WHERE name=?", DISABLED_REASON_STEP);
  await runDataSteps([DISABLED_REASON_STEP]);
  assert.equal((await state(old.uid)).disabled_reason, "admin");
  assert.equal((await state(admin.uid)).disabled_reason, null, "enabled accounts keep no reason");
  // Even without the step, NULL is no dormant account.
  assert.equal(dormant.isDormant({ disabled: 1, disabled_reason: null }), false);
  assert.equal(dormant.lockedOut({ disabled: 1, disabled_reason: null }), true);
});

test("the inactivity check marks the account dormant, an administrator locked", async () => {
  const away = await account("Rudi", 100);
  const blocked = await account("Lars");
  await saveInstanceSettings({ inactiveDays: 30 });
  try {
    assert.ok((await disableInactiveAccounts()).includes(away.uid));
  } finally {
    await saveInstanceSettings({ inactiveDays: null });
  }
  assert.deepEqual(await state(away.uid), { disabled: 1, disabled_reason: "inactive" });
  await setUserDisabled(blocked.uid, true);
  assert.deepEqual(await state(blocked.uid), { disabled: 1, disabled_reason: "admin" });
  await setUserDisabled(blocked.uid, false);
  assert.deepEqual(await state(blocked.uid), { disabled: 0, disabled_reason: null });
  // Enabled by an admin (or woken up): the days without use count from now,
  // the next check does not disable it again at once.
  await setUserDisabled(away.uid, false);
  await saveInstanceSettings({ inactiveDays: 30 });
  try {
    assert.ok(!(await disableInactiveAccounts()).includes(away.uid));
  } finally {
    await saveInstanceSettings({ inactiveDays: null });
  }
  // The demo and the deleted placeholder lock for good.
  const demo = readFileSync(join(import.meta.dirname, "../modules/auth/demo.ts"), "utf8");
  assert.match(demo, /disabled: 1, disabled_reason: "admin"/);
});

test("a dormant account: the right password sends a link, never a session; a wrong one reveals nothing", async () => {
  withMail();
  try {
    const nora = await account("Nora", 200);
    await run("UPDATE users SET disabled=1,disabled_reason='inactive' WHERE id=?", nora.uid);
    const before = (await mails()).length;
    // Wrong password: the usual answer, as for any account (or none).
    const wrong = await refusal(() => local.passwordLogin({ email: nora.email, password: "not-the-password" }, "203.0.113.7", "de"));
    const nobody = await refusal(() => local.passwordLogin({ email: "nobody@example.test", password: "not-the-password" }, "203.0.113.7", "de"));
    assert.deepEqual(wrong, nobody);
    assert.equal(wrong?.status, 401);
    assert.equal((await mails()).length, before, "no mail for a wrong password");
    // Right password: the sign-in goes on – the route then asks dormantSignIn.
    const { userId } = await local.passwordLogin({ email: nora.email, password: PASSWORD }, "203.0.113.7", "de");
    assert.equal(userId, nora.uid);
    const answer = await dormant.dormantSignIn(userId, "de");
    assert.equal(dormant.maskEmail("jonathan@example.org"), "jo•••@example.org");
    assert.equal(answer.status, 403);
    assert.deepEqual(answer.answer, { dormant: "mail" });
    assert.match(answer.message, /Dein Konto ruht, weil du dich länger nicht angemeldet hast\. Wir haben dir einen Link an n•••@example\.test geschickt/);
    assert.equal(await sessions(nora.uid), 0);
    const mail = (await mails()).at(-1)!;
    assert.equal(mail.recipient, nora.email);
    assert.match(mail.subject, /wieder aktivieren/);
    const url = linkIn(mail.text);
    assert.match(url, /^https:\/\/flowplan\.example\.test\/reactivate\?token=[A-Za-z0-9_-]{43}$/);
    // Signing in again at once sends no second mail (the link still works).
    await dormant.dormantSignIn(userId, "en");
    assert.equal((await mails()).length, before + 1);
    // The token is kept only as a hash.
    assert.equal(await one("SELECT 1 FROM auth_tokens WHERE id=?", tokenOf(url)), undefined);
    // The link wakes the account up once.
    assert.deepEqual(await dormant.useAccountLink(tokenOf(url), "de"), { kept: false, reactivated: true });
    assert.deepEqual(await state(nora.uid), { disabled: 0, disabled_reason: null });
    assert.ok((await one<{ a: number | null }>("SELECT last_active_at a FROM users WHERE id=?", nora.uid))!.a! > Date.now() - 60_000);
    assert.ok(await one("SELECT 1 FROM audit WHERE action='user.reactivated' AND resource_id=? AND detail='link'", nora.uid));
    assert.equal((await refusal(() => dormant.useAccountLink(tokenOf(url), "de")))?.status, 400, "once");
    // Now it signs in as usual.
    await local.passwordLogin({ email: nora.email, password: PASSWORD }, "203.0.113.7", "de");
  } finally {
    withoutMail();
  }
});

test("the reactivation link expires after 24 hours", async () => {
  withMail();
  try {
    const otto = await account("Otto", 200);
    // The e-mail speaks the person's language, not the sign-in page's.
    await run("UPDATE users SET disabled=1,disabled_reason='inactive',locale='en' WHERE id=?", otto.uid);
    await dormant.dormantSignIn(otto.uid, "de");
    const mail = (await mails()).at(-1)!;
    assert.match(mail.subject, /^Reactivate your/);
    const row = (await one<{ expires: number }>("SELECT expires FROM auth_tokens WHERE user_id=? AND kind='reactivate'", otto.uid))!;
    assert.ok(Math.abs(row.expires - (Date.now() + 24 * 3600_000)) < 60_000);
    await run("UPDATE auth_tokens SET expires=? WHERE user_id=? AND kind='reactivate'", Date.now() - 1, otto.uid);
    assert.equal((await refusal(() => dormant.useAccountLink(tokenOf(linkIn(mail.text)), "en")))?.message, "The link has expired or was already used.");
    assert.equal((await state(otto.uid)).disabled, 1);
  } finally {
    withoutMail();
  }
});

test("an account locked by an administrator never reactivates", async () => {
  withMail();
  try {
    const lea = await account("Lea", 200);
    await run("UPDATE users SET disabled=1,disabled_reason='inactive' WHERE id=?", lea.uid);
    await dormant.dormantSignIn(lea.uid, "de");
    const url = linkIn((await mails()).at(-1)!.text);
    // Locked in between: the link no longer opens it.
    await setUserDisabled(lea.uid, true);
    assert.equal((await refusal(() => dormant.useAccountLink(tokenOf(url), "de")))?.status, 400);
    assert.deepEqual(await state(lea.uid), { disabled: 1, disabled_reason: "admin" });
    // The sign-in stops with the usual message, no link, no request.
    const before = (await mails()).length;
    const locked = await refusal(() => local.passwordLogin({ email: lea.email, password: PASSWORD }, "203.0.113.8", "de"));
    assert.deepEqual(locked, { status: 403, message: "Dieses Konto ist deaktiviert." });
    assert.equal((await mails()).length, before);
    // And not through the second factor's last step either.
    await assert.rejects(completeSignIn(await pendingToken(lea.uid, false), { code: "123456" }, "203.0.113.8", "de"), /deaktiviert/);
    // Nor by the identity provider.
    assert.equal(await dormant.wakeByProvider(lea.uid, "sso"), false);
    assert.equal((await state(lea.uid)).disabled, 1);
  } finally {
    withoutMail();
  }
});

test("SSO wakes a dormant account up at once; a locked one stays refused", async () => {
  const issuer = "https://idp.example.test";
  const sam = id(),
    tom = id();
  for (const [uid, sub, name] of [
    [sam, "sso-sam", "Sam"],
    [tom, "sso-tom", "Tom"],
  ])
    await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, `${issuer}|${sub}`, name, `${sub}@example.test`);
  await run("UPDATE users SET disabled=1,disabled_reason='inactive' WHERE id=?", sam);
  await run("UPDATE users SET disabled=1,disabled_reason='admin' WHERE id=?", tom);
  const profile = (sub: string) => ({ issuer, subject: sub, email: `${sub}@example.test`, emailVerified: true, name: sub, groups: [] });
  assert.equal(await knownAccount(profile("sso-sam"), "de"), sam);
  assert.deepEqual(await state(sam), { disabled: 0, disabled_reason: null });
  assert.ok(await one("SELECT 1 FROM audit WHERE action='user.reactivated' AND resource_id=? AND detail='sso'", sam));
  await assert.rejects(knownAccount(profile("sso-tom"), "de"), /deaktiviert/);
  assert.equal((await state(tom)).disabled, 1);
});

test("without e-mail delivery the person asks the administrators instead", async () => {
  withoutMail();
  const ida = await account("Ida", 200);
  await run("UPDATE users SET disabled=1,disabled_reason='inactive' WHERE id=?", ida.uid);
  const answer = await dormant.dormantSignIn(ida.uid, "en");
  assert.equal(answer.answer.dormant, "request");
  assert.match(answer.message, /Ask the administrators/);
  const token = answer.answer.request!;
  // A forged or altered token asks nobody.
  assert.equal((await refusal(() => dormant.requestReactivation(`${admin.uid}.${Date.now() + 60_000}.forged`, "en")))?.status, 400);
  assert.equal((await refusal(() => dormant.requestReactivation(token.replace(ida.uid, admin.uid), "en")))?.status, 400);
  await dormant.requestReactivation(token, "en");
  const notes = await all<{ user_id: string; body: string; link: string; kind: string }>("SELECT user_id,body,link,kind FROM notifications WHERE link LIKE ?", `%${ida.uid}`);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].user_id, admin.uid);
  assert.equal(notes[0].link, `#settings/instance/users/user/${ida.uid}`);
  assert.match(notes[0].body, /Ida \(ida@example\.test\) möchte das ruhende Konto wieder nutzen/);
  // Once a day: a second request adds nothing.
  await dormant.requestReactivation(token, "en");
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM notifications WHERE link LIKE ?", `%${ida.uid}`))!.n), 1);
  // The administrator enables it.
  await setUserDisabled(ida.uid, false);
  assert.deepEqual(await state(ida.uid), { disabled: 0, disabled_reason: null });
  // An expired token is refused.
  const [uid, , ] = token.split(".");
  assert.equal((await refusal(() => dormant.requestReactivation(`${uid}.${Date.now() - 1}.x`, "en")))?.status, 400);
});

test("the e-mails before a deletion carry a keep link – none for a locked account", async () => {
  withMail();
  await saveInstanceSettings({ deleteInactiveDays: 90 });
  try {
    const active = await account("Anna", 80);
    const resting = await account("Rosa", 80);
    const locked = await account("Karl", 80);
    await run("UPDATE users SET disabled=1,disabled_reason='inactive' WHERE id=?", resting.uid);
    await run("UPDATE users SET disabled=1,disabled_reason='admin' WHERE id=?", locked.uid);
    const r = await deleteInactiveAccounts();
    for (const who of [active, resting, locked]) assert.ok(r.noticed.includes(who.uid), who.email);
    const mailTo = async (email: string) => (await mails()).filter((m) => m.recipient === email).at(-1)!;
    const keep = async (email: string) => /\/reactivate\?token=[A-Za-z0-9_-]{43}&keep=1/.exec((await mailTo(email)).text)?.[0];
    assert.match((await mailTo(active.email)).text, /Konto behalten: https:/);
    assert.match((await mailTo(active.email)).text, /melde dich vorher einfach einmal an/);
    assert.match((await mailTo(resting.email)).text, /Dein Konto ruht/);
    assert.ok(await keep(resting.email));
    assert.match((await mailTo(locked.email)).text, /Dein Konto ist gesperrt/);
    assert.equal(await keep(locked.email), undefined, "no link for a locked account");
    // The link of a dormant account keeps and wakes it up, without signing in.
    const restingToken = tokenOf(`https://x${(await keep(resting.email))!}`);
    const due = (await one<{ due: number }>("SELECT deletion_due_at due FROM users WHERE id=?", resting.uid))!.due;
    assert.equal((await one<{ expires: number }>("SELECT expires FROM auth_tokens WHERE user_id=? AND kind='keep'", resting.uid))!.expires, due, "valid until the deletion");
    assert.deepEqual(await dormant.useAccountLink(restingToken, "de"), { kept: true, reactivated: true });
    assert.deepEqual(await state(resting.uid), { disabled: 0, disabled_reason: null });
    assert.equal((await one<{ due: number | null }>("SELECT deletion_due_at due FROM users WHERE id=?", resting.uid))!.due, null);
    // The link of an active account keeps it; the reminder's link too, once.
    const activeToken = tokenOf(`https://x${(await keep(active.email))!}`);
    assert.deepEqual(await dormant.useAccountLink(activeToken, "de"), { kept: true, reactivated: false });
    assert.equal((await one<{ due: number | null }>("SELECT deletion_due_at due FROM users WHERE id=?", active.uid))!.due, null);
    assert.ok(await one("SELECT 1 FROM audit WHERE action='user.kept' AND resource_id=?", active.uid));
    assert.equal((await refusal(() => dormant.useAccountLink(activeToken, "de")))?.status, 400);
    // Neither is noticed again on the next run; the locked one stays on its way.
    const next = await deleteInactiveAccounts();
    assert.ok(!next.noticed.includes(active.uid) && !next.noticed.includes(resting.uid));
    assert.ok((await one<{ due: number | null }>("SELECT deletion_due_at due FROM users WHERE id=?", locked.uid))!.due);
  } finally {
    await saveInstanceSettings({ deleteInactiveDays: null });
    withoutMail();
  }
});

test("the sign-in route sends the link instead of a session, the page posts the token", async () => {
  const route = readFileSync(join(import.meta.dirname, "../app/api/auth/[action]/handler.ts"), "utf8");
  const signIn = route.slice(route.indexOf("async function signIn("), route.indexOf("// The end of every SSO sign-in"));
  assert.ok(signIn.indexOf("dormantSignIn") > 0 && signIn.indexOf("dormantSignIn") < signIn.indexOf("issueSession"), "before any session");
  assert.match(route, /e instanceof DormantSignIn \? e\.answer/);
  assert.match(route, /action === "reactivate"/);
  assert.match(route, /action === "reactivation-request"/);
  const page = readFileSync(join(import.meta.dirname, "../modules/auth/ui/account-link.tsx"), "utf8");
  assert.match(page, /authRequest\(t, "reactivate", \{ token \}\)/);
});
