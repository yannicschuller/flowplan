// New mail while Flowplan is closed, in the desktop app (docs/specs/mail.md
// "Desktop watch"; flowplan-desktop mail-watch.js): the web app's side of
// the bridge `window.FlowplanDesktop.mailWatch` (contract version 1).
//
// The person switches it on per account in the mail settings, with mail
// unlocked; the page then hands that one account's IMAP sign-in – host,
// user and the password or the Microsoft refresh token with the client id
// and token endpoint – straight to the desktop app on this computer, which
// keeps it encrypted with the system's key store and watches the inbox
// while it runs. Nothing of it reaches the Flowplan server. Pure apart from
// reading `window`, kept out of the mail chunk so signing out can forget
// the watch without loading the mail client. Tests:
// tests/mail-desktop-watch.test.ts.
import { MAIL_WATCH_VERSION, type MailWatchHandover, type MailWatchStatus } from "@/modules/ui/desktop-mail-bridge";
import { jsonMembers, type JsonValue } from "@/modules/shared/json-value";
import type { MailAccount } from "./mail-app/accounts";

export * from "@/modules/ui/desktop-mail-bridge";

// Microsoft's token endpoint for the mail client's public client (the
// tenant the browser signs in with, modules/mail/oauth.ts providerEndpoints).
export const MICROSOFT_TOKEN_URL = "https://login.microsoftonline.com/common/oauth2/v2.0/token";

// What the page hands over for one account, or null when it cannot be
// watched (Microsoft without the instance's client id).
export function watchHandover(account: MailAccount, options: { userId: string; microsoftClientId?: string | null }): MailWatchHandover | null {
  let auth: MailWatchHandover["auth"];
  if (account.auth.kind === "password") auth = { kind: "password", password: account.auth.password };
  else {
    const clientId = options.microsoftClientId;
    if (!clientId) return null;
    auth = { kind: "oauth", provider: "microsoft", refreshToken: account.auth.refreshToken, clientId, tokenUrl: MICROSOFT_TOKEN_URL };
  }
  return {
    version: MAIL_WATCH_VERSION,
    userId: options.userId,
    accountId: account.id,
    label: account.label || account.email,
    email: account.email,
    imap: { host: account.imap.host, port: 993, user: account.imap.user },
    auth,
  };
}

const isText = (value: JsonValue | undefined): value is string => typeof value === "string";
const isNumber = (value: JsonValue | undefined): value is number => typeof value === "number";

// The status as this version understands it (checked: it crosses from the app).
export function normalizeWatchStatus(raw: JsonValue | undefined): MailWatchStatus {
  const value = jsonMembers(raw);
  const accounts = Array.isArray(value.accounts) ? value.accounts : [];
  return {
    version: isNumber(value.version) ? value.version : 0,
    available: value.available === true,
    accounts: accounts
      .map((account) => jsonMembers(account))
      .flatMap((a) => (isText(a.accountId) ? [{ accountId: a.accountId, state: isText(a.state) ? a.state : "starting", unread: isNumber(a.unread) && Number.isInteger(a.unread) ? a.unread : null }] : [])),
  };
}
