// "Inhalt melden" – reports of content on public pages, a notice-and-action
// mechanism in the spirit of the EU Digital Services Act (Art. 16/17):
// visitors of a published page, a share link, a shared or published record,
// a public form or a link to collect files (#1661) report it through a form
// (app/report/page.tsx, POST /api/report) without an account; the administrators of the instance get a
// notification (kind "content_report", their channels) and decide under
// Administration → Meldungen (/api/admin/reports): end the publication or
// link (the same steps the owner's own switches take), additionally suspend
// the account that made it public, or dismiss the report. Each decision is
// audited; the person who published (and the page's owner) get a statement
// of reasons by e-mail and in the inbox, the notifier – when they gave an
// address – the outcome.
//
// Privacy: no IP address is stored. Rate limits count a hash of the address
// in memory only (modules/platform/action-limits.ts), and per page and instance in the
// table. Name and e-mail address of the notifier are optional for the CSAM
// reason (Art. 16(2)(c)), used only for the receipt and the outcome, and
// are set to NULL as soon as the report is closed. Closed reports are
// deleted after REPORT_KEEP_DAYS; open ones stay until decided.
import { z } from "zod";
import { and, count, eq, gt, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import { all, audit, id, one, run } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { contentReportsTable } from "@/modules/platform/db-schema/content-reports";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { formsTable } from "@/modules/platform/db-schema/forms";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { publicationsTable } from "@/modules/platform/db-schema/publications";
import { recordSharesTable } from "@/modules/platform/db-schema/record-shares";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { shareLinksTable } from "@/modules/platform/db-schema/share-links";
import { usersTable } from "@/modules/platform/db-schema/users";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { hash } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { publicBase } from "./public-pages";
import { allow } from "@/modules/platform/action-limits";
import { clientAddress } from "@/modules/platform/client-address";
import { instanceSettings } from "@/modules/instance/instance-settings";
import { contentLocale } from "@/modules/platform/content-locale";
import { DEFAULT_LOCALE, isLocale, translate, type Locale } from "@/modules/i18n/i18n";
import { ensureCatalog } from "@/modules/i18n/i18n-catalogs-server";
import { cellText } from "@/modules/shared/cell-text";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationFields } from "@/modules/platform/notification-fields";
import { anonymousReason, isReportReason, REPORT_DECISIONS, REPORT_LIMITS, REPORT_REASON_TEXTS, REPORT_REASONS, type ReportDecision, type ReportReason, type ReportTarget } from "./content-report-reasons";
import { requireAdmin } from "@/modules/workspaces/permissions";
import type { readJsonLimited } from "@/modules/platform/request-body";
import type { Identity, Row } from "@/modules/shared/types";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// Closed reports (without the notifier's data) are kept two years for the
// audit trail and the yearly numbers, then deleted.
export const REPORT_KEEP_DAYS = 730;
// Abuse protection: per visitor (a hash of the address, in memory), per
// reported page and day, and for the whole instance per hour.
export const REPORT_RATE = { perAddressHour: 5, perAddressDay: 20, perEmailDay: 10, perPageDay: 30, perInstanceHour: 300 } as const;

export async function reportsEnabled() {
  return (await instanceSettings()).contentReports;
}
export async function requireReportsEnabled() {
  if (!(await reportsEnabled())) throw new HttpError(404, "Nicht gefunden.");
}

/* ---------- What is reported ---------- */

// Where the form was opened: a share or publication token (with the page
// and record shown) or a form's token.
export const reportTargetSchema = z.object({
  share: z.string().regex(/^[\w-]{6,80}$/).optional(),
  page: z.string().uuid().optional(),
  row: z.string().uuid().optional(),
  form: z.string().regex(/^[\w-]{6,80}$/).optional(),
  collect: z.string().regex(/^[\w-]{6,80}$/).optional(),
});
export type ReportTargetInput = z.infer<typeof reportTargetSchema>;

export type ResolvedTarget = {
  target: ReportTarget;
  token: string;
  rootId: string;
  pageId: string;
  rowId: string | null;
  // The account that made it public (publisher, link creator; for a form
  // the page's owner).
  responsibleId: string | null;
  title: string;
  url: string;
};

// Public pages and the report form live on the address for public pages
// when the instance has one (PUBLIC_PAGES_URL, #819), else on the app.
const base = () => publicBase();
// The report form's address for a public page. On a custom domain it
// points to the instance itself (the domain serves the publication only).
export function reportHref(input: ReportTargetInput, absolute = false) {
  const params = new URLSearchParams();
  for (const key of ["share", "page", "row", "form", "collect"] as const) if (input[key]) params.set(key, input[key]!);
  return `${absolute ? base() : ""}/report?${params}`;
}

const PAGE_ROW = {
  id: pagesTable.id,
  title: pagesTable.title,
  workspace_id: pagesTable.workspace_id,
  parent_id: pagesTable.parent_id,
  parent_row_id: pagesTable.parent_row_id,
  owner_id: pagesTable.owner_id,
  created_by: pagesTable.created_by,
  deleted_at: pagesTable.deleted_at,
};
const pageOf = async (pageId: string) =>
  (await orm.select(PAGE_ROW).from(pagesTable).where(and(eq(pagesTable.id, pageId), isNull(pagesTable.deleted_at))).limit(1))[0];
type PageRow = NonNullable<Awaited<ReturnType<typeof pageOf>>>;
// Whether the address of a public form, a link or a record share exists.
const exists = async (query: Promise<unknown[]>) => (await query).length > 0;
// Whether `pageId` lies below `rootId` (or below the record `rowId`).
async function below(pageId: string, rootId: string, rowId: string | null) {
  let page = await pageOf(pageId);
  for (let depth = 0; page && depth < 64; depth++) {
    if (page.id === rootId && !rowId) return true;
    if (rowId && page.parent_row_id === rowId) return true;
    if (!page.parent_id) return false;
    page = await pageOf(page.parent_id);
  }
  return false;
}
async function recordTitle(rowId: string) {
  const [row] = await orm
    .select({ cells: rowsTable.cells, fields: databasesTable.fields })
    .from(rowsTable)
    .innerJoin(databasesTable, eq(databasesTable.page_id, rowsTable.page_id))
    .where(eq(rowsTable.id, rowId))
    .limit(1);
  if (!row) return "";
  try {
    const fields: { id: string }[] = JSON.parse(row.fields);
    const cells: Row["cells"] = JSON.parse(row.cells);
    return cellText(cells[fields[0]?.id || "title"]).trim();
  } catch {
    return "";
  }
}
const gone = () => new HttpError(404, "Diese Seite ist nicht (mehr) öffentlich.");

export async function resolveReportTarget(raw: ReportTargetInput): Promise<ResolvedTarget> {
  const input = reportTargetSchema.parse(raw);
  if (input.form) {
    const [form] = await orm
      .select({ page_id: pagesTable.id, title: pagesTable.title, owner_id: pagesTable.owner_id, created_by: pagesTable.created_by })
      .from(formsTable)
      .innerJoin(pagesTable, eq(pagesTable.id, formsTable.page_id))
      .where(and(eq(formsTable.token, input.form), eq(formsTable.enabled, 1), isNull(pagesTable.deleted_at)))
      .limit(1);
    if (!form) throw gone();
    return { target: "form", token: input.form, rootId: form.page_id, pageId: form.page_id, rowId: null, responsibleId: form.owner_id || form.created_by, title: form.title, url: `${base()}/forms/${input.form}` };
  }
  // A link to collect files (#1661): its title and text are the owner's.
  // Kept by its id, so that a new address does not take it out of reach.
  if (input.collect) {
    const link = await one<{ id: string; page_id: string; title: string; created_by: string | null }>(
      "SELECT l.id,l.page_id,l.title,l.created_by FROM collect_links l JOIN pages p ON p.id=l.page_id WHERE l.token=? AND l.enabled=1 AND p.deleted_at IS NULL",
      input.collect,
    );
    if (!link) throw gone();
    return { target: "collect", token: link.id, rootId: link.page_id, pageId: link.page_id, rowId: null, responsibleId: link.created_by, title: link.title, url: `${base()}/collect/${input.collect}` };
  }
  const token = input.share;
  if (!token) throw gone();
  let target: ReportTarget;
  let root: PageRow | undefined;
  let responsibleId: string | null = null;
  let shareRow: string | null = null;
  const [published] = await orm
    .select({ ...PAGE_ROW, published_by: publicationsTable.published_by })
    .from(pagesTable)
    .leftJoin(publicationsTable, eq(publicationsTable.page_id, pagesTable.id))
    .where(and(eq(pagesTable.public_token, token), isNull(pagesTable.deleted_at)))
    .limit(1);
  if (published) {
    target = "publication";
    root = published;
    responsibleId = published.published_by || published.owner_id || published.created_by;
  } else {
    const [link] = await orm
      .select({ root_id: shareLinksTable.root_id, created_by: shareLinksTable.created_by })
      .from(shareLinksTable)
      .where(eq(shareLinksTable.token, token))
      .limit(1);
    if (link) {
      target = "share_link";
      root = await pageOf(link.root_id);
      responsibleId = link.created_by;
    } else {
      const [record] = await orm
        .select({ page_id: recordSharesTable.page_id, row_id: recordSharesTable.row_id, created_by: recordSharesTable.created_by })
        .from(recordSharesTable)
        .where(eq(recordSharesTable.token, token))
        .limit(1);
      if (!record) throw gone();
      target = "record_share";
      root = await pageOf(record.page_id);
      responsibleId = record.created_by;
      shareRow = record.row_id;
    }
  }
  if (!root) throw gone();
  responsibleId ||= root.owner_id || root.created_by;
  // The page the form was opened on: the root or a page below it.
  let page: PageRow | undefined = root;
  if (input.page && input.page !== root.id) {
    if (!(await below(input.page, root.id, shareRow))) throw gone();
    page = await pageOf(input.page);
    if (!page) throw gone();
  }
  // A record: the shared one, or one shown on a published database.
  let rowId = shareRow;
  if (input.row && !shareRow) {
    if (!(await exists(orm.select({ one: sql`1` }).from(rowsTable).where(and(eq(rowsTable.id, input.row), eq(rowsTable.page_id, page.id))).limit(1))))
      throw gone();
    rowId = input.row;
  }
  const title = rowId && (target === "record_share" || input.row) ? (await recordTitle(rowId)) || page.title : page.title;
  const path = page.id === root.id ? "" : `/${page.id}`;
  const query = input.row && !shareRow ? `?row=${input.row}` : "";
  return { target, token, rootId: root.id, pageId: page.id, rowId, responsibleId, title: title || "", url: `${base()}/share/${token}${path}${query}` };
}

/* ---------- Sending a report ---------- */

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => v || undefined);
export const reportInputSchema = reportTargetSchema.extend({
  reason: z.enum(REPORT_REASONS),
  explanation: z.string().trim().min(1, "Bitte beschreibe, was an dem Inhalt nicht in Ordnung ist.").max(REPORT_LIMITS.explanation, `Die Begründung ist zu lang (höchstens ${REPORT_LIMITS.explanation} Zeichen).`),
  name: optionalText(REPORT_LIMITS.name),
  email: optionalText(REPORT_LIMITS.email).refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "Bitte eine gültige E-Mail-Adresse angeben."),
  goodFaith: z.literal(true, { error: "Bitte bestätige, dass deine Angaben richtig und vollständig sind." }),
  // A field people never see: filled in, the report came from a script.
  website: z.string().max(500).optional(),
});

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function newReference() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const chars = [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join("");
  return `R-${chars.slice(0, 4)}-${chars.slice(4)}`;
}
const tooMany = () => new HttpError(429, "Zu viele Meldungen in kurzer Zeit. Bitte versuche es später noch einmal.");

type ReportSubmission = ReportTargetInput & {
  reason?: string;
  explanation?: string;
  name?: string;
  email?: string;
  goodFaith?: boolean;
  website?: string;
};
export async function submitReport(raw: ReportSubmission, headers: Headers, now = Date.now()): Promise<{ reference: string; mailed: boolean }> {
  await requireReportsEnabled();
  const input = reportInputSchema.parse(raw);
  // Name and address: required except for the CSAM reason (DSA Art. 16(2)(c)).
  if (!anonymousReason(input.reason) && (!input.name || !input.email))
    throw new HttpError(400, "Bitte gib deinen Namen und deine E-Mail-Adresse an.");
  // The honeypot: answered like a success, nothing stored.
  if (input.website) return { reference: newReference(), mailed: false };
  const target = await resolveReportTarget(input);
  // Per visitor: a hash of the address, counted in memory only. Without an
  // address (no proxy header) the page and instance limits still hold.
  const address = clientAddress(headers);
  if (address) {
    const key = hash(`content-report|${address}`).slice(0, 32);
    if (!allow(`report-hour:${key}`, REPORT_RATE.perAddressHour, HOUR) || !allow(`report-day:${key}`, REPORT_RATE.perAddressDay, DAY)) throw tooMany();
  }
  if (input.email && !allow(`report-mail:${hash(input.email.toLowerCase()).slice(0, 32)}`, REPORT_RATE.perEmailDay, DAY)) throw tooMany();
  const reports = contentReportsTable;
  const counted = async (where: ReturnType<typeof and>) => Number((await orm.select({ n: count() }).from(reports).where(where))[0]?.n || 0);
  if ((await counted(and(eq(reports.page_id, target.pageId), gt(reports.created_at, now - DAY)))) >= REPORT_RATE.perPageDay)
    throw new HttpError(429, "Diese Seite wurde heute schon sehr oft gemeldet. Die Administration ist informiert – bitte versuche es morgen noch einmal.");
  if ((await counted(gt(reports.created_at, now - HOUR))) >= REPORT_RATE.perInstanceHour) throw tooMany();
  const locale = contentLocale();
  const reportId = id();
  let reference = newReference();
  while (await exists(orm.select({ one: sql`1` }).from(reports).where(eq(reports.reference, reference)).limit(1))) reference = newReference();
  await orm.insert(reports).values({
    id: reportId,
    reference,
    target: target.target,
    token: target.token,
    page_id: target.pageId,
    root_id: target.rootId,
    row_id: target.rowId,
    published_by: target.responsibleId,
    url: target.url,
    title: target.title.slice(0, 300),
    reason: input.reason,
    explanation: input.explanation,
    notifier_name: input.name ?? null,
    notifier_email: input.email ?? null,
    locale,
    status: "open",
    created_at: now,
  });
  await notifyAdmins(reportId, reference, input.reason, target.title);
  let mailed = false;
  if (input.email) mailed = await receiptMail(input.email, locale, reference, input.reason, target.url);
  await sweepReports(now);
  return { reference, mailed };
}

/* ---------- Notifications and e-mails ---------- */

const reasonDe = (reason: string) => (isReportReason(reason) ? REPORT_REASON_TEXTS[reason].de : reason);
const reasonIn = (reason: string, say: (de: string, en: string) => string) => (isReportReason(reason) ? say(REPORT_REASON_TEXTS[reason].de, REPORT_REASON_TEXTS[reason].en) : reason);
const untitled = (title: string) => title || "Ohne Titel";

async function notifyAdmins(reportId: string, reference: string, reason: ReportReason, title: string) {
  const { adminUserIds } = await import("@/modules/auth/auth");
  // Each administrator's channels for the kind "content_report" apply
  // (inbox through the trigger, push, the e-mail summary).
  for (const admin of await adminUserIds())
    await run(
      `INSERT INTO notifications(id,user_id,body,kind,link,${NOTIFICATION_FIELDS}) VALUES(?,?,?,'content_report',?,${NOTIFICATION_FIELD_VALUES})`,
      id(),
      admin,
      `Neue Meldung ${reference}: ${reasonDe(reason)} – „${untitled(title)}“.`,
      `#settings/instance/reports/report/${reportId}`,
      ...notificationFields({ subtype: "content_report", severity: reason === "csam" ? "critical" : "warn", params: { reason, reasonDe: REPORT_REASON_TEXTS[reason].de, reasonEn: REPORT_REASON_TEXTS[reason].en, page: untitled(title), ref: reference } }),
    );
  await dispatch();
}
async function dispatch() {
  try {
    const { dispatchPush } = await import("@/modules/notifications/push");
    dispatchPush().catch(() => console.error("Report push dispatch failed"));
  } catch {}
  try {
    const { dispatchMail } = await import("@/modules/notifications/mail");
    dispatchMail().catch(() => console.error("Report mail dispatch failed"));
  } catch {}
}
async function instanceLabel() {
  return (await instanceSettings()).name || "K-Note";
}
// Where the person who published, and the notifier, can turn to.
async function contactLine(say: (de: string, en: string) => string) {
  const contact = (await instanceSettings()).contentReportsContact;
  return contact || say("die Administration dieser Instanz", "the administration of this instance");
}
async function sayIn(locale: string) {
  const l: Locale = isLocale(locale) ? locale : DEFAULT_LOCALE;
  await ensureCatalog(l);
  return { locale: l, say: translate(l) };
}
async function sendMail(to: string, locale: Locale, subject: string, title: string, lines: string[], customer: boolean) {
  const { mailLayout, mailEscape, queueMail, mailConfig } = await import("@/modules/notifications/mail");
  if (!mailConfig()) return false;
  const html = await mailLayout(title, lines.map((l) => mailEscape(l).replace(/\n/g, "<br>")), undefined, locale, customer);
  return await queueMail(to, subject, `${lines.join("\n\n")}\n`, html);
}

// The notifier's receipt, with the reference number.
async function receiptMail(email: string, localeName: string, reference: string, reason: ReportReason, url: string) {
  const { locale, say } = await sayIn(localeName);
  const subject = say(`Deine Meldung ist eingegangen (${reference})`, `We received your report (${reference})`);
  const sent = await sendMail(
    email,
    locale,
    subject,
    say("Danke für deine Meldung", "Thank you for your report"),
    [
      say(
        `Deine Meldung an ${await instanceLabel()} ist unter der Nummer ${reference} eingegangen. Die Administration prüft sie.`,
        `Your report to ${await instanceLabel()} was received under the number ${reference}. The administration will review it.`,
      ),
      `${say("Gemeldete Adresse", "Reported address")}: ${url}`,
      `${say("Grund", "Reason")}: ${reasonIn(reason, say)}`,
      say(
        "Sobald entschieden ist, bekommst du eine Nachricht an diese Adresse. Danach werden dein Name und deine E-Mail-Adresse bei der Meldung gelöscht.",
        "Once a decision is made, you get a message at this address. Then your name and e-mail address are deleted from the report.",
      ),
      `${say("Bei Fragen", "Questions")}: ${await contactLine(say)}`,
    ],
    true,
  );
  if (sent) await dispatch();
  return sent;
}

type ReportRow = {
  id: string;
  reference: string;
  target: ReportTarget;
  token: string;
  page_id: string | null;
  root_id: string | null;
  row_id: string | null;
  published_by: string | null;
  url: string;
  title: string;
  reason: string;
  explanation: string;
  notifier_name: string | null;
  notifier_email: string | null;
  locale: string;
  status: "open" | "actioned" | "dismissed";
  decision: ReportDecision | null;
  note: string | null;
  decided_by: string | null;
  decided_at: number | null;
  created_at: number;
};

// What was restricted, in a sentence of the statement of reasons.
function restrictionText(r: ReportRow, say: (de: string, en: string) => string) {
  const title = r.title || say("Ohne Titel", "Untitled");
  switch (r.target) {
    case "share_link":
      return say(`Der Freigabelink zu „${title}“ wurde deaktiviert.`, `The share link to “${title}” was disabled.`);
    case "record_share":
      return say(`Die Freigabe des Eintrags „${title}“ wurde beendet.`, `The sharing of the record “${title}” was ended.`);
    case "form":
      return say(`Das öffentliche Formular „${title}“ wurde geschlossen.`, `The public form “${title}” was closed.`);
    case "collect":
      return say(`Der Link zum Sammeln von Dateien „${title}“ wurde gelöscht.`, `The link to collect files “${title}” was deleted.`);
    default:
      return say(`Die Veröffentlichung von „${title}“ wurde beendet.`, `The publication of “${title}” was ended.`);
  }
}

// The statement of reasons (DSA Art. 17) for the person who published and
// the page's owner: what was restricted, where, on what grounds, that it
// followed a report (the notifier is not named), that a person decided,
// the optional note, and where to turn to.
export async function restrictionNotice(r: ReportRow, recipient: { id: string; email: string; suspended: boolean }) {
  const [user] = await orm.select({ locale: usersTable.locale }).from(usersTable).where(eq(usersTable.id, recipient.id)).limit(1);
  const { locale, say } = await sayIn(user?.locale || DEFAULT_LOCALE);
  const title = r.title || say("Ohne Titel", "Untitled");
  const subject = say(`Dein Inhalt „${title}“ wurde eingeschränkt`, `Your content “${title}” was restricted`);
  const lines = [
    say(
      `Die Administration von ${await instanceLabel()} hat nach einer Meldung über „Inhalt melden“ entschieden, deinen öffentlichen Inhalt einzuschränken.`,
      `The administration of ${await instanceLabel()} decided, after a report through “Report content”, to restrict your public content.`,
    ),
    restrictionText(r, say) + (recipient.suspended ? say(" Außerdem wurde dein Konto gesperrt.", " Your account was suspended as well.") : r.decision === "suspended" ? say(" Außerdem wurde das Konto gesperrt, mit dem der Inhalt veröffentlicht wurde.", " The account that published the content was suspended as well.") : ""),
    `${say("Betroffene Adresse", "Affected address")}: ${r.url}`,
    `${say("Grund der Meldung", "Reason of the report")}: ${reasonIn(r.reason, say)}`,
    say(
      "Die Entscheidung beruht auf einer Meldung von außen; wer gemeldet hat, wird nicht genannt. Entschieden hat eine Person der Administration, nicht ein automatisches Verfahren.",
      "The decision is based on a report from outside; who reported is not named. A person of the administration decided, not an automated process.",
    ),
    ...(r.note ? [`${say("Anmerkung der Administration", "Note from the administration")}: ${r.note}`] : []),
    say(
      `Wenn du die Entscheidung für falsch hältst, wende dich an ${await contactLine(say)} und nenne die Nummer ${r.reference}.`,
      `If you think the decision is wrong, contact ${await contactLine(say)} and give the number ${r.reference}.`,
    ),
  ];
  const mailed = await sendMail(recipient.email, locale, subject, subject, lines, false);
  // In the inbox as well (kind "security", e-mailed already: not again in
  // the summary). A suspended account reads it once it is unlocked.
  await run(
    `INSERT INTO notifications(id,user_id,body,kind,page_id,emailed_at,${NOTIFICATION_FIELDS}) VALUES(?,?,?,'security',?,?,${NOTIFICATION_FIELD_VALUES})`,
    id(),
    recipient.id,
    `Nach einer Meldung (${r.reference}, Grund: ${reasonDe(r.reason)}) wurde dein öffentlicher Inhalt „${title}“ eingeschränkt.`,
    r.page_id,
    new Date().toISOString().replace("T", " ").slice(0, 19),
    ...notificationFields({
      subtype: "content_restricted",
      severity: "warn",
      params: { reason: r.reason, ...(isReportReason(r.reason) && { reasonDe: REPORT_REASON_TEXTS[r.reason].de, reasonEn: REPORT_REASON_TEXTS[r.reason].en }), page: title, ref: r.reference, note: r.note || "", action: recipient.suspended || r.decision === "suspended" ? "suspended" : r.target === "form" ? "form" : r.target === "publication" ? "publication" : "link" },
    }),
  );
  return mailed;
}

// The outcome for the notifier (when they gave an address).
export async function outcomeMail(r: ReportRow) {
  if (!r.notifier_email) return false;
  const { locale, say } = await sayIn(r.locale);
  const actioned = r.status === "actioned";
  const subject = say(`Entscheidung zu deiner Meldung ${r.reference}`, `Decision on your report ${r.reference}`);
  return await sendMail(
    r.notifier_email,
    locale,
    subject,
    subject,
    [
      actioned
        ? say(
            `Die Administration von ${await instanceLabel()} hat deine Meldung ${r.reference} geprüft und den gemeldeten Inhalt eingeschränkt: Er ist unter der gemeldeten Adresse nicht mehr öffentlich erreichbar.`,
            `The administration of ${await instanceLabel()} reviewed your report ${r.reference} and restricted the reported content: it is no longer publicly reachable at the reported address.`,
          )
        : say(
            `Die Administration von ${await instanceLabel()} hat deine Meldung ${r.reference} geprüft und keinen Grund gefunden, den Inhalt einzuschränken. Er bleibt erreichbar.`,
            `The administration of ${await instanceLabel()} reviewed your report ${r.reference} and found no reason to restrict the content. It stays available.`,
          ),
      `${say("Gemeldete Adresse", "Reported address")}: ${r.url}`,
      ...(r.note ? [`${say("Anmerkung der Administration", "Note from the administration")}: ${r.note}`] : []),
      say(
        `Wenn du mit der Entscheidung nicht einverstanden bist, wende dich an ${await contactLine(say)}. Dein Name und deine E-Mail-Adresse sind bei der Meldung jetzt gelöscht.`,
        `If you disagree with the decision, contact ${await contactLine(say)}. Your name and e-mail address have now been deleted from the report.`,
      ),
    ],
    true,
  );
}

/* ---------- Administration ---------- */

// Whether the public address the report is about still works.
async function stillPublic(r: Pick<ReportRow, "target" | "token">) {
  switch (r.target) {
    case "publication":
      return await exists(orm.select({ one: sql`1` }).from(pagesTable).where(and(eq(pagesTable.public_token, r.token), isNull(pagesTable.deleted_at))).limit(1));
    case "share_link":
      return await exists(orm.select({ one: sql`1` }).from(shareLinksTable).where(eq(shareLinksTable.token, r.token)).limit(1));
    case "record_share":
      return await exists(orm.select({ one: sql`1` }).from(recordSharesTable).where(eq(recordSharesTable.token, r.token)).limit(1));
    case "form":
      return await exists(orm.select({ one: sql`1` }).from(formsTable).where(and(eq(formsTable.token, r.token), eq(formsTable.enabled, 1))).limit(1));
    case "collect":
      return !!(await one("SELECT 1 FROM collect_links WHERE id=? AND enabled=1", r.token));
  }
  return false;
}

export async function openReportCount() {
  return Number((await orm.select({ n: count() }).from(contentReportsTable).where(eq(contentReportsTable.status, "open")))[0]?.n || 0);
}

export const reportListSchema = z.object({
  status: z.enum(["open", "closed", "all"]).default("open"),
  reason: z.enum(["all", ...REPORT_REASONS]).default("all"),
  q: z.string().trim().max(200).default(""),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
type Person = { id: string; name: string; email: string; disabled: boolean } | null;
const person = async (userId: string | null): Promise<Person> => {
  if (!userId) return null;
  const [u] = await orm
    .select({ id: usersTable.id, name: usersTable.name, email: usersTable.email, disabled: usersTable.disabled })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);
  return u ? { id: u.id, name: u.name, email: u.email, disabled: !!u.disabled } : null;
};
const listItem = async (r: ReportRow) => ({
  id: r.id,
  reference: r.reference,
  target: r.target,
  url: r.url,
  title: r.title,
  reason: r.reason,
  status: r.status,
  decision: r.decision,
  createdAt: r.created_at,
  decidedAt: r.decided_at,
  active: await stillPublic(r),
});
export type ReportListItem = Awaited<ReturnType<typeof listItem>>;

// Open ones first (oldest first: they waited longest), then the closed ones
// (newest decision first).
export async function reportList(user: Identity, raw: z.input<typeof reportListSchema> = {}) {
  requireReportAdmin(user);
  await sweepReports();
  const f = reportListSchema.parse(raw);
  // Raw: whole rows (SELECT *) behind a filter built from the request.
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (f.status === "open") where.push("status='open'");
  else if (f.status === "closed") where.push("status<>'open'");
  if (f.reason !== "all") {
    where.push("reason=?");
    args.push(f.reason);
  }
  if (f.q) {
    const like = `%${f.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    where.push("(reference LIKE ? ESCAPE '\\' OR title LIKE ? ESCAPE '\\' OR url LIKE ? ESCAPE '\\' OR explanation LIKE ? ESCAPE '\\')");
    args.push(like, like, like, like);
  }
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const total = Number((await one<{ n: number }>(`SELECT COUNT(*) n FROM content_reports ${clause}`, ...args))?.n || 0);
  const rows = await all<ReportRow>(
    `SELECT * FROM content_reports ${clause} ORDER BY CASE WHEN status='open' THEN 0 ELSE 1 END, CASE WHEN status='open' THEN created_at ELSE -COALESCE(decided_at,created_at) END LIMIT ? OFFSET ?`,
    ...args,
    f.limit,
    f.offset,
  );
  const items: ReportListItem[] = [];
  for (const r of rows) items.push(await listItem(r));
  return { items, total, open: await openReportCount(), enabled: await reportsEnabled(), mail: !!(await import("@/modules/notifications/mail")).mailConfig() };
}

export async function reportDetail(user: Identity, reportId: string) {
  requireReportAdmin(user);
  // Raw: the whole row (SELECT *).
  const r = await one<ReportRow>("SELECT * FROM content_reports WHERE id=?", z.string().uuid().parse(reportId));
  if (!r) throw new HttpError(404, "Diese Meldung gibt es nicht (mehr).");
  const page = r.page_id
    ? (
        await orm
          .select({
            id: pagesTable.id,
            title: pagesTable.title,
            workspace: workspacesTable.name,
            deleted: sql<number>`case when ${pagesTable.deleted_at} is null then 0 else 1 end`,
            owner: sql<string | null>`coalesce(${pagesTable.owner_id}, ${pagesTable.created_by})`,
          })
          .from(pagesTable)
          .innerJoin(workspacesTable, eq(workspacesTable.id, pagesTable.workspace_id))
          .where(eq(pagesTable.id, r.page_id))
          .limit(1)
      )[0]
    : undefined;
  const others = r.page_id
    ? Number((await orm.select({ n: count() }).from(contentReportsTable).where(and(eq(contentReportsTable.page_id, r.page_id), ne(contentReportsTable.id, r.id))))[0]?.n || 0)
    : 0;
  return {
    ...(await listItem(r)),
    explanation: r.explanation,
    notifier: r.notifier_name || r.notifier_email ? { name: r.notifier_name, email: r.notifier_email } : null,
    note: r.note,
    decidedBy: (await person(r.decided_by))?.name ?? null,
    responsible: await person(r.published_by),
    owner: page?.owner && page.owner !== r.published_by ? await person(page.owner) : null,
    page: page ? { id: page.id, title: page.title, workspace: page.workspace, deleted: !!Number(page.deleted) } : null,
    others,
  };
}
export type ReportDetail = Awaited<ReturnType<typeof reportDetail>>;

// Administrators in the browser only, never with an API token (as the
// rest of the administration, modules/admin/admin-ops.ts).
export function requireReportAdmin(user: Identity) {
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht möglich.");
  requireAdmin(user);
  return user;
}

export const decisionSchema = z.object({
  id: z.string().uuid(),
  decision: z.enum(REPORT_DECISIONS),
  note: z.string().trim().max(2000).default(""),
});

// Ends what made the content public, with the steps the owner's own
// switches take (modules/publishing/publication.ts publishPage, the share and record
// links, the form's switch).
async function restrict(admin: Identity, r: ReportRow) {
  const { dropLiveProjections } = await import("@/modules/document-model/shared-live");
  switch (r.target) {
    case "publication": {
      // Raw: the whole page (SELECT *), read as a Page.
      const page = await one<import("@/modules/shared/types").Page>("SELECT * FROM pages WHERE public_token=?", r.token);
      if (page) {
        const { publishPage } = await import("./publication");
        // Ended for good (#1413, not kept aside) and without a sharing right on the page.
        await publishPage(admin, page, false, false, undefined, undefined, undefined, undefined, undefined, { park: false, takedown: true });
      }
      return;
    }
    case "share_link":
      if (await changes(orm.delete(shareLinksTable).where(eq(shareLinksTable.token, r.token)))) await dropLiveProjections([r.token]);
      return;
    case "record_share":
      if (await changes(orm.delete(recordSharesTable).where(eq(recordSharesTable.token, r.token)))) await dropLiveProjections([r.token]);
      return;
    case "form":
      await orm.update(formsTable).set({ enabled: 0 }).where(eq(formsTable.token, r.token));
      return;
    case "collect":
      await run("DELETE FROM collect_links WHERE id=?", r.token);
      return;
  }
}

export async function decideReport(admin: Identity, raw: Awaited<ReturnType<typeof readJsonLimited>>, headers?: Headers, now = Date.now()) {
  requireReportAdmin(admin);
  const input = decisionSchema.parse(raw);
  // Raw: the whole row (SELECT *).
  const r = await one<ReportRow>("SELECT * FROM content_reports WHERE id=?", input.id);
  if (!r) throw new HttpError(404, "Diese Meldung gibt es nicht (mehr).");
  if (r.status !== "open") throw new HttpError(409, "Über diese Meldung ist schon entschieden.");
  if (input.decision === "suspended") {
    if (!r.published_by || !(await exists(orm.select({ one: sql`1` }).from(usersTable).where(eq(usersTable.id, r.published_by)).limit(1)))) throw new HttpError(409, "Zu diesem Inhalt gibt es kein Konto, das gesperrt werden kann.");
    if (r.published_by === admin.id) throw new HttpError(409, "Das eigene Konto kann nicht gesperrt werden.");
  }
  // Claimed first: two administrators deciding at once – one wins.
  const status = input.decision === "dismissed" ? "dismissed" : "actioned";
  const claimed = orm
    .update(contentReportsTable)
    .set({ status, decision: input.decision, note: input.note || null, decided_by: admin.id, decided_at: now })
    .where(and(eq(contentReportsTable.id, r.id), eq(contentReportsTable.status, "open")));
  if (!(await changes(claimed)))
    throw new HttpError(409, "Über diese Meldung ist schon entschieden.");
  const decided: ReportRow = { ...r, status, decision: input.decision, note: input.note || null, decided_by: admin.id, decided_at: now };
  if (input.decision !== "dismissed") await restrict(admin, decided);
  if (input.decision === "suspended") {
    const { setUserDisabled } = await import("@/modules/auth/account-deletion");
    await setUserDisabled(r.published_by!, true);
    const { securityEvent } = await import("@/modules/auth/security-events");
    securityEvent("admin.user", { actorId: admin.id, headers, detail: `disabled ${r.published_by} (report ${r.reference})` });
  }
  await audit(admin.id, `report.${input.decision}`, r.id, `${r.reference} ${r.target} ${r.page_id || ""}${input.note ? ` – ${input.note.slice(0, 200)}` : ""}`.trim());
  // The statement of reasons for whoever made the content public and the
  // page's owner; the outcome for the notifier.
  const notified: string[] = [];
  if (input.decision !== "dismissed") {
    const ownerId = r.page_id
      ? (await orm.select({ owner: sql<string | null>`coalesce(${pagesTable.owner_id}, ${pagesTable.created_by})` }).from(pagesTable).where(eq(pagesTable.id, r.page_id)).limit(1))[0]?.owner
      : null;
    for (const userId of new Set([r.published_by, ownerId].filter((v): v is string => !!v))) {
      const [u] = await orm
        .select({ id: usersTable.id, email: usersTable.email, demo_until: usersTable.demo_until })
        .from(usersTable)
        .where(eq(usersTable.id, userId))
        .limit(1);
      if (!u || u.demo_until) continue;
      await restrictionNotice(decided, { id: u.id, email: u.email, suspended: input.decision === "suspended" && u.id === r.published_by });
      notified.push(u.id);
    }
  }
  const notifierMailed = await outcomeMail(decided);
  // Closed: the notifier's data goes.
  await orm.update(contentReportsTable).set({ notifier_name: null, notifier_email: null }).where(eq(contentReportsTable.id, r.id));
  await dispatch();
  return { ...(await reportDetail(admin, r.id)), notified: notified.length, notifierMailed };
}

// Retention: closed reports never keep the notifier's data, and go after
// REPORT_KEEP_DAYS.
export async function sweepReports(now = Date.now()) {
  const r = contentReportsTable;
  await orm
    .update(r)
    .set({ notifier_name: null, notifier_email: null })
    .where(and(ne(r.status, "open"), or(isNotNull(r.notifier_name), isNotNull(r.notifier_email))));
  await orm.delete(r).where(and(ne(r.status, "open"), lt(sql`coalesce(${r.decided_at}, ${r.created_at})`, now - REPORT_KEEP_DAYS * DAY)));
}
