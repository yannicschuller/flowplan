// A mail card in a page (docs/specs/mail.md "Mail cards"): a block that shows
// a mail's subject, sender, date and – only when the person inserting it
// chose so – a short excerpt. That is stored like any page content, visible
// to everyone who may read the page. The reference to the mail names the
// account by its random id and the folder and the Message-ID only as
// hashes, so it tells no more than the card shows; people who have the
// mailbox (their own or a shared one) find the mail by it in their browser
// (modules/mail/ui/runtime.ts openCard). Shared by the editor, the server's
// append (app/api/mail/card/handler.ts), the schema and the Markdown export.
// Pure; the hash uses WebCrypto (browser and Node).

import { z } from "zod";

export type MailCardAttrs = {
  // The account's id in the mail vault or shared mailbox (random letters).
  account: string;
  // Hashes (16 hex digits) of the folder's path and the Message-ID.
  folder: string;
  message: string;
  uid: number;
  subject: string;
  from: string;
  // ISO date of the mail.
  date: string;
  // Optional, chosen by the person inserting it; empty: none.
  excerpt: string;
};

// The attributes as they come: from the editor, an element or a request.
type RawMailCard = {
  readonly account?: unknown;
  readonly folder?: unknown;
  readonly message?: unknown;
  readonly uid?: unknown;
  readonly subject?: unknown;
  readonly from?: unknown;
  readonly date?: unknown;
  readonly excerpt?: unknown;
};

export const MAIL_CARD_SUBJECT_MAX = 300;
export const MAIL_CARD_FROM_MAX = 400;
export const MAIL_CARD_EXCERPT_MAX = 280;

const ACCOUNT = /^[a-z0-9]{1,32}$/;
const HASH = /^[0-9a-f]{16}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;
const CONTROLS = new RegExp(String.raw`[\u0000-\u001f\u007f]+`, "g");
const storedText = z.string().catch("");
const oneLine = (value: string, max: number) =>
  value
    .replace(CONTROLS, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

// The attributes as stored, or null when the reference is unusable.
export function mailCardAttrs(raw: RawMailCard | null | undefined): MailCardAttrs | null {
  if (!raw) return null;
  const account = String(raw.account ?? "");
  const folder = String(raw.folder ?? "");
  const message = String(raw.message ?? "");
  const uid = Number(raw.uid);
  if (!ACCOUNT.test(account) || !HASH.test(folder) || (message && !HASH.test(message))) return null;
  if (!Number.isInteger(uid) || uid < 1 || uid > 0xffffffff) return null;
  const date = String(raw.date ?? "");
  return {
    account,
    folder,
    message,
    uid,
    subject: oneLine(storedText.parse(raw.subject), MAIL_CARD_SUBJECT_MAX),
    from: oneLine(storedText.parse(raw.from), MAIL_CARD_FROM_MAX),
    date: ISO.test(date) && !Number.isNaN(Date.parse(date)) ? new Date(date).toISOString() : "",
    excerpt: oneLine(storedText.parse(raw.excerpt), MAIL_CARD_EXCERPT_MAX),
  };
}

// From a <div data-mail-card> (pasted, loaded, appended by the server).
export function mailCardFromElement(el: { getAttribute(name: string): string | null }): MailCardAttrs | null {
  return mailCardAttrs({
    account: el.getAttribute("data-mail-card"),
    folder: el.getAttribute("data-mail-folder"),
    message: el.getAttribute("data-mail-message") ?? "",
    uid: el.getAttribute("data-mail-uid"),
    subject: el.getAttribute("data-mail-subject"),
    from: el.getAttribute("data-mail-from"),
    date: el.getAttribute("data-mail-date"),
    excerpt: el.getAttribute("data-mail-excerpt"),
  });
}

export const mailCardDataAttributes = (a: MailCardAttrs) => ({
  "data-mail-card": a.account,
  "data-mail-folder": a.folder,
  "data-mail-message": a.message,
  "data-mail-uid": String(a.uid),
  "data-mail-subject": a.subject,
  "data-mail-from": a.from,
  "data-mail-date": a.date,
  "data-mail-excerpt": a.excerpt,
});

// The date as the card and the export show it (UTC: the same for everyone
// who reads the stored page; the editor shows it in the reader's zone).
export const mailCardDate = (iso: string) => (iso ? `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC` : "");

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// The card as HTML: what the server appends to a page and the clipboard
// carries (pasted into the editor, it becomes the block again).
export function mailCardHtml(a: MailCardAttrs, labels: { noSubject: string; note?: string }): string {
  const attrs = Object.entries(mailCardDataAttributes(a))
    .map(([k, v]) => `${k}="${escapeHtml(v)}"`)
    .join(" ");
  const meta = [a.from, mailCardDate(a.date)].filter(Boolean).join(" · ");
  return `<div class="mail-card" ${attrs}><strong>${escapeHtml(a.subject || labels.noSubject)}</strong><span>${escapeHtml(meta)}</span>${a.excerpt ? `<p>${escapeHtml(a.excerpt)}</p>` : ""}${labels.note ? `<small>${escapeHtml(labels.note)}</small>` : ""}</div>`;
}

const markdownEscape = (text: string) => text.replace(/([\\`*_{}[\]<>#|])/g, "\\$1");
// Markdown: a quote with subject, sender and date (and the excerpt).
export function mailCardMarkdown(a: MailCardAttrs, labels: { mail: string; noSubject: string; from: string; date: string }): string {
  const lines = [`> **${markdownEscape(`${labels.mail}: ${a.subject || labels.noSubject}`)}**`];
  const meta = [a.from ? `${labels.from}: ${markdownEscape(a.from)}` : "", a.date ? `${labels.date}: ${mailCardDate(a.date)}` : ""].filter(Boolean).join(" · ");
  if (meta) lines.push(`> ${meta}`);
  if (a.excerpt) lines.push(">", `> ${markdownEscape(a.excerpt)}`);
  return lines.join("\n");
}

// The hashes of the reference: SHA-256 over the account id and the value,
// the first 16 hex digits. Bound to the account, so the same folder name in
// two accounts gives two hashes.
export async function mailCardHash(account: string, kind: "folder" | "message", value: string): Promise<string> {
  const bytes = new TextEncoder().encode(`flowplan:mail:card:v1\u0000${account}\u0000${kind}\u0000${value}`);
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest.slice(0, 8), (b) => b.toString(16).padStart(2, "0")).join("");
}

// The pieces the browser has when inserting: builds the stored attributes.
export async function mailCardFor(input: {
  account: string;
  folder: string;
  uid: number;
  messageId: string | null;
  subject: string;
  from: string;
  date: Date | null;
  excerpt: string | null;
}): Promise<MailCardAttrs> {
  const attrs = mailCardAttrs({
    account: input.account,
    folder: await mailCardHash(input.account, "folder", input.folder),
    message: input.messageId ? await mailCardHash(input.account, "message", input.messageId.trim()) : "",
    uid: input.uid,
    subject: input.subject,
    from: input.from,
    date: input.date && !Number.isNaN(input.date.getTime()) ? input.date.toISOString() : "",
    excerpt: input.excerpt ?? "",
  });
  if (!attrs) throw new Error("Invalid mail reference.");
  return attrs;
}

// A short excerpt of a mail's text, for the optional line on the card.
export function mailExcerpt(text: string, max = 200): string {
  const flat = text
    .split("\n")
    .filter((line) => !/^\s*>/.test(line))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}
