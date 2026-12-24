// Changing the e-mail address of an account with e-mail and password (#405).
//
// - Self-service (Settings → Konto & Sicherheit → Profil), confirmed once
//   more like the other sensitive steps (modules/auth/step-up.ts) before it gets
//   here. Flowplan sends a one-time link to the NEW address, valid for 24
//   hours; the address changes only when it is opened. The OLD address gets
//   a notice with a link that cancels the pending change.
// - Without e-mail (no SMTP) the address cannot be confirmed: then only an
//   administrator changes it (Administration → Benutzer), recorded in the
//   activity log.
// - The new address must not belong to another account, nor be what
//   another account waits to change to. The answer to the person does not
//   tell whether an address has an account: as at sign-up, the address's
//   owner gets a note instead of a link (the profile shows the change as
//   pending all the same; it can never be confirmed). Requests are limited like "Passwort
//   vergessen" (per client address, and one link every few minutes).
// - Sessions stay. The change shows in the security events (Sicherheitscheck)
//   and in the activity log.
// - What follows the address: invitations to the new one are taken over
//   (it is confirmed by the link), allowed senders of e-mail inboxes in the
//   person's workspaces move from the old address to the new one, links to
//   the old address (password reset, confirmation) stop working.
//   Notification e-mails always go to the account's current address.
// - Accounts from SSO, LDAP or SCIM keep the address their provider sends;
//   a connected SSO identity of a local account keeps its own address.
import type { readJsonLimited } from "@/modules/platform/request-body";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { and, eq, gte, inArray, isNull, lt, ne, notLike, or, sql } from "drizzle-orm";
import { one } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { authTokensTable } from "@/modules/auth/db-schema/auth-tokens";
import { inboundAddressesTable } from "@/modules/platform/db-schema/inbound-addresses";
import { localAccountsTable } from "@/modules/platform/db-schema/local-accounts";
import { membersTable } from "@/modules/platform/db-schema/members";
import { scimUsersTable } from "@/modules/auth/db-schema/scim-users";
import { usersTable } from "@/modules/platform/db-schema/users";
import { db } from "@/modules/platform/db-driver";
import { acceptInvites, hash } from "./auth";
import { appUrl } from "@/modules/platform/app-url";
import { HttpError } from "@/modules/platform/http-error";
import { dispatchMail, mailConfig, queueLinkMail } from "@/modules/notifications/mail";
import { allow } from "@/modules/platform/action-limits";
import { securityEvent } from "./security-events";
import { auditAsync } from "@/modules/platform/audit";
import { translate, type Locale } from "@/modules/i18n/i18n";
import { userLocale } from "@/modules/platform/user-locale";
import type { User } from "@/modules/shared/types";

export const EMAIL_CHANGE_HOURS = 24;
const LINK_MS = EMAIL_CHANGE_HOURS * 3600_000;
// One link per account every five minutes; per client address as for a
// password reset (modules/auth/local-auth.ts requestPasswordReset).
export const EMAIL_CHANGE_LIMITS = { account: { max: 1, windowMs: 5 * 60_000 }, address: { max: 20, windowMs: 3_600_000 } } as const;
// Registration's own check of an address (modules/auth/local-auth.ts register).
const emailSchema = z.string().trim().toLowerCase().email().max(200);
// Registrations and changes of an address take turns, so two of them never
// end with one address on two accounts (the same lock as register()).
const ADDRESS_LOCK = "flowplan:first-account";

export type PendingEmailChange = { email: string; expires: number };
const linkToken = z.string().min(1).max(200);
const base = () => appUrl().replace(/\/$/, "");
const tooMany = (locale: Locale) => translate(locale)("Zu viele Versuche. Bitte in einer Stunde erneut versuchen.", "Too many attempts. Please try again in an hour.");

// The change this account waits for (null without one).
export async function pendingEmailChange(userId: string, now = Date.now()): Promise<PendingEmailChange | null> {
  const at = authTokensTable;
  const [row] = (await orm
    .select({ email: at.email, expires: at.expires })
    .from(at)
    .where(and(eq(at.user_id, userId), eq(at.kind, "email-change"), gte(at.expires, now)))
    .limit(1));
  return row?.email ? { email: row.email, expires: Number(row.expires) } : null;
}
// What the profile shows: whether the address can be changed here, and how.
export async function emailChangeStatus(userId: string) {
  const account = await localAddress(userId);
  return {
    // An account with e-mail and password, not from SCIM.
    available: !!account && !(await scimManaged(userId)),
    // Only with e-mail: else the administration changes it.
    mail: !!mailConfig(),
    pending: account ? await pendingEmailChange(userId) : null,
  };
}

async function localAddress(userId: string) {
  const a = localAccountsTable, u = usersTable;
  const [row] = await orm
    .select({ email: a.email })
    .from(a)
    .innerJoin(u, eq(u.id, a.user_id))
    .where(and(eq(a.user_id, userId), isNull(u.demo_until)))
    .limit(1);
  return row?.email ?? null;
}
const scimManaged = async (userId: string) =>
  !!(await orm.select({ one: sql`1` }).from(scimUsersTable).where(eq(scimUsersTable.user_id, userId)).limit(1)).length;
async function changeable(userId: string, locale: Locale) {
  const t = translate(locale);
  const email = await localAddress(userId);
  if (!email) throw new HttpError(400, t("Die E-Mail-Adresse dieses Kontos kommt vom Anmeldeanbieter und lässt sich nur dort ändern.", "This account's e-mail address comes from its sign-in provider and can only be changed there."));
  if (await scimManaged(userId))
    throw new HttpError(400, t("Die E-Mail-Adresse dieses Kontos kommt aus der Benutzerverwaltung (SCIM) und lässt sich nur dort ändern.", "This account's e-mail address comes from the user directory (SCIM) and can only be changed there."));
  return email;
}
function hasAddressFields(input: Awaited<ReturnType<typeof readJsonLimited>>): input is { email?: unknown } {
  return z.util.isObject(input) || Array.isArray(input);
}
function parseAddress(input: Awaited<ReturnType<typeof readJsonLimited>>, current: string, locale: Locale) {
  const t = translate(locale);
  const parsed = emailSchema.safeParse(hasAddressFields(input) ? input.email : undefined);
  if (!parsed.success) throw new HttpError(400, t("Bitte eine gültige E-Mail-Adresse angeben.", "Please enter a valid e-mail address."));
  if (parsed.data === current.toLowerCase()) throw new HttpError(400, t("Das ist schon die Adresse dieses Kontos.", "That already is this account's address."));
  return parsed.data;
}
// Another account has the address (any way of signing in), or waits for a
// change to it.
export async function addressTaken(email: string, userId: string, now = Date.now()) {
  const a = localAccountsTable, u = usersTable, at = authTokensTable;
  const same = (column: typeof a.email | typeof u.email | typeof at.email) => sql`lower(${column}) = lower(${email})`;
  return (
    !!(await orm.select({ one: sql`1` }).from(a).where(and(same(a.email), ne(a.user_id, userId))).limit(1)).length ||
    !!(
      await orm
        .select({ one: sql`1` })
        .from(u)
        .where(and(same(u.email), ne(u.id, userId), ne(u.email, ""), notLike(u.subject, "deleted:%")))
        .limit(1)
    ).length ||
    !!(
      await orm
        .select({ one: sql`1` })
        .from(at)
        .where(and(eq(at.kind, "email-change"), same(at.email), ne(at.user_id, userId), gte(at.expires, now)))
        .limit(1)
    ).length
  );
}

// "E-Mail ändern …": the links go out; returns the pending change. The
// route has confirmed the step (password, passkey or code) before.
export async function requestEmailChange(userId: string, input: Awaited<ReturnType<typeof readJsonLimited>>, locale: Locale, address = "", now = Date.now()): Promise<PendingEmailChange> {
  const t = translate(locale);
  if (!mailConfig())
    throw new HttpError(400, t("Diese Instanz versendet keine E-Mails. Deine Adresse ändert die Administration für dich.", "This instance does not send e-mails. The administrators change your address for you."));
  if (address && !allow(`email-change-ip:${address}`, EMAIL_CHANGE_LIMITS.address.max, EMAIL_CHANGE_LIMITS.address.windowMs, now)) throw new HttpError(429, tooMany(locale));
  const current = await changeable(userId, locale);
  const email = parseAddress(input, current, locale);
  if (!allow(`email-change:${userId}`, EMAIL_CHANGE_LIMITS.account.max, EMAIL_CHANGE_LIMITS.account.windowMs, now))
    throw new HttpError(429, t("Gerade ist schon ein Link unterwegs. Bitte warte ein paar Minuten.", "A link is on its way already. Please wait a few minutes."));
  // Raw: a whole-row read of users.
  const user = (await one<User>("SELECT * FROM users WHERE id=?", userId))!;
  const pending = { email, expires: now + LINK_MS };
  const taken = await addressTaken(email, userId, now);
  const confirm = randomBytes(32).toString("base64url"),
    cancel = randomBytes(32).toString("base64url");
  // Stored also for an address that is taken, so that the profile shows the
  // same either way; its link never goes out (and could change nothing).
  await db.tx(async () => {
    // A new request replaces the one before (its links stop working).
    const at = authTokensTable;
    await orm.delete(at).where(or(and(eq(at.user_id, userId), inArray(at.kind, ["email-change", "email-cancel"])), lt(at.expires, now)));
    await orm.insert(at).values({ id: hash(confirm), user_id: userId, kind: "email-change", expires: pending.expires, email });
    await orm.insert(at).values({ id: hash(cancel), user_id: userId, kind: "email-cancel", expires: pending.expires, email });
  });
  if (taken)
    // The address's owner learns why nothing changes.
    await queueLinkMail({
      to: email,
      subject: t("Diese Adresse hat schon ein Konto", "This address already has an account"),
      title: t("Diese Adresse hat schon ein Konto", "This address already has an account"),
      lines: [
        t(
          `${user.name} wollte die E-Mail-Adresse eines K-Note-Kontos auf diese Adresse ändern. Sie gehört schon zu einem anderen Konto – deshalb ändert sich nichts.`,
          `${user.name} tried to change the e-mail address of a K-Note account to this address. It already belongs to another account – so nothing changes.`,
        ),
        t("Sollen die beiden Konten eins werden, kann die Administration sie zusammenführen. Warst du das nicht, kannst du diese E-Mail ignorieren.", "If the two accounts should become one, the administrators can merge them. If this wasn't you, you can ignore this e-mail."),
      ],
      label: t("Anmelden", "Sign in"),
      url: `${base()}/login`,
    });
  else
    await queueLinkMail({
      to: email,
      subject: t("Neue E-Mail-Adresse bestätigen", "Confirm your new e-mail address"),
      title: t("Bitte bestätige deine neue E-Mail-Adresse", "Please confirm your new e-mail address"),
      lines: [
        t(
          `Hallo ${user.name}, mit diesem Link wird ${email} die neue Adresse deines K-Note-Kontos. Du meldest dich danach mit ihr an. Der Link gilt 24 Stunden und nur einmal.`,
          `Hello ${user.name}, this link makes ${email} the new address of your K-Note account. You then sign in with it. The link is valid for 24 hours and works once.`,
        ),
        t("Hast du das nicht angefordert, kannst du diese E-Mail ignorieren – dann ändert sich nichts.", "If you did not ask for this, you can ignore this e-mail – then nothing changes."),
      ],
      label: t("Adresse bestätigen", "Confirm address"),
      url: `${base()}/email-change?token=${confirm}`,
    });
  // The notice in the old address's own language.
  const tr = translate(await userLocale(userId));
  await queueLinkMail({
    to: current,
    subject: tr("Deine E-Mail-Adresse wird geändert", "Your e-mail address is being changed"),
    title: tr("Deine E-Mail-Adresse wird geändert", "Your e-mail address is being changed"),
    lines: [
      tr(
        `Für dein K-Note-Konto wurde eine neue E-Mail-Adresse angegeben: ${email}. Sobald sie bestätigt ist, meldest du dich mit ihr an; an diese Adresse kommen dann keine E-Mails von K-Note mehr.`,
        `A new e-mail address was entered for your K-Note account: ${email}. Once it is confirmed, you sign in with it; this address then gets no more e-mails from K-Note.`,
      ),
      tr(
        "Warst du das nicht? Dann brich die Änderung mit diesem Link ab und ändere dein Passwort.",
        "Wasn't you? Then cancel the change with this link and change your password.",
      ),
    ],
    label: tr("Änderung abbrechen", "Cancel the change"),
    url: `${base()}/email-change?token=${cancel}&cancel=1`,
  });
  // Both messages now, not with the next round of the queue (#1648).
  dispatchMail().catch((cause: unknown) => console.error("E-Mail-Versand fehlgeschlagen", cause));
  securityEvent("account.email_change_requested", { actorId: userId });
  return pending;
}

// The link to the new address: the change is made. Returns the new address.
export async function confirmEmailChange(token: Parameters<typeof linkToken.safeParse>[0], locale: Locale, now = Date.now()) {
  const t = translate(locale);
  const expired = new HttpError(400, t("Der Link ist abgelaufen oder wurde schon benutzt.", "The link has expired or was used already."));
  const link = linkToken.safeParse(token);
  if (!link.success) throw expired;
  const at = authTokensTable;
  const [row] = (await orm
    .select({ user_id: at.user_id, email: at.email, expires: at.expires })
    .from(at)
    .where(and(eq(at.id, hash(link.data)), eq(at.kind, "email-change")))
    .limit(1));
  if (!row?.email || Number(row.expires) < now) throw expired;
  // Once: of two requests at the same moment, only the one that deletes it.
  if (!(await changes(orm.delete(at).where(and(eq(at.id, hash(link.data)), eq(at.kind, "email-change")))))) throw expired;
  await applyEmailChange(row.user_id, row.email, row.user_id, locale);
  return { userId: row.user_id, email: row.email };
}

// The link to the old address: the pending change is cancelled.
export async function cancelEmailChangeByLink(token: Parameters<typeof linkToken.safeParse>[0], now = Date.now()) {
  const link = linkToken.safeParse(token);
  if (!link.success) return false;
  const at = authTokensTable;
  const [row] = await orm
    .select({ user_id: at.user_id, expires: at.expires })
    .from(at)
    .where(and(eq(at.id, hash(link.data)), eq(at.kind, "email-cancel")))
    .limit(1);
  if (!row || Number(row.expires) < now) return false;
  await cancelEmailChange(row.user_id);
  return true;
}
// "Abbrechen" in the profile, or the link above.
export async function cancelEmailChange(userId: string) {
  const at = authTokensTable;
  const removed = await changes(orm.delete(at).where(and(eq(at.user_id, userId), inArray(at.kind, ["email-change", "email-cancel"]))));
  if (removed) securityEvent("account.email_change_cancelled", { actorId: userId });
  return removed > 0;
}

// Administration → Benutzer → "E-Mail ändern …": on instances without
// e-mail, where nobody could confirm a link. The administrator vouches for
// the address (as with "Als bestätigt markieren").
export async function adminChangeEmail(admin: { id: string }, userId: string, input: Awaited<ReturnType<typeof readJsonLimited>>, locale: Locale) {
  const t = translate(locale);
  if (mailConfig())
    throw new HttpError(409, t("Diese Instanz versendet E-Mails: Die Person ändert ihre Adresse selbst und bestätigt sie per Link.", "This instance sends e-mails: the person changes their address themselves and confirms it by link."));
  const current = await changeable(userId, locale);
  const email = parseAddress(input, current, locale);
  if (await addressTaken(email, userId)) throw new HttpError(409, t("Diese E-Mail-Adresse gehört schon zu einem anderen Konto.", "This e-mail address already belongs to another account."));
  await applyEmailChange(userId, email, admin.id, locale);
  securityEvent("admin.user", { actorId: admin.id, detail: `e-mail changed ${userId}` });
  return { email };
}

// The change itself, for both ways.
async function applyEmailChange(userId: string, email: string, actorId: string, locale: Locale) {
  const t = translate(locale);
  const previous = await db.tx(
    async () => {
      const old = await localAddress(userId);
      if (!old) throw new HttpError(400, t("Dieses Konto meldet sich über SSO an.", "This account signs in with SSO."));
      if (await addressTaken(email, userId))
        throw new HttpError(409, t("Diese E-Mail-Adresse gehört inzwischen zu einem anderen Konto.", "This e-mail address belongs to another account by now."));
      // Opened from the new address (or set by an administrator): confirmed.
      await orm.update(localAccountsTable).set({ email, email_verified: 1 }).where(eq(localAccountsTable.user_id, userId));
      await orm.update(usersTable).set({ email, email_verified: 1 }).where(eq(usersTable.id, userId));
      // Links sent to the old address stop working: whoever reads that
      // mailbox no longer resets the password.
      const at = authTokensTable;
      await orm.delete(at).where(and(eq(at.user_id, userId), inArray(at.kind, ["email-change", "email-cancel", "reset", "verify", "welcome"])));
      // Confirmed now: a pending deletion for an unconfirmed address ends (#436).
      await (await import("./unconfirmed-deletion")).keepConfirmed(userId);
      // E-mail inboxes of the person's workspaces that let the old address
      // in let the new one in instead.
      const oldLower = old.toLowerCase();
      const ia = inboundAddressesTable, m = membersTable;
      const inboxes = await orm
        .select({ id: ia.id, senders: ia.senders })
        .from(ia)
        .innerJoin(m, eq(m.workspace_id, ia.workspace_id))
        .where(eq(m.user_id, userId));
      for (const inbox of inboxes) {
        const senders: unknown[] = JSON.parse(inbox.senders);
        if (!senders.includes(oldLower)) continue;
        await orm
          .update(ia)
          .set({ senders: JSON.stringify([...new Set(senders.map((s) => (s === oldLower ? email : s)))]) })
          .where(eq(ia.id, inbox.id));
      }
      await auditAsync(actorId, actorId === userId ? "account.email" : "admin.changeEmail", userId, `${old} → ${email}`);
      return old;
    },
    { lock: ADDRESS_LOCK },
  );
  securityEvent("account.email_changed", { actorId: userId, detail: actorId === userId ? "" : "by an administrator" });
  // Invitations waiting for the new address, as at sign-in.
  // Raw: a whole-row read of users.
  const user = await one<User>("SELECT * FROM users WHERE id=?", userId);
  if (user) await acceptInvites(user, true);
  return previous;
}
