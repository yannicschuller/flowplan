// CRM on a record (#1439, #1440): the record's e-mail addresses
// (modules/database-model/record-mail.ts), the entries stored with it – calls, meetings,
// notes and mails attached on purpose (modules/databases/record-entries.ts) – and who
// may read and write them, through the API too (app/api/record-history).
import { inRequestScope } from "./helpers/next-request";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { createdResult } from "./helpers/created-result";
import { parsedJson, type JsonValue } from "../modules/shared/json-value";
import type { Field, Filter, FilterGroup, Identity } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-record-crm-"));
process.env.APP_URL = "https://flowplan.example.test";
const ORIGIN = "https://flowplan.example.test";
const { id, run, one, all } = await import("../modules/platform/db");
const { command, database, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { identityFromToken } = await import("../modules/auth/auth");
const { saveInstanceSettings } = await import("../modules/instance/instance-settings");
const { addressesOf, recordAddresses, mailWith, mailDirection } = await import("../modules/database-model/record-mail");
const entries = await import("../modules/databases/record-entries");
const { mailCardFor } = await import("../modules/document-model/mail-card");
const handler = await import("../app/api/record-history/handler");

async function person(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  const identity = await identityFromToken(token);
  assert.ok(identity);
  return { id: uid, cookie: `flowplan_session=${token}`, identity };
}
const owner = await person("Olivia");
const viewer = await person("Viktor");
const stranger = await person("Sam");
const wid = await createWorkspace(owner.id, "Sales");
await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,'viewer')", wid, viewer.id);
const space = (await bootstrap(owner.identity, wid)).spaces[0].id;
const act = async <Input extends { action: string }>(body: Input, who: Identity = owner.identity) => await command(who, body);
const cellsOf = async (rid: string) => z.record(z.string(), parsedJson).parse(JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rid))!.cells));
const contactFields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "mail", name: "E-Mail", type: "email" },
  { id: "mail2", name: "Privat", type: "email" },
];
const contacts = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title: "Kontakte" })).id;
await act({ action: "database.update", pageId: contacts, version: (await database(contacts)).version, fields: contactFields, views: (await database(contacts)).views });
const anna = createdResult(await act({ action: "row.create", pageId: contacts, cells: { title: "Anna", mail: "Anna@Example.org", mail2: "Anna Privat <anna@home.example>; kaputt" } })).id;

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
  const answered = z.looseObject({ id: z.string().optional(), kind: z.string().optional(), entries: z.array(z.looseObject({ kind: z.string() })).optional() });
  const call = async (method: "GET" | "POST", who: { cookie: string }, body?: JsonValue) => {
    const url = method === "GET" ? `${ORIGIN}/api/record-history?page=${contacts}&row=${anna}` : `${ORIGIN}/api/record-history`;
    const headers = { "content-type": "application/json", origin: ORIGIN, cookie: who.cookie };
    const req = method === "GET" ? new Request(url, { headers }) : new Request(url, { method: "POST", headers, body: JSON.stringify(body) });
    const { value } = await inRequestScope<Response>(req, () => (method === "GET" ? handler.GET(req) : handler.POST(req)));
    return { status: value.status, body: answered.parse(await value.json()) };
  };
  const listed = await call("GET", viewer);
  assert.equal(listed.status, 200);
  assert.ok(listed.body.entries?.some((e) => e.kind === "mail"));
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

// ---- History, last contact and next step (#1440) ----
const { lastContact, nextStep, instantOf } = await import("../modules/shared/record-contact");
const { refreshRecordContacts, processRecordContacts } = await import("../modules/databases/record-contact-server");
const { recordHistory } = await import("../modules/mail/record-history");
const { operatorsFor, matchesFilterGroup } = await import("../modules/database-model/database-filters");

test("last contact and next step from their sources (pure)", () => {
  const now = Date.parse("2026-11-20T12:00:00Z");
  const appointment = (date: string, extra: Partial<{ task: boolean; done: boolean; title: string }> = {}) => ({ pageId: "p", rowId: date, title: extra.title ?? date, date, task: false, done: false, ...extra });
  const sources = {
    entries: [{ at: Date.parse("2026-11-10T09:00:00Z") }, { at: Date.parse("2026-11-25T09:00:00Z") }],
    linked: [appointment("2026-11-18T15:00"), appointment("2026-11-22"), appointment("2026-11-21T08:00:00Z", { task: true, title: "Angebot senden" }), appointment("2026-11-01", { task: true, done: true })],
    tasks: [{ text: "Nachfassen", due: "2026-11-30", checked: false }, { text: "Alt", due: "2026-11-02", checked: true }],
  };
  // The entry in the future does not count; the appointment that began does.
  assert.equal(lastContact(sources, now), "2026-11-18T15:00");
  assert.deepEqual(nextStep(sources, now), { date: "2026-11-21T08:00:00Z", title: "Angebot senden", kind: "task", pageId: "p", rowId: "2026-11-21T08:00:00Z" });
  // An open task overdue is still the next step; done ones never are.
  assert.equal(nextStep({ entries: [], linked: [], tasks: [{ text: "Überfällig", due: "2026-11-01", checked: false }] }, now)?.title, "Überfällig");
  assert.equal(nextStep({ entries: [], linked: [], tasks: [{ text: "Fertig", due: "2026-12-01", checked: true }] }, now), null);
  // A day alone counts as begun once it is over; today is still to come.
  assert.equal(lastContact({ entries: [], linked: [appointment("2026-11-20")], tasks: [] }, now), null);
  assert.equal(nextStep({ entries: [], linked: [appointment("2026-11-20")], tasks: [] }, now)?.date, "2026-11-20");
  assert.equal(lastContact({ entries: [{ at: Date.parse("2026-11-19T10:30:00Z") }], linked: [], tasks: [] }, now), "2026-11-19T10:30:00Z");
  assert.ok(Number.isNaN(instantOf("gestern")));
});

test("the properties: filled by the server, refreshed by entries and linked appointments, filtered like dates", async () => {
  // Contacts get both properties; a calendar of meetings links them.
  const fieldsNow = (await database(contacts)).fields;
  await act({
    action: "database.update",
    pageId: contacts,
    version: (await database(contacts)).version,
    fields: [...fieldsNow, { id: "last", name: "Letzter Kontakt", type: "last_contact" }, { id: "next", name: "Nächster Schritt", type: "next_step" }],
    views: (await database(contacts)).views,
  });
  // Filled at once when the property is added (from the entries of the tests above).
  assert.match(String((await cellsOf(anna)).last), /^2026-11-\d\dT\d\d:\d\d:\d\dZ$/);
  const meetings = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title: "Termine" })).id;
  const meetingFields: Field[] = [
    { id: "title", name: "Titel", type: "text" },
    { id: "when", name: "Wann", type: "date" },
    { id: "who", name: "Kontakt", type: "relation", relationPage: contacts },
  ];
  await act({ action: "database.update", pageId: meetings, version: (await database(meetings)).version, fields: meetingFields, views: (await database(meetings)).views });
  const future = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
  const meeting = createdResult(await act({ action: "row.create", pageId: meetings, cells: { title: "Workshop", when: future, who: [anna] } })).id;
  // The new record that links Anna gave her a next step.
  assert.equal((await cellsOf(anna)).next, future);
  // Moving it into the past makes it the last contact once the day is over.
  const past = new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10);
  const version = (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", meeting))!.version;
  await act({ action: "row.update", pageId: meetings, rowId: meeting, version, cells: { when: past } });
  assert.equal((await cellsOf(anna)).next, undefined);
  // A call today is newer than that day.
  const call = await entries.addRecordEntry(owner.identity, { pageId: contacts, rowId: anna, kind: "call", at: new Date().toISOString(), text: "Kurz telefoniert" });
  assert.equal((await cellsOf(anna)).last, `${call.at.slice(0, 19)}Z`);
  await entries.deleteRecordEntry(owner.identity, { pageId: contacts, rowId: anna, entryId: call.id });
  // A note is no contact: neither the property nor the history counts it.
  const before = (await cellsOf(anna)).last;
  const note = await entries.addRecordEntry(owner.identity, { pageId: contacts, rowId: anna, kind: "note", at: new Date().toISOString(), text: "Mag kurze Mails" });
  assert.equal((await cellsOf(anna)).last, before);
  assert.equal((await recordHistory(owner.identity, contacts, anna)).lastContact, before);
  await entries.deleteRecordEntry(owner.identity, { pageId: contacts, rowId: anna, entryId: note.id });
  // The round finds nothing more to do; values do not change on their own.
  assert.equal(await processRecordContacts(), 0);
  assert.equal(await refreshRecordContacts(contacts), 0);
  // Not typed: a write of the property is refused like any computed one.
  const v = (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", anna))!.version;
  await assert.rejects(act({ action: "row.update", pageId: contacts, rowId: anna, version: v, cells: { next: "2030-01-01" } }), /Eigenschaft kann nicht bearbeitet werden/);
  assert.notEqual((await cellsOf(anna)).next, "2030-01-01");
  // Filters treat them as dates.
  const lastField = (await database(contacts)).fields.find((f) => f.id === "last")!;
  assert.ok(operatorsFor(lastField).includes("before"));
  assert.ok(operatorsFor(lastField).includes("in_relative"));
  const cells = await cellsOf(anna);
  const rule = (op: Filter["op"], value: string): FilterGroup => ({ kind: "group", join: "and", rules: [{ kind: "condition", field: "last", op, value, timeZone: "UTC" }] });
  assert.equal(matchesFilterGroup(cells, rule("after", "2026-01-01"), [lastField]), true);
  assert.equal(matchesFilterGroup(cells, rule("before", "2026-01-01"), [lastField]), false);
  // Filled values are no changes in the record's activity.
  const { drainRowActivity } = await import("../modules/databases/row-activity");
  await drainRowActivity();
  assert.equal((await all("SELECT id FROM row_activity WHERE row_id=? AND field_id IN ('last','next')", anna)).length, 0);
});

test("the history: entries, linked appointments the reader may see, tasks; next step with its title", async () => {
  const meetings = (await one<{ id: string }>("SELECT id FROM pages WHERE title='Termine' AND workspace_id=?", wid))!.id;
  const later = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);
  await act({ action: "row.create", pageId: meetings, cells: { title: "Angebot besprechen", when: later, who: [anna] } });
  const history = await recordHistory(viewer.identity, contacts, anna);
  assert.ok(history.entries.some((e) => e.kind === "mail"));
  assert.ok(history.linked.some((l) => l.title === "Angebot besprechen" && l.database === "Termine" && !l.task));
  assert.equal(history.nextStep?.title, "Angebot besprechen");
  assert.ok(history.lastContact);
  await assert.rejects(recordHistory(stranger.identity, contacts, anna), (e: { status?: number }) => e.status === 403 || e.status === 404);
});

test("stored values: nothing private, nothing from spaces or properties not open to everyone", async () => {
  const setFields = async (pageId: string, fields: Field[]) => await act({ action: "database.update", pageId, version: (await database(pageId)).version, fields, views: (await database(pageId)).views });
  const ben = createdResult(await act({ action: "row.create", pageId: contacts, cells: { title: "Ben" } })).id;
  const meetings = (await one<{ id: string }>("SELECT id FROM pages WHERE title='Termine' AND workspace_id=?", wid))!.id;
  const soon = (days: number) => new Date(Date.now() + days * 864e5).toISOString().slice(0, 10);
  const hidden = createdResult(await act({ action: "row.create", pageId: meetings, cells: { title: "Vertraulich", when: soon(2), who: [ben] } })).id;
  assert.equal((await cellsOf(ben)).next, soon(2));
  await act({ action: "row.access", pageId: meetings, rowId: hidden, access: "private", grants: [] });
  await refreshRecordContacts(contacts, [ben]);
  assert.equal((await cellsOf(ben)).next, undefined, "a private record's date does not show");
  assert.deepEqual((await recordHistory(viewer.identity, contacts, ben)).linked, []);
  assert.equal((await recordHistory(viewer.identity, contacts, ben)).nextStep, null);
  assert.equal((await recordHistory(owner.identity, contacts, ben)).nextStep?.title, "Vertraulich", "its owner sees it in the history");

  // A calendar in a private space.
  const secret = id();
  await run("INSERT INTO spaces(id,workspace_id,name,visibility,owner_id) VALUES(?,?,?,'private',?)", secret, wid, "Privat", owner.id);
  const own = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: secret, kind: "database", title: "Eigene Termine" })).id;
  const link: Field[] = [
    { id: "title", name: "Titel", type: "text" },
    { id: "when", name: "Wann", type: "date" },
    { id: "who", name: "Kontakt", type: "relation", relationPage: contacts },
  ];
  await setFields(own, link);
  await act({ action: "row.create", pageId: own, cells: { title: "Nur ich", when: soon(4), who: [ben] } });
  assert.equal((await cellsOf(ben)).next, undefined);
  await processRecordContacts();
  assert.equal((await cellsOf(ben)).next, undefined, "nor after the round");
  assert.equal((await recordHistory(viewer.identity, contacts, ben)).nextStep, null);
  // Opened to the workspace it counts.
  await run("UPDATE spaces SET visibility='team' WHERE id=?", secret);
  await refreshRecordContacts(contacts, [ben]);
  assert.equal((await cellsOf(ben)).next, soon(4));
  // A date only some may read counts for nobody, and shows only to them.
  await setFields(own, link.map((f): Field => (f.id === "when" ? { ...f, access: { read: "owners" } } : f)));
  await refreshRecordContacts(contacts, [ben]);
  assert.equal((await cellsOf(ben)).next, undefined);
  assert.deepEqual((await recordHistory(viewer.identity, contacts, ben)).linked, []);
});

test("entries go to the trash with the record, come back, and are gone with it; they move to another database", async () => {
  const count = async (rid: string) => Number((await one<{ n: number }>("SELECT COUNT(*) n FROM record_entries WHERE row_id=?", rid))!.n);
  const cara = createdResult(await act({ action: "row.create", pageId: contacts, cells: { title: "Cara" } })).id;
  await entries.addRecordEntry(owner.identity, { pageId: contacts, rowId: cara, kind: "note", at: "2026-11-01T08:00:00Z", text: "Notiz" });
  await act({ action: "row.delete", pageId: contacts, rowId: cara });
  assert.equal(await count(cara), 0);
  await act({ action: "row.trash.restore", trashId: cara });
  const [back] = await entries.recordEntries(owner.identity, contacts, cara);
  assert.equal(back.text, "Notiz");
  assert.equal(back.by.name, "Olivia");
  // Moved: the entry belongs to the other database, so it survives this one.
  const other = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title: "Archiv" })).id;
  await act({ action: "rows.transfer", pageId: contacts, rowIds: [cara], targetPageId: other, mode: "move" });
  assert.equal((await one<{ page_id: string }>("SELECT page_id FROM record_entries WHERE row_id=?", cara))?.page_id, other);
  await act({ action: "row.delete", pageId: other, rowId: cara });
  await act({ action: "row.trash.purge", trashId: cara });
  assert.equal(await count(cara), 0);
});

test("a deleted account's entries stay without the person; the workspace archive carries the entries", async () => {
  const { exportArchive, importArchive } = await import("../modules/import-export/archive");
  const eva = await person("Eva");
  await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,'editor')", wid, eva.id);
  await entries.addRecordEntry(eva.identity, { pageId: contacts, rowId: anna, kind: "call", at: "2026-11-15T08:00:00Z", text: "Evas Anruf" });
  const archive = await exportArchive(owner.identity, wid);
  const target = await createWorkspace(owner.id, "Kopie");
  await importArchive(owner.identity, target, archive);
  const copied = await all<{ text: string; kind: string; mail: string | null; user_id: string | null }>("SELECT e.text,e.kind,e.mail,e.user_id FROM record_entries e JOIN pages p ON p.id=e.page_id WHERE p.workspace_id=?", target);
  assert.ok(copied.some((e) => e.text === "Evas Anruf" && e.user_id === null));
  assert.ok(copied.some((e) => e.kind === "mail" && e.mail?.includes("Angebot")));
  const { deleteInactiveAccount } = await import("../modules/auth/account-deletion");
  await deleteInactiveAccount(eva.id);
  const kept = (await entries.recordEntries(owner.identity, contacts, anna)).find((e) => e.text === "Evas Anruf");
  assert.deepEqual(kept?.by, { id: null, name: null });
});
