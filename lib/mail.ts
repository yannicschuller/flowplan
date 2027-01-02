import { AsyncLocalStorage } from "node:async_hooks";
import { readFileSync } from "node:fs";
import { rootCertificates } from "node:tls";
import { certificateProblem, hostnameProblem, tlsIdentity, tlsServername, tlsVerifyOff } from "./tls-trust";
// E-mail over SMTP: invitations and a summary of unread notifications.
// Messages go into a persistent queue (like push) and are sent by a worker
// with retries, so a slow or failing mail server never blocks a request.
// Without SMTP_HOST nothing is queued or sent.
import nodemailer, { type Transporter } from "nodemailer";
import { all, id, one, run, transaction, nowText } from "./db";
import { HttpError } from "./auth";
import { instanceSettings } from "./instance-settings";
import { contentLocale, ct } from "./content-locale";
import { translate, type Locale } from "./i18n";
import { localizedMessage } from "./i18n-errors";
import { notificationBody } from "./notification-body";
import { userClockHours } from "./user-clock";
import { userLocale } from "./user-locale";
import { notificationOn } from "./notification-kinds";
import { notificationUrl } from "./page-location";
import { LOCKED_NOTICE, lockedNotification } from "./journal-extras";
import { notifyHtml } from "./notify-text";
import { forEachLimited, mapAsync } from "./each-async";
import { dutiesStopped, leaderDuty } from "./cluster/leader";
import { workersPaused } from "./instance-read-only";
import { runQueue } from "./queue-runs";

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
  /** false only with SMTP_TLS_REJECT_UNAUTHORIZED=false (lib/tls-trust.ts). */
  tlsRejectUnauthorized: boolean;
};

// SMTP_FROM as written in a .env or compose file, where quotes around the
// whole value can stay part of it. nodemailer refuses such a sender, and a
// name with an "@" that is not quoted; both went out before version 11.
export function senderSetting(value: string | undefined) {
  const from = (value || "").trim().replace(/^(["'])([^"']*)\1$/, "$2").trim();
  const named = /^([^"<>]*@[^"<>]*)<([^<>\s]+@[^<>\s]+)>$/.exec(from);
  return named ? `"${named[1].trim().replace(/\\/g, "")}" <${named[2]}>` : from;
}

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
    from: senderSetting(process.env.SMTP_FROM) || `Flowplan <${process.env.SMTP_USER || "flowplan@localhost"}>`,
    tlsCa: tlsCaOf(process.env.SMTP_TLS_CA),
    tlsServername: tlsServername("SMTP"),
    tlsRejectUnauthorized: !tlsVerifyOff("SMTP"),
  };
}
// An own certificate authority, as file path or PEM text (also with "\n"
// for line breaks, as in a one-line environment variable) – the same form
// as LDAP_TLS_CA. An internal server with a self-signed or private-CA
// certificate needs its CA here (#286); SMTP_TLS_REJECT_UNAUTHORIZED=false
// is the explicit, warned-about last resort (lib/tls-trust.ts).
export { certificateProblem, hostnameProblem };
export function tlsCaOf(value: string | undefined) {
  const ca = value?.trim();
  if (!ca) return undefined;
  return ca.startsWith("-----BEGIN") ? ca.replace(/\\n/g, "\n") : readFileSync(ca, "utf8");
}

// ics: an iCalendar invitation (#953, lib/scheduling/ics.ts) sent as the
// message's text/calendar part with its METHOD (REQUEST, CANCEL).
// Replies to requesters (#1093, lib/requester-mail.ts) add their Reply-To,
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
type Sender = (message: Message) => Promise<unknown>;
const runtime = globalThis as unknown as {
  flowplanMailTransport?: Transporter;
  flowplanMailTimer?: ReturnType<typeof setInterval>;
  // Runs something outside the request (and transaction) it is asked in.
  flowplanMailOutside?: ReturnType<typeof AsyncLocalStorage.snapshot>;
  flowplanMailSoon?: ReturnType<typeof setTimeout>;
  flowplanMailSender?: Sender;
};

// The connection to the SMTP server – also used by the move check
// (lib/instance-move.ts). An own CA (SMTP_TLS_CA) is trusted in addition to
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
      ...(config.tlsCa ? { ca: [...rootCertificates, config.tlsCa] } : {}),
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
const instanceName = async () => (await instanceSettings()).name || "Flowplan";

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
          "Diese E-Mail kommt von {url}. Benachrichtigungen per E-Mail stellst du in Flowplan unter Einstellungen → Benachrichtigungen ein.",
          "This e-mail comes from {url}. You can change e-mail notifications in Flowplan under Settings → Notifications.",
        )
  ).replace("{url}", escape(appUrl()));
  const body = paragraphs.map((p) => `<p style="margin:0 0 14px">${p}</p>`).join("");
  const button = action
    ? `<p style="margin:22px 0"><a href="${escape(action.url)}" style="background:#3b3fd8;color:#ffffff;padding:11px 18px;border-radius:8px;text-decoration:none;font-weight:600;display:inline-block">${escape(action.label)}</a></p>`
    : "";
  return `<!doctype html><html lang="${locale}"><body style="margin:0;background:#f6f4ef;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#1d1c22"><div style="max-width:520px;margin:0 auto;padding:32px 20px"><p style="font-weight:700;font-size:15px;margin:0 0 20px;color:#3b3fd8">${escape(await instanceName())}</p><h1 style="font-size:21px;margin:0 0 16px">${escape(title)}</h1>${body}${button}<p style="margin:28px 0 0;font-size:12px;color:#8a8691">${footer}</p></div></body></html>`;
}

// For other mail builders (lib/weekly-digest.ts).
export const mailLayout = layout;
export const mailEscape = escape;
export const mailAppUrl = appUrl;

// `fromName` replaces the display name of the sender (the address stays the
// instance's): "<Name> via Flowplan (<instance>)" for the inactivity
// message (#282, lib/dead-man-switch.ts).
export type MailThreading = {
  // Reply-To, Message-ID ("<…@…>") and the earlier Message-IDs of the thread.
  replyTo?: string;
  messageId?: string;
  inReplyTo?: string;
  references?: string[];
  // Uploaded files (lib/storage.ts), read when the mail is sent.
  attachments?: { file: string; name: string; mime: string }[];
};
// No line breaks in what goes into a header (subject, names, addresses):
// a CR or LF there would start a header of its own.
export const headerSafe = (value: string) => value.replace(/[\r\n\u0000-\u001f\u007f]+/g, " ").trim();
const plainAddress = (value: string) => /^[^\s@<>"(),;:\\]+@[^\s@<>"(),;:\\]+$/.test(value);
// Mail people wait for goes ahead of what is queued already (digests of
// hundreds of people): the queue is sent in the order of next_at, and theirs
// lies this far back. Account links first, then invitations.
const AHEAD_MS = { link: 2 * 86_400_000, invite: 86_400_000 };
export async function queueMail(to: string, subject: string, text: string, html: string, options: { fromName?: string; ics?: string; ahead?: keyof typeof AHEAD_MS } & MailThreading = {}) {
  if (!mailConfig() || !/^[^\s@]+@[^\s@]+$/.test(to)) return false;
  if (options.replyTo !== undefined && !plainAddress(options.replyTo)) return false;
  const messageIds = [options.messageId, options.inReplyTo, ...(options.references || [])].filter((m): m is string => !!m);
  if (messageIds.some((m) => !/^<[^\s<>]{1,250}@[^\s<>]{1,250}>$/.test(m))) return false;
  await run(
    "INSERT INTO mail_queue(id,recipient,subject,text,html,next_at,from_name,ics,reply_to,message_id,refs,attachments,queued_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
    id(),
    to,
    headerSafe(subject).slice(0, 250),
    text,
    html,
    Date.now() - (options.ahead ? AHEAD_MS[options.ahead] : 0),
    options.fromName ? senderName(options.fromName) : null,
    options.ics ?? null,
    options.replyTo ?? null,
    options.messageId ?? null,
    options.inReplyTo || options.references?.length ? JSON.stringify({ inReplyTo: options.inReplyTo || null, references: (options.references || []).slice(-20) }) : null,
    options.attachments?.length ? JSON.stringify(options.attachments) : null,
    Date.now(),
  );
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
      void dispatchMail();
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
  const { readUpload } = await import("./storage");
  const out: { filename: string; content: Buffer; contentType: string }[] = [];
  for (const a of Array.isArray(list) ? list : []) {
    if (typeof a.file !== "string" || !/^[a-f0-9-]{36}$/i.test(a.file)) continue;
    const content = await readUpload(a.file);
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
// `waiting: false`: nobody sits in front of it, it takes its turn.
export async function queueLinkMail(input: {
  to: string;
  subject: string;
  title: string;
  lines: string[];
  label: string;
  url: string;
  waiting?: boolean;
}) {
  const text = `${input.lines.join("\n\n")}\n\n${input.url}\n`;
  const html = await layout(input.title, input.lines.map(escape), { label: input.label, url: input.url });
  return await queueMail(input.to, input.subject, text, html, input.waiting === false ? {} : { ahead: "link" });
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
  // A single shared page (lib/page-share.ts).
  page?: string;
  // The invitation's own link: works with any account that opens it.
  token?: string;
}) {
  const url = input.token ? `${appUrl()}/?invite=${input.token}` : appUrl();
  // The invited person's language if they have an account, else the inviter's.
  const known = await one<{ id: string }>("SELECT id FROM users WHERE lower(email)=lower(?)", input.email);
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
    { label: t("Flowplan öffnen", "Open Flowplan"), url },
    locale,
  );
  return await queueMail(input.email, subject, text, html, { ahead: "invite" });
}

// A page shared with an existing account (lib/page-share.ts): right away,
// not with the next summary, unless the person turned e-mails for shared
// pages off. Returns whether a mail was queued.
export async function queueShareMail(input: { userId: string; inviter: string; pageId: string; page: string; workspace: string }) {
  const user = await one<{ email: string; disabled: number; demo_until: number | null }>("SELECT email,disabled,demo_until FROM users WHERE id=?", input.userId);
  if (!user || user.disabled || user.demo_until) return false;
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

// Unread notifications older than a few minutes (not seen in the app
// meanwhile) are bundled into one e-mail per person.
const DIGEST_DELAY_MS = 10 * 60_000;
export async function queueNotificationDigests(now = Date.now()) {
  if (!mailConfig()) return 0;
  const cutoff = new Date(now - DIGEST_DELAY_MS).toISOString().replace("T", " ").slice(0, 19);
  const pending = await all<{
    id: string;
    user_id: string;
    body: string;
    subtype: string | null;
    params: string | null;
    markup: string | null;
    page_id: string | null;
    row_id: string | null;
    thread_id: string | null;
    link: string | null;
    kind: string | null;
    email: string;
    name: string;
  }>(
    `SELECT n.id,n.user_id,n.body,n.subtype,n.params,n.markup,n.page_id,n.row_id,n.thread_id,n.link,n.kind,u.email,u.name FROM notifications n
     JOIN users u ON u.id=n.user_id
     WHERE n.read_at IS NULL AND n.emailed_at IS NULL AND n.created_at<=? AND u.disabled=0 AND u.demo_until IS NULL
       AND u.email LIKE '%@%'
       AND ${notificationOn("email", "n.user_id", "COALESCE(n.kind,'comment')")}
     ORDER BY n.created_at LIMIT 2000`,
    cutoff,
  );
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
          t(`Hallo ${escape(first.name)}, das ist in Flowplan passiert:`, `Hello ${escape(first.name)}, this happened in Flowplan:`),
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
        await run("UPDATE notifications SET emailed_at=? WHERE id=?", nowText(), n.id);
    }
  });
  return queued;
}

// Attempts before a message is given up. Given-up messages count as an
// incident until an administrator acknowledges, retries or discards them
// (lib/mail-failures.ts, #1208).
export const MAIL_ATTEMPTS = 8;
// Acknowledged given-up messages are kept this long for troubleshooting.
export const MAIL_RESOLVED_KEEP_DAYS = 30;

type QueuedMail = { id: string; recipient: string; subject: string; text: string; html: string; attempts: number; from_name: string | null; ics: string | null; reply_to: string | null; message_id: string | null; refs: string | null; attachments: string | null };
// Mails under way at the same time, each on a connection of its own: few,
// mail servers limit how many one client may open.
const MAILS_AT_ONCE = 3;
// Nothing gets through at the moment (nodemailer's codes: no connection, no
// name, the login refused): the next mail would fail in the same way.
const serverAway = (error: unknown) => /^(ECONN|ETIMEDOUT|ESOCKET|EDNS|ETLS|EAUTH|EHOSTUNREACH|ENETUNREACH)/.test(String((error as { code?: unknown } | null)?.code || ""));

// Sends what is due, each time the next one in the queue, so that a mail
// queued ahead of the others (`ahead`) is not kept waiting by those already
// there. Failed messages are retried with a growing pause and given up
// after MAIL_ATTEMPTS attempts. When the mail server does not answer, the
// run ends with that one: the others keep their attempts for the next round.
export async function flushMailQueue(now = Date.now()) {
  const config = mailConfig();
  if (!config || (await workersPaused())) return;
  // Two mails to one address one after the other: an invitation and its
  // cancellation, or the replies of a thread, arrive in their order.
  const busy = new Set<string>();
  let away = false;
  const lane = async () => {
    while (!away && !dutiesStopped() && !(await workersPaused())) {
      const at = Math.max(now, Date.now());
      const waiting = await all<{ id: string; recipient: string }>(
        "SELECT id,recipient FROM mail_queue WHERE sent_at IS NULL AND attempts<? AND next_at<=? ORDER BY next_at,seq LIMIT 50",
        MAIL_ATTEMPTS,
        at,
      );
      const next = waiting.find((m) => !busy.has(m.recipient));
      if (!next) return;
      busy.add(next.recipient);
      try {
        // Claim it first: another run (worker, immediate dispatch) must not
        // send the same message at the same time.
        if (!(await run("UPDATE mail_queue SET next_at=? WHERE id=? AND sent_at IS NULL AND next_at<=?", at + 10 * 60_000, next.id, at)).changes) continue;
        const mail = await one<QueuedMail>("SELECT id,recipient,subject,text,html,attempts,from_name,ics,reply_to,message_id,refs,attachments FROM mail_queue WHERE id=?", next.id);
        if (mail && (await sendQueued(config, mail, at))) away = true;
      } finally {
        busy.delete(next.recipient);
      }
    }
  };
  // An error of one lane is thrown once the others have ended too: a run
  // that began meanwhile would write to the same addresses beside them.
  await forEachLimited(Array.from({ length: MAILS_AT_ONCE }), MAILS_AT_ONCE, lane);
  // Sent mail is kept a week for the overview, then removed; acknowledged
  // given-up mail MAIL_RESOLVED_KEEP_DAYS after the acknowledgement.
  await run("DELETE FROM mail_queue WHERE sent_at IS NOT NULL AND sent_at<?", now - 7 * 86400_000);
  await run("DELETE FROM mail_queue WHERE sent_at IS NULL AND acked_at IS NOT NULL AND acked_at<?", now - MAIL_RESOLVED_KEEP_DAYS * 86400_000);
}
// One claimed mail. True when the mail server does not take anything now.
async function sendQueued(config: MailConfig, mail: QueuedMail, now: number): Promise<boolean> {
  try {
    await send(config, {
      to: mail.recipient,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      ...(mail.from_name ? { from: { name: mail.from_name, address: senderAddress(config) } } : {}),
      ...(mail.ics ? { icalEvent: { method: /^METHOD:(\w+)/m.exec(mail.ics)?.[1] ?? "REQUEST", content: mail.ics } } : {}),
      ...threadingOf(mail),
      ...(mail.attachments ? { attachments: await queuedAttachments(mail.attachments) } : {}),
    });
  } catch (error) {
    const attempts = mail.attempts + 1;
    const failedAt = Date.now();
    await run(
      "UPDATE mail_queue SET attempts=?,next_at=?,error=?,failed_at=? WHERE id=?",
      attempts,
      Math.max(now, failedAt) + Math.min(6 * 3600_000, 60_000 * 2 ** attempts),
      String((error as Error).message || error).slice(0, 500),
      failedAt,
      mail.id,
    );
    return serverAway(error);
  }
  const sentAt = Date.now();
  await run("UPDATE mail_queue SET sent_at=?,error=NULL WHERE id=?", sentAt, mail.id);
  // The address takes mail again: earlier given-up messages to it are
  // resolved by themselves (acked_by NULL), kept in the history.
  await run(
    "UPDATE mail_queue SET acked_at=?,acked_by=NULL WHERE recipient=? AND sent_at IS NULL AND attempts>=? AND acked_at IS NULL",
    sentAt,
    mail.recipient,
    MAIL_ATTEMPTS,
  );
  return false;
}

function threadingOf(mail: { reply_to: string | null; message_id: string | null; refs: string | null }) {
  let refs: { inReplyTo?: string | null; references?: string[] } = {};
  try {
    refs = mail.refs ? JSON.parse(mail.refs) : {};
  } catch {
    refs = {};
  }
  return {
    ...(mail.reply_to ? { replyTo: mail.reply_to } : {}),
    ...(mail.message_id ? { messageId: mail.message_id } : {}),
    ...(refs.inReplyTo ? { inReplyTo: refs.inReplyTo } : {}),
    ...(Array.isArray(refs.references) && refs.references.length ? { references: refs.references.filter((r) => typeof r === "string") } : {}),
  };
}

export function dispatchMail() {
  return runQueue("mail", () => flushMailQueue());
}

export function startMailWorker() {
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
    });
    // The weekly digest (Monday 07:00 in each person's time zone) goes into
    // the same queue; loaded lazily, it imports this module. A duty of its
    // own that nothing here waits for: with AI summaries its round is long.
    void leaderDuty("weekly-digest", async () => {
      await import("./weekly-digest")
        .then((digest) => digest.queueWeeklyDigests())
        .catch((error) => console.error("Wöchentliche Zusammenfassung fehlgeschlagen", error));
    }).catch(() => {});
    void dispatchMail();
  }, 60_000);
  runtime.flowplanMailTimer.unref?.();
}

// For the administration: configuration (without secrets) and queue state.
export async function mailStatus() {
  const config = mailConfig();
  const count = async (sql: string) => Number((await one<{ n: number }>(sql))?.n || 0);
  return {
    configured: !!config,
    host: config ? `${config.host}:${config.port}${config.secure ? " (TLS)" : ""}` : null,
    // Certificate checks (#286): the name checked against, and whether
    // SMTP_TLS_REJECT_UNAUTHORIZED=false switched verification off.
    tlsServername: config?.tlsServername || null,
    tlsUnverified: !!config && !config.tlsRejectUnauthorized,
    from: config?.from || null,
    pending: await count(`SELECT COUNT(*) n FROM mail_queue WHERE sent_at IS NULL AND attempts<${MAIL_ATTEMPTS}`),
    // Given up and not yet acknowledged (#1208): what counts as an incident.
    failed: await count(`SELECT COUNT(*) n FROM mail_queue WHERE sent_at IS NULL AND attempts>=${MAIL_ATTEMPTS} AND acked_at IS NULL`),
    // Given up and acknowledged: history only.
    resolved: await count(`SELECT COUNT(*) n FROM mail_queue WHERE sent_at IS NULL AND attempts>=${MAIL_ATTEMPTS} AND acked_at IS NOT NULL`),
    sentWeek: await count("SELECT COUNT(*) n FROM mail_queue WHERE sent_at IS NOT NULL"),
    lastError:
      (await one<{ error: string }>(
        "SELECT error FROM mail_queue WHERE error IS NOT NULL AND acked_at IS NULL ORDER BY next_at DESC LIMIT 1",
      ))?.error || null,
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
    const message = (error as Error).message;
    const hint = smtpHint(message);
    throw new HttpError(502, ct(`Senden fehlgeschlagen: ${message}${hint}`, `Sending failed: ${message}${hint}`), { service: "smtp", host: config.host });
  }
}
