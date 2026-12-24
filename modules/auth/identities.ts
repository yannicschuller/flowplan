// Sign-in identities of an account (#101): the OpenID Connect identities
// (issuer + subject) it signs in with, in user_identities (schema 88).
//
// - An SSO sign-in finds its account by identity. users.subject is the
//   account's own stable key; for accounts created by an SSO sign-in it is
//   "<issuer>|<subject>" of that first identity and is kept as a fallback
//   (and backfilled into user_identities) for rows written before schema 88.
// - Settings → Account → Sign-in methods: "Connect SSO" attaches another
//   identity to the signed-in account (refused when it already belongs to
//   another account – an administrator merges those), "Disconnect" removes
//   one while another way to sign in remains (a password, LDAP or another
//   identity), and the password can be removed once SSO is connected.
// - The first SSO sign-in of an unknown identity whose verified address
//   matches exactly one account with a password, LDAP or a passkey offers
//   to connect it (app/link-account): the person proves that account first.
//   Nothing is ever linked without that proof.
// - OIDC_LINKED_SSO_ONLY=true: accounts with a connected identity sign in
//   only through SSO; their password and passkeys stay for confirming
//   sensitive steps.
// LDAP accounts keep their own link (ldap_accounts, by DN): they count as a
// sign-in method here and can connect SSO like accounts with a password.
import { and, count as countRows, eq, isNotNull, isNull, ne, notLike, or, sql } from "drizzle-orm";
import { all, audit, id, one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { authTokensTable } from "@/modules/auth/db-schema/auth-tokens";
import { ldapAccountsTable } from "@/modules/platform/db-schema/ldap-accounts";
import { localAccountsTable } from "@/modules/platform/db-schema/local-accounts";
import { passkeysTable } from "@/modules/platform/db-schema/passkeys";
import { userIdentitiesTable } from "@/modules/platform/db-schema/user-identities";
import { userTotpTable } from "@/modules/auth/db-schema/user-totp";
import { usersTable } from "@/modules/platform/db-schema/users";
import { HttpError } from "@/modules/platform/http-error";
import { securityEvent } from "./security-events";
import { translate, type Locale } from "@/modules/i18n/i18n";
import { proxyAuthConfig } from "./proxy-auth-config";
import { lockedOut } from "./dormant-accounts";

export type IdentityRow = { id: string; user_id: string; provider: string; issuer: string; subject: string; email: string; created_at: number; last_used_at: number | null };
export const subjectKey = (issuer: string, subject: string) => `${issuer}|${subject}`;

// OIDC_LINKED_SSO_ONLY=true: linked accounts sign in only through SSO.
export const linkedSsoOnly = () => process.env.OIDC_LINKED_SSO_ONLY === "true";
// OIDC_NEW_ACCOUNTS=false: SSO sign-ins only reach existing (linked or
// provisioned) accounts; unknown identities get no new account.
export const ssoNewAccounts = () => process.env.OIDC_NEW_ACCOUNTS !== "false";

// The account of an identity: by user_identities, else (rows from before
// schema 88, or a subject set by SCIM) by users.subject – then the identity
// is recorded so the next lookup finds it directly.
export async function identityOwner(issuer: string, subject: string): Promise<string | null> {
  const i = userIdentitiesTable, u = usersTable;
  const [row] = await orm.select({ user_id: i.user_id }).from(i).where(and(eq(i.issuer, issuer), eq(i.subject, subject))).limit(1);
  if (row) return row.user_id;
  const [legacy] = await orm.select({ id: u.id, email: u.email }).from(u).where(eq(u.subject, subjectKey(issuer, subject))).limit(1);
  if (!legacy) return null;
  await orm
    .insert(i)
    .values({ id: id(), user_id: legacy.id, provider: "oidc", issuer, subject, email: legacy.email, created_at: Date.now() })
    .onConflictDoNothing();
  return legacy.id;
}

export async function listIdentities(userId: string) {
  // Raw: a whole-row read (SELECT *) that callers hand on.
  return await all<IdentityRow>("SELECT * FROM user_identities WHERE user_id=? ORDER BY created_at", userId);
}
export const identityCount = async (userId: string) =>
  Number((await orm.select({ n: countRows() }).from(userIdentitiesTable).where(eq(userIdentitiesTable.user_id, userId)))[0]?.n || 0);
export const hasIdentity = async (userId: string) => (await identityCount(userId)) > 0;

// Noted at every SSO sign-in with the address the provider sent.
export async function touchIdentity(issuer: string, subject: string, email: string, now = Date.now()) {
  const i = userIdentitiesTable;
  await orm.update(i).set({ last_used_at: now, email }).where(and(eq(i.issuer, issuer), eq(i.subject, subject)));
}

export class IdentityTaken extends HttpError {
  constructor(locale: Locale) {
    super(
      409,
      translate(locale)(
        "Dieses SSO-Konto gehört schon zu einem anderen K-Note-Konto. Bitte die Administration, die beiden Konten zusammenzuführen.",
        "This SSO identity already belongs to another K-Note account. Please ask an administrator to merge the two accounts.",
      ),
    );
  }
}

// Attaches an identity to an account; refused when another account has it.
// Returns false when the account already had it.
export async function attachIdentity(userId: string, issuer: string, subject: string, email: string, locale: Locale, now = Date.now()) {
  const owner = await identityOwner(issuer, subject);
  if (owner && owner !== userId) throw new IdentityTaken(locale);
  if (owner === userId) return false;
  await orm.insert(userIdentitiesTable).values({ id: id(), user_id: userId, provider: "oidc", issuer, subject, email, created_at: now, last_used_at: now });
  return true;
}

// The ways an account can sign in (for the settings and the unlink rules).
export async function signInMethods(userId: string) {
  const a = localAccountsTable, l = ldapAccountsTable, p = passkeysTable, t = userTotpTable;
  const [local] = await orm.select({ password_hash: a.password_hash, email: a.email }).from(a).where(eq(a.user_id, userId)).limit(1);
  return {
    // An account with e-mail and password (also one whose password was removed).
    local: !!local,
    password: !!local?.password_hash,
    ldap: !!(await orm.select({ one: sql`1` }).from(l).where(eq(l.user_id, userId)).limit(1)).length,
    identities: await identityCount(userId),
    passkeys: Number((await orm.select({ n: countRows() }).from(p).where(eq(p.user_id, userId)))[0]?.n || 0),
    totp: !!(await orm.select({ one: sql`1` }).from(t).where(and(eq(t.user_id, userId), eq(t.enabled, 1))).limit(1)).length,
  };
}

// What the account settings show: the methods and the connected identities.
export async function signInOverview(userId: string) {
  const methods = await signInMethods(userId);
  return {
    ...methods,
    ssoConfigured: !!process.env.OIDC_ISSUER,
    ssoOnly: linkedSsoOnly() && methods.identities > 0,
    linkedSsoOnly: linkedSsoOnly(),
    list: (await listIdentities(userId)).map((i) => ({
      id: i.id,
      issuer: i.issuer,
      // The provider's host, for a short label; the portal's name for the
      // sign-in through a reverse proxy (modules/auth/proxy-auth.ts).
      provider: i.provider === "proxy" ? proxyAuthConfig()?.name || "Proxy" : hostOf(i.issuer),
      email: i.email,
      createdAt: i.created_at,
      lastUsedAt: i.last_used_at,
    })),
  };
}
export type SignInOverview = Awaited<ReturnType<typeof signInOverview>>;
function hostOf(issuer: string) {
  try {
    return new URL(issuer).host;
  } catch {
    return issuer;
  }
}

// Whether this account may sign in with its password or a passkey now.
export async function ssoOnlyAccount(userId: string) {
  return linkedSsoOnly() && await hasIdentity(userId);
}
export async function refuseSsoOnly(userId: string, locale: Locale) {
  if (await ssoOnlyAccount(userId))
    throw new HttpError(
      403,
      translate(locale)(
        "Dieses Konto ist mit SSO verbunden und meldet sich nur über SSO an. Bitte „Mit SSO anmelden“ wählen.",
        "This account is connected to SSO and signs in through SSO only. Please choose “Sign in with SSO”.",
      ),
    );
}

// Disconnecting one identity: only while another way in remains.
export async function removeIdentity(userId: string, identityId: string, locale: Locale) {
  const t = translate(locale);
  // Raw: a whole-row read (SELECT *) that is returned.
  const row = await one<IdentityRow>("SELECT * FROM user_identities WHERE id=? AND user_id=?", identityId, userId);
  if (!row) throw new HttpError(404, t("Diese Verbindung gibt es nicht mehr.", "This connection no longer exists."));
  const methods = await signInMethods(userId);
  if (!methods.password && !methods.ldap && methods.identities <= 1)
    throw new HttpError(
      409,
      t(
        "Das ist deine einzige Art, dich anzumelden. Lege zuerst ein Passwort fest oder verbinde ein anderes SSO-Konto.",
        "This is your only way to sign in. Set a password or connect another SSO identity first.",
      ),
    );
  await orm.delete(userIdentitiesTable).where(eq(userIdentitiesTable.id, row.id));
  // The account's key no longer names this identity: a later sign-in with
  // it starts fresh instead of finding this account again.
  const u = usersTable;
  await orm
    .update(u)
    .set({ subject: `user:${userId}` })
    .where(and(eq(u.id, userId), eq(u.subject, subjectKey(row.issuer, row.subject))));
  await audit(userId, "account.sso.unlink", userId, row.issuer);
  securityEvent("account.sso_unlinked", { actorId: userId, detail: hostOf(row.issuer) });
  return row;
}

// "Remove password": the account then signs in through SSO only.
export async function removePassword(userId: string, locale: Locale) {
  const t = translate(locale);
  const methods = await signInMethods(userId);
  if (!methods.password) throw new HttpError(400, t("Dieses Konto hat kein Passwort.", "This account has no password."));
  if (!methods.identities)
    throw new HttpError(409, t("Verbinde zuerst ein SSO-Konto – sonst kannst du dich nicht mehr anmelden.", "Connect an SSO identity first – otherwise you could no longer sign in."));
  await orm.update(localAccountsTable).set({ password_hash: "" }).where(eq(localAccountsTable.user_id, userId));
  await orm.delete(authTokensTable).where(and(eq(authTokensTable.user_id, userId), eq(authTokensTable.kind, "reset")));
  await audit(userId, "account.password.remove", userId);
  securityEvent("account.password_removed", { actorId: userId });
}

// The one account a first SSO sign-in may be connected to: its address is
// the verified one, and it can prove itself (password, LDAP or passkey).
// Several matches, a locked account or none: no offer (a dormant one is
// offered – proven, it wakes up, modules/auth/dormant-accounts.ts).
export async function linkCandidate(email: string) {
  const address = email.trim();
  if (!address) return null;
  const u = usersTable, a = localAccountsTable, p = passkeysTable, l = ldapAccountsTable;
  const rows = await orm
    .selectDistinct({ id: u.id, disabled: u.disabled, disabled_reason: u.disabled_reason })
    .from(u)
    .leftJoin(a, eq(a.user_id, u.id))
    .where(
      and(
        isNull(u.demo_until),
        notLike(u.subject, "deleted:%"),
        ne(u.subject, "local-development"),
        or(
          and(
            isNotNull(a.user_id),
            sql`lower(${a.email}) = lower(${address})`,
            or(ne(a.password_hash, ""), sql`exists ${orm.select({ one: sql`1` }).from(p).where(eq(p.user_id, u.id))}`),
          ),
          and(
            sql`exists ${orm.select({ one: sql`1` }).from(l).where(eq(l.user_id, u.id))}`,
            ne(u.email, ""),
            sql`lower(${u.email}) = lower(${address})`,
          ),
        ),
      ),
    );
  if (rows.length !== 1) return null;
  const [candidate] = rows;
  return lockedOut({ disabled: candidate.disabled ?? 0, disabled_reason: candidate.disabled_reason }) ? null : candidate.id;
}
// Whether an account that signs in on its own (password, passkey or LDAP)
// uses the address: an SSO sign-in whose provider did not verify it then
// makes no second account (#1638).
export async function addressInUse(email: string) {
  const address = email.trim();
  if (!address) return false;
  return !!(await one(
    `SELECT 1 FROM users u LEFT JOIN local_accounts a ON a.user_id=u.id
       WHERE u.demo_until IS NULL AND u.subject NOT LIKE 'deleted:%' AND u.subject<>'local-development'
         AND ((a.user_id IS NOT NULL AND lower(a.email)=lower(?))
           OR (EXISTS(SELECT 1 FROM ldap_accounts l WHERE l.user_id=u.id) AND lower(u.email)=lower(?))) LIMIT 1`,
    address,
    address,
  ));
}
