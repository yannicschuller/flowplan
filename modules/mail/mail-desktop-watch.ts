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
import type { MailAccount } from "./mail-app/accounts";

export const MAIL_WATCH_VERSION = 1;

export type MailWatchState = "starting" | "connecting" | "watching" | "offline" | "paused" | "auth" | "tls" | "host";
export type MailWatchAccount = { accountId: string; state: MailWatchState | string; unread: number | null };
export type MailWatchStatus = { version: number; available: boolean; accounts: MailWatchAccount[] };
export type MailWatchHandover = {
  version: 1;
  userId: string;
  accountId: string;
  label: string;
  email: string;
  imap: { host: string; port: 993; user: string };
  auth: { kind: "password"; password: string } | { kind: "oauth"; provider: "microsoft"; refreshToken: string; clientId: string; tokenUrl: string };
};
export type MailWatchBridge = {
  version: number;
  status(userId: string): Promise<MailWatchStatus>;
  enable(payload: MailWatchHandover): Promise<{ ok: boolean; error?: string }>;
  disable(accountId: string): Promise<boolean>;
  reset(): Promise<boolean>;
  active(on: boolean): void;
};

type Host = { FlowplanDesktop?: { mailWatch?: unknown; os?: unknown } | null } | undefined;

// The desktop app's bridge when it has this contract, else null (a browser,
// the phone app, an older desktop app).
export function desktopMailWatch(host: Host = typeof window === "undefined" ? undefined : (window as unknown as Host)): MailWatchBridge | null {
  const bridge = host?.FlowplanDesktop?.mailWatch as Partial<MailWatchBridge> | undefined;
  if (!bridge || bridge.version !== MAIL_WATCH_VERSION) return null;
  for (const name of ["status", "enable", "disable", "reset", "active"] as const) if (typeof bridge[name] !== "function") return null;
  return bridge as MailWatchBridge;
}
// "Mac" or "PC" for the setting's words.
export const desktopKind = (host: Host = typeof window === "undefined" ? undefined : (window as unknown as Host)): "mac" | "pc" => (host?.FlowplanDesktop?.os === "darwin" ? "mac" : "pc");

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

// The status as this version understands it (checked: it crosses from the app).
export function normalizeWatchStatus(raw: unknown): MailWatchStatus {
  const value = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const accounts = Array.isArray(value.accounts) ? value.accounts : [];
  return {
    version: typeof value.version === "number" ? value.version : 0,
    available: value.available === true,
    accounts: accounts
      .filter((a): a is Record<string, unknown> => !!a && typeof a === "object" && typeof (a as Record<string, unknown>).accountId === "string")
      .map((a) => ({ accountId: String(a.accountId), state: typeof a.state === "string" ? a.state : "starting", unread: typeof a.unread === "number" && Number.isInteger(a.unread) ? a.unread : null })),
  };
}

// Signing out on this device, deleting the vault: the desktop app forgets
// every watched account of this instance (never throws).
export async function forgetDesktopMailWatch(bridge: MailWatchBridge | null = desktopMailWatch()): Promise<void> {
  if (!bridge) return;
  try {
    await bridge.reset();
  } catch {}
}
