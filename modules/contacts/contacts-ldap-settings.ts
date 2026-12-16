// The administration's part of contacts from the LDAP directory
// (modules/contacts/contacts-ldap.ts): the settings an administrator sets in
// Administration → Anmeldung & SSO (modules/settings/ui/admin-contacts-ldap.tsx)
// over the environment's, the attributes a mapping may use, and the status
// the panel shows.
import { z } from "zod";
import { count, desc, eq, isNotNull, isNull, sql as dsql } from "drizzle-orm";
import { audit } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { contactLdapLinksTable } from "@/modules/platform/db-schema/contact-ldap-links";
import { contactLdapSourcesTable } from "@/modules/platform/db-schema/contact-ldap-sources";
import { directoryStatusTable } from "@/modules/platform/db-schema/directory-status";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { HttpError } from "@/modules/platform/http-error";
import { ldapServerConfig, parseLdapFilter, type LdapConfig } from "@/modules/auth/ldap";
import type { ContactKey } from "@/modules/database-model/database-setup";
import type { Identity } from "@/modules/shared/types";

export type Mapping = Partial<Record<ContactKey, string[]>>;

export const DEFAULT_PERSON_FILTER = "(&(|(objectClass=inetOrgPerson)(objectClass=user)(objectClass=contact))(!(objectClass=computer)))";
// Contact property → directory attributes, the first one with a value wins.
export const DEFAULT_MAPPING = {
  title: ["displayName", "cn"],
  firstName: ["givenName"],
  lastName: ["sn"],
  company: ["company", "o"],
  position: ["title"],
  email: ["mail"],
  phone: ["telephoneNumber"],
  mobile: ["mobile"],
  street: ["street", "streetAddress"],
  postalCode: ["postalCode"],
  city: ["l"],
  country: ["co", "c"],
  birthday: ["birthDate", "dateOfBirth"],
} satisfies Mapping;
// The attributes a mapping may always use: those of the default mapping.
const DEFAULT_ATTRIBUTES = [...new Set(Object.values(DEFAULT_MAPPING).flat())];

export const attributeName = z.string().regex(/^[A-Za-z][A-Za-z0-9-]{0,63}$/);
const settingsSchema = z.object({
  enabled: z.boolean(),
  baseDn: z.string().trim().max(1000),
  filter: z.string().trim().max(2000),
  intervalMinutes: z.number().int().min(15).max(1440),
  // Attributes allowed in mappings beyond those of the default mapping.
  attributes: z.array(attributeName).max(100),
});
const settingsPatch = settingsSchema.partial();
type ContactsLdapSettings = z.infer<typeof settingsSchema>;
const SETTINGS_KEY = "contacts.ldap.settings";

// Stored JSON that does not parse: logged, then read as missing.
export function parseStored(raw: string | null | undefined, what: string): z.util.JSONType | undefined {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw);
  } catch (e) {
    console.error(`LDAP contacts: ${what} does not parse`, e instanceof Error ? e.message : e);
    return undefined;
  }
}

async function storedSettings(): Promise<Partial<ContactsLdapSettings>> {
  const [row] = await orm.select({ value: directoryStatusTable.value }).from(directoryStatusTable).where(eq(directoryStatusTable.key, SETTINGS_KEY)).limit(1);
  const parsed = settingsPatch.safeParse(parseStored(row?.value, "the stored settings") ?? {});
  return parsed.success ? parsed.data : {};
}
// The effective settings and where each comes from.
export async function contactsLdapSettings() {
  const stored = await storedSettings();
  const envBase = process.env.LDAP_CONTACTS_BASE_DN?.trim() || "";
  const signInBase = process.env.LDAP_BASE_DN?.trim() || "";
  const baseDn = stored.baseDn || envBase || signInBase;
  const filter = stored.filter || process.env.LDAP_CONTACTS_FILTER?.trim() || DEFAULT_PERSON_FILTER;
  const envMinutes = Number(process.env.LDAP_CONTACTS_SYNC_MINUTES);
  const envAttributes = attributeList(process.env.LDAP_CONTACTS_ATTRIBUTES || "");
  const extraAttributes = stored.attributes || [];
  return {
    server: !!process.env.LDAP_URL?.trim(),
    enabled: stored.enabled ?? process.env.LDAP_CONTACTS?.trim().toLowerCase() !== "off",
    baseDn,
    baseDnSource: stored.baseDn ? "admin" : envBase ? "env" : signInBase ? "sign-in" : "none",
    filter,
    filterSource: stored.filter ? "admin" : process.env.LDAP_CONTACTS_FILTER?.trim() ? "env" : "default",
    intervalMinutes: stored.intervalMinutes || (Number.isFinite(envMinutes) && envMinutes >= 15 ? Math.min(1440, Math.round(envMinutes)) : 60),
    // Set here (admin) and from LDAP_CONTACTS_ATTRIBUTES (env); the allowed
    // attributes are those plus the ones of the default mapping.
    attributes: extraAttributes,
    envAttributes,
    allowedAttributes: uniqueAttributes([...DEFAULT_ATTRIBUTES, ...envAttributes, ...extraAttributes]),
  };
}
// Attribute names from a list separated by commas or spaces (invalid ones dropped).
function attributeList(raw: string) {
  return uniqueAttributes(raw.split(/[\s,;]+/).filter((name) => attributeName.safeParse(name).success)).slice(0, 100);
}
// LDAP attribute names ignore case: the first spelling stays.
function uniqueAttributes(names: string[]) {
  const seen = new Set<string>();
  return names.filter((name) => !seen.has(name.toLowerCase()) && !!seen.add(name.toLowerCase()));
}
export async function contactsLdapConfig(): Promise<LdapConfig | null> {
  const settings = await contactsLdapSettings();
  if (!settings.enabled) return null;
  return ldapServerConfig(settings.baseDn);
}

// Administration: changes are recorded (audit → security event).
export async function saveContactsLdapSettings(user: Identity, input: Parameters<typeof settingsPatch.parse>[0]) {
  if (!user.isAdmin) throw new HttpError(403, "Administrator-Gruppe erforderlich.");
  const next = settingsPatch.parse(input);
  if (next.baseDn && !/^[^=,]+=[^=]/.test(next.baseDn)) throw new HttpError(400, "Bitte einen gültigen Basis-DN angeben.");
  if (next.attributes) next.attributes = uniqueAttributes(next.attributes);
  if (next.filter)
    try {
      parseLdapFilter(next.filter);
    } catch {
      throw new HttpError(400, "Der LDAP-Filter ist ungültig.");
    }
  const merged = { ...(await storedSettings()), ...next };
  await orm
    .insert(directoryStatusTable)
    .values({ key: SETTINGS_KEY, value: JSON.stringify(merged), updated_at: Date.now() })
    .onConflictDoUpdate({ target: directoryStatusTable.key, set: { value: dsql`excluded.value`, updated_at: dsql`excluded.updated_at` } });
  await audit(user.id, "contacts.ldap.config", "", JSON.stringify(next).slice(0, 500));
  return await contactsLdapStatus();
}

export type SyncResult = { at: number; ok: boolean; created: number; updated: number; missing: number; back: number; error?: string };
export const storedSyncResult = (raw: string | null | undefined, pageId: string) => z.object({ at: z.number(), ok: z.boolean(), created: z.number(), updated: z.number(), missing: z.number(), back: z.number(), error: z.string().optional() }).safeParse(parseStored(raw, `the last sync result of ${pageId}`)).data ?? null;

export async function contactsLdapStatus() {
  const settings = await contactsLdapSettings();
  const [last] = await orm
    .select({ page_id: contactLdapSourcesTable.page_id, last_result: contactLdapSourcesTable.last_result })
    .from(contactLdapSourcesTable)
    .where(isNotNull(contactLdapSourcesTable.last_sync_at))
    .orderBy(desc(contactLdapSourcesTable.last_sync_at))
    .limit(1);
  return {
    ...settings,
    available: settings.enabled && !!ldapServerConfig(settings.baseDn),
    databases: Number((await orm.select({ n: count() }).from(contactLdapSourcesTable).innerJoin(pagesTable, eq(pagesTable.id, contactLdapSourcesTable.page_id)).where(isNull(pagesTable.deleted_at)))[0]?.n || 0),
    records: Number((await orm.select({ n: count() }).from(contactLdapLinksTable))[0]?.n || 0),
    lastSync: last ? storedSyncResult(last.last_result, last.page_id) : null,
  };
}
export type ContactsLdapStatus = Awaited<ReturnType<typeof contactsLdapStatus>>;
