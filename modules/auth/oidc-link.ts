// Which account an OpenID Connect sign-in belongs to, and the first SSO
// sign-in that waits to be connected to an existing account (#101). The
// route (app/api/auth/[action]/handler.ts) speaks OIDC and sets cookies; the
// decisions are here.
//
// 1. An account provisioned over SCIM is claimed (modules/auth/scim.ts).
// 2. A known identity: its account (locked ones are refused, dormant ones
//    wake up – modules/auth/dormant-accounts.ts).
// 3. An unknown identity whose address the provider verified
//    (email_verified === true) and which matches exactly one account that
//    can prove itself (modules/auth/identities.ts linkCandidate): nothing is created
//    yet – the sign-in waits up to ten minutes (oidc_pending_links, a cookie
//    holds its token) for the person to confirm that account with its
//    password (plus code if the app is on) or its passkey.
// 4. An unknown identity whose address the provider did not verify, while an
//    account with its own sign-in uses it: refused (as for LDAP), the
//    person connects SSO in that account's settings (#1638).
// 5. Otherwise a new SSO account – unless OIDC_NEW_ACCOUNTS=false.
import { randomBytes } from "node:crypto";
import { and, eq, lt, or, sql } from "drizzle-orm";
import { audit, id, one, transaction } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { ldapAccountsTable } from "@/modules/platform/db-schema/ldap-accounts";
import { localAccountsTable } from "@/modules/platform/db-schema/local-accounts";
import { oidcPendingLinksTable } from "@/modules/auth/db-schema/oidc-pending-links";
import { passkeysTable } from "@/modules/platform/db-schema/passkeys";
import { usersTable } from "@/modules/platform/db-schema/users";
import { hash, identityFromToken } from "./auth";
import { HttpError } from "@/modules/platform/http-error";
import { securityEvent } from "./security-events";
import { claimProvisionedAccount } from "./scim";
import { addressInUse, attachIdentity, identityOwner, linkCandidate, ssoNewAccounts, subjectKey, touchIdentity } from "./identities";
import { z } from "zod";
import { isLocalAccount, passkeyLogin, passwordLogin } from "./local-auth";
import { ldapPasswordLogin } from "./ldap-auth";
import { afterPasskey, afterPassword, completeSignIn } from "./two-factor";
import { translate, type Locale } from "@/modules/i18n/i18n";
import { wakeByProvider } from "./dormant-accounts";

const groupName = z.string();

export type OidcProfile = {
  issuer: string;
  subject: string;
  email: string;
  emailVerified: boolean;
  name: string;
  picture?: unknown;
  groups: string[];
  // Which claim the groups came from and whether it was missing (#289,
  // modules/auth/sso-group-report.ts); not kept for a sign-in that waits to be
  // connected.
  groupsSeen?: { claim: string; missing: boolean };
};
export const PENDING_LINK_SECONDS = 600;

const disabledOf = async (userId: string) =>
  (await orm.select({ disabled: usersTable.disabled }).from(usersTable).where(eq(usersTable.id, userId)).limit(1))[0];
const subjectTaken = async (subject: string) =>
  !!(await orm.select({ one: sql`1` }).from(usersTable).where(eq(usersTable.subject, subject)).limit(1)).length;
const pl = oidcPendingLinksTable;
const disabledError = (locale: Locale) => new HttpError(403, translate(locale)("Dieses Konto ist deaktiviert.", "This account is disabled."));

// The account of a known identity (SCIM claim included), or null.
export async function knownAccount(p: OidcProfile, locale: Locale) {
  await claimProvisionedAccount(subjectKey(p.issuer, p.subject), p.subject, p.email, p.emailVerified);
  const userId = await identityOwner(p.issuer, p.subject);
  if (!userId) return null;
  const user = await disabledOf(userId);
  if (!user) return null;
  // The provider vouches for the person: a dormant account is active again
  // (modules/auth/dormant-accounts.ts); a locked one stays locked.
  if (user.disabled && !(await wakeByProvider(userId, "sso"))) throw disabledError(locale);
  // SSO accounts take name and address from the provider; an account with
  // e-mail and password keeps its own (it was linked, #101). The address is
  // written together with whether the provider vouches for it, so no request
  // sees the new address with the old confirmation.
  if (!(await isLocalAccount(userId)))
    await orm.update(usersTable).set({ name: p.name, email: p.email, email_verified: p.emailVerified ? 1 : 0 }).where(eq(usersTable.id, userId));
  await touchIdentity(p.issuer, p.subject, p.email);
  return userId;
}

export type OidcResolution = { kind: "account"; userId: string; created: boolean } | { kind: "link"; candidateId: string };
export async function resolveOidcSignIn(p: OidcProfile, locale: Locale): Promise<OidcResolution> {
  const known = await knownAccount(p, locale);
  if (known) return { kind: "account", userId: known, created: false };
  const candidate = p.emailVerified === true ? (await linkCandidate(p.email)) : null;
  if (candidate) return { kind: "link", candidateId: candidate };
  if (p.emailVerified !== true && (await addressInUse(p.email)))
    throw new HttpError(
      409,
      translate(locale)(
        "Für diese E-Mail-Adresse gibt es schon ein Konto. Melde dich dort wie gewohnt an und verbinde SSO unter Einstellungen → Konto & Sicherheit.",
        "There is already an account for this e-mail address. Sign in to it as usual and connect SSO under Settings → Account & security.",
      ),
    );
  return { kind: "account", userId: await createSsoAccount(p, locale), created: true };
}

export async function createSsoAccount(p: OidcProfile, locale: Locale) {
  if (!ssoNewAccounts())
    throw new HttpError(
      403,
      translate(locale)(
        "Für dieses SSO-Konto gibt es hier noch kein K-Note-Konto. Bitte wende dich an die Administration.",
        "There is no K-Note account for this SSO identity yet. Please contact the administrators.",
      ),
    );
  return await transaction(async () => {
    const uid = id();
    const subject = (await subjectTaken(subjectKey(p.issuer, p.subject))) ? `user:${uid}` : subjectKey(p.issuer, p.subject);
    await orm.insert(usersTable).values({ id: uid, subject, name: p.name, email: p.email });
    await attachIdentity(uid, p.issuer, p.subject, p.email, locale);
    return uid;
  });
}

// ---- A first SSO sign-in waiting to be connected ----

type PendingRow = {
  id: string;
  user_id: string;
  issuer: string;
  subject: string;
  email: string;
  name: string;
  picture: string | null;
  groups_json: string;
  remember: number;
  return_to: string | null;
  second_factor: string | null;
  expires: number;
};
export async function startPendingLink(candidateId: string, p: OidcProfile, options: { remember: boolean; returnTo: string }, now = Date.now()) {
  const token = randomBytes(32).toString("base64url");
  await orm.delete(pl).where(lt(pl.expires, now));
  await orm.insert(pl).values({
    id: hash(token),
    user_id: candidateId,
    issuer: p.issuer,
    subject: p.subject,
    email: p.email,
    name: p.name,
    picture: z.string().safeParse(p.picture).data?.slice(0, 2000) ?? null,
    groups_json: JSON.stringify(p.groups),
    remember: options.remember ? 1 : 0,
    return_to: options.returnTo,
    expires: now + PENDING_LINK_SECONDS * 1000,
    created_at: now,
  });
  return token;
}
async function pendingRow(token: string | undefined, now = Date.now()) {
  if (!token) return null;
  // Raw: a whole-row read (SELECT *), the PendingRow handed on to the routes.
  const row = await one<PendingRow>("SELECT * FROM oidc_pending_links WHERE id=?", hash(token));
  return row && row.expires >= now ? row : null;
}
export async function requirePending(token: string | undefined, locale: Locale) {
  const row = await pendingRow(token);
  if (!row)
    throw new HttpError(400, translate(locale)("Die Anmeldung ist abgelaufen. Bitte noch einmal mit SSO anmelden.", "The sign-in has expired. Please sign in with SSO again."));
  return row;
}
const profileOf = (row: PendingRow): OidcProfile => ({
  issuer: row.issuer,
  subject: row.subject,
  email: row.email,
  emailVerified: true,
  name: row.name,
  picture: row.picture ?? undefined,
  groups: (() => {
    try {
      const parsed = JSON.parse(row.groups_json);
      return Array.isArray(parsed) ? parsed.filter((g): g is string => groupName.safeParse(g).success) : [];
    } catch {
      return [];
    }
  })(),
});

// What the page shows: the address (partly hidden) and the ways to prove it.
export async function pendingLinkInfo(token: string | undefined) {
  const row = await pendingRow(token);
  if (!row) return null;
  const a = localAccountsTable, l = ldapAccountsTable, pk = passkeysTable;
  const [local] = await orm.select({ password_hash: a.password_hash, email: a.email }).from(a).where(eq(a.user_id, row.user_id)).limit(1);
  const [ldap] = await orm.select({ username: l.username }).from(l).where(eq(l.user_id, row.user_id)).limit(1);
  return {
    email: row.email,
    password: !!local?.password_hash || !!ldap,
    ldap: !local && !!ldap,
    passkey: !!(await orm.select({ one: sql`1` }).from(pk).where(eq(pk.user_id, row.user_id)).limit(1)).length,
    secondFactor: !!row.second_factor,
    separate: ssoNewAccounts(),
  };
}
export type PendingLinkInfo = NonNullable<Awaited<ReturnType<typeof pendingLinkInfo>>>;

// The sign-in name the candidate's password is checked with: the address of
// an account with e-mail and password, else the LDAP name.
async function pendingIdentifier(row: PendingRow) {
  const a = localAccountsTable, l = ldapAccountsTable;
  const [local] = await orm.select({ email: a.email, password_hash: a.password_hash }).from(a).where(eq(a.user_id, row.user_id)).limit(1);
  if (local?.password_hash) return { kind: "local" as const, name: local.email };
  const [ldap] = await orm.select({ username: l.username, dn: l.dn }).from(l).where(eq(l.user_id, row.user_id)).limit(1);
  if (ldap) return { kind: "ldap" as const, name: ldap.username || row.email };
  return null;
}
// The password was right, a code follows: kept with the waiting sign-in.
async function notePendingSecondFactor(row: PendingRow, pending: string) {
  await orm.update(pl).set({ second_factor: pending }).where(eq(pl.id, row.id));
}
type Proof = { userId: string } | { twoFactor: true };
// The proofs, with the limits and lockouts of the sign-in form (failures
// per address and per account, the security event log). Each returns who
// was proven, or that a code from the app follows.
const passwordProof = z.object({ password: z.string().max(200) });
export async function provePendingPassword(row: PendingRow, input: Parameters<typeof passwordProof.parse>[0], address: string, locale: Locale): Promise<Proof> {
  const t = translate(locale);
  const { password } = passwordProof.parse(input);
  const who = await pendingIdentifier(row);
  if (!who) throw new HttpError(400, t("Dieses Konto hat kein Passwort – bitte mit dem Passkey bestätigen.", "This account has no password – please confirm with its passkey."));
  const { userId } = who.kind === "local" ? await passwordLogin({ email: who.name, password }, address, locale) : await ldapPasswordLogin(who.name, password, address, locale);
  if (userId !== row.user_id) return { userId };
  const next = await afterPassword(userId, false, locale);
  if ("pending" in next) {
    await notePendingSecondFactor(row, next.pending);
    return { twoFactor: true };
  }
  return { userId };
}
export async function provePendingCode(row: PendingRow, input: Parameters<typeof completeSignIn>[1], address: string, locale: Locale): Promise<Proof> {
  if (!row.second_factor) throw new HttpError(400, translate(locale)("Bitte zuerst das Passwort eingeben.", "Please enter the password first."));
  return { userId: (await completeSignIn(row.second_factor, input, address, locale)).userId };
}
export async function provePendingPasskey(row: PendingRow, challengeToken: string | undefined, input: Parameters<typeof passkeyLogin>[1], address: string, locale: Locale): Promise<Proof> {
  const { userId, userVerified } = await passkeyLogin(challengeToken, input, address, locale);
  if (userId !== row.user_id) return { userId };
  const next = await afterPasskey(userId, false, userVerified, locale);
  if ("pending" in next) {
    await notePendingSecondFactor(row, next.pending);
    return { twoFactor: true };
  }
  return { userId };
}

// Proven: the identity joins the account. Returns who signs in now.
export async function completePendingLink(row: PendingRow, provenUserId: string, locale: Locale) {
  if (provenUserId !== row.user_id) {
    securityEvent("account.sso_link_refused", { actorId: provenUserId, detail: "proof for another account" });
    throw new HttpError(403, translate(locale)("Das gehört zu einem anderen Konto.", "That belongs to another account."));
  }
  const user = await disabledOf(row.user_id);
  // Proven and vouched for by the provider: a dormant account wakes up.
  if (!user || (user.disabled && !(await wakeByProvider(row.user_id, "sso")))) throw disabledError(locale);
  await transaction(async () => {
    await attachIdentity(row.user_id, row.issuer, row.subject, row.email, locale);
    await orm.delete(pl).where(or(eq(pl.id, row.id), and(eq(pl.issuer, row.issuer), eq(pl.subject, row.subject))));
    await audit(row.user_id, "account.sso.link", row.user_id, row.issuer);
  });
  securityEvent("account.sso_linked", { actorId: row.user_id, detail: `first sign-in ${hostOf(row.issuer)}` });
  return { userId: row.user_id, profile: profileOf(row), remember: !!row.remember, returnTo: row.return_to };
}
// "Create a separate account instead".
export async function separateFromPending(row: PendingRow, locale: Locale) {
  const profile = profileOf(row);
  const userId = await knownAccount(profile, locale) || await createSsoAccount(profile, locale);
  await orm.delete(pl).where(eq(pl.id, row.id));
  return { userId, profile, remember: !!row.remember, returnTo: row.return_to };
}
export async function cancelPending(token: string | undefined) {
  if (token) await orm.delete(pl).where(eq(pl.id, hash(token)));
}

// "Connect SSO" from the account settings: the callback belongs to the flow
// only in the session that started it, and only while that session is
// still the same (enabled) account. The account, or null.
export async function linkFlowOwner(flow: { link_user_id: string | null; link_session: string | null }, sessionToken: string | undefined) {
  if (!flow.link_user_id || !flow.link_session || !sessionToken || hash(sessionToken) !== flow.link_session) return null;
  const me = await identityFromToken(sessionToken);
  return me && !me.demo && me.id === flow.link_user_id ? me.id : null;
}

// "Connect SSO" from the account settings, after its callback: the flow
// was started by this account in this session.
export async function linkFromSettings(userId: string, p: OidcProfile, locale: Locale) {
  try {
    const added = await transaction(async () => {
      const fresh = await attachIdentity(userId, p.issuer, p.subject, p.email, locale);
      if (fresh) await audit(userId, "account.sso.link", userId, p.issuer);
      return fresh;
    });
    await touchIdentity(p.issuer, p.subject, p.email);
    if (added) securityEvent("account.sso_linked", { actorId: userId, detail: hostOf(p.issuer) });
    return added;
  } catch (e) {
    securityEvent("account.sso_link_refused", { actorId: userId, detail: `identity of another account ${hostOf(p.issuer)}` });
    throw e;
  }
}

function hostOf(issuer: string) {
  try {
    return new URL(issuer).host;
  } catch {
    return issuer;
  }
}
