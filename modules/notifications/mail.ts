import { AsyncLocalStorage } from "node:async_hooks";
import { errorMessage } from "@/modules/platform/error-message";
import { readFileSync } from "node:fs";
import { rootCertificates } from "node:tls";
import { certificateProblem, hostnameProblem, tlsIdentity, tlsServername, tlsVerifyOff } from "@/modules/platform/tls-trust";
// E-mail over SMTP: invitations and a summary of unread notifications.
// Messages go into a persistent queue (like push) and are sent by a worker
// with retries, so a slow or failing mail server never blocks a request.
// Without SMTP_HOST nothing is queued or sent.
import nodemailer, { type Transporter } from "nodemailer";
import { and, asc, count as countRows, desc, eq, gte, isNotNull, isNull, like, lt, lte, sql, type SQL } from "drizzle-orm";
import { id, one, transaction, nowText } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { mailQueueTable } from "@/modules/platform/db-schema/mail-queue";
import { notificationsTable } from "@/modules/platform/db-schema/notifications";
import { usersTable } from "@/modules/platform/db-schema/users";
import { HttpError } from "@/modules/platform/http-error";
import { instanceSettings } from "@/modules/instance/instance-settings";
import { contentLocale, ct } from "@/modules/platform/content-locale";
import { translate, type Locale } from "@/modules/i18n/i18n";
import { localizedMessage } from "@/modules/i18n/i18n-errors";
import { notificationBody } from "./notification-body";
import { userClockHours } from "@/modules/notifications/user-clock";
import { userLocale } from "@/modules/platform/user-locale";
import { notificationOn } from "@/modules/platform/notification-kinds";
import { notificationUrl } from "@/modules/ui/page-location";
import { LOCKED_NOTICE, lockedNotification } from "./locked-notification";
import { notifyHtml } from "./notify-text";
import { registerShareMail } from "@/modules/workspaces/share-mail";
import { mapAsync } from "@/modules/shared/each-async";
import { leaderDuty } from "@/modules/platform/cluster/leader";
import { workersPaused } from "@/modules/instance/instance-read-only";
import { z } from "zod";

export type MailConfig = {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  password: string;
  from: string;
  /** An own CA for the SMTP server's certificate (SMTP_TLS_CA, #286). */
  tlsCa?: string;
  /** The name in the certificate when SMTP_HOST is an IP or another name (SMTP_TLS_SERVERNAME). */
  tlsServername?: string;
  /** false only with SMTP_TLS_REJECT_UNAUTHORIZED=false (modules/platform/tls-trust.ts). */
  tlsRejectUnauthorized: boolean;
};

export function mailConfig(): MailConfig | null {
  const host = process.env.SMTP_HOST?.trim();
  if (!host) return null;
  const port = Number(process.env.SMTP_PORT || 587);
  return {
    host,
    port,
    // Port 465 speaks TLS from the start; others upgrade with STARTTLS.
    secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === "true" : port === 465,
    user: process.env.SMTP_USER || "",
    password: process.env.SMTP_PASSWORD || "",
    from: process.env.SMTP_FROM || `K-Note <${process.env.SMTP_USER || "flowplan@localhost"}>`,
    tlsCa: tlsCaOf(process.env.SMTP_TLS_CA),
    tlsServername: tlsServername("SMTP"),
    tlsRejectUnauthorized: !tlsVerifyOff("SMTP"),
  };
}
// An own certificate authority, as file path or PEM text (also with "\n"
// for line breaks, as in a one-line environment variable) – the same form
// as LDAP_TLS_CA. An internal server with a self-signed or private-CA
// certificate needs its CA here (#286); SMTP_TLS_REJECT_UNAUTHORIZED=false
// is the explicit, warned-about last resort (modules/platform/tls-trust.ts).
export { certificateProblem, hostnameProblem };
export function tlsCaOf(value: string | undefined) {
  const ca = value?.trim();
  if (!ca) return undefined;
  return ca.startsWith("-----BEGIN") ? ca.replace(/\\n/g, "\n") : readFileSync(ca, "utf8");
}

// ics: an iCalendar invitation (#953, modules/calls/ics.ts) sent as the
// message's text/calendar part with its METHOD (REQUEST, CANCEL).
// Replies to requesters (#1093, modules/capture/requester-mail.ts) add their Reply-To,
// Message-ID, threading headers and the comment's files.
type Message = {
  to: string;
  subject: string;
  text: string;
  html: string;
  from?: string | { name: string; address: string };
  icalEvent?: { method: string; content: string };
  replyTo?: string;
  messageId?: string;
  inReplyTo?: string;
  references?: string[];
  attachments?: { filename: string; content: Buffer; contentType: string }[];
};
type Sender = (message: Message) => Promise<void>;
const runtime: typeof globalThis & {
  flowplanMailTransport?: Transporter;
  flowplanMailRun?: Promise<void>;
  flowplanMailTimer?: ReturnType<typeof setInterval>;
  // Runs something outside the request (and transaction) it is asked in.
  flowplanMailOutside?: ReturnType<typeof AsyncLocalStorage.snapshot>;
  flowplanMailSoon?: ReturnType<typeof setTimeout>;
  flowplanMailSender?: Sender;
} = globalThis;

// The connection to the SMTP server – also used by the move check
// (modules/admin/instance-move.ts). An own CA (SMTP_TLS_CA) is trusted in addition to
// the system's; SMTP_TLS_SERVERNAME is the name the certificate is checked
// against; verification is off only with SMTP_TLS_REJECT_UNAUTHORIZED=false
// (#286). The tls options apply to port 465 and to STARTTLS alike.
export function smtpOptions(config: MailConfig, timeouts = { connection: 10_000, greeting: 10_000, socket: 20_000 }) {
  return {
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: config.user ? { user: config.user, pass: config.password } : undefined,
    connectionTimeout: timeouts.connection,
    greetingTimeout: timeouts.greeting,
    socketTimeout: timeouts.socket,
    tls: {
      // Node's `ca` replaces the trusted CAs: the system's stay in the list.
      ...(!!config.tlsCa && { ca: [...rootCertificates, config.tlsCa] }),
      ...tlsIdentity(config.host, config.tlsServername, config.tlsRejectUnauthorized),
    },
  };
}
function transport(config: MailConfig) {
  runtime.flowplanMailTransport ??= nodemailer.createTransport(smtpOptions(config));
  return runtime.flowplanMailTransport;
}

// Tests replace the SMTP connection with their own function.
export function setMailSender(sender: Sender | undefined) {
  runtime.flowplanMailSender = sender;
}
function send(config: MailConfig, message: Message) {
  if (runtime.flowplanMailSender) return runtime.flowplanMailSender(message);
  return transport(config).sendMail({ from: config.from, ...message });
}

const escape = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const appUrl = () => (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
const instanceName = async () => (await instanceSettings()).name || "K-Note";

// Plain, readable HTML: one column, the brand colour for the button.
async function layout(
  title: string,
  paragraphs: string[],
  action?: { label: string; url: string },
  locale: Locale = contentLocale(),
  customer: boolean | "booking" = false,
) {
  // In the reader's language (fr, ru and zh from the catalogues); the
  // address goes in afterwards so the text is the same for every instance.
  const tr = translate(locale);
  const footer = (
    customer === "booking"
      ? tr("Diese E-Mail kommt von {url}, weil dort mit deiner Adresse ein Termin gebucht wurde.", "This e-mail comes from {url} because an appointment was booked there with your address.")
      : customer
      ? tr(
          "Diese E-Mail kommt von {url}, weil du dort über ein Formular eine Anfrage gestellt hast.",
          "This e-mail comes from {url} because you sent a request there through a form.",
        )
      : tr(
          "Diese E-Mail kommt von {url}. Benachrichtigungen per E-Mail stellst du in K-Note unter Einstellungen → Benachrichtigungen ein.",
          "This e-mail comes from {url}. You can change e-mail notifications in K-Note under Settings → Notifications.",
        )
  ).replace("{url}", escape(appUrl()));
  const body = paragraphs.map((p) => `<p style="margin:0 0 14px">${p}</p>`).join("");
  const button = action
    ? `<p style="margin:22px 0"><a href="${escape(action.url)}" style="background:#3b3fd8;color:#ffffff;padding:11px 18px;border-radius:8px;text-decoration:none;font-weight:600;display:inline-block">${escape(action.label)}</a></p>`
    : "";
  return `<!doctype html><html lang="${locale}"><body style="margin:0;background:#f6f4ef;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#1d1c22"><div style="max-width:520px;margin:0 auto;padding:32px 20px"><p style="font-weight:700;font-size:15px;margin:0 0 20px;color:#3b3fd8">${escape(await instanceName())}</p><h1 style="font-size:21px;margin:0 0 16px">${escape(title)}</h1>${body}${button}<p style="margin:28px 0 0;font-size:12px;color:#8a8691">${footer}</p></div></body></html>`;
}

// For other mail builders (modules/notifications/weekly-digest.ts).
export const mailLayout = layout;
export const mailEscape = escape;
export const mailAppUrl = appUrl;

// `fromName` replaces the display name of the sender (the address stays the
// instance's): "<Name> via Flowplan (<instance>)" for the inactivity
// message (#282, modules/auth/dead-man-switch.ts).
export type MailThreading = {
  // Reply-To, Message-ID ("<…@…>") and the earlier Message-IDs of the thread.
  replyTo?: string;
  messageId?: string;
  inReplyTo?: string;
  references?: string[];
  // Uploaded files (modules/platform/storage.ts), read when the mail is sent.
  attachments?: { file: string; name: string; mime: string }[];
};
// No line breaks in what goes into a header (subject, names, addresses):
// a CR or LF there would start a header of its own.
export const headerSafe = (value: string) => value.replace(new RegExp(String.raw`[\r\n\u0000-\u001f\u007f]+`, "g"), " ").trim();
const plainAddress = (value: string) => /^[^\s@<>"(),;:\\]+@[^\s@<>"(),;:\\]+$/.test(value);
export async function queueMail(to: string, subject: string, text: string, html: string, options: { fromName?: string; ics?: string } & MailThreading = {}) {
  if (!mailConfig() || !/^[^\s@]+@[^\s@]+$/.test(to)) return false;
  if (options.replyTo !== undefined && !plainAddress(options.replyTo)) return false;
  const messageIds = [options.messageId, options.inReplyTo, ...(options.references || [])].filter((m): m is string => !!m);
  if (messageIds.some((m) => !/^<[^\s<>]{1,250}@[^\s<>]{1,250}>$/.test(m))) return false;
  await orm.insert(mailQueueTable).values({
    id: id(),
    recipient: to,
    subject: headerSafe(subject).slice(0, 250),
    text,
    html,
    next_at: Date.now(),
    from_name: options.fromName ? senderName(options.fromName) : null,
    ics: options.ics ?? null,
    reply_to: options.replyTo ?? null,
    message_id: options.messageId ?? null,
    refs: options.inReplyTo || options.references?.length ? JSON.stringify({ inReplyTo: options.inReplyTo || null, references: (options.references || []).slice(-20) }) : null,
    queued_at: Date.now(),
    attachments: options.attachments?.length ? JSON.stringify(options.attachments) : null,
  });
  sendSoon();
  return true;
}
// A queued message goes out in a moment (once its request is stored), not
// only with the worker's next round a minute later; the worker stays for
// what that misses, and for retries.
const SOON_MS = 1000;
function sendSoon() {
  if (!runtime.flowplanMailOutside || runtime.flowplanMailSoon) return;
  runtime.flowplanMailOutside(() => {
    runtime.flowplanMailSoon = setTimeout(() => {
      runtime.flowplanMailSoon = undefined;
      // One under way may have read the queue before this message.
      Promise.resolve(runtime.flowplanMailRun).then(() => dispatchMail()).catch(console.error);
    }, SOON_MS);
    runtime.flowplanMailSoon.unref?.();
  });
}
// A new Message-ID in the domain of the instance's sender address.
export function newMessageId(config = mailConfig()) {
  const domain = (config ? senderAddress(config) : "").split("@")[1]?.replace(/[^a-z0-9.-]/gi, "") || "flowplan.invalid";
  return `<${id()}@${domain}>`;
}
// The files of a queued mail; a file gone meanwhile is left out.
async function queuedAttachments(value: string | null) {
  if (!value) return undefined;
  let list: { file?: unknown; name?: unknown; mime?: unknown }[] = [];
  try {
    list = JSON.parse(value);
  } catch {
    return undefined;
  }
  const { readUpload } = await import("@/modules/platform/storage");
  const out: { filename: string; content: Buffer; contentType: string }[] = [];
  for (const a of Array.isArray(list) ? list : []) {
    const file = z.string().regex(/^[a-f0-9-]{36}$/i).safeParse(a.file).data;
    if (file === undefined) continue;
    const content = await readUpload(file);
    if (content) out.push({ filename: headerSafe(String(a.name || "file")).slice(0, 200) || "file", content, contentType: String(a.mime || "application/octet-stream") });
  }
  return out.length ? out : undefined;
}
// A display name without line breaks, quotes or angle brackets.
export const senderName = (name: string) =>
  name.replace(/[\r\n\t"<>\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
// The address of SMTP_FROM ("Flowplan <x@y>" or "x@y").
export function senderAddress(config: MailConfig) {
  return (/<([^<>\s]+@[^<>\s]+)>\s*$/.exec(config.from)?.[1] || config.from).trim();
}

// Account e-mails with one link: confirm the address, reset the password.
export async function queueLinkMail(input: {
  to: string;
  subject: string;
  title: string;
  lines: string[];
  label: string;
  url: string;
}) {
  const text = `${input.lines.join("\n\n")}\n\n${input.url}\n`;
  const html = await layout(input.title, input.lines.map(escape), { label: input.label, url: input.url });
  return await queueMail(input.to, input.subject, text, html);
}

// E-mails to people outside the instance (customer portal): their own
// language, a footer that says why they get it.
export async function queueCustomerMail(input: {
  to: string;
  subject: string;
  title: string;
  lines: string[];
  label: string;
  url: string;
  locale: Locale;
}) {
  const text = `${input.lines.join("\n\n")}\n\n${input.url}\n`;
  const html = await layout(input.title, input.lines.map(escape), { label: input.label, url: input.url }, input.locale, true);
  return await queueMail(input.to, input.subject, text, html);
}

// A copy of a form answer for the person who sent it: the form's text,
// the answers as a list and, with the customer portal, the private link.
export async function queueFormConfirmationMail(input: {
  to: string;
  subject: string;
  title: string;
  lines: string[];
  answers: { question: string; answer: string }[];
  heading: string;
  action?: { label: string; url: string };
  locale: Locale;
}) {
  const list = input.answers.map((a) => `${a.question}: ${a.answer}`);
  const text = [
    ...input.lines,
    ...(list.length ? [`${input.heading}\n${list.map((l) => `- ${l}`).join("\n")}`] : []),
    ...(input.action ? [input.action.url] : []),
  ].join("\n\n");
  const items = input.answers
    .map((a) => `<li style="margin:0 0 6px"><strong>${escape(a.question)}</strong><br>${escape(a.answer).replace(/\n/g, "<br>")}</li>`)
    .join("");
  const paragraphs = [
    ...input.lines.map(escape),
    ...(items ? [`<strong>${escape(input.heading)}</strong></p><ul style="margin:0 0 14px;padding-left:18px">${items}</ul><p style="margin:0">`] : []),
  ];
  const html = await layout(input.title, paragraphs, input.action, input.locale, true);
  return await queueMail(input.to, input.subject, `${text}\n`, html);
}

export async function queueInviteMail(input: {
  email: string;
  inviter: string;
  workspace: string;
  guest: boolean;
  // A single shared page (modules/workspaces/page-share.ts).
  page?: string;
  // The invitation's own link: works with any account that opens it.
  token?: string;
}) {
  const url = input.token ? `${appUrl()}/?invite=${input.token}` : appUrl();
  // The invited person's language if they have an account, else the inviter's.
  const [known] = await orm.select({ id: usersTable.id }).from(usersTable).where(sql`lower(${usersTable.email}) = lower(${input.email})`).limit(1);
  const locale = known ? (await userLocale(known.id)) : contentLocale();
  const t = translate(locale);
  const role = input.guest ? t("als Gast ", "as a guest ") : "";
  const subject = input.page
    ? t(`${input.inviter} hat „${input.page}“ mit dir geteilt`, `${input.inviter} shared “${input.page}” with you`)
    : t(
        `${input.inviter} hat dich ${role}zu „${input.workspace}“ eingeladen`,
        `${input.inviter} invited you ${role}to “${input.workspace}”`,
      );
  // A shared page: only that page (and what is below it) becomes visible.
  const what = input.page
    ? t(`die Seite „${input.page}“ im Arbeitsbereich „${input.workspace}“`, `the page “${input.page}” in the workspace “${input.workspace}”`)
    : null;
  const text = what
    ? t(
        `${input.inviter} hat ${what} in ${await instanceName()} mit dir geteilt.\n\nMelde dich mit dieser E-Mail-Adresse an (oder erstelle ein Konto), dann ist die Seite sofort da:\n${url}\n`,
        `${input.inviter} shared ${what} in ${await instanceName()} with you.\n\nSign in with this e-mail address (or create an account) and the page is there right away:\n${url}\n`,
      )
    : t(
        `${input.inviter} hat dich ${role}zum Arbeitsbereich „${input.workspace}“ in ${await instanceName()} eingeladen.\n\nMelde dich mit dieser E-Mail-Adresse an, dann ist der Arbeitsbereich sofort da:\n${url}\n`,
        `${input.inviter} invited you ${role}to the workspace “${input.workspace}” in ${await instanceName()}.\n\nSign in with this e-mail address and the workspace is there right away:\n${url}\n`,
      );
  const html = await layout(
    input.page ? t(`„${input.page}“ wurde mit dir geteilt`, `“${input.page}” was shared with you`) : t(`Einladung zu „${input.workspace}“`, `Invitation to “${input.workspace}”`),
    input.page
      ? [
          t(
            `${escape(input.inviter)} hat die Seite <strong>${escape(input.page)}</strong> im Arbeitsbereich ${escape(input.workspace)} mit dir geteilt.`,
            `${escape(input.inviter)} shared the page <strong>${escape(input.page)}</strong> in the workspace ${escape(input.workspace)} with you.`,
          ),
          t(
            "Melde dich mit dieser E-Mail-Adresse an (oder erstelle ein Konto), dann ist die Seite sofort da.",
            "Sign in with this e-mail address (or create an account) and the page is there right away.",
          ),
        ]
      : [
      t(
        `${escape(input.inviter)} hat dich ${role}zum Arbeitsbereich <strong>${escape(input.workspace)}</strong> eingeladen.`,
        `${escape(input.inviter)} invited you ${role}to the workspace <strong>${escape(input.workspace)}</strong>.`,
      ),
      t(
        "Melde dich mit dieser E-Mail-Adresse an, dann ist der Arbeitsbereich sofort da.",
        "Sign in with this e-mail address and the workspace is there right away.",
      ),
        ],
    { label: t("K-Note öffnen", "Open K-Note"), url },
    locale,
  );
  return await queueMail(input.email, subject, text, html);
}

// A page shared with an existing account (modules/workspaces/page-share.ts): right away,
// not with the next summary, unless the person turned e-mails for shared
// pages off. Returns whether a mail was queued.
export async function queueShareMail(input: { userId: string; inviter: string; pageId: string; page: string; workspace: string }) {
  const u = usersTable;
  const [user] = await orm.select({ email: u.email, disabled: u.disabled, demo_until: u.demo_until }).from(u).where(eq(u.id, input.userId)).limit(1);
  if (!user || user.disabled || user.demo_until) return false;
  // Raw: a SELECT without a table, the platform's preference test alone.
  if (!(await one(`SELECT 1 WHERE ${notificationOn("email", "?", "'share'")}`, input.userId))) return false;
  const t = translate(await userLocale(input.userId));
  const url = `${appUrl()}/#page=${input.pageId}`;
  const subject = t(`${input.inviter} hat „${input.page}“ mit dir geteilt`, `${input.inviter} shared “${input.page}” with you`);
  const text = t(
    `${input.inviter} hat die Seite „${input.page}“ im Arbeitsbereich „${input.workspace}“ in ${await instanceName()} mit dir geteilt.\n\nÖffnen:\n${url}\n`,
    `${input.inviter} shared the page “${input.page}” in the workspace “${input.workspace}” in ${await instanceName()} with you.\n\nOpen it:\n${url}\n`,
  );
  const html = await layout(
    subject,
    [
      t(
        `${escape(input.inviter)} hat die Seite <strong>${escape(input.page)}</strong> im Arbeitsbereich ${escape(input.workspace)} mit dir geteilt.`,
        `${escape(input.inviter)} shared the page <strong>${escape(input.page)}</strong> in the workspace ${escape(input.workspace)} with you.`,
      ),
    ],
    { label: t("Seite öffnen", "Open page"), url },
    await userLocale(input.userId),
  );
  return await queueMail(user.email, subject, text, html);
}
// sharePage (modules/workspaces/page-share.ts) reaches it through this slot.
registerShareMail(queueShareMail, () => !!mailConfig());

// Unread notifications older than a few minutes (not seen in the app
// meanwhile) are bundled into one e-mail per person.
const DIGEST_DELAY_MS = 10 * 60_000;
export async function queueNotificationDigests(now = Date.now()) {
  if (!mailConfig()) return 0;
  const cutoff = new Date(now - DIGEST_DELAY_MS).toISOString().replace("T", " ").slice(0, 19);
  const n = notificationsTable,
    u = usersTable;
  const pending = await orm
    .select({
      id: n.id,
      user_id: u.id,
      body: sql<string>`${n.body}`,
      subtype: n.subtype,
      params: n.params,
      markup: n.markup,
      page_id: n.page_id,
      row_id: n.row_id,
      thread_id: n.thread_id,
      link: n.link,
      kind: n.kind,
      email: u.email,
      name: u.name,
    })
    .from(n)
    .innerJoin(u, eq(u.id, n.user_id))
    .where(
      and(
        isNull(n.read_at),
        isNull(n.emailed_at),
        lte(n.created_at, cutoff),
        eq(u.disabled, 0),
        isNull(u.demo_until),
        like(u.email, "%@%"),
        // The platform's preference test, written for qualified columns.
        sql.raw(notificationOn("email", '"notifications"."user_id"', `COALESCE("notifications"."kind",'comment')`)),
      ),
    )
    .orderBy(asc(n.created_at))
    .limit(2000);
  const byUser = new Map<string, typeof pending>();
  for (const n of pending) byUser.set(n.user_id, [...(byUser.get(n.user_id) || []), n]);
  const url = appUrl();
  let queued = 0;
  // Behind a journal PIN not entered: only that the journal is locked.
  const locked = await lockedNotification();
  await transaction(async () => {
    for (const items of byUser.values()) {
      const first = items[0];
      const locale = await userLocale(first.user_id);
      const t = translate(locale);
      // A date reminder's date in the person's language and clock (#1157).
      const hours = await userClockHours(first.user_id, locale);
      const body = async (n: (typeof items)[number]) => ((await locked(n)) ? localizedMessage(LOCKED_NOTICE, locale) : notificationBody(n, locale, hours));
      const link = (n: (typeof items)[number]) =>
        n.page_id
          ? `${url}/#page=${n.page_id}${n.row_id ? `&row=${n.row_id}` : ""}${n.thread_id ? `&thread=${n.thread_id}` : ""}`
          : `${url}${notificationUrl(n)}`;
      const shown = items.slice(0, 20);
      const more = items.length - shown.length;
      const andMore = t(`… und ${more} weitere`, `… and ${more} more`);
      const subject =
        items.length === 1
          ? (await body(first))
          : t(`${items.length} neue Benachrichtigungen in ${await instanceName()}`, `${items.length} new notifications in ${await instanceName()}`);
      const text = `${t("Hallo", "Hello")} ${first.name},\n\n${(await mapAsync(shown, async (n) => `• ${await body(n)}\n  ${link(n)}`)).join("\n")}${more > 0 ? `\n${andMore}` : ""}\n\n${t("Posteingang", "Inbox")}: ${url}/#inbox\n`;
      const html = await layout(
        items.length === 1
          ? t("Neue Benachrichtigung", "New notification")
          : t(`${items.length} neue Benachrichtigungen`, `${items.length} new notifications`),
        [
          t(`Hallo ${escape(first.name)}, das ist in K-Note passiert:`, `Hello ${escape(first.name)}, this happened in K-Note:`),
          `<ul style="padding-left:18px;margin:0">${(await mapAsync(shown, async (n) =>
            // A formatted message (#330) keeps its formatting and its own
            // links; the notification's link follows it (no link in a link).
            n.markup && !(await locked(n))
              ? `<li style="margin:0 0 8px">${notifyHtml(n.markup, "color:#3b3fd8")} · <a href="${escape(link(n))}" style="color:#3b3fd8">${escape(t("Öffnen", "Open"))}</a></li>`
              : `<li style="margin:0 0 8px"><a href="${escape(link(n))}" style="color:#3b3fd8">${escape(await body(n))}</a></li>`,
          ))
            .join("")}${more > 0 ? `<li>${andMore}</li>` : ""}</ul>`,
        ],
        { label: t("Posteingang öffnen", "Open inbox"), url: `${url}/#inbox` },
        locale,
      );
      if (await queueMail(first.email, subject, text, html)) queued++;
      for (const n of items)
        await orm.update(notificationsTable).set({ emailed_at: nowText() }).where(eq(notificationsTable.id, n.id));
    }
  });
  return queued;
}

// Attempts before a message is given up. Given-up messages count as an
// incident until an administrator acknowledges, retries or discards them
// (modules/notifications/mail-failures.ts, #1208).
export const MAIL_ATTEMPTS = 8;
// Acknowledged given-up messages are kept this long for troubleshooting.
export const MAIL_RESOLVED_KEEP_DAYS = 30;

// Sends what is due; failed messages are retried with a growing pause and
// given up after MAIL_ATTEMPTS attempts.
export async function flushMailQueue(now = Date.now()) {
  const config = mailConfig();
  if (!config || (await workersPaused())) return;
  const q = mailQueueTable;
  const due = await orm
    .select({ id: q.id, recipient: q.recipient, subject: q.subject, text: q.text, html: q.html, attempts: q.attempts, from_name: q.from_name, ics: q.ics, reply_to: q.reply_to, message_id: q.message_id, refs: q.refs, attachments: q.attachments })
    .from(q)
    .where(and(isNull(q.sent_at), lt(q.attempts, MAIL_ATTEMPTS), lte(q.next_at, now)))
    .orderBy(asc(q.next_at))
    .limit(50);
  for (const mail of due) {
    // Claim it first: another run (worker, immediate dispatch) must not
    // send the same message at the same time.
    if (!(await changes(orm.update(q).set({ next_at: Date.now() + 10 * 60_000 }).where(and(eq(q.id, mail.id), isNull(q.sent_at), lte(q.next_at, now))))))
      continue;
    try {
      await send(config, {
        to: mail.recipient,
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
        ...(!!mail.from_name && { from: { name: mail.from_name, address: senderAddress(config) } }),
        ...(!!mail.ics && { icalEvent: { method: /^METHOD:(\w+)/m.exec(mail.ics)?.[1] ?? "REQUEST", content: mail.ics } }),
        ...threadingOf(mail),
        ...(!!mail.attachments && { attachments: await queuedAttachments(mail.attachments) }),
      });
      const sentAt = Date.now();
      await orm.update(q).set({ sent_at: sentAt, error: null }).where(eq(q.id, mail.id));
      // The address takes mail again: earlier given-up messages to it are
      // resolved by themselves (acked_by NULL), kept in the history.
      await orm
        .update(q)
        .set({ acked_at: sentAt, acked_by: null })
        .where(and(eq(q.recipient, mail.recipient), isNull(q.sent_at), gte(q.attempts, MAIL_ATTEMPTS), isNull(q.acked_at)));
    } catch (error) {
      const attempts = mail.attempts + 1;
      const failedAt = Date.now();
      await orm
        .update(q)
        .set({ attempts, next_at: failedAt + Math.min(6 * 3600_000, 60_000 * 2 ** attempts), error: (errorMessage(error) || "Unknown error").slice(0, 500), failed_at: failedAt })
        .where(eq(q.id, mail.id));
    }
  }
  // Sent mail is kept a week for the overview, then removed; acknowledged
  // given-up mail MAIL_RESOLVED_KEEP_DAYS after the acknowledgement.
  await orm.delete(q).where(and(isNotNull(q.sent_at), lt(q.sent_at, now - 7 * 86400_000)));
  await orm.delete(q).where(and(isNull(q.sent_at), isNotNull(q.acked_at), lt(q.acked_at, now - MAIL_RESOLVED_KEEP_DAYS * 86400_000)));
}

type MailRefs = { inReplyTo?: string | null; references?: string[] };
function threadingOf(mail: { reply_to: string | null; message_id: string | null; refs: string | null }) {
  let refs: MailRefs = {};
  try {
    refs = mail.refs ? JSON.parse(mail.refs) : {};
  } catch {
    refs = {};
  }
  return {
    ...(!!mail.reply_to && { replyTo: mail.reply_to }),
    ...(!!mail.message_id && { messageId: mail.message_id }),
    ...(!!refs.inReplyTo && { inReplyTo: refs.inReplyTo }),
    ...(Array.isArray(refs.references) && refs.references.length > 0 && { references: refs.references.flatMap((r) => z.string().safeParse(r).data ?? []) }),
  };
}

export function dispatchMail() {
  runtime.flowplanMailRun ??= flushMailQueue()
    .catch((error) => console.error("E-Mail-Versand fehlgeschlagen", error))
    .finally(() => {
      runtime.flowplanMailRun = undefined;
    });
  return runtime.flowplanMailRun;
}

export function startMailWorker(queueWeeklyDigests: () => Promise<number>) {
  if (runtime.flowplanMailTimer || !mailConfig()) return;
  runtime.flowplanMailOutside = AsyncLocalStorage.snapshot();
  runtime.flowplanMailTimer = setInterval(async () => {
    if (await workersPaused()) return;
    // Digests are put together by the leader (cluster mode); every instance
    // sends from the queue (each message is claimed before it goes).
    await leaderDuty("digests", async () => {
      try {
        await queueNotificationDigests();
      } catch (error) {
        console.error("E-Mail-Zusammenfassung fehlgeschlagen", error);
      }
      // The weekly digest (Monday 07:00 in each person's time zone) goes into
      // the same queue. The worker entry loads the digest only when due.
      await queueWeeklyDigests()
        .catch((error) => console.error("Wöchentliche Zusammenfassung fehlgeschlagen", error));
    });
    await dispatchMail();
  }, 60_000);
  runtime.flowplanMailTimer.unref?.();
}

// For the administration: configuration (without secrets) and queue state.
export async function mailStatus() {
  const config = mailConfig();
  const q = mailQueueTable;
  const count = async (where: SQL | undefined) => Number((await orm.select({ n: countRows() }).from(q).where(where))[0]?.n || 0);
  return {
    configured: !!config,
    host: config ? `${config.host}:${config.port}${config.secure ? " (TLS)" : ""}` : null,
    // Certificate checks (#286): the name checked against, and whether
    // SMTP_TLS_REJECT_UNAUTHORIZED=false switched verification off.
    tlsServername: config?.tlsServername || null,
    tlsUnverified: !!config && !config.tlsRejectUnauthorized,
    from: config?.from || null,
    pending: await count(and(isNull(q.sent_at), lt(q.attempts, MAIL_ATTEMPTS))),
    // Given up and not yet acknowledged (#1208): what counts as an incident.
    failed: await count(and(isNull(q.sent_at), gte(q.attempts, MAIL_ATTEMPTS), isNull(q.acked_at))),
    // Given up and acknowledged: history only.
    resolved: await count(and(isNull(q.sent_at), gte(q.attempts, MAIL_ATTEMPTS), isNotNull(q.acked_at))),
    sentWeek: await count(isNotNull(q.sent_at)),
    lastError: (await orm.select({ error: q.error }).from(q).where(and(isNotNull(q.error), isNull(q.acked_at))).orderBy(desc(q.next_at)).limit(1))[0]?.error || null,
  };
}

// What to do about a certificate error (#286): the test e-mail and the move check.
export function smtpTlsHint(message: string) {
  if (hostnameProblem(message))
    return ct(
      " – das Zertifikat gilt für einen anderen Namen als SMTP_HOST: gib den Namen aus dem Zertifikat in SMTP_TLS_SERVERNAME an (bei eigener CA zusätzlich SMTP_TLS_CA).",
      " – the certificate is for another name than SMTP_HOST: give the name in the certificate in SMTP_TLS_SERVERNAME (with a private CA also SMTP_TLS_CA).",
    );
  if (certificateProblem(message))
    return ct(" – trägt der SMTP-Server ein eigenes oder selbst signiertes Zertifikat, gib dessen CA in SMTP_TLS_CA an.", " – if the SMTP server uses a private or self-signed certificate, give its CA in SMTP_TLS_CA.");
  return "";
}
// What to do when the server refuses the login (#793). "504 5.7.4
// Unrecognized authentication type" and Microsoft 365's "5.7.139 …
// SmtpClientAuthentication is disabled" refuse the login method; "535" (e.g.
// "5.7.3 Authentication unsuccessful", "5.7.8") the user name or password.
export function smtpAuthHint(message: string) {
  if (/\b5\.7\.4\b|\b5\.7\.139\b|Unrecognized authentication type|SmtpClientAuthentication/i.test(message))
    return ct(
      " – der Server lehnt die Anmeldeart ab: nutze Port 587 mit STARTTLS (SMTP_PORT=587, SMTP_SECURE leer oder false), schalte bei Microsoft 365 SMTP AUTH für das Postfach frei oder lass SMTP_USER für ein Relay ohne Anmeldung leer.",
      " – the server rejects the login method: use port 587 with STARTTLS (SMTP_PORT=587, SMTP_SECURE empty or false), enable SMTP AUTH for the mailbox (Microsoft 365) or leave SMTP_USER empty for a relay without login.",
    );
  if (/\b535\b|\b5\.7\.3\b|\b5\.7\.8\b|Invalid login|\bEAUTH\b/.test(message))
    return ct(
      " – der Server lehnt Benutzername oder Passwort ab: prüfe SMTP_USER und SMTP_PASSWORD (bei Microsoft 365 muss SMTP AUTH für das Postfach freigeschaltet sein; mit Zwei-Faktor-Anmeldung braucht es ein App-Passwort).",
      " – the server rejects the user name or password: check SMTP_USER and SMTP_PASSWORD (with Microsoft 365, SMTP AUTH has to be enabled for the mailbox; with two-factor sign-in an app password is needed).",
    );
  return "";
}
// The advice for a failed SMTP connection: certificate or login.
export const smtpHint = (message: string) => smtpTlsHint(message) || smtpAuthHint(message);

// Admin test: sent right away (not queued) so the answer shows the result.
export async function sendTestMail(to: string) {
  const config = mailConfig();
  if (!config) throw new HttpError(400, "Kein SMTP-Server eingerichtet (SMTP_HOST).");
  try {
    await send(config, {
      to,
      subject: ct(`Test-E-Mail von ${await instanceName()}`, `Test e-mail from ${await instanceName()}`),
      text: ct(`Der E-Mail-Versand von ${appUrl()} funktioniert.`, `Sending e-mail from ${appUrl()} works.`),
      html: await layout(ct("E-Mail-Versand funktioniert", "Sending e-mail works"), [
        ct(`Diese Test-E-Mail wurde von ${escape(appUrl())} gesendet.`, `This test e-mail was sent from ${escape(appUrl())}.`),
      ]),
    });
  } catch (error) {
    const message = errorMessage(error) || "Unknown error";
    const hint = smtpHint(message);
    throw new HttpError(502, ct(`Senden fehlgeschlagen: ${message}${hint}`, `Sending failed: ${message}${hint}`), { service: "smtp", host: config.host });
  }
}
