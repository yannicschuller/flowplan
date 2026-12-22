// Contacts for the CRM (#1444): address books' CSV columns in the import's
// mapping step (modules/databases/contact-csv.ts), the title and birthdays of imported
// contacts, the company as a link (modules/contacts/contact-companies.ts), finding and
// merging duplicates (modules/contacts/contact-duplicates.ts) and a CardDAV address book
// with only the chosen properties, read-only (modules/contacts/carddav.ts) – spoken to
// with a small WebDAV client, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity, Row } from "../modules/shared/types";
import type { JsonMembers } from "../modules/shared/json-value";
import { createdResult } from "./helpers/created-result";
import { duplicateGroups, nameKey, nearlySame, phoneKey, mergedCells } from "../modules/contacts/contact-duplicates";
import { proposeMapping } from "../modules/databases/import-mapping";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-contacts-1444-"));
process.env.APP_URL = "https://flowplan.test";
const { id, run, one, all } = await import("../modules/platform/db");
const { command, database, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { contactDuplicates, mergeContacts } = await import("../modules/contacts/contact-duplicates");
const { importVCards, exportVCards } = await import("../modules/contacts/contacts-io");
const { handleCardDav, createCardDavAccess, createCardDavProfileLink, redeemCardDavProfileLink, cardDavProperties } = await import("../modules/contacts/carddav");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("owner"),
  viewer = await user("viewer");
const wid = await createWorkspace(owner.id, "CRM"),
  boot = await bootstrap(owner, wid);
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const act = async <Input extends { action: string }>(body: Input) => await command(owner, { workspaceId: wid, ...body });
const newContacts = async (title: string) => createdResult(await act({ action: "page.create", spaceId: boot.spaces[0].id, kind: "database", databaseKind: "contacts", title })).id;
const newDatabase = async (title: string) => createdResult(await act({ action: "page.create", spaceId: boot.spaces[0].id, kind: "database", title })).id;
const cellsOf = async (rid: string) => JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rid))!.cells);
const create = async (pageId: string, cells: JsonMembers) => createdResult(await act({ action: "row.create", pageId, cells })).id;
const setFields = async (pageId: string, change: (fields: Field[]) => Field[]) => {
  const d = await database(pageId);
  await act({ action: "database.update", pageId, version: d.version, views: d.views, fields: change(d.fields) });
};

/* ---------- Pure ---------- */

test("duplicate keys: e-mail case, phone formats, names in any order, one letter apart", () => {
  assert.equal(phoneKey("+49 170 1234567"), phoneKey("0170/123 45 67"));
  assert.equal(phoneKey("0049 170 1234567"), phoneKey("+49 (170) 1234567"));
  assert.equal(phoneKey("123"), "");
  assert.equal(nameKey("Schmidt, Anna"), nameKey("anna SCHMIDT"));
  assert.equal(nameKey("Jürgen Groß"), "gross jurgen");
  assert.ok(nearlySame("maximilian meier", "maximilian maier"));
  assert.ok(nearlySame("anna schmidt", "anna schmitt"));
  assert.ok(!nearlySame("anna schmidt", "anna schmidtke"));
  const groups = duplicateGroups([
    { id: "a", name: "Anna Schmidt", emails: ["Anna@Example.org"], phones: [] },
    { id: "b", name: "A. Schmidt", emails: ["anna@example.org"], phones: ["+49 170 1234567"] },
    { id: "c", name: "Schmidt-Berg", emails: [], phones: ["0170 1234567"] },
    { id: "d", name: "Maximilian Meier", emails: [], phones: [] },
    { id: "e", name: "Maximilian Maier", emails: [], phones: [] },
    // Short names one letter apart are different people.
    { id: "f", name: "Tom Ott", emails: [], phones: [] },
    { id: "g", name: "Tim Ott", emails: [], phones: [] },
    { id: "h", name: "Neuer Kontakt", emails: [], phones: [] },
    { id: "i", name: "Neuer Kontakt", emails: [], phones: [] },
  ]);
  assert.deepEqual(groups, [
    { rows: ["a", "b", "c"], reasons: ["email", "phone"] },
    { rows: ["d", "e"], reasons: ["name"] },
  ]);
});

test("merged cells: the chosen value, empty ones filled, lists joined, no link to a merged record", () => {
  const fields: Field[] = [
    { id: "title", name: "Name", type: "text" },
    { id: "company", name: "Firma", type: "text" },
    { id: "city", name: "Ort", type: "text" },
    { id: "tags", name: "Tags", type: "multiselect" },
    { id: "rel", name: "Kunde von", type: "relation", relationPage: "p" },
    { id: "upd", name: "Geändert", type: "updated_at" },
  ];
  const record = (rid: string, cells: Row["cells"]): Row => ({ id: rid, page_id: "p", cells, position: 0, created_at: "", updated_at: "", created_by: "", updated_by: "", version: 1 });
  const keep = record("k", { title: "Anna", company: "Alt GmbH", tags: ["A"], rel: ["x", "m"] });
  const other = record("m", { title: "Anna S.", company: "Neu GmbH", city: "Köln", tags: ["B", "A"], rel: ["y"], upd: "2026" });
  assert.deepEqual(mergedCells(fields, keep, [other], { company: "m" }), { title: "Anna", company: "Neu GmbH", city: "Köln", tags: ["A", "B"], rel: ["x", "y"] });
  assert.deepEqual(mergedCells(fields, keep, [other], {}).company, "Alt GmbH");
});

/* ---------- Import ---------- */

test("CSV mapping: an address book's columns go into the contact properties", async () => {
  const pageId = await newContacts("Mapping");
  const fields = (await database(pageId)).fields;
  const google = ["Given Name", "Family Name", "E-mail 1 - Value", "E-mail 2 - Value", "Mobile Phone", "Organization 1 - Name", "Birthday", "Notes", "Nickname"];
  const mapping = proposeMapping({ columns: google, rows: [Object.fromEntries(google.map((c) => [c, "x"]))] }, fields, true);
  const target = (c: string) => mapping.find((m) => m.column === c)!.target;
  assert.deepEqual(target("Given Name"), { kind: "field", fieldId: "firstName" });
  assert.deepEqual(target("Family Name"), { kind: "field", fieldId: "lastName" });
  assert.deepEqual(target("E-mail 1 - Value"), { kind: "field", fieldId: "email" });
  assert.equal(target("E-mail 2 - Value").kind, "new");
  assert.deepEqual(target("Mobile Phone"), { kind: "field", fieldId: "mobile" });
  assert.deepEqual(target("Organization 1 - Name"), { kind: "field", fieldId: "company" });
  assert.deepEqual(target("Birthday"), { kind: "field", fieldId: "birthday" });
  assert.deepEqual(target("Notes"), { kind: "content" });
  // The names make the title: no column is pushed into it.
  assert.ok(!mapping.some((m) => m.target.kind === "field" && m.target.fieldId === "title"));
  // With the company as a link (CRM template) the column goes there.
  const linked = fields.filter((f) => f.id !== "company").concat({ id: "companies", name: "Firma", type: "relation", relationPage: "x" });
  assert.deepEqual(proposeMapping({ columns: ["Company"], rows: [] }, linked, true)[0].target, { kind: "field", fieldId: "companies" });
  // Another database keeps the mapping it had: the first column is the title.
  const plain: Field[] = [{ id: "title", name: "Titel", type: "text" }];
  assert.deepEqual(proposeMapping({ columns: ["Given Name", "Mobile Phone"], rows: [] }, plain, true)[0].target, { kind: "field", fieldId: "title" });
});

test("CSV import into a contacts database: the title follows the names, birthdays repeat", async () => {
  const pageId = await newContacts("CSV");
  await act({ action: "rows.import", pageId, rows: [{ firstName: "Lea", lastName: "Wagner", birthday: "1990-04-02" }, { title: "Jonas Becker" }] });
  const rows = await all<{ cells: string; recurrence: string | null }>("SELECT cells,recurrence FROM rows WHERE page_id=?", pageId);
  const lea = rows.find((r) => JSON.parse(r.cells).firstName === "Lea")!;
  assert.equal(JSON.parse(lea.cells).title, "Lea Wagner");
  assert.match(lea.recurrence || "", /yearly/);
  const jonas = rows.map((r) => JSON.parse(r.cells)).find((c) => c.title === "Jonas Becker")!;
  assert.equal(jonas.firstName, "Jonas");
  assert.equal(jonas.lastName, "Becker");
});

test("the company as a link: ORG finds or creates the company record and comes back as ORG", async () => {
  const companies = await newDatabase("Firmen");
  const known = await create(companies, { title: "Nordlicht AB" });
  const pageId = await newContacts("CRM-Kontakte");
  await setFields(pageId, (fields) => fields.filter((f) => f.id !== "company").concat({ id: "companies", name: "Firma", type: "relation", relationPage: companies }));
  const file =
    "BEGIN:VCARD\r\nVERSION:3.0\r\nN:Lindqvist;Sören;;;\r\nFN:Sören Lindqvist\r\nORG:nordlicht ab\r\nEND:VCARD\r\n" +
    "BEGIN:VCARD\r\nVERSION:3.0\r\nN:Park;Kim;;;\r\nFN:Kim Park\r\nORG:Seoul Labs\r\nEND:VCARD\r\n";
  // Without creating: the unknown company stays unlinked.
  const first = await importVCards(owner, pageId, file, { createCompanies: false });
  assert.deepEqual(first, { created: 2, updated: 0, skipped: 0, companiesCreated: 0, companiesMissing: 1 });
  const soren = (await one<{ id: string; cells: string }>("SELECT id,cells FROM rows WHERE page_id=? AND cells LIKE '%Lindqvist%'", pageId))!;
  assert.deepEqual(JSON.parse(soren.cells).companies, [known]);
  // With creating (the default): a record in the companies database.
  const second = await importVCards(owner, pageId, file.split("END:VCARD\r\n")[1] + "END:VCARD\r\n");
  assert.equal(second.companiesCreated, 1);
  const seoul = (await one<{ id: string }>("SELECT id FROM rows WHERE page_id=? AND cells LIKE '%Seoul Labs%'", companies))!;
  assert.ok(await one("SELECT 1 FROM rows WHERE page_id=? AND cells LIKE ?", pageId, `%${seoul.id}%`));
  // Export and CardDAV read the company's name back.
  assert.match((await exportVCards(owner, pageId, [soren.id])).text, /ORG:Nordlicht AB/);
  const access = await createCardDavAccess(owner, pageId, ["company"]);
  const [card] = await davClient(access.username, access.password).cards(new URL(access.addressBook).pathname).then((cards) => cards.filter((c) => c.includes("Lindqvist")));
  assert.match(card, /ORG:Nordlicht AB/);
});

/* ---------- Finding and merging ---------- */

test("duplicates are found and merged: values per property, comments, history, notes and relations kept", async () => {
  const pageId = await newContacts("Kunden");
  const anna = await create(pageId, { firstName: "Anna", lastName: "Schmidt", email: "anna@example.org", city: "Köln", tags: ["Kundin"] });
  const anna2 = await create(pageId, { firstName: "Anna", lastName: "Schmidt", email: "ANNA@example.org ", company: "Schmidt & Co", phone: "+49 221 123456", tags: ["Partner"] });
  const other = await create(pageId, { firstName: "Bernd", lastName: "Kurz", email: "bernd@example.org" });
  await run("UPDATE rows SET content='<p>Messe 2025</p>' WHERE id=?", anna2);
  await run("INSERT INTO comments(id,page_id,row_id,author_id,body) VALUES(?,?,?,?,?)", id(), pageId, anna2, owner.id, "Hat angerufen");
  // A deal in another database links the second Anna.
  const deals = await newDatabase("Deals");
  await setFields(deals, (fields) => [...fields, { id: "contact", name: "Kontakt", type: "relation", relationPage: pageId }]);
  const deal = await create(deals, { title: "Großauftrag", contact: [anna2] });
  const history = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM row_activity WHERE row_id IN (?,?)", anna, anna2))!.n);

  const found = await contactDuplicates(viewer, pageId);
  assert.equal(found.groups.length, 1);
  assert.deepEqual(new Set(found.groups[0].rows), new Set([anna, anna2]));
  assert.deepEqual(found.groups[0].reasons, ["email", "name"]);
  assert.equal(found.groups[0].records.find((r) => r.id === anna2)!.comments, 1);
  assert.ok(!found.groups[0].rows.includes(other));

  await assert.rejects(async () => await mergeContacts(viewer, pageId, { keep: anna, merge: [anna2] }));
  await assert.rejects(async () => await mergeContacts(owner, pageId, { keep: anna, merge: [anna] }), /mindestens zwei/);
  await assert.rejects(async () => await mergeContacts(owner, pageId, { keep: anna, merge: [anna2], choose: { city: other } }), /Ungültige Auswahl/);

  const result = await mergeContacts(owner, pageId, { keep: anna, merge: [anna2], choose: { email: anna2 } });
  assert.deepEqual(result, { kept: anna, merged: 1 });
  const kept = await cellsOf(anna);
  assert.equal(kept.title, "Anna Schmidt");
  assert.equal(kept.city, "Köln");
  assert.equal(kept.company, "Schmidt & Co");
  assert.equal(kept.phone, "+49 221 123456");
  assert.equal(kept.email, "ANNA@example.org ");
  assert.deepEqual(kept.tags, ["Kundin", "Partner"]);
  // The merged record is in the trash, its comment, history and note with Anna.
  assert.equal(await one("SELECT 1 FROM rows WHERE id=?", anna2), undefined);
  assert.ok(await one("SELECT 1 FROM row_trash WHERE id=?", anna2));
  assert.ok(await one("SELECT 1 FROM comments WHERE row_id=? AND body='Hat angerufen'", anna));
  assert.ok(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM row_activity WHERE row_id=?", anna))!.n) >= history);
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM row_activity WHERE row_id=?", anna2))!.n), 0);
  assert.match((await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", anna))!.html, /Messe 2025/);
  // The deal now links the kept record.
  assert.deepEqual((await cellsOf(deal)).contact, [anna]);
  assert.equal((await contactDuplicates(owner, pageId)).groups.length, 0);
  assert.ok(await one("SELECT 1 FROM audit WHERE action='contacts.merge' AND resource_id=?", pageId));
});

test("merging keeps the record's history: calls, notes and attached mails, serial mails, last contact", async () => {
  const { addRecordEntry, attachRecordMail, storedEntries } = await import("../modules/databases/record-entries");
  const { mailCardFor } = await import("../modules/document-model/mail-card");
  const pageId = await newContacts("Verlauf");
  await setFields(pageId, (fields) => [...fields, { id: "last", name: "Letzter Kontakt", type: "last_contact" }]);
  const kept = await create(pageId, { firstName: "Eva", lastName: "Lang", email: "eva@example.org" });
  const double = await create(pageId, { firstName: "Eva", lastName: "Lang", email: "eva@example.org" });
  await addRecordEntry(owner, { pageId, rowId: kept, kind: "note", at: "2026-10-01T08:00:00Z", text: "Mag Tee" });
  await addRecordEntry(owner, { pageId, rowId: double, kind: "call", at: "2026-11-05T14:00:00Z", text: "Rückruf" });
  // One mail attached to both, one only to the double.
  const card = async (uid: number) => await mailCardFor({ account: "acct01", folder: "INBOX", uid, messageId: `<m${uid}@example.org>`, subject: `Mail ${uid}`, from: "eva@example.org", date: new Date("2026-10-20T09:00:00Z"), excerpt: null });
  await attachRecordMail(owner, { pageId, rowId: kept, card: await card(1) });
  await attachRecordMail(owner, { pageId, rowId: double, card: await card(1) });
  await attachRecordMail(owner, { pageId, rowId: double, card: await card(2) });
  await run("INSERT INTO serial_mail_sends(id,run_id,page_id,row_id,user_id,address,token_hash,unsubscribe_field,created_at,sent_at,subject,unsubscribed_at) VALUES('s1','r1',?,?,?,'eva@example.org','hash-merge','x',1,2,'Newsletter',3)", pageId, double, owner.id);
  assert.equal((await cellsOf(kept)).last, "2026-10-20T09:00:00Z");
  await mergeContacts(owner, pageId, { keep: kept, merge: [double] });
  const entries = await storedEntries(kept);
  assert.deepEqual(entries.map((e) => e.mail?.subject ?? e.text).sort(), ["Mag Tee", "Mail 1", "Mail 2", "Rückruf"]);
  assert.ok(entries.every((e) => e.by.name === "owner"), "still who noted them");
  assert.equal((await storedEntries(double)).length, 0);
  assert.equal((await cellsOf(kept)).last, "2026-11-05T14:00:00Z", "the call that came along");
  // Its unsubscribe goes on counting: the send is not lost with the double.
  assert.equal((await one<{ row_id: string }>("SELECT row_id FROM serial_mail_sends WHERE id='s1'"))?.row_id, kept);
  // Restoring the double brings no entry back twice.
  await act({ action: "row.trash.restore", trashId: double });
  assert.equal((await storedEntries(double)).length, 0);
});

test("a contact from the LDAP directory can only be the one that stays", async () => {
  const pageId = await newContacts("LDAP");
  const a = await create(pageId, { firstName: "Max", lastName: "Mustermann", email: "max@example.org" });
  const b = await create(pageId, { firstName: "Max", lastName: "Mustermann", email: "max@example.org" });
  await run("INSERT INTO contact_ldap_links(row_id,page_id,dn) VALUES(?,?,?)", b, pageId, "uid=max,ou=people,dc=example");
  await assert.rejects(async () => await mergeContacts(owner, pageId, { keep: a, merge: [b] }), /LDAP/);
  assert.deepEqual(await mergeContacts(owner, pageId, { keep: b, merge: [a] }), { kept: b, merged: 1 });
});

/* ---------- CardDAV ---------- */

// A small CardDAV client: PROPFIND/REPORT/GET with basic auth, as Apple
// Contacts, Thunderbird and DAVx⁵ send them.
function davClient(username: string, password: string) {
  const auth = `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
  const request = (method: string, path: string, body = "", headers: Record<string, string> = {}, withAuth = true) =>
    handleCardDav(new Request(`https://flowplan.test${path}`, { method, body: body || undefined, headers: { ...(withAuth && { authorization: auth }), ...headers } }));
  return {
    request,
    async discover() {
      const root = await (await request("PROPFIND", "/api/carddav/", "", { depth: "0" })).text();
      const principal = /current-user-principal><d:href>([^<]+)</.exec(root)![1];
      const home = /addressbook-home-set><d:href>([^<]+)</.exec(await (await request("PROPFIND", principal)).text())![1];
      const books = await (await request("PROPFIND", home, "", { depth: "1" })).text();
      return [...books.matchAll(/<d:href>([^<]+)<\/d:href><d:propstat><d:prop><d:resourcetype><d:collection\/><card:addressbook\/>/g)].map((m) => m[1]);
    },
    async cards(book: string) {
      const text = await (
        await request("REPORT", book, `<card:addressbook-query xmlns:d="DAV:" xmlns:card="urn:ietf:params:xml:ns:carddav"><d:prop><d:getetag/><card:address-data/></d:prop></card:addressbook-query>`, { depth: "1" })
      ).text();
      return [...text.matchAll(/<card:address-data>([\s\S]*?)<\/card:address-data>/g)].map((m) => m[1].replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"));
    },
  };
}

test("CardDAV carries only the chosen properties, read-only", async () => {
  const pageId = await newContacts("Adressbuch");
  await create(pageId, { firstName: "Ida", lastName: "Kraus", company: "Kraus AG", email: "ida@example.org", phone: "+49 30 1111", mobile: "+49 171 2222", city: "Berlin" });
  await assert.rejects(async () => await createCardDavAccess(owner, pageId, ["email", "password"]), /Ungültige Auswahl/);
  const access = await createCardDavAccess(owner, pageId, ["email", "mobile"]);
  assert.deepEqual(access.properties, ["email", "mobile"]);
  assert.deepEqual(await cardDavProperties(owner, pageId), ["email", "mobile"]);
  const client = davClient(access.username, access.password);
  const [book] = await client.discover();
  assert.equal(book, new URL(access.addressBook).pathname);
  const [card] = await client.cards(book);
  assert.match(card, /FN:Ida Kraus/);
  assert.match(card, /N:Kraus;Ida/);
  assert.match(card, /EMAIL[^:]*:ida@example\.org/);
  assert.match(card, /TEL;TYPE=cell:\+49 171 2222/i);
  assert.doesNotMatch(card, /ORG:|Kraus AG|\+49 30 1111|ADR|Berlin/);
  // Reading only: every other method is not allowed, signed in or not.
  for (const method of ["PUT", "DELETE", "PROPPATCH", "MKCOL", "MOVE", "COPY", "POST", "LOCK"]) {
    const signedIn = await client.request(method, `${book}x.vcf`, "BEGIN:VCARD\r\nEND:VCARD");
    assert.equal(signedIn.status, 405, method);
    assert.equal(signedIn.headers.get("allow"), "OPTIONS, GET, HEAD, PROPFIND, REPORT");
    assert.equal((await client.request(method, book, "", {}, false)).status, 405, `${method} without sign-in`);
  }
  assert.equal((await client.request("OPTIONS", book, "", {}, false)).status, 200);
  assert.equal((await client.request("HEAD", book)).status, 200);
  // All properties again: a new access (the old password ends).
  const full = await createCardDavAccess(owner, pageId);
  assert.equal((await client.request("PROPFIND", book)).status, 401);
  const [all_] = await davClient(full.username, full.password).cards(new URL(full.addressBook).pathname);
  assert.match(all_, /ORG:Kraus AG/);
  assert.match(all_, /ADR/);
  // The iPhone profile takes the choice with it.
  const link = await createCardDavProfileLink(owner, pageId, Date.now(), ["company"]);
  assert.ok(await redeemCardDavProfileLink(new URL(link.url).searchParams.get("profile")!));
  assert.deepEqual(await cardDavProperties(owner, pageId), ["company"]);
});
