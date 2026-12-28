// Administration → Benutzer → "Konto erstellen" (#433): an administrator
// creates an account with e-mail and password for someone else.
//
// - Only instance administrators, only while password sign-in is on
//   (FLOWPLAN_LOCAL_LOGIN), whether or not self sign-up is open. The same
//   checks of name and address as at sign-up; an address that already
//   belongs to an account (any way of signing in, any case) is refused.
// - The account starts without a password. The person sets one with a
//   one-time link, valid for WELCOME_DAYS: by e-mail when the instance sends
//   e-mail, otherwise shown to the administrator to hand over. Opening it
//   and setting the password signs the person in.
// - The address counts as confirmed only when the link came by e-mail (it
//   then proves the mailbox) – a link handed over proves nothing about the
//   address, so the account stays unconfirmed like any account on an
//   instance without e-mail ("Nur bestätigte Adressen", invitations) –
//   unless the administrator vouches for the address (#1600): "Adresse ist
//   bestätigt" (`confirmed`) here, or "Als bestätigt markieren" later
//   (adminConfirmEmail). Both are in the activity log with the address.
// - Optionally a workspace of its own right away, with the starter content
//   new accounts get (modules/workspaces/starter-content.ts), within the person's limits.
// - Until the first sign-in the account is listed as invited; "Link erneut
//   senden" issues a fresh link (the previous one stops working).
// - In the activity log ("admin.createAccount" with the address) and the
//   security events.
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { and, eq, gte, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { id as newId, one } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { authTokensTable } from "@/modules/auth/db-schema/auth-tokens";
import { localAccountsTable } from "@/modules/platform/db-schema/local-accounts";
import { passkeysTable } from "@/modules/platform/db-schema/passkeys";
import { userIdentitiesTable } from "@/modules/platform/db-schema/user-identities";
import { usersTable } from "@/modules/platform/db-schema/users";
import { db } from "@/modules/platform/db-driver";
import { hash } from "@/modules/auth/auth";
import { appUrl } from "@/modules/platform/app-url";
import { HttpError } from "@/modules/platform/http-error";
import { requireAdmin } from "@/modules/workspaces/permissions";
import { mailConfig, queueLinkMail } from "@/modules/notifications/mail";
import { auditAsync } from "@/modules/platform/audit";
import { securityEvent } from "@/modules/auth/security-events";
import { addressTaken } from "@/modules/auth/email-change";
import { confirmAddress, hashPassword, localGroups, localLoginEnabled, passwordSchema } from "@/modules/auth/local-auth";
import { assertMayCreateWorkspace } from "@/modules/admin/user-limits";
import { withContentLocale } from "@/modules/platform/content-locale";
import { translate, type Locale } from "@/modules/i18n/i18n";
import { knownLocale } from "@/modules/platform/user-locale";
import type { Identity, User } from "@/modules/shared/types";

export const WELCOME_DAYS = 7;
const WELCOME_MS = WELCOME_DAYS * 86_400_000;
// "welcome": the link went out by e-mail (it proves the address);
// "welcome-link": shown to the administrator to hand over.
const KINDS = ["welcome", "welcome-link"] as const;
type Kind = (typeof KINDS)[number];
// Registrations and changes of an address take turns (register(),
// modules/auth/email-change.ts): never one address on two accounts.
const ADDRESS_LOCK = "flowplan:first-account";

const createSchema = z.object({
  name: z.string().trim().min(1).max(80),
  email: z.string().trim().toLowerCase().email().max(200),
  role: z.enum(["member", "admin"]).default("member"),
  // The name of a workspace of the person's own; empty or missing: none now
  // (the first sign-in gives one as for every account without any).
  workspace: z.string().trim().max(100).optional().nullable(),
  // "Adresse ist bestätigt" (#1600): the administrator vouches for the
  // address. Not sent: unconfirmed, as before.
  confirmed: z.boolean().optional(),
});

const WELCOME_KINDS: Kind[] = ["welcome", "welcome-link"];
const base = () => appUrl().replace(/\/$/, "");
const linkOf = (token: string) => `${base()}/welcome?token=${token}`;

async function issue(userId: string, kind: Kind, now = Date.now()) {
  const token = randomBytes(32).toString("base64url");
  // One link per account: a new one replaces the previous one of either kind.
  const at = authTokensTable;
  await orm.delete(at).where(or(and(eq(at.user_id, userId), inArray(at.kind, WELCOME_KINDS)), lt(at.expires, now)));
  await orm.insert(at).values({ id: hash(token), user_id: userId, kind, expires: now + WELCOME_MS });
  return token;
}

// In the language of the person who creates the account, like an invitation
// to somebody new (modules/notifications/mail.ts): the one K-Note knows them by, the
// request's only when they never opened it.
async function sendWelcome(user: Pick<User, "id" | "name" | "email">, inviter: Pick<Identity, "id" | "name">, request: Locale) {
  const locale = await knownLocale(inviter.id, request);
  const t = translate(locale);
  const url = linkOf(await issue(user.id, "welcome"));
  await withContentLocale(locale, () =>
    queueLinkMail({
      to: user.email,
      subject: t("Dein K-Note-Konto wurde erstellt", "Your K-Note account was created"),
      title: t("Willkommen bei K-Note", "Welcome to K-Note"),
      lines: [
        t(`Hallo ${user.name}, ${inviter.name} hat dir ein Konto bei K-Note erstellt.`, `Hello ${user.name}, ${inviter.name} created a K-Note account for you.`),
        t(
          `Mit diesem Link legst du dein Passwort fest und meldest dich an. Er gilt ${WELCOME_DAYS} Tage und nur einmal.`,
          `This link lets you set your password and sign in. It is valid for ${WELCOME_DAYS} days and only once.`,
        ),
        t("Hast du kein Konto erwartet, kannst du diese E-Mail ignorieren.", "If you did not expect an account, you can ignore this e-mail."),
      ],
      label: t("Passwort festlegen", "Set password"),
      url,
    }),
  );
}

// An account that has never signed in and has no password: created by an
// administrator and waiting for its link.
async function waiting(userId: string) {
  const a = localAccountsTable, u = usersTable, i = userIdentitiesTable, p = passkeysTable;
  return !!(
    await orm
      .select({ one: sql`1` })
      .from(a)
      .innerJoin(u, eq(u.id, a.user_id))
      .where(
        and(
          eq(a.user_id, userId),
          eq(a.password_hash, ""),
          isNull(u.last_login_at),
          eq(u.disabled, 0),
          sql`not exists ${orm.select({ one: sql`1` }).from(i).where(eq(i.user_id, a.user_id))}`,
          sql`not exists ${orm.select({ one: sql`1` }).from(p).where(eq(p.user_id, a.user_id))}`,
        ),
      )
      .limit(1)
  ).length;
}

export type CreatedAccount = { userId: string; email: string; mailed: boolean; url?: string; workspaceId?: string; expires: number };

export async function adminCreateAccount(admin: Identity, input: Parameters<typeof createSchema.safeParse>[0], locale: Locale, now = Date.now()): Promise<CreatedAccount> {
  const t = translate(locale);
  if (!admin.isAdmin) throw new HttpError(403, t("Nur Admins erstellen Konten.", "Only administrators create accounts."));
  if (!localLoginEnabled())
    throw new HttpError(
      409,
      t(
        "Anmeldung mit Passwort ist auf dieser Instanz ausgeschaltet (FLOWPLAN_LOCAL_LOGIN=false) – Konten kommen über SSO.",
        "Password sign-in is turned off on this instance (FLOWPLAN_LOCAL_LOGIN=false) – accounts come through SSO.",
      ),
    );
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) throw new HttpError(400, t("Bitte Name und eine gültige E-Mail-Adresse angeben.", "Please enter a name and a valid e-mail address."));
  const { name, email, role } = parsed.data;
  const workspace = parsed.data.workspace || "";
  const uid = await db.tx(
    async () => {
      if (await addressTaken(email, ""))
        throw new HttpError(409, t("Für diese E-Mail-Adresse gibt es schon ein Konto.", "There already is an account for this e-mail address."));
      const uid = newId();
      await orm.insert(usersTable).values({ id: uid, subject: `local:${uid}`, name, email });
      // No password yet, nothing to confirm before the first sign-in: the
      // link (by e-mail) confirms the address, or it stays unconfirmed.
      await orm.insert(localAccountsTable).values({
        user_id: uid,
        email,
        password_hash: "",
        is_admin: role === "admin" ? 1 : 0,
        email_verified: 0,
        verify_required: 0,
        created_at: now,
      });
      await auditAsync(admin.id, "admin.createAccount", uid, email);
      return uid;
    },
    { lock: ADDRESS_LOCK },
  );
  if (parsed.data.confirmed) await vouch(admin, uid, email);
  let workspaceId: string | undefined;
  if (workspace) {
    // The person's own limit of workspaces (admins have none).
    await assertMayCreateWorkspace({ id: uid, isAdmin: role === "admin" });
    const { createPersonalWorkspace } = await import("@/modules/workspaces/starter-content");
    workspaceId = await createPersonalWorkspace(uid, workspace);
  }
  securityEvent("admin.account_created", { actorId: admin.id, detail: `${role === "admin" ? "admin " : ""}account ${uid}` });
  if (role === "admin") securityEvent("admin.granted", { actorId: admin.id, detail: `new local account ${uid}` });
  const mailed = !!mailConfig();
  if (mailed) {
    await sendWelcome({ id: uid, name, email }, admin, locale);
    return { userId: uid, email, mailed, workspaceId, expires: now + WELCOME_MS };
  }
  return { userId: uid, email, mailed, url: linkOf(await issue(uid, "welcome-link", now)), workspaceId, expires: now + WELCOME_MS };
}

// An administrator vouches for an address: confirmed in both columns, the
// invitations waiting for it take effect.
async function vouch(admin: Identity, userId: string, email: string) {
  await confirmAddress(userId);
  await auditAsync(admin.id, "admin.confirmEmail", userId, email);
  securityEvent("admin.user", { actorId: admin.id, detail: `address confirmed ${userId}` });
}

// "Als bestätigt markieren" (#1600). Only accounts with e-mail and password:
// the address of any other account is the SSO provider's or directory's to
// confirm. An address that is confirmed already changes nothing.
export async function adminConfirmEmail(admin: Identity, userId: string, locale: Locale) {
  requireAdmin(admin);
  const t = translate(locale);
  const account = await one<{ email: string; local: number; users: number }>(
    "SELECT u.email,a.email_verified local,u.email_verified users FROM local_accounts a JOIN users u ON u.id=a.user_id WHERE a.user_id=?",
    userId,
  );
  if (!account) throw new HttpError(400, t("Dieses Konto meldet sich über SSO an.", "This account signs in with SSO."));
  if (!account.local || !account.users) await vouch(admin, userId, account.email);
}

// "Link erneut senden": a fresh link for an account still waiting for its
// first sign-in, by e-mail or to hand over. The previous link stops working.
export async function adminResendWelcome(admin: Identity, userId: string, locale: Locale, now = Date.now()) {
  const t = translate(locale);
  if (!admin.isAdmin) throw new HttpError(403, t("Nur Admins erstellen Konten.", "Only administrators create accounts."));
  if (!localLoginEnabled()) throw new HttpError(409, t("Anmeldung mit Passwort ist ausgeschaltet.", "Password sign-in is turned off."));
  // Raw: a whole-row read of users.
  const user = await one<User>("SELECT * FROM users WHERE id=?", userId);
  if (!user || !(await waiting(userId)))
    throw new HttpError(409, t("Dieses Konto hat schon ein Passwort oder war schon angemeldet – nimm den Link zum Zurücksetzen.", "This account already has a password or has signed in – use the reset link."));
  const mailed = !!mailConfig();
  if (mailed) await sendWelcome(user, admin, locale);
  securityEvent("admin.user", { actorId: admin.id, detail: `account link ${userId}` });
  return { mailed, url: mailed ? undefined : linkOf(await issue(userId, "welcome-link", now)), expires: now + WELCOME_MS };
}

// The page behind the link (app/welcome): who it is for, without using it up.
const welcomeToken = z.string().min(1).max(200);
export async function welcomeAccount(input: Parameters<typeof welcomeToken.safeParse>[0], now = Date.now()) {
  const token = welcomeToken.safeParse(input).data;
  if (!token || !localLoginEnabled()) return null;
  const t = authTokensTable, u = usersTable, a = localAccountsTable;
  const [row] = await orm
    .select({ name: u.name, email: u.email })
    .from(t)
    .innerJoin(u, eq(u.id, t.user_id))
    .innerJoin(a, eq(a.user_id, u.id))
    .where(and(eq(t.id, hash(token)), inArray(t.kind, WELCOME_KINDS), gte(t.expires, now), eq(u.disabled, 0), eq(a.password_hash, "")))
    .limit(1);
  return row ?? null;
}

// The password from the link: set once, then the route signs the person in.
const welcomeInput = z.object({ token: z.string().max(200), password: z.string() });
export async function acceptWelcome(input: Parameters<typeof welcomeInput.safeParse>[0], locale: Locale, now = Date.now()) {
  const t = translate(locale);
  if (!localLoginEnabled()) throw new HttpError(403, t("Anmeldung mit Passwort ist ausgeschaltet.", "Password sign-in is turned off."));
  const parsed = welcomeInput.safeParse(input);
  const expired = new HttpError(400, t("Der Link ist abgelaufen oder wurde schon benutzt. Bitte frag nach einem neuen.", "The link has expired or was used already. Please ask for a new one."));
  if (!parsed.success) throw expired;
  // The password first: a too short one does not use the link up.
  const password = passwordSchema(t).safeParse(parsed.data.password);
  if (!password.success) throw new HttpError(400, password.error.issues[0].message);
  const id = hash(parsed.data.token);
  const at = authTokensTable;
  const [row] = await orm
    .select({ user_id: at.user_id, kind: at.kind, expires: at.expires })
    .from(at)
    .where(and(eq(at.id, id), inArray(at.kind, WELCOME_KINDS)))
    .limit(1);
  if (!row || Number(row.expires) < now) throw expired;
  const passwordHash = await hashPassword(password.data);
  // Once: of two requests at the same moment, only the one that deletes it.
  if (!(await changes(orm.delete(at).where(and(eq(at.id, id), eq(at.kind, row.kind)))))) throw expired;
  const a = localAccountsTable, u = usersTable;
  const [account] = await orm
    .select({ disabled: u.disabled, password_hash: a.password_hash })
    .from(a)
    .innerJoin(u, eq(u.id, a.user_id))
    .where(eq(a.user_id, row.user_id))
    .limit(1);
  if (!account || account.disabled || account.password_hash) throw expired;
  await orm.update(a).set({ password_hash: passwordHash }).where(eq(a.user_id, row.user_id));
  // Only a link that came by e-mail proves the address.
  if (row.kind === "welcome") await confirmAddress(row.user_id);
  securityEvent("account.password", { actorId: row.user_id, detail: "set with the account link" });
  return { userId: row.user_id, groups: await localGroups(row.user_id) };
}
