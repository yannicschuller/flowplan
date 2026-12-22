// Records of a contacts database that came from the LDAP directory keep
// the directory's values (modules/contacts/contacts-ldap.ts): a change to
// one of those properties is refused, here for the automations
// (modules/workflows/automations.ts).
import type { Row } from "@/modules/shared/types";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { contactLdapLinksTable } from "@/modules/platform/db-schema/contact-ldap-links";
import { contactLdapSourcesTable } from "@/modules/platform/db-schema/contact-ldap-sources";
import { batchFact, inBatch } from "@/modules/platform/batch-facts";
import { HttpError } from "@/modules/platform/http-error";

// A record's cells (property id → value).
export type ContactCells = Row["cells"];

// The properties the directory keeps in a contacts database (its LDAP
// source's field list; none without a source).
export async function keptFields(pageId: string): Promise<string[]> {
  const [source] = await orm.select({ fields: contactLdapSourcesTable.fields }).from(contactLdapSourcesTable).where(eq(contactLdapSourcesTable.page_id, pageId)).limit(1);
  if (!source) return [];
  try {
    const fields: unknown = JSON.parse(source.fields);
    const fieldId = z.string();
    return Array.isArray(fields) ? fields.filter((f): f is string => fieldId.safeParse(f).success) : [];
  } catch (e) {
    console.error("LDAP contacts: the kept fields of", pageId, "do not parse", e instanceof Error ? e.message : e);
    return [];
  }
}

// Refuses changes to properties the directory keeps (records linked to an
// LDAP entry). The sync itself writes without this check.
export async function assertContactWritable(pageId: string, rowId: string, before: ContactCells, after: ContactCells) {
  // A batch asks once whether the database has any (modules/platform/batch-facts.ts).
  if (
    inBatch() &&
    !(await batchFact(`ldap-links:${pageId}`, async () => (await orm.select({ row_id: contactLdapLinksTable.row_id }).from(contactLdapLinksTable).where(eq(contactLdapLinksTable.page_id, pageId)).limit(1)).length > 0))
  )
    return;
  const [link] = await orm
    .select({ row_id: contactLdapLinksTable.row_id })
    .from(contactLdapLinksTable)
    .where(and(eq(contactLdapLinksTable.row_id, rowId), eq(contactLdapLinksTable.page_id, pageId)))
    .limit(1);
  if (!link) return;
  for (const key of await keptFields(pageId))
    if (JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null))
      throw new HttpError(409, "Diese Eigenschaft kommt aus dem LDAP-Verzeichnis und kann nur dort geändert werden.");
}
