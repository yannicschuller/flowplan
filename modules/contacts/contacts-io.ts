// vCard import and export of contacts databases and the contact card of
// mentions (issue #64). Permissions as everywhere: reading needs read access
// to the database and the record, hidden properties stay out (field-level
// permissions); importing needs edit rights and writable properties.
import { and, eq, sql } from "drizzle-orm";
import { all, audit, id, transaction, nowText } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { contactLdapLinksTable } from "@/modules/platform/db-schema/contact-ldap-links";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowDocumentsTable } from "@/modules/platform/db-schema/row-documents";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { HttpError } from "@/modules/platform/http-error";
import { requirePage } from "@/modules/workspaces/permissions";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { visibleRows } from "@/modules/record-access/row-access";
import { replaceRowDocument } from "@/modules/document-model/row-document";
import { requireRow } from "@/modules/record-access/require-row";
import { assertFieldsWritable } from "@/modules/record-access/field-access";
import { visibleFields } from "@/modules/database-model/visible-fields";
import { rowCreated } from "@/modules/workflows/automations";
import { autoDatabaseSnapshot } from "@/modules/databases/database-operations";
import { CONTACT_FIELDS } from "@/modules/database-model/database-setup";
import type { ContactCardData } from "@/modules/database-model/database-data";
import {
  afterContactWrite,
  cellsToContact,
  contactFields,
  contactToCells,
  contactValues,
  deriveContactCells,
  ensureOptions,
  isContactsDatabase,
  missingTags,
  noteHtml,
  requireContactsDatabase,
  requireContactsPage,
  rowNoteText,
} from "./contacts";
import { photoFileId, rowPhoto, storeContactPhoto } from "./contact-photo";
import { MAX_VCARD_BYTES, parseVCards, serializeVCards, type VCardContact } from "./vcard";
import type { Identity, Page, Row } from "@/modules/shared/types";
import { mapAsync } from "@/modules/shared/each-async";
import { withDefaults } from "@/modules/database-model/field-defaults";
import { COMPANIES_FIELD, companyIdsFor, companyNames, companyRelation } from "./contact-companies";

// Records as vCards (contacts of a database the person may read).
export async function contactsAsVCards(user: Identity, page: Page, rows: Row[], options: { photos?: boolean } = {}) {
  const fields = await visibleFields(user, page, await contactFields(page.id));
  const notes = new Map(
    (
      await orm
        .select({ row_id: rowDocumentsTable.row_id, html: rowDocumentsTable.html })
        .from(rowDocumentsTable)
        .innerJoin(rowsTable, eq(rowsTable.id, rowDocumentsTable.row_id))
        .where(eq(rowsTable.page_id, page.id))
    ).map((d) => [d.row_id, d.html]),
  );
  // The company as a link (#1444): ORG from the linked records' titles.
  const orgs = await companyNames(user, fields, rows);
  return await mapAsync(rows, async (row) => {
    const contact = cellsToContact(row.id, row.cells, fields, rowNoteText(notes.get(row.id) ?? row.content ?? ""));
    if (!contact.org && orgs.has(row.id)) contact.org = orgs.get(row.id)!;
    if (options.photos !== false) contact.photo = await rowPhoto(page.id, row.icon);
    return contact;
  });
}
export async function readableContactRows(user: Identity, page: Page, rowIds?: string[]) {
  const wanted = rowIds ? new Set(rowIds) : null;
  // Raw: SELECT * read as a Row.
  const rows = (await all<Omit<Row, "cells"> & { cells: string }>("SELECT * FROM rows WHERE page_id=? ORDER BY position", page.id))
    .filter((r) => !wanted || wanted.has(r.id))
    .map((r): Row => ({ ...r, cells: JSON.parse(r.cells) }));
  return await visibleRows(user, page, rows);
}

// One contact, a selection or the whole database as a .vcf text.
export const MAX_EXPORT_ROWS = 5000;
export async function exportVCards(user: Identity, pageId: string, rowIds?: string[], version: "3.0" | "4.0" = "3.0") {
  const page = await requireContactsPage(user, pageId);
  if (rowIds && rowIds.length > MAX_EXPORT_ROWS) throw new HttpError(400, "Zu viele Einträge ausgewählt.");
  const rows = await readableContactRows(user, page, rowIds);
  if (rowIds && !rows.length) throw new HttpError(404, "Datensatz nicht gefunden.");
  await audit(user.id, "contacts.vcard.export", page.id, String(rows.length));
  return { text: serializeVCards(await contactsAsVCards(user, page, rows), version), count: rows.length, title: page.title };
}

type ImportResult = { created: number; updated: number; skipped: number; companiesCreated?: number; companiesMissing?: number };
// A .vcf file with one or more cards: new records, or – for cards exported
// from this database (UID = record id) – updates of those records.
// `createCompanies`: with a company relation (#1444, modules/contacts/contact-companies.ts)
// a company that has no record yet gets one (else the link is left out).
export async function importVCards(user: Identity, pageId: string, text: string, options: { createCompanies?: boolean } = {}) {
  if (user.apiScope === "read") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
  if (text.length > MAX_VCARD_BYTES) throw new HttpError(413, "Die Datei ist zu groß (höchstens 5 MB).");
  const page = await requirePage(user, pageId, true);
  await requireUnlocked(user, page);
  if (page.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
  await requireContactsDatabase(page.id);
  let contacts: VCardContact[];
  try {
    contacts = parseVCards(text);
  } catch {
    throw new HttpError(400, "Die vCard-Datei kann nicht gelesen werden.");
  }
  if (!contacts.length) throw new HttpError(400, "Die Datei enthält keine Kontakte (vCard).");
  return await transaction(async () => {
    await autoDatabaseSnapshot(user, page);
    const missing = missingTags();
    const categories = [...new Set(contacts.flatMap((c) => c.categories))];
    await ensureOptions(page.id, CONTACT_FIELDS.tags, categories.filter((c) => !missing.includes(c)).slice(0, 200));
    const fields = await contactFields(page.id);
    const result: ImportResult = { created: 0, updated: 0, skipped: 0 };
    // ORG into the company relation, when the database has one.
    const relation = companyRelation(fields);
    const companies = relation
      ? await companyIdsFor(user, fields, contacts.map((c) => c.org), options.createCompanies !== false)
      : null;
    if (companies && (companies.created || companies.missing)) {
      result.companiesCreated = companies.created;
      result.companiesMissing = companies.missing;
    }
    let position = Date.now();
    for (const contact of contacts) {
      const cells = contactToCells({ ...contact, categories: contact.categories.filter((c) => !missing.includes(c)) }, fields);
      const company = companies?.ids.get(contact.org.trim());
      if (company) cells[COMPANIES_FIELD] = [company];
      await assertFieldsWritable(user, page, fields, Object.keys(cells));
      const existing = contact.uid
        ? (await orm.select({ id: rowsTable.id }).from(rowsTable).where(and(eq(rowsTable.id, contact.uid), eq(rowsTable.page_id, page.id))).limit(1))[0]
        : undefined;
      if (existing) {
        // Records the directory keeps are left alone.
        if ((await orm.select({ one: sql`1` }).from(contactLdapLinksTable).where(eq(contactLdapLinksTable.row_id, existing.id)).limit(1)).length) {
          result.skipped++;
          continue;
        }
        const { row } = await requireRow(user, page.id, existing.id, true);
        const before: Row["cells"] = JSON.parse(String(row.cells));
        const after = deriveContactCells(fields, before, { ...before, ...cells }, Object.keys(cells));
        await orm
          .update(rowsTable)
          .set({ cells: JSON.stringify(after), updated_at: nowText(), updated_by: user.id, version: sql`${rowsTable.version} + 1` })
          .where(eq(rowsTable.id, row.id));
        const documentHtml = async () =>
          (await orm.select({ html: rowDocumentsTable.html }).from(rowDocumentsTable).where(eq(rowDocumentsTable.row_id, row.id)).limit(1))[0]?.html;
        if (contact.note && contact.note !== rowNoteText((await documentHtml()) ?? row.content ?? ""))
          await replaceRowDocument(row.id, noteHtml(contact.note), user.id);
        await afterContactWrite(page.id, row.id);
        result.updated++;
        continue;
      }
      const rid = id();
      await orm.insert(rowsTable).values({
        id: rid,
        page_id: page.id,
        // An import: only properties the card does not carry get their default (#411).
        cells: JSON.stringify(withDefaults(fields, deriveContactCells(fields, {}, cells, Object.keys(cells)), { creator: user.id, mode: "missing" })),
        position: position++,
        created_by: user.id,
        updated_by: user.id,
      });
      if (contact.note) await replaceRowDocument(rid, noteHtml(contact.note), user.id);
      if (contact.photo) await storeContactPhoto(page, rid, Buffer.from(contact.photo.base64, "base64"), user.id);
      await afterContactWrite(page.id, rid);
      await rowCreated(user, page, rid);
      result.created++;
    }
    await orm.update(pagesTable).set({ updated_at: nowText() }).where(eq(pagesTable.id, page.id));
    await audit(user.id, "contacts.vcard.import", page.id, JSON.stringify(result));
    return result;
  }, user);
}

// The card of a mentioned contact (hover or tap on a link to the record).
// Null for records of other databases: the client shows the page preview.
export async function contactCard(user: Identity, pageId: string, rowId: string): Promise<ContactCardData | null> {
  const { page, row } = await requireRow(user, pageId, rowId);
  if (!(await isContactsDatabase(page.id))) return null;
  const fields = await visibleFields(user, page, await contactFields(page.id));
  const cells: Row["cells"] = JSON.parse(String(row.cells));
  const v = contactValues(cells, fields);
  const [link] = await orm.select({ missing_at: contactLdapLinksTable.missing_at }).from(contactLdapLinksTable).where(eq(contactLdapLinksTable.row_id, row.id)).limit(1);
  return {
    pageId: page.id,
    rowId: row.id,
    database: page.title,
    name: v.name,
    firstName: v.firstName,
    lastName: v.lastName,
    company: v.company,
    position: v.position,
    email: v.email,
    phone: v.phone,
    mobile: v.mobile,
    city: v.city,
    photo: photoFileId(row.icon) ? row.icon! : "",
    ldap: !!link,
    missing: !!link?.missing_at,
  };
}
