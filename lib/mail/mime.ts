// Mail formats for the browser mail client: building RFC 5322 / MIME
// messages (text with HTML alternative, attachments, inline images, UTF-8
// headers as RFC 2047 encoded words, replies and forwards), parsing with
// postal-mime into a typed result, and grouping messages into threads.

import PostalMime, { decodeWords } from "postal-mime";
import { utf8 } from "./transport";

export interface MailAddress {
  name?: string;
  address: string;
}

export interface OutgoingAttachment {
  filename: string;
  contentType: string;
  content: Uint8Array;
  /** Content-ID (without angle brackets) for inline images the HTML refers to as cid:… */
  contentId?: string;
  inline?: boolean;
}

export interface OutgoingMessage {
  from: MailAddress;
  to?: MailAddress[];
  cc?: MailAddress[];
  /** Receive the message but are not written into its headers. */
  bcc?: MailAddress[];
  replyTo?: MailAddress[];
  subject: string;
  text?: string;
  html?: string;
  attachments?: OutgoingAttachment[];
  /** Message-ID of the message this answers (with angle brackets). */
  inReplyTo?: string;
  references?: string[];
  date?: Date;
  messageId?: string;
  /**
   * Serial mail (#1441): the unsubscribe address, as List-Unsubscribe with
   * one-click unsubscribing (RFC 8058, List-Unsubscribe-Post). https only.
   */
  listUnsubscribe?: string;
}

export interface BuiltMessage {
  raw: Uint8Array;
  messageId: string;
  /** SMTP envelope: the sender and every recipient (to, cc and bcc). */
  envelope: { from: string; to: string[] };
}

// ── Encoding helpers ───────────────────────────────────────────────────

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function randomHex(bytes: number): string {
  const data = new Uint8Array(bytes);
  crypto.getRandomValues(data);
  return Array.from(data, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** No line breaks in header values (header injection). */
function oneLine(value: string): string {
  return value.replace(/[\r\n]+/g, " ");
}

const isPrintableAscii = (text: string) => /^[\x20-\x7e]*$/.test(text);

/** RFC 2047 B-encoded words for non-ASCII text, each at most 75 characters, split between characters. */
export function encodeWords(text: string): string {
  const value = oneLine(text);
  if (isPrintableAscii(value)) return value;
  const words: string[] = [];
  let chunk = "";
  for (const char of value) {
    // 45 bytes of UTF-8 become 60 characters of base64: with "=?UTF-8?B?" and "?=", 72.
    if (utf8(chunk + char).length > 45) {
      words.push(chunk);
      chunk = "";
    }
    chunk += char;
  }
  if (chunk) words.push(chunk);
  return words.map((word) => `=?UTF-8?B?${bytesToBase64(utf8(word))}?=`).join(" ");
}

export { decodeWords };

/** One address for a header: Name <addr>, the name quoted or encoded as needed. */
export function formatAddress({ name, address }: MailAddress): string {
  const addr = oneLine(address).replace(/[<>\s]/g, "");
  const display = name ? oneLine(name).trim() : "";
  if (!display) return addr;
  if (!isPrintableAscii(display)) return `${encodeWords(display)} <${addr}>`;
  if (/^[A-Za-z0-9!#$%&'*+\-/=?^_`{|}~ ]+$/.test(display)) return `${display} <${addr}>`;
  return `"${display.replace(/[\\"]/g, (c) => `\\${c}`)}" <${addr}>`;
}

/** Folds a header line at spaces so lines stay under 78 characters where possible. */
function foldHeader(name: string, value: string): string {
  const words = `${name}: ${value}`.split(" ");
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    if (line && line.length + 1 + word.length > 76) {
      lines.push(line);
      line = ` ${word}`;
    } else line = line ? `${line} ${word}` : word;
  }
  lines.push(line);
  return lines.join("\r\n");
}

/** Quoted-printable (RFC 2045) of UTF-8 text, CRLF line ends, lines at most 76 characters. */
export function quotedPrintable(text: string): string {
  const lines = text.replace(/\r\n|\r/g, "\n").split("\n");
  return lines
    .map((line) => {
      const bytes = utf8(line);
      let out = "";
      let current = "";
      for (let i = 0; i < bytes.length; i++) {
        const byte = bytes[i];
        const last = i === bytes.length - 1;
        let piece: string;
        if ((byte === 0x20 || byte === 0x09) && last) piece = `=${byte.toString(16).toUpperCase().padStart(2, "0")}`;
        else if ((byte >= 0x21 && byte <= 0x7e && byte !== 0x3d) || byte === 0x20 || byte === 0x09) piece = String.fromCharCode(byte);
        else piece = `=${byte.toString(16).toUpperCase().padStart(2, "0")}`;
        // A dot alone at the start of a line is fine (SMTP dot-stuffs), "From " too.
        if (current.length + piece.length > 75) {
          out += `${current}=\r\n`;
          current = "";
        }
        current += piece;
      }
      return out + current;
    })
    .join("\r\n");
}

// A draft is built again with every save and for sending: what its
// attachments are encoded to is kept for as long as they are there.
const encoded = new WeakMap<Uint8Array, string>();
function base64Lines(bytes: Uint8Array): string {
  const known = encoded.get(bytes);
  if (known !== undefined) return known;
  const lines = (bytesToBase64(bytes).match(/.{1,76}/g) ?? []).join("\r\n");
  encoded.set(bytes, lines);
  return lines;
}

/** A MIME parameter: plain, quoted, or RFC 2231 encoded for non-ASCII. */
function param(name: string, value: string): string {
  const clean = oneLine(value);
  if (isPrintableAscii(clean)) return `${name}="${clean.replace(/[\\"]/g, (c) => `\\${c}`)}"`;
  const encoded = Array.from(utf8(clean), (b) =>
    /[A-Za-z0-9!#$&+\-.^_`|~]/.test(String.fromCharCode(b)) ? String.fromCharCode(b) : `%${b.toString(16).toUpperCase().padStart(2, "0")}`,
  ).join("");
  return `${name}*=UTF-8''${encoded}`;
}

/** RFC 5322 date, in UTC. */
export function formatDate(date: Date): string {
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${days[date.getUTCDay()]}, ${pad(date.getUTCDate())} ${months[date.getUTCMonth()]} ${date.getUTCFullYear()} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())} +0000`;
}

export function newMessageId(fromAddress: string): string {
  const domain = /@([A-Za-z0-9.\-]+)$/.exec(fromAddress)?.[1] ?? "flowplan.invalid";
  return `<${randomHex(16)}@${domain}>`;
}

/** Plain text from HTML, for the text alternative when only HTML was written.
 *  The result is plain text (the text/plain part), never HTML. A small
 *  scanner instead of regular expressions: everything between "<" and ">"
 *  is dropped, the contents of script, style and head too, and line breaks
 *  stand in for block ends. A lone "<" without ">" ends the text there. */
const BREAK_TAGS = new Set(["br", "/p", "/div", "/li", "/tr", "/h1", "/h2", "/h3", "/h4", "/h5", "/h6", "/blockquote"]);
const SKIP_TAGS = new Set(["script", "style", "head"]);
export function htmlToText(html: string): string {
  let out = "";
  let i = 0;
  let skipping: string | null = null;
  while (i < html.length) {
    const ch = html[i];
    if (ch !== "<") {
      if (!skipping) out += ch;
      i++;
      continue;
    }
    const end = html.indexOf(">", i + 1);
    if (end < 0) break;
    const name = /^\s*(\/?[a-zA-Z][a-zA-Z0-9]*)/.exec(html.slice(i + 1, end))?.[1]?.toLowerCase() ?? "";
    if (skipping) {
      if (name === `/${skipping}`) skipping = null;
    } else if (SKIP_TAGS.has(name)) skipping = name;
    else if (BREAK_TAGS.has(name)) out += "\n";
    else if (name === "li") out += "• ";
    i = end + 1;
  }
  return out
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ── Building ───────────────────────────────────────────────────────────

type Part = { headers: [string, string][]; body: string } | { headers: [string, string][]; boundary: string; parts: Part[] };

function textPart(subtype: "plain" | "html", text: string): Part {
  return {
    headers: [
      ["Content-Type", `text/${subtype}; charset=utf-8`],
      ["Content-Transfer-Encoding", "quoted-printable"],
    ],
    body: quotedPrintable(text),
  };
}

function attachmentPart(attachment: OutgoingAttachment): Part {
  const type = /^[a-z0-9!#$&^_.+\-]+\/[a-z0-9!#$&^_.+\-]+$/i.test(attachment.contentType) ? attachment.contentType.toLowerCase() : "application/octet-stream";
  const headers: [string, string][] = [
    ["Content-Type", `${type}; ${param("name", attachment.filename)}`],
    ["Content-Transfer-Encoding", "base64"],
    ["Content-Disposition", `${attachment.inline ? "inline" : "attachment"}; ${param("filename", attachment.filename)}`],
  ];
  if (attachment.contentId) headers.push(["Content-ID", `<${oneLine(attachment.contentId).replace(/[<>\s]/g, "")}>`]);
  return { headers, body: base64Lines(attachment.content) };
}

function multipart(subtype: string, parts: Part[]): Part {
  const boundary = `=_fp_${randomHex(12)}`;
  return { headers: [["Content-Type", `multipart/${subtype}; boundary="${boundary}"`]], boundary, parts };
}

function serialize(part: Part): string {
  const head = part.headers.map(([name, value]) => foldHeader(name, value)).join("\r\n");
  if ("body" in part) return `${head}\r\n\r\n${part.body}`;
  const inner = part.parts.map((child) => `--${part.boundary}\r\n${serialize(child)}\r\n`).join("");
  return `${head}\r\n\r\n${inner}--${part.boundary}--`;
}

/**
 * Builds a complete RFC 5322 message, 7-bit clean (quoted-printable and base64).
 * `keepBcc` writes the Bcc header too: only for a draft, which keeps it to be
 * sent later (never for a mail that goes out).
 */
export function buildMessage(message: OutgoingMessage, options: { keepBcc?: boolean } = {}): BuiltMessage {
  const messageId = message.messageId ?? newMessageId(message.from.address);
  const attachments = message.attachments ?? [];
  const inline = attachments.filter((a) => a.inline && a.contentId);
  const regular = attachments.filter((a) => !(a.inline && a.contentId));

  const text = message.text ?? (message.html ? htmlToText(message.html) : "");
  let body: Part = message.html ? multipart("alternative", [textPart("plain", text), textPart("html", message.html)]) : textPart("plain", text);
  if (message.html && inline.length) body = multipart("related", [body, ...inline.map(attachmentPart)]);
  if (regular.length) body = multipart("mixed", [body, ...regular.map(attachmentPart)]);

  const headers: [string, string][] = [
    ["Date", formatDate(message.date ?? new Date())],
    ["From", formatAddress(message.from)],
  ];
  const addressList = (list?: MailAddress[]) => (list ?? []).map(formatAddress).join(", ");
  if (message.to?.length) headers.push(["To", addressList(message.to)]);
  if (message.cc?.length) headers.push(["Cc", addressList(message.cc)]);
  if (options.keepBcc && message.bcc?.length) headers.push(["Bcc", addressList(message.bcc)]);
  if (message.replyTo?.length) headers.push(["Reply-To", addressList(message.replyTo)]);
  headers.push(["Subject", encodeWords(message.subject)]);
  headers.push(["Message-ID", messageId]);
  const msgId = (value: string) => oneLine(value).trim();
  if (message.inReplyTo) headers.push(["In-Reply-To", msgId(message.inReplyTo)]);
  if (message.references?.length) headers.push(["References", message.references.map(msgId).join(" ")]);
  if (message.listUnsubscribe && /^https:\/\/[^\s<>]+$/.test(message.listUnsubscribe)) {
    headers.push(["List-Unsubscribe", `<${message.listUnsubscribe}>`]);
    headers.push(["List-Unsubscribe-Post", "List-Unsubscribe=One-Click"]);
  }
  headers.push(["MIME-Version", "1.0"]);

  const raw = `${headers.map(([name, value]) => foldHeader(name, value)).join("\r\n")}\r\n${serialize(body)}\r\n`;
  const recipients = [...(message.to ?? []), ...(message.cc ?? []), ...(message.bcc ?? [])].map((a) => a.address.trim());
  return { raw: utf8(raw), messageId, envelope: { from: message.from.address.trim(), to: Array.from(new Set(recipients)) } };
}

// ── Parsing ────────────────────────────────────────────────────────────

export interface ParsedAttachment {
  filename: string | null;
  mimeType: string;
  disposition: string | null;
  /** Without angle brackets. */
  contentId: string | null;
  /** Referenced from the HTML (cid:) */
  related: boolean;
  content: Uint8Array;
}

export interface ParsedMail {
  messageId: string | null;
  inReplyTo: string | null;
  references: string[];
  subject: string;
  from: MailAddress | null;
  sender: MailAddress | null;
  to: MailAddress[];
  cc: MailAddress[];
  bcc: MailAddress[];
  replyTo: MailAddress[];
  date: Date | null;
  text: string | null;
  /** Untrusted HTML: show only after lib/mail/sanitize.ts, in a sandbox. */
  html: string | null;
  attachments: ParsedAttachment[];
  headers: { key: string; value: string }[];
  /**
   * Attachments of a large message that were not downloaded to open it
   * (lib/mail/partial.ts): fetched on demand, the whole message for a forward.
   */
  omitted?: OmittedAttachment[];
}

/** An attachment left out when a large message was opened (lib/mail/partial.ts). */
export interface OmittedAttachment {
  /** The IMAP section, e.g. "2" or "1.3". */
  section: string;
  filename: string | null;
  mimeType: string;
  /** Content-Transfer-Encoding, lower-cased. */
  encoding: string;
  /** About the size once decoded, in bytes. */
  size: number;
  /** The size as transferred, as the server gives it. */
  encodedSize: number;
}

type PmAddress = { name: string; address?: string; group?: { name: string; address: string }[] };

function flatten(list: PmAddress[] | PmAddress | undefined): MailAddress[] {
  const items = Array.isArray(list) ? list : list ? [list] : [];
  return items.flatMap((item) => (item.group ? item.group.map((member) => ({ name: member.name, address: member.address })) : item.address ? [{ name: item.name, address: item.address }] : []));
}

/** Message-IDs from a References / In-Reply-To value. */
export function messageIds(value: string | null | undefined): string[] {
  return value ? value.match(/<[^<>\s]+>/g) ?? [] : [];
}

/** Parses a raw message (postal-mime) into a typed result. */
export async function parseMessage(raw: Uint8Array | string): Promise<ParsedMail> {
  const email = await PostalMime.parse(raw, { attachmentEncoding: "arraybuffer", maxNestingDepth: 50 });
  const date = email.date ? new Date(email.date) : null;
  return {
    messageId: email.messageId ?? null,
    inReplyTo: messageIds(email.inReplyTo)[0] ?? email.inReplyTo ?? null,
    references: messageIds(email.references),
    subject: email.subject ?? "",
    from: flatten(email.from as PmAddress | undefined)[0] ?? null,
    sender: flatten(email.sender as PmAddress | undefined)[0] ?? null,
    to: flatten(email.to as PmAddress[] | undefined),
    cc: flatten(email.cc as PmAddress[] | undefined),
    bcc: flatten(email.bcc as PmAddress[] | undefined),
    replyTo: flatten(email.replyTo as PmAddress[] | undefined),
    date: date && !Number.isNaN(date.getTime()) ? date : null,
    text: email.text ?? null,
    html: email.html ?? null,
    attachments: email.attachments.map((attachment) => ({
      filename: attachment.filename,
      mimeType: attachment.mimeType,
      disposition: attachment.disposition,
      contentId: attachment.contentId ? attachment.contentId.replace(/^<|>$/g, "") : null,
      related: !!attachment.related,
      content:
        attachment.content instanceof ArrayBuffer
          ? new Uint8Array(attachment.content)
          : typeof attachment.content === "string"
            ? utf8(attachment.content)
            : attachment.content,
    })),
    headers: email.headers.map(({ key, value }) => ({ key, value })),
  };
}

// ── Replies and forwards ───────────────────────────────────────────────

const REPLY_PREFIX = /^\s*((re|aw|antw|sv|vs|r|rif|odp|réf|ref)(\[\d+\])?\s*:\s*)+/i;
const FORWARD_PREFIX = /^\s*((fwd?|wg|tr|enc|rv|i|vs|fw)(\[\d+\])?\s*:\s*)+/i;

/** The subject without Re:/Aw:/Fwd:/Wg: prefixes, for threading and replies. */
export function normalizeSubject(subject: string): string {
  let value = subject.trim();
  for (;;) {
    const next = value.replace(REPLY_PREFIX, "").replace(FORWARD_PREFIX, "").replace(/^\[[^\]]*\]\s*/, (tag) => (/^\[\d+\]/.test(tag) ? "" : tag));
    if (next === value) return value.trim();
    value = next;
  }
}

export function replySubject(subject: string): string {
  return REPLY_PREFIX.test(subject) ? subject.trim() : `Re: ${subject.trim()}`;
}

export function forwardSubject(subject: string): string {
  return `Fwd: ${subject.trim()}`;
}

/** In-Reply-To and References for an answer (RFC 5322 §3.6.4). */
export function replyThreading(original: Pick<ParsedMail, "messageId" | "references" | "inReplyTo">): { inReplyTo?: string; references: string[] } {
  if (!original.messageId) return { references: original.references };
  const parents = original.references.length ? original.references : original.inReplyTo ? [original.inReplyTo] : [];
  // Keep the first and the last references when the list grows long.
  let references = [...parents.filter((id) => id !== original.messageId), original.messageId];
  if (references.length > 20) references = [references[0], ...references.slice(-19)];
  return { inReplyTo: original.messageId, references };
}

/**
 * Who an answer goes to: Reply-To (else From); for "reply all" also the
 * other To and Cc recipients, without the user's own addresses.
 */
export function replyRecipients(original: ParsedMail, ownAddresses: string[], all: boolean): { to: MailAddress[]; cc: MailAddress[] } {
  const own = new Set(ownAddresses.map((a) => a.toLowerCase()));
  const seen = new Set<string>();
  const keep = (address: MailAddress) => {
    const key = address.address.toLowerCase();
    if (own.has(key) || seen.has(key)) return false;
    seen.add(key);
    return true;
  };
  const primary = original.replyTo.length ? original.replyTo : original.from ? [original.from] : [];
  let to = primary.filter(keep);
  // Answering one's own sent message: back to its recipients.
  if (!to.length && primary.some((a) => own.has(a.address.toLowerCase()))) to = original.to.filter(keep);
  if (!all) return { to, cc: [] };
  return { to: [...to, ...original.to.filter(keep)], cc: original.cc.filter(keep) };
}

/** The original text quoted with "> ", below an attribution line the UI words ("On …, … wrote:"). */
export function quoteText(text: string, attribution: string): string {
  const quoted = text
    .replace(/\r\n/g, "\n")
    .trimEnd()
    .split("\n")
    .map((line) => (line.startsWith(">") ? `>${line}` : `> ${line}`))
    .join("\n");
  return `\n\n${attribution}\n${quoted}\n`;
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

/** The original HTML (already sanitized by the caller) in a cite blockquote. */
export function quoteHtml(sanitizedHtml: string, attribution: string): string {
  return `<p><br></p><p>${escapeHtml(attribution)}</p><blockquote type="cite">${sanitizedHtml}</blockquote>`;
}

/** The forwarded message's header block for the body, with labels from the UI. */
export function forwardHeader(original: ParsedMail, labels: { title: string; from: string; date: string; subject: string; to: string }): string {
  const who = (list: MailAddress[]) => list.map(formatAddressPlain).join(", ");
  return [
    `\n\n-------- ${labels.title} --------`,
    `${labels.subject}: ${original.subject}`,
    `${labels.date}: ${original.date ? original.date.toUTCString() : ""}`,
    `${labels.from}: ${original.from ? formatAddressPlain(original.from) : ""}`,
    `${labels.to}: ${who(original.to)}`,
    "",
  ].join("\n");
}

function formatAddressPlain({ name, address }: MailAddress): string {
  return name ? `${name} <${address}>` : address;
}

/** The original's attachments (inline images included) to send along with a forward. */
export function forwardAttachments(original: ParsedMail): OutgoingAttachment[] {
  return original.attachments.map((attachment, index) => ({
    filename: attachment.filename ?? `attachment-${index + 1}`,
    contentType: attachment.mimeType,
    content: attachment.content,
    contentId: attachment.contentId ?? undefined,
    inline: attachment.related && !!attachment.contentId,
  }));
}

// ── Threads ────────────────────────────────────────────────────────────

export interface ThreadInput {
  id: string;
  messageId?: string | null;
  inReplyTo?: string | null;
  references?: string[] | string | null;
  subject?: string | null;
  date?: Date | number | string | null;
}

export interface Thread<T> {
  /** The id of the thread's first message. */
  id: string;
  subject: string;
  messages: T[];
  /** Time of the newest message (ms), for sorting. */
  latest: number;
}

const time = (date: ThreadInput["date"]) => (date === null || date === undefined ? 0 : new Date(date).getTime() || 0);

/**
 * Groups messages into conversations: by References and In-Reply-To first;
 * a reply ("Re: …") that names no known parent joins the thread with the
 * same normalized subject. Threads come newest first, messages oldest first.
 */
export function groupThreads<T extends ThreadInput>(messages: T[]): Thread<T>[] {
  const parent = new Map<string, string>();
  const find = (key: string): string => {
    let root = key;
    while (parent.get(root) !== root && parent.has(root)) root = parent.get(root)!;
    // Path compression.
    let node = key;
    while (node !== root) {
      const next = parent.get(node)!;
      parent.set(node, root);
      node = next;
    }
    return root;
  };
  const add = (key: string) => {
    if (!parent.has(key)) parent.set(key, key);
  };
  const union = (a: string, b: string) => {
    add(a);
    add(b);
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };

  const keyOf = (message: T) => (message.messageId ? `m:${message.messageId}` : `i:${message.id}`);
  for (const message of messages) {
    const key = keyOf(message);
    add(key);
    const refs = Array.isArray(message.references) ? message.references : messageIds(message.references ?? null);
    for (const ref of refs) union(key, `m:${ref}`);
    for (const id of messageIds(message.inReplyTo ?? null)) union(key, `m:${id}`);
  }

  // Subject fallback for replies without a known parent.
  const known = new Set(messages.filter((m) => m.messageId).map((m) => `m:${m.messageId}`));
  const bySubject = new Map<string, string>();
  const ordered = [...messages].sort((a, b) => time(a.date) - time(b.date));
  for (const message of ordered) {
    const subject = normalizeSubject(message.subject ?? "").toLowerCase();
    if (!subject) continue;
    const key = keyOf(message);
    const refs = [...(Array.isArray(message.references) ? message.references : messageIds(message.references ?? null)), ...messageIds(message.inReplyTo ?? null)];
    const linked = refs.some((ref) => known.has(`m:${ref}`));
    const isReply = REPLY_PREFIX.test(message.subject ?? "");
    const existing = bySubject.get(subject);
    if (existing && isReply && !linked) union(existing, key);
    if (!existing) bySubject.set(subject, key);
  }

  const groups = new Map<string, T[]>();
  for (const message of messages) {
    const root = find(keyOf(message));
    const group = groups.get(root);
    if (group) group.push(message);
    else groups.set(root, [message]);
  }
  const threads: Thread<T>[] = [];
  for (const group of groups.values()) {
    group.sort((a, b) => time(a.date) - time(b.date));
    threads.push({
      id: group[0].id,
      subject: normalizeSubject(group[0].subject ?? ""),
      messages: group,
      latest: Math.max(...group.map((m) => time(m.date))),
    });
  }
  return threads.sort((a, b) => b.latest - a.latest);
}
