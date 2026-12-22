// Whether an account must sign in with a second factor, and whether it has
// one. Only accounts with a password (e-mail and password, LDAP) take part: SSO accounts get
// their second factor from the provider, API tokens act for scripts.
// A passkey counts as strong on its own when the device verifies the person
// (PIN or biometrics): signing in with it asks for no code, unless the person
// turned on "also after a passkey". One that only proves presence (a security
// key without PIN) is a first factor, like a password: it meets the policy
// only once a sign-in with it verified the person (passkeys.user_verified).
// Kept free of other imports, so modules/auth/auth.ts can ask on every request.
import { and, eq, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { ldapAccountsTable } from "@/modules/platform/db-schema/ldap-accounts";
import { localAccountsTable } from "@/modules/platform/db-schema/local-accounts";
import { passkeysTable } from "@/modules/platform/db-schema/passkeys";
import { userTotpTable } from "@/modules/auth/db-schema/user-totp";
import { instanceSettings } from "@/modules/instance/instance-settings";

const t = userTotpTable;
export async function totpEnabled(userId: string) {
  return !!(await orm.select({ one: sql`1` }).from(t).where(and(eq(t.user_id, userId), eq(t.enabled, 1))).limit(1)).length;
}
export async function codeAfterPasskey(userId: string) {
  return !!(await orm.select({ one: sql`1` }).from(t).where(and(eq(t.user_id, userId), eq(t.enabled, 1), eq(t.after_passkey, 1))).limit(1)).length;
}
export async function hasPasskey(userId: string) {
  return !!(await orm.select({ one: sql`1` }).from(passkeysTable).where(eq(passkeysTable.user_id, userId)).limit(1)).length;
}
// A passkey seen verifying the person: a second factor on its own.
export async function hasVerifiedPasskey(userId: string) {
  return !!(await orm.select({ one: sql`1` }).from(passkeysTable).where(and(eq(passkeysTable.user_id, userId), eq(passkeysTable.user_verified, 1))).limit(1)).length;
}
// What the administration asks of this account.
export async function twoFactorRequired(userId: string) {
  const policy = (await instanceSettings()).twoFactor;
  if (policy === "off") return false;
  // LDAP accounts sign in with a password too (is_admin: in the admin group
  // at the last sign-in or sync).
  const local = localAccountsTable, ldap = ldapAccountsTable;
  const account =
    (await orm.select({ is_admin: local.is_admin }).from(local).where(eq(local.user_id, userId)).limit(1))[0] ||
    (await orm.select({ is_admin: ldap.is_admin }).from(ldap).where(eq(ldap.user_id, userId)).limit(1))[0];
  if (!account) return false;
  return policy === "all" || !!account.is_admin;
}
// Required, but neither an authenticator app nor a passkey yet: the person
// sets one up before using anything else.
export async function needsTwoFactorSetup(userId: string) {
  return await twoFactorRequired(userId) && !(await totpEnabled(userId)) && !(await hasVerifiedPasskey(userId));
}
