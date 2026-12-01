// Dormant accounts: an account the inactivity check disabled
// (lib/inactive-accounts.ts, users.disabled_reason='inactive') rests – its
// owner wakes it up; one an administrator, SCIM, the directory or a content
// report locked ('admin', or NULL from before) stays locked until an
// administrator enables it.
//
// - Sign-in with the right credentials (password and its second factor,
//   a passkey) to a dormant account creates no session: a one-time link
//   valid 24 hours goes to the account's address, and opening it
//   (app/reactivate) makes the account active again. Without e-mail
//   delivery or an address the person can ask the administrators instead
//   (an inbox notification). Nobody learns that an account rests without
//   its credentials: before them, every answer is the usual one.
// - SSO, LDAP and the reverse proxy vouch for the person themselves: their
//   sign-in wakes a dormant account up at once.
// - The e-mails before an inactive account is deleted carry a "Konto
//   behalten" link, valid until the day of the deletion: it keeps the
//   account and wakes it up if it rests – never for a locked one.
import { randomBytes } from "node:crypto";
import { audit, id, one, run } from "./db";
import { HttpError, adminUserIds, appUrl, hash } from "./auth";
import { allow } from "./action-limits";
import { instanceSettings } from "./instance-settings";
import { mailConfig, mailEscape, mailLayout, queueMail } from "./mail";
import { securityEvent } from "./security-events";
import { signValue, validSignature } from "./secret-box";
import { userLocale } from "./user-locale";
import { translate, type Locale } from "./i18n";

export const DORMANT = "inactive";
export const LOCKED = "admin";
export const REACTIVATION_HOURS = 24;
const HOUR = 3600_000;
// How long the request button of a sign-in stays valid.
const REQUEST_MS = 15 * 60_000;

type Disabled = { disabled: number; disabled_reason?: string | null };
// Locked (not merely resting): no sign-in, no link, no request.
export const lockedOut = (u: Disabled | undefined | null) => !u || (!!u.disabled && u.disabled_reason !== DORMANT);
export const isDormant = (u: Disabled | undefined | null) => !!u?.disabled && u.disabled_reason === DORMANT;

const validAddress = (email: string | null | undefined) => /^[^\s@]+@[^\s@]+$/.test(email || "");
// "j•••@example.org": enough to recognise one's own address.
export function maskEmail(email: string) {
  const at = email.lastIndexOf("@");
  if (at < 1) return "•••";
  const local = email.slice(0, at);
  return `${local.slice(0, local.length > 4 ? 2 : 1)}•••${email.slice(at)}`;
}

// Active again: the flag and its reason go, the days without use count
// from now (else the next check would disable it again), a pending
// deletion ends. Only an account that rests – a lock in between wins.
async function wake(userId: string, via: string) {
  const now = Date.now();
  const changed = (
    await run(
      "UPDATE users SET disabled=0,disabled_reason=NULL,last_active_at=?,deletion_notice_at=NULL,deletion_reminder_at=NULL,deletion_due_at=NULL WHERE id=? AND disabled=1 AND disabled_reason=?",
      now,
      userId,
      DORMANT,
    )
  ).changes;
  if (!changed) return false;
  await run("DELETE FROM auth_tokens WHERE user_id=? AND kind IN ('reactivate','keep')", userId);
  await audit("", "user.reactivated", userId, via);
  securityEvent("account.reactivated", { actorId: userId, detail: via });
  return true;
}

// SSO, LDAP, the reverse proxy: the identity provider vouches for the
// person, a dormant account is active again. Returns whether it was woken.
export async function wakeByProvider(userId: string, via: "sso" | "ldap" | "proxy") {
  const user = await one<Disabled>("SELECT disabled,disabled_reason FROM users WHERE id=?", userId);
  return isDormant(user) ? await wake(userId, via) : false;
}

// ---- Sign-in with the right credentials ----

// The answer of a sign-in to a dormant account: a 403 that says what
// happened (the link is on its way, or the administrators can be asked).
export class DormantSignIn extends HttpError {
  constructor(
    message: string,
    public answer: { dormant: "mail" | "request"; request?: string },
  ) {
    super(403, message);
  }
}

export async function dormantSignIn(userId: string, locale: Locale): Promise<DormantSignIn> {
  const t = translate(locale);
  const user = await one<{ name: string; email: string }>("SELECT name,email FROM users WHERE id=?", userId);
  const rests = t("Dein Konto ruht, weil du dich länger nicht angemeldet hast.", "Your account is dormant because you have not signed in for a while.");
  if (user && mailConfig() && validAddress(user.email)) {
    // One link every few minutes: more would only flood the inbox. The
    // answer is the same – the earlier link is still valid.
    if (allow(`reactivate:${userId}`, 1, 5 * 60_000)) await sendReactivation(userId, user);
    return new DormantSignIn(
      `${rests} ${t(`Wir haben dir einen Link an ${maskEmail(user.email)} geschickt – öffne ihn, um es wieder zu aktivieren.`, `We sent a link to ${maskEmail(user.email)} – open it to reactivate it.`)}`,
      { dormant: "mail" },
    );
  }
  const data = `${userId}.${Date.now() + REQUEST_MS}`;
  return new DormantSignIn(
    `${rests} ${t("Bitte die Administration, es wieder zu aktivieren.", "Ask the administrators to reactivate it.")}`,
    { dormant: "request", request: `${data}.${signValue("reactivation-request", data)}` },
  );
}

async function newToken(userId: string, kind: "reactivate" | "keep", expires: number) {
  const token = randomBytes(32).toString("base64url");
  // The links of both e-mails before a deletion stay valid; a new
  // reactivation link replaces the one before.
  if (kind === "reactivate") await run("DELETE FROM auth_tokens WHERE user_id=? AND kind='reactivate'", userId);
  await run("DELETE FROM auth_tokens WHERE expires<?", Date.now());
  await run("INSERT INTO auth_tokens(id,user_id,kind,expires) VALUES(?,?,?,?)", hash(token), userId, kind, expires);
  return token;
}
const linkUrl = (token: string, keep = false) => `${appUrl().replace(/\/$/, "")}/reactivate?token=${token}${keep ? "&keep=1" : ""}`;

// The e-mail with the link, in the person's language (German or English,
// as the other e-mails about inactivity).
async function sendReactivation(userId: string, user: { name: string; email: string }) {
  const locale = await userLocale(userId);
  const de = locale === "de";
  const instance = (await instanceSettings()).name || "Flowplan";
  const url = linkUrl(await newToken(userId, "reactivate", Date.now() + REACTIVATION_HOURS * HOUR));
  const subject = de ? `Dein Konto bei ${instance} wieder aktivieren` : `Reactivate your ${instance} account`;
  const title = de ? "Konto wieder aktivieren" : "Reactivate your account";
  const lines = [
    de ? `Hallo ${user.name},` : `Hi ${user.name},`,
    de
      ? `dein Konto bei ${instance} ruht, weil du dich länger nicht angemeldet hast. Gerade hat sich jemand mit deinen Zugangsdaten angemeldet. Mit dem Link unten ist es sofort wieder aktiv – danach meldest du dich wie gewohnt an. Der Link gilt ${REACTIVATION_HOURS} Stunden.`
      : `your ${instance} account is dormant because you have not signed in for a while. Someone just signed in with your credentials. The link below makes it active again right away – then you sign in as usual. The link is valid for ${REACTIVATION_HOURS} hours.`,
    de
      ? "Warst du das nicht, öffne den Link nicht – dein Konto ruht dann weiter. Jemand kennt aber deine Zugangsdaten: Ändere dein Passwort, sobald du Flowplan wieder nutzt."
      : "If this wasn't you, don't open the link – your account stays dormant. But someone knows your credentials: change your password as soon as you use Flowplan again.",
  ];
  const action = { label: de ? "Konto reaktivieren" : "Reactivate account", url };
  await queueMail(user.email, subject, `${lines.join("\n\n")}\n\n${action.label}: ${url}\n`, await mailLayout(title, lines.map(mailEscape), action, locale));
}

// "Reaktivierung beantragen" (no e-mail delivery or no address): the
// administrators get a notification with a link to the person. The token
// comes from a sign-in with the right credentials, 15 minutes; one request
// per account a day. The answer is the same either way.
export async function requestReactivation(token: unknown, locale: Locale) {
  const t = translate(locale);
  const parts = typeof token === "string" ? token.split(".") : [];
  const [userId, expires, signature] = parts;
  const valid = parts.length === 3 && validSignature("reactivation-request", `${userId}.${expires}`, signature) && Number(expires) >= Date.now();
  if (!valid) throw new HttpError(400, t("Die Anfrage ist abgelaufen. Bitte melde dich noch einmal an.", "The request has expired. Please sign in again."));
  const user = await one<Disabled & { name: string; email: string }>("SELECT name,email,disabled,disabled_reason FROM users WHERE id=?", userId);
  if (!isDormant(user) || !allow(`reactivation-request:${userId}`, 1, 24 * HOUR)) return;
  const who = user!.email ? `${user!.name} (${user!.email})` : user!.name;
  for (const admin of await adminUserIds()) {
    const say = translate(await userLocale(admin));
    await run(
      "INSERT INTO notifications(id,user_id,body,kind,link) VALUES(?,?,?,'security',?)",
      id(),
      admin,
      say(
        `${who} möchte das ruhende Konto wieder nutzen. Entsperre es unter Einstellungen → Instanz → Benutzer.`,
        `${who} wants to use their dormant account again. Unblock it under Settings → Instance → Users.`,
      ),
      `#settings/instance/users/user/${userId}`,
    );
  }
  await audit("", "user.reactivationRequested", userId!, "");
  try {
    const { dispatchPush } = await import("./push");
    void dispatchPush();
  } catch {}
}

// ---- The e-mails before a deletion ----

// The "Konto behalten" link of a deletion notice: valid until the day of
// the deletion. None for a locked account.
export async function keepLink(userId: string, due: number) {
  return linkUrl(await newToken(userId, "keep", due), true);
}

// ---- The links (app/reactivate) ----

// A link from an e-mail: the reactivation link wakes a dormant account up;
// the "Konto behalten" link keeps the account (the days without use count
// from now, the deletion is off) and wakes it up if it rests. Each works
// once; a locked account is never opened by one.
export async function useAccountLink(token: unknown, locale: Locale) {
  const t = translate(locale);
  const expired = new HttpError(400, t("Der Link ist abgelaufen oder wurde schon benutzt.", "The link has expired or was already used."));
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw expired;
  const row = await one<{ user_id: string; kind: string; expires: number }>("SELECT user_id,kind,expires FROM auth_tokens WHERE id=? AND kind IN ('reactivate','keep')", hash(token));
  if (!row || row.expires < Date.now()) throw expired;
  // Once: of two requests at the same moment, only the one that deletes it.
  if (!(await run("DELETE FROM auth_tokens WHERE id=?", hash(token))).changes) throw expired;
  const user = await one<Disabled>("SELECT disabled,disabled_reason FROM users WHERE id=? AND subject NOT LIKE 'deleted:%'", row.user_id);
  if (!user || lockedOut(user)) throw expired;
  const woken = isDormant(user) ? await wake(row.user_id, row.kind === "keep" ? "keep link" : "link") : false;
  if (row.kind === "keep") {
    if (!woken) {
      await run(
        "UPDATE users SET last_active_at=?,deletion_notice_at=NULL,deletion_reminder_at=NULL,deletion_due_at=NULL WHERE id=?",
        Date.now(),
        row.user_id,
      );
      await audit("", "user.kept", row.user_id, "keep link");
    }
    await run("DELETE FROM auth_tokens WHERE user_id=? AND kind='keep'", row.user_id);
  }
  return { kept: row.kind === "keep", reactivated: woken };
}
