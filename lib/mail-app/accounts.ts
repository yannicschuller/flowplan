// What the mail vault holds once decrypted (docs/specs/mail.md "Vault"):
// the person's mail accounts with their sign-in, and the settings that
// carry personal data (senders whose images load, recent addresses). Only
// ever in the browser's memory; the server stores it encrypted
// (lib/mail-vault.ts). Settings without personal data that must work while
// the vault is locked (auto-lock) live in lib/mail-app/prefs.ts. Pure, for
// tests/mail-app.test.ts.
import { UNIFIED } from "./route";
import { normalizeCollapsedFolders, type CollapsedFolders } from "./sidebar-folders";
import { emptyOrganise, normalizeOrganise, type OrganiseState } from "./organise";

export type MailAuth =
  | { kind: "password"; password: string }
  // OAuth with Microsoft (PKCE in the browser, lib/mail/oauth.ts): the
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
  // Website icons beside the messages of these accounts (#1903, account
  // ids, shared mailboxes included). The server only learns that there is
  // one (VaultPut.icons, lib/mail-vault-server.ts).
  iconAccounts: string[];
  // Folders that stay visible while an account is collapsed in the sidebar
  // (#1911, by account id, shared mailboxes included;
  // lib/mail-app/sidebar-folders.ts). No entry: only the inbox.
  collapsedFolders: CollapsedFolders;
};

// A text snippet ("Textbaustein"), inserted in the editor with "/" and its
// name or from the picker. With a subject it is a mail template
// ("Vorlage", #1441): inserting it also fills an empty subject, and serial
// mail starts from it. Text and subject may hold placeholders from a
// record ({First name}, {Company|there}, lib/mail-app/placeholders.ts).
export type MailSnippet = { id: string; name: string; text: string; subject?: string };

// Addresses one wrote to, for the autocomplete (lib/mail-app/addresses.ts).
export type RecentAddress = { address: string; name: string; at: number; count: number };

export type MailVaultContents = {
  v: 1;
  accounts: MailAccount[];
  settings: MailSettings;
  recents: RecentAddress[];
  snippets: MailSnippet[];
  // Filter rules, mails to send later, snoozed mails and follow-up
  // reminders (lib/mail-app/organise.ts).
  organise: OrganiseState;
};

export const DEFAULT_SETTINGS: MailSettings = { remoteSenders: [], aiNoticeSkip: false, markReadOnOpen: true, undoSeconds: 5, notify: false, contactsDatabase: null, iconAccounts: [], collapsedFolders: {} };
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

export const emptyContents = (): MailVaultContents => ({ v: 1, accounts: [], settings: { ...DEFAULT_SETTINGS, iconAccounts: [], collapsedFolders: {} }, recents: [], snippets: [], organise: emptyOrganise() });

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

const text = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : "");
const HOST = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/i;
export const validHost = (host: string) => HOST.test(host.trim());
export const validEmail = (email: string) => /^[^\s@<>()",;]{1,64}@[^\s@<>()",;]{1,253}$/.test(email.trim()) && validHost(email.trim().split("@")[1] ?? "");

// The aliases typed in the account dialog (one per line, or with commas):
// lower case, without doubles and the main address; what isn't an address
// comes back as `invalid`.
export function parseAliases(input: string, email: string): { aliases: string[]; invalid: string[] } {
  const main = email.trim().toLowerCase();
  const entries = [...new Set(input.split(/[\s,;]+/).filter(Boolean).map((x) => x.toLowerCase()))].filter((x) => x !== main);
  return { aliases: entries.filter(validEmail).slice(0, MAX_ALIASES), invalid: entries.filter((x) => !validEmail(x)) };
}

// One account as this version understands it (also a shared mailbox's,
// lib/mail-shares.ts), or null.
export function normalizeAccount(raw: unknown): MailAccount | null {
  if (!raw || typeof raw !== "object") return null;
  const a = raw as Record<string, unknown>;
  const imap = a.imap as Record<string, unknown> | undefined;
  const smtp = a.smtp as Record<string, unknown> | undefined;
  const auth = a.auth as Record<string, unknown> | undefined;
  if (typeof a.id !== "string" || !/^[a-z0-9]{1,32}$/.test(a.id) || a.id === UNIFIED) return null;
  if (!imap || !smtp || !auth) return null;
  const imapHost = text(imap.host, 253),
    smtpHost = text(smtp.host, 253);
  if (!validHost(imapHost) || !validHost(smtpHost)) return null;
  if (smtp.port !== 465 && smtp.port !== 587) return null;
  let parsedAuth: MailAuth;
  if (auth.kind === "password" && typeof auth.password === "string") parsedAuth = { kind: "password", password: auth.password };
  else if (auth.kind === "oauth" && auth.provider === "microsoft" && typeof auth.refreshToken === "string")
    parsedAuth = { kind: "oauth", provider: auth.provider, refreshToken: auth.refreshToken };
  else return null;
  return {
    id: a.id,
    email: text(a.email, 320),
    name: text(a.name, 200),
    aliases: Array.isArray(a.aliases) ? parseAliases(a.aliases.filter((x) => typeof x === "string").join("\n"), text(a.email, 320)).aliases : [],
    label: text(a.label, 100),
    imap: { host: imapHost, port: 993, user: text(imap.user, 320) },
    smtp: { host: smtpHost, port: smtp.port, user: text(smtp.user, 320) },
    auth: parsedAuth,
    signature: text(a.signature, SIGNATURE_MAX),
    signatureHtml: text(a.signatureHtml, SIGNATURE_HTML_MAX),
    signaturePlacement: a.signaturePlacement === "below" ? "below" : "above",
    sentSavedByServer: a.sentSavedByServer === true,
  };
}

// The decrypted vault as this version understands it: unknown or broken
// entries are left out, missing settings take their defaults.
export function normalizeContents(raw: unknown): MailVaultContents {
  const out = emptyContents();
  if (!raw || typeof raw !== "object") return out;
  const r = raw as Record<string, unknown>;
  if (Array.isArray(r.accounts)) {
    const seen = new Set<string>();
    for (const item of r.accounts) {
      const parsed = normalizeAccount(item);
      if (parsed && !seen.has(parsed.id) && out.accounts.length < MAX_ACCOUNTS) {
        seen.add(parsed.id);
        out.accounts.push(parsed);
      }
    }
  }
  const s = (r.settings && typeof r.settings === "object" ? r.settings : {}) as Record<string, unknown>;
  out.settings = {
    remoteSenders: Array.isArray(s.remoteSenders) ? s.remoteSenders.filter((x): x is string => typeof x === "string").map((x) => x.toLowerCase()).slice(0, MAX_REMOTE_SENDERS) : [],
    aiNoticeSkip: s.aiNoticeSkip === true,
    markReadOnOpen: s.markReadOnOpen !== false,
    undoSeconds: typeof s.undoSeconds === "number" && (UNDO_CHOICES as readonly number[]).includes(s.undoSeconds) ? s.undoSeconds : DEFAULT_SETTINGS.undoSeconds,
    notify: s.notify === true,
    contactsDatabase: typeof s.contactsDatabase === "string" && /^[\w-]{1,64}$/.test(s.contactsDatabase) ? s.contactsDatabase : null,
    iconAccounts: Array.isArray(s.iconAccounts) ? [...new Set(s.iconAccounts.filter((x): x is string => typeof x === "string" && /^[a-z0-9]{1,32}$/.test(x)))].slice(0, 2 * MAX_ACCOUNTS) : [],
    collapsedFolders: normalizeCollapsedFolders(s.collapsedFolders, 2 * MAX_ACCOUNTS),
  };
  if (Array.isArray(r.recents))
    out.recents = r.recents
      .filter((x): x is RecentAddress => !!x && typeof x === "object" && typeof (x as RecentAddress).address === "string")
      .map((x) => ({ address: x.address.toLowerCase().slice(0, 320), name: text(x.name, 200), at: Number(x.at) || 0, count: Math.max(1, Number(x.count) || 1) }))
      .slice(0, MAX_RECENTS);
  if (Array.isArray(r.snippets)) {
    const seen = new Set<string>();
    for (const item of r.snippets) {
      if (!item || typeof item !== "object") continue;
      const x = item as Record<string, unknown>;
      const id = typeof x.id === "string" && /^[a-z0-9]{1,32}$/.test(x.id) ? x.id : "";
      const name = text(x.name, SNIPPET_NAME_MAX).trim();
      if (!id || !name || seen.has(id) || out.snippets.length >= MAX_SNIPPETS) continue;
      seen.add(id);
      const subject = text(x.subject, SNIPPET_SUBJECT_MAX).replace(/[\r\n]+/g, " ").trim();
      out.snippets.push(subject ? { id, name, text: text(x.text, SNIPPET_TEXT_MAX), subject } : { id, name, text: text(x.text, SNIPPET_TEXT_MAX) });
    }
  }
  out.organise = normalizeOrganise(r.organise);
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
// (components/mail/mail-compose.tsx, serial-mail-dialog.tsx).
export function senderOptions(accounts: Pick<MailAccount, "id" | "label" | "email" | "aliases">[]): { value: string; accountId: string; address: string; text: string }[] {
  return accounts.flatMap((a) =>
    senderAddresses(a).map((address) => ({ value: `${a.id} ${address}`, accountId: a.id, address, text: a.label.trim() && a.label.trim() !== address ? `${a.label.trim()} <${address}>` : address })),
  );
}
