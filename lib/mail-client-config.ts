// The mail client as the instance allows it (docs/specs/mail.md): one
// switch for the instance (instance setting mailClient, off by default;
// FLOWPLAN_MAIL_CLIENT=off in the environment wins), "KI für Mail"
// (mailClientAi), the public OAuth client ids for PKCE in the browser and
// the relay's limits. Off, the relay (lib/mail-relay.ts) and the vault API
// (lib/mail-vault-server.ts) answer 404 and the bootstrap carries no
// `instance.mailClient`, so no tab shows.
import { HttpError } from "./auth";
import { instanceSettings, type InstanceSettings } from "./instance-settings";
import { rulesOf, type HostRule } from "./mail-relay-filter";
import { ISPDB_ORIGIN } from "./mail/autoconfig";
import { all } from "./db";
import type { Identity } from "./types";

export const MAIL_RELAY_PATH = "/api/mail/relay";

export const mailClientForcedOff = (env: Record<string, string | undefined> = process.env) => (env.FLOWPLAN_MAIL_CLIENT || "").trim().toLowerCase() === "off";

// "Neue Mails auf dem Server abrufen" (#1981, lib/mail-fetch.ts), which each
// person switches on per account: FLOWPLAN_MAIL_FETCH=off forbids it for the
// instance, FLOWPLAN_MAIL_CLIENT=off with the whole mail client.
export const mailFetchForcedOff = (env: Record<string, string | undefined> = process.env) => mailClientForcedOff(env) || (env.FLOWPLAN_MAIL_FETCH || "").trim().toLowerCase() === "off";

export type MailClientPolicy = {
  ai: boolean;
  // "Postfächer teilen erlauben" (lib/mail-shares.ts).
  share: boolean;
  // "Serienmails erlauben" (lib/serial-mail.ts).
  serial: boolean;
  // "Website-Symbole neben Mails erlauben" (lib/mail-icons.ts).
  icons: boolean;
  oauth: { microsoft: string | null };
  connections: number;
  // Bytes a person may relay per day (both directions), 0: unlimited.
  dailyBytes: number;
  deny: HostRule[];
  allow: HostRule[];
};
export function mailClientPolicyOf(settings: InstanceSettings, env: Record<string, string | undefined> = process.env): MailClientPolicy | null {
  // The building block "mail" switched off for the instance (Administration
  // → Instanz → Funktionen, lib/instance-modules.ts) is off as well.
  if (!settings.mailClient || mailClientForcedOff(env) || settings.modulesOff.includes("mail")) return null;
  return {
    ai: settings.mailClientAi,
    share: settings.mailClientShare,
    serial: settings.mailClientSerial,
    icons: settings.mailClientIcons,
    oauth: { microsoft: settings.mailClientMicrosoftId || null },
    connections: settings.mailRelayConnections,
    dailyBytes: settings.mailRelayDailyMb * 1024 * 1024,
    deny: rulesOf(settings.mailRelayDenyHosts),
    allow: rulesOf(settings.mailRelayAllowHosts),
  };
}
// null: the mail client is off for the instance.
export async function mailClientPolicy(): Promise<MailClientPolicy | null> {
  return mailClientPolicyOf(await instanceSettings());
}

// Who may use it: signed in with a session, two-factor set up where
// required, not a demo account (throwaway accounts must not turn the relay
// into a proxy for anyone who clicks "Demo").
export const mailClientAllowedFor = (user: Pick<Identity, "demo" | "twoFactorSetup" | "apiScope"> | null | undefined) =>
  !!user && !user.demo && !user.twoFactorSetup && !user.apiScope;

// What the browser needs (bootstrap `instance.mailClient`, lib/api.ts):
// null while the mail client is off or not for this person.
export type MailClientBoot = {
  // Where the relay listens (same origin, ws:// or wss://).
  relay: string;
  // "KI für Mail" allowed by the administrators.
  ai: boolean;
  // Mailboxes may be shared (new shares; existing ones work either way).
  share: boolean;
  // Serial mail to a database view is allowed (lib/serial-mail.ts).
  serial: boolean;
  // Website icons beside messages are allowed (lib/mail-icons.ts).
  icons: boolean;
  // Public OAuth client ids for sign-in with PKCE in the browser; null: not offered.
  // (Microsoft only: Gmail signs in with an app password.)
  oauth: { microsoft: string | null };
  // The relay's limits, to explain a refusal.
  connections: number;
  dailyMb: number;
  // The accounts this person lets the server check for new mail (#1981),
  // with the unread mail of the last check, shown while mail is locked.
  // null: not allowed on this instance.
  fetch: MailFetchCount[] | null;
};
export type MailFetchCount = { accountId: string; unread: number; checkedAt: number };
// A paused account (its sign-in was refused) no longer counts.
export async function mailFetchCounts(userId: string): Promise<MailFetchCount[]> {
  const rows = await all<{ account_id: string; unread: number; checked_at: number | null }>("SELECT account_id,unread,checked_at FROM mail_fetch WHERE user_id=? AND state<>'auth' ORDER BY account_id", userId);
  return rows.map((r) => ({ accountId: r.account_id, unread: Number(r.unread), checkedAt: Number(r.checked_at ?? 0) }));
}
export async function mailClientBoot(user: Pick<Identity, "demo" | "twoFactorSetup" | "apiScope"> & { id?: string }): Promise<MailClientBoot | null> {
  if (!mailClientAllowedFor(user)) return null;
  const settings = await instanceSettings();
  const policy = mailClientPolicyOf(settings);
  if (!policy) return null;
  return { relay: MAIL_RELAY_PATH, ai: policy.ai, share: policy.share, serial: policy.serial, icons: policy.icons, oauth: policy.oauth, connections: policy.connections, dailyMb: settings.mailRelayDailyMb, fetch: mailFetchForcedOff() || !user.id ? null : await mailFetchCounts(user.id) };
}

// For the vault API and anything else of the mail client: 404 while it is
// off (nothing tells that it exists), 403 for accounts that may not use it.
export async function requireMailClient(user: Identity | null | undefined): Promise<MailClientPolicy> {
  const policy = await mailClientPolicy();
  if (!policy) throw new HttpError(404, "Nicht gefunden.");
  if (!user) throw new HttpError(401, "Bitte melde dich an.");
  if (!mailClientAllowedFor(user)) throw new HttpError(403, "Der Mail-Client ist für dieses Konto nicht verfügbar.");
  return policy;
}
// "KI für Mail": for the AI actions on a mail (summaries, tasks, drafts),
// which the browser starts only on a click and after saying that the text
// goes through the server.
export async function requireMailClientAi(user: Identity | null | undefined) {
  const policy = await requireMailClient(user);
  if (!policy.ai) throw new HttpError(403, "KI für Mail ist auf dieser Instanz ausgeschaltet.");
  return policy;
}

// The extra connect-src origins of the pages' Content Security Policy
// (proxy.ts): Thunderbird's ISPDB for looking up a provider's servers from
// the browser ("Konto hinzufügen"; a domain's own autoconfig host cannot
// be listed ahead, the client falls back to its built-in table and
// guesses), and Microsoft's token endpoint when its client id is set.
// The relay itself is same-origin ('self'; see contentSecurityPolicy).
export const OAUTH_CONNECT_ORIGINS = {
  microsoft: ["https://login.microsoftonline.com"],
} as const;
export function mailClientConnectOrigins(settings: Pick<InstanceSettings, "mailClient" | "mailClientMicrosoftId"> & Partial<Pick<InstanceSettings, "modulesOff">>, env: Record<string, string | undefined> = process.env): string[] {
  if (!settings.mailClient || mailClientForcedOff(env) || settings.modulesOff?.includes("mail")) return [];
  return [ISPDB_ORIGIN, ...(settings.mailClientMicrosoftId ? OAUTH_CONNECT_ORIGINS.microsoft : [])];
}
