import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { addresses, parseHeaders, parseMime, parseDate, type MimeAttachment } from "./mime-parse";
import { mailVerdict, sendgridVerdict, type MailVerdict } from "./mail-auth";

export type InboundMail = {
  from: string;
  to: string[];
  subject: string;
  text: string;
  html: string;
  messageId: string;
  date: Date | null;
  attachments: MimeAttachment[];
  // The sender check of the receiving server or provider (modules/capture/mail-auth.ts).
  auth?: MailVerdict;
  // Threading (#1093, modules/capture/requester-mail.ts): "<id@host>" values.
  inReplyTo?: string;
  references?: string[];
};

export type SignatureFields = { timestamp: string; token: string; signature: string };

type MailValue = z.JSONType | undefined;
type MailFields = Record<string, z.JSONType>;
type SendgridEnvelope = { to?: z.JSONType[] };
const isText = (v: MailValue | File): v is string => z.util.getParsedType(v) === "string";
const str = (v: MailValue) => v == null ? "" : String(v);
function field(entry: z.JSONType, key: string) {
  if (entry === null) throw new TypeError(`Cannot read properties of null (reading '${key}')`);
  return z.util.isObject(entry) ? entry[key] : undefined;
}
const list = (v: MailValue): string[] => (Array.isArray(v) ? v.flatMap((x) => addresses(str(x))) : addresses(str(v)));
const fromBase64 = (v: MailValue) => Buffer.from(str(v), "base64");
const cid = (v: MailValue) => str(v).trim().replace(/^<|>$/g, "");
const toAttachment = (filename: string, contentType: string, data: Buffer, contentId = "", inline = false): MimeAttachment => ({
  filename: filename || "attachment",
  contentType: (contentType || "application/octet-stream").split(";")[0].trim().toLowerCase(),
  data,
  contentId,
  inline: inline || !!contentId,
});
// In-Reply-To and References as "<id@host>" values (at most 30).
export function threadingIds(inReplyTo: MailValue, references: MailValue) {
  const ids = (v: MailValue) => (Array.isArray(v) ? v.map(str).join(" ") : str(v)).match(/<[^\s<>]{1,500}>/g) || [];
  const reply = ids(inReplyTo)[0];
  const refs = ids(references).slice(-30);
  return { ...(!!reply && { inReplyTo: reply }), ...(refs.length > 0 && { references: refs }) };
}
export function fromMime(raw: Buffer | string): InboundMail {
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
function postmark(b: MailFields): InboundMail {
  const headers = Array.isArray(b.Headers) ? b.Headers : [];
  const head = (name: string) => {
    const header = headers.find((h) => str(field(h, "Name")).toLowerCase() === name);
    return header ? field(header, "Value") || "" : "";
  };
  const full = (v: MailValue) => (Array.isArray(v) ? v.map((x) => str(field(x, "Email")).toLowerCase()).filter(Boolean) : []);
  const from = str(b.FromFull == null ? undefined : field(b.FromFull, "Email")).toLowerCase() || addresses(str(b.From))[0] || "";
  return {
    auth: mailVerdict(headers.map((h): [string, string] => [str(field(h, "Name")), str(field(h, "Value"))]), from),
    from,
    to: [...(full(b.ToFull).length ? full(b.ToFull) : list(b.To)), ...full(b.CcFull), ...list(b.OriginalRecipient)],
    subject: str(b.Subject),
    text: str(b.TextBody),
    html: str(b.HtmlBody),
    messageId: cid(head("message-id")) || str(b.MessageID),
    date: parseDate(str(b.Date)),
    ...threadingIds(head("in-reply-to"), head("references")),
    attachments: (Array.isArray(b.Attachments) ? b.Attachments : []).map((a) =>
      toAttachment(str(field(a, "Name")), str(field(a, "ContentType")), fromBase64(field(a, "Content")), cid(field(a, "ContentID"))),
    ),
  };
}
// The generic JSON format (also what a Cloudflare Email Worker can send):
// either `raw` (the whole message, as text or base64 in `rawBase64`) or the
// parsed fields.
function genericJson(b: MailFields): InboundMail {
  if (isText(b.raw) && b.raw) return fromMime(b.raw);
  if (isText(b.rawBase64) && b.rawBase64) return fromMime(fromBase64(b.rawBase64));
  const from = addresses(str(b.from))[0] || "";
  return {
    auth: isText(b.authenticationResults) ? mailVerdict([["authentication-results", b.authenticationResults]], from) : "unknown",
    from,
    to: [...list(b.to), ...list(b.cc)],
    subject: str(b.subject),
    text: str(b.text),
    html: str(b.html),
    messageId: cid(b.messageId ?? b["message-id"] ?? b.messageID),
    date: parseDate(str(b.date)),
    ...threadingIds(b.inReplyTo ?? b["in-reply-to"], b.references),
    attachments: (Array.isArray(b.attachments) ? b.attachments : []).map((a) =>
      toAttachment(
        str(field(a, "filename") ?? field(a, "name")),
        str(field(a, "contentType") ?? field(a, "type")),
        fromBase64(field(a, "content") ?? field(a, "data")),
        cid(field(a, "contentId") ?? field(a, "cid")),
        field(a, "inline") === true,
      ),
    ),
  };
}

const formText = (form: FormData, ...names: string[]) => {
  for (const name of names) {
    const v = form.get(name);
    if (isText(v) && v) return v;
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
    if (!/^attachment-\d+$/.test(name) || isText(value)) continue;
    attachments.push(toAttachment(value.name, value.type, Buffer.from(await value.arrayBuffer()), byField.get(name) || ""));
  }
  const from = addresses(formText(form, "from", "From", "sender"))[0] || "";
  return {
    auth: mailVerdict(headers.filter((h) => Array.isArray(h)).map((h): [string, string] => [str(h[0]), str(h[1])]), from),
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
  let envelope: SendgridEnvelope = {};
  try {
    envelope = JSON.parse(formText(form, "envelope") || "{}");
  } catch {
    envelope = {};
  }
  const attachments: MimeAttachment[] = [];
  for (const [name, value] of form.entries()) {
    if (!/^attachment\d+$/.test(name) || isText(value)) continue;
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
    if (isText(value)) continue;
    attachments.push(toAttachment(value.name, value.type, Buffer.from(await value.arrayBuffer())));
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
    let b: z.JSONType;
    try {
      b = JSON.parse(body.toString("utf8"));
    } catch {
      throw new HttpError(400, "Ungültige Anfrage.");
    }
    if (!z.util.isObject(b)) throw new HttpError(400, "Ungültige Anfrage.");
    if ("FromFull" in b || "TextBody" in b || "HtmlBody" in b || "MessageID" in b) return { mail: postmark(b), provider: "postmark" };
    return { mail: genericJson(b), provider: "generic" };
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
