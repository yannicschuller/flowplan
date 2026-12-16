// Adding a sign-in factor – a passkey, the authenticator app, the app's
// passkey link – is confirmed like the other sensitive steps
// (modules/auth/step-up.ts): a session alone never mints a factor that then passes
// every step-up. Also: a passkey's credential ID is never moved to another
// account, and SCIM links an account only by a proven address.
import { inRequestScope } from "./helpers/next-request";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { z } from "zod";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-factor-enrollment-"));
process.env.APP_URL = "https://flowplan.example.test";
process.env.FLOWPLAN_WORKERS = "0";
delete process.env.SMTP_HOST;
const { isoCBOR } = await import("@simplewebauthn/server/helpers");
const { one, run, id } = await import("../modules/platform/db");
const { hash } = await import("../modules/auth/auth");
const auth = await import("../modules/auth/local-auth");
const { totpCode } = await import("../modules/auth/totp");
const { instanceSettings, saveInstanceSettings } = await import("../modules/instance/instance-settings");
const { handleScim, createScimToken } = await import("../modules/auth/scim");
const handler = await import("../app/api/auth/[action]/handler");

const ORIGIN = "https://flowplan.example.test";
const b64 = (b: Uint8Array | Buffer) => Buffer.from(b).toString("base64url");
let addresses = 0;

type Jar = Record<string, string>;
const authAnswer = z.looseObject({
  error: z.string().optional(),
  challenge: z.string().optional(),
  secret: z.string().optional(),
  url: z.string().optional(),
  confirm: z.looseObject({ password: z.boolean().optional(), recentOk: z.boolean().optional() }).optional(),
});
const scimAnswer = z.looseObject({ id: z.string().optional() });
// Calls the auth route like a browser: cookies in, Set-Cookie kept. An
// English browser: the fork's default language is Japanese.
async function call(action: string, jar: Jar, body?: z.JSONType) {
  const cookie = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ");
  const req = new Request(`${ORIGIN}/api/auth/${action}`, {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/json", "accept-language": "en", cookie, "x-forwarded-for": `10.7.0.${++addresses}` },
    body: JSON.stringify(body ?? {}),
  });
  const { value: res } = await inRequestScope(req, () => handler.POST(req, { params: Promise.resolve({ action }) }), {
    onCookies: (lines) => {
      for (const line of lines) {
        const [pair] = line.split(";");
        const at = pair.indexOf("=");
        const value = pair.slice(at + 1);
        if (value) jar[pair.slice(0, at)] = value;
        else delete jar[pair.slice(0, at)];
      }
    },
  });
  return { status: res.status, json: authAnswer.parse(await res.json().catch(() => ({}))) };
}

// A software authenticator: a P-256 key with the credential ID it is given.
function softKey(credId = randomBytes(16)) {
  const { publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  assert.ok(jwk.x && jwk.y);
  const cose = isoCBOR.encode(new Map<number, number | Uint8Array>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, "base64url")], [-3, Buffer.from(jwk.y, "base64url")]]));
  const rpHash = createHash("sha256").update("flowplan.example.test").digest();
  return {
    credId,
    register(challenge: string) {
      const len = Buffer.alloc(2);
      len.writeUInt16BE(credId.length);
      const authData = Buffer.concat([rpHash, Buffer.from([0x45]), Buffer.alloc(4), Buffer.alloc(16), len, credId, Buffer.from(cose)]);
      const att = isoCBOR.encode(new Map<string, string | Uint8Array | Map<string, number>>([["fmt", "none"], ["attStmt", new Map<string, number>()], ["authData", authData]]));
      const cdj = Buffer.from(JSON.stringify({ type: "webauthn.create", challenge, origin: ORIGIN, crossOrigin: false }));
      return { id: b64(credId), rawId: b64(credId), type: "public-key", response: { clientDataJSON: b64(cdj), attestationObject: b64(att), transports: ["internal"] }, clientExtensionResults: {} };
    },
  };
}

const PASSWORD = "ein-langes-passwort";
async function localAccount(name: string, admin = false) {
  const uid = id();
  const email = `${name.toLowerCase()}-${uid.slice(0, 6)}@example.test`;
  await run("INSERT INTO users(id,subject,name,email,email_verified) VALUES(?,?,?,?,1)", uid, `local:${uid}`, name, email);
  await run(
    "INSERT INTO local_accounts(user_id,email,password_hash,is_admin,email_verified,verify_required,created_at) VALUES(?,?,?,?,1,0,?)",
    uid,
    email,
    await auth.hashPassword(PASSWORD),
    admin ? 1 : 0,
    Date.now(),
  );
  return uid;
}
// A browser session that began `age` ago (an hour: no "fresh sign-in").
async function sessionFor(uid: string, age = 3600_000): Promise<Jar> {
  const token = randomBytes(32).toString("base64url");
  const then = Date.now() - age;
  await run("INSERT INTO sessions(token,user_id,groups_json,expires,created_at,authenticated_at) VALUES(?,?,?,?,?,?)", hash(token), uid, "[]", Date.now() + 86400_000, then, then);
  return { flowplan_session: token };
}
const passkeys = async (uid: string) => (await auth.listPasskeys(uid)).length;
const totpOn = async (uid: string) => !!(await one("SELECT 1 FROM user_totp WHERE user_id=? AND enabled=1", uid));

// The first account sets the instance up.
const setupAdmin = await localAccount("Setup", true);

test("a session alone adds no passkey; with the password it does", async () => {
  const vera = await localAccount("Vera");
  const jar = await sessionFor(vera);
  const refused = await call("passkey-register-options", jar);
  assert.equal(refused.status, 401);
  assert.match(refused.json.error!, /bestätige|confirm/i);
  assert.equal(jar.flowplan_webauthn, undefined, "no registration ceremony begins");
  // A wrong password does not help either.
  assert.equal((await call("passkey-register-options", jar, { confirm: { password: "falsches-passwort" } })).status, 401);
  // The listing says how the dialog confirms.
  const listed = await call("passkeys", jar);
  assert.deepEqual({ password: listed.json.confirm?.password, recentOk: listed.json.confirm?.recentOk }, { password: true, recentOk: false });
  // Confirmed with the password: the ceremony runs as before.
  const options = await call("passkey-register-options", jar, { confirm: { password: PASSWORD } });
  assert.equal(options.status, 200);
  const key = softKey();
  assert.equal((await call("passkey-register", jar, { response: key.register(options.json.challenge!), name: "Laptop" })).status, 200);
  assert.equal(await passkeys(vera), 1);
});

test("a session alone turns on no authenticator app; with the password it does", async () => {
  const tina = await localAccount("Tina");
  const jar = await sessionFor(tina);
  assert.equal((await call("totp-setup", jar)).status, 401);
  assert.equal(await one("SELECT 1 FROM user_totp WHERE user_id=?", tina), undefined, "no secret stored");
  // Nothing to finish without a confirmed setup.
  assert.equal((await call("totp-confirm", jar, { code: "123456" })).status, 400);
  assert.equal(await totpOn(tina), false);
  const status = await call("two-factor", jar);
  assert.equal(status.json.confirm?.password, true);
  const setup = await call("totp-setup", jar, { confirm: { password: PASSWORD } });
  assert.equal(setup.status, 200);
  assert.equal((await call("totp-confirm", jar, { code: totpCode(setup.json.secret!) })).status, 200);
  assert.equal(await totpOn(tina), true);
});

test("the app's passkey link is issued only after the same confirmation", async () => {
  const ann = await localAccount("Ann");
  const jar = await sessionFor(ann);
  const refused = await call("passkey-app-link", jar);
  assert.equal(refused.status, 401);
  assert.equal(await one("SELECT 1 FROM auth_tokens WHERE user_id=? AND kind='passkey-app'", ann), undefined);
  const issued = await call("passkey-app-link", jar, { confirm: { password: PASSWORD } });
  assert.equal(issued.status, 200);
  assert.match(issued.json.url!, /token=/);
});

test("the required first second factor right after the sign-in needs no more; an old session confirms", async () => {
  const before = await instanceSettings();
  await saveInstanceSettings({ ...before, twoFactor: "admins" });
  try {
    // Just signed in with the password: the sign-in confirms it.
    const fresh = await localAccount("Fresh", true);
    const freshJar = await sessionFor(fresh, 60_000);
    assert.equal((await call("two-factor", freshJar)).json.confirm?.recentOk, true);
    const options = await call("passkey-register-options", freshJar);
    assert.equal(options.status, 200);
    assert.equal((await call("passkey-register", freshJar, { response: softKey().register(options.json.challenge!) })).status, 200);
    assert.equal(await passkeys(fresh), 1);
    const app = await localAccount("FreshApp", true);
    const appJar = await sessionFor(app, 60_000);
    const setup = await call("totp-setup", appJar);
    assert.equal(setup.status, 200);
    assert.equal((await call("totp-confirm", appJar, { code: totpCode(setup.json.secret!) })).status, 200);
    // A session from long ago (the requirement came later): the password.
    const old = await localAccount("Old", true);
    const oldJar = await sessionFor(old);
    assert.equal((await call("totp-setup", oldJar)).status, 401);
    assert.equal((await call("totp-setup", oldJar, { confirm: { password: PASSWORD } })).status, 200);
  } finally {
    await saveInstanceSettings(before);
  }
});

test("a credential ID already registered is refused, whoever owns it", async () => {
  const bob = await localAccount("Bob");
  const mal = await localAccount("Mal");
  const shared = randomBytes(16);
  const bobJar = await sessionFor(bob);
  const o1 = await call("passkey-register-options", bobJar, { confirm: { password: PASSWORD } });
  assert.equal((await call("passkey-register", bobJar, { response: softKey(shared).register(o1.json.challenge!) })).status, 200);
  const before = await one<{ user_id: string; public_key: Uint8Array; counter: number }>("SELECT user_id,public_key,counter FROM passkeys WHERE id=?", b64(shared));
  // The same credential ID with another key, from another account.
  const malJar = await sessionFor(mal);
  const o2 = await call("passkey-register-options", malJar, { confirm: { password: PASSWORD } });
  const taken = await call("passkey-register", malJar, { response: softKey(shared).register(o2.json.challenge!) });
  assert.equal(taken.status, 409);
  const after = await one<{ user_id: string; public_key: Uint8Array; counter: number }>("SELECT user_id,public_key,counter FROM passkeys WHERE id=?", b64(shared));
  assert.equal(after?.user_id, bob);
  assert.deepEqual(Buffer.from(after!.public_key), Buffer.from(before!.public_key));
  assert.equal(after?.counter, before?.counter);
  assert.equal(await passkeys(bob), 1);
  assert.equal(await passkeys(mal), 0);
});

test("SCIM links no self-registered account whose address nobody proved", async () => {
  const before = await instanceSettings();
  await saveInstanceSettings({ ...before, allowSignup: true });
  try {
    // Without e-mail on the instance, any address signs up.
    const { user: squatter, pending } = await auth.register({ name: "Squatter", email: "dummy-victim@example.test", password: PASSWORD }, "en");
    assert.equal(pending, false);
    const { token } = await createScimToken(setupAdmin, "IdP");
    const scim = async (body: z.JSONType) => {
      const r = await handleScim({ method: "POST", path: ["Users"], query: new URLSearchParams(), authorization: `Bearer ${token}`, body: JSON.stringify(body) });
      return { status: r.status, body: scimAnswer.parse(r.body ?? {}) };
    };
    const person = (email: string, extra: Record<string, z.JSONType> = {}) => ({
      schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"],
      userName: email,
      externalId: `ext-${email}`,
      emails: [{ primary: true, value: email }],
      active: true,
      ...extra,
    });
    // linkExisting finds nothing to link …
    const link = await scim(person("dummy-victim@example.test", { "urn:ietf:params:scim:schemas:extension:flowplan:2.0:User": { linkExisting: true } }));
    assert.equal(link.status, 404);
    // … and a plain POST creates a new account instead of taking that one.
    const created = await scim(person("dummy-victim@example.test"));
    assert.equal(created.status, 201);
    const owner = await one<{ user_id: string }>("SELECT user_id FROM scim_users WHERE id=?", created.body.id!);
    assert.notEqual(owner?.user_id, squatter.id);
    // An address confirmed by the link (or an administrator) still links.
    const proven = await localAccount("Proven");
    const provenEmail = (await one<{ email: string }>("SELECT email FROM users WHERE id=?", proven))!.email;
    const linked = await scim(person(provenEmail));
    assert.equal((await one<{ user_id: string }>("SELECT user_id FROM scim_users WHERE id=?", linked.body.id!))?.user_id, proven);
  } finally {
    await saveInstanceSettings(before);
  }
});

test("data step admin-email-verified-206: administrators from before stay linkable, self-registered accounts do not", async () => {
  const { dataSteps, ADMIN_EMAIL_VERIFIED_STEP } = await import("../modules/api/data-steps");
  // The flags an account had before: confirmed only in local_accounts.
  const before = async (name: string, admin: boolean) => {
    const uid = id();
    const email = `${name.toLowerCase()}-${uid.slice(0, 6)}@example.test`;
    await run("INSERT INTO users(id,subject,name,email,email_verified) VALUES(?,?,?,?,0)", uid, `local:${uid}`, name, email);
    await run(
      "INSERT INTO local_accounts(user_id,email,password_hash,is_admin,email_verified,verify_required,created_at) VALUES(?,?,?,?,1,0,?)",
      uid,
      email,
      "x",
      admin ? 1 : 0,
      Date.now(),
    );
    return { uid, email };
  };
  const oldAdmin = await before("OldAdmin", true);
  const selfSigned = await before("SelfSigned", false);
  const { token } = await createScimToken(setupAdmin, "IdP 206");
  const link = async (email: string) => {
    const r = await handleScim({
      method: "POST",
      path: ["Users"],
      query: new URLSearchParams(),
      authorization: `Bearer ${token}`,
      body: JSON.stringify({
        schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"],
        userName: email,
        externalId: `ext-${email}`,
        emails: [{ primary: true, value: email }],
        "urn:ietf:params:scim:schemas:extension:flowplan:2.0:User": { linkExisting: true },
      }),
    });
    return { status: r.status, body: scimAnswer.parse(r.body ?? {}) };
  };
  assert.equal((await link(oldAdmin.email)).status, 404, "before the step");
  const step = dataSteps().find((s) => s.name === ADMIN_EMAIL_VERIFIED_STEP)!;
  await step.run();
  await step.run();
  const linked = await link(oldAdmin.email);
  assert.equal(linked.status, 201);
  assert.equal((await one<{ user_id: string }>("SELECT user_id FROM scim_users WHERE id=?", linked.body.id!))?.user_id, oldAdmin.uid);
  assert.equal((await link(selfSigned.email)).status, 404);
  assert.equal((await one<{ email_verified: number }>("SELECT email_verified FROM users WHERE id=?", selfSigned.uid))?.email_verified, 0);
});
