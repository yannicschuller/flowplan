// Administration → Users → User provisioning (SCIM/LDAP): the SCIM base
// address, its tokens and last requests, and the LDAP status with a
// connection test and a sync on demand. Administrators only.
import { readPair } from "@/modules/platform/read-pair";
import { storedObject } from "@/modules/shared/stored-object";
import { serverError } from "@/modules/platform/request-context";
import { checkOrigin, requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { requireAdmin } from "@/modules/workspaces/permissions";
import { createScimToken, revokeScimToken, scimOverview, ScimError } from "@/modules/auth/scim";
import { ldapStatus, syncLdapAccounts, testLdapConnection } from "@/modules/auth/ldap-auth";
import { contactsLdapConfig, contactsLdapStatus, saveContactsLdapSettings } from "@/modules/contacts/contacts-ldap-settings";
import { ldapTest } from "@/modules/auth/ldap";
import { proxyAuthStatus } from "@/modules/auth/proxy-auth";
import { withRequestLocale } from "@/modules/platform/content-locale";

const failure = (cause: unknown) => {
  if (!(cause instanceof HttpError) && !(cause instanceof ScimError)) console.error(cause);
  const status = cause instanceof HttpError || cause instanceof ScimError ? cause.status : serverError(cause);
  return Response.json({ error: cause instanceof HttpError ? cause.message : cause instanceof ScimError ? cause.message : "Aktion fehlgeschlagen." }, { status });
};
async function admin() {
  const user = await requireUser();
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht möglich.");
  requireAdmin(user);
  return user;
}
const overview = async () => ({ scim: await scimOverview(), ldap: await ldapStatus(), contacts: await contactsLdapStatus(), proxy: await proxyAuthStatus() });

// The reader's language for the connection test's advice (#793).
export const GET = withRequestLocale(async () => {
  try {
    await admin();
    const [scim, ldap] = await readPair(scimOverview, ldapStatus);
    const [contacts, proxy] = await readPair(contactsLdapStatus, proxyAuthStatus);
    return Response.json({ scim, ldap, contacts, proxy }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return failure(e);
  }
});

export const POST = withRequestLocale(async (req: Request) => {
  try {
    await checkOrigin(req);
    const user = await admin();
    const body = storedObject.safeParse(await req.json().catch(() => ({}))).data;
    switch (body?.action) {
      case "scim.token.create":
        return Response.json({ ...(await createScimToken(user.id, body.name)), ...(await overview()) }, { headers: { "Cache-Control": "no-store" } });
      case "scim.token.revoke":
        await revokeScimToken(user.id, body.id);
        return Response.json(await overview());
      case "ldap.test":
        return Response.json({ test: await testLdapConnection(), ...(await overview()) });
      case "ldap.sync":
        return Response.json({ sync: await syncLdapAccounts(), ...(await overview()) });
      // Contacts from the directory (modules/contacts/contacts-ldap-settings.ts): base DN, filter,
      // interval and on/off; the connection test uses that base.
      case "contacts.ldap.save":
        await saveContactsLdapSettings(user, body.settings);
        return Response.json(await overview());
      case "contacts.ldap.test": {
        const config = await contactsLdapConfig();
        return Response.json({ test: config ? { ...(await ldapTest(config, { userFilter: false })), at: Date.now() } : { ok: false, ms: 0, error: "LDAP is not configured", at: Date.now() }, ...(await overview()) });
      }
      default:
        throw new HttpError(400, "Unbekannte Aktion.");
    }
  } catch (e) {
    return failure(e);
  }
});
