// E-mail inbound capture ("mail to inbox"): workspace owners create an
// address that turns incoming mail into pages (below a target page) or
// records (in a target database), attachments included. Mail arrives two
// ways:
//   - HTTP: a mail provider (Mailgun, Postmark, SendGrid Inbound Parse, a
//     Cloudflare Email Worker or anything posting the generic format) posts
//     to /api/inbound-mail/<token>; the token in the path authenticates, an
//     optional signing key adds an HMAC check.
//   - IMAP: with INBOUND_IMAP_* set, a worker polls one mailbox every two
//     minutes and routes mail sent to inbox+<token>@INBOUND_MAIL_DOMAIN.
// Only senders on the address's allow-list (addresses, whole domains or,
// explicitly, everyone) get in; others are logged in the audit trail and
// dropped. With "everyone" each sender has its own limits and mail without
// a passing sender check (SPF/DKIM/DMARC) waits in a review list for an
// owner (#1093). Answers of requesters to replies sent from a record come
// back as comments of that record (lib/requester-mail.ts). Each address takes at most 60 mails per hour,
// attachments count against the workspace quota and a daily budget per
// address, and a Message-ID is stored once.
import { serverError } from "./request-context";
import { pageCreatedEvent } from "./workflows/hooks";
import { emitWorkflowEvent } from "./workflows/events";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import sanitize from "sanitize-html";
import { z } from "zod";
import { all, audit, id, lockFor, one, onTransactionRollback, run, transaction, nowText } from "./db";
import { appUrl, hash, HttpError } from "./auth";
import { pageRole } from "./permissions";
import { createPage } from "./seed";
import { cleanHtml, storedDocument } from "./document-server";
import { replaceRowDocument } from "./row-documents";
import { rowCreated } from "./automations";
import { emitWebhook } from "./webhooks";
import { enforceQuota } from "./instance-ops";
import { takeAnonymousBudget } from "./anonymous-budget";
import { sanitizeFileName, stripLocation, verifiedMime } from "./upload-safety";
import { openSecret, sealSecret } from "./secret-box";
import { claimOnce } from "./replay-guard";
import { contentLocale, ct, withContentLocale } from "./content-locale";
import { localeTag } from "./i18n";
import { withClock } from "./clock-pref";
import { deviceZone, userClockHours } from "./user-clock";
import { userLocale } from "./user-locale";
import { addresses, parseHeaders, parseMime, parseDate, type MimeAttachment } from "./mime-parse";
import { ImapClient, type ImapOptions } from "./imap";
import type { Field, Identity, Page } from "./types";
import { mapAsync } from "./each-async";
import { mailVerdict, sendgridVerdict, type MailVerdict } from "./mail-auth";
import { leaderDuty } from "./cluster/leader";
import { workersPaused } from "./instance-read-only";
import { publishUpload } from "./storage";
import { withDefaults } from "./field-defaults";
import { ruledFields } from "./field-access";

export const INBOUND_MAILS_PER_HOUR = 60;
export const INBOUND_FILE_BYTES = 10 * 1024 * 1024;
export const INBOUND_TOTAL_BYTES = 25 * 1024 * 1024;
export const INBOUND_MAX_ATTACHMENTS = 20;
// The request as a whole: attachments plus base64 and form overhead.
export const INBOUND_REQUEST_BYTES = 40 * 1024 * 1024;
const MAX_ADDRESSES = 50;
const MAX_SENDERS = 100;
const HOUR = 3_600_000;

export type InboundMail = {
  from: string;
  to: string[];
  subject: string;
  text: string;
  html: string;
  messageId: string;
  date: Date | null;
  attachments: MimeAttachment[];
  // The sender check of the receiving server or provider (lib/mail-auth.ts).
  auth?: MailVerdict;
  // Threading (#1093, lib/requester-mail.ts): "<id@host>" values.
  inReplyTo?: string;
  references?: string[];
};
type AddressRow = {
  id: string;
  workspace_id: string;
  page_id: string;
  label: string;
  token: string;
  secret: string;
  senders: string;
  created_by: string;
  created_at: number;
  last_received_at: number | null;
  last_error: string | null;
  received: number;
  // Replies to requesters (#1093): on, and the database's e-mail property
  // that takes the sender's address.
  replies?: number;
  requester_field?: string | null;
  // 1: replies also to addresses typed in by hand (owners decide).
  replies_unknown?: number;
};
// "Everyone" in an allow-list (#1093): per-sender limits, the sender check
// and the review list instead of the list.
export const EVERYONE = "*";

/* ---------- Addresses ---------- */

// 32 characters of a–z and 0–9 (160 bits): safe in a URL and in the local
// part of an e-mail address, which some servers lower-case.
const ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";
export function newInboundToken() {
  const bytes = randomBytes(32);
  return Array.from(bytes, (b) => ALPHABET[b & 31]).join("");
}
export const inboundDomain = () => (process.env.INBOUND_MAIL_DOMAIN || "").trim().toLowerCase();
export const imapConfigured = () => !!(process.env.INBOUND_IMAP_HOST && process.env.INBOUND_IMAP_USER);
// inbox+<token>@domain; the local part before "+" comes from the IMAP user.
export function inboundEmail(token: string) {
  const domain = inboundDomain();
  if (!domain) return "";
  const user = (process.env.INBOUND_IMAP_USER || "inbox").split("@")[0] || "inbox";
  return `${user}+${token}@${domain}`;
}
export const inboundWebhookUrl = (token: string) => `${appUrl().replace(/\/$/, "")}/api/inbound-mail/${token}`;

async function requireOwner(user: Identity, workspaceId: string) {
  if (user.demo) throw new HttpError(403, "In der Demo nicht verfügbar.");
  const member = await one<{ role: string }>("SELECT role FROM members WHERE workspace_id=? AND user_id=?", workspaceId, user.id);
  if (member?.role !== "owner") throw new HttpError(403, "Nur Eigentümer verwalten E-Mail-Eingänge.");
}

// "Example.org", "@example.org" or "ada@example.org", lower case.
export function normalizeSender(value: string) {
  const v = value.trim().toLowerCase().replace(/^@/, "");
  if (!v) return "";
  if (v === EVERYONE) return EVERYONE;
  if (/^[^\s@<>"]+@[a-z0-9.-]+\.[a-z0-9-]+$/.test(v) || /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(v)) return v;
  throw new HttpError(400, "Ungültiger Absender in der Liste.");
}
export function senderAllowed(senders: string[], from: string) {
  const address = from.trim().toLowerCase();
  const at = address.lastIndexOf("@");
  if (at <= 0) return false;
  const domain = address.slice(at + 1);
  return senders.some((s) => (s.includes("@") ? s === address : s === domain));
}
export const everyoneAllowed = (senders: string[]) => senders.includes(EVERYONE);

// A workflow page as target: the mail starts its e-mail trigger (#168).
const targetKinds = new Set(["document", "database", "workflow"]);
async function checkTarget(user: Identity, workspaceId: string, pageId: string) {
  const page = await one<Page>("SELECT * FROM pages WHERE id=?", pageId);
  if (!page || page.deleted_at || page.workspace_id !== workspaceId) throw new HttpError(404, "Seite nicht gefunden.");
  if (!targetKinds.has(page.kind) || page.synced || page.journal_date)
    throw new HttpError(400, "E-Mails landen nur unter einer Seite oder in einer Datenbank – oder bei einem Workflow.");
  const role = await pageRole(user, page);
  if (role !== "editor" && role !== "owner") throw new HttpError(403, "Keine Berechtigung für diese Seite.");
  return page;
}

const saveSchema = z.object({
  workspaceId: z.uuid(),
  id: z.uuid().optional(),
  pageId: z.uuid(),
  label: z.string().trim().max(100).default(""),
  senders: z.array(z.string().max(254)).max(MAX_SENDERS),
  // A new signing key; "" removes it, undefined keeps it.
  secret: z.string().max(500).optional(),
  // Replies to requesters (#1093): database targets only; the requester
  // property (an e-mail property; empty: found or created by name).
  replies: z.boolean().optional(),
  requesterField: z.string().max(100).nullable().optional(),
  // "Antworten auch an neu eingetragene Adressen": replies also to
  // addresses nobody saw write in (off by default).
  repliesUnknown: z.boolean().optional(),
});

export async function saveInboundAddress(user: Identity, raw: unknown) {
  const input = saveSchema.parse(raw);
  await requireOwner(user, input.workspaceId);
  const target = await checkTarget(user, input.workspaceId, input.pageId);
  const senders = [...new Set(input.senders.map(normalizeSender).filter(Boolean))];
  if (!senders.length) throw new HttpError(400, "Bitte mindestens einen erlaubten Absender angeben.");
  const now = Date.now();
  const existing = input.id ? await one<AddressRow>("SELECT * FROM inbound_addresses WHERE id=? AND workspace_id=?", input.id, input.workspaceId) : undefined;
  if (input.id && !existing) throw new HttpError(404, "E-Mail-Eingang nicht gefunden.");
  // Replies to requesters (#1093): only into a database; its requester
  // property is chosen, found or created now.
  const replies = input.replies ?? (existing ? !!existing.replies : false);
  if (replies && target.kind !== "database") throw new HttpError(400, "Antworten an Anfragende gibt es nur für E-Mail-Eingänge in eine Datenbank.");
  const { ensureRequesterField } = await import("./requester-mail");
  const requesterField = replies
    ? await ensureRequesterField(target.id, input.requesterField !== undefined ? input.requesterField : existing?.page_id === target.id ? existing.requester_field : null)
    : (existing?.page_id === target.id ? existing.requester_field ?? null : null);
  const repliesUnknown = replies && (input.repliesUnknown ?? (existing ? !!existing.replies_unknown : false));
  if (existing) {
    const secret = input.secret === undefined ? existing.secret : input.secret ? sealSecret(input.secret, `inbound:${existing.id}`) : "";
    await run(
      "UPDATE inbound_addresses SET page_id=?,label=?,senders=?,secret=?,replies=?,requester_field=?,replies_unknown=? WHERE id=?",
      input.pageId,
      input.label,
      JSON.stringify(senders),
      secret,
      replies ? 1 : 0,
      requesterField,
      repliesUnknown ? 1 : 0,
      existing.id,
    );
    await audit(user.id, "inbound.update", existing.id, `${everyoneAllowed(senders) ? "everyone" : "list"}${replies ? ", replies" : ""}${repliesUnknown ? ", unknown addresses" : ""}`);
    return { id: existing.id };
  }
  // In the command's transaction: one workspace's new addresses are counted one at a time.
  await lockFor(`inbound-addresses:${input.workspaceId}`);
  if (Number((await one<{ n: number }>("SELECT COUNT(*) n FROM inbound_addresses WHERE workspace_id=?", input.workspaceId))?.n) >= MAX_ADDRESSES)
    throw new HttpError(409, "Höchstens 50 E-Mail-Eingänge pro Arbeitsbereich.");
  const addressId = id();
  await run(
    "INSERT INTO inbound_addresses(id,workspace_id,page_id,label,token,secret,senders,created_by,created_at,replies,requester_field,replies_unknown) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
    addressId,
    input.workspaceId,
    input.pageId,
    input.label,
    newInboundToken(),
    input.secret ? sealSecret(input.secret, `inbound:${addressId}`) : "",
    JSON.stringify(senders),
    user.id,
    now,
    replies ? 1 : 0,
    requesterField,
    repliesUnknown ? 1 : 0,
  );
  await audit(user.id, "inbound.create", addressId, repliesUnknown ? "unknown addresses" : undefined);
  return { id: addressId };
}

const refSchema = z.object({ workspaceId: z.uuid(), id: z.uuid() });
async function ownedAddress(user: Identity, raw: unknown) {
  const input = refSchema.parse(raw);
  await requireOwner(user, input.workspaceId);
  const row = await one<AddressRow>("SELECT * FROM inbound_addresses WHERE id=? AND workspace_id=?", input.id, input.workspaceId);
  if (!row) throw new HttpError(404, "E-Mail-Eingang nicht gefunden.");
  return row;
}
// A new token: the old address and webhook URL stop working at once.
export async function rotateInboundToken(user: Identity, raw: unknown) {
  const row = await ownedAddress(user, raw);
  const token = newInboundToken();
  await run("UPDATE inbound_addresses SET token=? WHERE id=?", token, row.id);
  await audit(user.id, "inbound.rotate", row.id);
  return { id: row.id, token };
}
export async function deleteInboundAddress(user: Identity, raw: unknown) {
  const row = await ownedAddress(user, raw);
  await run("DELETE FROM inbound_addresses WHERE id=?", row.id);
  await audit(user.id, "inbound.delete", row.id);
  return { ok: true as const };
}

export async function listInboundAddresses(user: Identity, workspaceId: string) {
  await requireOwner(user, workspaceId);
  const rows = await all<AddressRow & { title: string | null; kind: string | null; deleted_at: string | null; fields: string | null }>(
    "SELECT a.*,p.title,p.kind,p.deleted_at,d.fields FROM inbound_addresses a LEFT JOIN pages p ON p.id=a.page_id LEFT JOIN databases d ON d.page_id=a.page_id WHERE a.workspace_id=? ORDER BY a.created_at",
    workspaceId,
  );
  const { reviewList } = await import("./requester-mail");
  const { mailConfig } = await import("./mail");
  return {
    imap: imapConfigured(),
    domain: inboundDomain(),
    // Replies to requesters need outgoing mail and the inbound domain.
    replyMail: !!mailConfig() && !!inboundDomain(),
    addresses: await mapAsync(rows, async (r) => ({
      id: r.id,
      label: r.label,
      pageId: r.page_id,
      target: { title: r.title || "", kind: r.kind || "document", deleted: !!r.deleted_at },
      senders: JSON.parse(r.senders) as string[],
      signed: !!r.secret,
      token: r.token,
      webhookUrl: inboundWebhookUrl(r.token),
      email: inboundEmail(r.token),
      createdAt: r.created_at,
      lastReceivedAt: r.last_received_at,
      lastError: r.last_error,
      received: r.received,
      everyone: everyoneAllowed(JSON.parse(r.senders) as string[]),
      replies: !!r.replies,
      requesterFieldId: r.requester_field || null,
      repliesUnknown: !!r.replies && !!r.replies_unknown,
      requesterField: r.requester_field
        ? ((JSON.parse(r.fields || "[]") as Field[]).find((f) => f.id === r.requester_field && f.type === "email")?.name ?? null)
        : null,
      // Database targets: their e-mail properties, to choose the requester's.
      emailFields: (JSON.parse(r.fields || "[]") as Field[]).filter((f) => f.type === "email").map((f) => ({ id: f.id, name: f.name })),
      review: await reviewList(r.id),
    })),
  };
}

export async function inboundAddressByToken(token: string) {
  if (!/^[a-z0-9]{32,64}$/.test(token)) return undefined;
  return await one<AddressRow>("SELECT * FROM inbound_addresses WHERE token=?", token);
}

/* ---------- Signatures ---------- */

const sameHex = (expected: string, actual: string) => {
  const a = Buffer.from(expected, "utf8"),
    b = Buffer.from(actual.trim().toLowerCase(), "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
};
export type SignatureFields = { timestamp: string; token: string; signature: string };
// With a signing key, a delivery needs either X-Flowplan-Signature
// (sha256=HMAC of the raw body, like Flowplan's own webhooks) or Mailgun's
// signature fields (HMAC of timestamp + token, at most 15 minutes old, each
// token once – lib/replay-guard.ts).
export async function verifyInboundSignature(
  address: Pick<AddressRow, "id" | "secret">,
  body: Buffer,
  header: string | null,
  fields?: SignatureFields,
  now = Date.now(),
) {
  if (!address.secret) return;
  let key: string;
  try {
    key = openSecret(address.secret, `inbound:${address.id}`);
  } catch {
    throw new HttpError(401, "Signatur ungültig.");
  }
  const sent = (header || "").replace(/^sha256=/i, "");
  if (sent && sameHex(createHmac("sha256", key).update(body).digest("hex"), sent)) return;
  if (fields?.signature && /^\d+$/.test(fields.timestamp) && Math.abs(now / 1000 - Number(fields.timestamp)) < 900) {
    if (sameHex(createHmac("sha256", key).update(fields.timestamp + fields.token).digest("hex"), fields.signature)) {
      // Mailgun signs timestamp and token, not the mail: a token is good
      // once, for as long as its signature is valid. Mailgun's own retry
      // carries the same mail and passes.
      const fingerprint = createHash("sha256").update(body).digest("hex");
      const ttl = Math.max(900_000, Number(fields.timestamp) * 1000 + 900_000 - now);
      if ((await claimOnce(`mailgun:${address.id}:${fields.token}`, fingerprint, ttl, now)) !== "other") return;
    }
  }
  throw new HttpError(401, "Signatur ungültig.");
}

/* ---------- Provider formats ---------- */

const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
const list = (v: unknown): string[] => (Array.isArray(v) ? v.flatMap((x) => addresses(str(x))) : addresses(str(v)));
const fromBase64 = (v: unknown) => Buffer.from(str(v), "base64");
const cid = (v: unknown) => str(v).trim().replace(/^<|>$/g, "");
const toAttachment = (filename: string, contentType: string, data: Buffer, contentId = "", inline = false): MimeAttachment => ({
  filename: filename || "attachment",
  contentType: (contentType || "application/octet-stream").split(";")[0].trim().toLowerCase(),
  data,
  contentId,
  inline: inline || !!contentId,
});
// In-Reply-To and References as "<id@host>" values (at most 30).
export function threadingIds(inReplyTo: unknown, references: unknown) {
  const ids = (v: unknown) => (Array.isArray(v) ? v.map(str).join(" ") : str(v)).match(/<[^\s<>]{1,500}>/g) || [];
  const reply = ids(inReplyTo)[0];
  const refs = ids(references).slice(-30);
  return { ...(reply ? { inReplyTo: reply } : {}), ...(refs.length ? { references: refs } : {}) };
}
function fromMime(raw: Buffer | string): InboundMail {
  const m = parseMime(raw);
  return {
    from: m.from,
    to: [...m.to, ...m.cc, ...envelopeRecipients(m.headers)],
    subject: m.subject,
    text: m.text,
    html: m.html,
    messageId: m.messageId,
    date: m.date,
    attachments: m.attachments,
    auth: mailVerdict(m.headers, m.from),
    ...threadingIds(m.headers.get("in-reply-to"), m.headers.get("references")),
  };
}
function envelopeRecipients(headers: Map<string, string[]>) {
  return ["delivered-to", "x-original-to", "envelope-to", "x-envelope-to"].flatMap((name) => (headers.get(name) || []).flatMap(addresses));
}

// Postmark inbound JSON.
function postmark(b: Record<string, unknown>): InboundMail {
  const headers = Array.isArray(b.Headers) ? (b.Headers as { Name?: string; Value?: string }[]) : [];
  const head = (name: string) => headers.find((h) => str(h.Name).toLowerCase() === name)?.Value || "";
  const full = (v: unknown) => (Array.isArray(v) ? (v as { Email?: string }[]).map((x) => str(x.Email).toLowerCase()).filter(Boolean) : []);
  const from = str((b.FromFull as { Email?: string } | undefined)?.Email).toLowerCase() || addresses(str(b.From))[0] || "";
  return {
    auth: mailVerdict(headers.map((h) => [str(h.Name), str(h.Value)] as [string, string]), from),
    from,
    to: [...(full(b.ToFull).length ? full(b.ToFull) : list(b.To)), ...full(b.CcFull), ...list(b.OriginalRecipient)],
    subject: str(b.Subject),
    text: str(b.TextBody),
    html: str(b.HtmlBody),
    messageId: cid(head("message-id")) || str(b.MessageID),
    date: parseDate(str(b.Date)),
    ...threadingIds(head("in-reply-to"), head("references")),
    attachments: (Array.isArray(b.Attachments) ? (b.Attachments as Record<string, unknown>[]) : []).map((a) =>
      toAttachment(str(a.Name), str(a.ContentType), fromBase64(a.Content), cid(a.ContentID)),
    ),
  };
}
// The generic JSON format (also what a Cloudflare Email Worker can send):
// either `raw` (the whole message, as text or base64 in `rawBase64`) or the
// parsed fields.
function genericJson(b: Record<string, unknown>): InboundMail {
  if (typeof b.raw === "string" && b.raw) return fromMime(b.raw);
  if (typeof b.rawBase64 === "string" && b.rawBase64) return fromMime(fromBase64(b.rawBase64));
  const from = addresses(str(b.from))[0] || "";
  return {
    auth: typeof b.authenticationResults === "string" ? mailVerdict([["authentication-results", b.authenticationResults]], from) : "unknown",
    from,
    to: [...list(b.to), ...list(b.cc)],
    subject: str(b.subject),
    text: str(b.text),
    html: str(b.html),
    messageId: cid(b.messageId ?? b["message-id"] ?? b.messageID),
    date: parseDate(str(b.date)),
    ...threadingIds(b.inReplyTo ?? b["in-reply-to"], b.references),
    attachments: (Array.isArray(b.attachments) ? (b.attachments as Record<string, unknown>[]) : []).map((a) =>
      toAttachment(str(a.filename ?? a.name), str(a.contentType ?? a.type), fromBase64(a.content ?? a.data), cid(a.contentId ?? a.cid), a.inline === true),
    ),
  };
}

async function fileData(value: FormDataEntryValue | null) {
  return value && typeof value !== "string" ? Buffer.from(await value.arrayBuffer()) : null;
}
const formText = (form: FormData, ...names: string[]) => {
  for (const name of names) {
    const v = form.get(name);
    if (typeof v === "string" && v) return v;
  }
  return "";
};
// Mailgun "store and notify"/forward: body-plain, body-html, attachment-N,
// content-id-map; body-mime for the MIME route.
async function mailgun(form: FormData): Promise<InboundMail> {
  const mime = formText(form, "body-mime");
  if (mime) return fromMime(mime);
  let headers: [string, string][] = [];
  try {
    headers = JSON.parse(formText(form, "message-headers") || "[]");
  } catch {
    headers = [];
  }
  const head = (name: string) => headers.find((h) => Array.isArray(h) && str(h[0]).toLowerCase() === name)?.[1] || "";
  let cidMap: Record<string, string> = {};
  try {
    cidMap = JSON.parse(formText(form, "content-id-map") || "{}");
  } catch {
    cidMap = {};
  }
  const byField = new Map(Object.entries(cidMap).map(([c, field]) => [field, cid(c)]));
  const attachments: MimeAttachment[] = [];
  for (const [name, value] of form.entries()) {
    if (!/^attachment-\d+$/.test(name) || typeof value === "string") continue;
    attachments.push(toAttachment(value.name, value.type, Buffer.from(await value.arrayBuffer()), byField.get(name) || ""));
  }
  const from = addresses(formText(form, "from", "From", "sender"))[0] || "";
  return {
    auth: mailVerdict(headers.filter((h) => Array.isArray(h)).map((h) => [str(h[0]), str(h[1])] as [string, string]), from),
    from,
    to: [...addresses(formText(form, "To", "to")), ...addresses(formText(form, "Cc", "cc")), ...addresses(formText(form, "recipient"))],
    subject: formText(form, "subject", "Subject"),
    text: formText(form, "body-plain", "stripped-text"),
    html: formText(form, "body-html", "stripped-html"),
    messageId: cid(formText(form, "Message-Id", "message-id") || head("message-id")),
    date: parseDate(formText(form, "Date", "date") || head("date")),
    ...threadingIds(formText(form, "In-Reply-To", "in-reply-to") || head("in-reply-to"), formText(form, "References", "references") || head("references")),
    attachments,
  };
}
// SendGrid Inbound Parse: from, to, subject, text, html, headers,
// attachment-info and attachmentN files; `email` in raw mode.
async function sendgrid(form: FormData): Promise<InboundMail> {
  const raw = formText(form, "email");
  if (raw) return fromMime(raw);
  const headers = parseHeaders(formText(form, "headers"));
  let info: Record<string, { filename?: string; name?: string; type?: string; "content-id"?: string }> = {};
  try {
    info = JSON.parse(formText(form, "attachment-info") || "{}");
  } catch {
    info = {};
  }
  let envelope: { to?: string[] } = {};
  try {
    envelope = JSON.parse(formText(form, "envelope") || "{}");
  } catch {
    envelope = {};
  }
  const attachments: MimeAttachment[] = [];
  for (const [name, value] of form.entries()) {
    if (!/^attachment\d+$/.test(name) || typeof value === "string") continue;
    const meta = info[name] || {};
    attachments.push(
      toAttachment(meta.filename || meta.name || value.name, meta.type || value.type, Buffer.from(await value.arrayBuffer()), cid(meta["content-id"])),
    );
  }
  const from = addresses(formText(form, "from"))[0] || "";
  return {
    auth: headers.get("authentication-results")?.length ? mailVerdict(headers, from) : sendgridVerdict(formText(form, "SPF"), formText(form, "dkim"), from),
    from,
    to: [...addresses(formText(form, "to")), ...addresses(formText(form, "cc")), ...(envelope.to || []).flatMap((t) => addresses(str(t)))],
    subject: formText(form, "subject"),
    text: formText(form, "text"),
    html: formText(form, "html"),
    messageId: cid(headers.get("message-id")?.[0]),
    date: parseDate(headers.get("date")?.[0] || ""),
    ...threadingIds(headers.get("in-reply-to"), headers.get("references")),
    attachments,
  };
}
async function genericForm(form: FormData): Promise<InboundMail> {
  const raw = formText(form, "raw");
  if (raw) return fromMime(raw);
  const attachments: MimeAttachment[] = [];
  for (const [, value] of form.entries()) {
    if (typeof value === "string") continue;
    attachments.push(toAttachment(value.name, value.type, (await fileData(value))!));
  }
  return {
    from: addresses(formText(form, "from"))[0] || "",
    to: [...addresses(formText(form, "to")), ...addresses(formText(form, "cc"))],
    subject: formText(form, "subject"),
    text: formText(form, "text"),
    html: formText(form, "html"),
    messageId: cid(formText(form, "messageId", "message-id")),
    date: parseDate(formText(form, "date")),
    ...threadingIds(formText(form, "inReplyTo", "in-reply-to"), formText(form, "references")),
    attachments,
  };
}

export type InboundPayload = { mail: InboundMail; provider: string; signature?: SignatureFields };
// Turns a provider's POST into one mail. The format is recognised from the
// content type and the field names.
export async function parseInboundPayload(contentType: string, body: Buffer): Promise<InboundPayload> {
  const type = contentType.split(";")[0].trim().toLowerCase();
  if (type === "message/rfc822" || type === "text/plain") return { mail: fromMime(body), provider: "mime" };
  if (type === "application/json" || type.endsWith("+json")) {
    let b: unknown;
    try {
      b = JSON.parse(body.toString("utf8"));
    } catch {
      throw new HttpError(400, "Ungültige Anfrage.");
    }
    if (!b || typeof b !== "object" || Array.isArray(b)) throw new HttpError(400, "Ungültige Anfrage.");
    const o = b as Record<string, unknown>;
    if ("FromFull" in o || "TextBody" in o || "HtmlBody" in o || "MessageID" in o) return { mail: postmark(o), provider: "postmark" };
    return { mail: genericJson(o), provider: "generic" };
  }
  if (type === "multipart/form-data" || type === "application/x-www-form-urlencoded") {
    let form: FormData;
    try {
      form = await new Response(new Uint8Array(body), { headers: { "content-type": contentType } }).formData();
    } catch {
      throw new HttpError(400, "Ungültige Anfrage.");
    }
    const signature = form.get("signature")
      ? { timestamp: formText(form, "timestamp"), token: formText(form, "token"), signature: formText(form, "signature") }
      : undefined;
    if (form.has("body-plain") || form.has("body-html") || form.has("body-mime") || form.has("recipient") || form.has("attachment-count"))
      return { mail: await mailgun(form), provider: "mailgun", signature };
    if (form.has("envelope") || form.has("attachment-info") || form.has("email") || form.has("charsets"))
      return { mail: await sendgrid(form), provider: "sendgrid", signature };
    return { mail: await genericForm(form), provider: "generic", signature };
  }
  throw new HttpError(415, "Format nicht unterstützt.");
}

/* ---------- Content ---------- */

const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const textHtml = (text: string) =>
  text
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`)
    .join("");

// Mail HTML is foreign content: structure and links stay; scripts, styles,
// forms and frames go, and images only remain when they are attachments of
// this mail (cid:), never remote (no tracking pixels).
export function mailBodyHtml(html: string, inlineFiles: Map<string, string>) {
  return sanitize(html, {
    allowedTags: ["p", "br", "div", "span", "b", "strong", "i", "em", "u", "s", "a", "ul", "ol", "li", "blockquote", "pre", "code", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "table", "thead", "tbody", "tr", "td", "th", "img"],
    allowedAttributes: { a: ["href"], img: ["src", "alt"], td: ["colspan", "rowspan"], th: ["colspan", "rowspan"] },
    allowedSchemes: ["http", "https", "mailto"],
    allowedSchemesByTag: { img: [] },
    allowProtocolRelative: false,
    nonTextTags: ["script", "style", "textarea", "option", "noscript", "title", "head", "template"],
    transformTags: {
      img: (tagName, attribs) => {
        const src = (attribs.src || "").trim();
        const file = /^cid:/i.test(src) ? inlineFiles.get(src.slice(4).replace(/^<|>$/g, "").toLowerCase()) : undefined;
        const kept: Record<string, string> = file ? { src: file, alt: attribs.alt || "" } : {};
        return { tagName, attribs: kept };
      },
      a: (tagName, attribs) => ({ tagName, attribs: (attribs.href ? { href: attribs.href } : {}) as Record<string, string> }),
    },
    // allowedSchemesByTag has no relative paths; /api/files/… is added
    // after the scheme check through the transform, so filter here.
    exclusiveFilter: (frame) => frame.tag === "img" && !/^\/api\/files\/[a-f0-9-]+$/.test(frame.attribs.src || ""),
  });
}

/* ---------- Receiving ---------- */

export type ReceiveResult =
  | { status: "stored"; pageId: string; rowId?: string; commentId?: string; files: number; skipped: string[] }
  | { status: "duplicate" }
  // Held back for an owner (#1093): "auth" the sender check did not pass
  // (everyone addresses) or failed (answers), "requester" an answer from
  // someone else than the record's requester(s).
  | { status: "review"; reason: "auth" | "requester" }
  | { status: "rejected"; reason: "sender" | "rate" };

async function creatorIdentity(userId: string): Promise<Identity | null> {
  const user = await one<{ id: string; subject: string; name: string; email: string; disabled: number }>(
    "SELECT id,subject,name,email,disabled FROM users WHERE id=?",
    userId,
  );
  if (!user || user.disabled) return null;
  return { ...user, groups: [], isAdmin: false } as unknown as Identity;
}
async function noteError(addressId: string, message: string) {
  await run("UPDATE inbound_addresses SET last_error=? WHERE id=?", message.slice(0, 300), addressId);
}
// A mail above INBOUND_REQUEST_BYTES is never read: the list of addresses
// says that one was there, and from whom where that is known.
export const noteTooLarge = (addressId: string, from = "") =>
  noteError(addressId, from ? `E-Mail von ${from.slice(0, 200)} nicht angenommen: größer als 40 MB.` : "E-Mail nicht angenommen: größer als 40 MB.");

// Counted on its own, before the work: refused and rejected mail count too.
async function takeRate(addressId: string, now: number) {
  await run("DELETE FROM inbound_deliveries WHERE at<?", now - HOUR);
  const n = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM inbound_deliveries WHERE address_id=? AND at>?", addressId, now - HOUR))?.n || 0);
  if (n >= INBOUND_MAILS_PER_HOUR) throw new HttpError(429, "Zu viele E-Mails an diese Adresse. Bitte später erneut versuchen.");
  await run("INSERT INTO inbound_deliveries(address_id,at) VALUES(?,?)", addressId, now);
}

const sqlTime = (date: Date) => date.toISOString().slice(0, 19).replace("T", " ");

// `via`: "imap" when the mail came from the own mailbox (its server's
// verdict counts), else "http" – a provider's verdict only counts when the
// delivery itself was signed (the address has a signing key).
export async function receiveInboundMail(token: string, mail: InboundMail, now = Date.now(), via: "http" | "imap" = "http"): Promise<ReceiveResult> {
  const address = await inboundAddressByToken(token);
  if (!address) throw new HttpError(404, "E-Mail-Eingang nicht gefunden.");
  // No request of a reader here: what the server writes into the record or
  // page is in the language of the person whose address it is.
  return await withContentLocale(await userLocale(address.created_by), () => receiveFor(address, mail, now, via));
}
async function receiveFor(address: AddressRow, mail: InboundMail, now: number, via: "http" | "imap"): Promise<ReceiveResult> {
  await takeRate(address.id, now);
  const from = (mail.from || "").trim().toLowerCase();
  const messageId = (mail.messageId || "").trim().slice(0, 500) || `sha256:${hash([from, mail.subject, mail.date?.toISOString() || "", mail.text, mail.html].join("\n"))}`;
  // The sender check counts for mail from the own mailbox, or a delivery
  // signed with the address's key; otherwise it says nothing.
  const verdict: MailVerdict = via === "imap" || address.secret ? (mail.auth ?? "unknown") : "unknown";
  const requester = await import("./requester-mail");
  // An answer to a reply sent from a record (#1093): to its Reply-To, or
  // naming one of its Message-IDs. Not subject to the allow-list – the
  // requester's address and the sender check decide.
  const answer = await requester.matchAnswer(address.workspace_id, mail);
  if (answer) {
    if (await one("SELECT 1 FROM inbound_messages WHERE address_id=? AND message_id=?", address.id, messageId)) return { status: "duplicate" };
    const held = await requester.answerVerdict(answer.row, answer.thread.page_id, from, verdict);
    if (held) {
      await transaction(async () => {
        await requester.holdForReview(address, mail, from, messageId, held, answer.row.id, now);
      });
      return { status: "review", reason: held };
    }
    try {
      return await transaction(async () => await storeAnswerMail(address, answer, mail, from, messageId, now));
    } catch (error) {
      if (error instanceof HttpError) await noteError(address.id, error.message);
      throw error;
    }
  }
  const senders = JSON.parse(address.senders) as string[];
  const listed = senderAllowed(senders, from);
  const everyone = !listed && everyoneAllowed(senders) && /^[^\s@]+@[^\s@]+$/.test(from);
  if (!listed && !everyone) {
    // Logged, not stored.
    await audit(address.created_by, "inbound.rejected", address.id, `sender: ${from.slice(0, 254) || "?"}`);
    await noteError(address.id, `Absender abgelehnt: ${from.slice(0, 254) || "?"}`);
    return { status: "rejected", reason: "sender" };
  }
  if (await one("SELECT 1 FROM inbound_messages WHERE address_id=? AND message_id=?", address.id, messageId)) return { status: "duplicate" };
  if (everyone) {
    // Per sender (by hash): beyond the limits the mail is dropped; nothing
    // about the sender is kept.
    if (!(await requester.takeSenderRate(address.id, from, now))) {
      await audit(address.created_by, "inbound.rejected", address.id, "sender limit");
      return { status: "rejected", reason: "rate" };
    }
    // Without a passing sender check: into the review list.
    if (verdict !== "pass") {
      await transaction(async () => {
        await requester.holdForReview(address, mail, from, messageId, "auth", null, now);
      });
      return { status: "review", reason: "auth" };
    }
  }
  return await deliverMail(address, mail, from, messageId, verdict, now);
}

// Files the mail or a workflow keeps.
async function deliverMail(address: AddressRow, mail: InboundMail, from: string, messageId: string, verdict: MailVerdict, now: number, skipped: string[] = []): Promise<ReceiveResult> {
  try {
    const target = await one<{ kind: string }>("SELECT kind FROM pages WHERE id=?", address.page_id);
    if (target?.kind === "workflow") return await transaction(async () => await workflowMail(address, mail, from, messageId, verdict, now));
    return await transaction(async () => await storeMail(address, mail, from, messageId, now, skipped));
  } catch (error) {
    if (error instanceof HttpError) await noteError(address.id, error.message);
    throw error;
  }
}

// Attachments: at most 20, 10 MB each, 25 MB together; the rest is named
// instead. Counted against the workspace quota and the address's budget.
async function keepAttachments(address: AddressRow, attachments: MimeAttachment[], now: number) {
  const skipped: string[] = [];
  const kept: (MimeAttachment & { mime: string })[] = [];
  let total = 0;
  for (const a of attachments) {
    const name = sanitizeFileName(a.filename, "Anhang");
    if (kept.length >= INBOUND_MAX_ATTACHMENTS || a.data.length > INBOUND_FILE_BYTES || total + a.data.length > INBOUND_TOTAL_BYTES || !a.data.length) {
      skipped.push(name);
      continue;
    }
    const mime = verifiedMime(a.contentType, a.data);
    const data = stripLocation(a.data, mime);
    total += data.length;
    kept.push({ ...a, filename: name, data, mime });
  }
  if (total) {
    await enforceQuota(address.workspace_id, total);
    await takeAnonymousBudget(`mail:${address.token}`, total, undefined, now);
  }
  return { kept, skipped };
}
async function storeFiles(pageId: string, kept: (MimeAttachment & { mime: string })[]) {
  const dir = resolve(process.env.FLOWPLAN_DATA_DIR || "./data", "uploads");
  if (kept.length) mkdirSync(dir, { recursive: true });
  return await mapAsync(kept, async (a) => {
    const fid = id(),
      path = resolve(dir, fid);
    writeFileSync(path, a.data);
    onTransactionRollback(() => unlinkSync(path));
    await publishUpload(fid);
    await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fid, pageId, a.filename, a.mime, a.data.length, null);
    return { ...a, fid, url: `/api/files/${fid}` };
  });
}

// A requester's answer (#1093): a comment of the record, attachments as
// its files (the database's uploads, under the same quotas).
async function storeAnswerMail(
  address: AddressRow,
  answer: NonNullable<Awaited<ReturnType<typeof import("./requester-mail").matchAnswer>>>,
  mail: InboundMail,
  from: string,
  messageId: string,
  now: number,
  skippedBefore: string[] = [],
): Promise<ReceiveResult> {
  const { storeAnswer } = await import("./requester-mail");
  const page = await one<Page>("SELECT * FROM pages WHERE id=?", answer.thread.page_id);
  if (!page || page.deleted_at || page.locked) throw new HttpError(409, "Das Ziel dieses E-Mail-Eingangs ist nicht mehr beschreibbar.");
  // Inline images of a reply are mostly signatures and quoted logos: kept
  // as files like the others, within the limits.
  const { kept, skipped } = await keepAttachments(address, mail.attachments.slice(0, 10), now);
  const stored = await storeFiles(page.id, kept);
  const allSkipped = [...skippedBefore, ...skipped, ...mail.attachments.slice(10).map((a) => sanitizeFileName(a.filename, "Anhang"))];
  const commentId = await storeAnswer({
    address,
    thread: answer.thread,
    row: answer.row,
    mail,
    from,
    messageId,
    files: stored.map((a) => ({ url: a.url, filename: a.filename, mime: a.mime, size: a.data.length })),
    skipped: allSkipped,
    now,
  });
  await run("INSERT INTO inbound_messages(address_id,message_id,page_id,row_id,received_at) VALUES(?,?,?,?,?)", address.id, messageId, page.id, answer.row.id, now);
  await run("UPDATE inbound_addresses SET last_received_at=?,last_error=NULL,received=received+1 WHERE id=?", now, address.id);
  return { status: "stored", pageId: page.id, rowId: answer.row.id, commentId, files: stored.length, skipped: allSkipped };
}

/* ---------- The review list (#1093) ---------- */

const reviewSchema = z.object({ workspaceId: z.uuid(), id: z.uuid(), review: z.uuid(), decision: z.enum(["approve", "reject"]) });
// An owner approves a held-back mail (it is filed as if it had passed: a
// new record or page, or the answer as a comment of its record) or rejects
// it (gone, nothing kept).
export async function decideInboundReview(user: Identity, raw: unknown) {
  const input = reviewSchema.parse(raw);
  const address = await ownedAddress(user, { workspaceId: input.workspaceId, id: input.id });
  const held = await one<{ id: string; row_id: string | null; message_id: string; payload: string; received_at: number }>(
    "SELECT id,row_id,message_id,payload,received_at FROM inbound_review WHERE id=? AND address_id=?",
    input.review,
    address.id,
  );
  if (!held) throw new HttpError(404, "Diese E-Mail ist nicht mehr in der Prüfliste.");
  await run("DELETE FROM inbound_review WHERE id=?", held.id);
  if (input.decision === "reject") {
    await audit(user.id, "inbound.review.reject", address.id);
    return { ok: true as const, status: "rejected" as const };
  }
  const requester = await import("./requester-mail");
  const mail = requester.reviewMail(held.payload);
  const now = Date.now();
  await audit(user.id, "inbound.review.approve", address.id);
  if (await one("SELECT 1 FROM inbound_messages WHERE address_id=? AND message_id=?", address.id, held.message_id)) return { ok: true as const, status: "duplicate" as const };
  if (held.row_id) {
    const row = await one<import("./types").Row>("SELECT * FROM rows WHERE id=?", held.row_id);
    const thread = row ? await one<Parameters<typeof requester.storeAnswer>[0]["thread"]>("SELECT * FROM requester_threads WHERE row_id=?", row.id) : undefined;
    if (!row || !thread || thread.page_id !== row.page_id) throw new HttpError(409, "Der Eintrag dieser Antwort ist nicht mehr da.");
    const result = await storeAnswerMail(address, { thread, row }, mail, mail.from, held.message_id, now, mail.skipped);
    return { ok: true as const, ...result };
  }
  const result = await deliverMail(address, mail, mail.from, held.message_id, "unknown", now, mail.skipped);
  return { ok: true as const, ...result };
}

// When the mail was sent, in the zone of the person's device (else the
// server's). The zone is named: others read the record as well.
async function mailDate(date: Date, userId: string) {
  const locale = contentLocale();
  const options = withClock({ year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" }, await userClockHours(userId, locale));
  return new Intl.DateTimeFormat(localeTag(locale), { ...options, timeZone: (await deviceZone(userId)) ?? undefined, timeZoneName: "short" }).format(date);
}
async function storeMail(address: AddressRow, mail: InboundMail, from: string, messageId: string, now: number, skippedBefore: string[] = []): Promise<ReceiveResult> {
  const user = await creatorIdentity(address.created_by);
  const target = await one<Page>("SELECT * FROM pages WHERE id=?", address.page_id);
  // The address acts with the rights of the person who created it.
  const role = user && target && !target.deleted_at ? (await pageRole(user, target)) : null;
  if (!user || !target || target.deleted_at || target.locked || (role !== "editor" && role !== "owner"))
    throw new HttpError(409, "Das Ziel dieses E-Mail-Eingangs ist nicht mehr beschreibbar.");
  // Attachments within the limits; the rest is named in the text instead.
  const { kept, skipped: over } = await keepAttachments(address, mail.attachments, now);
  const skipped = [...skippedBefore, ...over];
  const database = target.kind === "database";
  const subject = mail.subject.replace(/\s+/g, " ").trim();
  const title = (subject || ct(`E-Mail von ${from}`, `E-mail from ${from}`)).slice(0, 300);
  const fields: Field[] = database
    ? JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", target.id))?.fields || "[]")
    : [];
  const filesField = fields.find((f) => f.type === "files");
  // Replies to requesters (#1093): the sender goes into the requester
  // property; otherwise into the first e-mail property, as before.
  const requesterField = database && address.replies ? fields.find((f) => f.id === address.requester_field && f.type === "email") : undefined;
  const emailField = requesterField || fields.find((f) => f.type === "email");
  const owner = database ? target.id : (await createPage(target.workspace_id, target.space_id, user.id, title, "document", target.id));
  // Files go where the new content lives: the new page, or the database.
  const stored = await storeFiles(owner, kept);
  const inlineFiles = new Map(
    stored.filter((a) => a.contentId && a.mime.startsWith("image/")).map((a) => [a.contentId.toLowerCase(), a.url]),
  );
  let body = mail.html.trim() ? mailBodyHtml(mail.html, inlineFiles) : textHtml(mail.text);
  if (!body.replace(/<[^>]*>/g, "").trim() && !/<img/.test(body) && mail.text.trim()) body = textHtml(mail.text);
  const used = new Set([...body.matchAll(/\/api\/files\/([a-f0-9-]+)/g)].map((m) => `/api/files/${m[1]}`));
  // Attachments the text does not show: as a list below it, or in the
  // files property of the database.
  const rest = stored.filter((a) => !used.has(a.url));
  const listed = database && filesField ? [] : rest;
  const date = mail.date && mail.date.getTime() <= now ? mail.date : new Date(now);
  const meta = `<p><strong>${esc(ct("Von", "From"))}:</strong> ${esc(from)}<br><strong>${esc(ct("Datum", "Date"))}:</strong> ${esc(await mailDate(date, user.id))}</p>`;
  const attachmentsHtml = listed.length
    ? `<hr><p><strong>${esc(ct("Anhänge", "Attachments"))}</strong></p>` +
      listed.map((a) => (a.mime.startsWith("image/") ? `<p><img src="${a.url}" alt="${esc(a.filename)}"></p>` : `<p><a href="${a.url}">${esc(a.filename)}</a></p>`)).join("")
    : "";
  const skippedHtml = skipped.length
    ? `<p><em>${esc(ct("Nicht übernommene Anhänge (zu groß oder zu viele)", "Attachments not kept (too large or too many)"))}: ${esc(skipped.join(", "))}</em></p>`
    : "";
  const html = meta + body + attachmentsHtml + skippedHtml;
  let rowId: string | undefined;
  if (database) {
    rowId = id();
    const cells: Record<string, unknown> = { [fields[0]?.id || "title"]: title };
    if (emailField && from) cells[emailField.id] = from;
    if (filesField && rest.length) cells[filesField.id] = rest.map((a) => a.url);
    await run(
      "INSERT INTO rows(id,page_id,cells,position,created_at,created_by,updated_by) VALUES(?,?,?,?,?,?,?)",
      rowId,
      target.id,
      // Properties without a value get their default (#411).
      JSON.stringify(withDefaults(await ruledFields(user, target, fields), cells, { creator: user.id, now })),
      now,
      sqlTime(date),
      user.id,
      user.id,
    );
    await replaceRowDocument(rowId, html, user.id);
    await run("UPDATE pages SET updated_at=? WHERE id=?", nowText(), target.id);
    await rowCreated(user, target, rowId);
    // The record's reply token right away (#1093): answers find it.
    // The sender has written to this address: known for replies.
    if (requesterField && from) {
      const requester = await import("./requester-mail");
      await requester.ensureThread(rowId, target.id, address.id, now);
      await requester.noteKnownRequesters(rowId, target.id, address.id, requester.requesterAddresses(from), "mail", now);
    }
    const payload = { pageId: target.id, rowId, cells, source: "email" };
    await emitWebhook(target.workspace_id, "row.created", payload);
  } else {
    const stored = storedDocument(html);
    await run("UPDATE documents SET html=?,state=?,updated_at=? WHERE page_id=?", stored.html, stored.state, nowText(), owner);
    await emitWebhook(target.workspace_id, "page.created", { pageId: owner, title, parentId: target.id, source: "email" });
    await pageCreatedEvent(owner, user.id);
  }
  await run(
    "INSERT INTO inbound_messages(address_id,message_id,page_id,row_id,received_at) VALUES(?,?,?,?,?)",
    address.id,
    messageId,
    owner,
    rowId || null,
    now,
  );
  await run("UPDATE inbound_addresses SET last_received_at=?,last_error=NULL,received=received+1 WHERE id=?", now, address.id);
  await audit(address.created_by, "inbound.received", address.id, `${from} → ${rowId ? `row ${rowId}` : `page ${owner}`}`);
  return { status: "stored", pageId: owner, ...(rowId ? { rowId } : {}), files: stored.length, skipped };
}

// Mail to a workflow (#168, docs/specs/workflows.md §9.7): nothing is
// filed – the workflow decides. Attachments become files of the workflow
// page (against the quota); the event carries the mail and the sender
// check. The sender is never mapped to an account: runs run as the person
// the workflow runs as.
async function workflowMail(address: AddressRow, mail: InboundMail, from: string, messageId: string, verdict: MailVerdict, now: number): Promise<ReceiveResult> {
  const target = await one<Page>("SELECT * FROM pages WHERE id=?", address.page_id);
  if (!target || target.deleted_at) throw new HttpError(409, "Das Ziel dieses E-Mail-Eingangs ist nicht mehr beschreibbar.");
  const { kept, skipped } = await keepAttachments(address, mail.attachments, now);
  const files = (await storeFiles(target.id, kept)).map((a) => ({ name: a.filename, size: a.data.length, mime: a.mime, file: a.fid, url: a.url }));
  const date = mail.date && mail.date.getTime() <= now ? mail.date : new Date(now);
  await emitWorkflowEvent("mail.received", {
    workspaceId: address.workspace_id,
    scopeId: address.id,
    payload: {
      workflow: target.id,
      mail: {
        from,
        to: mail.to.slice(0, 50),
        subject: mail.subject.replace(/\s+/g, " ").trim().slice(0, 500),
        text: (mail.text || "").slice(0, 50_000),
        html: mail.html ? mailBodyHtml(mail.html, new Map()).slice(0, 100_000) : "",
        date: date.toISOString(),
        messageId,
        attachments: files,
        skipped,
      },
      authenticated: verdict,
    },
    dedupeKey: `mail:${address.id}:${messageId}`.slice(0, 600),
  });
  await run("INSERT INTO inbound_messages(address_id,message_id,page_id,row_id,received_at) VALUES(?,?,?,?,?)", address.id, messageId, target.id, null, now);
  await run("UPDATE inbound_addresses SET last_received_at=?,last_error=NULL,received=received+1 WHERE id=?", now, address.id);
  await audit(address.created_by, "inbound.received", address.id, `${from} → workflow ${target.id} (${verdict})`);
  return { status: "stored", pageId: target.id, files: files.length, skipped };
}

/* ---------- IMAP ---------- */

export function imapOptionsFromEnv(): ImapOptions | null {
  const host = process.env.INBOUND_IMAP_HOST,
    user = process.env.INBOUND_IMAP_USER;
  if (!host || !user) return null;
  const tls = process.env.INBOUND_IMAP_TLS !== "false";
  return {
    host,
    port: Number(process.env.INBOUND_IMAP_PORT) || (tls ? 993 : 143),
    user,
    password: process.env.INBOUND_IMAP_PASSWORD || "",
    tls,
  };
}
// The token of inbox+<token>@… among the recipients.
export async function tokenFromRecipients(recipients: string[]) {
  for (const r of recipients) {
    const m = r.toLowerCase().match(/\+([a-z0-9]{32,64})@/);
    if (m && await inboundAddressByToken(m[1])) return m[1];
  }
  return "";
}
// The address for a mail in the shared mailbox: by its +token, else (an
// answer to inbox+<reply token>-<ticket>@…, #1093) the address of the
// record's thread.
async function tokenForMail(mail: InboundMail) {
  return (await tokenFromRecipients(mail.to)) || (await (await import("./requester-mail")).addressTokenForAnswer(mail));
}
const IMAP_BATCH = 50;
// Larger messages are not fetched; their attachments could not be kept.
const IMAP_MESSAGE_BYTES = INBOUND_REQUEST_BYTES;
// Mail an address could not take for this long is given up (marked seen).
const IMAP_DEFER_MS = 24 * HOUR;
export const INBOUND_DEFER_DROPPED = "E-Mails wurden verworfen, weil diese Adresse einen Tag lang ihr Stunden- oder Tageslimit erreicht hatte.";
// Kept in memory (one mailbox, polled by the leader): the UID the last poll
// stopped at and since when each deferred message waits. After a restart
// the poll starts from the beginning again and the day starts anew.
const imapState = globalThis as unknown as { flowplanInboundCursor?: number; flowplanInboundDeferred?: Map<number, number> };

// One poll: every unseen message is routed by its +token. Stored,
// duplicate, rejected and unroutable mail is marked as seen; a full hour
// (429) or day (413) leaves it unseen for a later round. The mail of one
// address cannot hold up the others: each poll starts after the UID the
// previous one stopped at (and wraps around), further mail of an address
// that is full is skipped within the poll, and mail that waited a day is
// given up with a note on the address.
export async function pollInboundMailbox(options = imapOptionsFromEnv(), now: () => number = Date.now) {
  if (!options) return { processed: 0 };
  // Not while the instance moves: the mail stays unseen for the new instance.
  if (await workersPaused()) return { processed: 0 };
  const client = new ImapClient(options);
  const deferred = (imapState.flowplanInboundDeferred ??= new Map());
  let processed = 0;
  try {
    await client.connect();
    await client.login();
    await client.select(process.env.INBOUND_IMAP_FOLDER || "INBOX");
    const unseen = [...new Set(await client.searchUnseen())].sort((a, b) => a - b);
    // Mail seen elsewhere in the meantime is forgotten.
    const present = new Set(unseen);
    for (const uid of deferred.keys()) if (!present.has(uid)) deferred.delete(uid);
    const cursor = imapState.flowplanInboundCursor ?? 0;
    const ordered = [...unseen.filter((u) => u > cursor), ...unseen.filter((u) => u <= cursor)];
    const full = new Map<string, string>(); // token → address id
    const batch = ordered.slice(0, IMAP_BATCH);
    const sizes = await client.messageSizes(batch);
    for (const uid of batch) {
      imapState.flowplanInboundCursor = uid;
      // Too large: not even downloaded, its address only hears of it.
      const large = (sizes.get(uid) ?? 0) > IMAP_MESSAGE_BYTES;
      const raw = large ? await client.fetchHeader(uid) : await client.fetchMessage(uid);
      if (large || !raw || raw.length > IMAP_MESSAGE_BYTES) {
        const mail = raw && fromMime(raw);
        const token = mail && (await tokenForMail(mail));
        const address = token ? await inboundAddressByToken(token) : undefined;
        if (address) await noteTooLarge(address.id, mail!.from);
        await client.markSeen(uid);
        continue;
      }
      const mail = fromMime(raw);
      const token = await tokenForMail(mail);
      if (!token) {
        await client.markSeen(uid);
        continue;
      }
      if (!full.has(token)) {
        try {
          await receiveInboundMail(token, mail, now(), "imap");
          processed++;
          deferred.delete(uid);
          await client.markSeen(uid);
          continue;
        } catch (error) {
          const status = error instanceof HttpError ? error.status : serverError(error);
          if (status === 429 || status === 413) full.set(token, (await inboundAddressByToken(token))?.id || "");
          else {
            console.error("E-Mail-Eingang fehlgeschlagen:", String((error as Error)?.message || error));
            deferred.delete(uid);
            await client.markSeen(uid);
            continue;
          }
        }
      }
      // The address is full: the mail waits, at most a day.
      const since = deferred.get(uid) ?? now();
      if (now() - since < IMAP_DEFER_MS) {
        deferred.set(uid, since);
        continue;
      }
      deferred.delete(uid);
      await client.markSeen(uid);
      const addressId = full.get(token);
      if (addressId) await noteError(addressId, INBOUND_DEFER_DROPPED);
    }
  } finally {
    await client.logout();
  }
  return { processed };
}

const runtime = globalThis as unknown as { flowplanInboundTimer?: ReturnType<typeof setInterval>; flowplanInboundBusy?: boolean };
export function startInboundMailWorker() {
  if (runtime.flowplanInboundTimer || !imapOptionsFromEnv()) return;
  const tick = () => leaderDuty("inbound-mail", round);
  const round = async () => {
    // Cluster mode: the leader only (lib/cluster/leader.ts).
    if (runtime.flowplanInboundBusy) return;
    runtime.flowplanInboundBusy = true;
    try {
      await pollInboundMailbox();
    } catch (error) {
      console.error("IMAP-Abruf fehlgeschlagen:", String((error as Error)?.message || error));
    } finally {
      runtime.flowplanInboundBusy = false;
    }
  };
  runtime.flowplanInboundTimer = setInterval(() => void tick(), 120_000);
  runtime.flowplanInboundTimer.unref();
  setTimeout(() => void tick(), 15_000).unref();
}
