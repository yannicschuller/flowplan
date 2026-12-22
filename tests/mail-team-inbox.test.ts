// The team inbox of shared mailboxes (#1442, docs/specs/mail.md "Team
// inbox"): the document's logic (modules/mail/mail-app/team-inbox.ts – conversation
// keys from the root Message-ID, assign/status/notes, views, pruning), its
// encryption with the mailbox key (modules/mail/mail-vault.ts) and the storage behind
// /api/mail/shares?inbox= and "inbox.save" (modules/mail/mail-share-inbox.ts): the
// server keeps ciphertext and a version only, 404 without access, 409 when
// stale, and a new mailbox key carries the document along.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { JsonValue } from "../modules/shared/json-value";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-mail-team-"));
process.env.APP_URL = "https://flowplan.example.test";
const ORIGIN = "https://flowplan.example.test";
const { run, all, id } = await import("../modules/platform/db");
const { saveInstanceSettings } = await import("../modules/instance/instance-settings");
const vault = await import("../modules/mail/mail-vault");
const team = await import("../modules/mail/mail-app/team-inbox");
const handler = await import("../app/api/mail/shares/handler");
const vaultHandler = await import("../app/api/mail/vault/handler");
const { createWorkspace } = await import("../modules/workspaces/seed");

const ACCOUNT = {
  id: "team1",
  email: "support@example.org",
  name: "Support",
  label: "",
  imap: { host: "imap.example.org", port: 993, user: "support@example.org" },
  smtp: { host: "smtp.example.org", port: 465, user: "support@example.org" },
  auth: { kind: "password", password: "correct horse battery staple" },
  signature: "",
  sentSavedByServer: false,
};

test("conversation key: the root Message-ID, the same whichever mails of it are loaded", async () => {
  const root = { messageId: "<A@x.test>", subject: "Hi", date: 1 };
  const reply = { messageId: "<b@x.test>", inReplyTo: "<a@x.test>", references: ["<a@x.test>"], subject: "Re: Hi", date: 2 };
  const reply2 = { messageId: "<c@x.test>", inReplyTo: "<b@x.test>", references: ["<a@x.test>", "<b@x.test>"], subject: "Re: Hi", date: 3 };
  assert.equal(team.rootMessageId([root]), "<a@x.test>");
  assert.equal(team.rootMessageId([reply2]), "<a@x.test>");
  assert.equal(team.rootMessageId([root, reply, reply2]), "<a@x.test>");
  // Only In-Reply-To: its parent.
  assert.equal(team.rootMessageId([{ messageId: "<d@x.test>", inReplyTo: "<a@x.test>", date: 2 }]), "<a@x.test>");
  assert.equal(team.rootMessageId([{ messageId: null, date: 1 }]), null);
  const key = await team.conversationKey("<A@x.test>");
  assert.match(key, /^[0-9a-f]{32}$/);
  assert.equal(key, await team.conversationKey("<a@x.test>"));
  assert.notEqual(key, await team.conversationKey("<b@x.test>"));
  // Not the plain SHA-256 of the Message-ID (domain-separated).
  assert.notEqual(key, createHash("sha256").update("<a@x.test>").digest("hex").slice(0, 32));
});

test("document: assign, status, notes (own ones removed only), empty entries go, views and a newer mail reopening", async () => {
  const k = await team.conversationKey("<a@x.test>");
  let inbox = team.emptyTeamInbox();
  inbox = team.applyTeamOp(inbox, { kind: "assign", key: k, userId: "ben", at: 100 });
  assert.deepEqual(inbox.items[k], { assignee: "ben", status: "open", notes: [], at: 100 });
  inbox = team.applyTeamOp(inbox, { kind: "status", key: k, status: "waiting", at: 200 });
  inbox = team.applyTeamOp(inbox, { kind: "note", key: k, note: { id: "n1", author: "anna", text: "  Called them, waiting for the invoice. ", at: 210 } });
  assert.equal(inbox.items[k].notes[0].text, "Called them, waiting for the invoice.");
  // The same note twice (a retry after a conflict) once only.
  assert.equal(team.applyTeamOp(inbox, { kind: "note", key: k, note: { id: "n1", author: "anna", text: "x", at: 1 } }), inbox);
  // Someone else's note stays.
  assert.equal(team.applyTeamOp(inbox, { kind: "note.remove", key: k, noteId: "n1", by: "ben" }).items[k].notes.length, 1);

  // Views: Ben's, waiting; a mail after the change reopens it.
  assert.equal(team.inTeamView("mine", inbox.items[k], 150, "ben"), true);
  assert.equal(team.inTeamView("mine", inbox.items[k], 150, "anna"), false);
  assert.equal(team.inTeamView("waiting", inbox.items[k], 150, "ben"), true);
  assert.equal(team.inTeamView("open", inbox.items[k], 150, "ben"), false);
  assert.equal(team.inTeamView("open", inbox.items[k], 300, "ben"), true);
  assert.equal(team.reopened(inbox.items[k], 300), true);
  assert.equal(team.inTeamView("unassigned", inbox.items[k], 150, "ben"), false);
  // Untracked conversations: open and unassigned.
  assert.equal(team.inTeamView("unassigned", undefined, 1, "ben"), true);
  assert.equal(team.inTeamView("open", undefined, 1, "ben"), true);
  assert.equal(team.inTeamView("done", undefined, 1, "ben"), false);
  assert.equal(team.assignedTo(inbox, "ben"), 1);
  const done = team.applyTeamOp(inbox, { kind: "status", key: k, status: "done", at: 400 });
  assert.equal(team.assignedTo(done, "ben"), 0);
  assert.equal(team.inTeamView("mine", done.items[k], 300, "ben"), false);
  assert.equal(team.inTeamView("done", done.items[k], 300, "ben"), true);

  // Back to nothing: the entry goes.
  let cleared = team.applyTeamOp(inbox, { kind: "note.remove", key: k, noteId: "n1", by: "anna" });
  cleared = team.applyTeamOp(cleared, { kind: "status", key: k, status: "open", at: 500 });
  cleared = team.applyTeamOp(cleared, { kind: "assign", key: k, userId: null, at: 500 });
  assert.deepEqual(cleared.items, {});

  // What a browser decrypted is checked.
  assert.deepEqual(team.normalizeTeamInbox({ items: { nothex: { status: "open" }, [k]: { status: "bogus", assignee: 5, notes: [{ id: "n", text: "t", author: "a", at: 1 }, { nope: 1 }] } } }), {
    v: 1,
    items: { [k]: { assignee: null, status: "open", notes: [{ id: "n", author: "a", text: "t", at: 1 }], at: 0 } },
  });
});

test("pruning: the conversations done longest ago go first; null when nothing helps", async () => {
  let inbox = team.emptyTeamInbox();
  const keys: string[] = [];
  for (let i = 0; i < 20; i++) {
    const k = await team.conversationKey(`<m${i}@x.test>`);
    keys.push(k);
    inbox = team.applyTeamOp(inbox, { kind: "status", key: k, status: i < 10 ? "done" : "waiting", at: 1000 + i });
    inbox = team.applyTeamOp(inbox, { kind: "note", key: k, note: { id: `n${i}`, author: "a", text: "x".repeat(200), at: 1 } });
  }
  const size = JSON.stringify(inbox).length;
  const pruned = team.pruneTeamInbox(inbox, size - 300)!;
  assert.ok(pruned);
  assert.equal(pruned.items[keys[0]], undefined);
  assert.ok(pruned.items[keys[1]]);
  assert.ok(pruned.items[keys[19]]);
  assert.equal(team.pruneTeamInbox(inbox, size), inbox);
  assert.equal(team.pruneTeamInbox(inbox, 100), null);
});

test("crypto: the team document opens only with the mailbox key, bound to the mailbox, the version and its own purpose", async () => {
  const k1 = await vault.newMailboxKey(1);
  const doc = { v: 1, items: {} };
  const data = await vault.encryptShareInbox(k1, "s1", doc);
  assert.deepEqual(await vault.decryptShareInbox(k1, "s1", data), doc);
  await assert.rejects(() => vault.decryptShareInbox(k1, "s2", data));
  const other = await vault.newMailboxKey(1);
  await assert.rejects(() => vault.decryptShareInbox(other, "s1", data));
  // Never taken for the account, nor the other way round.
  await assert.rejects(() => vault.decryptShare(k1, "s1", data));
  const account = await vault.encryptShare(k1, "s1", ACCOUNT);
  await assert.rejects(() => vault.decryptShareInbox(k1, "s1", account));
});

type Person = Awaited<ReturnType<typeof person>>;
type MailKeys = { privateKey: CryptoKey | null; publicKey: string };
async function person(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  const keys: MailKeys = { privateKey: null, publicKey: "" };
  return { id: uid, cookie: `flowplan_session=${token}`, ...keys };
}
const call = async (method: "GET" | "POST", who: Person, body?: JsonValue, query = "") => {
  const init: RequestInit = { method, headers: { "content-type": "application/json", origin: ORIGIN, cookie: who.cookie } };
  if (body !== undefined) init.body = JSON.stringify(body);
  const req = new Request(`${ORIGIN}/api/mail/shares${query}`, init);
  const res = await handler[method](req);
  return { status: res.status, body: z.json().parse(await res.json()) };
};
// What GET /api/mail/shares answers, as far as this test reads it.
const inboxAnswer = z.object({ inbox: z.object({ keyVersion: z.number(), version: z.number(), data: z.object({ alg: z.literal("AES-256-GCM"), v: z.number(), iv: z.string(), ct: z.string() }) }) });
const sharesAnswer = z.object({
  shares: z.array(z.object({ id: z.string(), rotatePending: z.boolean(), version: z.number(), data: z.json(), holders: z.array(z.object({ userId: z.string(), publicKey: z.string() })) })),
});
async function setUpMail(p: Person) {
  const created = await vault.createVault("my mail passphrase", { v: 1, accounts: [] }, 100_000);
  const ensured = await vault.ensureIdentity(created.body, created.key);
  const body = { ...ensured.body, passphrase: await vault.wrapWithPassphrase(created.key, "my mail passphrase") };
  const req = new Request(`${ORIGIN}/api/mail/vault`, { method: "PUT", headers: { "content-type": "application/json", origin: ORIGIN, cookie: p.cookie }, body: JSON.stringify({ baseVersion: null, ...body }) });
  assert.equal((await vaultHandler.PUT(req)).status, 200);
  p.privateKey = ensured.privateKey;
  p.publicKey = body.identity!.publicKey;
}

test("API: members read and write the encrypted document, versions checked, nothing readable on the server, a new key carries it along", async () => {
  await saveInstanceSettings({ mailClient: true });
  const anna = await person("Anna");
  const ben = await person("Ben");
  const cara = await person("Cara");
  const eve = await person("Eve");
  const ws = await createWorkspace(anna.id, "Support");
  await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,'editor'),(?,?,'editor')", ws, ben.id, ws, cara.id);
  for (const p of [anna, ben, cara, eve]) await setUpMail(p);
  const shareId = randomUUID();
  const k1 = await vault.newMailboxKey(1);
  assert.equal((await call("POST", anna, { action: "create", id: shareId, data: await vault.encryptShare(k1, shareId, ACCOUNT), key: await vault.sealMailboxKey(k1, anna.publicKey, shareId) })).status, 200);
  const people = [ben, cara].map(async (p: Person) => ({ userId: p.id, sealed: await vault.sealMailboxKey(k1, p.publicKey, shareId) }));
  assert.equal((await call("POST", anna, { action: "people.add", shareId, keyVersion: 1, people: await Promise.all(people) })).status, 200);

  // Nothing yet.
  assert.deepEqual((await call("GET", ben, undefined, `?inbox=${shareId}`)).body, { inbox: null });
  // Ben assigns a conversation to himself, with a note.
  const key = await team.conversationKey("<order-4711@customer.test>");
  let doc = team.applyTeamOp(team.emptyTeamInbox(), { kind: "assign", key, userId: ben.id, at: Date.now() });
  doc = team.applyTeamOp(doc, { kind: "note", key, note: { id: "n1", author: ben.id, text: "Refund approved by Anna", at: Date.now() } });
  const save = async (who: Person, baseVersion: number, k = k1, d: JsonValue = doc) =>
    call("POST", who, { action: "inbox.save", shareId, keyVersion: k.version, baseVersion, data: await vault.encryptShareInbox(k, shareId, d) });
  assert.deepEqual((await save(ben, 0)).body, { version: 1 });
  // A second first save, or one from an old version: stale.
  assert.equal((await save(cara, 0)).status, 409);
  // Cara reads it and opens it with the same key.
  const read = inboxAnswer.parse((await call("GET", cara, undefined, `?inbox=${shareId}`)).body);
  assert.equal(read.inbox.version, 1);
  assert.equal(read.inbox.keyVersion, 1);
  assert.deepEqual(team.normalizeTeamInbox(await vault.decryptShareInbox(k1, shareId, read.inbox.data)), doc);
  assert.deepEqual((await call("GET", cara, undefined, `?inbox=${shareId}&since=1`)).body, { unchanged: true });
  // Cara sets it to waiting from version 1; Ben's write from version 1 is refused afterwards.
  const waiting = team.applyTeamOp(doc, { kind: "status", key, status: "waiting", at: Date.now() });
  assert.deepEqual((await save(cara, 1, k1, waiting)).body, { version: 2 });
  assert.equal((await save(ben, 1)).status, 409);
  // A wrong key version, a strict shape, someone without access.
  assert.equal((await save(ben, 2, await vault.newMailboxKey(2))).status, 409);
  assert.equal((await call("POST", ben, { action: "inbox.save", shareId, keyVersion: 1, baseVersion: 2, data: { alg: "AES-256-GCM", v: 1, iv: "AA==", ct: "AA==", extra: 1 } })).status, 400);
  assert.equal((await call("GET", eve, undefined, `?inbox=${shareId}`)).status, 404);
  assert.equal((await save(eve, 2)).status, 404);
  assert.equal((await call("GET", eve, undefined, `?inbox=not-a-uuid`)).status, 404);

  // The server holds no name, id, Message-ID, status or note text.
  const stored = JSON.stringify(await all("SELECT * FROM mail_share_inbox"));
  for (const secret of [ben.id, "Refund approved", "order-4711", key, "waiting", "assignee"]) assert.ok(!stored.includes(secret), secret);
  assert.deepEqual(Object.keys((await all("SELECT * FROM mail_share_inbox"))[0]).sort(), ["ciphertext", "key_version", "share_id", "size", "updated_at", "version"]);

  // Cara is removed: the next key must carry the document along, from its current version.
  await run("DELETE FROM members WHERE workspace_id=? AND user_id=?", ws, cara.id);
  assert.equal((await call("POST", anna, { action: "people.remove", shareId, userId: cara.id })).status, 200);
  const annaView = sharesAnswer.parse((await call("GET", anna)).body).shares.find((s) => s.id === shareId)!;
  assert.equal(annaView.rotatePending, true);
  const k2 = await vault.newMailboxKey(2);
  const keys = await Promise.all(annaView.holders.map(async (h) => ({ userId: h.userId, sealed: await vault.sealMailboxKey(k2, h.publicKey, shareId) })));
  const rotate = (inbox?: JsonValue) => call("POST", anna, { action: "rotate", shareId, keyVersion: 2, baseVersion: annaView.version, data: annaView.data, keys, ...(inbox !== undefined && { inbox }) });
  // Without the document, or from an older version of it: refused.
  assert.equal((await rotate()).status, 409);
  assert.equal((await rotate({ baseVersion: 1, data: await vault.encryptShareInbox(k2, shareId, waiting) })).status, 409);
  assert.equal((await rotate({ baseVersion: 2, data: await vault.encryptShareInbox(k2, shareId, waiting) })).status, 200);
  const after = inboxAnswer.parse((await call("GET", ben, undefined, `?inbox=${shareId}`)).body).inbox;
  assert.equal(after.keyVersion, 2);
  assert.equal(after.version, 3);
  assert.deepEqual(team.normalizeTeamInbox(await vault.decryptShareInbox(k2, shareId, after.data)), waiting);
  await assert.rejects(() => vault.decryptShareInbox(k1, shareId, after.data));
  // Cara, removed, reads nothing any more.
  assert.equal((await call("GET", cara, undefined, `?inbox=${shareId}`)).status, 404);

  // Deleting the shared mailbox deletes its document.
  assert.equal((await call("POST", anna, { action: "delete", shareId })).status, 200);
  assert.equal((await all("SELECT 1 FROM mail_share_inbox WHERE share_id=?", shareId)).length, 0);
});
