// Contacts databases (issue #64): a database kind whose records are people
// with a profile page – a contact card above the free text.
//
// - A contacts database is a database whose record layout says
//   card: "contact" (modules/database-model/record-layout.ts). New ones come from
//   databaseSetup("contacts") (modules/database-model/database-setup.ts) with fixed property ids
//   (CONTACT_FIELDS), so imports, the LDAP sync and CardDAV find their
//   properties whatever they are called; renamed or deleted properties are
//   simply skipped.
// - The title is the display name "Vorname Nachname": it follows the name
//   properties as long as nobody wrote another title, and a title typed
//   into a contact without names fills them (last word = last name).
// - A birthday repeats yearly (the record's recurrence), so the calendar
//   view "Geburtstage" shows it every year.
// - Records that came from the LDAP directory (modules/contacts/contacts-ldap.ts) keep
//   the directory's values: those properties are read-only
//   (modules/record-access/contact-writable.ts).
import { escapeInline, toPlain } from "@/modules/shared/inline-markdown";
import { escapeFormattedCells } from "@/modules/platform/formatted-text";
import { eq, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { contactLdapLinksTable } from "@/modules/platform/db-schema/contact-ldap-links";
import { contactLdapSourcesTable } from "@/modules/platform/db-schema/contact-ldap-sources";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { HttpError } from "@/modules/platform/http-error";
import { cellText } from "@/modules/shared/cell-text";
import { parseRecordLayout } from "@/modules/database-model/record-layout";
import { emptyContact, type VCardContact } from "./vcard";
import { colorOptions } from "@/modules/database-model/option-colors";
import type { Field, Identity } from "@/modules/shared/types";
import { CONTACT_FIELDS } from "@/modules/database-model/database-setup";
import { LOCALES, translate, type Locale } from "@/modules/i18n/i18n";
import { requirePage } from "@/modules/workspaces/permissions";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { keptFields, type ContactCells as Cells } from "@/modules/record-access/contact-writable";

const F = CONTACT_FIELDS;
// A text the server or the browser writes in the reader's language, in
// every language it can have been written in (German, the source, and the
// offered ones).
const inEveryLanguage = (de: string, en: string) => [...new Set((["de", ...LOCALES] satisfies Locale[]).map((locale) => translate(locale)(de, en)))];
// Tags the LDAP sync sets on records whose entry left the directory (the
// pair is also written in modules/contacts/contacts-ldap.ts and ui/contacts.tsx).
export const missingTags = () => inEveryLanguage("Nicht mehr im Verzeichnis", "No longer in directory");
// What a new contact is called before it has a name (modules/screens/ui/database-view.tsx).
export const newContactTitles = () => inEveryLanguage("Neuer Kontakt", "New contact");

export async function isContactsDatabase(pageId: string) {
  const [row] = await orm.select({ record_layout: databasesTable.record_layout }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1);
  return !!row && parseRecordLayout(row.record_layout).card === "contact";
}
export async function requireContactsDatabase(pageId: string) {
  if (!(await isContactsDatabase(pageId))) throw new HttpError(400, "Das ist keine Kontakte-Datenbank.");
}
// A contacts database the person may read now (also behind a journal PIN).
export async function requireContactsPage(user: Identity, pageId: string) {
  const page = await requirePage(user, pageId);
  await requireUnlocked(user, page);
  await requireContactsDatabase(page.id);
  return page;
}
export async function contactFields(pageId: string): Promise<Field[]> {
  const [row] = await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1);
  if (!row) throw new HttpError(404, "Datenbank nicht gefunden.");
  return JSON.parse(row.fields);
}

// Names, company and the like are formatted text (#126): read as plain
// text; the title is plain already.
const text = (cells: Cells, key: string) => (key === F.title ? cellText(cells[key]) : toPlain(cellText(cells[key]))).trim();
const contactName = (cells: Cells) => [text(cells, F.firstName), text(cells, F.lastName)].filter(Boolean).join(" ");
// YYYY-MM-DD, or "" for anything else (a date without a year has no value).
const fullDate = (value: string) => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "");

// The plain values of a contact's properties among `fields` (the ones the
// reader sees); `name` is the title, else first and last name.
export function contactValues(cells: Cells, fields: Field[]) {
  const get = (key: string) => (fields.some((f) => f.id === key) ? text(cells, key) : "");
  const firstName = get(F.firstName),
    lastName = get(F.lastName);
  return {
    name: text(cells, fields[0]?.id || F.title) || [firstName, lastName].filter(Boolean).join(" "),
    firstName,
    lastName,
    company: get(F.company),
    position: get(F.position),
    email: get(F.email),
    phone: get(F.phone),
    mobile: get(F.mobile),
    street: get(F.street),
    postalCode: get(F.postalCode),
    city: get(F.city),
    country: get(F.country),
    birthday: fullDate(get(F.birthday).slice(0, 10)),
  };
}

// The title and name properties after a change (also for new records: before
// is then empty). `changed` are the properties the change named.
export function deriveContactCells(fields: Field[], before: Cells, after: Cells, changed: string[]): Cells {
  const has = (id: string) => fields.some((f) => f.id === id);
  const titleField = fields[0]?.id;
  if (!titleField || !has(F.firstName) || !has(F.lastName)) return after;
  const next = { ...after };
  const oldTitle = text(before, titleField),
    newTitle = text(after, titleField),
    oldName = contactName(before),
    newName = contactName(after);
  const placeholders = newContactTitles();
  const namesChanged = changed.includes(F.firstName) || changed.includes(F.lastName);
  const titleChanged = changed.includes(titleField) && newTitle !== oldTitle;
  if (namesChanged && !titleChanged) {
    // The title follows the names until someone writes another one.
    const derived = !oldTitle || oldTitle === oldName || placeholders.includes(oldTitle) || (oldTitle === newTitle && placeholders.includes(newTitle));
    if (derived && newName) next[titleField] = newName;
  } else if (titleChanged && !namesChanged && !oldName && newTitle && !placeholders.includes(newTitle)) {
    // A name typed into the title of a contact without names fills them.
    const words = newTitle.split(/\s+/);
    if (words.length > 1) {
      next[F.lastName] = escapeInline(words.pop()!);
      next[F.firstName] = escapeInline(words.join(" "));
    } else next[F.lastName] = escapeInline(newTitle);
  } else if (!Object.keys(before).length && newName && (!newTitle || placeholders.includes(newTitle))) {
    next[titleField] = newName;
  }
  return next;
}

// Before a record of a contacts database is written: the derived title and
// names. Returns the cells unchanged for every other database.
export async function contactCellsFor(pageId: string, fields: Field[], before: Cells, after: Cells, changed: string[]) {
  if (!(await isContactsDatabase(pageId))) return after;
  return deriveContactCells(fields, before, after, changed);
}
// After a record was written: a birthday repeats every year (the calendar
// shows it each year), without one there is no series.
export async function afterContactWrite(pageId: string, rowId: string) {
  if (!(await isContactsDatabase(pageId))) return;
  await syncBirthdaySeries(rowId);
}
const YEARLY = JSON.stringify({ freq: "yearly", interval: 1 });
export async function syncBirthdaySeries(rowId: string) {
  const [row] = await orm.select({ cells: rowsTable.cells, recurrence: rowsTable.recurrence }).from(rowsTable).where(eq(rowsTable.id, rowId)).limit(1);
  if (!row) return;
  const birthday = cellText(JSON.parse(row.cells)[F.birthday]);
  const wanted = fullDate(birthday.slice(0, 10)) ? YEARLY : "";
  // A series someone set up by hand stays.
  if (wanted && !row.recurrence) await orm.update(rowsTable).set({ recurrence: wanted }).where(eq(rowsTable.id, rowId));
  else if (!wanted && row.recurrence === YEARLY) await orm.update(rowsTable).set({ recurrence: "" }).where(eq(rowsTable.id, rowId));
}

// Adds options a multiselect needs (imported categories, the missing tag).
export async function ensureOptions(pageId: string, fieldId: string, values: string[]) {
  if (!values.length) return;
  const fields = await contactFields(pageId);
  const before = structuredClone(fields);
  const field = fields.find((f) => f.id === fieldId);
  if (!field || (field.type !== "multiselect" && field.type !== "select")) return;
  const options = field.options || [];
  const missing = [...new Set(values)].filter((v) => v && !options.includes(v));
  if (!missing.length) return;
  field.options = [...options, ...missing].slice(0, 500);
  // The new options get their colours (#868).
  colorOptions(fields, before);
  await orm
    .update(databasesTable)
    .set({ fields: JSON.stringify(fields), version: sql`${databasesTable.version} + 1` })
    .where(eq(databasesTable.page_id, pageId));
}

/* ---------- Records ↔ vCards ---------- */

export function contactToCells(contact: VCardContact, fields: Field[]): Cells {
  const has = new Set(fields.map((f) => f.id));
  const cells: Cells = {};
  const set = (key: string, value: string | string[] | undefined) => {
    if (has.has(key) && value !== "" && value !== undefined && !(Array.isArray(value) && !value.length)) cells[key] = value;
  };
  const name = [contact.firstName, contact.lastName].filter(Boolean).join(" ");
  set(fields[0]?.id || F.title, (contact.fn || name || contact.org || contact.emails[0]?.value || "").slice(0, 500));
  set(F.firstName, contact.firstName);
  set(F.lastName, contact.lastName);
  set(F.company, contact.org);
  set(F.position, contact.title);
  set(F.email, contact.emails[0]?.value);
  const mobile = contact.phones.find((p) => /cell|mobile|iphone/i.test(p.type));
  const phone = contact.phones.find((p) => p !== mobile);
  set(F.phone, phone?.value);
  set(F.mobile, mobile?.value);
  const address = contact.addresses.find((a) => /work/i.test(a.type)) || contact.addresses[0];
  if (address) {
    set(F.street, address.street);
    set(F.postalCode, address.postalCode);
    set(F.city, address.city);
    set(F.country, address.country);
  }
  set(F.birthday, fullDate(contact.birthday));
  set(F.tags, contact.categories);
  // vCards are plain text (formatted text properties, #126).
  return escapeFormattedCells(cells, fields).cells;
}
export function cellsToContact(rowId: string, cells: Cells, fields: Field[], note = ""): VCardContact {
  const v = contactValues(cells, fields);
  const tags = cells[F.tags];
  const missing = missingTags();
  return {
    ...emptyContact(),
    uid: rowId,
    fn: v.name,
    firstName: v.firstName,
    lastName: v.lastName,
    org: v.company,
    title: v.position,
    emails: v.email ? [{ value: v.email, type: "work" }] : [],
    phones: [...(v.phone ? [{ value: v.phone, type: "work,voice" }] : []), ...(v.mobile ? [{ value: v.mobile, type: "cell" }] : [])],
    addresses: v.street || v.city || v.postalCode || v.country ? [{ street: v.street, city: v.city, region: "", postalCode: v.postalCode, country: v.country, type: "work" }] : [],
    birthday: v.birthday,
    categories: Array.isArray(tags) && fields.some((f) => f.id === F.tags) ? tags.map(String).filter((t) => !missing.includes(t)) : [],
    note: note.slice(0, 20_000),
  };
}

// The free text of a record as plain text (the vCard note).
export function rowNoteText(html: string) {
  return html
    .replace(/<\/(p|h[1-6]|li|blockquote|pre)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// A vCard note as the record's free text.
export function noteHtml(note: string) {
  return note
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

/* ---------- What the record pages need ---------- */

// Which records came from the directory and which of their properties it
// keeps (read-only here), for the record pages (modules/api/api.ts pageData).
export async function contactsPageData(pageId: string) {
  if (!(await isContactsDatabase(pageId))) return undefined;
  const [source] = await orm
    .select({ last_sync_at: contactLdapSourcesTable.last_sync_at })
    .from(contactLdapSourcesTable)
    .where(eq(contactLdapSourcesTable.page_id, pageId))
    .limit(1);
  const synced: Record<string, { missing: boolean }> = {};
  for (const link of await orm
    .select({ row_id: contactLdapLinksTable.row_id, missing_at: contactLdapLinksTable.missing_at })
    .from(contactLdapLinksTable)
    .where(eq(contactLdapLinksTable.page_id, pageId)))
    synced[link.row_id] = { missing: !!link.missing_at };
  return { ldapFields: await keptFields(pageId), synced, lastSync: source?.last_sync_at || null };
}
