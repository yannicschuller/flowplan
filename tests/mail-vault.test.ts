// The mail vault (docs/specs/mail.md "Vault"): its cryptography in
// modules/mail/mail-vault.ts (the browser's, run here with Node's WebCrypto) and the
// storage behind /api/mail/vault (modules/mail/mail-vault-server.ts) – ciphertext
// only, versions kept apart, sizes bounded, off while the mail client is off.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { parsedJson, type JsonValue } from "../modules/shared/json-value";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-mail-vault-"));
process.env.APP_URL = "https://flowplan.example.test";
const ORIGIN = "https://flowplan.example.test";
const { run, one, id, tableNames, foreignKeyColumns } = await import("../modules/platform/db");
const { saveInstanceSettings } = await import("../modules/instance/instance-settings");
const vault = await import("../modules/mail/mail-vault");
const { putMailVault, MailVaultConflict } = await import("../modules/mail/mail-vault-server");
const handler = await import("../app/api/mail/vault/handler");
const { USER_REFERENCES } = await import("../modules/auth/account-merge");
const { bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { identityFromToken } = await import("../modules/auth/auth");

const ACCOUNTS = [{ id: "a1", email: "anna@example.org", imap: { host: "imap.example.org", port: 993 }, smtp: { host: "smtp.example.org", port: 465 }, password: "correct horse battery staple" }];

test("vault: create, unlock with passphrase, recovery key and passkey, change, cache key", async () => {
  await assert.rejects(() => vault.createVault("short", {}), /at least 10/);
  const { key, body, recoveryKey } = await vault.createVault("my mail passphrase", ACCOUNTS);
  assert.match(recoveryKey, /^([A-Z2-7]{4}-){12}[A-Z2-7]{4}$/);
  // Nothing readable in what the server stores.
  const stored = JSON.stringify(body);
  for (const secret of ["anna@example.org", "imap.example.org", "correct horse"]) assert.ok(!stored.includes(secret), secret);
  assert.equal(body.passphrase.iterations, 600_000);
  // Passphrase.
  const k1 = await vault.unlockWithPassphrase(body, "my mail passphrase");
  assert.deepEqual(await vault.decryptVault(k1, body.data), ACCOUNTS);
  await assert.rejects(() => vault.unlockWithPassphrase(body, "wrong passphrase!"), vault.DecryptError);
  // Recovery key, typed sloppily.
  const k2 = await vault.unlockWithRecovery(body, recoveryKey.toLowerCase().replace(/-/g, " "));
  assert.deepEqual(await vault.decryptVault(k2, body.data), ACCOUNTS);
  await assert.rejects(() => vault.unlockWithRecovery(body, "nonsense"), vault.DecryptError);
  // A passkey's PRF output.
  const input = vault.newPrfInput();
  const prfOut = new Uint8Array(randomBytes(32));
  const withPrf = await vault.addPrf(body, key, "cred-1_x", input, prfOut);
  assert.deepEqual(vault.prfInput(withPrf, "cred-1_x"), input);
  const k3 = await vault.unlockWithPrf(withPrf, "cred-1_x", prfOut);
  assert.deepEqual(await vault.decryptVault(k3, withPrf.data), ACCOUNTS);
  await assert.rejects(() => vault.unlockWithPrf(withPrf, "cred-1_x", new Uint8Array(32)), vault.DecryptError);
  await assert.rejects(() => vault.unlockWithPrf(withPrf, "other", prfOut), vault.DecryptError);
  assert.equal(vault.removePrf(withPrf, "cred-1_x").prf.length, 0);
  // New contents, new passphrase, new recovery key.
  const changed = await vault.changePassphrase(await vault.sealContents(body, key, [...ACCOUNTS, { id: "a2" }]), key, "another passphrase");
  await assert.rejects(() => vault.unlockWithPassphrase(changed, "my mail passphrase"), vault.DecryptError);
  const changedAccounts = await vault.decryptVault(await vault.unlockWithPassphrase(changed, "another passphrase"), changed.data);
  assert.ok(Array.isArray(changedAccounts));
  assert.equal(changedAccounts.length, 2);
  const renewed = await vault.renewRecovery(changed, key);
  await assert.rejects(() => vault.unlockWithRecovery(renewed.body, recoveryKey), vault.DecryptError);
  await vault.unlockWithRecovery(renewed.body, renewed.recoveryKey);
  // Tampering fails: a wrap moved into the data slot, a flipped byte.
  await assert.rejects(() => vault.decryptVault(key, { ...body.data, iv: body.passphrase.iv }), vault.DecryptError);
  // The device cache: derived from the vault key, bound to its context.
  const c1 = await vault.deriveCacheKey(k1, "a1");
  const c2 = await vault.deriveCacheKey(k2, "a1");
  const ctx = vault.mailCacheContext("a1", "message", "INBOX/42");
  const sealed = await vault.encryptCached(c1, new TextEncoder().encode("Subject: hi"), ctx);
  assert.equal(new TextDecoder().decode(await vault.decryptCached(c2, sealed, ctx)), "Subject: hi");
  await assert.rejects(() => vault.decryptCached(c2, sealed, vault.mailCacheContext("a1", "message", "INBOX/43")), vault.DecryptError);
  const other = await vault.deriveCacheKey(k1, "a2");
  await assert.rejects(() => vault.decryptCached(other, sealed, ctx), vault.DecryptError);
});

async function person(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  return { id: uid, cookie: `flowplan_session=${token}`, identity: (await identityFromToken(token))! };
}
const url = "https://flowplan.example.test/api/mail/vault";
/** What a test PUTs: a raw string as it is, a vault (well formed or not) as JSON. */
type VaultRequestBody = string | { readonly baseVersion: number | null; readonly [field: string]: JsonValue | undefined };
const rawBody = z.string();
// Every answer of the vault route, errors included, is a JSON object.
const vaultAnswer = z.record(z.string(), parsedJson);
const call = async (method: "GET" | "PUT" | "DELETE", cookie: string | null, body?: VaultRequestBody, origin: string | null = ORIGIN) => {
  const headers = new Headers({ "content-type": "application/json" });
  if (cookie) headers.set("cookie", cookie);
  if (origin) headers.set("origin", origin);
  const init: RequestInit = { method, headers };
  if (body !== undefined) {
    const raw = rawBody.safeParse(body);
    init.body = raw.success ? raw.data : JSON.stringify(body);
  }
  const res = await handler[method](new Request(url, init));
  return { status: res.status, body: vaultAnswer.parse(await res.json()) };
};

test("API: off by default (404), then ciphertext with optimistic versions", async () => {
  const anna = await person("Anna");
  assert.equal((await call("GET", anna.cookie)).status, 404);
  const { body } = await vault.createVault("my mail passphrase", ACCOUNTS);
  assert.equal((await call("PUT", anna.cookie, { baseVersion: null, ...body })).status, 404);
  await saveInstanceSettings({ mailClient: true });
  assert.equal((await call("GET", null)).status, 401);
  assert.deepEqual(await call("GET", anna.cookie), { status: 200, body: { vault: null } });
  // Another origin may not write.
  assert.equal((await call("PUT", anna.cookie, { baseVersion: null, ...body }, "https://evil.example")).status, 403);
  const created = await call("PUT", anna.cookie, { baseVersion: null, ...body });
  assert.equal(created.status, 200);
  const first = z.number().int().positive().parse(created.body.version);
  // Creating again: someone else (another tab) was first.
  const again = await call("PUT", anna.cookie, { baseVersion: null, ...body });
  assert.deepEqual([again.status, again.body.version], [409, first]);
  const got = vaultAnswer.parse((await call("GET", anna.cookie)).body.vault);
  assert.equal(got.version, first);
  assert.deepEqual({ ...got, version: undefined, updatedAt: undefined }, { ...body, version: undefined, updatedAt: undefined });
  // Updates name the version they started from.
  assert.equal((await call("PUT", anna.cookie, { baseVersion: first, ...body })).body.version, first + 1);
  const stale = await call("PUT", anna.cookie, { baseVersion: first, ...body });
  assert.deepEqual([stale.status, stale.body.version], [409, first + 1]);
  // Only the shapes the browser makes, bounded.
  for (const bad of [
    { baseVersion: 2 },
    { baseVersion: 2, ...body, extra: 1 },
    { baseVersion: 2, ...body, passphrase: { ...body.passphrase, iterations: 1000 } },
    { baseVersion: 2, ...body, format: 2 },
    { baseVersion: 2, ...body, data: { ...body.data, ct: "not base64!" } },
    { baseVersion: 2, ...body, prf: [{ credentialId: "x", input: "AA==", wrap: body.recovery }, { credentialId: "x", input: "AA==", wrap: body.recovery }] },
    { baseVersion: 0, ...body },
    "not json",
  ])
    assert.equal((await call("PUT", anna.cookie, bad)).status, 400, JSON.stringify(bad).slice(0, 80));
  const huge = { baseVersion: 2, ...body, data: { ...body.data, ct: "A".repeat(vault.MAIL_VAULT_MAX_BYTES - 100) } };
  assert.equal((await call("PUT", anna.cookie, huge)).status, 413);
  // Only ciphertext in the database.
  const row = await one<Record<string, string>>("SELECT * FROM mail_vault WHERE user_id=?", anna.id);
  assert.ok(row && !JSON.stringify(row).includes("anna@example.org"));
  // Another person sees nothing of it.
  const ben = await person("Ben");
  assert.deepEqual((await call("GET", ben.cookie)).body, { vault: null });
  // Reset.
  assert.deepEqual(await call("DELETE", anna.cookie), { status: 200, body: { deleted: true } });
  assert.deepEqual((await call("GET", anna.cookie)).body, { vault: null });
  assert.deepEqual(await call("DELETE", anna.cookie), { status: 200, body: { deleted: false } });
  // A vault made again after the reset never takes a version the old one had: a device
  // that still holds the old version cannot overwrite it.
  const remade = await putMailVault(anna, { baseVersion: null, ...body }, Date.now() + 1000);
  assert.ok(remade.version > first + 1);
  await assert.rejects(() => putMailVault(anna, { baseVersion: first + 1, ...body }), MailVaultConflict);
});

test("bootstrap: the mail client's settings only while it is on; the vault goes with the account", async () => {
  const cara = await person("Cara");
  const wid = await createWorkspace(cara.id, "Cara");
  const boot = await bootstrap(cara.identity, wid);
  assert.deepEqual(boot.instance?.mailClient, { relay: "/api/mail/relay", ai: false, share: true, serial: true, oauth: { microsoft: null }, connections: 4, dailyMb: 2048 });
  await assert.rejects(() => saveInstanceSettings({ mailClientMicrosoftId: "not-a-guid" }));
  await assert.rejects(() => saveInstanceSettings({ mailRelayDenyHosts: ["http://x"] }));
  // Gmail signs in with an app password only: a Google client id of an
  // earlier beta, still in the database, is ignored.
  await run("INSERT INTO instance_settings(key,value) VALUES(?,?)", "mailClientGoogleId", JSON.stringify("1234-abc.apps.googleusercontent.com"));
  await saveInstanceSettings({ mailClientAi: true, mailClientMicrosoftId: "00000000-1111-2222-3333-444444444444" });
  assert.deepEqual((await bootstrap(cara.identity, wid)).instance?.mailClient?.oauth, { microsoft: "00000000-1111-2222-3333-444444444444" });
  process.env.FLOWPLAN_MAIL_CLIENT = "off";
  assert.equal((await bootstrap(cara.identity, wid)).instance?.mailClient, undefined, "the environment wins");
  delete process.env.FLOWPLAN_MAIL_CLIENT;
  await saveInstanceSettings({ mailClient: false });
  assert.equal((await bootstrap(cara.identity, wid)).instance?.mailClient, undefined);
  // The table refers to users: listed for merging, removed with the account (ON DELETE CASCADE as well).
  assert.ok((await tableNames()).includes("mail_vault"));
  assert.deepEqual(await foreignKeyColumns("mail_vault", "users"), ["user_id"]);
  assert.equal(USER_REFERENCES["mail_vault.user_id"], "move");
});

test("Content Security Policy: the ISPDB, Microsoft's token endpoint only with a client id, nothing while off", async () => {
  const { contentSecurityPolicy } = await import("../proxy");
  const { mailClientConnectOrigins } = await import("../modules/mail/mail-client-config");
  const connect = (policy: string) => policy.split("; ").find((d) => d.startsWith("connect-src"))!;
  const base = { mailClient: true, mailClientMicrosoftId: "" };
  const microsoft = "00000000-1111-2222-3333-444444444444";
  assert.deepEqual(mailClientConnectOrigins({ ...base, mailClient: false, mailClientMicrosoftId: microsoft }), []);
  assert.deepEqual(mailClientConnectOrigins(base), ["https://autoconfig.thunderbird.net"]);
  assert.deepEqual(mailClientConnectOrigins({ ...base, mailClientMicrosoftId: "00000000-1111-2222-3333-444444444444" }), ["https://autoconfig.thunderbird.net", "https://login.microsoftonline.com"]);
  assert.deepEqual(mailClientConnectOrigins({ ...base, mailClientMicrosoftId: microsoft }, { FLOWPLAN_MAIL_CLIENT: "off" }), []);
  // The building block "mail" switched off for the instance: off as well (#1437).
  assert.deepEqual(mailClientConnectOrigins({ ...base, modulesOff: ["mail"] }), []);
  assert.deepEqual(mailClientConnectOrigins({ ...base, modulesOff: ["chat"] }), ["https://autoconfig.thunderbird.net"]);
  assert.equal(connect(contentSecurityPolicy("n", false)), "connect-src 'self'");
  assert.equal(connect(contentSecurityPolicy("n", false, [], true, [], { google: true }, ["wss://flowplan.example.test", "https://login.microsoftonline.com"])), "connect-src 'self' wss://flowplan.example.test https://login.microsoftonline.com");
});

test("vault: apps unlock with the secret they keep behind their biometrics; removing the entry revokes", async () => {
  const { key, body } = await vault.createVault("my mail passphrase", ACCOUNTS);
  assert.deepEqual(body.devices, []);
  const phone = new Uint8Array(randomBytes(32)),
    tablet = new Uint8Array(randomBytes(32));
  const one1 = await vault.addDevice(body, key, phone, "Flowplan app · iPhone", 1000);
  const two = await vault.addDevice(one1.body, key, tablet, "Flowplan app · iPad");
  assert.notEqual(one1.id, two.id);
  assert.match(one1.id, /^[A-Za-z0-9_-]{22}$/);
  assert.deepEqual(
    two.body.devices!.map((d) => [d.label, d.wrap.alg]),
    [
      ["Flowplan app · iPhone", "HKDF-SHA256/AES-256-GCM"],
      ["Flowplan app · iPad", "HKDF-SHA256/AES-256-GCM"],
    ],
  );
  assert.equal(two.body.devices![0].createdAt, 1000);
  // Each app's secret finds its own entry.
  const viaPhone = await vault.unlockWithDevice(two.body, phone);
  assert.equal(viaPhone.id, one1.id);
  assert.deepEqual(await vault.decryptVault(viaPhone.key, body.data), ACCOUNTS);
  assert.equal((await vault.unlockWithDevice(two.body, tablet)).id, two.id);
  // A wrong secret, or a PRF output, opens nothing (its own HKDF info).
  await assert.rejects(() => vault.unlockWithDevice(two.body, new Uint8Array(randomBytes(32))), vault.DecryptError);
  const withPrf = await vault.addPrf(two.body, key, "cred-1", new Uint8Array(32), phone);
  await assert.rejects(() => vault.unlockWithPrf(withPrf, "cred-1", tablet), vault.DecryptError);
  assert.notDeepEqual(withPrf.prf[0].wrap, withPrf.devices![0].wrap);
  // Removed: that app is out, the other stays.
  const removed = vault.removeDevice(two.body, one1.id);
  await assert.rejects(() => vault.unlockWithDevice(removed, phone), vault.DecryptError);
  assert.equal((await vault.unlockWithDevice(removed, tablet)).id, two.id);
  // Only 32-byte secrets, at most MAIL_VAULT_MAX_DEVICES.
  await assert.rejects(() => vault.addDevice(body, key, new Uint8Array(16), "x"), /32 bytes/);
  let many = body;
  for (let i = 0; i < vault.MAIL_VAULT_MAX_DEVICES; i++) many = (await vault.addDevice(many, key, new Uint8Array(randomBytes(32)), `App ${i}`)).body;
  await assert.rejects(() => vault.addDevice(many, key, phone, "one more"), /At most/);
  // Stored by the server; a browser of an older build (no `devices`) keeps them.
  const { getMailVault } = await import("../modules/mail/mail-vault-server");
  const carla = { id: id() };
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", carla.id, carla.id, "Carla", "carla@example.test");
  // A new vault starts at the time in ms (putMailVault), each save counts on from there.
  const made = (await putMailVault(carla, { baseVersion: null, ...two.body })).version;
  assert.deepEqual((await getMailVault(carla))!.devices, two.body.devices);
  const { devices: _left, ...older } = two.body;
  await putMailVault(carla, { baseVersion: made, ...older });
  assert.deepEqual((await getMailVault(carla))!.devices, two.body.devices);
  await putMailVault(carla, { baseVersion: made + 1, ...removed });
  assert.deepEqual((await getMailVault(carla))!.devices!.map((d) => d.id), [two.id]);
  await putMailVault(carla, { baseVersion: made + 2, ...removed, devices: [] });
  assert.deepEqual((await getMailVault(carla))!.devices, []);
  // Shapes: unique ids, bounded.
  for (const bad of [
    { ...removed, devices: [...two.body.devices!, two.body.devices![0]] },
    { ...removed, devices: [{ ...two.body.devices![0], label: "x".repeat(101) }] },
    { ...removed, devices: [{ ...two.body.devices![0], extra: 1 }] },
    { ...removed, devices: [{ ...two.body.devices![0], id: "no spaces" }] },
  ])
    await assert.rejects(() => putMailVault(carla, { baseVersion: made + 3, ...bad }));
  await assert.rejects(() => putMailVault(carla, { baseVersion: made + 3, ...many, devices: [...many.devices!, two.body.devices![0]] }));
});

test("the building block “mail” switched off for the instance switches the mail client off", async () => {
  const { mailClientPolicyOf } = await import("../modules/mail/mail-client-config");
  const { instanceSettings } = await import("../modules/instance/instance-settings");
  const on = { ...(await instanceSettings()), modulesOff: [], mailClient: true };
  assert.ok(mailClientPolicyOf(on, {}));
  assert.equal(mailClientPolicyOf({ ...on, modulesOff: ["mail"] }, {}), null);
  // Only its own block counts, and the block alone does not switch it on.
  assert.ok(mailClientPolicyOf({ ...on, modulesOff: ["chat"] }, {}));
  assert.equal(mailClientPolicyOf({ ...on, mailClient: false }, {}), null);
});
