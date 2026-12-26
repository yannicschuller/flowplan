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
import { emptyOrganise, normalizeOrganise, type OrganiseState } from "./organise";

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
  // More addresses of the same mailbox to send from (aliases, lower case);
  // the sign-in stays the account's.
  aliases: string[];
  // A label of one's own ("Arbeit"); empty: the address.
  label: string;
  imap: MailServer & { port: 993 };
  smtp: MailServer & { port: 465 | 587 };
  auth: MailAuth;
  // Plain text added to new mails, replies and forwards (for an HTML
  // signature its text, written by the account dialog).
  signature: string;
  // An HTML signature (sanitized when saved and again when sent): the HTML
  // part of a mail gets it in place of the text one. Empty: plain text.
  signatureHtml: string;
  // Replies and forwards: the signature right below one's own text, above
  // the quote ("above"), or at the very end ("below").
  signaturePlacement: "above" | "below";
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
  // A Flowplan database of contacts (its title and e-mail properties), or
  // null: its records suggest addresses in the editor, and an invitation's
  // attendees are matched with them.
  contactsDatabase: string | null;
};

// A text snippet ("Textbaustein"), inserted in the editor with "/" and its
// name or from the picker. With a subject it is a mail template
// ("Vorlage", #1441): inserting it also fills an empty subject, and serial
// mail starts from it. Text and subject may hold placeholders from a
// record ({First name}, {Company|there}, modules/mail/mail-app/placeholders.ts).
export type MailSnippet = { id: string; name: string; text: string; subject?: string };

// Addresses one wrote to, for the autocomplete (modules/mail/mail-app/addresses.ts).
export type RecentAddress = { address: string; name: string; at: number; count: number };

export type MailVaultContents = {
  v: 1;
  accounts: MailAccount[];
  settings: MailSettings;
  recents: RecentAddress[];
  snippets: MailSnippet[];
  // Filter rules, mails to send later, snoozed mails and follow-up
  // reminders (modules/mail/mail-app/organise.ts).
  organise: OrganiseState;
};

export const DEFAULT_SETTINGS: MailSettings = { remoteSenders: [], aiNoticeSkip: false, markReadOnOpen: true, undoSeconds: 5, notify: false, contactsDatabase: null };
export const UNDO_CHOICES = [0, 5, 10, 20, 30] as const;
export const MAX_ACCOUNTS = 20;
export const MAX_ALIASES = 30;
export const MAX_RECENTS = 300;
export const MAX_REMOTE_SENDERS = 500;
export const SIGNATURE_MAX = 2000;
export const SIGNATURE_HTML_MAX = 20_000;
export const MAX_SNIPPETS = 200;
export const SNIPPET_NAME_MAX = 80;
export const SNIPPET_TEXT_MAX = 5000;
export const SNIPPET_SUBJECT_MAX = 300;

export const emptyContents = (): MailVaultContents => ({ v: 1, accounts: [], settings: { ...DEFAULT_SETTINGS }, recents: [], snippets: [], organise: emptyOrganise() });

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

// The aliases typed in the account dialog (one per line, or with commas):
// lower case, without doubles and the main address; what isn't an address
// comes back as `invalid`.
export function parseAliases(input: string, email: string) {
  const main = email.trim().toLowerCase();
  const entries = [...new Set(input.split(/[\s,;]+/).filter(Boolean).map((x) => x.toLowerCase()))].filter((x) => x !== main);
  return { aliases: entries.filter(validEmail).slice(0, MAX_ALIASES), invalid: entries.filter((x) => !validEmail(x)) };
}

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
    aliases: kept(z.string()),
    label: text(100),
    signature: text(SIGNATURE_MAX),
    signatureHtml: text(SIGNATURE_HTML_MAX),
    signaturePlacement: z.enum(["above", "below"]).catch("above"),
    sentSavedByServer: z.boolean().catch(false),
  })
  .transform(
    (a): MailAccount => ({
      id: a.id,
      email: a.email,
      name: a.name,
      aliases: parseAliases(a.aliases.join("\n"), a.email).aliases,
      label: a.label,
      imap: { host: a.imap.host, port: 993, user: a.imap.user },
      smtp: { host: a.smtp.host, port: a.smtp.port, user: a.smtp.user },
      auth: a.auth,
      signature: a.signature,
      signatureHtml: a.signatureHtml,
      signaturePlacement: a.signaturePlacement,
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
      .refine((seconds) => UNDO_CHOICES.some((choice) => choice === seconds))
      .catch(DEFAULT_SETTINGS.undoSeconds),
    notify: z.boolean().catch(false),
    contactsDatabase: z.string().regex(/^[\w-]{1,64}$/).nullable().catch(null),
  })
  .catch(() => ({ ...DEFAULT_SETTINGS, remoteSenders: [] }));
const recentAddress = z
  .looseObject({ address: z.string(), name: text(200), at: z.unknown().optional(), count: z.unknown().optional() })
  .transform((x): RecentAddress => ({ address: x.address.toLowerCase().slice(0, 320), name: x.name, at: Number(x.at) || 0, count: Math.max(1, Number(x.count) || 1) }));
const mailSnippet = z
  .object({ id: z.string().regex(/^[a-z0-9]{1,32}$/), name: text(SNIPPET_NAME_MAX).transform((name) => name.trim()).refine((name) => !!name), text: text(SNIPPET_TEXT_MAX), subject: text(SNIPPET_SUBJECT_MAX) })
  .transform((x): MailSnippet => {
    const subject = x.subject.replace(/[\r\n]+/g, " ").trim();
    return { id: x.id, name: x.name, text: x.text, ...(!!subject && { subject }) };
  });
const vaultContents = z
  .object({ accounts: kept(mailAccount), settings: mailSettings, recents: kept(recentAddress), snippets: kept(mailSnippet), organise: z.json().optional().catch(undefined) })
  .catch(() => ({ accounts: [], settings: { ...DEFAULT_SETTINGS }, recents: [], snippets: [], organise: undefined }));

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
  const names = new Set<string>();
  for (const snippet of parsed.snippets) {
    if (names.has(snippet.id) || out.snippets.length >= MAX_SNIPPETS) continue;
    names.add(snippet.id);
    out.snippets.push(snippet);
  }
  out.organise = normalizeOrganise(parsed.organise);
  return out;
}

// How an account is called in lists: its own label, else the address.
export const accountLabel = (a: Pick<MailAccount, "label" | "email">) => a.label.trim() || a.email;

// The addresses that are "me" (reply to all leaves them out).
export const ownAddresses = (accounts: Pick<MailAccount, "email" | "aliases">[]) => accounts.flatMap((a) => senderAddresses(a).map((x) => x.toLowerCase()));

// The addresses an account sends from: its own first, then the aliases.
export const senderAddresses = (a: Pick<MailAccount, "email" | "aliases">) => [a.email, ...a.aliases];

// The sender for `wanted`: that address when the account (still) has it,
// else its own.
export const senderAddress = (a: Pick<MailAccount, "email" | "aliases">, wanted?: string | null) =>
  senderAddresses(a).find((x) => x.toLowerCase() === wanted?.toLowerCase()) ?? a.email;

// The address of the account a mail was sent to (or, one's own mail, from):
// an answer goes out from it. Nothing of the account in it (Bcc, a mailing
// list): the account's own.
export function addressedTo(a: Pick<MailAccount, "email" | "aliases">, mail: { from: { address: string } | null; to: { address: string }[]; cc: { address: string }[] }): string {
  const own = senderAddresses(a).map((x) => x.toLowerCase());
  const hit = [...(mail.from ? [mail.from] : []), ...mail.to, ...mail.cc].find((x) => own.includes(x.address.toLowerCase()));
  return senderAddress(a, hit?.address);
}

// "Von" with every sender of every account: value and text of the options
// (modules/mail/ui/mail-compose.tsx, serial-mail-dialog.tsx).
export function senderOptions(accounts: Pick<MailAccount, "id" | "label" | "email" | "aliases">[]): { value: string; accountId: string; address: string; text: string }[] {
  return accounts.flatMap((a) =>
    senderAddresses(a).map((address) => ({ value: `${a.id} ${address}`, accountId: a.id, address, text: a.label.trim() && a.label.trim() !== address ? `${a.label.trim()} <${address}>` : address })),
  );
}
