// Replies to requesters by e-mail (#1093, part of the ticket building blocks
// of #1064). A record that came in by e-mail (lib/inbound-mail.ts) keeps the
// sender's address in an e-mail property (the address's "requester
// property"). Whoever may edit the record can write a comment as "Antwort an
// Anfragende" instead of an internal note: the comment (kind
// 'external_reply', locked like #1090) goes out from the instance's address
// (SMTP) to the requester(s) only, with
//   Reply-To   inbox+<token>-<ticket>@<INBOUND_MAIL_DOMAIN> (a per-record
//              token, 160 bits, stored with its hash for the lookup),
//   Subject    "[SD-42] <record title>" (the ticket number of #1087, else
//              a short record reference),
//   Message-ID stored per record, In-Reply-To/References to the earlier ones.
// The text, a simple HTML version and the comment's files (within
// REPLY_ATTACHMENT_BYTES) go out – never internal notes, properties or the
// names of other requesters.
//
// The requester's answer comes back to that Reply-To (or, as the second
// match, with In-Reply-To/References naming a stored Message-ID) and is
// appended as a comment of kind 'external_answer' (no author; the sender's
// address in external_from), quoted history stripped (the whole text kept in
// mail_original for "Ganze E-Mail anzeigen"), attachments as the comment's
// files under the usual quotas. An answer from anyone but the record's
// requester(s), or one the mail server's sender check failed, waits in the
// address's review list (inbound_review) for an owner.
//
// The setting "Antworten an Anfragende" is the inbound address's (owners
// decide, together with its allow-list, whether the instance writes to
// outside addresses); clearing requester addresses N days after a record is
// solved is the database's (requesterRetentionDays, its done rule).
//
// Replies go only to known addresses (requester_known, each only as a hash
// of the database and the address): one that mailed this inbound address
// (the mail that made a record or an answer to one – of this record or any
// record of the address), sent a form of the database with it, or already
// got a reply (also one sent before this rule: ongoing threads keep
// working). An address typed into the requester property by hand is
// unknown; it gets replies only when an owner switched on "Antworten auch an
// neu eingetragene Adressen" (replies_unknown), and the first one to it is
// audited (requester.reply.unknown, no address, no text).
import { createHash, timingSafeEqual } from "node:crypto";
import sanitize from "sanitize-html";
import { all, audit, id, nowText, one, run } from "./db";
import { HttpError } from "./auth";
import { ct } from "./content-locale";
import { recordTitle } from "./record-title";
import { cellText } from "./cell-text";
import { ticketId } from "./ticket-ids";
import { mailConfig, mailEscape, newMessageId, queueMail, headerSafe, dispatchMail } from "./mail";
import { instanceSettings } from "./instance-settings";
import { hiddenFieldsFor } from "./field-access";
import { pageRole } from "./permissions";
import { requireRow } from "./row-documents";
import { databaseSettings } from "./database-settings";
import { doneRule, isDone } from "./database-settings-schema";
import { commentAttachments, commentText, plainCommentContent, type CommentAttachment, type CommentNode } from "./comment-content";
import { commentRecipients } from "./comment-recipients";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationFields } from "./notification-fields";
import { emitWebhook } from "./webhooks";
import { inboundDomain, newInboundToken, type InboundMail } from "./inbound-mail";
import type { MailVerdict } from "./mail-auth";
import type { Field, Identity, Page, Row } from "./types";

// Outgoing replies: per record and hour, per person and hour.
export const REPLIES_PER_RECORD_HOUR = 10;
export const REPLIES_PER_PERSON_HOUR = 30;
// The comment's files that go along; larger ones are named in the text.
export const REPLY_ATTACHMENT_BYTES = 10 * 1024 * 1024;
// "Everyone" addresses: mails per sender (by hash) and hour / day.
export const SENDER_MAILS_PER_HOUR = 5;
export const SENDER_MAILS_PER_DAY = 20;
// The review list: kept this many days, at most so many per address, the
// stored mail (attachments base64) at most this large.
export const INBOUND_REVIEW_DAYS = 14;
export const REVIEW_MAX_PER_ADDRESS = 200;
export const REVIEW_PAYLOAD_BYTES = 8 * 1024 * 1024;
// The whole text of a received answer ("Ganze E-Mail anzeigen").
const ORIGINAL_MAX = 50_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

// The server's refusals (German; lib/i18n-errors.ts has the English).
export const REPLY_OFF = "Antworten an Anfragende sind für diesen Eintrag nicht eingeschaltet.";
export const REPLY_NO_REQUESTER = "Dieser Eintrag hat keine E-Mail-Adresse einer anfragenden Person.";
export const REPLY_NO_MAIL = "Für Antworten per E-Mail fehlt der Instanz der E-Mail-Versand (SMTP) oder die Eingangsdomain (INBOUND_MAIL_DOMAIN).";
export const REPLY_MENTIONS = "Antworten an Anfragende können keine Personen oder Seiten erwähnen – sie gehen nach außen.";
export const REPLY_TOO_MANY = "Zu viele Antworten per E-Mail in kurzer Zeit. Bitte später erneut versuchen.";
export const REPLY_RIGHTS = "Antworten an Anfragende darf nur, wer den Eintrag bearbeiten darf.";
export const REPLY_UNKNOWN =
  "Diese Adresse hat noch nicht an den E-Mail-Eingang geschrieben. Antworten gehen nur an Adressen, die geschrieben oder ein Formular der Datenbank abgeschickt haben.";

type AddressRow = { id: string; workspace_id: string; page_id: string; token: string; senders: string; created_by: string; replies: number; replies_unknown: number; requester_field: string | null; secret: string };
type Thread = { row_id: string; page_id: string; address_id: string | null; token: string | null; token_hash: string | null; solved_at: number | null; created_at: number };

const tokenHash = (token: string) => createHash("sha256").update(`requester:${token}`).digest("hex");
const fieldsOf = async (pageId: string): Promise<Field[]> =>
  JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pageId))?.fields || "[]");
const cellsOf = (row: Pick<Row, "cells">) => (typeof row.cells === "string" ? JSON.parse(row.cells) : row.cells) as Record<string, unknown>;

/* ---------- The setting and the requester property ---------- */

// The address that answers for a database: the first one with replies on
// whose requester property is (still) an e-mail property of it.
export async function replyConfig(pageId: string, fields?: Field[]) {
  const addresses = await all<AddressRow>("SELECT * FROM inbound_addresses WHERE page_id=? AND replies=1 ORDER BY created_at", pageId);
  if (!addresses.length) return null;
  const list = fields || (await fieldsOf(pageId));
  for (const address of addresses) {
    const field = list.find((f) => f.id === address.requester_field && f.type === "email");
    if (field) return { address, field };
  }
  return null;
}

// The addresses in the requester property: one or several (comma,
// semicolon or space), lower case, valid ones only, at most ten.
export function requesterAddresses(value: unknown): string[] {
  const text = Array.isArray(value) ? value.map((v) => cellText(v)).join(",") : cellText(value);
  return [
    ...new Set(
      text
        .split(/[\s,;]+/)
        .map((v) => v.trim().toLowerCase().replace(/^mailto:/, ""))
        .filter((v) => /^[^\s@<>"(),;:\\]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(v) && v.length <= 254),
    ),
  ].slice(0, 10);
}

// The requester property of a database when an address switches replies
// on: the chosen one (an e-mail property), else one named "Anfragende
// Person"/"Requester", else a new one by that name.
export async function ensureRequesterField(pageId: string, chosen?: string | null) {
  const fields = await fieldsOf(pageId);
  if (chosen) {
    const field = fields.find((f) => f.id === chosen);
    if (!field || field.type !== "email") throw new HttpError(400, "Die Eigenschaft für anfragende Personen muss eine E-Mail-Eigenschaft der Datenbank sein.");
    return field.id;
  }
  const names = new Set(["anfragende person", "requester", ct("Anfragende Person", "Requester").toLowerCase()]);
  const named = fields.find((f) => f.type === "email" && names.has(f.name.trim().toLowerCase()));
  if (named) return named.id;
  const field = { id: id().slice(0, 8), name: ct("Anfragende Person", "Requester"), type: "email" } as Field;
  await run("UPDATE databases SET fields=?,version=version+1 WHERE page_id=?", JSON.stringify([...fields, field]), pageId);
  return field.id;
}

/* ---------- Known addresses ---------- */

export type KnownSource = "mail" | "form" | "reply";
// Only a hash, bound to the database: the same address in two databases
// can't be linked by it.
const knownHash = (pageId: string, address: string) => createHash("sha256").update(`requester-known:${pageId}:${address.trim().toLowerCase()}`).digest("hex");

// Notes addresses as known for a record (inside the caller's transaction).
export async function noteKnownRequesters(rowId: string, pageId: string, addressId: string | null, addresses: string[], source: KnownSource, now = Date.now()) {
  for (const address of new Set(addresses.map((a) => a.trim().toLowerCase()).filter(Boolean)))
    await run(
      "INSERT INTO requester_known(row_id,page_id,address_id,hash,source,at) VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING",
      rowId,
      pageId,
      addressId,
      knownHash(pageId, address),
      source,
      now,
    );
}

// Replies sent before known addresses existed (requester_mails.recipients
// NULL): their recipients count as known – the requester property as it was
// after the last of them (its first change since, from the record's
// activity), else as it is.
async function legacyRecipients(rowId: string, fieldId: string, current: string[]) {
  const last = await one<{ at: number | null }>("SELECT MAX(at) at FROM requester_mails WHERE row_id=? AND direction='out' AND recipients IS NULL", rowId);
  if (last?.at === null || last?.at === undefined) return [];
  const change = await one<{ old_value: string | null }>(
    "SELECT old_value FROM row_activity WHERE row_id=? AND field_id=? AND kind='change' AND at>? ORDER BY at,id LIMIT 1",
    rowId,
    fieldId,
    Number(last.at),
  );
  if (!change) return current;
  let value: unknown = null;
  try {
    value = change.old_value ? JSON.parse(change.old_value) : null;
  } catch {}
  return requesterAddresses(value);
}

export type Recipients = { allowed: string[]; unknown: string[]; unknownAllowed: boolean };
// Which of a record's requester addresses a reply may go to: the known
// ones; with replies_unknown also the others (`unknown` names those, for
// the audit of the first reply to each).
export async function replyRecipients(row: Pick<Row, "id" | "page_id">, address: Pick<AddressRow, "id" | "replies_unknown">, fieldId: string, requesters: string[]): Promise<Recipients> {
  const legacy = new Set(await legacyRecipients(row.id, fieldId, requesters));
  const known: string[] = [];
  const unknown: string[] = [];
  for (const a of requesters) {
    const hit =
      legacy.has(a) ||
      !!(await one(
        "SELECT 1 FROM requester_known WHERE hash=? AND page_id=? AND (row_id=? OR (address_id=? AND source='mail')) LIMIT 1",
        knownHash(row.page_id, a),
        row.page_id,
        row.id,
        address.id,
      ));
    (hit ? known : unknown).push(a);
  }
  const unknownAllowed = !!Number(address.replies_unknown);
  return { allowed: unknownAllowed ? requesters : known, unknown, unknownAllowed };
}

/* ---------- Threads: token, ticket, Reply-To ---------- */

// The ticket reference in the subject: the ticket number (#1087) when the
// database has one, else a short reference to the record.
export function ticketLabel(fields: Field[], row: Pick<Row, "id"> & { number?: number | null }) {
  const idField = fields.find((f) => f.type === "id");
  const number = idField ? ticketId(idField, Number(row.number) || null) : "";
  return headerSafe(number || `#${row.id.replace(/-/g, "").slice(0, 6).toUpperCase()}`).slice(0, 30);
}
const ticketSlug = (ticket: string) => ticket.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30) || "t";
// inbox+<token>-<ticket>@domain (the local part before "+" as for the
// inbound addresses).
export function replyAddress(token: string, ticket: string) {
  const domain = inboundDomain();
  if (!domain) return "";
  const user = ((process.env.INBOUND_IMAP_USER || "inbox").split("@")[0] || "inbox").replace(/[^A-Za-z0-9._-]/g, "") || "inbox";
  return `${user}+${token}-${ticketSlug(ticket)}@${domain}`;
}
// The reply token in one of the recipients (inbox+<token>-<ticket>@…).
export function replyTokens(recipients: string[]) {
  const out: string[] = [];
  for (const r of recipients) {
    const m = /\+([a-z2-7]{32})-[a-z0-9-]{1,40}@/.exec(r.toLowerCase());
    if (m) out.push(m[1]);
  }
  return out;
}
// A thread by its token: looked up by hash, compared in constant time.
export async function threadByToken(token: string) {
  if (!/^[a-z2-7]{32}$/.test(token)) return undefined;
  const thread = await one<Thread>("SELECT * FROM requester_threads WHERE token_hash=?", tokenHash(token));
  if (!thread?.token) return undefined;
  const a = Buffer.from(thread.token),
    b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b) ? thread : undefined;
}
// The record's thread, made on first use (also for a record whose requester
// was typed in rather than mailed in); a cleared one gets a new token.
export async function ensureThread(rowId: string, pageId: string, addressId: string | null, now = Date.now()) {
  const existing = await one<Thread>("SELECT * FROM requester_threads WHERE row_id=?", rowId);
  if (existing?.token && existing.page_id === pageId) return existing;
  const token = newInboundToken().slice(0, 32);
  if (existing)
    await run("UPDATE requester_threads SET page_id=?,address_id=?,token=?,token_hash=?,solved_at=NULL WHERE row_id=?", pageId, addressId, token, tokenHash(token), rowId);
  else
    await run(
      "INSERT INTO requester_threads(row_id,page_id,address_id,token,token_hash,created_at) VALUES(?,?,?,?,?,?)",
      rowId,
      pageId,
      addressId,
      token,
      tokenHash(token),
      now,
    );
  return (await one<Thread>("SELECT * FROM requester_threads WHERE row_id=?", rowId))!;
}

/* ---------- What the record shows ---------- */

// For the comment box: whether "Antwort an Anfragende" is offered, to whom
// it goes and whether this person may send one.
export async function requesterStatus(user: Identity, pageId: string, rowId: string) {
  const { page, row } = await requireRow(user, pageId, rowId);
  const fields = await fieldsOf(page.id);
  const config = await replyConfig(page.id, fields);
  if (!config) return { enabled: false, requesters: [] as string[], recipients: [] as string[], mayReply: false, mail: false };
  const hidden = await hiddenFieldsFor(user, page, fields);
  const role = await pageRole(user, page);
  let mayReply = (role === "editor" || role === "owner") && !page.locked && !hidden.has(config.field.id);
  if (mayReply)
    try {
      await requireRow(user, page.id, rowId, true);
    } catch {
      mayReply = false;
    }
  const requesters = hidden.has(config.field.id) ? [] : requesterAddresses(cellsOf(row)[config.field.id]);
  return {
    enabled: true,
    requesters,
    // The ones a reply goes to (known, or all with the owner's exception).
    recipients: (await replyRecipients(row, config.address, config.field.id, requesters)).allowed,
    mayReply,
    // Whether the instance can send and receive them at all.
    mail: !!mailConfig() && !!inboundDomain(),
    field: hidden.has(config.field.id) ? null : config.field.name,
  };
}

/* ---------- Sending ---------- */

export type ReplyContext = { page: Page; row: Row; fields: Field[]; addressId: string; requesters: string[]; unknown: string[] };

// Checked before the comment is stored: the setting, the right to edit the
// record, a requester address, the mail setup, mentions and the limits.
export async function prepareReply(user: Identity, page: Page, rowId: string, content: CommentNode | null, now = Date.now()): Promise<ReplyContext> {
  const fields = await fieldsOf(page.id);
  const config = await replyConfig(page.id, fields);
  if (!config) throw new HttpError(400, REPLY_OFF);
  let row: Row;
  try {
    row = (await requireRow(user, page.id, rowId, true)).row;
  } catch (error) {
    if (error instanceof HttpError && error.status === 403) throw new HttpError(403, REPLY_RIGHTS);
    throw error;
  }
  if ((await hiddenFieldsFor(user, page, fields)).has(config.field.id)) throw new HttpError(403, REPLY_RIGHTS);
  const requesters = requesterAddresses(cellsOf(row)[config.field.id]);
  if (!requesters.length) throw new HttpError(400, REPLY_NO_REQUESTER);
  // Only known addresses (or, with the owner's exception, all of them).
  const recipients = await replyRecipients(row, config.address, config.field.id, requesters);
  if (!recipients.allowed.length) throw new HttpError(403, REPLY_UNKNOWN);
  if (!mailConfig() || !inboundDomain()) throw new HttpError(409, REPLY_NO_MAIL);
  if (content && hasMentions(content)) throw new HttpError(400, REPLY_MENTIONS);
  const count = async (sql: string, ...params: (string | number)[]) => Number((await one<{ n: number }>(sql, ...params))?.n || 0);
  if (await count("SELECT COUNT(*) n FROM requester_mails WHERE row_id=? AND direction='out' AND at>?", rowId, now - HOUR) >= REPLIES_PER_RECORD_HOUR)
    throw new HttpError(429, REPLY_TOO_MANY);
  if (await count("SELECT COUNT(*) n FROM requester_mails WHERE user_id=? AND direction='out' AND at>?", user.id, now - HOUR) >= REPLIES_PER_PERSON_HOUR)
    throw new HttpError(429, REPLY_TOO_MANY);
  return { page, row, fields, addressId: config.address.id, requesters: recipients.allowed, unknown: recipients.unknownAllowed ? recipients.unknown : [] };
}
function hasMentions(node: CommentNode): boolean {
  if (node.type === "mention" || node.type === "pageMention") return true;
  return (node.content || []).some(hasMentions);
}

// The comment as simple HTML: paragraphs, line breaks, lists, quotes,
// code and bold/italic/underline/strike/links (http, https, mailto only).
export function commentMailHtml(node: CommentNode): string {
  const kids = () => (node.content || []).map(commentMailHtml).join("");
  switch (node.type) {
    case "doc":
      return kids();
    case "paragraph":
      return `<p style="margin:0 0 12px">${kids() || "&nbsp;"}</p>`;
    case "hardBreak":
      return "<br>";
    case "bulletList":
      return `<ul>${kids()}</ul>`;
    case "orderedList":
      return `<ol>${kids()}</ol>`;
    case "listItem":
      return `<li>${kids()}</li>`;
    case "blockquote":
      return `<blockquote style="margin:0 0 12px;padding-left:10px;border-left:3px solid #ccc">${kids()}</blockquote>`;
    case "codeBlock":
      return `<pre>${mailEscape(commentText(node))}</pre>`;
    case "text": {
      let html = mailEscape(node.text || "").replace(/\n/g, "<br>");
      for (const mark of node.marks || []) {
        if (mark.type === "bold") html = `<strong>${html}</strong>`;
        else if (mark.type === "italic") html = `<em>${html}</em>`;
        else if (mark.type === "underline") html = `<u>${html}</u>`;
        else if (mark.type === "strike") html = `<s>${html}</s>`;
        else if (mark.type === "code") html = `<code>${html}</code>`;
        else if (mark.type === "link" && /^(https?:|mailto:)/i.test(mark.attrs?.href || "")) html = `<a href="${mailEscape(mark.attrs!.href)}">${html}</a>`;
      }
      return html;
    }
    default:
      return kids();
  }
}

// After the comment is stored: the mail to the requester(s).
export async function queueReply(user: Identity, ctx: ReplyContext, commentId: string, body: string, content: CommentNode | null, now = Date.now()) {
  const thread = await ensureThread(ctx.row.id, ctx.page.id, ctx.addressId, now);
  const ticket = ticketLabel(ctx.fields, ctx.row as Row & { number?: number | null });
  // A title that is a person or a linked record stays inside (lib/service-desk.ts
  // leaves it out as well).
  const title = (["person", "relation"].includes(ctx.fields[0]?.type) ? "" : cellText(cellsOf(ctx.row)[ctx.fields[0]?.id || "title"])).replace(/\s+/g, " ").trim();
  const subject = headerSafe(`[${ticket}] ${title || ct("Deine Anfrage", "Your request")}`).slice(0, 250);
  const earlier = (await all<{ message_id: string }>("SELECT message_id FROM requester_mails WHERE row_id=? ORDER BY at", ctx.row.id)).map((m) => m.message_id);
  const messageId = newMessageId();
  // The comment's files of this page, as long as they fit.
  const files: { file: string; name: string; mime: string }[] = [];
  const left: string[] = [];
  let bytes = 0;
  for (const a of commentAttachments(content)) {
    const fid = /^\/api\/files\/([a-f0-9-]{36})$/i.exec(a.src)?.[1];
    const file = fid ? await one<{ id: string; name: string; mime: string; size: number }>("SELECT id,name,mime,size FROM files WHERE id=? AND page_id=? AND deleted_at IS NULL", fid, ctx.page.id) : undefined;
    if (!file || bytes + Number(file.size) > REPLY_ATTACHMENT_BYTES) {
      left.push(a.name);
      continue;
    }
    bytes += Number(file.size);
    files.push({ file: file.id, name: file.name, mime: file.mime });
  }
  const note = left.length ? `\n\n(${ct("Nicht angehängt (zu groß)", "Not attached (too large)")}: ${left.join(", ")})` : "";
  const text = `${body.trim()}${note}\n`;
  const instance = (await instanceSettings()).name || "Flowplan";
  const workspace = (await one<{ name: string }>("SELECT name FROM workspaces WHERE id=?", ctx.page.workspace_id))?.name || instance;
  const html = `<!doctype html><html><body style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#1d1c22">${content ? commentMailHtml(content) : body.split(/\n{2,}/).map((p) => `<p>${mailEscape(p).replace(/\n/g, "<br>")}</p>`).join("")}${note ? `<p><em>${mailEscape(note.trim())}</em></p>` : ""}</body></html>`;
  const replyTo = replyAddress(thread.token!, ticket);
  for (const to of ctx.requesters)
    await queueMail(to, subject, text, html, {
      fromName: workspace,
      replyTo,
      messageId,
      ...(earlier.length ? { inReplyTo: earlier[earlier.length - 1], references: earlier.slice(-10) } : {}),
      attachments: files,
    });
  await run(
    "INSERT INTO requester_mails(row_id,message_id,comment_id,direction,user_id,at,recipients) VALUES(?,?,?,'out',?,?,?)",
    ctx.row.id,
    messageId,
    commentId,
    user.id,
    now,
    ctx.requesters.length,
  );
  // Who got a reply stays known for this record.
  await noteKnownRequesters(ctx.row.id, ctx.page.id, ctx.addressId, ctx.requesters, "reply", now);
  await (await import("./row-activity")).noteRowEvent(ctx.row.id, "reply_sent", user.id, now);
  // Never the address or the text in the log.
  await audit(user.id, "requester.reply", ctx.page.id, `row=${ctx.row.id} comment=${commentId} recipients=${ctx.requesters.length}`);
  // The owner's exception: the first reply to each address typed in by
  // hand, on its own (again without the address or the text).
  for (let i = 0; i < ctx.unknown.length; i++) await audit(user.id, "requester.reply.unknown", ctx.page.id, `row=${ctx.row.id} comment=${commentId}`);
  dispatchMail();
  return { messageId, attached: files.length, left };
}

/* ---------- Receiving ---------- */

// The thread an incoming mail answers: by its Reply-To token first, then by
// In-Reply-To/References naming a Message-ID of the thread. Only threads of
// the receiving address's workspace and records that still exist.
export async function matchAnswer(workspaceId: string, mail: Pick<InboundMail, "to" | "inReplyTo" | "references">) {
  const candidates: Thread[] = [];
  for (const token of replyTokens(mail.to)) {
    const thread = await threadByToken(token);
    if (thread) candidates.push(thread);
  }
  if (!candidates.length) {
    const ids = [mail.inReplyTo || "", ...(mail.references || [])].map((m) => m.trim()).filter((m) => /^<[^\s<>]{1,500}>$/.test(m)).slice(0, 30);
    for (const messageId of ids.reverse()) {
      const known = await one<{ row_id: string }>("SELECT row_id FROM requester_mails WHERE message_id=? AND direction='out'", messageId);
      const thread = known ? await one<Thread>("SELECT * FROM requester_threads WHERE row_id=? AND token IS NOT NULL", known.row_id) : undefined;
      if (thread) {
        candidates.push(thread);
        break;
      }
    }
  }
  for (const thread of candidates) {
    const row = await one<Row & { workspace_id: string }>(
      "SELECT r.*,p.workspace_id FROM rows r JOIN pages p ON p.id=r.page_id WHERE r.id=? AND r.page_id=? AND p.deleted_at IS NULL",
      thread.row_id,
      thread.page_id,
    );
    if (row && row.workspace_id === workspaceId) return { thread, row: row as Row };
  }
  return null;
}
// For the IMAP poller: the inbound address whose token a reply goes under.
export async function addressTokenForAnswer(mail: Pick<InboundMail, "to" | "inReplyTo" | "references">) {
  const threads: Thread[] = [];
  for (const token of replyTokens(mail.to)) {
    const thread = await threadByToken(token);
    if (thread) threads.push(thread);
  }
  // Without a reply token: a Message-ID of a reply sent from a record.
  if (!threads.length)
    for (const messageId of [mail.inReplyTo || "", ...(mail.references || [])].filter((m) => /^<[^\s<>]{1,500}>$/.test(m)).slice(0, 30)) {
      const known = await one<{ row_id: string }>("SELECT row_id FROM requester_mails WHERE message_id=? AND direction='out'", messageId);
      const thread = known ? await one<Thread>("SELECT * FROM requester_threads WHERE row_id=? AND token IS NOT NULL", known.row_id) : undefined;
      if (thread) {
        threads.push(thread);
        break;
      }
    }
  for (const thread of threads) {
    const address =
      (thread.address_id ? await one<{ token: string }>("SELECT token FROM inbound_addresses WHERE id=?", thread.address_id) : undefined) ||
      (await one<{ token: string }>("SELECT token FROM inbound_addresses WHERE page_id=? ORDER BY replies DESC,created_at LIMIT 1", thread.page_id));
    if (address) return address.token;
  }
  return "";
}

// Quoted history at the end of a reply: the first line of a common reply
// header ("On … wrote:", "Am … schrieb …:", "Le … a écrit :", Outlook's
// "-----Original Message-----" / "From: … Sent: …", a line of underscores),
// a closing block of "> " lines, or the signature separator "-- ".
const SEPARATORS = [
  /^-{2,}\s*(original message|ursprüngliche nachricht|message d'origine|originalnachricht|mensaje original|messaggio originale|原始邮件|원본 메시지|원본 메일)\s*-{2,}$/i,
  /^_{10,}$/,
  /^(on|am|le|el|il|op|w dniu|em)\s.{4,300}(wrote|schrieb|a écrit|escribió|ha scritto|schreef|napisał|escreveu)(\s.{0,200})?:\s*$/i,
  /^.{0,200}(wrote|schrieb|a écrit|escribió|ha scritto|schreef|napisał|escreveu|написал\(а\)|写道|님이 작성|님이 씀)\s*:$/i,
  /^(from|von|de|van|od|от|发件人|보낸 사람|보낸사람)\s*:\s.+$/i,
  /^-- ?$/,
];
export function stripQuoted(text: string): { reply: string; quoted: boolean } {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  let cut = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const two = `${line} ${(lines[i + 1] || "").trim()}`.trim();
    const header = SEPARATORS.some((p) => p.test(line)) || (/^(on|am|le|el)\s/i.test(line) && SEPARATORS[2].test(two));
    // "From:" only counts as Outlook's header when "Sent:"/"Gesendet:" or "Date:" follows.
    if (header && /^(from|von|de|van|od|от|发件人|보낸 사람|보낸사람)\s*:/i.test(line) && !/^(sent|gesendet|envoyé|date|datum|enviado|inviato|verzonden|wysłano|отправлено|发送时间|보낸 날짜|보낸날짜|날짜)\s*:/i.test((lines[i + 1] || "").trim())) continue;
    if (header) {
      cut = i;
      break;
    }
    // A block of quoted lines that runs to the end.
    if (line.startsWith(">") && lines.slice(i).every((l) => !l.trim() || l.trim().startsWith(">"))) {
      cut = i;
      break;
    }
  }
  const reply = lines.slice(0, cut).join("\n").trim();
  if (!reply) return { reply: text.trim(), quoted: false };
  return { reply, quoted: cut < lines.length && !!lines.slice(cut).join("").trim() };
}
// The text of a mail: the plain part, else the HTML part as text – never
// the HTML itself.
export function mailPlainText(mail: Pick<InboundMail, "text" | "html">) {
  if (mail.text.trim()) return mail.text;
  const marked = mail.html
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\s*\/\s*(p|div|li|tr|h[1-6]|blockquote)\s*>/gi, "\n")
    .replace(/<\s*blockquote[^>]*>/gi, "\n> ");
  return sanitize(marked, { allowedTags: [], allowedAttributes: {}, nonTextTags: ["script", "style", "title", "head", "template", "noscript"] })
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    // Last: an "&lt;" someone wrote out stays one.
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export type StoredFile = { url: string; filename: string; mime: string; size: number };
// The answer as a comment of the record (inside the receiving transaction).
// `files` are already stored under the database page; `force` (an owner's
// approval from the review list) skips the requester check.
export async function storeAnswer(input: {
  address: { id: string; created_by: string };
  thread: Thread;
  row: Row;
  mail: InboundMail;
  from: string;
  messageId: string;
  files: StoredFile[];
  skipped: string[];
  now: number;
}) {
  const { thread, row, mail, from, now } = input;
  const page = (await one<Page>("SELECT * FROM pages WHERE id=?", thread.page_id))!;
  const full = mailPlainText(mail).slice(0, ORIGINAL_MAX);
  const { reply, quoted } = stripQuoted(full);
  const skippedNote = input.skipped.length ? `\n\n(${ct("Nicht übernommene Anhänge", "Attachments not kept")}: ${input.skipped.join(", ")})` : "";
  const body = (reply.slice(0, 4900) + skippedNote).trim() || ct("(ohne Text)", "(no text)");
  const content: CommentNode = plainCommentContent(body);
  if (input.files.length)
    content.attrs = {
      attachments: input.files.slice(0, 10).map((f): CommentAttachment => ({ src: f.url, name: f.filename, mime: f.mime, size: f.size })),
    };
  const commentId = id();
  await run(
    "INSERT INTO comments(id,page_id,row_id,author_id,body,rich_body,locked_at,kind,external_from,mail_original) VALUES(?,?,?,NULL,?,?,?,'external_answer',?,?)",
    commentId,
    page.id,
    row.id,
    body,
    JSON.stringify(content),
    nowText(),
    from.slice(0, 254),
    quoted ? full : null,
  );
  const messageId = input.messageId.startsWith("<") ? input.messageId : `<${input.messageId}>`;
  await run("INSERT INTO requester_mails(row_id,message_id,comment_id,direction,user_id,at) VALUES(?,?,?,'in',NULL,?) ON CONFLICT DO NOTHING", row.id, messageId.slice(0, 500), commentId, now);
  await (await import("./row-activity")).noteRowEvent(row.id, "reply_received", null, now);
  // Whoever answered has written to the address: known from now on.
  if (from) await noteKnownRequesters(row.id, page.id, input.address.id, [from], "mail", now);
  await emitWebhook(page.workspace_id, "comment.created", { pageId: page.id, rowId: row.id, text: body, external: true, ...(input.files.length ? { attachments: input.files.length } : {}) }, ct("Anfragende Person", "Requester"));
  // The record's people as for a normal comment – nobody is the author.
  const fields = await fieldsOf(page.id);
  const title = (await recordTitle(fields, cellsOf(row))).slice(0, 200) || page.title;
  const actor = ct("Anfragende Person", "Requester");
  for (const recipient of await commentRecipients({ id: "" } as Identity, page, row.id))
    await run(
      `INSERT INTO notifications(id,user_id,body,page_id,row_id,kind,${NOTIFICATION_FIELDS}) VALUES(?,?,?,?,?,?,${NOTIFICATION_FIELD_VALUES})`,
      id(),
      recipient,
      `Neue Antwort der anfragenden Person zu „${title}“`,
      page.id,
      row.id,
      "comment",
      ...notificationFields({ subtype: "comment", params: { actor, page: title }, excerpt: reply }),
    );
  await audit(input.address.created_by, "requester.answer", page.id, `row=${row.id} comment=${commentId}`);
  return commentId;
}

// Whether an answer may go straight onto the record: from one of its
// requesters, and not failed by the mail server's sender check.
export async function answerVerdict(row: Row, pageId: string, from: string, verdict: MailVerdict) {
  const fields = await fieldsOf(pageId);
  const config = await replyConfig(pageId, fields);
  const thread = await one<{ address_id: string | null }>("SELECT address_id FROM requester_threads WHERE row_id=?", row.id);
  const fieldId =
    config?.field.id ||
    (thread?.address_id ? (await one<{ requester_field: string | null }>("SELECT requester_field FROM inbound_addresses WHERE id=?", thread.address_id))?.requester_field : null);
  const requesters = fieldId ? requesterAddresses(cellsOf(row)[fieldId]) : [];
  if (!requesters.includes(from)) return "requester" as const;
  if (verdict === "fail") return "auth" as const;
  return null;
}

/* ---------- "Everyone": limits per sender ---------- */

// Counts a mail of this sender (by hash, never the address) and says
// whether it is within the limits.
export async function takeSenderRate(addressId: string, from: string, now = Date.now()) {
  await run("DELETE FROM inbound_sender_hits WHERE at<?", now - DAY);
  const sender = createHash("sha256").update(`${addressId}:${from}`).digest("hex");
  const hour = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM inbound_sender_hits WHERE address_id=? AND sender=? AND at>?", addressId, sender, now - HOUR))?.n || 0);
  const day = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM inbound_sender_hits WHERE address_id=? AND sender=? AND at>?", addressId, sender, now - DAY))?.n || 0);
  if (hour >= SENDER_MAILS_PER_HOUR || day >= SENDER_MAILS_PER_DAY) return false;
  await run("INSERT INTO inbound_sender_hits(address_id,sender,at) VALUES(?,?,?)", addressId, sender, now);
  return true;
}

/* ---------- The review list ---------- */

export type ReviewReason = "auth" | "requester";
type ReviewPayload = Omit<InboundMail, "attachments" | "date" | "auth"> & {
  date: string | null;
  attachments: { filename: string; contentType: string; contentId: string; inline: boolean; data: string }[];
  skipped: string[];
};
// Holds a mail back for an owner. Only what approving needs: the mail
// itself (attachments as long as they fit), its sender and why.
export async function holdForReview(address: { id: string }, mail: InboundMail, from: string, messageId: string, reason: ReviewReason, rowId: string | null, now = Date.now()) {
  if (await one("SELECT 1 FROM inbound_review WHERE address_id=? AND message_id=?", address.id, messageId)) return false;
  const count = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM inbound_review WHERE address_id=?", address.id))?.n || 0);
  if (count >= REVIEW_MAX_PER_ADDRESS) return false;
  let bytes = Buffer.byteLength(mail.text) + Buffer.byteLength(mail.html);
  const attachments: ReviewPayload["attachments"] = [];
  const skipped: string[] = [];
  for (const a of mail.attachments) {
    if (bytes + a.data.length > REVIEW_PAYLOAD_BYTES) {
      skipped.push(a.filename);
      continue;
    }
    bytes += a.data.length;
    attachments.push({ filename: a.filename, contentType: a.contentType, contentId: a.contentId, inline: a.inline, data: a.data.toString("base64") });
  }
  const payload: ReviewPayload = {
    from,
    to: mail.to.slice(0, 20),
    subject: mail.subject.slice(0, 500),
    text: mail.text.slice(0, 200_000),
    html: mail.html.slice(0, 400_000),
    messageId,
    date: mail.date ? mail.date.toISOString() : null,
    inReplyTo: mail.inReplyTo,
    references: mail.references?.slice(0, 20),
    attachments,
    skipped,
  };
  await run(
    "INSERT INTO inbound_review(id,address_id,row_id,reason,sender,subject,message_id,payload,received_at) VALUES(?,?,?,?,?,?,?,?,?)",
    id(),
    address.id,
    rowId,
    reason,
    from.slice(0, 254),
    headerSafe(mail.subject).slice(0, 300),
    messageId,
    JSON.stringify(payload),
    now,
  );
  return true;
}
export function reviewMail(payload: string): InboundMail & { skipped: string[] } {
  const p = JSON.parse(payload) as ReviewPayload;
  return {
    from: p.from,
    to: p.to || [],
    subject: p.subject || "",
    text: p.text || "",
    html: p.html || "",
    messageId: p.messageId,
    date: p.date ? new Date(p.date) : null,
    inReplyTo: p.inReplyTo,
    references: p.references,
    attachments: (p.attachments || []).map((a) => ({ ...a, data: Buffer.from(a.data, "base64") })),
    skipped: p.skipped || [],
  };
}
// The list of an address for its owners: who, what, why – no bodies.
export async function reviewList(addressId: string) {
  return (await all<{ id: string; row_id: string | null; reason: string; sender: string; subject: string; received_at: number }>(
    "SELECT id,row_id,reason,sender,subject,received_at FROM inbound_review WHERE address_id=? ORDER BY received_at DESC LIMIT 100",
    addressId,
  )).map((r) => ({ id: r.id, kind: r.row_id ? ("answer" as const) : ("new" as const), reason: r.reason as ReviewReason, sender: r.sender, subject: r.subject, receivedAt: Number(r.received_at) }));
}

/* ---------- Retention ---------- */

// The review list after INBOUND_REVIEW_DAYS; the sender counts after a day.
export async function pruneInboundReview(now = Date.now()) {
  await run("DELETE FROM inbound_review WHERE received_at<?", now - INBOUND_REVIEW_DAYS * DAY);
  await run("DELETE FROM inbound_sender_hits WHERE at<?", now - DAY);
}

// "Adressen von Anfragenden löschen": per database with
// requesterRetentionDays, records solved (its done rule) for that many days
// lose the requester address (the property), their reply token and the
// stored Message-IDs; the senders of received answers are blanked. Mails
// already sent stay sent. A record that is open again starts over.
export async function clearSolvedRequesters(now = Date.now()) {
  let cleared = 0;
  const databases = await all<{ page_id: string }>("SELECT DISTINCT page_id FROM requester_threads WHERE token IS NOT NULL");
  for (const { page_id: pageId } of databases) {
    const settings = await databaseSettings(pageId);
    const days = settings.requesterRetentionDays;
    if (!days) continue;
    const fields = await fieldsOf(pageId);
    const rule = doneRule(fields, settings);
    const fieldIds = new Set<string>();
    const config = await replyConfig(pageId, fields);
    if (config) fieldIds.add(config.field.id);
    for (const a of await all<{ requester_field: string | null }>("SELECT requester_field FROM inbound_addresses WHERE page_id=?", pageId))
      if (a.requester_field && fields.some((f) => f.id === a.requester_field && f.type === "email")) fieldIds.add(a.requester_field);
    const threads = await all<Thread>("SELECT * FROM requester_threads WHERE page_id=? AND token IS NOT NULL", pageId);
    for (const thread of threads) {
      const row = await one<Row>("SELECT * FROM rows WHERE id=? AND page_id=?", thread.row_id, pageId);
      if (!row) continue;
      const cells = cellsOf(row);
      if (!isDone(rule, cells)) {
        if (thread.solved_at) await run("UPDATE requester_threads SET solved_at=NULL WHERE row_id=?", thread.row_id);
        continue;
      }
      if (!thread.solved_at) {
        await run("UPDATE requester_threads SET solved_at=? WHERE row_id=?", now, thread.row_id);
        continue;
      }
      if (now - Number(thread.solved_at) < days * DAY) continue;
      let changed = false;
      for (const fid of fieldIds)
        if (cells[fid] !== undefined && cells[fid] !== null && cells[fid] !== "") {
          delete cells[fid];
          changed = true;
        }
      if (changed) await run("UPDATE rows SET cells=?,version=version+1,updated_at=? WHERE id=?", JSON.stringify(cells), nowText(), row.id);
      await run("UPDATE requester_threads SET token=NULL,token_hash=NULL WHERE row_id=?", row.id);
      await run("DELETE FROM requester_mails WHERE row_id=?", row.id);
      await run("DELETE FROM requester_known WHERE row_id=?", row.id);
      await run("UPDATE comments SET external_from=NULL,mail_original=NULL WHERE row_id=? AND kind='external_answer'", row.id);
      await run("DELETE FROM inbound_review WHERE row_id=?", row.id);
      cleared++;
    }
  }
  // Threads of records gone for good (not in the trash any more).
  await run(
    "DELETE FROM requester_threads WHERE created_at<? AND NOT EXISTS(SELECT 1 FROM rows WHERE rows.id=requester_threads.row_id) AND NOT EXISTS(SELECT 1 FROM row_trash WHERE row_trash.id=requester_threads.row_id)",
    now - 60 * DAY,
  );
  // Known addresses of records gone for good, or moved to another database.
  await run(
    "DELETE FROM requester_known WHERE at<? AND ((NOT EXISTS(SELECT 1 FROM rows WHERE rows.id=requester_known.row_id) AND NOT EXISTS(SELECT 1 FROM row_trash WHERE row_trash.id=requester_known.row_id)) OR EXISTS(SELECT 1 FROM rows WHERE rows.id=requester_known.row_id AND rows.page_id<>requester_known.page_id))",
    now - 60 * DAY,
  );
  return cleared;
}
