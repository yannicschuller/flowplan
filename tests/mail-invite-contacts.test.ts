import { test } from "node:test";
import assert from "node:assert/strict";
// An invitation's people as contacts (#1445, lib/mail-app/invite-contacts.ts):
// the attendees read from the .ics, matched by e-mail with a contacts
// database, the relation to link them and the cells of a new contact.
import { parseInvite } from "../lib/mail-app/invite";
import { addressFields, contactCells, contactsRelationField, invitePeople, matchPeople, relationsTo } from "../lib/mail-app/invite-contacts";
import { normalizeContents } from "../lib/mail-app/accounts";

const ics = (lines: string) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nMETHOD:REQUEST\r\nBEGIN:VEVENT\r\nUID:x@y\r\nDTSTART:20270114T090000Z\r\n${lines}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;

test("invitations: attendees with an address, without rooms, once each", () => {
  const invite = parseInvite(
    ics(
      [
        "ORGANIZER;CN=Lena Hoffmann:mailto:Lena@Partner.test",
        'ATTENDEE;CN="Tom Berger";PARTSTAT=NEEDS-ACTION;ROLE=REQ-PARTICIPANT:mailto:tom@partner.test',
        "ATTENDEE;CUTYPE=ROOM;CN=Raum 2:mailto:raum2@partner.test",
        "ATTENDEE;CN=Anna:mailto:anna@me.test",
        "ATTENDEE;CN=Tom again:MAILTO:TOM@partner.test",
        "ATTENDEE:urn:uuid:0000",
        // A folded line.
        "ATTENDEE;CN=Ida Kl\r\n ein:mailto:ida@kunde.test",
      ].join("\r\n"),
    ),
    "UTC",
  )!;
  assert.deepEqual(invite.attendees, [
    { name: "Tom Berger", email: "tom@partner.test" },
    { name: "Anna", email: "anna@me.test" },
    { name: "Ida Klein", email: "ida@kunde.test" },
  ]);
  // The organizer first, the person's own addresses left out, once per address.
  assert.deepEqual(
    invitePeople({ organizer: invite.organizer, attendees: [...invite.attendees, { name: "Lena", email: "lena@partner.test" }] }, ["Anna@me.test"]).map((p) => p.email),
    ["lena@partner.test", "tom@partner.test", "ida@kunde.test"],
  );
  assert.deepEqual(parseInvite(ics("SUMMARY:alone"), "UTC")!.attendees, []);
});

const fields = [
  { id: "title", name: "Name", type: "text" },
  { id: "mail", name: "E-Mail", type: "email" },
  { id: "mail2", name: "Privat", type: "email" },
  { id: "note", name: "Notiz", type: "text" },
];

test("contacts: matched by any e-mail property, case-insensitive; unknown people stay null", () => {
  const rows = [
    { id: "r1", cells: { title: "Lena Hoffmann", mail: "LENA@partner.test" } },
    { id: "r2", cells: { title: "<p>Ida <b>Klein</b></p>", mail2: ["ida@kunde.test"] } },
    // The same address once more: the first record wins.
    { id: "r3", cells: { title: "Lena (alt)", mail: "lena@partner.test" } },
    // An address in a text property counts only without an e-mail property.
    { id: "r4", cells: { title: "Tom", note: "tom@partner.test" } },
  ];
  const people = [
    { name: "Lena", email: "lena@partner.test" },
    { name: "Tom", email: "tom@partner.test" },
    { name: "", email: "ida@kunde.test" },
  ];
  assert.deepEqual(matchPeople(fields, rows, people), [
    { person: people[0], contact: { id: "r1", title: "Lena Hoffmann" } },
    { person: people[1], contact: null },
    { person: people[2], contact: { id: "r2", title: "Ida Klein" } },
  ]);
  const textOnly = [fields[0], fields[3]];
  assert.deepEqual(addressFields(textOnly).map((f) => f.id), ["note"]);
  assert.equal(matchPeople(textOnly, rows, people)[1].contact?.id, "r4");
  // A person or a linked record as the title holds an ID: the address instead.
  assert.equal(matchPeople([{ ...fields[0], type: "person" }, ...fields.slice(1)], rows, people)[0].contact?.title, "lena@partner.test");
});

test("contacts: the relation to link, a new contact's cells and a new relation property", () => {
  const calendar = [
    { id: "t", name: "Titel", type: "text" },
    { id: "who", name: "Kontakte", type: "relation", relationPage: "contacts" },
    { id: "parent", name: "Übergeordnet", type: "relation", relationPage: "contacts", parent: true },
    { id: "other", name: "Projekt", type: "relation", relationPage: "projects" },
  ];
  assert.deepEqual(relationsTo(calendar, "contacts").map((f) => f.id), ["who"]);
  assert.deepEqual(contactCells(fields, { name: "Tom Berger", email: "tom@partner.test" }), { title: "Tom Berger", mail: "tom@partner.test" });
  assert.deepEqual(contactCells(fields, { name: "", email: "tom@partner.test" }), { title: "tom@partner.test", mail: "tom@partner.test" });
  // Without an e-mail property no contact can be made.
  assert.equal(contactCells([fields[0], fields[3]], { name: "Tom", email: "tom@partner.test" }), null);
  assert.deepEqual(contactsRelationField(calendar, "contacts", "new", "Kontakte"), { id: "new", name: "Kontakte 2", type: "relation", relationPage: "contacts" });
  assert.equal(contactsRelationField([{ name: "Titel" }], "contacts", "new", "Kontakte").name, "Kontakte");
});

test("the contacts database is kept in the mail settings", () => {
  assert.equal(normalizeContents({ settings: { contactsDatabase: "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d" } }).settings.contactsDatabase, "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d");
  assert.equal(normalizeContents({ settings: { contactsDatabase: "../x" } }).settings.contactsDatabase, null);
  assert.equal(normalizeContents({}).settings.contactsDatabase, null);
});
