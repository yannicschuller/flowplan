// Sign-in without an identity provider: accounts with e-mail and password,
// and passkeys (WebAuthn) for those accounts. OpenID Connect stays
// available next to it; FLOWPLAN_LOCAL_LOGIN=false leaves only OIDC.
//
// - The first account of an instance becomes its administrator.
// - Further accounts: when the administrators allow sign-ups, or for an
//   address with a pending invitation (the invitation is accepted once the
//   address is confirmed by e-mail).
// - Passwords are hashed with scrypt; failed attempts are limited per
//   address, per pair of e-mail and address, and (higher, with a growing
//   delay) per e-mail.
import { promisify } from "node:util";
import { randomBytes, scrypt as scryptCb, scryptSync, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { all, id, inTransaction, lockFor, one, run } from "./db";
import { db } from "./db-driver";
import { HttpError, acceptInvites, currentUser, acceptPendingInvites, adminGroup, appUrl, hash, inviteTokenShape, rememberPolicy } from "./auth";
import { acceptInviteLink, inviteLinkOpensSignup, inviteLinkPreview } from "./invite-links";
import { instanceSettings } from "./instance-settings";
import { loopbackHost, plainHttpInstance } from "./instance-https";
import { dispatchMail, mailConfig, queueLinkMail } from "./mail";
import type { User } from "./types";
import { ENCRYPTED_TITLE } from "./e2ee";
import { allow } from "./action-limits";
import { lockedOut } from "./dormant-accounts";
import { addressKey } from "./client-address";
import { recordOpsEvent } from "./ops-events";
import { blockedAddress, securityEvent, subjectHash } from "./security-events";
import { translate, type Locale } from "./i18n";
import { ldapConfigured } from "./ldap";
import { proxyAuthConfig } from "./proxy-auth-config";
import { mapAsync, someAsync } from "./each-async";
import { demoSignInAllowed } from "./e2e-build";
import { displayNameSchema, parseDisplayName } from "./member-name";

const scrypt = promisify(scryptCb) as (password: string, salt: Buffer, length: number, options: object) => Promise<Buffer>;
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export const MIN_PASSWORD = 10;

export function localLoginEnabled() {
  return process.env.FLOWPLAN_LOCAL_LOGIN !== "false";
}

// ---- Passwords ----

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const key = await scrypt(password.normalize("NFKC"), salt, 64, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64url")}$${key.toString("base64url")}`;
}
// The same hash, computed synchronously: for passwords set inside a database
// transaction (share links).
export function hashPasswordSync(password: string) {
  const salt = randomBytes(16);
  const key = scryptSync(password.normalize("NFKC"), salt, 64, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64url")}$${key.toString("base64url")}`;
}
// A stored hash to compare against when there is none, so a wrong guess
// takes as long as a real check.
export const DUMMY_HASH = "scrypt$32768$8$1$AAAAAAAAAAAAAAAAAAAAAA$AAAA";
export async function verifyPassword(password: string, stored: string) {
  const [kind, n, r, p, salt, key] = stored.split("$");
  if (kind !== "scrypt" || !salt || !key) return false;
  const expected = Buffer.from(key, "base64url");
  const actual = await scrypt(password.normalize("NFKC"), Buffer.from(salt, "base64url"), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
    maxmem: SCRYPT.maxmem,
  });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
export const passwordSchema = (t: Tr) =>
  z
    .string()
    .min(MIN_PASSWORD, t(`Das Passwort braucht mindestens ${MIN_PASSWORD} Zeichen.`, `The password needs at least ${MIN_PASSWORD} characters.`))
    .max(200, t("Das Passwort ist zu lang.", "The password is too long."));
export type Tr = (de: string, en: string) => string;
const tr = (locale: Locale): Tr => translate(locale);

// ---- Accounts ----

type Account = { user_id: string; email: string; password_hash: string; is_admin: number; email_verified: number; verify_required: number };
const accountOf = async (userId: string) => await one<Account>("SELECT * FROM local_accounts WHERE user_id=?", userId);
// The address ignoring case (SQLite: COLLATE NOCASE as the column's
// unique key; Postgres: lower() on both sides, a unique index on lower(email)).
const accountByEmail = (email: string) =>
  db.one<Account & { disabled: number; disabled_reason: string | null }>(
    `SELECT a.*,u.disabled,u.disabled_reason FROM local_accounts a JOIN users u ON u.id=a.user_id WHERE ${db.dialect.ieq("a.email")}`,
    email.trim(),
  );

// No real account yet: the next one sets the instance up.
export async function firstAccount() {
  return !(await db.one("SELECT 1 FROM users WHERE demo_until IS NULL AND subject<>'local-development' LIMIT 1"));
}
async function invited(email: string) {
  return !!(await db.one("SELECT 1 FROM invites WHERE lower(email)=lower(?)", email));
}
// FLOWPLAN_SETUP_TOKEN: on an instance reachable from the internet the
// first account is created only with /register?setup=<token>, so no stranger
// can sign up first and administer it. Unset, the first sign-up sets the
// instance up as before. Administrators who come through SSO or LDAP (their
// admin group) are not affected; later sign-ups follow the instance settings.
// A value shorter than SETUP_TOKEN_MIN_LENGTH or one that looks like the
// placeholder of an example file ("change-me…") protects nothing: it counts
// as unset, with the warning at start and on the setup screen.
export const SETUP_TOKEN_MIN_LENGTH = 16;
const PLACEHOLDER_TOKEN = /change-?me|placeholder|example/i;
const configuredSetupToken = () => process.env.FLOWPLAN_SETUP_TOKEN?.trim() || "";
// A placeholder from an example file protects nothing (it is public), so it
// counts as unset; a short token still protects the setup – treating it as
// unset would leave the instance open – but the start log warns about it.
export function placeholderSetupToken(value: string) {
  return !!value && PLACEHOLDER_TOKEN.test(value);
}
export function shortSetupToken(value: string) {
  return !!value && !placeholderSetupToken(value) && value.length < SETUP_TOKEN_MIN_LENGTH;
}
export function setupToken() {
  const token = configuredSetupToken();
  return placeholderSetupToken(token) ? "" : token;
}
// No setup token while the instance's address (APP_URL) is not this machine:
// until the first account exists, whoever reaches the address first can
// create the administrator or restore a backup of their own. A warning at
// start (instrumentation.ts) and a note on the setup screen recommend
// FLOWPLAN_SETUP_TOKEN.
export function unprotectedSetup() {
  if (setupToken() || !localLoginEnabled()) return false;
  try {
    return !loopbackHost(new URL(appUrl()).hostname);
  } catch {
    return false;
  }
}
// The setup link as the server log shows it: never with the token itself –
// logs end up in log collectors and support requests (#194).
export const SETUP_TOKEN_PLACEHOLDER = "<your FLOWPLAN_SETUP_TOKEN>";
const setupLink = () => `${appUrl().replace(/\/$/, "")}/register?setup=${SETUP_TOKEN_PLACEHOLDER}`;
export async function setupWarning() {
  if (shortSetupToken(configuredSetupToken()) && localLoginEnabled() && (await firstAccount()))
    return `Flowplan: FLOWPLAN_SETUP_TOKEN is shorter than ${SETUP_TOKEN_MIN_LENGTH} characters and easy to guess. Replace it with a long random value (openssl rand -hex 24) before you create the first account via ${setupLink()} (https://docs.flowplan.org/en/configuration).`;
  if (!unprotectedSetup() || !(await firstAccount())) return "";
  if (placeholderSetupToken(configuredSetupToken()))
    return `Flowplan: FLOWPLAN_SETUP_TOKEN is ignored – it is a placeholder from an example file (generate one with: openssl rand -hex 24). Until the first account exists, anyone who reaches ${appUrl()} can create the administrator or restore a backup. Set a real FLOWPLAN_SETUP_TOKEN and create the first account via ${setupLink()} (https://docs.flowplan.org/en/configuration).`;
  return `Flowplan: no FLOWPLAN_SETUP_TOKEN is set and ${appUrl()} is not a local address. Until the first account exists, anyone who reaches this address can create the administrator or restore a backup. Set FLOWPLAN_SETUP_TOKEN and create the first account via ${setupLink()} (https://docs.flowplan.org/en/configuration).`;
}
// The note at start while the instance is not set up yet and
// FLOWPLAN_SETUP_TOKEN is set: where the first account (the administrator)
// is created. "" once an account exists, without the token (setupWarning
// covers that) or without password sign-in (the admin group of SSO/LDAP).
export async function setupHint() {
  if (!setupToken() || !localLoginEnabled() || !(await firstAccount())) return "";
  return `Flowplan is not set up yet. Create the first account (the administrator) at ${setupLink()} – put the value of FLOWPLAN_SETUP_TOKEN in place of the placeholder (it is not written to the log).`;
}
export function setupAllowed(given: unknown) {
  const token = setupToken();
  if (!token) return true;
  if (typeof given !== "string" || !given) return false;
  // A "+" in the token (Render's generated values, base64) arrives as a
  // space when the link's query is read as a form: both count the same.
  const plus = (value: string) => value.replace(/ /g, "+");
  const a = Buffer.from(hash(plus(given))),
    b = Buffer.from(hash(plus(token)));
  return timingSafeEqual(a, b);
}
// The address an invitation link (?invite=…) creates an account for, as
// register() accepts it while sign-ups are closed. Null for an unknown or
// used link, without password sign-in (SSO only) and before the instance is
// set up (the setup link decides there).
export async function invitedEmail(token?: string) {
  if (!token || !inviteTokenShape.test(token) || !localLoginEnabled() || await firstAccount()) return null;
  return (await db.one<{ email: string }>("SELECT email FROM invites WHERE token=?", token))?.email ?? null;
}
// What the sign-in page says to whoever opens an invitation link: who
// invites, and the shared page (a guest) or the workspace. The same as the
// invitation's e-mail and what the link opens anyway – nothing about whether
// the address has an account. Null for an unknown or used link.
export async function invitationPreview(token?: string) {
  if (!token || !inviteTokenShape.test(token) || await firstAccount()) return null;
  const inv = await db.one<{ email: string; workspace_id: string; guest: number; workspace: string; inviter: string | null }>(
    "SELECT i.email,i.workspace_id,i.guest,w.name workspace,u.name inviter FROM invites i JOIN workspaces w ON w.id=i.workspace_id LEFT JOIN users u ON u.id=i.created_by WHERE i.token=?",
    token,
  );
  if (!inv) return null;
  const page = inv.guest
    ? await db.one<{ id: string; title: string }>(
        "SELECT p.id,p.title FROM invite_grants g JOIN pages p ON p.id=g.resource_id WHERE lower(g.email)=lower(?) AND g.workspace_id=? AND p.deleted_at IS NULL ORDER BY p.title,p.id LIMIT 1",
        inv.email,
        inv.workspace_id,
      )
    : undefined;
  return {
    inviter: inv.inviter || "",
    workspace: inv.workspace,
    page: page ? { id: page.id, title: page.title === ENCRYPTED_TITLE ? "" : page.title } : null,
  };
}
// The page shared with a new account that just confirmed its address
// (acceptPendingInvites): where the confirmation link leads.
export async function sharedPageOf(userId: string) {
  return (
    await db.one<{ id: string }>(
      "SELECT p.id FROM workspace_guests wg JOIN users u ON u.id=wg.user_id AND u.onboarded_at IS NULL JOIN grants g ON g.user_id=wg.user_id AND g.workspace_id=wg.workspace_id AND g.resource_kind='page' JOIN pages p ON p.id=g.resource_id WHERE wg.user_id=? AND p.deleted_at IS NULL ORDER BY p.title,p.id LIMIT 1",
      userId,
    )
  )?.id;
}
// An invitation link for several people (?join=…, lib/invite-links.ts)
// opens sign-up for any address while it is valid – not before the
// instance is set up and not without password sign-in.
async function joinOpensSignup(join?: string) {
  return !!join && localLoginEnabled() && !(await firstAccount()) && (await inviteLinkOpensSignup(join));
}
export async function signupOpen(setup?: string, invite?: string, join?: string) {
  return (
    localLoginEnabled() &&
    ((await firstAccount() && setupAllowed(setup)) || (await instanceSettings()).allowSignup || (await invitedEmail(invite)) !== null || (await joinOpensSignup(join)))
  );
}
// The groups a local account signs in with (administrators).
export async function localGroups(userId: string) {
  return (await accountOf(userId))?.is_admin ? [adminGroup()] : [];
}
export async function isLocalAccount(userId: string) {
  return !!(await accountOf(userId));
}

const registerSchema = z.object({
  name: displayNameSchema,
  email: z.string().trim().toLowerCase().email().max(200),
  password: z.string(),
  // The invitation link the person came with (?invite=…).
  invite: z.string().max(80).optional(),
  // An invitation link for several people (?join=…, lib/invite-links.ts).
  join: z.string().max(80).optional(),
  // The setup link of the first account (?setup=…, FLOWPLAN_SETUP_TOKEN).
  setup: z.string().max(200).optional(),
});
export async function register(input: unknown, locale: Locale, address = "") {
  const t = tr(locale);
  if (address && !allow(`register-ip:${address}`, 10, 3_600_000))
    throw new HttpError(429, t("Zu viele Versuche. Bitte in einer Stunde erneut versuchen.", "Too many attempts. Please try again in an hour."));
  if (!localLoginEnabled()) throw new HttpError(403, t("Anmeldung mit Passwort ist ausgeschaltet.", "Password sign-in is turned off."));
  const parsed = registerSchema.safeParse(input);
  if (!parsed.success) throw new HttpError(400, t("Bitte Name und eine gültige E-Mail-Adresse angeben.", "Please enter a name and a valid e-mail address."));
  const { name, email } = parsed.data;
  const password = passwordSchema(t).safeParse(parsed.data.password);
  if (!password.success) throw new HttpError(400, password.error.issues[0].message);
  const first = await firstAccount();
  if (first && !setupAllowed(parsed.data.setup)) {
    securityEvent("login.refused", { address, detail: "first account without setup token" });
    throw new HttpError(403, t("Diese Instanz wird mit einem Einrichtungslink eingerichtet. Frag die Person, die sie betreibt.", "This instance is set up with a setup link. Ask the person who runs it."));
  }
  // An invitation link opens sign-up only for the address it was made for –
  // one link is not a pass for any number of accounts with any address.
  // Without e-mail, an address alone (no link) is no proof of owning it.
  const linked = !!parsed.data.invite && (await invitedEmail(parsed.data.invite))?.toLowerCase() === email.toLowerCase();
  const byAddress = await invited(email) && !!mailConfig();
  // A valid link for several people is a pass for its own joins only: it
  // opens sign-up, the account joins below (and the link counts it).
  const joining = !first && (await joinOpensSignup(parsed.data.join));
  if (!first && !(await instanceSettings()).allowSignup && !byAddress && !linked && !joining)
    throw new HttpError(403, t("Neue Konten erstellen hier nur Admins – oder du wirst eingeladen.", "Only administrators create new accounts here – or you get invited."));
  const passwordHash = await hashPassword(password.data);
  if (await accountByEmail(email) || await db.one("SELECT 1 FROM users WHERE lower(email)=lower(?) AND subject LIKE 'local:%'", email)) {
    // With e-mail set up, the answer does not tell whether the address has an
    // account: its owner gets a note instead of a confirmation link.
    if (mailConfig()) await noteExistingAccount(email, locale);
    throw new AccountExists(t("Für diese E-Mail-Adresse gibt es schon ein Konto.", "There already is an account for this e-mail address."), email, !!mailConfig());
  }
  const uid = id();
  // With e-mail set up, the address is confirmed before the first sign-in;
  // the account that sets the instance up starts right away.
  const confirm = !first && !!mailConfig();
  // Checked again in one transaction with the insert: hashing the password
  // takes a while, and two sign-ups at the same moment must not both become
  // the instance's administrator. SQLite's BEGIN IMMEDIATE already lets one
  // writer in at a time; Postgres (READ COMMITTED) needs the lock for that.
  await db.tx(
    async () => {
      if (first && !(await firstAccount())) {
        securityEvent("login.refused", { address, detail: "first account already created" });
        throw new HttpError(409, t("Diese Instanz wurde gerade eingerichtet. Bitte melde dich an oder lass dich einladen.", "This instance was just set up. Please sign in or ask for an invitation."));
      }
      // Two sign-ups with one address at the same moment (PostgreSQL, or
      // two instances): the lock serialises them, the second sees the first.
      if (await accountByEmail(email))
        throw new AccountExists(t("Für diese E-Mail-Adresse gibt es schon ein Konto.", "There already is an account for this e-mail address."), email, !!mailConfig());
      // The account set up with the setup link vouches for its own address
      // (the operator's); any other address is proven only by its link
      // (or an administrator), even where nothing is sent to confirm it:
      // SCIM, LDAP and invitations go by users.email_verified.
      await db.run("INSERT INTO users(id,subject,name,email,email_verified) VALUES(?,?,?,?,?)", uid, `local:${uid}`, name, email, first ? 1 : 0);
      await db.run(
        "INSERT INTO local_accounts(user_id,email,password_hash,is_admin,email_verified,verify_required,created_at) VALUES(?,?,?,?,?,?,?)",
      uid,
      email,
      passwordHash,
      first ? 1 : 0,
      confirm ? 0 : 1,
        confirm ? 1 : 0,
        Date.now(),
      );
    },
    { lock: "flowplan:first-account" },
  );
  const user = (await db.one<User>("SELECT * FROM users WHERE id=?", uid))!;
  // Joined through the link right away: the link is the proof, as with an
  // invitation's own link (app/page.tsx). With e-mail set up the person
  // still confirms the address before the first sign-in.
  if (parsed.data.join && joining) await acceptInviteLink(user, parsed.data.join, address);
  if (confirm) await sendVerification(user, locale);
  return { user, groups: first ? [adminGroup()] : [], pending: confirm };
}
// The address already has an account. With e-mail set up, the sign-up page
// answers as for a new account (its owner got a note), so it does not reveal
// which addresses have accounts.
export class AccountExists extends HttpError {
  constructor(message: string, public email: string, public noted: boolean) {
    super(409, message);
  }
}
// At most one note per address and quarter of an hour.
const noted = new Map<string, number>();
async function noteExistingAccount(email: string, locale: Locale) {
  const now = Date.now();
  for (const [key, at] of noted) if (at < now - WINDOW) noted.delete(key);
  if (noted.has(email)) return;
  noted.set(email, now);
  const t = tr(locale);
  await queueLinkMail({
    to: email,
    subject: t("Du hast schon ein Konto", "You already have an account"),
    title: t("Du hast schon ein Konto", "You already have an account"),
    lines: [
      t("Jemand wollte mit dieser E-Mail-Adresse ein neues Flowplan-Konto erstellen. Es gibt schon eines – melde dich einfach an.", "Someone tried to create a new Flowplan account with this e-mail address. There already is one – just sign in."),
      t("Passwort vergessen? Auf der Anmeldeseite kannst du es zurücksetzen. Warst du das nicht, kannst du diese E-Mail ignorieren.", "Forgot your password? You can reset it on the sign-in page. If this wasn't you, you can ignore this e-mail."),
    ],
    label: t("Anmelden", "Sign in"),
    url: `${appUrl().replace(/\/$/, "")}/login`,
  });
  // Sent like the confirmation, so nobody can tell the two apart by the time.
  void dispatchMail();
}

// ---- Failed attempts ----

const WINDOW = 15 * 60_000;
// Limits per 15 minutes. A sign-in name ("email:…", "ldap:…") counts per
// pair of name and client address, so that someone elsewhere who knows the
// name cannot lock its owner out with wrong passwords; a much higher ceiling
// per name, with a growing delay before each check (slowDown), still slows
// credential stuffing from many addresses. With an unknown address
// (lib/client-address.ts) the name alone counts with the pair limit, as
// before. Codes and confirmations ("totp:<user id>") follow a password the
// person already knew, so they stay strict per account.
export const LIMITS = { address: 30, nameAddress: 8, name: 100, other: 8, slowFrom: 10, slowStepMs: 250, slowMaxMs: 5000 } as const;
// The limit key of what was typed as the account. Only the address or name of
// an existing account is kept as it is: anything else may be a password typed
// into the wrong field, so it is only a keyed hash ("email:#…"), in the
// counters as in the security log (maskSubject shows "***").
export async function loginKey(kind: "email" | "ldap", typed: string) {
  const name = typed.trim().toLowerCase();
  const known =
    !!name &&
    ((await one("SELECT 1 FROM users WHERE lower(email)=? LIMIT 1", name)) ||
      (await one("SELECT 1 FROM local_accounts WHERE lower(email)=? LIMIT 1", name)) ||
      (await one("SELECT 1 FROM ldap_accounts WHERE lower(username)=? LIMIT 1", name)));
  return `${kind}:${known || !name ? name : `#${await subjectHash(name)}`}`;
}
const nameKey = (key: string) => key.startsWith("email:") || key.startsWith("ldap:");
const pairKey = (key: string, address: string) => `${key}|ip:${address}`;
// The rows an attempt counts under, each with its limit.
function counters(keys: string[]): { key: string; limit: number }[] {
  const address = keys.find((k) => k.startsWith("ip:"))?.slice(3) ?? "";
  return keys.flatMap((key): { key: string; limit: number }[] => {
    if (key.startsWith("ip:")) return [{ key, limit: LIMITS.address }];
    if (!nameKey(key)) return [{ key, limit: LIMITS.other }];
    if (!address) return [{ key, limit: LIMITS.nameAddress }];
    return [
      { key, limit: LIMITS.name },
      { key: pairKey(key, address), limit: LIMITS.nameAddress },
    ];
  });
}
const failuresOf = async (key: string, since: number) => Number((await one<{ n: number }>("SELECT COUNT(*) n FROM login_failures WHERE key=? AND at>=?", key, since))?.n || 0);
// An address or network the administrators blocked (Administration →
// Sicherheit) does not get to try at all.
async function blockedAttempt(keys: string[]) {
  const attempt = failureOf(keys);
  if (!attempt.address || !(await blockedAddress(attempt.address))) return false;
  securityEvent("login.refused", { ...attempt, detail: `blocked ${attempt.detail}` });
  return true;
}
// Whether one of the keys had too many failures in the last 15 minutes.
// Only a look: a check of a secret goes through beginAttempt, which also
// holds its place against parallel attempts.
export async function limited(keys: string[]) {
  if (await blockedAttempt(keys)) return true;
  const since = Date.now() - WINDOW;
  await pruneLoginFailures(since);
  const over = await someAsync(counters(keys), async ({ key, limit }) => (await failuresOf(key, since)) >= limit);
  if (over) securityEvent("login.refused", { ...failureOf(keys), detail: `limit ${failureOf(keys).detail}` });
  return over;
}
export async function failed(keys: string[]) {
  recordOpsEvent("login_failure");
  securityEvent("login.failure", failureOf(keys));
  const now = Date.now();
  for (const { key } of counters(keys)) await run("INSERT INTO login_failures(key,at) VALUES(?,?)", key, now);
}

// ---- Attempts: reserved before the secret is checked ----
//
// Checking the count, then the secret, then writing the failure leaves a
// gap: on PostgreSQL parallel requests all read the same count before any
// of them writes, and each gets its guess (300 wrong codes at once, none
// refused). So an attempt first writes its row – under "<key>#<nonce>", so
// it can be told apart – and then counts, its own row and every attempt
// still running included; over the limit, it takes the row back and is
// refused. Of the parallel attempts, the one written last sees all the
// others, so no more than the limit get through. A wrong secret turns the
// row into an ordinary failure under <key>; anything else (right secret,
// another error) takes it away again. Rows are written on their own, never
// inside a transaction, so they count for everybody at once; a process that
// dies in between leaves a row that counts as a failure until it is pruned.
// SQLite behaves as before: the same limits, the same rows afterwards.
export type AttemptCounter = { key: string; limit: number; windowMs: number };
export type Attempt = {
  // The secret was wrong: the attempt counts as a failure.
  failed(): Promise<void>;
  // Done (in a finally): without failed(), the attempt leaves no trace.
  end(): Promise<void>;
};
const RESERVED = "#";
// Failures and running attempts under a key since `since`.
async function attemptsSince(key: string, since: number) {
  const prefix = `${key}${RESERVED}`;
  return Number(
    (await one<{ n: number }>("SELECT COUNT(*) n FROM login_failures WHERE (key=? OR substr(key,1,?)=?) AND at>=?", key, [...prefix].length, prefix, since))?.n || 0,
  );
}
// Reserves one attempt under every counter's key; null when one of them
// already had `limit` failures (or running attempts) within its window.
export async function reserveAttempt(list: AttemptCounter[], now = Date.now()): Promise<Attempt | null> {
  if (inTransaction()) throw new Error("reserveAttempt runs outside transactions: its rows must count for parallel requests at once.");
  const nonce = id();
  const reserved = new Map([...new Set(list.map((c) => c.key))].map((key) => [key, `${key}${RESERVED}${nonce}`]));
  for (const row of reserved.values()) await run("INSERT INTO login_failures(key,at) VALUES(?,?)", row, now);
  let open = true;
  const end = async () => {
    if (!open) return;
    open = false;
    await run(`DELETE FROM login_failures WHERE key IN (${[...reserved.values()].map(() => "?").join(",")})`, ...reserved.values());
  };
  for (const { key, limit, windowMs } of list)
    if ((await attemptsSince(key, now - windowMs)) > limit) {
      await end();
      return null;
    }
  return {
    async failed() {
      if (!open) return;
      open = false;
      for (const [key, row] of reserved) await run("UPDATE login_failures SET key=? WHERE key=?", key, row);
    },
    end,
  };
}
// One attempt at a sign-in secret (password, code, passkey) under the
// limits of `keys`; null when refused (blocked address, too many failures).
export async function beginAttempt(keys: string[]): Promise<Attempt | null> {
  if (await blockedAttempt(keys)) return null;
  const now = Date.now();
  await pruneLoginFailures(now - WINDOW, now);
  const reserved = await reserveAttempt(counters(keys).map((c) => ({ ...c, windowMs: WINDOW })), now);
  if (!reserved) {
    const attempt = failureOf(keys);
    securityEvent("login.refused", { ...attempt, detail: `limit ${attempt.detail}` });
    return null;
  }
  return {
    async failed() {
      recordOpsEvent("login_failure");
      securityEvent("login.failure", failureOf(keys));
      await reserved.failed();
    },
    end: reserved.end,
  };
}
// Checks a secret as one attempt under the limits of `keys`: 429 with
// `tooMany` when refused, 401 with `wrong` (a failure) when `check` says no.
export async function checkAttempt(keys: string[], check: () => Promise<boolean>, tooMany: string, wrong: string) {
  const attempt = await beginAttempt(keys);
  if (!attempt) throw new HttpError(429, tooMany);
  try {
    if (await check()) return;
    await attempt.failed();
    throw new HttpError(401, wrong);
  } finally {
    await attempt.end();
  }
}
// A successful sign-in clears the failures of the name, from every address.
// The pairs are found by their prefix ("<key>|"), compared as text: a range
// `key>='<key>|' AND key<'<key>}'` holds only in a byte-wise collation, not
// in Postgres' linguistic ones (en_US.utf8, ICU ignore "|" and "}" at first).
export async function clearFailures(key: string) {
  const prefix = `${key}|`;
  await run("DELETE FROM login_failures WHERE key=? OR substr(key,1,?)=?", key, [...prefix].length, prefix);
}
// The wait before checking a password for a name that collected many
// failures in the last 15 minutes (from any address): 250 ms more for each
// one beyond 10, at most five seconds. Everyone waits, also with the right
// password, so the delay does not tell a hit from a miss.
export async function failureDelay(keys: string[], now = Date.now()) {
  const n = Math.max(0, ...await mapAsync(keys.filter(nameKey), async (key) => await failuresOf(key, now - WINDOW)));
  return n <= LIMITS.slowFrom ? 0 : Math.min(LIMITS.slowMaxMs, (n - LIMITS.slowFrom) * LIMITS.slowStepMs);
}
export async function slowDown(keys: string[]) {
  const ms = await failureDelay(keys);
  if (ms) await new Promise((resolve) => setTimeout(resolve, ms));
}
// The address and the account of an attempt, from its limit keys
// ("ip:…", "email:…", "ldap:…", "totp:<user id>").
function failureOf(keys: string[]) {
  const address = keys.find((k) => k.startsWith("ip:"))?.slice(3) ?? "";
  const other = keys.find((k) => !k.startsWith("ip:")) || "";
  const [type, ...rest] = other.split(":");
  const value = rest.join(":");
  if (type === "totp") return { address, actorId: value, detail: "second factor" };
  return { address, ...(value ? { subject: value } : {}), detail: type === "email" ? "password" : type || "passkey" };
}
// Failures within `windowMs` under `key` (for limits with their own windows).
export async function failuresSince(key: string, windowMs: number, now = Date.now()) {
  return Number((await one<{ n: number }>("SELECT COUNT(*) n FROM login_failures WHERE key=? AND at>=?", key, now - windowMs))?.n || 0);
}

export async function passwordLogin(input: unknown, address: string, locale: Locale) {
  const t = tr(locale);
  if (!localLoginEnabled()) throw new HttpError(403, t("Anmeldung mit Passwort ist ausgeschaltet.", "Password sign-in is turned off."));
  const { email, password } = z
    .object({ email: z.string().trim().max(200), password: z.string().max(200) })
    .parse(input);
  const key = await loginKey("email", email);
  const keys = [...addressKey("ip", address), key];
  const attempt = await beginAttempt(keys);
  if (!attempt) throw new HttpError(429, t("Zu viele Versuche. Bitte in 15 Minuten erneut versuchen.", "Too many attempts. Please try again in 15 minutes."));
  let account: Awaited<ReturnType<typeof accountByEmail>>;
  try {
    await slowDown(keys);
    account = await accountByEmail(email);
    // The same work and the same answer whether the account exists or not.
    const ok = await verifyPassword(password, account?.password_hash || DUMMY_HASH);
    if (!account || !ok) {
      await attempt.failed();
      throw new HttpError(401, t("E-Mail-Adresse oder Passwort stimmt nicht.", "E-mail address or password is wrong."));
    }
  } finally {
    await attempt.end();
  }
  // A dormant account goes on: the sign-in then sends its reactivation link
  // instead of a session (lib/dormant-accounts.ts). A locked one stops here.
  if (lockedOut(account)) throw new HttpError(403, t("Dieses Konto ist deaktiviert.", "This account is disabled."));
  if (awaitsConfirmation(account)) {
    const user = await db.one<User>("SELECT * FROM users WHERE id=?", account.user_id);
    if (user && !(await recentlySent(account.user_id))) await sendVerification(user, locale);
    throw new HttpError(
      403,
      t(
        "Bitte bestätige zuerst deine E-Mail-Adresse – der Link ist in deinem Postfach (auch im Spam-Ordner nachsehen).",
        "Please confirm your e-mail address first – the link is in your inbox (also check the spam folder).",
      ),
    );
  }
  await clearFailures(key);
  return { userId: account.user_id, groups: account.is_admin ? [adminGroup()] : [] };
}

export async function changePassword(userId: string, input: unknown, locale: Locale) {
  const t = tr(locale);
  const account = await accountOf(userId);
  if (!account) throw new HttpError(400, t("Dieses Konto meldet sich über SSO an.", "This account signs in with SSO."));
  const { current, next } = z.object({ current: z.string().max(200), next: z.string() }).parse(input);
  // With the limits of the account's other confirmations: a session left
  // open somewhere must not try passwords without end.
  const attempt = await beginAttempt([`totp:${userId}`]);
  if (!attempt) throw new HttpError(429, t("Zu viele Versuche. Bitte in 15 Minuten erneut versuchen.", "Too many attempts. Please try again in 15 minutes."));
  try {
    if (!(await verifyPassword(current, account.password_hash))) {
      await attempt.failed();
      throw new HttpError(401, t("Das bisherige Passwort stimmt nicht.", "The current password is wrong."));
    }
  } finally {
    await attempt.end();
  }
  const password = passwordSchema(t).safeParse(next);
  if (!password.success) throw new HttpError(400, password.error.issues[0].message);
  await run("UPDATE local_accounts SET password_hash=? WHERE user_id=?", await hashPassword(password.data), userId);
  securityEvent("account.password", { actorId: userId });
}

// A new password without the old one: for an account whose password was
// removed (SSO only, #101), after the route confirmed the step (lib/step-up.ts).
export async function setNewPassword(userId: string, next: unknown, locale: Locale) {
  const t = tr(locale);
  const account = await accountOf(userId);
  if (!account) throw new HttpError(400, t("Dieses Konto meldet sich über SSO an.", "This account signs in with SSO."));
  if (account.password_hash) throw new HttpError(409, t("Dieses Konto hat schon ein Passwort.", "This account already has a password."));
  const password = passwordSchema(t).safeParse(next);
  if (!password.success) throw new HttpError(400, password.error.issues[0].message);
  await run("UPDATE local_accounts SET password_hash=? WHERE user_id=?", await hashPassword(password.data), userId);
  securityEvent("account.password", { actorId: userId });
}

// Name of a local account (SSO accounts take it from the provider).
export async function updateLocalProfile(userId: string, input: unknown, locale: Locale) {
  const t = tr(locale);
  if (!(await accountOf(userId))) throw new HttpError(400, t("Dein Name kommt von deinem Anmeldeanbieter.", "Your name comes from your sign-in provider."));
  // The same rules as when an administrator or owner changes it (#975).
  const name = parseDisplayName(input && typeof input === "object" ? (input as { name?: unknown }).name : undefined, locale);
  await run("UPDATE users SET name=? WHERE id=?", name, userId);
}

// ---- Links by e-mail: confirm the address, reset the password ----

// Tokens are kept as their hash only; a new one of a kind replaces the
// account's previous one. "passkey-app": the link that adds a passkey in the
// app's sign-in sheet (lib/app-passkey.ts), five minutes.
const TOKEN_HOURS = { verify: 72, reset: 2, "passkey-app": 1 / 12 } as const;
type TokenKind = keyof typeof TOKEN_HOURS;
async function issueToken(userId: string, kind: TokenKind) {
  const token = randomBytes(32).toString("base64url");
  await run("DELETE FROM auth_tokens WHERE (user_id=? AND kind=?) OR expires<?", userId, kind, Date.now());
  await run("INSERT INTO auth_tokens(id,user_id,kind,expires) VALUES(?,?,?,?)", hash(token), userId, kind, Date.now() + TOKEN_HOURS[kind] * 3600_000);
  return token;
}
// Whether a reset link still works, for the page behind it (app/reset). Only
// reads: the link is used up when the password is set.
export async function resetLinkWorks(token: unknown, now = Date.now()) {
  if (typeof token !== "string" || !token || token.length > 200) return false;
  return !!(await one("SELECT 1 ok FROM auth_tokens WHERE id=? AND kind='reset' AND expires>=?", hash(token), now));
}
async function takeToken(token: string, kind: TokenKind) {
  const row = await one<{ user_id: string; expires: number }>("SELECT user_id,expires FROM auth_tokens WHERE id=? AND kind=?", hash(token), kind);
  if (!row || row.expires < Date.now()) return null;
  // Once: of two requests at the same moment, only the one that deletes it.
  if (!(await run("DELETE FROM auth_tokens WHERE id=? AND kind=?", hash(token), kind)).changes) return null;
  return row.user_id;
}
async function sendVerification(user: User, locale: Locale) {
  if (!mailConfig()) return false;
  const t = tr(locale);
  const url = `${appUrl().replace(/\/$/, "")}/api/auth/verify?token=${await issueToken(user.id, "verify")}`;
  const queued = await queueLinkMail({
    to: user.email,
    subject: t("E-Mail-Adresse bestätigen", "Confirm your e-mail address"),
    title: t("Bitte bestätige deine E-Mail-Adresse", "Please confirm your e-mail address"),
    lines: [
      t(`Hallo ${user.name}, mit diesem Link bestätigst du deine Adresse für Flowplan.`, `Hello ${user.name}, this link confirms your address for Flowplan.`),
      t("Danach erscheinen auch Arbeitsbereiche, zu denen du eingeladen wurdest.", "Afterwards, workspaces you were invited to appear as well."),
    ],
    label: t("Adresse bestätigen", "Confirm address"),
    url,
  });
  // The person waits for it: not only with the next round (#1648).
  void dispatchMail();
  return queued;
}
// Still waiting for the confirmation link (only while e-mail is set up – an
// instance without e-mail never locks anyone out).
function awaitsConfirmation(account: Account) {
  return !!account.verify_required && !account.email_verified && !!mailConfig();
}
// A confirmation link went out in the last five minutes.
async function recentlySent(userId: string) {
  const expires = (await one<{ expires: number }>("SELECT expires FROM auth_tokens WHERE user_id=? AND kind='verify'", userId))?.expires;
  return !!expires && expires - TOKEN_HOURS.verify * 3600_000 > Date.now() - 5 * 60_000;
}
export async function confirmAddress(userId: string) {
  await run("UPDATE local_accounts SET email_verified=1 WHERE user_id=?", userId);
  await run("UPDATE users SET email_verified=1 WHERE id=?", userId);
  // A pending deletion for the unconfirmed address ends (#436).
  await (await import("./unconfirmed-deletion")).keepConfirmed(userId);
  const user = await one<User>("SELECT * FROM users WHERE id=?", userId);
  if (user) await acceptInvites(user, true);
}
// The link from the e-mail: confirms the address; returns who it was.
// `registrant` is the account the opening browser signed up (the
// flowplan_verify cookie). Opened anywhere else, the link proves only that
// its reader owns the address – not that they chose the password: someone
// may have signed up for another person's (invited) address. Then nothing
// set before the confirmation survives, and the owner sets the password
// with a fresh one-time link (`setPassword`); invitations wait for that.
//
// The link of the warning before deleting an unconfirmed account (#436,
// lib/unconfirmed-deletion.ts) confirms the same way; that account may have
// been in use for a while, so a browser signed in to it (`signedIn`) counts
// like the one that signed up (`signedIn`: that account's id; undefined:
// the session of the current request). The answer then says `signedIn`.
export async function verifyEmail(token: string, registrant?: string | null, signedIn?: string | null): Promise<{ userId: string; setPassword?: string; signedIn?: true } | null> {
  let userId = await takeToken(token, "verify");
  let here = false;
  if (!userId) {
    userId = await (await import("./unconfirmed-deletion")).takeKeepToken(token);
    if (userId && signedIn === undefined) signedIn = (await currentUser().catch(() => null))?.id ?? null;
    here = !!userId && signedIn === userId;
    if (here) registrant = userId;
  }
  if (!userId) return null;
  const account = await accountOf(userId);
  if (account && !account.email_verified && registrant !== userId) {
    await db.tx(async () => {
      await run("UPDATE local_accounts SET password_hash='',email_verified=1 WHERE user_id=?", userId);
      await run("UPDATE users SET email_verified=1 WHERE id=?", userId);
      for (const table of ["sessions", "passkeys", "api_tokens", "oauth_codes", "webdav_passwords", "mobile_devices", "watch_tokens", "app_devices", "app_unlock_keys", "user_totp", "user_identities"])
        await run(`DELETE FROM ${table} WHERE user_id=?`, userId);
    });
    await (await import("./unconfirmed-deletion")).keepConfirmed(userId);
    return { userId, setPassword: await issueToken(userId, "reset") };
  }
  await confirmAddress(userId);
  return here ? { userId, signedIn: true } : { userId };
}
// The link once more, for "Link erneut senden" (same answer for every address).
export async function resendVerification(input: unknown, locale: Locale) {
  const parsed = z.object({ email: z.string().trim().max(200) }).safeParse(input);
  const account = parsed.success ? await accountByEmail(parsed.data.email) : undefined;
  if (account && awaitsConfirmation(account) && !(await recentlySent(account.user_id))) {
    const user = await db.one<User>("SELECT * FROM users WHERE id=?", account.user_id);
    if (user) await sendVerification(user, locale);
  }
}
// Always the same answer, so it does not tell which addresses have accounts.
export async function requestPasswordReset(input: unknown, locale: Locale, address = "") {
  const t = tr(locale);
  const { email } = z.object({ email: z.string().trim().max(200) }).parse(input);
  if (!mailConfig()) throw new HttpError(400, t("Diese Instanz versendet keine E-Mails. Bitte wende dich an die Administration.", "This instance does not send e-mails. Please contact the administrators."));
  if (address && !allow(`reset-ip:${address}`, 20, 3_600_000))
    throw new HttpError(429, t("Zu viele Versuche. Bitte in einer Stunde erneut versuchen.", "Too many attempts. Please try again in an hour."));
  const account = await accountByEmail(email);
  // One link per address every few minutes: more would flood the inbox and
  // keep replacing the link. The answer stays the same either way.
  if (account && !lockedOut(account) && allow(`reset:${email.toLowerCase()}`, 1, 5 * 60_000)) {
    const url = `${appUrl().replace(/\/$/, "")}/reset?token=${await issueToken(account.user_id, "reset")}`;
    await queueLinkMail({
      to: account.email,
      subject: t("Passwort zurücksetzen", "Reset your password"),
      title: t("Neues Passwort festlegen", "Set a new password"),
      lines: [
        t("Mit diesem Link legst du ein neues Passwort für Flowplan fest. Er gilt zwei Stunden.", "This link lets you set a new password for Flowplan. It is valid for two hours."),
        t("Hast du das nicht angefordert, kannst du diese E-Mail ignorieren.", "If you did not ask for this, you can ignore this e-mail."),
      ],
      label: t("Passwort festlegen", "Set password"),
      url,
    });
    void dispatchMail();
  }
}
// A reset link an administrator hands over (instances without e-mail).
export async function adminResetLink(userId: string) {
  if (!(await accountOf(userId))) throw new HttpError(400, "Dieses Konto meldet sich über SSO an.");
  return `${appUrl().replace(/\/$/, "")}/reset?token=${await issueToken(userId, "reset")}`;
}
export async function resetPassword(input: unknown, locale: Locale) {
  const t = tr(locale);
  const { token, password } = z.object({ token: z.string().max(200), password: z.string() }).parse(input);
  const valid = passwordSchema(t).safeParse(password);
  if (!valid.success) throw new HttpError(400, valid.error.issues[0].message);
  const userId = await takeToken(token, "reset");
  if (!userId) throw new HttpError(400, t("Der Link ist abgelaufen. Bitte fordere einen neuen an.", "The link has expired. Please ask for a new one."));
  await run("UPDATE local_accounts SET password_hash=? WHERE user_id=?", await hashPassword(valid.data), userId);
  // The link came by e-mail (or from an admin): the address counts as confirmed.
  if (await one("SELECT 1 FROM local_accounts WHERE user_id=? AND email_verified=0", userId)) await confirmAddress(userId);
  // Confirmed before, but its owner sets the password only now (the
  // confirmation link was opened in another browser): invitations follow.
  else await acceptPendingInvites(userId);
  // Whoever knew the old password is signed out everywhere.
  await run("DELETE FROM sessions WHERE user_id=?", userId);
  securityEvent("account.password_reset", { actorId: userId });
  return userId;
}

// ---- Administration ----

// Changes to who administers the instance take turns (PostgreSQL, several
// instances): the check that one admin remains, then the write.
export const ADMINS_LOCK = "flowplan:local-admins";

export async function setLocalAdmin(userId: string, admin: boolean) {
  if (!(await accountOf(userId))) throw new HttpError(400, "Dieses Konto meldet sich über SSO an; Admin ist, wer in der Admin-Gruppe ist.");
  // "One always remains" is read, then written: two admins taking each
  // other's right at once would both pass on PostgreSQL (READ COMMITTED).
  await lockFor(ADMINS_LOCK);
  if (!admin && Number((await one<{ n: number }>("SELECT COUNT(*) n FROM local_accounts WHERE is_admin=1 AND user_id<>?", userId))?.n || 0) === 0 && !process.env.OIDC_ISSUER)
    throw new HttpError(409, "Es muss mindestens eine Person die Instanz verwalten.");
  await run("UPDATE local_accounts SET is_admin=? WHERE user_id=?", admin ? 1 : 0, userId);
  // The admin right lives in the session: sign in again.
  await run("DELETE FROM sessions WHERE user_id=?", userId);
}
export async function localAccountInfo() {
  return Object.fromEntries(
    (await all<{ user_id: string; is_admin: number; email_verified: number; passkeys: number; totp: number; password: number; invited: number }>(
      // invited: created by an administrator (lib/account-create.ts), no
      // password and no sign-in yet – waiting for its link.
      "SELECT a.user_id,a.is_admin,a.email_verified,(SELECT COUNT(*) FROM passkeys p WHERE p.user_id=a.user_id) passkeys,EXISTS(SELECT 1 FROM user_totp t WHERE t.user_id=a.user_id AND t.enabled=1) totp,a.password_hash<>'' password,(a.password_hash='' AND u.last_login_at IS NULL AND NOT EXISTS(SELECT 1 FROM user_identities i WHERE i.user_id=a.user_id)) invited FROM local_accounts a JOIN users u ON u.id=a.user_id",
    )).map((a) => [a.user_id, { admin: !!a.is_admin, verified: !!a.email_verified, passkeys: Number(a.passkeys), totp: !!a.totp, password: !!a.password, invited: !!a.invited && !Number(a.passkeys) }]),
  );
}

// ---- Passkeys ----

const rp = () => {
  const url = new URL(appUrl());
  return { id: url.hostname, origin: url.origin };
};
type ChallengeKind = "register" | "login" | "confirm";
async function storeChallenge(challenge: string, kind: ChallengeKind, userId: string | null) {
  const token = randomBytes(32).toString("base64url");
  await run("DELETE FROM auth_challenges WHERE expires<?", Date.now());
  await run("INSERT INTO auth_challenges(id,challenge,user_id,kind,expires) VALUES(?,?,?,?,?)", hash(token), challenge, userId, kind, Date.now() + 5 * 60_000);
  return token;
}
async function takeChallenge(token: string | undefined, kind: ChallengeKind) {
  if (!token) return null;
  // Taken in one statement: parallel requests with the same challenge get
  // it once (a passkey answer is not accepted twice).
  const row = await one<{ challenge: string; user_id: string | null; expires: number; kind: string }>(
    "DELETE FROM auth_challenges WHERE id=? RETURNING challenge,user_id,expires,kind",
    hash(token),
  );
  return row && row.kind === kind && Number(row.expires) >= Date.now() ? row : null;
}
// The passkeys that verify the person or may (not known to lack it).
export async function verifyingPasskeys(userId: string) {
  return await all<{ id: string }>("SELECT id FROM passkeys WHERE user_id=? AND (user_verified IS NULL OR user_verified=1) ORDER BY created_at", userId);
}
export async function listPasskeys(userId: string) {
  return await all<{ id: string; name: string; created_at: number; last_used_at: number | null }>(
    "SELECT id,name,created_at,last_used_at FROM passkeys WHERE user_id=? ORDER BY created_at",
    userId,
  );
}
export async function passkeyRegistrationOptions(user: User, locale: Locale) {
  const t = tr(locale);
  if (!(await accountOf(user.id))) throw new HttpError(400, t("Passkeys gibt es für Konten mit E-Mail und Passwort; SSO-Konten melden sich beim Anbieter an.", "Passkeys are for accounts with e-mail and password; SSO accounts sign in with their provider."));
  const options = await generateRegistrationOptions({
    rpName: (await instanceSettings()).name || "Flowplan",
    rpID: rp().id,
    userName: user.email,
    userDisplayName: user.name,
    userID: new TextEncoder().encode(user.id),
    attestationType: "none",
    excludeCredentials: (await listPasskeys(user.id)).map((p) => ({ id: p.id })),
    authenticatorSelection: { residentKey: "required", userVerification: "preferred" },
  });
  return { options, token: await storeChallenge(options.challenge, "register", user.id) };
}
export async function finishPasskeyRegistration(user: Pick<User, "id">, token: string | undefined, input: unknown, locale: Locale) {
  const t = tr(locale);
  const { response, name } = z.object({ response: z.unknown(), name: z.string().trim().max(60).optional() }).parse(input);
  const challenge = await takeChallenge(token, "register");
  if (!challenge || challenge.user_id !== user.id) throw new HttpError(400, t("Die Anfrage ist abgelaufen. Bitte erneut versuchen.", "The request has expired. Please try again."));
  const { verified, registrationInfo } = await verifyRegistrationResponse({
    response: response as RegistrationResponseJSON,
    expectedChallenge: challenge.challenge,
    expectedOrigin: rp().origin,
    expectedRPID: rp().id,
    requireUserVerification: false,
  }).catch(() => ({ verified: false, registrationInfo: undefined }));
  if (!verified || !registrationInfo) throw new HttpError(400, t("Der Passkey konnte nicht geprüft werden.", "The passkey could not be verified."));
  const credential = registrationInfo.credential;
  // A credential ID already stored – this account's or another's – is
  // refused: registering never moves or rekeys an existing passkey.
  // user_verified: whether the device verified the person (PIN or
  // biometrics) – a key that only proves presence is one factor
  // (lib/two-factor-policy.ts). Still "preferred" at registration, so such
  // keys can be added and sign in like a password.
  const added = await run(
    "INSERT INTO passkeys(id,user_id,public_key,counter,transports,name,created_at,user_verified) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
    credential.id,
    user.id,
    Buffer.from(credential.publicKey),
    credential.counter,
    JSON.stringify(credential.transports || []),
    name || t("Passkey", "Passkey"),
    Date.now(),
    registrationInfo.userVerified ? 1 : 0,
  );
  if (!added.changes) throw new HttpError(409, t("Dieser Passkey ist schon registriert.", "This passkey is already registered."));
  securityEvent("account.passkey_added", { actorId: user.id, detail: name || "" });
  return credential.id;
}
// Whether a passkey was removed (the route then ends the other sessions).
export async function deletePasskey(userId: string, passkeyId: string) {
  if (!(await run("DELETE FROM passkeys WHERE id=? AND user_id=?", passkeyId, userId)).changes) return false;
  securityEvent("account.passkey_removed", { actorId: userId });
  return true;
}
// ---- Adding a passkey in the app's sign-in sheet (lib/app-passkey.ts) ----
//
// The sheet has none of the app's cookies: a one-time token stands in for
// the session, for this one step only. Adding a passkey is confirmed like
// the other sensitive steps (lib/step-up.ts confirmEnrollment, as at
// passkey-register-options), and the link asks for the same: issued only to
// a signed-in browser session (never an API token or a demo) after that
// confirmation, for an account with e-mail and password.
// It is kept hashed, lasts five minutes, replaces the account's previous one
// and is used up by the first exchange for a ceremony, whatever follows.
// Used, it stays as "passkey-app-used" for the ceremony's five minutes, so
// the session that asked for it can tell "used" from "waiting" (the desktop
// app, which opens it in the default browser and hears nothing back).
export const APP_PASSKEY_LINK_MS = TOKEN_HOURS["passkey-app"] * 3600_000;
export const APP_PASSKEY_LINKS = { max: 5, windowMs: 15 * 60_000 } as const;
export async function issueAppPasskeyToken(user: Pick<User, "id">, locale: Locale, now = Date.now()) {
  const t = tr(locale);
  if (!(await accountOf(user.id))) throw new HttpError(400, t("Passkeys gibt es für Konten mit E-Mail und Passwort; SSO-Konten melden sich beim Anbieter an.", "Passkeys are for accounts with e-mail and password; SSO accounts sign in with their provider."));
  if (!allow(`passkey-app:${user.id}`, APP_PASSKEY_LINKS.max, APP_PASSKEY_LINKS.windowMs, now))
    throw new HttpError(429, t("Zu viele Versuche. Bitte in 15 Minuten erneut versuchen.", "Too many attempts. Please try again in 15 minutes."));
  const token = await issueToken(user.id, "passkey-app");
  securityEvent("account.passkey_app_link", { actorId: user.id });
  return token;
}
const appLinkExpired = (t: Tr) =>
  new HttpError(400, t("Der Link ist abgelaufen oder wurde schon benutzt. Tippe in der App noch einmal auf „Passkey hinzufügen“.", "The link has expired or was already used. Tap “Add a passkey” in the app again."));
// For the page: whose link it is, without using it up (null: unknown,
// expired or used).
export async function appPasskeyTokenAccount(token: unknown) {
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  return (
    (await one<{ name: string; email: string }>(
      "SELECT u.name,u.email FROM auth_tokens t JOIN users u ON u.id=t.user_id JOIN local_accounts a ON a.user_id=u.id WHERE t.id=? AND t.kind='passkey-app' AND t.expires>=? AND u.disabled=0",
      hash(token),
      Date.now(),
    )) ?? null
  );
}
// The token for the ceremony of its account (the same as
// passkeyRegistrationOptions for a session).
async function takeAppPasskeyToken(token: string, now = Date.now()) {
  const row = await one<{ user_id: string }>("SELECT user_id FROM auth_tokens WHERE id=? AND kind='passkey-app' AND expires>=?", hash(token), now);
  if (!row) return null;
  // Once: of two requests at the same moment, only the one that changes it.
  const used = await run("UPDATE auth_tokens SET kind='passkey-app-used',expires=? WHERE id=? AND kind='passkey-app' AND expires>=?", now + APP_PASSKEY_LINK_MS, hash(token), now);
  return used.changes ? row.user_id : null;
}
// Whether the link of this account was used (its ceremony started),
// is still waiting, or is gone (expired, replaced, another account's).
export async function appPasskeyLinkStatus(userId: string, token: unknown, now = Date.now()): Promise<"waiting" | "used" | "gone"> {
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) return "gone";
  const row = await one<{ kind: string; expires: number }>("SELECT kind,expires FROM auth_tokens WHERE id=? AND user_id=? AND kind IN ('passkey-app','passkey-app-used')", hash(token), userId);
  if (!row || row.expires < now) return "gone";
  return row.kind === "passkey-app" ? "waiting" : "used";
}
export async function appPasskeyRegistrationOptions(token: unknown, locale: Locale) {
  const t = tr(locale);
  const userId = typeof token === "string" && /^[A-Za-z0-9_-]{43}$/.test(token) ? await takeAppPasskeyToken(token) : null;
  const user = userId ? await one<User & { disabled: number }>("SELECT * FROM users WHERE id=?", userId) : undefined;
  if (!user || user.disabled) throw appLinkExpired(t);
  securityEvent("account.passkey_app_link_used", { actorId: user.id });
  return await passkeyRegistrationOptions(user, locale);
}
// Finishes the ceremony for the account it was made for.
export async function finishAppPasskeyRegistration(token: string | undefined, input: unknown, locale: Locale) {
  const t = tr(locale);
  const row = token ? await one<{ user_id: string | null }>("SELECT user_id FROM auth_challenges WHERE id=? AND kind='register'", hash(token)) : undefined;
  if (!row?.user_id) throw new HttpError(400, t("Die Anfrage ist abgelaufen. Bitte erneut versuchen.", "The request has expired. Please try again."));
  return await finishPasskeyRegistration({ id: row.user_id }, token, input, locale);
}
export async function passkeyLoginOptions() {
  if (!localLoginEnabled()) throw new HttpError(403, "Passkeys sind ausgeschaltet.");
  const options = await generateAuthenticationOptions({ rpID: rp().id, userVerification: "preferred" });
  return { options, token: await storeChallenge(options.challenge, "login", null) };
}
type StoredPasskey = { id: string; user_id: string; public_key: Uint8Array; counter: number; transports: string };
// Checks a passkey's answer to a challenge; the passkey on success (its
// counter and last use are updated), else null. userVerified: whether this
// answer verified the person (PIN or biometrics); the passkey keeps
// whether it ever did (passkeys.user_verified: NULL unknown, 0 not yet,
// 1 seen).
async function verifyAssertion(challenge: string, response: AuthenticationResponseJSON, requireUserVerification = false) {
  const passkey = await one<StoredPasskey>("SELECT * FROM passkeys WHERE id=?", response.id);
  if (!passkey) return null;
  const result = await verifyAuthenticationResponse({
    response,
    expectedChallenge: challenge,
    expectedOrigin: rp().origin,
    expectedRPID: rp().id,
    credential: {
      id: passkey.id,
      publicKey: new Uint8Array(passkey.public_key),
      counter: passkey.counter,
      transports: JSON.parse(passkey.transports),
    },
    requireUserVerification,
  }).catch(() => null);
  if (!result?.verified) return null;
  const userVerified = result.authenticationInfo.userVerified === true;
  await run(
    "UPDATE passkeys SET counter=?,last_used_at=?,user_verified=CASE WHEN ?=1 THEN 1 ELSE COALESCE(user_verified,0) END WHERE id=?",
    result.authenticationInfo.newCounter,
    Date.now(),
    userVerified ? 1 : 0,
    passkey.id,
  );
  return { ...passkey, userVerified };
}
export async function passkeyLogin(token: string | undefined, input: unknown, address: string, locale: Locale) {
  const t = tr(locale);
  const keys = addressKey("ip", address);
  const attempt = await beginAttempt(keys);
  if (!attempt) throw new HttpError(429, t("Zu viele Versuche. Bitte in 15 Minuten erneut versuchen.", "Too many attempts. Please try again in 15 minutes."));
  let passkey: (StoredPasskey & { userVerified: boolean }) | null;
  try {
    const response = z.object({ id: z.string().max(1000) }).passthrough().parse(input) as unknown as AuthenticationResponseJSON;
    const challenge = await takeChallenge(token, "login");
    if (!challenge) throw new HttpError(400, t("Die Anfrage ist abgelaufen. Bitte erneut versuchen.", "The request has expired. Please try again."));
    passkey = await verifyAssertion(challenge.challenge, response);
    if (!passkey) {
      await attempt.failed();
      throw new HttpError(401, t("Dieser Passkey ist hier nicht bekannt.", "This passkey is not known here."));
    }
  } finally {
    await attempt.end();
  }
  const account = await one<{ disabled: number; disabled_reason: string | null }>("SELECT disabled,disabled_reason FROM users WHERE id=?", passkey.user_id);
  if (lockedOut(account)) throw new HttpError(403, t("Dieses Konto ist deaktiviert.", "This account is disabled."));
  // Without user verification the passkey is one factor (lib/two-factor.ts
  // afterPasskey): a code may follow.
  return { userId: passkey.user_id, groups: await localGroups(passkey.user_id), userVerified: passkey.userVerified };
}

// Confirming a sensitive step with one of the account's own passkeys
// (lib/step-up.ts): a challenge bound to the account, five minutes. The
// passkey stands in for two factors here, so the device must verify the
// person (PIN or biometrics); passkeys known not to do so are not asked.
export async function passkeyConfirmOptions(userId: string, locale: Locale) {
  const passkeys = await verifyingPasskeys(userId);
  if (!passkeys.length) throw new HttpError(400, tr(locale)("Für dieses Konto gibt es keinen Passkey.", "This account has no passkey."));
  const options = await generateAuthenticationOptions({ rpID: rp().id, userVerification: "required", allowCredentials: passkeys.map((p) => ({ id: p.id })) });
  return { options, token: await storeChallenge(options.challenge, "confirm", userId) };
}
export async function passkeyConfirm(userId: string, token: string | undefined, input: unknown) {
  const challenge = await takeChallenge(token, "confirm");
  if (!challenge || challenge.user_id !== userId) return false;
  const parsed = z.object({ id: z.string().max(1000) }).passthrough().safeParse(input);
  if (!parsed.success) return false;
  const passkey = await verifyAssertion(challenge.challenge, parsed.data as unknown as AuthenticationResponseJSON, true);
  return passkey?.user_id === userId;
}

// Unlocking a space of protected pages with a passkey (#950,
// lib/protected-pages.ts): like confirming a step, but the device must
// verify the person (Face ID, Touch ID, Windows Hello, fingerprint or
// device PIN) – a security key that only proves presence does not do.
export async function passkeyUnlockOptions(userId: string, locale: Locale) {
  const passkeys = await listPasskeys(userId);
  if (!passkeys.length) throw new HttpError(400, tr(locale)("Für dieses Konto gibt es keinen Passkey.", "This account has no passkey."));
  const options = await generateAuthenticationOptions({ rpID: rp().id, userVerification: "required", allowCredentials: passkeys.map((p) => ({ id: p.id })) });
  return { options, token: await storeChallenge(options.challenge, "confirm", userId) };
}
export async function passkeyUnlock(userId: string, token: string | undefined, input: unknown) {
  const challenge = await takeChallenge(token, "confirm");
  if (!challenge || challenge.user_id !== userId) return false;
  const parsed = z.object({ id: z.string().max(1000) }).passthrough().safeParse(input);
  if (!parsed.success) return false;
  const passkey = await verifyAssertion(challenge.challenge, parsed.data as unknown as AuthenticationResponseJSON, true);
  return passkey?.user_id === userId;
}

// What the sign-in page offers on this instance.
export async function loginOptions(setup?: string, invite?: string, join?: string, address = "") {
  // An invitation link for several people: the workspace it leads to, or why
  // it does not open (lib/invite-links.ts).
  const joinLink = join ? await inviteLinkPreview(join, address) : null;
  const first = await firstAccount();
  // Sign-in through a reverse proxy (lib/proxy-auth.ts): its portal's button
  // when AUTH_PROXY_LOGIN_URL is set; AUTH_PROXY_ONLY=true shows nothing
  // else of the instance's own sign-in (password, passkeys, sign-up).
  const proxy = proxyAuthConfig();
  const local = localLoginEnabled() && !proxy?.only;
  return {
    configured: !!process.env.OIDC_ISSUER,
    localLogin: local,
    signupOpen: !proxy?.only && await signupOpen(setup, invite, joinLink?.ok ? join : undefined),
    joinWorkspace: joinLink?.ok ? joinLink.workspace : "",
    joinError: joinLink && !joinLink.ok ? joinLink.reason : "",
    // Opened through an invitation link: the account is created for its address.
    invitedEmail: await invitedEmail(invite) || "",
    invitation: await invitationPreview(invite),
    firstAccount: local && first && setupAllowed(setup),
    // The first account can be created without a setup link although the
    // address is not this machine: a note recommends FLOWPLAN_SETUP_TOKEN.
    unprotectedSetup: local && first && unprotectedSetup(),
    proxyName: proxy?.loginUrl ? proxy.name : "",
    proxyOnly: !!proxy?.only,
    mail: !!mailConfig(),
    demo: demoSignInAllowed(),
    // "Stay signed in on this device" (SESSION_REMEMBER=true).
    remember: !!(await rememberPolicy()),
    // The password form also signs in with the LDAP directory (LDAP_URL).
    ldap: ldapConfigured() && !proxy?.only,
    // APP_URL is plain http on another machine: a calm note about HTTPS (#62).
    plainHttp: plainHttpInstance(appUrl()),
  };
}
export type LoginOptions = Awaited<ReturnType<typeof loginOptions>>;

// Old failures go – but journal PIN counters (pin:…, lib/journal-extras.ts)
// count over a whole day, so they keep a day.
export async function pruneLoginFailures(before: number, now = Date.now()) {
  await run("DELETE FROM login_failures WHERE (key NOT LIKE 'pin:%' AND at<?) OR at<?", before, now - 24 * 60 * 60 * 1000);
}
