// An invitation's people as contacts (#1445, docs/specs/mail.md
// "Organising"): when "In Kalender übernehmen" makes a record of the
// calendar's database, the organizer and attendees are matched by e-mail
// with the records of the contacts database the person chose (the mail
// settings' `contactsDatabase`) and linked through a relation property of
// the calendar's database, so the appointment shows on the contacts'
// records (their backlinks and history). Unknown people can become a
// contact with one click. Runs in the browser like the rest of the mail
// client: only the record's cells reach the server, never the mail. Pure,
// for tests/mail-invite-contacts.test.ts.
import type { Row } from "@/modules/shared/types";
import type { Invite } from "./invite";

type ContactField = { id: string; name: string; type: string; relationPage?: string; parent?: boolean };
type ContactRow = { id: string; cells: Row["cells"] };
export type Person = { name: string; email: string };
export type AttendeeMatch = { person: Person; contact: { id: string; title: string } | null };

const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

// The text outside of tags, without any "<" or ">" (one pass).
function withoutTags(value: string) {
  let out = "",
    inTag = false;
  for (const ch of value) {
    if (ch === "<") inTag = true;
    else if (ch === ">") inTag = false;
    else if (!inTag) out += ch;
  }
  return out;
}
// A cell's plain text (a text property may hold formatted text as HTML).
const isText = (value: Row["cells"][string]): value is string => typeof value === "string";
const isNumber = (value: Row["cells"][string]): value is number => typeof value === "number";
const plain = (value: Row["cells"][string]): string => {
  if (isText(value)) return withoutTags(value).trim();
  if (isNumber(value)) return String(value);
  return "";
};

// The organizer first, then the attendees, once per address, without the
// person's own addresses (their mail accounts).
export function invitePeople(invite: Pick<Invite, "organizer" | "attendees">, own: readonly string[]): Person[] {
  const mine = new Set(own.map((a) => a.toLowerCase()));
  const out: Person[] = [];
  for (const p of [...(invite.organizer?.email ? [invite.organizer] : []), ...invite.attendees]) {
    const email = p.email.toLowerCase();
    if (!EMAIL.test(email) || mine.has(email) || out.some((o) => o.email === email)) continue;
    out.push({ name: p.name.trim(), email });
  }
  return out;
}

// The properties holding a contact's addresses: the e-mail properties, or
// without one the text properties other than the title (as the editor's
// contacts suggestions read them).
export function addressFields<F extends ContactField>(fields: F[]): F[] {
  const mail = fields.filter((f) => f.type === "email");
  return mail.length ? mail : fields.filter((f, i) => i > 0 && f.type === "text");
}

// Each person with the first record carrying their address, or null.
export function matchPeople(fields: ContactField[], rows: ContactRow[], people: Person[]): AttendeeMatch[] {
  const title = fields[0];
  const byAddress = new Map<string, { id: string; title: string }>();
  for (const row of rows) {
    for (const field of addressFields(fields)) {
      const cell = row.cells[field.id];
      for (const value of Array.isArray(cell) ? cell : [cell]) {
        const address = plain(value).toLowerCase();
        if (!EMAIL.test(address) || byAddress.has(address)) continue;
        byAddress.set(address, { id: row.id, title: (title ? plain(row.cells[title.id]).split("\n")[0] : "").slice(0, 200) || address });
      }
    }
  }
  return people.map((person) => ({ person, contact: byAddress.get(person.email) ?? null }));
}

// The calendar database's relation properties that link the contacts
// database (not the parent relation of subtasks).
export const relationsTo = <F extends ContactField>(fields: F[], contactsPageId: string): F[] =>
  fields.filter((f) => f.type === "relation" && f.relationPage === contactsPageId && !f.parent);

// The cells of a new contact: the name (or the address) as the title, the
// address in the first address property. Null when the database has no
// property for an address.
export function contactCells(fields: ContactField[], person: Person): Record<string, string> | null {
  const title = fields[0];
  const address = fields.find((f) => f.type === "email") ?? null;
  if (!title || !address || address.id === title.id) return null;
  return { [title.id]: person.name || person.email, [address.id]: person.email };
}

// A new relation property of the calendar's database to the contacts
// database, named "Kontakte" (or with a number when that name is taken).
export function contactsRelationField(fields: { name: string }[], contactsPageId: string, id: string, name: string) {
  const taken = new Set(fields.map((f) => f.name.trim().toLowerCase()));
  let unique = name;
  for (let n = 2; taken.has(unique.toLowerCase()); n++) unique = `${name} ${n}`;
  return { id, name: unique, type: "relation" as const, relationPage: contactsPageId };
}
