// The mail client as the instance allows it (docs/specs/mail.md): one
// switch for the instance (instance setting mailClient, off by default;
// FLOWPLAN_MAIL_CLIENT=off in the environment wins), "KI für Mail"
// (mailClientAi), the public OAuth client ids for PKCE in the browser and
// the relay's limits. Off, the relay (modules/mail/mail-relay.ts) and the vault API
// (modules/mail/mail-vault-server.ts) answer 404 and the bootstrap carries no
// `instance.mailClient`, so no tab shows.
import { HttpError } from "@/modules/platform/http-error";
import { instanceSettings, type InstanceSettings } from "@/modules/instance/instance-settings";
import { rulesOf, type HostRule } from "@/modules/instance/mail-relay-filter";
import { ISPDB_ORIGIN } from "./autoconfig";
import type { Identity, MailClientBoot } from "@/modules/shared/types";

export const MAIL_RELAY_PATH = "/api/mail/relay";

export const mailClientForcedOff = (env: Record<string, string | undefined> = process.env) => (env.FLOWPLAN_MAIL_CLIENT || "").trim().toLowerCase() === "off";

export type MailClientPolicy = {
  ai: boolean;
  // "Postfächer teilen erlauben" (modules/mail/mail-shares.ts).
  share: boolean;
  // "Serienmails erlauben" (modules/mail/serial-mail.ts).
  serial: boolean;
  oauth: { microsoft: string | null };
  connections: number;
  // Bytes a person may relay per day (both directions), 0: unlimited.
  dailyBytes: number;
  deny: HostRule[];
  allow: HostRule[];
};
export function mailClientPolicyOf(settings: InstanceSettings, env: Record<string, string | undefined> = process.env): MailClientPolicy | null {
  // The building block "mail" switched off for the instance (Administration
  // → Instanz → Funktionen, modules/feature-modules/instance-modules.ts) is off as well.
  if (!settings.mailClient || mailClientForcedOff(env) || settings.modulesOff.includes("mail")) return null;
  return {
    ai: settings.mailClientAi,
    share: settings.mailClientShare,
    serial: settings.mailClientSerial,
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

// What the browser needs (bootstrap `instance.mailClient`, modules/api/api.ts):
// null while the mail client is off or not for this person. The type lives in
// modules/shared/types.ts, so the bootstrap names it without an upward edge.
export type { MailClientBoot };
export async function mailClientBoot(user: Pick<Identity, "demo" | "twoFactorSetup" | "apiScope">): Promise<MailClientBoot | null> {
  if (!mailClientAllowedFor(user)) return null;
  const settings = await instanceSettings();
  const policy = mailClientPolicyOf(settings);
  if (!policy) return null;
  return { relay: MAIL_RELAY_PATH, ai: policy.ai, share: policy.share, serial: policy.serial, oauth: policy.oauth, connections: policy.connections, dailyMb: settings.mailRelayDailyMb };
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
