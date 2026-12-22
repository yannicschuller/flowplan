// The columns of address books' CSV exports (#1444) – Google Contacts,
// Outlook, Apple (via third-party tools), Thunderbird, and the German
// versions of Outlook and Thunderbird – and the contact property each
// fills (modules/shared/database-setup.ts CONTACT_FIELDS). The mapping step of a CSV
// import (modules/databases/import-mapping.ts proposeMapping) proposes them for a
// database that has these properties; the person can change every one.
// Client-safe and pure.
import { foldName } from "@/modules/shared/fold-name";

// The fixed ids of CONTACT_FIELDS (modules/shared/database-setup.ts), written out so
// the import dialog does not load the database setups.
const F = {
  title: "title",
  firstName: "firstName",
  lastName: "lastName",
  company: "company",
  position: "position",
  email: "email",
  phone: "phone",
  mobile: "mobile",
  street: "street",
  postalCode: "postalCode",
  city: "city",
  country: "country",
  birthday: "birthday",
  tags: "tags",
} as const;
// Folded column name (modules/shared/page-properties.ts foldName) → property id. The
// first column that names a property gets it; a second e-mail or phone
// column is left for the person to place.
const ALIASES: Record<string, string> = {};
const add = (field: string, names: string[]) => {
  for (const name of names) ALIASES[foldName(name)] = field;
};
add(F.firstName, ["First Name", "Given Name", "Vorname", "First", "Firstname", "Forename"]);
add(F.lastName, ["Last Name", "Family Name", "Surname", "Nachname", "Last", "Lastname", "Familienname"]);
add(F.title, ["Display Name", "Full Name", "Anzeigename", "Vollständiger Name"]);
add(F.company, ["Company", "Organization", "Organization Name", "Organization 1 - Name", "Organisation", "Firma", "Unternehmen"]);
add(F.position, ["Job Title", "Organization Title", "Organization 1 - Title", "Position", "Funktion", "Berufsbezeichnung"]);
add(F.email, [
  "E-mail Address",
  "Email Address",
  "E-mail",
  "Email",
  "E-mail 1 - Value",
  "Primary Email",
  "E-Mail-Adresse",
  "E-Mail",
  "Primäre E-Mail-Adresse",
]);
add(F.phone, ["Business Phone", "Work Phone", "Phone", "Phone 1 - Value", "Primary Phone", "Telefon", "Telefon geschäftlich", "Telefon (geschäftlich)", "Telefon dienstlich"]);
add(F.mobile, ["Mobile Phone", "Mobile Number", "Mobile", "Cell Phone", "Mobiltelefon", "Mobil", "Handy", "Mobilnummer"]);
add(F.street, ["Business Street", "Work Address", "Address 1 - Street", "Street", "Straße", "Straße geschäftlich", "Straße (geschäftlich)", "Dienstliche Adresse"]);
add(F.postalCode, ["Business Postal Code", "Work ZipCode", "Address 1 - Postal Code", "Postal Code", "ZIP", "Zip Code", "PLZ", "Postleitzahl", "Postleitzahl geschäftlich", "PLZ (geschäftlich)"]);
add(F.city, ["Business City", "Work City", "Address 1 - City", "City", "Ort", "Stadt", "Ort geschäftlich", "Ort (geschäftlich)"]);
add(F.country, ["Business Country/Region", "Business Country", "Work Country", "Address 1 - Country", "Country", "Land", "Land/Region geschäftlich", "Land (geschäftlich)"]);
add(F.birthday, ["Birthday", "Date of Birth", "Geburtstag", "Geburtsdatum"]);
add(F.tags, ["Categories", "Labels", "Group Membership", "Kategorien", "Gruppen"]);

// The contact property a column of this name fills, when the database has it.
// A contacts database of the CRM template links the company (the relation
// `companies`, modules/contacts/contact-companies.ts) instead of a text: the company
// column goes there, and the import finds the records by their names.
export function contactColumnField(column: string, fieldIds: ReadonlySet<string>): string | undefined {
  const id = ALIASES[foldName(column)];
  if (id === F.company && !fieldIds.has(F.company) && fieldIds.has("companies")) return "companies";
  return id && fieldIds.has(id) ? id : undefined;
}
// Columns with notes go into the record's text.
const NOTE_COLUMNS = new Set(["notes", "note", "notizen", "notiz", "anmerkungen", "comments"].map(foldName));
export const contactNoteColumn = (column: string) => NOTE_COLUMNS.has(foldName(column));
// Whether the properties are those of a contacts database (its fixed ids).
export const hasContactFields = (fieldIds: ReadonlySet<string>) => fieldIds.has(F.firstName) && fieldIds.has(F.lastName);
