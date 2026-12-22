import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { Identity } from "../modules/shared/types";
const dataDir = mkdtempSync(join(tmpdir(), "flowplan-two-factor-"));
process.env.FLOWPLAN_DATA_DIR = dataDir;
process.env.APP_URL = "https://flowplan.example.test";
delete process.env.FLOWPLAN_ENCRYPTION_KEY;
delete process.env.FLOWPLAN_SECRETS_KEY;
const { one, run, all, id } = await import("../modules/platform/db");
const auth = await import("../modules/auth/local-auth");
const { hash, identityFromToken, adminGroup } = await import("../modules/auth/auth");
const totp = await import("../modules/auth/totp");
const box = await import("../modules/platform/secret-box");
const tf = await import("../modules/auth/two-factor");
const policy = await import("../modules/auth/two-factor-policy");
const { saveInstanceSettings } = await import("../modules/instance/instance-settings");
const { command } = await import("../modules/api/api");
const { enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected: content outside of a request in German, not in the default language.
enterContentLocale("de");

await saveInstanceSettings({ allowSignup: true });
const T0 = Date.UTC(2026, 9, 19, 12, 0, 0);
const STEP = 30_000;
async function account(name: string) {
  const { user } = await auth.register({ name, email: `${name}@example.test`, password: `${name}-passwort-123` }, "de");
  return user;
}
const identity = async (userId: string, isAdmin = false): Promise<Identity> => {
  const u = (await one<{ name: string; email: string }>("SELECT name,email FROM users WHERE id=?", userId))!;
  return { id: userId, name: u.name, email: u.email, groups: isAdmin ? [adminGroup()] : [], isAdmin, disabled: 0, created_at: "" };
};
// Sets up the app for an account and returns its secret and recovery codes.
async function enable(userId: string, now = T0) {
  const setup = await tf.startTotpSetup({ id: userId }, "de");
  const { recoveryCodes } = await tf.confirmTotpSetup(userId, { code: totp.totpCode(setup.secret, now) }, "de", now);
  return { secret: setup.secret, recoveryCodes, uri: setup.uri };
}
const signIn = async (name: string, address: string) => {
  const { userId } = await auth.passwordLogin({ email: `${name}@example.test`, password: `${name}-passwort-123` }, address, "de");
  return await tf.afterPassword(userId, false, "de");
};

test("TOTP codes follow RFC 6238, accept one step either side and never count twice", () => {
  // The RFC's test secret ("12345678901234567890"), last six digits.
  const secret = totp.base32Encode(Buffer.from("12345678901234567890"));
  assert.equal(secret, "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  assert.equal(totp.totpCode(secret, 59_000), "287082");
  assert.equal(totp.totpCode(secret, 1111111109_000), "081804");
  assert.equal(totp.totpCode(secret, 1234567890_000), "005924");
  assert.deepEqual(totp.base32Decode(secret), Buffer.from("12345678901234567890"));
  const step = totp.timeStep(T0);
  assert.equal(totp.matchTotp(secret, totp.totpCode(secret, T0), T0), step);
  assert.equal(totp.matchTotp(secret, totp.totpCode(secret, T0 - STEP), T0), step - 1);
  assert.equal(totp.matchTotp(secret, totp.totpCode(secret, T0 + STEP), T0), step + 1);
  assert.equal(totp.matchTotp(secret, totp.totpCode(secret, T0 - 2 * STEP), T0), null, "two steps back is too old");
  assert.equal(totp.matchTotp(secret, totp.totpCode(secret, T0 + 2 * STEP), T0), null);
  // A step that was used already does not count again.
  assert.equal(totp.matchTotp(secret, totp.totpCode(secret, T0), T0, step), null);
  assert.equal(totp.matchTotp(secret, "12345", T0), null);
  assert.equal(totp.matchTotp(secret, "abcdef", T0), null);
  assert.match(totp.otpauthUri(secret, "ana@example.test", "Flowplan"), /^otpauth:\/\/totp\/Flowplan:ana%40example\.test\?secret=GEZ/);
});

test("secrets are sealed with a key file of their own and bound to their place", () => {
  const sealed = box.sealSecret("JBSWY3DPEHPK3PXP", "totp:a");
  assert.ok(!sealed.includes("JBSWY3DPEHPK3PXP"));
  assert.equal(box.openSecret(sealed, "totp:a"), "JBSWY3DPEHPK3PXP");
  assert.throws(() => box.openSecret(sealed, "totp:b"), "another account's row does not open it");
  assert.equal(statSync(join(dataDir, "secrets.key")).mode & 0o777, 0o600);
  // With FLOWPLAN_SECRETS_KEY set, older values stay readable through the key file.
  process.env.FLOWPLAN_SECRETS_KEY = Buffer.alloc(32, 7).toString("base64");
  let newer = "";
  try {
    assert.equal(box.openSecret(sealed, "totp:a"), "JBSWY3DPEHPK3PXP");
    newer = box.sealSecret("x", "y");
    assert.equal(box.openSecret(newer, "y"), "x");
  } finally {
    delete process.env.FLOWPLAN_SECRETS_KEY;
  }
  // The newer value was sealed with FLOWPLAN_SECRETS_KEY, not the key file.
  assert.throws(() => box.openSecret(newer, "y"));
  const signature = box.signValue("test", "data");
  assert.equal(box.validSignature("test", "data", signature), true);
  assert.equal(box.validSignature("test", "datA", signature), false);
  assert.equal(box.validSignature("other", "data", signature), false);
});

test("setting up: QR code, confirmation with a code, recovery codes shown once and stored hashed", async () => {
  const ana = await account("ana");
  assert.equal(await policy.totpEnabled(ana.id), false);
  const setup = await tf.startTotpSetup({ id: ana.id }, "de");
  assert.match(setup.uri, /^otpauth:\/\/totp\/Flowplan:ana%40example\.test\?secret=/);
  assert.ok(setup.qr && setup.qr.size >= 21 && setup.qr.path.startsWith("M"));
  const stored = (await one<{ secret: string; enabled: number }>("SELECT secret,enabled FROM user_totp WHERE user_id=?", ana.id))!;
  assert.equal(stored.enabled, 0);
  assert.ok(!stored.secret.includes(setup.secret), "the secret is encrypted at rest");
  await assert.rejects(async () => await tf.confirmTotpSetup(ana.id, { code: "000000" }, "de", T0), /stimmt nicht/);
  const { recoveryCodes } = await tf.confirmTotpSetup(ana.id, { code: totp.totpCode(setup.secret, T0) }, "de", T0);
  assert.equal(recoveryCodes.length, 10);
  assert.equal(new Set(recoveryCodes).size, 10);
  assert.ok(recoveryCodes.every((c) => /^[a-z2-9]{5}-[a-z2-9]{5}$/.test(c)));
  const hashes = await all<{ code_hash: string }>("SELECT code_hash FROM recovery_codes WHERE user_id=?", ana.id);
  assert.equal(hashes.length, 10);
  assert.ok(hashes.every((h) => !recoveryCodes.includes(h.code_hash)));
  assert.equal(await policy.totpEnabled(ana.id), true);
  assert.deepEqual(await tf.twoFactorStatus(ana.id), { enabled: true, recoveryLeft: 10, passkey: false, afterPasskey: false, required: false });
  await assert.rejects(async () => await tf.startTotpSetup({ id: ana.id }, "de"), /schon eingerichtet/);
});

test("signing in needs the second step; codes and recovery codes count once", async () => {
  const ben = await account("ben");
  const { secret, recoveryCodes } = await enable(ben.id);
  const first = await signIn("ben", "10.1.0.1");
  assert.ok("pending" in first, "the password alone is not a session");
  const pending = (first).pending;
  await assert.rejects(async () => await tf.completeSignIn(pending, { code: "000000" }, "10.1.0.1", "de", T0 + STEP), /stimmt nicht/);
  const later = T0 + 2 * STEP;
  const done = await tf.completeSignIn(pending, { code: totp.totpCode(secret, later) }, "10.1.0.1", "de", later);
  assert.equal(done.userId, ben.id);
  assert.equal(done.remember, false);
  // The same code (same window) does not work twice, not even with a new token.
  await assert.rejects(async () => await tf.completeSignIn(await tf.pendingToken(ben.id, false, later), { code: totp.totpCode(secret, later) }, "10.1.0.1", "de", later), /schon benutzt/);
  // An older code inside the window is refused once a newer one was used.
  await assert.rejects(async () => await tf.completeSignIn(await tf.pendingToken(ben.id, false, later), { code: totp.totpCode(secret, later - STEP) }, "10.1.0.1", "de", later), /schon benutzt/);
  const next = later + STEP;
  assert.equal((await tf.completeSignIn(await tf.pendingToken(ben.id, true, next), { code: totp.totpCode(secret, next) }, "10.1.0.1", "de", next)).remember, true);
  // Recovery codes: each works once, with or without the dash and in any case.
  const code = recoveryCodes[3];
  await tf.completeSignIn(await tf.pendingToken(ben.id, false, next), { code: code.toUpperCase().replace("-", " ") }, "10.1.0.1", "de", next);
  await assert.rejects(async () => await tf.completeSignIn(await tf.pendingToken(ben.id, false, next), { code }, "10.1.0.1", "de", next), /schon benutzt/);
  assert.equal((await tf.twoFactorStatus(ben.id)).recoveryLeft, 9);
  // Tampered, expired or foreign tokens are refused.
  const token = await tf.pendingToken(ben.id, false, next);
  const parts = token.split(".");
  await assert.rejects(async () => await tf.completeSignIn([parts[0], parts[1], "1", parts[3], parts[4]].join("."), { code: recoveryCodes[0] }, "10.1.0.1", "de", next), /abgelaufen/);
  await assert.rejects(async () => await tf.completeSignIn(token, { code: recoveryCodes[0] }, "10.1.0.1", "de", next + 6 * 60_000), /abgelaufen/);
  await assert.rejects(async () => await tf.completeSignIn(undefined, { code: recoveryCodes[0] }, "10.1.0.1", "de", next), /abgelaufen/);
  // A new password ends tokens issued before it.
  await auth.changePassword(ben.id, { current: "ben-passwort-123", next: "ben-passwort-456" }, "de");
  await assert.rejects(async () => await tf.completeSignIn(token, { code: recoveryCodes[0] }, "10.1.0.1", "de", next), /abgelaufen/);
  await auth.changePassword(ben.id, { current: "ben-passwort-456", next: "ben-passwort-123" }, "de");
});

test("wrong codes are limited per account", async () => {
  const cleo = await account("cleo");
  const { secret } = await enable(cleo.id);
  const now = T0 + 10 * STEP;
  // Codes that are certainly wrong: none of the three the window accepts (a fixed list could hit one by chance).
  const valid = new Set([-1, 0, 1].map((d) => totp.totpCode(secret, now + d * STEP)));
  const wrong: string[] = [];
  for (let c = 100000; wrong.length < 8; c++) if (!valid.has(String(c))) wrong.push(String(c));
  for (const [i, code] of wrong.entries())
    await assert.rejects(async () => await tf.completeSignIn(await tf.pendingToken(cleo.id, false, now), { code }, `10.2.0.${i}`, "de", now), /stimmt nicht/);
  await assert.rejects(
    async () => await tf.completeSignIn(await tf.pendingToken(cleo.id, false, now), { code: totp.totpCode(secret, now) }, "10.2.1.1", "de", now),
    /Zu viele Versuche/,
    "even the right code waits once the limit is reached",
  );
  await run("DELETE FROM login_failures WHERE key=?", `totp:${cleo.id}`);
  assert.equal((await tf.completeSignIn(await tf.pendingToken(cleo.id, false, now), { code: totp.totpCode(secret, now) }, "10.2.1.1", "de", now)).userId, cleo.id);
});

test("a password reset by e-mail link does not skip the second step", async () => {
  const dora = await account("dora");
  await enable(dora.id);
  const link = new URL(await auth.adminResetLink(dora.id));
  await auth.resetPassword({ token: link.searchParams.get("token")!, password: "dora-neues-passwort" }, "de");
  const { userId } = await auth.passwordLogin({ email: "dora@example.test", password: "dora-neues-passwort" }, "10.3.0.1", "de");
  const next = await tf.afterPassword(userId, false, "de");
  assert.ok("pending" in next);
  assert.equal(await policy.totpEnabled(dora.id), true, "the reset keeps the authenticator app");
});

test("turning it off and new recovery codes need the password or a code", async () => {
  const emil = await account("emil");
  // Set up a few minutes ago, so a code from now is a new one.
  const { secret } = await enable(emil.id, Date.now() - 10 * STEP);
  await assert.rejects(tf.regenerateRecoveryCodes(emil.id, { password: "falsch" }, "10.4.0.1", "de"), /aktuelle Passwort/);
  const { recoveryCodes } = await tf.regenerateRecoveryCodes(emil.id, { password: "emil-passwort-123" }, "10.4.0.1", "de");
  assert.equal(recoveryCodes.length, 10);
  await assert.rejects(tf.disableTotp(emil.id, {}, "10.4.0.1", "de"), /aktuelle Passwort/);
  const now = Date.now();
  assert.equal(totp.matchTotp(secret, totp.totpCode(secret, now), now) !== null, true);
  const status = await tf.disableTotp(emil.id, { code: totp.totpCode(secret, now) }, "10.4.0.1", "de");
  assert.equal(status.enabled, false);
  assert.equal(await one("SELECT 1 FROM recovery_codes WHERE user_id=?", emil.id), undefined);
  assert.ok("userId" in (await tf.afterPassword(emil.id, false, "de")));
});

test("required by the administration: setup right after signing in, passkeys count, admins may be the only ones", async () => {
  const fritz = await account("fritz");
  const admin = (await one<{ user_id: string }>("SELECT user_id FROM local_accounts WHERE is_admin=1"))!.user_id;
  const session = async (userId: string) => {
    const token = `session-${userId}-${Math.random()}`;
    await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", hash(token), userId, "[]", Date.now() + 60_000);
    return token;
  };
  const fritzSession = await session(fritz.id);
  assert.equal((await identityFromToken(fritzSession))?.twoFactorSetup, undefined);
  await saveInstanceSettings({ twoFactor: "admins" });
  assert.equal(await policy.needsTwoFactorSetup(fritz.id), false);
  assert.equal(await policy.needsTwoFactorSetup(admin), !(await policy.totpEnabled(admin)));
  await saveInstanceSettings({ twoFactor: "all" });
  // Signed in with the password only: the session works for the setup alone.
  assert.ok("userId" in (await tf.afterPassword(fritz.id, false, "de")));
  assert.equal((await identityFromToken(fritzSession))?.twoFactorSetup, true);
  const { secret } = await enable(fritz.id);
  assert.equal((await identityFromToken(fritzSession))?.twoFactorSetup, undefined);
  // Required and on: turning it off needs a passkey first.
  await assert.rejects(tf.disableTotp(fritz.id, { code: totp.totpCode(secret, Date.now()) }, "10.5.0.1", "de"), /vorgeschrieben/);
  // An account with a passkey (and no app) signs in with the passkey – one
  // that verifies the person (PIN or biometrics).
  const gina = await account("gina");
  await run("INSERT INTO passkeys(id,user_id,public_key,created_at,user_verified) VALUES(?,?,?,?,1)", `pk-${gina.id}`, gina.id, Buffer.from([1]), Date.now());
  assert.equal(await policy.needsTwoFactorSetup(gina.id), false);
  await assert.rejects(async () => await tf.afterPassword(gina.id, false, "de"), /Passkey/);
  // SSO accounts and demos are not affected.
  await run("INSERT INTO users(id,subject,name,email) VALUES('sso-user','https://idp|1','SSO','sso@example.test')");
  assert.equal(await policy.needsTwoFactorSetup("sso-user"), false);
  await saveInstanceSettings({ twoFactor: "off" });
  assert.equal(await policy.needsTwoFactorSetup(gina.id), false);
});

test("administrators reset the app of an account (lost phone), noted and told by e-mail", async () => {
  const hanna = await account("hanna");
  await enable(hanna.id);
  // Her e-mails in German, as checked below.
  await run("UPDATE users SET locale='de' WHERE id=?", hanna.id);
  process.env.SMTP_HOST = "smtp.example.test";
  try {
    const admin = (await one<{ user_id: string }>("SELECT user_id FROM local_accounts WHERE is_admin=1"))!.user_id;
    assert.equal((await auth.localAccountInfo())[hanna.id].totp, true);
    await assert.rejects(async () => await command(await identity(hanna.id), { action: "admin.twoFactorReset", userId: hanna.id }), (e: { status?: number }) => e.status === 403);
    await command(await identity(admin, true), { action: "admin.twoFactorReset", userId: hanna.id });
    assert.equal(await policy.totpEnabled(hanna.id), false);
    assert.equal(await one("SELECT 1 FROM recovery_codes WHERE user_id=?", hanna.id), undefined);
    assert.equal((await auth.localAccountInfo())[hanna.id].totp, false);
    assert.ok(await one("SELECT 1 FROM audit WHERE action='admin.twoFactorReset' AND actor_id=? AND resource_id=?", admin, hanna.id));
    assert.ok(await one("SELECT 1 FROM mail_queue WHERE recipient='hanna@example.test' AND subject LIKE '%Zwei-Faktor%'"));
    // Signing in now goes without a code; the app can be set up again.
    assert.ok("userId" in (await signIn("hanna", "10.6.0.1")));
    await enable(hanna.id, T0 + 100 * STEP);
    assert.equal(await policy.totpEnabled(hanna.id), true);
  } finally {
    delete process.env.SMTP_HOST;
  }
});

test("a long instance name and address still give a QR code, a very long one the key as text", async () => {
  await run("INSERT INTO instance_settings(key,value) VALUES('name',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", "Wiki der Stadtwerke Musterstadt GmbH – Abteilung Netze");
  try {
    // Local accounts straight in the database (sign-up is closed by now).
    const local = async (email: string) => {
      const uid = id();
      await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, `local:${uid}`, "Lang", email);
      await run("INSERT INTO local_accounts(user_id,email,password_hash,email_verified,created_at) VALUES(?,?,?,1,?)", uid, email, "x", Date.now());
      return uid;
    };
    const setup = await tf.startTotpSetup({ id: await local("vorname.nachname.mit.langem.namen@abteilung-netze.example.test") }, "de");
    assert.ok(setup.qr && setup.qr.size >= 21, "shortened issuer fits");
    const plain = await tf.startTotpSetup({ id: await local(`${"x".repeat(180)}@example.test`) }, "de");
    assert.equal(plain.qr, null);
    assert.match(plain.secret, /^[A-Z2-7]+$/);
  } finally {
    await run("DELETE FROM instance_settings WHERE key='name'");
  }
});

test("a passkey signs in on its own unless the person asks for a code after it", async () => {
  await saveInstanceSettings({ twoFactor: "off" });
  const hana = await account("hana");
  await run("INSERT INTO passkeys(id,user_id,public_key,created_at) VALUES(?,?,?,?)", `pk-${hana.id}`, hana.id, Buffer.from([1]), Date.now());
  // Without the app, and with the app but the option off: no code.
  assert.ok("userId" in (await tf.afterPasskey(hana.id, false, true, "de")));
  const { secret } = await enable(hana.id);
  assert.ok("userId" in (await tf.afterPasskey(hana.id, false, true, "de")));
  assert.equal((await tf.twoFactorStatus(hana.id)).afterPasskey, false);
  // Turned on: a code follows, just like after the password.
  await tf.setCodeAfterPasskey(hana.id, { enabled: true }, "127.0.0.9", "de");
  assert.ok("pending" in (await tf.afterPasskey(hana.id, false, true, "de")));
  // Turning it off again needs the password or a code.
  await assert.rejects(tf.setCodeAfterPasskey(hana.id, { enabled: false }, "127.0.0.9", "de"), /Passwort/);
  await tf.setCodeAfterPasskey(hana.id, { enabled: false, code: totp.totpCode(secret, Date.now()) }, "127.0.0.9", "de");
  assert.ok("userId" in (await tf.afterPasskey(hana.id, false, true, "de")));
});

// A software authenticator: a P-256 key whose answers set the flags given
// (0x01 presence only, 0x05 presence and user verification).
async function softPasskey(userId: string) {
  const { createSign, generateKeyPairSync, createHash, randomBytes } = await import("node:crypto");
  const { isoCBOR } = await import("@simplewebauthn/server/helpers");
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = z.object({ x: z.string(), y: z.string() }).parse(publicKey.export({ format: "jwk" }));
  const cose = isoCBOR.encode(new Map<number, number | Uint8Array>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, "base64url")], [-3, Buffer.from(jwk.y, "base64url")]]));
  const credential = randomBytes(16).toString("base64url");
  // Added before user_verified existed: unknown.
  await run("INSERT INTO passkeys(id,user_id,public_key,counter,transports,name,created_at) VALUES(?,?,?,?,?,?,?)", credential, userId, Buffer.from(cose), 0, "[]", "Key", Date.now());
  let counter = 1;
  return {
    credential,
    answer(challenge: string, verified: boolean) {
      const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge, origin: "https://flowplan.example.test", crossOrigin: false }));
      const authenticatorData = Buffer.concat([createHash("sha256").update("flowplan.example.test").digest(), Buffer.from([verified ? 0x05 : 0x01]), Buffer.from([0, 0, 0, counter++])]);
      const signer = createSign("SHA256");
      signer.update(Buffer.concat([authenticatorData, createHash("sha256").update(clientDataJSON).digest()]));
      return {
        id: credential,
        rawId: credential,
        type: "public-key",
        clientExtensionResults: {},
        response: {
          clientDataJSON: clientDataJSON.toString("base64url"),
          authenticatorData: authenticatorData.toString("base64url"),
          signature: signer.sign(privateKey).toString("base64url"),
          userHandle: null,
        },
      };
    },
  };
}

test("a passkey without user verification is a first factor: the code follows, it confirms no step, it meets no policy", async () => {
  const { stepUpMethods, confirmStep } = await import("../modules/auth/step-up");
  await saveInstanceSettings({ twoFactor: "off" });
  const ida = await account("ida");
  const key = await softPasskey(ida.id);
  const login = async (verified: boolean, address = "10.7.0.1") => {
    const options = await auth.passkeyLoginOptions();
    return await auth.passkeyLogin(options.token, key.answer(options.options.challenge, verified), address, "de");
  };
  // Presence only: signs in like a password, and the passkey is known as
  // one that did not verify.
  const first = await login(false);
  assert.equal(first.userVerified, false);
  assert.equal((await one<{ user_verified: number | null }>("SELECT user_verified FROM passkeys WHERE id=?", key.credential))?.user_verified, 0);
  assert.ok("userId" in (await tf.afterPasskey(ida.id, false, false, "de")));
  // With the app on: the code follows, though "also after a passkey" is off.
  await enable(ida.id);
  assert.equal(await policy.codeAfterPasskey(ida.id), false);
  assert.ok("pending" in (await tf.afterPasskey(ida.id, false, false, "de")));
  assert.ok("userId" in (await tf.afterPasskey(ida.id, false, true, "de")));
  // Required for everyone, no app: such a passkey does not meet the policy.
  const jan = await account("jan");
  const janKey = await softPasskey(jan.id);
  await saveInstanceSettings({ twoFactor: "all" });
  assert.equal(await policy.needsTwoFactorSetup(jan.id), true, "unknown counts as not verified");
  // Step-up: the confirmation asks for verification and refuses presence only.
  assert.equal((await stepUpMethods(jan.id, null)).passkey, true);
  const confirmOptions = await auth.passkeyConfirmOptions(jan.id, "de");
  assert.equal(confirmOptions.options.userVerification, "required");
  assert.equal(await auth.passkeyConfirm(jan.id, confirmOptions.token, janKey.answer(confirmOptions.options.challenge, false)), false);
  const stepOptions = await auth.passkeyConfirmOptions(jan.id, "de");
  await assert.rejects(
    confirmStep(jan.id, { confirm: { passkey: janKey.answer(stepOptions.options.challenge, false) } }, { address: "10.7.0.3", locale: "de", sessionStart: null, passkeyToken: stepOptions.token }),
    /Passkey konnte nicht bestätigt/,
  );
  const options = await auth.passkeyLoginOptions();
  const janLogin = await auth.passkeyLogin(options.token, janKey.answer(options.options.challenge, false), "10.7.0.2", "de");
  assert.equal(janLogin.userVerified, false);
  // Signed in, the session works for the setup alone.
  assert.ok("userId" in (await tf.afterPasskey(jan.id, false, false, "de")));
  assert.equal(await policy.needsTwoFactorSetup(jan.id), true);
  // Known not to verify: not offered for confirming any more.
  assert.equal((await stepUpMethods(jan.id, null)).passkey, false);
  await assert.rejects(auth.passkeyConfirmOptions(jan.id, "de"), /keinen Passkey/);
  // Once it verified the person: a full second factor again.
  const verifiedOptions = await auth.passkeyLoginOptions();
  assert.equal((await auth.passkeyLogin(verifiedOptions.token, janKey.answer(verifiedOptions.options.challenge, true), "10.7.0.4", "de")).userVerified, true);
  assert.equal(await policy.needsTwoFactorSetup(jan.id), false);
  assert.equal((await stepUpMethods(jan.id, null)).passkey, true);
  const again = await auth.passkeyConfirmOptions(jan.id, "de");
  assert.equal(await auth.passkeyConfirm(jan.id, again.token, janKey.answer(again.options.challenge, true)), true);
  // A later answer without verification still counts as one factor: with a
  // verifying passkey on the account and no app, it is refused.
  assert.ok("userId" in (await tf.afterPasskey(jan.id, false, true, "de")));
  await assert.rejects(async () => await tf.afterPasskey(jan.id, false, false, "de"), /PIN oder Biometrie/);
  assert.equal((await one<{ user_verified: number }>("SELECT user_verified FROM passkeys WHERE id=?", janKey.credential))?.user_verified, 1);
  await saveInstanceSettings({ twoFactor: "off" });
});
