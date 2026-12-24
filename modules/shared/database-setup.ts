// What a new database starts with, for the server (modules/workspaces/seed.ts createPage,
// in the language of the request) and for a database made offline on the
// device (#370, modules/offline/offline-create.ts) – the same fields and views with the
// same ids, so records made offline fit the database the server creates.
// Client-safe: plain data only; `tr` is ct() on the server, the reader's
// language in the browser.
import { colorOptions } from "./option-colors";
import { newGallery } from "./database-gallery";
import type { Field, View } from "@/modules/shared/types";
import { studySettingsSchema } from "@/modules/shared/study-schema";

export type Translate = (de: string, en: string) => string;
export type DatabaseSetup = { fields: Field[]; views: View[]; recordLayout?: object; settings?: object };
export type ContactsSetup = { fields: Field[]; views: View[]; recordLayout: object };
// The fixed property ids of contacts databases (modules/contacts/contacts.ts).
export const CONTACT_FIELDS = {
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
export type ContactKey = keyof typeof CONTACT_FIELDS;
const F = CONTACT_FIELDS;

// A new database starts as a task list, in the language of the request.
export const defaultFields = (tr: Translate): Field[] => [
  { id: "title", name: tr("Aufgabe", "Task"), type: "text" },
  {
    id: "status",
    name: "Status",
    type: "select",
    options: [tr("Nicht begonnen", "Not started"), tr("In Arbeit", "In progress"), tr("Erledigt", "Done||state")],
  },
  {
    id: "priority",
    name: tr("Priorität", "Priority"),
    type: "select",
    options: [tr("Hoch", "High"), tr("Mittel", "Medium"), tr("Niedrig", "Low")],
  },
  { id: "date", name: tr("Fällig am", "Due"), type: "date" },
  { id: "assignee", name: tr("Verantwortlich", "Assignee"), type: "person" },
  {
    id: "tags",
    name: "Tags",
    type: "multiselect",
    options: ["Design", tr("Produkt", "Product"), tr("Entwicklung", "Engineering")],
  },
];
export const defaultViews = (tr: Translate): View[] => [
  { id: "table", name: tr("Alle Aufgaben", "All tasks"), type: "table", filters: [], sorts: [] },
  {
    id: "board",
    name: tr("Board", "Board"),
    type: "board",
    filters: [],
    sorts: [],
    groupBy: "status",
  },
  {
    id: "calendar",
    name: tr("Kalender", "Calendar"),
    type: "calendar",
    filters: [],
    sorts: [],
    dateField: "date",
  },
  { id: "gallery", name: tr("Galerie", "Gallery"), type: "gallery", filters: [], sorts: [], gallery: newGallery },
  {
    id: "timeline",
    name: tr("Zeitleiste", "Timeline"),
    type: "timeline",
    filters: [],
    sorts: [],
    dateField: "date",
    // Calm arrows in new timelines (#395, NEW_TIMELINE).
    timeline: { scale: "month", showWeekends: true, arrowOverlap: "transparent", arrowRouting: "orthogonal" },
  },
  { id: "list", name: tr("Liste", "List"), type: "list", filters: [], sorts: [] },
  { id: "form", name: tr("Formular", "Form"), type: "form", filters: [], sorts: [] },
];
// What a new database starts as: a task list, a collection of documents
// (records open as a full page), contacts with a profile card
// (modules/contacts/contacts.ts), flashcards (a deck with the view "Lernen",
// docs/specs/flashcards.md) or only a title.
export { databaseKinds, type DatabaseKind } from "./database-kinds";
import type { DatabaseKind } from "./database-kinds";
// Front (the title), back, tags and the card type (its options read by
// name, modules/shared/study-schema.ts typeOfOption); the card mapping in settings.study.
export function flashcardsSetup(tr: Translate) {
  return {
    fields: [
      { id: "title", name: tr("Vorderseite", "Front"), type: "text" },
      { id: "back", name: tr("Rückseite", "Back||card"), type: "text" },
      { id: "tags", name: "Tags", type: "multiselect", options: [] },
      {
        id: "type",
        name: tr("Kartentyp", "Card type"),
        type: "select",
        options: [tr("Vorder-/Rückseite", "Front/back"), tr("Lückentext", "Cloze"), tr("Antwort eintippen", "Type the answer"), tr("Multiple Choice", "Multiple choice"), tr("Bildverdeckung", "Image occlusion")],
      },
    ] satisfies Field[],
    views: [
      { id: "study", name: tr("Lernen", "Study"), type: "study", filters: [], sorts: [], default: true },
      { id: "table", name: tr("Alle Karten", "All cards"), type: "table", filters: [], sorts: [] },
    ] satisfies View[],
    settings: { study: studySettingsSchema.parse({ version: 1, type: { field: "type" }, front: { field: "title" }, back: { field: "back" }, tags: { field: "tags" } }) },
  };
}
// A new database of a kind: its options with their colours (#868), also
// for a database made offline (modules/offline/offline-local-database.ts).
export function databaseSetup(kind: DatabaseKind, tr: Translate): DatabaseSetup {
  const setup = setupOf(kind, tr);
  colorOptions(setup.fields);
  return setup;
}
function setupOf(kind: DatabaseKind, tr: Translate): DatabaseSetup {
  if (kind === "flashcards") return flashcardsSetup(tr);
  if (kind === "documents")
    return {
      fields: [
        { id: "title", name: tr("Titel", "Title"), type: "text" },
        { id: "tags", name: "Tags", type: "multiselect", options: [] },
        { id: "created", name: tr("Erstellt", "Created"), type: "created_at" },
        { id: "edited", name: tr("Bearbeitet", "Edited"), type: "updated_at" },
      ],
      views: [
        { id: "list", name: tr("Alle Dokumente", "All documents"), type: "list", filters: [], sorts: [{ field: "edited", direction: "desc" }] },
        { id: "gallery", name: tr("Galerie", "Gallery"), type: "gallery", filters: [], sorts: [], gallery: newGallery },
        { id: "table", name: tr("Tabelle", "Table"), type: "table", filters: [], sorts: [] },
      ],
      recordLayout: { open: "full", properties: "top", hideEmpty: true, hidden: [] },
    };
  if (kind === "contacts") return contactsSetup(tr);
  if (kind === "empty")
    return {
      fields: [{ id: "title", name: "Name", type: "text" }],
      views: [{ id: "table", name: tr("Tabelle", "Table"), type: "table", filters: [], sorts: [] }],
    };
  return { fields: defaultFields(tr), views: defaultViews(tr) };
}
export function contactsSetup(tr: Translate): ContactsSetup {
  return {
    fields: [
      { id: F.title, name: "Name", type: "text" },
      { id: F.firstName, name: tr("Vorname", "First name"), type: "text" },
      { id: F.lastName, name: tr("Nachname", "Last name"), type: "text" },
      { id: F.company, name: tr("Firma", "Company"), type: "text" },
      { id: F.position, name: "Position", type: "text" },
      { id: F.email, name: tr("E-Mail", "E-mail"), type: "email" },
      { id: F.phone, name: tr("Telefon", "Phone"), type: "phone" },
      { id: F.mobile, name: tr("Mobil", "Mobile"), type: "phone" },
      { id: F.street, name: tr("Straße", "Street"), type: "text" },
      { id: F.postalCode, name: tr("PLZ", "Postal code"), type: "text" },
      { id: F.city, name: tr("Ort", "City"), type: "text" },
      { id: F.country, name: tr("Land", "Country"), type: "text" },
      { id: F.birthday, name: tr("Geburtstag", "Birthday"), type: "date" },
      { id: F.tags, name: "Tags", type: "multiselect", options: [] },
    ],
    views: [
      {
        id: "list",
        name: tr("Alle Kontakte", "All contacts"),
        type: "list",
        filters: [],
        sorts: [
          { field: F.lastName, direction: "asc" },
          { field: F.firstName, direction: "asc" },
        ],
        // The name is the title; beside it company and e-mail.
        hiddenFields: [F.firstName, F.lastName, F.position, F.phone, F.mobile, F.street, F.postalCode, F.country, F.birthday, F.tags],
      },
      {
        id: "table",
        name: tr("Tabelle", "Table"),
        type: "table",
        filters: [],
        sorts: [{ field: F.lastName, direction: "asc" }],
        hiddenFields: [F.street, F.postalCode, F.country, F.birthday],
      },
      {
        id: "birthdays",
        name: tr("Geburtstage", "Birthdays"),
        type: "calendar",
        filters: [],
        sorts: [],
        dateField: F.birthday,
      },
      { id: "gallery", name: tr("Galerie", "Gallery"), type: "gallery", filters: [], sorts: [{ field: F.lastName, direction: "asc" }], gallery: newGallery },
    ],
    recordLayout: { open: "full", properties: "top", hideEmpty: true, hidden: [], card: "contact" },
  };
}

