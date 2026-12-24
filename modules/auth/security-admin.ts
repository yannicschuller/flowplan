// Administration → Sicherheit: the summary of the security events and
// incidents (modules/auth/security-events.ts, modules/auth/security-detect.ts) and what an
// administrator does about them – block an address or network, end
// sessions, disable an account, revoke tokens and links.
import { unverifiedTls } from "@/modules/platform/tls-trust";
import { z } from "zod";
import { CSV_FORMULA } from "@/modules/shared/cell-text";
import { and, desc, eq, gt, gte, inArray, isNotNull, isNull, like, lt, lte, ne, or, sql as q, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { all, id, one, run, sql } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { apiTokensTable } from "@/modules/platform/db-schema/api-tokens";
import { messengerTargetsTable } from "@/modules/platform/db-schema/messenger-targets";
import { publicationParkedTable } from "@/modules/platform/db-schema/publication-parked";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { pushSubscriptionsTable } from "@/modules/platform/db-schema/push-subscriptions";
import { recordSharesTable } from "@/modules/platform/db-schema/record-shares";
import { securityBlocksTable } from "@/modules/platform/db-schema/security-blocks";
import { securityEventsTable } from "@/modules/platform/db-schema/security-events";
import { securityIncidentsTable } from "@/modules/platform/db-schema/security-incidents";
import { sessionsTable } from "@/modules/platform/db-schema/sessions";
import { shareLinksTable } from "@/modules/platform/db-schema/share-links";
import { usersTable } from "@/modules/platform/db-schema/users";
import { adminUserIds } from "./auth";
import { HttpError } from "@/modules/platform/http-error";
import { clientAddress } from "@/modules/platform/client-address";
import { setUserDisabled } from "./account-deletion";
import { mailConfig } from "@/modules/notifications/mail";
import { metricsAuthorized } from "@/modules/instance/metrics-token";
import { alertSettingsForAdmin } from "@/modules/instance/ops-alerts";
import {
  addressHash,
  countryHeaderConfigured,
  invalidateSecurityBlocks,
  networkOf,
  otlpLogsEndpoint,
  securityEvent,
  securityLogMode,
  securityRetentionDays,
} from "./security-events";
import { SECURITY_THRESHOLDS, withAccountNames, type ProbeEvidence } from "./security-detect";
import { isSecurityKind, securityRules, type SecurityRule } from "@/modules/i18n/security-kinds";
import { incidentThreshold, notificationPrefs } from "@/modules/notifications/notification-prefs";
import type { Identity } from "@/modules/shared/types";
import { authHooks } from "./auth-hooks";
import { ct } from "@/modules/platform/content-locale";
import { proxyAuthConfig, wideTrustedProxies } from "./proxy-auth-config";

const isSecurityRule = (rule: string): rule is SecurityRule => rule in securityRules;
const HOUR = 3_600_000,
  DAY = 24 * HOUR;
const se = securityEventsTable,
  si = securityIncidentsTable,
  sb = securityBlocksTable,
  u = usersTable;
const n = () => q<number>`count(*)`;
// The number of rows of `table` matching `where`.
const count = async (table: typeof se | typeof si | typeof sessionsTable, where?: SQL) => Number((await orm.select({ n: n() }).from(table).where(where))[0]?.n || 0);
// The columns of EventRow: an event with its person.
const EVENT = {
  id: se.id,
  at: se.at,
  kind: se.kind,
  severity: se.severity,
  actor_id: se.actor_id,
  name: u.name,
  email: u.email,
  subject: se.subject,
  network: se.network,
  address_key: se.address_key,
  country: se.country,
  device: se.device,
  detail: se.detail,
};

type EventRow = {
  id: number;
  at: number;
  kind: string;
  severity: string;
  actor_id: string | null;
  name: string | null;
  email: string | null;
  subject: string;
  network: string;
  address_key: string;
  country: string;
  device: string;
  detail: string;
};

export const eventFilterSchema = z.object({
  severity: z.enum(["all", "info", "warn", "critical"]).default("all"),
  kind: z.string().max(40).default(""),
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});
export async function securityEvents(input: Parameters<typeof eventFilterSchema.parse>[0]) {
  const f = eventFilterSchema.parse(input);
  const rows: EventRow[] = await orm
    .select(EVENT)
    .from(se)
    .leftJoin(u, eq(u.id, se.actor_id))
    .where(
      and(
        f.severity !== "all" ? eq(se.severity, f.severity) : undefined,
        // A kind ("login.failure") or a group ("login.", "account.").
        f.kind ? (f.kind.endsWith(".") ? like(se.kind, `${f.kind}%`) : eq(se.kind, f.kind)) : undefined,
        f.before ? lt(se.id, f.before) : undefined,
      ),
    )
    .orderBy(desc(se.id))
    .limit(f.limit + 1);
  return {
    events: rows.slice(0, f.limit).map((e) => ({
      id: e.id,
      at: e.at,
      kind: e.kind,
      severity: e.severity,
      actor: e.actor_id ? { id: e.actor_id, name: e.name || "", email: e.email || "" } : null,
      subject: e.subject,
      network: e.network,
      // Lets the administrator block this very address without seeing it.
      address: e.address_key ? e.address_key.slice(0, 12) : "",
      country: e.country,
      device: e.device,
      detail: e.detail,
    })),
    more: rows.length > f.limit,
  };
}

// The incidents, paged (#535): open ones first, then by severity and the
// newest; `q` searches the rule's title (both languages), the detail
// (paths, networks, event names such as scim.token.create), the network,
// the short address key and the person's name or e-mail. Resolved ones
// stay a year (modules/auth/security-events.ts), so there can be thousands.
export const INCIDENT_PAGE = 20;
export const incidentFilterSchema = z.object({
  q: z.string().max(200).default(""),
  status: z.enum(["all", "open", "done"]).default("all"),
  // The rules are warnings or critical (modules/i18n/security-kinds.ts).
  severity: z.enum(["all", "critical", "warn"]).default("all"),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  limit: z.coerce.number().int().min(1).max(500).default(INCIDENT_PAGE),
});
type IncidentRow = {
  id: string;
  rule: string;
  severity: string;
  actor_id: string | null;
  name: string | null;
  email: string | null;
  network: string;
  address_key: string;
  detail: string;
  first_at: number;
  last_at: number;
  count: number;
  resolved_at: number | null;
  resolver: string | null;
};
// Whether an incident's or a row's address and network are blocked right
// now, with the block's id (to lift it) and until when: the card shows
// "Adresse gesperrt" in place of the button that did it.
type BlockRow = Awaited<ReturnType<typeof blockList>>[number];
function blockStateOf(blocks: BlockRow[], addressKey: string, network: string) {
  const of = (b: BlockRow | undefined) => (b ? { id: b.id, until: b.until } : null);
  return {
    address: of(addressKey ? blocks.find((b) => b.kind === "address" && b.value === addressKey) : undefined),
    network: of(network ? blocks.find((b) => b.kind === "network" && b.value === network) : undefined),
  };
}

export async function securityIncidents(input: Parameters<typeof incidentFilterSchema.parse>[0], now = Date.now()) {
  const f = incidentFilterSchema.parse(input);
  // Raw: sql.ilike() (ILIKE on PostgreSQL, LIKE on SQLite) and the search
  // fragments built as text.
  const where: string[] = [],
    args: (string | number)[] = [];
  const q = f.q.trim().toLowerCase();
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const text = ["i.detail", "i.network", "i.rule", "COALESCE(u.name,'')", "COALESCE(u.email,'')"].map((c) => `${sql.ilike(c)} ESCAPE '\\'`);
    args.push(like, like, like, like, like);
    // The short address key as the page shows it (12 characters).
    if (/^[0-9a-f]{4,12}$/.test(q)) {
      text.push("i.address_key LIKE ?");
      args.push(`${q}%`);
    }
    // The rule's title in German or English ("Abtasten", "probing").
    const rules = Object.keys(securityRules).filter(isSecurityRule).filter((r) => `${securityRules[r].de}\n${securityRules[r].en}`.toLowerCase().includes(q));
    if (rules.length) {
      text.push(`i.rule IN (${rules.map(() => "?").join(",")})`);
      args.push(...rules);
    }
    where.push(`(${text.join(" OR ")})`);
  }
  if (f.severity !== "all") {
    where.push("i.severity=?");
    args.push(f.severity);
  }
  const base = `FROM security_incidents i LEFT JOIN users u ON u.id=i.actor_id LEFT JOIN users r ON r.id=i.resolved_by`;
  const matching = where.length ? `WHERE ${where.join(" AND ")}` : "";
  // How many match the search and severity, open and resolved – the
  // numbers on the filter and "12 von 340".
  const counts = await one<{ open: number; done: number }>(
    `SELECT COALESCE(SUM(CASE WHEN i.resolved_at IS NULL THEN 1 ELSE 0 END),0) open,COALESCE(SUM(CASE WHEN i.resolved_at IS NULL THEN 0 ELSE 1 END),0) done ${base} ${matching}`,
    ...args,
  );
  const open = Number(counts?.open || 0),
    done = Number(counts?.done || 0);
  const status = f.status === "open" ? "i.resolved_at IS NULL" : f.status === "done" ? "i.resolved_at IS NOT NULL" : "";
  const filtered = [...where, ...(status ? [status] : [])];
  const rows = await all<IncidentRow>(
    `SELECT i.*,u.name,u.email,r.name resolver ${base} ${filtered.length ? `WHERE ${filtered.join(" AND ")}` : ""}
     ORDER BY CASE WHEN i.resolved_at IS NULL THEN 0 ELSE 1 END, CASE i.severity WHEN 'critical' THEN 0 WHEN 'warn' THEN 1 ELSE 2 END, i.last_at DESC, i.id LIMIT ? OFFSET ?`,
    ...args,
    f.limit,
    f.offset,
  );
  const total = f.status === "open" ? open : f.status === "done" ? done : open + done;
  const blocks = await blockList(now);
  const details = await withAccountNames(rows.map((i) => i.detail));
  return {
    items: rows.map((i, at) => ({
      id: i.id,
      rule: i.rule,
      severity: i.severity,
      actor: i.actor_id ? { id: i.actor_id, name: i.name || "", email: i.email || "" } : null,
      network: i.network,
      address: i.address_key ? i.address_key.slice(0, 12) : "",
      detail: details[at],
      firstAt: i.first_at,
      lastAt: i.last_at,
      count: i.count,
      resolvedAt: i.resolved_at,
      resolvedBy: i.resolver,
      blocked: blockStateOf(blocks, i.address_key, i.network),
    })),
    total,
    open,
    done,
    more: f.offset + rows.length < total,
  };
}

/* ---------- One incident in detail ---------- */

const MINUTE = 60_000;
// The events a rule looked at: the same address, account or person around
// the incident's time (the rule's window before the first event).
function incidentScope(i: { rule: string; key: string; actor_id: string | null; address_key: string; network: string }) {
  const T = SECURITY_THRESHOLDS;
  switch (i.rule) {
    case "brute_force_account":
      return { where: eq(se.subject_key, i.key), before: T.window };
    case "brute_force_address":
    case "credential_stuffing":
    case "probing":
      return i.address_key ? { where: eq(se.address_key, i.address_key), before: T.window } : { where: eq(se.network, i.network), before: T.window };
    case "injection_attempts":
      return i.actor_id ? { where: eq(se.actor_id, i.actor_id), before: HOUR } : { where: eq(se.address_key, i.address_key), before: HOUR };
    case "mass_export":
      return { where: and(eq(se.actor_id, i.actor_id ?? ""), eq(se.kind, "data.export"))!, before: HOUR };
    case "login_after_failures":
    case "impossible_travel":
    case "admin_new_device":
      return { where: or(eq(se.actor_id, i.actor_id ?? ""), and(ne(se.address_key, ""), eq(se.address_key, i.address_key)))!, before: i.rule === "impossible_travel" ? T.travelWindow : T.window };
    case "e2ee_reset":
      return { where: eq(se.actor_id, i.actor_id ?? ""), before: HOUR };
    case "e2ee_mass_reset":
      return { where: and(eq(se.kind, "admin.settings"), like(se.detail, "e2ee.identity.reset%"))!, before: HOUR };
    // The requests for the account ("holder:<id>") or by the person ("contact:<id>").
    case "emergency_requests": {
      const [side, who] = i.key.split(":");
      return side === "holder"
        ? { where: and(like(se.kind, "emergency.%"), like(se.detail, `holder:${who} %`))!, before: T.emergencyWindow }
        : { where: and(like(se.kind, "emergency.%"), eq(se.actor_id, who ?? ""))!, before: T.emergencyWindow };
    }
    case "privilege_change":
      return { where: or(eq(se.actor_id, i.actor_id ?? ""), eq(se.id, Number(i.key.replace(/^event:/, "")) || 0))!, before: 10 * MINUTE };
    // The admin account ("account:<id>"): what it did, and the reset by another admin.
    case "admin_2fa_off": {
      const account = i.key.replace(/^account:/, "");
      return { where: or(eq(se.actor_id, account), and(eq(se.kind, "admin.user"), like(se.detail, `two-factor reset ${account}%`)))!, before: 10 * MINUTE };
    }
    // What the administrator who changed it did around that time.
    case "instance_policy_change":
      return { where: eq(se.actor_id, i.actor_id ?? ""), before: 10 * MINUTE };
    // Every step of this emergency access ("holder:<id> contact:<id>").
    case "emergency_access":
      return { where: and(like(se.kind, "emergency.%"), like(se.detail, `${i.key}%`))!, before: T.emergencyWindow };
  }
  return { where: eq(se.address_key, i.address_key), before: T.window };
}

// Why the rule fired, in words, with its thresholds.
function ruleReason(rule: string) {
  const T = SECURITY_THRESHOLDS;
  const min = (ms: number) => Math.round(ms / MINUTE);
  const r = {
    brute_force_account: [`Mindestens ${T.accountFailures} fehlgeschlagene oder abgewiesene Anmeldungen bei demselben Konto innerhalb von ${min(T.window)} Minuten.`, `At least ${T.accountFailures} failed or refused sign-ins on the same account within ${min(T.window)} minutes.`],
    brute_force_address: [`Mindestens ${T.addressFailures} fehlgeschlagene Anmeldungen von derselben Adresse innerhalb von ${min(T.window)} Minuten.`, `At least ${T.addressFailures} failed sign-ins from the same address within ${min(T.window)} minutes.`],
    credential_stuffing: [`Von derselben Adresse wurden in ${min(T.window)} Minuten mindestens ${T.stuffingAccounts} verschiedene Konten probiert – typisch für geleakte Passwortlisten.`, `At least ${T.stuffingAccounts} different accounts were tried from the same address within ${min(T.window)} minutes – typical of leaked password lists.`],
    login_after_failures: [`Eine erfolgreiche Anmeldung direkt nach mindestens ${T.failuresBeforeSuccess} Fehlversuchen beim selben Konto (${min(T.window)} Minuten) – das Passwort könnte erraten worden sein.`, `A successful sign-in right after at least ${T.failuresBeforeSuccess} failures on the same account (${min(T.window)} minutes) – the password may have been guessed.`],
    admin_new_device: ["Ein Admin hat sich von einem Gerät angemeldet, das in den letzten 90 Tagen nicht benutzt wurde.", "An admin signed in from a device not used in the last 90 days."],
    impossible_travel: [`Zwei Anmeldungen desselben Kontos aus verschiedenen Ländern innerhalb von ${min(T.travelWindow)} Minuten.`, `Two sign-ins of the same account from different countries within ${min(T.travelWindow)} minutes.`],
    privilege_change: ["Adminrechte wurden vergeben oder entzogen (auch über die SSO- oder Verzeichnisgruppe bei der Anmeldung), oder etwas geändert, das bestimmt, wer sich anmelden darf (Verzeichnis, Provisionierung, Wiederherstellung, Erweiterungen, Domains).", "Admin rights were granted or removed (also through the SSO or directory group at sign-in), or something changed that decides who may sign in (directory, provisioning, restore, extensions, domains)."],
    admin_2fa_off: ["Die Zwei-Faktor-Anmeldung eines Admin-Kontos wurde ausgeschaltet – von der Person selbst oder von einem anderen Admin zurückgesetzt.", "Two-factor sign-in of an admin account was turned off – by the person themselves, or reset by another admin."],
    instance_policy_change: ["Ein Admin hat den Zugang zur Instanz geöffnet (Registrierung, Demo, Einladungslinks oder Notfallzugriff eingeschaltet, Zwei-Faktor-Pflicht gelockert) oder eine SSO-Gruppenzuordnung erstellt oder entfernt.", "An admin opened access to the instance (sign-up, demo, invite links or emergency access switched on, two-factor requirement relaxed) or added or removed an SSO group mapping."],
    emergency_access: ["Eine Vertrauensperson hat Lesezugriff auf die Inhalte eines Kontos bekommen (Wartezeit abgelaufen oder Nachricht bei Inaktivität) oder darüber exportiert.", "A trusted contact got read access to an account's content (waiting period over or inactivity message) or exported through it."],
    e2ee_reset: ["Ein Konto hat seinen Schlüssel für verschlüsselte Bereiche zurückgesetzt („Passphrase und Wiederherstellungsschlüssel vergessen“).", "An account reset its key for encrypted spaces (“passphrase and recovery key lost”)."],
    e2ee_mass_reset: [`Mindestens ${T.e2eeResetAccounts} Konten haben innerhalb von ${min(T.e2eeResetWindow)} Minuten ihren Schlüssel für verschlüsselte Bereiche zurückgesetzt.`, `At least ${T.e2eeResetAccounts} accounts reset their key for encrypted spaces within ${min(T.e2eeResetWindow)} minutes.`],
    mass_export: [`Mindestens ${T.exportsPerHour} Exporte in einer Stunde und ein Vielfaches des Üblichen dieser Person in den letzten 30 Tagen.`, `At least ${T.exportsPerHour} exports in an hour and many times this person's usual amount over the last 30 days.`],
    probing: [`Mindestens ${T.probes} verschiedene Anfragen an die API mit der Antwort 401, 403 oder 404 von derselben Adresse innerhalb von ${min(T.probeWindow)} Minuten – jemand probiert Adressen, IDs oder Zugänge durch. Derselbe Pfad zählt nur einmal.`, `At least ${T.probes} different API requests answered with 401, 403 or 404 from the same address within ${min(T.probeWindow)} minutes – someone is trying addresses, IDs or access. The same path counts only once.`],
    emergency_requests: [`Mindestens ${T.emergencyRequests} Anfragen auf Notfallzugriff für dasselbe Konto oder von derselben Person innerhalb von ${min(T.emergencyWindow) / 60} Stunden.`, `At least ${T.emergencyRequests} emergency access requests for the same account or by the same person within ${min(T.emergencyWindow) / 60} hours.`],
    injection_attempts: [`Mindestens ${T.contentAttempts} abgewiesene Versuche in einer Stunde, über Inhalte interne Adressen (SSRF) oder gefährliches Markup einzuschleusen.`, `At least ${T.contentAttempts} refused attempts within an hour to sneak in internal addresses (SSRF) or dangerous markup through content.`],
  } satisfies Record<SecurityRule, [string, string]>;
  return isSecurityRule(rule) ? r[rule] : ["", ""];
}

export async function securityIncident(incidentId: string) {
  if (!z.string().uuid().safeParse(incidentId).success) throw new HttpError(400, "Ungültiger Vorfall.");
  const r = alias(usersTable, "r");
  const [i] = await orm
    .select({
      id: si.id,
      rule: si.rule,
      key: si.key,
      severity: si.severity,
      actor_id: si.actor_id,
      name: u.name,
      email: u.email,
      network: si.network,
      address_key: si.address_key,
      detail: si.detail,
      first_at: si.first_at,
      last_at: si.last_at,
      count: si.count,
      resolved_at: si.resolved_at,
      resolver: r.name,
      evidence: si.evidence,
    })
    .from(si)
    .leftJoin(u, eq(u.id, si.actor_id))
    .leftJoin(r, eq(r.id, si.resolved_by))
    .where(eq(si.id, incidentId))
    .limit(1);
  if (!i) throw new HttpError(404, "Vorfall nicht gefunden.");
  const scope = incidentScope(i);
  const from = i.first_at - scope.before,
    to = i.last_at + MINUTE;
  const where = () => and(scope.where, gte(se.at, from), lte(se.at, to));
  const LIMIT = 200;
  const rows: EventRow[] = await orm
    .select(EVENT)
    .from(se)
    .leftJoin(u, eq(u.id, se.actor_id))
    .where(where())
    .orderBy(desc(se.at), desc(se.id))
    .limit(LIMIT);
  const total = await count(se, where());
  const group = async (column: "kind" | "subject" | "network" | "country" | "device") =>
    await orm
      .select({ value: se[column], n: n().as("n") })
      .from(se)
      .where(and(where(), ne(se[column], "")))
      .groupBy(se[column])
      .orderBy(desc(q`n`))
      .limit(20);
  const successes = await orm
    .select({ subject: q<string>`max(${se.subject})`, name: q<string | null>`max(${u.name})`, email: q<string | null>`max(${u.email})`, n: n().as("n") })
    .from(se)
    .leftJoin(u, eq(u.id, se.actor_id))
    .where(and(where(), eq(se.kind, "login.success")))
    .groupBy(se.actor_id)
    .orderBy(desc(q`n`))
    .limit(20);
  const blocked = await orm
    .select({ kind: sb.kind, label: sb.label, until: sb.until })
    .from(sb)
    .where(
      and(
        or(and(eq(sb.kind, "address"), eq(sb.value, i.address_key)), and(eq(sb.kind, "network"), eq(sb.value, i.network))),
        or(isNull(sb.until), gt(sb.until, Date.now())),
      ),
    );
  let evidence: ProbeEvidence | null = null;
  try {
    evidence = i.evidence ? JSON.parse(i.evidence) : null;
  } catch {}
  const [de, en] = ruleReason(i.rule);
  return {
    id: i.id,
    rule: i.rule,
    incident: {
      id: i.id,
      rule: i.rule,
      severity: i.severity,
      actor: i.actor_id ? { id: i.actor_id, name: i.name || "", email: i.email || "" } : null,
      network: i.network,
      address: i.address_key ? i.address_key.slice(0, 12) : "",
      detail: (await withAccountNames([i.detail]))[0],
      firstAt: i.first_at,
      lastAt: i.last_at,
      count: i.count,
      resolvedAt: i.resolved_at,
      resolvedBy: i.resolver,
      blocked: blockStateOf(await blockList(), i.address_key, i.network),
    },
    reason: { de, en },
    window: { from, to },
    total,
    kinds: await group("kind"),
    // Accounts someone failed to sign in to (not the successful sign-ins),
    // one per account: masked names of different accounts can look alike.
    accounts: await orm
      .select({ value: q<string>`max(${se.subject})`, n: n().as("n") })
      .from(se)
      .where(and(where(), inArray(se.kind, ["login.failure", "login.refused"]), ne(se.subject_key, "")))
      .groupBy(se.subject_key)
      .orderBy(desc(q`n`))
      .limit(20),
    networks: await group("network"),
    countries: await group("country"),
    devices: await group("device"),
    successes: successes.map((x) => ({ who: x.name || x.email || x.subject, n: x.n })),
    blocked,
    evidence,
    events: rows.map((e) => ({
      id: e.id,
      at: e.at,
      kind: e.kind,
      severity: e.severity,
      actor: e.actor_id ? { id: e.actor_id, name: e.name || "", email: e.email || "" } : null,
      subject: e.subject,
      network: e.network,
      address: e.address_key ? e.address_key.slice(0, 12) : "",
      country: e.country,
      device: e.device,
      detail: e.detail,
    })),
    more: Math.max(0, total - rows.length),
  };
}

// Failed sign-ins of the last 24 hours by address: who is trying.
async function topAddresses(now: number) {
  const blocked = await blockList(now);
  const rows = await orm
    .select({
      network: q<string>`max(${se.network})`,
      address_key: se.address_key,
      failures: q<number>`sum(case when ${se.kind} = 'login.failure' then 1 else 0 end)`.as("failures"),
      accounts: q<number>`count(distinct case when ${se.kind} = 'login.failure' then ${se.subject_key} end)`,
      refused: q<number>`sum(case when ${se.kind} in ('login.refused','request.probing','security.blocked_request') then 1 else 0 end)`.as("refused"),
      last_at: q<number>`max(${se.at})`,
    })
    .from(se)
    .where(and(gte(se.at, now - DAY), ne(se.address_key, ""), inArray(se.kind, ["login.failure", "login.refused", "request.probing", "security.blocked_request"])))
    .groupBy(se.address_key)
    .orderBy(desc(q`failures`), desc(q`refused`))
    .limit(10);
  return rows.map((r) => ({
    network: r.network,
    address: r.address_key.slice(0, 12),
    failures: r.failures,
    accounts: r.accounts,
    refused: r.refused,
    lastAt: r.last_at,
    blocked: blockStateOf(blocked, r.address_key, r.network),
  }));
}

// Signed-in people: administrators first, then whoever has the most sessions.
async function sessions(now: number) {
  const admins = new Set(await adminUserIds());
  const s = sessionsTable;
  return (
    await orm
      .select({ id: u.id, name: u.name, email: u.email, sessions: n(), last_seen: q<number | null>`max(${s.last_seen})` })
      .from(s)
      .innerJoin(u, eq(u.id, s.user_id))
      .where(and(gt(s.expires, now), eq(u.disabled, 0), isNull(u.demo_until)))
      .groupBy(u.id)
  )
    .map((u) => ({ id: u.id, name: u.name, email: u.email, sessions: u.sessions, lastSeen: u.last_seen, admin: admins.has(u.id) }))
    .sort((a, b) => Number(b.admin) - Number(a.admin) || b.sessions - a.sessions || (b.lastSeen || 0) - (a.lastSeen || 0))
    .slice(0, 100);
}

async function tokens() {
  const t = apiTokensTable;
  return (
    await orm
      .select({ id: t.id, name: t.name, scope: t.scope, prefix: t.prefix, created_at: t.created_at, last_used_at: t.last_used_at, expires_at: t.expires_at, owner: u.name, email: u.email })
      .from(t)
      .innerJoin(u, eq(u.id, t.user_id))
      .where(or(isNull(t.expires_at), gt(t.expires_at, Date.now())))
      .orderBy(q`coalesce(${t.last_used_at}, ${t.created_at}) desc`)
      .limit(200)
  ).map((t) => ({
    id: t.id,
    name: t.name,
    scope: t.scope,
    prefix: t.prefix,
    createdAt: t.created_at,
    lastUsedAt: t.last_used_at,
    expiresAt: t.expires_at,
    owner: t.owner,
    email: t.email,
  }));
}

// Links that open pages to people outside: share links and public pages.
async function links() {
  const l = shareLinksTable,
    p = pagesTable,
    rs = recordSharesTable;
  const shares = (
    await orm
      .select({ token: l.token, name: l.name, role: l.role, title: p.title, page_id: p.id, created_at: q<string>`${l.created_at}`, creator: u.name })
      .from(l)
      .innerJoin(p, eq(p.id, l.root_id))
      .leftJoin(u, eq(u.id, l.created_by))
      .where(isNull(p.deleted_at))
      .orderBy(q`case ${l.role} when 'editor' then 0 when 'commenter' then 1 else 2 end`, desc(l.created_at))
      .limit(200)
  ).map((l) => ({ id: l.token.slice(0, 12), name: l.name, role: l.role, page: l.title, pageId: l.page_id, createdAt: l.created_at, creator: l.creator }));
  // Shared and published single records (#231, modules/publishing/record-share.ts): listed
  // with their database, revoked by the same "share.revoke".
  const records = (
    await orm
      .select({ token: rs.token, kind: rs.kind, name: rs.name, role: rs.role, title: p.title, page_id: p.id, created_at: rs.created_at, creator: u.name })
      .from(rs)
      .innerJoin(p, eq(p.id, rs.page_id))
      .leftJoin(u, eq(u.id, rs.created_by))
      .where(isNull(p.deleted_at))
      .orderBy(q`case ${rs.role} when 'editor' then 0 when 'commenter' then 1 else 2 end`, desc(rs.created_at))
      .limit(200)
  ).map((l) => ({
    id: l.token.slice(0, 12),
    name: l.kind === "publication" ? ct("Veröffentlichter Eintrag", "Published record") : l.name,
    role: l.role,
    page: `${l.title} · ${ct("Eintrag", "Record||database noun")}`,
    pageId: l.page_id,
    createdAt: new Date(l.created_at).toISOString().replace("T", " ").slice(0, 19),
    creator: l.creator,
  }));
  shares.push(...records);
  // Links to collect files (#1661, modules/collect/collect-links.ts), revoked the same way.
  shares.push(
    ...(await all<{ id: string; name: string; title: string; page_id: string; created_at: number; creator: string | null }>(
      `SELECT l.id,l.title name,p.title,p.id page_id,l.created_at,u.name creator FROM collect_links l JOIN pages p ON p.id=l.page_id LEFT JOIN users u ON u.id=l.created_by
       WHERE p.deleted_at IS NULL ORDER BY l.created_at DESC LIMIT 200`,
    )).map((l) => ({ id: l.id.slice(0, 12), name: l.name, role: "collect", page: l.title, pageId: l.page_id, createdAt: new Date(Number(l.created_at)).toISOString().replace("T", " ").slice(0, 19), creator: l.creator })),
  );
  const published = (
    await orm
      .select({ id: p.id, title: p.title, updated_at: q<string>`${p.updated_at}` })
      .from(p)
      .where(and(isNotNull(p.public_token), isNull(p.deleted_at)))
      .orderBy(desc(p.updated_at))
      .limit(200)
  ).map((p) => ({ id: p.id, page: p.title, updatedAt: p.updated_at }));
  return { shares, published };
}

async function blockList(now = Date.now()) {
  return await orm
    .select({ id: sb.id, kind: sb.kind, value: sb.value, label: sb.label, reason: sb.reason, created_at: sb.created_at, until: sb.until, creator: u.name })
    .from(sb)
    .leftJoin(u, eq(u.id, sb.created_by))
    .where(or(isNull(sb.until), gt(sb.until, now)))
    .orderBy(desc(sb.created_at));
}

// What is set up around the events, with what is missing.
async function setup(now: number) {
  const signIns = () => and(gte(se.at, now - 7 * DAY), inArray(se.kind, ["login.success", "login.failure"]));
  const recent = await count(se, signIns());
  const withAddress = await count(se, and(signIns(), ne(se.network, "")));
  const alerts = await alertSettingsForAdmin();
  const otlp = otlpLogsEndpoint();
  const proxyAuth = proxyAuthConfig();
  let otlpHost = "";
  try {
    otlpHost = otlp ? new URL(otlp).host : "";
  } catch {}
  return {
    logMode: securityLogMode(),
    otlp: otlpHost,
    countryHeader: countryHeaderConfigured(),
    retentionDays: securityRetentionDays(),
    prometheus: metricsAuthorized(null) !== null,
    webhook: !!alerts.url && alerts.events.includes("security"),
    mail: !!mailConfig(),
    // Sign-ins without an address: the proxy does not pass it on.
    addressMissing: recent >= 3 && withAddress === 0,
    // SMTP/LDAP certificates not verified (*_TLS_REJECT_UNAUTHORIZED=false, #286).
    tlsUnverified: unverifiedTls(),
    // Sign-in through a reverse proxy trusting more than this machine
    // (AUTH_PROXY_TRUSTED_PROXIES, modules/auth/proxy-auth-config.ts).
    proxyAuthWide: proxyAuth ? wideTrustedProxies(proxyAuth) : [],
  };
}

// How the administrator looking at the page hears about incidents (Settings
// → Notifications, kind "incident"): the channels that are on and can
// deliver, and from which severity on.
async function incidentAlertsOf(viewer: Identity) {
  const on = (await notificationPrefs(viewer)).incident;
  const mt = messengerTargetsTable,
    ps = pushSubscriptionsTable;
  const chatApp = (await orm.select({ one: q`1` }).from(mt).where(and(eq(mt.user_id, viewer.id), eq(mt.enabled, 1))).limit(1)).length > 0;
  const push = (await orm.select({ one: q`1` }).from(ps).where(eq(ps.user_id, viewer.id)).limit(1)).length > 0;
  return {
    inbox: on.inbox,
    push: on.push,
    email: on.email,
    messenger: on.messenger,
    // Whether those channels can reach the person at all.
    reach: { push, email: !!mailConfig() && /@/.test(viewer.email || ""), messenger: chatApp },
    threshold: await incidentThreshold(viewer.id),
  };
}

export async function securityOverview(now = Date.now(), viewer: Identity | null = null) {
  const day = now - DAY;
  const hourly = Array.from({ length: 24 }, (_, i) => ({ at: now - (23 - i) * HOUR, failures: 0, signIns: 0 }));
  for (const row of await orm
    .select({ bucket: q<number>`cast((${now} - ${se.at}) / ${q.raw(String(HOUR))} as integer)`.as("bucket"), kind: se.kind, n: n() })
    .from(se)
    .where(and(gt(se.at, day), inArray(se.kind, ["login.failure", "login.success"])))
    .groupBy(q`bucket`, se.kind)) {
    const slot = hourly[23 - row.bucket];
    if (!slot) continue;
    if (row.kind === "login.failure") slot.failures = row.n;
    else slot.signIns = row.n;
  }
  const severities = Object.fromEntries(
    (await orm.select({ severity: se.severity, n: n() }).from(se).where(gte(se.at, day)).groupBy(se.severity)).map((r) => [r.severity, r.n]),
  );
  return {
    summary: {
      openIncidents: await count(si, isNull(si.resolved_at)),
      criticalIncidents: await count(si, and(isNull(si.resolved_at), eq(si.severity, "critical"))),
      failedSignIns: await count(se, and(eq(se.kind, "login.failure"), gte(se.at, day))),
      signIns: await count(se, and(eq(se.kind, "login.success"), gte(se.at, day))),
      refused: await count(
        se,
        and(inArray(se.kind, ["login.refused", "request.probing", "request.origin", "security.blocked_request", "blocked.ssrf", "blocked.content"]), gte(se.at, day)),
      ),
      warnings: (severities.warn || 0) + (severities.critical || 0),
      events: (severities.info || 0) + (severities.warn || 0) + (severities.critical || 0),
      blocks: (await blockList(now)).length,
      adminSessions: await count(sessionsTable, and(gt(sessionsTable.expires, now), inArray(sessionsTable.user_id, await adminUserIds()))),
      exports: await count(se, and(eq(se.kind, "data.export"), gte(se.at, day))),
    },
    hourly,
    incidents: await securityIncidents({}, now),
    events: await securityEvents({ limit: 50 }),
    addresses: await topAddresses(now),
    sessions: await sessions(now),
    tokens: await tokens(),
    links: await links(),
    blocks: (await blockList(now)).map((b) => ({ id: b.id, kind: b.kind, label: b.label, reason: b.reason, createdAt: b.created_at, until: b.until, creator: b.creator })),
    rules: Object.keys(securityRules).filter(isSecurityRule).map((rule) => ({
      rule,
      severity: securityRules[rule].severity,
      active: rule !== "impossible_travel" || countryHeaderConfigured(),
    })),
    thresholds: SECURITY_THRESHOLDS,
    setup: await setup(now),
    alerts: viewer ? (await incidentAlertsOf(viewer)) : null,
  };
}

/* ---------- Actions ---------- */

// The full address key behind the short one the page shows.
async function fullAddressKey(short: string) {
  if (!/^[a-f0-9]{12}$/.test(short)) throw new HttpError(400, "Ungültige Adresse.");
  const row =
    (await orm.select({ address_key: se.address_key, network: se.network }).from(se).where(like(se.address_key, `${short}%`)).orderBy(desc(se.id)).limit(1))[0] ||
    (await orm.select({ address_key: si.address_key, network: si.network }).from(si).where(like(si.address_key, `${short}%`)).orderBy(desc(si.last_at)).limit(1))[0];
  if (!row) throw new HttpError(404, "Diese Adresse ist nicht mehr bekannt.");
  return row;
}

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("incident.resolve"), id: z.string().uuid() }),
  z.object({ action: z.literal("incident.reopen"), id: z.string().uuid() }),
  z.object({ action: z.literal("incident.resolveAll") }),
  z.object({
    action: z.literal("block.add"),
    kind: z.enum(["address", "network"]),
    // The short address key of an event or incident, or a network ("203.0.113.0/24").
    value: z.string().trim().min(1).max(60),
    hours: z.number().int().min(1).max(24 * 365).nullable(),
    reason: z.string().trim().max(200).default(""),
  }),
  z.object({ action: z.literal("block.remove"), id: z.string().uuid() }),
  z.object({ action: z.literal("sessions.end"), userId: z.string().uuid() }),
  z.object({ action: z.literal("user.disable"), userId: z.string().uuid() }),
  z.object({ action: z.literal("token.revoke"), id: z.string().max(100) }),
  z.object({ action: z.literal("share.revoke"), id: z.string().regex(/^[A-Za-z0-9_-]{6,20}$/) }),
  z.object({ action: z.literal("publication.end"), pageId: z.string().uuid() }),
]);

export async function securityAction(admin: Identity, input: Parameters<typeof actionSchema.parse>[0], requestHeaders: Headers, now = Date.now()) {
  const b = actionSchema.parse(input);
  const own = clientAddress(requestHeaders);
  switch (b.action) {
    case "incident.resolve":
      await orm.update(si).set({ resolved_at: now, resolved_by: admin.id }).where(and(eq(si.id, b.id), isNull(si.resolved_at)));
      break;
    case "incident.reopen":
      await orm.update(si).set({ resolved_at: null, resolved_by: null }).where(eq(si.id, b.id));
      break;
    case "incident.resolveAll":
      await orm.update(si).set({ resolved_at: now, resolved_by: admin.id }).where(isNull(si.resolved_at));
      break;
    case "block.add": {
      let value: string, label: string;
      if (b.kind === "address") {
        const found = await fullAddressKey(b.value);
        value = found.address_key;
        label = found.network ? `${found.network} (${b.value.slice(0, 6)}…)` : b.value;
        // Nobody locks themselves out.
        if (own && (await addressHash(own)) === value) throw new HttpError(409, "Das ist deine eigene Adresse.");
      } else {
        value = networkOf(b.value.replace(/\/\d+$/, "").replace(/::$/, "::1"));
        if (!value) throw new HttpError(400, "Bitte ein Netz wie 203.0.113.0/24 oder 2001:db8:1::/48 angeben.");
        label = value;
        if (own && networkOf(own) === value) throw new HttpError(409, "Das ist dein eigenes Netz.");
      }
      await orm
        .insert(sb)
        .values({ id: id(), kind: b.kind, value, label, reason: b.reason, created_by: admin.id, created_at: now, until: b.hours ? now + b.hours * HOUR : null })
        .onConflictDoUpdate({
          target: [sb.kind, sb.value],
          set: { until: q`excluded.until`, reason: q`excluded.reason`, created_by: q`excluded.created_by`, created_at: q`excluded.created_at` },
        });
      invalidateSecurityBlocks();
      securityEvent("security.block", { actorId: admin.id, headers: requestHeaders, detail: `${label}${b.hours ? ` ${b.hours} h` : ""}${b.reason ? ` – ${b.reason}` : ""}` });
      break;
    }
    case "block.remove": {
      const [block] = await orm.select({ label: sb.label }).from(sb).where(eq(sb.id, b.id)).limit(1);
      await orm.delete(sb).where(eq(sb.id, b.id));
      invalidateSecurityBlocks();
      if (block) securityEvent("security.unblock", { actorId: admin.id, headers: requestHeaders, detail: block.label });
      break;
    }
    case "sessions.end":
      if (b.userId === admin.id) throw new HttpError(409, "Die eigenen Sitzungen beendest du unter Einstellungen → Konto → Geräte.");
      await orm.delete(sessionsTable).where(eq(sessionsTable.user_id, b.userId));
      securityEvent("session.revoked", { actorId: admin.id, headers: requestHeaders, detail: `all sessions of ${b.userId}` });
      break;
    case "user.disable":
      if (b.userId === admin.id) throw new HttpError(409, "Das eigene Konto kann nicht gesperrt werden.");
      if (!(await orm.select({ one: q`1` }).from(u).where(eq(u.id, b.userId)).limit(1)).length) throw new HttpError(404, "Konto nicht gefunden.");
      await setUserDisabled(b.userId, true);
      securityEvent("admin.user", { actorId: admin.id, headers: requestHeaders, detail: `disabled ${b.userId}` });
      break;
    case "token.revoke":
      if (await changes(orm.delete(apiTokensTable).where(eq(apiTokensTable.id, b.id))))
        securityEvent("account.token_revoked", { actorId: admin.id, headers: requestHeaders, detail: `by an administrator ${b.id}` });
      break;
    case "share.revoke": {
      // Asked first: without the projections' step no link is revoked (auth-hooks.ts).
      const { dropLiveProjections } = authHooks();
      const l = shareLinksTable,
        rs = recordSharesTable;
      const [link] = await orm.select({ token: l.token, root_id: l.root_id }).from(l).where(like(l.token, `${b.id}%`)).limit(1);
      if (!link) {
        const [record] = await orm.select({ token: rs.token, row_id: rs.row_id }).from(rs).where(like(rs.token, `${b.id}%`)).limit(1);
        if (!record) {
          const collect = await one<{ id: string; page_id: string }>("SELECT id,page_id FROM collect_links WHERE id LIKE ?", `${b.id}%`);
          if (!collect) throw new HttpError(404, "Diesen Link gibt es nicht mehr.");
          await run("DELETE FROM collect_links WHERE id=?", collect.id);
          securityEvent("admin.settings", { actorId: admin.id, headers: requestHeaders, severity: "info", detail: `collect link revoked ${collect.page_id}` });
          break;
        }
        await orm.delete(rs).where(eq(rs.token, record.token));
        await dropLiveProjections([record.token]);
        securityEvent("admin.settings", { actorId: admin.id, headers: requestHeaders, severity: "info", detail: `record share revoked ${record.row_id}` });
        break;
      }
      await orm.delete(l).where(eq(l.token, link.token));
      await dropLiveProjections([link.token]);
      securityEvent("admin.settings", { actorId: admin.id, headers: requestHeaders, severity: "info", detail: `share link revoked ${link.root_id}` });
      break;
    }
    case "publication.end":
      // Ended by an administrator: nothing kept to switch on again (#1413).
      await orm.delete(publicationParkedTable).where(eq(publicationParkedTable.page_id, b.pageId));
      if (await changes(orm.update(pagesTable).set({ public_token: null }).where(eq(pagesTable.id, b.pageId))))
        securityEvent("admin.settings", { actorId: admin.id, headers: requestHeaders, severity: "info", detail: `publication ended ${b.pageId}` });
      break;
  }
  return await securityOverview(now, admin);
}

// The events as CSV or JSON for the operator's own tools.
export async function securityExport(format: "csv" | "json", now = Date.now()) {
  // Raw: whole rows (e.*) for the export.
  const rows = (await all<EventRow>(
    "SELECT e.*,u.name,u.email FROM security_events e LEFT JOIN users u ON u.id=e.actor_id WHERE e.at>=? ORDER BY e.id DESC LIMIT 200000",
    now - securityRetentionDays() * DAY,
  )).filter((e) => isSecurityKind(e.kind));
  const records = rows.map((e) => ({
    time: new Date(e.at).toISOString(),
    event: e.kind,
    severity: e.severity,
    user: e.email || e.name || "",
    subject: e.subject,
    network: e.network,
    address: e.address_key.slice(0, 12),
    country: e.country,
    device: e.device,
    detail: e.detail,
  }));
  const name = `flowplan-security-${new Date(now).toISOString().slice(0, 10)}`;
  if (format === "json") return { name: `${name}.json`, type: "application/json", body: JSON.stringify(records, null, 1) };
  const cell = (v: string) => {
    const text = CSV_FORMULA.test(v) ? `'${v}` : v;
    return /[",\r\n;]/.test(text) || text !== v ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const head = Object.keys(records[0] || { time: "", event: "", severity: "", user: "", subject: "", network: "", address: "", country: "", device: "", detail: "" });
  const csv = [head.join(","), ...records.map((r) => Object.values(r).map((value) => cell(String(value ?? ""))).join(","))].join("\r\n");
  return { name: `${name}.csv`, type: "text/csv; charset=utf-8", body: "﻿" + csv };
}
