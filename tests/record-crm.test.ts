// CRM on a record (#1439, #1440): the record's e-mail addresses
// (lib/record-mail.ts), the entries stored with it – calls, meetings,
// notes and mails attached on purpose (lib/record-entries.ts) – and who
// may read and write them, through the API too (app/api/record-history).
import { inRequestScope } from "./helpers/next-request";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity } from "../lib/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-record-crm-"));
process.env.APP_URL = "https://flowplan.example.test";
const ORIGIN = "https://flowplan.example.test";
const { id, run, one, all } = await import("../lib/db");
const { command, database, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { identityFromToken } = await import("../lib/auth");
const { saveInstanceSettings } = await import("../lib/instance-settings");
const { addressesOf, recordAddresses, mailWith, mailDirection } = await import("../lib/record-mail");
const entries = await import("../lib/record-entries");
const { mailCardFor } = await import("../lib/mail-card");
const handler = await import("../app/api/record-history/handler");

async function person(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  return { id: uid, cookie: `flowplan_session=${token}`, identity: (await identityFromToken(token))! as Identity };
}
const owner = await person("Olivia");
const viewer = await person("Viktor");
const stranger = await person("Sam");
const wid = await createWorkspace(owner.id, "Sales");
await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,'viewer')", wid, viewer.id);
const space = (await bootstrap(owner.identity, wid)).spaces[0].id;
const act = async (body: Record<string, unknown>, who: Identity = owner.identity): Promise<any> => await command(who, body);
const contactFields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "mail", name: "E-Mail", type: "email" },
  { id: "mail2", name: "Privat", type: "email" },
];
const contacts = (await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title: "Kontakte" })).id as string;
await act({ action: "database.update", pageId: contacts, version: (await database(contacts)).version, fields: contactFields, views: (await database(contacts)).views });
const anna = (await act({ action: "row.create", pageId: contacts, cells: { title: "Anna", mail: "Anna@Example.org", mail2: "Anna Privat <anna@home.example>; kaputt" } })).id as string;

const MAIL = { account: "acct01", folder: "INBOX", uid: 42, messageId: "<m1@example.org>", subject: "Angebot", from: "Anna <anna@example.org>", date: new Date("2026-11-03T09:15:00Z"), excerpt: null };

test("addresses: from the e-mail properties, lower-cased, each once, broken ones left out", () => {
  assert.deepEqual(addressesOf("a@x.de, B@Y.de;c@z.de\nnot-an-address"), ["a@x.de", "b@y.de", "c@z.de"]);
  assert.deepEqual(addressesOf("Anna <anna@x.de>"), ["anna@x.de"]);
  assert.deepEqual(addressesOf("mailto:anna@x.de"), ["anna@x.de"]);
  assert.deepEqual(addressesOf(null), []);
  assert.deepEqual(recordAddresses(contactFields, { title: "x@y.de", mail: "Anna@Example.org", mail2: "anna@example.org, anna@home.example" }), ["anna@example.org", "anna@home.example"]);
  const env = { from: [{ address: "Anna@example.org" }], to: [{ address: "me@example.test" }] };
  assert.equal(mailWith(env, ["anna@example.org"]), true);
  assert.equal(mailWith(env, ["ben@example.org"]), false);
  assert.equal(mailDirection(env, ["anna@example.org"]), "in");
  assert.equal(mailDirection({ from: [{ address: "me@example.test" }] }, ["anna@example.org"]), "out");
});

test("entries: calls, meetings and notes on a record; editors write, readers read, strangers neither", async () => {
  const call = await entries.addRecordEntry(owner.identity, { pageId: contacts, rowId: anna, kind: "call", at: "2026-11-05T14:00:00Z", text: "  Rückruf wegen Angebot  " });
  assert.equal(call.kind, "call");
  assert.equal(call.text, "Rückruf wegen Angebot");
  assert.equal(call.by.name, "Olivia");
  await entries.addRecordEntry(owner.identity, { pageId: contacts, rowId: anna, kind: "note", at: "2026-11-01T08:00:00Z", text: "Mag kurze Mails." });
  const seen = await entries.recordEntries(viewer.identity, contacts, anna);
  assert.deepEqual(seen.map((e) => e.kind), ["call", "note"], "newest first");
  await assert.rejects(entries.addRecordEntry(viewer.identity, { pageId: contacts, rowId: anna, kind: "note", at: "2026-11-01T08:00:00Z", text: "x" }), { status: 403 });
  await assert.rejects(entries.recordEntries(stranger.identity, contacts, anna), (e: { status?: number }) => e.status === 403 || e.status === 404);
  await assert.rejects(entries.addRecordEntry(owner.identity, { pageId: contacts, rowId: anna, kind: "note", at: "someday", text: "x" }), { status: 400 });
  await assert.rejects(entries.addRecordEntry(owner.identity, { pageId: contacts, rowId: anna, kind: "note", at: "2026-11-01T08:00:00Z", text: "x".repeat(entries.ENTRY_TEXT_MAX + 1) }), { status: 400 });
  const changed = await entries.updateRecordEntry(owner.identity, { pageId: contacts, rowId: anna, entryId: call.id, text: "Rückruf erledigt" });
  assert.equal(changed.text, "Rückruf erledigt");
  assert.equal(changed.at, "2026-11-05T14:00:00.000Z");
  await entries.deleteRecordEntry(owner.identity, { pageId: contacts, rowId: anna, entryId: call.id });
  assert.deepEqual((await entries.recordEntries(owner.identity, contacts, anna)).map((e) => e.kind), ["note"]);
});

test("an attached mail: only what the card shows is stored, once per record", async () => {
  const card = await mailCardFor({ ...MAIL, folder: "Kunden/Geheim" });
  const attached = await entries.attachRecordMail(owner.identity, { pageId: contacts, rowId: anna, card });
  assert.equal(attached.kind, "mail");
  assert.equal(attached.at, "2026-11-03T09:15:00.000Z", "dated like the mail");
  assert.equal(attached.mail?.subject, "Angebot");
  const again = await entries.attachRecordMail(owner.identity, { pageId: contacts, rowId: anna, card });
  assert.equal(again.id, attached.id);
  assert.equal((await all("SELECT id FROM record_entries WHERE row_id=? AND kind='mail'", anna)).length, 1);
  const stored = (await one<{ mail: string }>("SELECT mail FROM record_entries WHERE id=?", attached.id))!.mail;
  for (const secret of ["Kunden/Geheim", "m1@example.org"]) assert.ok(!stored.includes(secret), secret);
  await assert.rejects(entries.attachRecordMail(owner.identity, { pageId: contacts, rowId: anna, card: { ...card, folder: "INBOX" } }), { status: 400 });
  await assert.rejects(entries.attachRecordMail(viewer.identity, { pageId: contacts, rowId: anna, card }), { status: 403 });
  // Calls and notes can be changed, an attached mail only removed.
  await assert.rejects(entries.updateRecordEntry(owner.identity, { pageId: contacts, rowId: anna, entryId: attached.id, text: "x" }), { status: 400 });
});

test("API: reading and writing the entries, attaching mail only with the mail client", async () => {
  const call = async (method: "GET" | "POST", who: { cookie: string }, body?: unknown) => {
    const url = method === "GET" ? `${ORIGIN}/api/record-history?page=${contacts}&row=${anna}` : `${ORIGIN}/api/record-history`;
    const req = new Request(url, { method, headers: { "content-type": "application/json", origin: ORIGIN, cookie: who.cookie }, body: body ? JSON.stringify(body) : undefined });
    const { value } = await inRequestScope<Response>(req, () => (method === "GET" ? handler.GET(req) : handler.POST(req)));
    return { status: value.status, body: (await value.json()) as any };
  };
  const listed = await call("GET", viewer);
  assert.equal(listed.status, 200);
  assert.ok(listed.body.entries.some((e: { kind: string }) => e.kind === "mail"));
  const added = await call("POST", owner, { action: "add", pageId: contacts, rowId: anna, kind: "meeting", at: "2026-11-10T10:00:00Z", text: "Termin vor Ort" });
  assert.equal(added.status, 200);
  assert.equal(added.body.kind, "meeting");
  assert.equal((await call("POST", viewer, { action: "add", pageId: contacts, rowId: anna, kind: "meeting", at: "2026-11-10T10:00:00Z", text: "x" })).status, 403);
  assert.equal((await call("POST", owner, { action: "add", pageId: contacts, rowId: anna, kind: "mail", at: "2026-11-10T10:00:00Z", text: "x" })).status, 400);
  const card = await mailCardFor({ ...MAIL, uid: 43, messageId: "<m2@example.org>" });
  assert.equal((await call("POST", owner, { action: "attachMail", pageId: contacts, rowId: anna, card })).status, 404, "mail client off");
  await saveInstanceSettings({ mailClient: true });
  assert.equal((await call("POST", owner, { action: "attachMail", pageId: contacts, rowId: anna, card })).status, 200);
  assert.equal((await call("POST", owner, { action: "delete", pageId: contacts, rowId: anna, entryId: added.body.id })).status, 200);
});
