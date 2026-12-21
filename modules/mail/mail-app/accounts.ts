// What the mail vault holds once decrypted (docs/specs/mail.md "Vault"):
// the person's mail accounts with their sign-in, and the settings that
// carry personal data (senders whose images load, recent addresses). Only
// ever in the browser's memory; the server stores it encrypted
// (modules/mail/mail-vault.ts). Settings without personal data that must work while
// the vault is locked (auto-lock) live in modules/mail/mail-app/prefs.ts. Pure, for
// tests/mail-app.test.ts.
import { z } from "zod";
import type { JsonValue } from "@/modules/shared/json-value";
import { UNIFIED } from "@/modules/shared/mail-app-route";

export type MailAuth =
  | { kind: "password"; password: string }
  // OAuth with Microsoft (PKCE in the browser, modules/mail/oauth.ts): the
  // refresh token; the access token is kept only in memory. Gmail signs in
  // with an app password.
  | { kind: "oauth"; provider: "microsoft"; refreshToken: string };

export type MailServer = { host: string; port: number; user: string };

export type MailAccount = {
  id: string;
  // The address mail is sent from, and the name shown with it.
  email: string;
  name: string;
  // A label of one's own ("Arbeit"); empty: the address.
  label: string;
  imap: MailServer & { port: 993 };
  smtp: MailServer & { port: 465 | 587 };
  auth: MailAuth;
  // Plain text added below new mails and replies.
  signature: string;
  // The provider files sent mail itself (Gmail, Microsoft 365): no copy
  // is appended to "Gesendet".
  sentSavedByServer: boolean;
};

export type MailSettings = {
  // "Bilder immer laden" for these senders (lower-case addresses).
  remoteSenders: string[];
  // The AI notice ("Diese Mail wird an den KI-Dienst … geschickt") is not
  // shown again.
  aiNoticeSkip: boolean;
  // Open = read.
  markReadOnOpen: boolean;
  // Seconds to undo a send (0: sent at once).
  undoSeconds: number;
  // Browser notifications for new mail while Flowplan is open.
  notify: boolean;
};

// Addresses one wrote to, for the autocomplete (modules/mail/mail-app/addresses.ts).
export type RecentAddress = { address: string; name: string; at: number; count: number };

export type MailVaultContents = {
  v: 1;
  accounts: MailAccount[];
  settings: MailSettings;
  recents: RecentAddress[];
};

export const DEFAULT_SETTINGS: MailSettings = { remoteSenders: [], aiNoticeSkip: false, markReadOnOpen: true, undoSeconds: 5, notify: false };
export const UNDO_CHOICES = [0, 5, 10, 20, 30] as const;
export const MAX_ACCOUNTS = 20;
export const MAX_RECENTS = 300;
export const MAX_REMOTE_SENDERS = 500;
export const SIGNATURE_MAX = 2000;

export const emptyContents = (): MailVaultContents => ({ v: 1, accounts: [], settings: { ...DEFAULT_SETTINGS }, recents: [] });

// A new account's id: 12 random letters and digits (never "all", the
// unified inbox's address).
export function newAccountId(random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  // Base32 (32 symbols): the low five bits of each random byte pick one,
  // every symbol equally likely – no modulo bias.
  const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
  let id = "";
  while (id.length !== 12 || id === UNIFIED) id = Array.from(random(12), (byte) => alphabet[byte & 31]).join("");
  return id;
}

const text = (max: number) => z.string().catch("").transform((value) => value.slice(0, max));
const HOST = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/i;
export const validHost = (host: string) => HOST.test(host.trim());
export const validEmail = (email: string) => /^[^\s@<>()",;]{1,64}@[^\s@<>()",;]{1,253}$/.test(email.trim()) && validHost(email.trim().split("@")[1] ?? "");

// The entries of a list that parse; anything else is left out (a list that
// is no list: none).
const kept = <T>(entry: z.ZodType<T>) =>
  z
    .array(z.unknown())
    .catch([])
    .transform((items) =>
      items.flatMap((item) => {
        const parsed = entry.safeParse(item);
        return parsed.success ? [parsed.data] : [];
      }),
    );

const host = text(253).refine(validHost);
const mailAuth = z.union([
  z.object({ kind: z.literal("password"), password: z.string() }).transform(({ password }): MailAuth => ({ kind: "password", password })),
  z
    .object({ kind: z.literal("oauth"), provider: z.literal("microsoft"), refreshToken: z.string() })
    .transform(({ provider, refreshToken }): MailAuth => ({ kind: "oauth", provider, refreshToken })),
]);
const mailAccount = z
  .object({
    id: z
      .string()
      .regex(/^[a-z0-9]{1,32}$/)
      .refine((id) => id !== UNIFIED),
    imap: z.object({ host, user: text(320) }),
    smtp: z.object({ host, port: z.union([z.literal(465), z.literal(587)]), user: text(320) }),
    auth: mailAuth,
    email: text(320),
    name: text(200),
    label: text(100),
    signature: text(SIGNATURE_MAX),
    sentSavedByServer: z.boolean().catch(false),
  })
  .transform(
    (a): MailAccount => ({
      id: a.id,
      email: a.email,
      name: a.name,
      label: a.label,
      imap: { host: a.imap.host, port: 993, user: a.imap.user },
      smtp: { host: a.smtp.host, port: a.smtp.port, user: a.smtp.user },
      auth: a.auth,
      signature: a.signature,
      sentSavedByServer: a.sentSavedByServer,
    }),
  );

// One account as this version understands it (also a shared mailbox's,
// modules/mail/mail-shares.ts), or null.
export function normalizeAccount(raw: JsonValue): MailAccount | null {
  return mailAccount.safeParse(raw).data ?? null;
}

const mailSettings = z
  .object({
    remoteSenders: kept(z.string()).transform((senders) => senders.map((x) => x.toLowerCase()).slice(0, MAX_REMOTE_SENDERS)),
    aiNoticeSkip: z.boolean().catch(false),
    markReadOnOpen: z.boolean().catch(true),
    undoSeconds: z
      .number()
      .refine((seconds) => (UNDO_CHOICES as readonly number[]).includes(seconds))
      .catch(DEFAULT_SETTINGS.undoSeconds),
    notify: z.boolean().catch(false),
  })
  .catch(() => ({ ...DEFAULT_SETTINGS, remoteSenders: [] }));
const recentAddress = z
  .looseObject({ address: z.string(), name: text(200), at: z.unknown().optional(), count: z.unknown().optional() })
  .transform((x): RecentAddress => ({ address: x.address.toLowerCase().slice(0, 320), name: x.name, at: Number(x.at) || 0, count: Math.max(1, Number(x.count) || 1) }));
const vaultContents = z.object({ accounts: kept(mailAccount), settings: mailSettings, recents: kept(recentAddress) }).catch(() => ({ accounts: [], settings: { ...DEFAULT_SETTINGS }, recents: [] }));

// The decrypted vault as this version understands it: unknown or broken
// entries are left out, missing settings take their defaults.
export function normalizeContents(raw: JsonValue): MailVaultContents {
  const parsed = vaultContents.parse(raw);
  const out = emptyContents();
  const seen = new Set<string>();
  for (const account of parsed.accounts) {
    if (!seen.has(account.id) && out.accounts.length < MAX_ACCOUNTS) {
      seen.add(account.id);
      out.accounts.push(account);
    }
  }
  out.settings = parsed.settings;
  out.recents = parsed.recents.slice(0, MAX_RECENTS);
  return out;
}

// How an account is called in lists: its own label, else the address.
export const accountLabel = (a: Pick<MailAccount, "label" | "email">) => a.label.trim() || a.email;

// The addresses that are "me" (reply to all leaves them out).
export const ownAddresses = (accounts: Pick<MailAccount, "email">[]) => accounts.map((a) => a.email.toLowerCase());
