// Shared mailboxes (docs/specs/mail.md "Shared mailboxes"): the browser's
// key handling in modules/mail/mail-vault.ts (vault key pair, mailbox keys sealed per
// person, new keys on removal) run with Node's WebCrypto, and the storage
// and access checks behind /api/mail/shares (modules/mail/mail-shares.ts) – the
// server stores ciphertext and sealed keys only, and answers 404 to anyone
// without access.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { JsonValue } from "../modules/shared/json-value";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-mail-shares-"));
process.env.APP_URL = "https://flowplan.example.test";
const ORIGIN = "https://flowplan.example.test";
const { run, all, id, foreignKeyColumns } = await import("../modules/platform/db");
const { saveInstanceSettings } = await import("../modules/instance/instance-settings");
const vault = await import("../modules/mail/mail-vault");
const handler = await import("../app/api/mail/shares/handler");
const vaultHandler = await import("../app/api/mail/vault/handler");
const { USER_REFERENCES } = await import("../modules/auth/account-merge");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { identityFromToken } = await import("../modules/auth/auth");
const { sealedKey } = await import("../modules/auth/e2ee-server");

const ACCOUNT = {
  id: "shared1",
  email: "team@example.org",
  name: "Team",
  label: "",
  imap: { host: "imap.example.org", port: 993, user: "team@example.org" },
  smtp: { host: "smtp.example.org", port: 465, user: "team@example.org" },
  auth: { kind: "password", password: "correct horse battery staple" },
  signature: "",
  sentSavedByServer: false,
};
const SECRETS = ["team@example.org", "imap.example.org", "correct horse"];

type Person = Awaited<ReturnType<typeof person>>;
type MailKeys = { key: Awaited<ReturnType<typeof vault.createVault>>["key"] | null; privateKey: CryptoKey | null; publicKey: string };
async function person(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  const keys: MailKeys = { key: null, privateKey: null, publicKey: "" };
  return { id: uid, cookie: `flowplan_session=${token}`, identity: (await identityFromToken(token))!, ...keys };
}

const call = async (method: "GET" | "POST", who: Person | null, body?: JsonValue, query = "") => {
  const headers = new Headers({ "content-type": "application/json", origin: ORIGIN });
  if (who) headers.set("cookie", who.cookie);
  const init: RequestInit = { method, headers };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await handler[method](new Request(`${ORIGIN}/api/mail/shares${query}`, init));
  return { status: res.status, body: z.json().parse(await res.json()) };
};
// A person sets up mail: a vault with its key pair, stored through the API.
async function setUpMail(p: Person) {
  const created = await vault.createVault("my mail passphrase", { v: 1, accounts: [] }, 100_000);
  const ensured = await vault.ensureIdentity(created.body, created.key);
  assert.equal(ensured.added, true);
  const body = { ...ensured.body, passphrase: await vault.wrapWithPassphrase(created.key, "my mail passphrase") };
  const req = new Request(`${ORIGIN}/api/mail/vault`, { method: "PUT", headers: { "content-type": "application/json", origin: ORIGIN, cookie: p.cookie }, body: JSON.stringify({ baseVersion: null, ...body }) });
  assert.equal((await vaultHandler.PUT(req)).status, 200);
  p.key = created.key;
  p.privateKey = ensured.privateKey;
  p.publicKey = body.identity!.publicKey;
}
// What a member's browser does with the list: open the key, decrypt.
const sharePerson = z.looseObject({ userId: z.string(), name: z.string() });
const keyHolder = sharePerson.extend({ publicKey: z.string() });
// The answer of GET /api/mail/shares (SharedMailboxInfo in modules/mail/mail-shares.ts).
const sharedMailbox = z.looseObject({
  id: z.string(),
  role: z.enum(["owner", "member"]),
  owner: sharePerson,
  keyVersion: z.number(),
  rotatePending: z.boolean(),
  data: z.object({ alg: z.literal("AES-256-GCM"), v: z.number(), iv: z.string(), ct: z.string() }),
  myKey: sealedKey.nullable(),
  holders: z.array(keyHolder),
  pending: z.array(keyHolder),
  waiting: z.array(sharePerson),
});
const shareCandidates = z.looseObject({
  people: z.array(z.looseObject({ name: z.string(), publicKey: z.string().nullish() })),
  workspaces: z.array(z.looseObject({ name: z.string() })),
});
async function openShared(p: Person, info: z.infer<typeof sharedMailbox>) {
  assert.ok(info.myKey, "a sealed key for this person");
  const key = await vault.openMailboxKey(info.myKey, p.privateKey!, info.id, info.keyVersion);
  return { key, account: await vault.decryptShare(key, info.id, info.data) };
}
const shareOf = async (p: Person, shareId: string) => z.object({ shares: z.array(sharedMailbox) }).parse((await call("GET", p)).body).shares.find((s) => s.id === shareId)!;

test("crypto: a vault key pair, mailbox keys sealed per person and bound to mailbox and version", async () => {
  const { key, body } = await vault.createVault("my mail passphrase", {}, 100_000);
  const { body: withId, privateKey, added } = await vault.ensureIdentity(body, key);
  assert.ok(added && withId.identity);
  // Unlocking again opens the same private key; ensureIdentity keeps it.
  const again = await vault.ensureIdentity(withId, await vault.unlockWithPassphrase(withId, "my mail passphrase"));
  assert.equal(again.added, false);
  const mailbox = await vault.newMailboxKey(1);
  const sealed = await vault.sealMailboxKey(mailbox, withId.identity!.publicKey, "s1");
  for (const pk of [privateKey, again.privateKey]) assert.deepEqual((await vault.openMailboxKey(sealed, pk, "s1", 1)).raw, mailbox.raw);
  // Another mailbox, another version, another person's key: nothing opens.
  await assert.rejects(() => vault.openMailboxKey(sealed, privateKey, "s2", 1));
  await assert.rejects(() => vault.openMailboxKey(sealed, privateKey, "s1", 2));
  const otherKey = (await vault.createVault("other passphrase!", {}, 100_000)).key;
  const other = await vault.createIdentity(otherKey);
  await assert.rejects(() => vault.openMailboxKey(sealed, other.privateKey, "s1", 1));
  // The account: readable only with the key of that mailbox and version.
  const data = await vault.encryptShare(mailbox, "s1", ACCOUNT);
  for (const secret of SECRETS) assert.ok(!JSON.stringify(data).includes(secret));
  assert.deepEqual(await vault.decryptShare(mailbox, "s1", data), ACCOUNT);
  await assert.rejects(() => vault.decryptShare(mailbox, "s2", data), vault.DecryptError);
  const next = await vault.newMailboxKey(2);
  await assert.rejects(() => vault.decryptShare(next, "s1", data), vault.DecryptError);
  // The private key is stored only encrypted with the vault key.
  assert.ok(!JSON.stringify(withId.identity).includes("PRIVATE"));
  await assert.rejects(() => vault.openIdentity(otherKey, withId.identity!), vault.DecryptError);
});

test("API: share, members by person and workspace, roles, removal with a new key; the server stores no secret", async () => {
  const anna = await person("Anna");
  const ben = await person("Ben");
  const cara = await person("Cara");
  const dora = await person("Dora");
  const eve = await person("Eve");
  // Off: 404 for everything.
  assert.equal((await call("GET", anna)).status, 404);
  await saveInstanceSettings({ mailClient: true });
  assert.equal((await call("GET", null)).status, 401);
  const ws = await createWorkspace(anna.id, "Team");
  await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,'editor'),(?,?,'editor'),(?,?,'viewer')", ws, ben.id, ws, cara.id, ws, dora.id);
  for (const p of [anna, ben, cara]) await setUpMail(p);

  // Anna shares her account: encrypted with a new mailbox key, sealed for her.
  const shareId = randomUUID();
  const k1 = await vault.newMailboxKey(1);
  const created = await call("POST", anna, { action: "create", id: shareId, data: await vault.encryptShare(k1, shareId, ACCOUNT), key: await vault.sealMailboxKey(k1, anna.publicKey, shareId) });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  // Another origin may not write.
  const evil = await handler.POST(new Request(`${ORIGIN}/api/mail/shares`, { method: "POST", headers: { "content-type": "application/json", origin: "https://evil.example", cookie: anna.cookie }, body: "{}" }));
  assert.equal(evil.status, 403);

  // Candidates: people sharing a workspace, with public keys (Dora has no vault).
  const candidates = shareCandidates.parse((await call("GET", anna, undefined, "?candidates=1")).body);
  assert.deepEqual(candidates.people.map((p) => [p.name, !!p.publicKey]), [["Ben", true], ["Cara", true], ["Dora", false]]);
  assert.deepEqual(candidates.workspaces.map((w) => w.name), ["Team"]);

  // Ben gets it by person; Eve (no common workspace) cannot be added.
  assert.equal((await call("POST", anna, { action: "people.add", shareId, keyVersion: 1, people: [{ userId: eve.id, sealed: null }] })).status, 404);
  assert.equal((await call("POST", anna, { action: "people.add", shareId, keyVersion: 1, people: [{ userId: ben.id, sealed: await vault.sealMailboxKey(k1, ben.publicKey, shareId) }] })).status, 200);
  const benView = await shareOf(ben, shareId);
  assert.equal(benView.role, "member");
  assert.equal(benView.owner.name, "Anna");
  assert.deepEqual((await openShared(ben, benView)).account, ACCOUNT);

  // Non-members: 404 on every action, nothing listed.
  assert.deepEqual((await call("GET", cara)).body, { shares: [] });
  for (const body of [
    { action: "update", shareId, keyVersion: 1, baseVersion: 1, data: benView.data },
    { action: "delete", shareId },
    { action: "people.remove", shareId, userId: ben.id },
    { action: "keys.seal", shareId, keyVersion: 1, keys: [{ userId: cara.id, sealed: benView.myKey }] },
    { action: "workspace.set", shareId, workspaceId: ws },
  ])
    assert.equal((await call("POST", cara, body)).status, 404, body.action);
  // A member may not share on, remove others, set the workspace or delete.
  assert.equal((await call("POST", ben, { action: "people.add", shareId, keyVersion: 1, people: [{ userId: cara.id, sealed: null }] })).status, 403);
  assert.equal((await call("POST", ben, { action: "delete", shareId })).status, 403);
  assert.equal((await call("POST", ben, { action: "workspace.set", shareId, workspaceId: ws })).status, 403);
  // Strict shapes.
  assert.equal((await call("POST", anna, { action: "update", shareId, keyVersion: 1, baseVersion: 1, data: { ...benView.data, extra: 1 } })).status, 400);

  // The whole workspace: Cara (vault) is pending, Dora (no vault) waiting.
  assert.equal((await call("POST", anna, { action: "workspace.set", shareId, workspaceId: ws })).status, 200);
  const caraBefore = await shareOf(cara, shareId);
  assert.equal(caraBefore.myKey, null);
  assert.deepEqual(caraBefore.pending.map((p) => p.name), ["Cara"]);
  assert.deepEqual(caraBefore.waiting.map((p) => p.name), ["Dora"]);
  // Cara cannot seal for herself (no key); Ben, who has it, does (any holder).
  assert.equal((await call("POST", cara, { action: "keys.seal", shareId, keyVersion: 1, keys: [{ userId: cara.id, sealed: benView.myKey }] })).status, 409);
  assert.equal((await call("POST", ben, { action: "keys.seal", shareId, keyVersion: 1, keys: [{ userId: cara.id, sealed: await vault.sealMailboxKey(k1, cara.publicKey, shareId) }] })).status, 200);
  // Not for someone without access.
  assert.equal((await call("POST", ben, { action: "keys.seal", shareId, keyVersion: 1, keys: [{ userId: eve.id, sealed: benView.myKey }] })).status, 404);
  assert.deepEqual((await openShared(cara, await shareOf(cara, shareId))).account, ACCOUNT);

  // A member writes the account back (a new OAuth token): versions checked.
  const updated = { ...ACCOUNT, signature: "Team Flowplan" };
  assert.equal((await call("POST", ben, { action: "update", shareId, keyVersion: 1, baseVersion: 1, data: await vault.encryptShare(k1, shareId, updated) })).status, 200);
  assert.equal((await call("POST", ben, { action: "update", shareId, keyVersion: 1, baseVersion: 1, data: await vault.encryptShare(k1, shareId, updated) })).status, 409);

  // Anna removes Ben: his key row goes, the mailbox needs a new key.
  const removed = await call("POST", anna, { action: "people.remove", shareId, userId: ben.id });
  // Ben is still a workspace member, so he keeps access: removing the person row alone is not enough.
  assert.deepEqual(removed.body, { ok: true, rotate: false, stillHasAccess: true });
  await run("DELETE FROM members WHERE workspace_id=? AND user_id=?", ws, ben.id);
  assert.deepEqual((await call("GET", ben)).body, { shares: [] });
  assert.equal((await call("POST", ben, { action: "update", shareId, keyVersion: 1, baseVersion: 2, data: benView.data })).status, 404);
  // Listing drops his stale key and marks the rotation; Anna rotates for exactly the remaining holders.
  const annaView = await shareOf(anna, shareId);
  assert.equal(annaView.rotatePending, true);
  assert.deepEqual(annaView.holders.map((h) => h.name).sort(), ["Anna", "Cara"]);
  assert.equal((await all("SELECT 1 FROM mail_share_keys WHERE share_id=? AND user_id=?", shareId, ben.id)).length, 0);
  const k2 = await vault.newMailboxKey(2);
  const data2 = await vault.encryptShare(k2, shareId, updated);
  const sealFor = async (holders: { userId: string; publicKey: string }[]) => Promise.all(holders.map(async (h) => ({ userId: h.userId, sealed: await vault.sealMailboxKey(k2, h.publicKey, shareId) })));
  // Sealing for Ben too (or leaving Cara out) is refused.
  const withBen = [...annaView.holders, { userId: ben.id, publicKey: ben.publicKey }];
  assert.equal((await call("POST", anna, { action: "rotate", shareId, keyVersion: 2, baseVersion: 2, data: data2, keys: await sealFor(withBen) })).status, 409);
  assert.equal((await call("POST", anna, { action: "rotate", shareId, keyVersion: 2, baseVersion: 2, data: data2, keys: await sealFor(annaView.holders.filter((h) => h.name === "Anna")) })).status, 409);
  assert.equal((await call("POST", cara, { action: "rotate", shareId, keyVersion: 2, baseVersion: 2, data: data2, keys: await sealFor(annaView.holders) })).status, 200);
  const caraAfter = await shareOf(cara, shareId);
  assert.equal(caraAfter.keyVersion, 2);
  assert.equal(caraAfter.rotatePending, false);
  assert.deepEqual((await openShared(cara, caraAfter)).account, updated);
  // Ben's old key does not open the new data.
  await assert.rejects(() => vault.decryptShare(k1, shareId, caraAfter.data));

  // Nothing secret on the server: ciphertext and sealed keys only.
  for (const table of ["mail_shares", "mail_share_keys", "mail_share_people", "mail_vault"]) {
    const rows = JSON.stringify(await all(`SELECT * FROM ${table}`));
    for (const secret of [...SECRETS, "Team Flowplan"]) assert.ok(!rows.includes(secret), `${table}: ${secret}`);
  }

  // The owner stays; a member leaves; Cara cannot delete.
  assert.equal((await call("POST", cara, { action: "people.remove", shareId, userId: anna.id })).status, 403);
  assert.equal((await call("POST", anna, { action: "people.remove", shareId, userId: anna.id })).status, 409);
  assert.equal((await call("POST", cara, { action: "delete", shareId })).status, 403);

  // Sharing switched off: nothing new, existing keeps working.
  await saveInstanceSettings({ mailClientShare: false });
  assert.equal((await call("POST", anna, { action: "people.add", shareId, keyVersion: 2, people: [{ userId: dora.id, sealed: null }] })).status, 403);
  const another = randomUUID();
  assert.equal((await call("POST", anna, { action: "create", id: another, data: data2, key: await vault.sealMailboxKey(k2, anna.publicKey, another) })).status, 403);
  assert.equal((await shareOf(cara, shareId)).keyVersion, 2);
  await saveInstanceSettings({ mailClientShare: true });

  // A vault made anew (new key pair): the old sealed key goes, access stays (pending again).
  await run("DELETE FROM mail_vault WHERE user_id=?", cara.id);
  await setUpMail(cara);
  const caraNew = await shareOf(cara, shareId);
  assert.equal(caraNew.myKey, null);
  assert.ok(caraNew.pending.some((p) => p.userId === cara.id));

  // Deleting: owner only, for everyone.
  assert.equal((await call("POST", anna, { action: "delete", shareId })).status, 200);
  assert.deepEqual((await call("GET", cara)).body, { shares: [] });
  assert.equal((await all("SELECT 1 FROM mail_share_keys WHERE share_id=?", shareId)).length, 0);

  // The tables refer to users: listed for merging, removed with the account.
  assert.deepEqual(await foreignKeyColumns("mail_shares", "users"), ["owner_id"]);
  assert.deepEqual(await foreignKeyColumns("mail_share_people", "users"), ["user_id"]);
  assert.deepEqual(await foreignKeyColumns("mail_share_keys", "users"), ["user_id"]);
  for (const key of ["mail_shares.owner_id", "mail_share_people.user_id", "mail_share_keys.user_id"]) assert.equal(USER_REFERENCES[key], "move");
});
